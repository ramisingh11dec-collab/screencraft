import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  powerSaveBlocker,
  protocol,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  CaptureRegion,
  CaptureSource,
  CaptureSourcesResult,
  CropRegion,
  DisplayMetrics,
  OverlayCommand,
  OverlayState,
  ScreenPermissionStatus,
  SystemPermissionsStatus,
} from '../shared/types';
import { MEDIA_PROTOCOL, ProjectStorage } from './projectStorage';
import { TelemetryRecorder } from './telemetryRecorder';

// Prevent Chromium/macOS from throttling or pausing ScreenCaptureKit & MediaRecorder
// when the Studio window steps aside during recording.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let regionWindow: BrowserWindow | null = null;
let appTray: Tray | null = null;
let pendingRegionResolve: ((region: CaptureRegion | null) => void) | null = null;
let recordingPowerSaveId: number | null = null;
let mainWindowParked = false;
let telemetryRecorder: TelemetryRecorder;
let projectStorage: ProjectStorage;
const openFileHandles = new Map<string, fs.promises.FileHandle>();

function createOverlayWindow(): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    return overlayWindow;
  }

  const primary = screen.getPrimaryDisplay();
  const overlayW = 680;
  const overlayH = 108;
  const x = Math.round(primary.workArea.x + (primary.workArea.width - overlayW) / 2);
  const y = Math.round(primary.workArea.y + primary.workArea.height - overlayH - 22);

  overlayWindow = new BrowserWindow({
    width: overlayW,
    height: overlayH,
    x,
    y,
    frame: false,
    transparent: true,
    roundedCorners: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  // Keep overlay visible over fullscreen apps and excluded from screen capture
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.setContentProtection(true);

  const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (!app.isPackaged) {
    void overlayWindow.loadURL(`${devServerUrl}/#overlay`);
  } else {
    void overlayWindow.loadFile(path.join(__dirname, '../dist/index.html'), { hash: 'overlay' });
  }

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });

  return overlayWindow;
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#09090b',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (!app.isPackaged) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('close', () => {
    // Cleanly tear down recording overlays, telemetry hooks & tray when user closes ScreenCraft
    if (!mainWindowParked) {
      cleanupBeforeExit();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    // Standard clean exit: closing ScreenCraft's window quits the app & releases mic/camera/tray immediately
    if (!mainWindowParked) {
      app.quit();
    }
  });
}

function registerMediaProtocol(): void {
  protocol.handle(MEDIA_PROTOCOL, async (request) => {
    const url = new URL(request.url);
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length < 2) {
      return new Response('Not found', { status: 404 });
    }

    const projectId = decodeURIComponent(segments[0]);
    const filename = decodeURIComponent(segments[1]);
    const filePath = projectStorage.resolveMediaPath(projectId, filename);
    if (!filePath) {
      return new Response('File not found', { status: 404 });
    }

    // Use Chromium's native file URL fetcher for full HTTP 206 Range & WebM/MP4 seeking support
    const fileUrl = pathToFileURL(filePath).toString();
    const rangeHeader = request.headers.get('range');
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      ext === '.mp4' ? 'video/mp4' : ext === '.webm' ? 'video/webm' : 'application/octet-stream';

    if (rangeHeader) {
      const stat = fs.statSync(filePath);
      const totalSize = stat.size;
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (match && totalSize > 0) {
        const start = Math.min(Number(match[1]), totalSize - 1);
        const requestedEnd = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
        // Cap single range chunk to 4MB to avoid excessive memory allocation while keeping seeking instant
        const end = Math.min(requestedEnd, start + 4 * 1024 * 1024 - 1, totalSize - 1);
        const chunkSize = Math.max(0, end - start + 1);
        const buffer = Buffer.alloc(chunkSize);
        const fh = await fs.promises.open(filePath, 'r');
        try {
          await fh.read(buffer, 0, chunkSize, start);
        } finally {
          await fh.close();
        }
        return new Response(buffer, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': contentType,
          },
        });
      }
    }

    const resp = await net.fetch(fileUrl);
    return new Response(resp.body, {
      status: resp.status,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
      },
    });
  });
}

function registerDisplayMediaHandler(): void {
  // Enable native macOS ScreenCaptureKit picker when getDisplayMedia() is called,
  // and provide a safe desktopCapturer fallback on other platforms.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        if (sources.length > 0) {
          callback({
            video: sources[0],
            audio: request.audioRequested ? 'loopback' : undefined,
          });
          return;
        }
      } catch {
        // Fall through to cancel cleanly
      }
      callback({});
    },
    { useSystemPicker: true },
  );
}

function resolveAppBundlePath(): string {
  const exePath = app.getPath('exe');
  if (process.platform === 'darwin') {
    const marker = '.app/';
    const idx = exePath.indexOf(marker);
    if (idx !== -1) {
      return exePath.slice(0, idx + 4);
    }
  }
  return exePath;
}

function getPermissionsStatus(): SystemPermissionsStatus {
  const screenPermission: ScreenPermissionStatus =
    process.platform === 'darwin'
      ? (systemPreferences.getMediaAccessStatus('screen') as ScreenPermissionStatus)
      : 'granted';
  const accessibilityGranted = telemetryRecorder.getAccessibilityStatus().granted;
  const appIsPackaged = app.isPackaged;
  const appBundlePath = resolveAppBundlePath();
  const isRunningFromDmg =
    process.platform === 'darwin' &&
    appIsPackaged &&
    (appBundlePath.startsWith('/Volumes/') || appBundlePath.includes('/AppTranslocation/'));
  const isInApplicationsFolder =
    process.platform === 'darwin' && appIsPackaged
      ? typeof app.isInApplicationsFolder === 'function'
        ? app.isInApplicationsFolder()
        : appBundlePath.startsWith('/Applications/')
      : true;

  return {
    platform: process.platform,
    screenPermission,
    accessibilityGranted,
    appIsPackaged,
    appBundlePath,
    isRunningFromDmg,
    isInApplicationsFolder,
  };
}

function cleanupBeforeExit(): void {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // Ignore
  }
  telemetryRecorder?.stop();
  if (recordingPowerSaveId !== null) {
    if (powerSaveBlocker.isStarted(recordingPowerSaveId)) {
      powerSaveBlocker.stop(recordingPowerSaveId);
    }
    recordingPowerSaveId = null;
  }
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.destroy();
    overlayWindow = null;
  }
  if (regionWindow && !regionWindow.isDestroyed()) {
    regionWindow.destroy();
    regionWindow = null;
  }
  if (appTray) {
    appTray.destroy();
    appTray = null;
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('system:permissions-status', (): SystemPermissionsStatus => {
    return getPermissionsStatus();
  });

  ipcMain.handle('capture:get-sources', async (): Promise<CaptureSourcesResult> => {
    const systemScreenPermission: ScreenPermissionStatus =
      process.platform === 'darwin'
        ? (systemPreferences.getMediaAccessStatus('screen') as ScreenPermissionStatus)
        : 'granted';
    const appIsPackaged = app.isPackaged;
    const nativePickerAvailable = process.platform === 'darwin';

    // CRITICAL: On macOS, calling desktopCapturer.getSources() when Screen Recording
    // permission is not granted actively triggers macOS's system TCC dialog on every
    // launch/relaunch AND returns privacy-redacted wallpaper-only sources that break
    // fallback to the native macOS ScreenCaptureKit picker. Return cleanly without
    // calling desktopCapturer until macOS reports 'granted'.
    if (process.platform === 'darwin' && systemScreenPermission !== 'granted') {
      return {
        sources: [],
        screenPermission: systemScreenPermission,
        systemScreenPermission,
        appIsPackaged,
        nativePickerAvailable,
      };
    }

    const mapSources = (rawSources: Electron.DesktopCapturerSource[]): CaptureSource[] => {
      const displays = screen.getAllDisplays();
      return rawSources.map((source) => {
        const kind: 'screen' | 'window' = source.id.startsWith('screen:') ? 'screen' : 'window';
        const display = displays.find((d) => String(d.id) === String(source.display_id));
        return {
          id: source.id,
          name: source.name,
          displayId: source.display_id,
          kind,
          thumbnailDataUrl: source.thumbnail.toDataURL(),
          displayMetrics: display
            ? {
                id: display.id,
                width: Math.round(display.bounds.width * display.scaleFactor),
                height: Math.round(display.bounds.height * display.scaleFactor),
                scaleFactor: display.scaleFactor,
                bounds: { ...display.bounds },
              }
            : undefined,
        };
      });
    };

    try {
      const raw = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 420, height: 240 },
        fetchWindowIcons: false,
      });
      return {
        sources: mapSources(raw),
        screenPermission: systemScreenPermission,
        systemScreenPermission,
        appIsPackaged,
        nativePickerAvailable,
      };
    } catch (primaryErr) {
      // Retry screens-only (often succeeds when window listing is restricted)
      try {
        const rawScreens = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 320, height: 180 },
          fetchWindowIcons: false,
        });
        return {
          sources: mapSources(rawScreens),
          screenPermission: systemScreenPermission,
          systemScreenPermission,
          appIsPackaged,
          nativePickerAvailable,
        };
      } catch {
        const message =
          primaryErr instanceof Error ? primaryErr.message : 'Failed to enumerate capture sources.';
        return {
          sources: [],
          screenPermission: systemScreenPermission,
          systemScreenPermission,
          appIsPackaged,
          nativePickerAvailable,
          error: message,
        };
      }
    }
  });

  ipcMain.handle('system:accessibility-status', () => {
    return telemetryRecorder.getAccessibilityStatus();
  });

  // macOS only applies Screen Recording changes after a process restart (packaged app only)
  ipcMain.handle('system:relaunch', () => {
    if (!app.isPackaged) {
      return;
    }
    cleanupBeforeExit();
    app.releaseSingleInstanceLock();
    app.relaunch();
    app.quit();
    setTimeout(() => app.exit(0), 600);
  });

  ipcMain.handle('system:move-to-applications', (): { moved: boolean; error?: string } => {
    if (process.platform !== 'darwin' || !app.isPackaged) {
      return { moved: false, error: 'Only available in packaged macOS builds.' };
    }
    if (typeof app.isInApplicationsFolder === 'function' && app.isInApplicationsFolder()) {
      return { moved: true };
    }
    try {
      cleanupBeforeExit();
      app.releaseSingleInstanceLock();
      const moved = app.moveToApplicationsFolder({
        conflictHandler: () => true,
      });
      return { moved };
    } catch (err) {
      return {
        moved: false,
        error: err instanceof Error ? err.message : 'Failed to move ScreenCraft to /Applications.',
      };
    }
  });

  ipcMain.handle('system:open-privacy-settings', async (_event, pane: 'screen' | 'accessibility') => {
    if (process.platform === 'darwin') {
      const url =
        pane === 'screen'
          ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
          : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('telemetry:start', (_event, displayId?: string, cropRegion?: CropRegion) => {
    return telemetryRecorder.start(displayId, cropRegion, (tick) => {
      mainWindow?.webContents.send('telemetry:tick', tick);
    });
  });

  ipcMain.handle('telemetry:stop', () => {
    return telemetryRecorder.stop();
  });

  ipcMain.handle('region:select', (_event, displayId?: string): Promise<CaptureRegion | null> => {
    // Cancel any previous selector cleanly
    if (regionWindow && !regionWindow.isDestroyed()) {
      regionWindow.close();
      regionWindow = null;
    }
    if (pendingRegionResolve) {
      pendingRegionResolve(null);
      pendingRegionResolve = null;
    }

    const displays = screen.getAllDisplays();
    const cursorPt = screen.getCursorScreenPoint();
    const targetDisplay =
      (displayId ? displays.find((d) => String(d.id) === String(displayId)) : undefined) ??
      screen.getDisplayNearestPoint(cursorPt) ??
      screen.getPrimaryDisplay();

    const metrics: DisplayMetrics = {
      id: targetDisplay.id,
      width: Math.round(targetDisplay.bounds.width * targetDisplay.scaleFactor),
      height: Math.round(targetDisplay.bounds.height * targetDisplay.scaleFactor),
      scaleFactor: targetDisplay.scaleFactor,
      bounds: { ...targetDisplay.bounds },
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }

    return new Promise<CaptureRegion | null>((resolve) => {
      pendingRegionResolve = resolve;

      regionWindow = new BrowserWindow({
        x: targetDisplay.bounds.x,
        y: targetDisplay.bounds.y,
        width: targetDisplay.bounds.width,
        height: targetDisplay.bounds.height,
        frame: false,
        transparent: true,
        roundedCorners: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        enableLargerThanScreen: true,
        hasShadow: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: path.join(__dirname, 'preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });

      regionWindow.setAlwaysOnTop(true, 'screen-saver');
      regionWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      regionWindow.setContentProtection(true);

      const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
      if (!app.isPackaged) {
        void regionWindow.loadURL(`${devServerUrl}/#region-selector`);
      } else {
        void regionWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
          hash: 'region-selector',
        });
      }

      regionWindow.webContents.once('did-finish-load', () => {
        regionWindow?.webContents.send('region:init', metrics);
        regionWindow?.focus();
      });

      regionWindow.on('closed', () => {
        regionWindow = null;
        if (pendingRegionResolve) {
          const finish = pendingRegionResolve;
          pendingRegionResolve = null;
          finish(null);
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
        }
      });
    });
  });

  ipcMain.on('region:submit', (_event, region: CaptureRegion | null) => {
    const finish = pendingRegionResolve;
    pendingRegionResolve = null;
    if (regionWindow && !regionWindow.isDestroyed()) {
      regionWindow.close();
      regionWindow = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
    finish?.(region);
  });

  ipcMain.handle('overlay:show', (_event, options?: { hideMainWindow?: boolean }) => {
    const win = createOverlayWindow();
    win.showInactive();
    if (options?.hideMainWindow && mainWindow && !mainWindow.isDestroyed()) {
      // Keep macOS App Nap & Chromium compositor alive while making the Studio window
      // invisible, click-through, and excluded from ScreenCaptureKit capture!
      // (Using hide()/minimize() on macOS pauses ScreenCaptureKit video frame delivery.)
      if (recordingPowerSaveId === null) {
        recordingPowerSaveId = powerSaveBlocker.start('prevent-app-suspension');
      }
      mainWindow.setContentProtection(true);
      mainWindow.setIgnoreMouseEvents(true);
      mainWindow.setOpacity(0.01);
      mainWindow.blur();
      mainWindowParked = true;
    }
  });

  ipcMain.handle('overlay:hide', (_event, options?: { restoreMainWindow?: boolean }) => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.close();
      overlayWindow = null;
    }
    if (recordingPowerSaveId !== null) {
      if (powerSaveBlocker.isStarted(recordingPowerSaveId)) {
        powerSaveBlocker.stop(recordingPowerSaveId);
      }
      recordingPowerSaveId = null;
    }
    if (mainWindow && !mainWindow.isDestroyed() && (mainWindowParked || options?.restoreMainWindow !== false)) {
      mainWindow.setContentProtection(false);
      mainWindow.setIgnoreMouseEvents(false);
      mainWindow.setOpacity(1);
      mainWindowParked = false;
      if (options?.restoreMainWindow !== false) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });

  ipcMain.handle('overlay:set-draw-mode', (_event, enabled: boolean) => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    const primary = screen.getPrimaryDisplay();
    if (enabled) {
      // Expand transparent overlay to full display & allow drawings/highlights to appear in capture
      overlayWindow.setContentProtection(false);
      overlayWindow.setBounds(primary.bounds);
      overlayWindow.setAlwaysOnTop(true, 'screen-saver');
      overlayWindow.show();
      overlayWindow.focus();
    } else {
      const overlayW = 680;
      const overlayH = 108;
      const x = Math.round(primary.workArea.x + (primary.workArea.width - overlayW) / 2);
      const y = Math.round(primary.workArea.y + primary.workArea.height - overlayH - 22);
      overlayWindow.setContentProtection(true);
      overlayWindow.setBounds({ x, y, width: overlayW, height: overlayH });
      overlayWindow.showInactive();
    }
  });

  ipcMain.on('overlay:update-state', (_event, state: OverlayState) => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.webContents.send('overlay:state', state);
    }
  });

  ipcMain.on('overlay:command', (_event, command: OverlayCommand) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('overlay:command', command);
    }
  });

  ipcMain.handle('projects:save', (_event, payload) => {
    return projectStorage.saveRecording(payload);
  });

  ipcMain.handle('projects:list', () => {
    return projectStorage.listProjects();
  });

  ipcMain.handle('projects:load', (_event, projectId: string) => {
    return projectStorage.loadProject(projectId);
  });

  ipcMain.handle('projects:delete', (_event, projectId: string) => {
    projectStorage.deleteProject(projectId);
  });

  ipcMain.handle('export:save-dialog', async (_event, defaultFilename: string) => {
    const isGif = defaultFilename.toLowerCase().endsWith('.gif');
    const isWebm = defaultFilename.toLowerCase().endsWith('.webm');
    const filters = isGif
      ? [
          { name: 'Animated GIF', extensions: ['gif'] },
          { name: 'MP4 Video', extensions: ['mp4'] },
          { name: 'WebM Video', extensions: ['webm'] },
        ]
      : isWebm
        ? [
            { name: 'WebM Video', extensions: ['webm'] },
            { name: 'MP4 Video', extensions: ['mp4'] },
            { name: 'Animated GIF', extensions: ['gif'] },
          ]
        : [
            { name: 'MP4 Video', extensions: ['mp4'] },
            { name: 'WebM Video', extensions: ['webm'] },
            { name: 'Animated GIF', extensions: ['gif'] },
          ];
    const res = await dialog.showSaveDialog({
      title: 'Export Video',
      defaultPath: path.join(app.getPath('videos'), defaultFilename),
      filters,
    });
    return res.canceled ? null : (res.filePath ?? null);
  });

  ipcMain.handle('export:stream-begin', async (_event, filePath: string) => {
    const streamId = crypto.randomUUID();
    const handle = await fs.promises.open(filePath, 'w');
    openFileHandles.set(streamId, handle);
    return streamId;
  });

  ipcMain.handle(
    'export:stream-write',
    async (_event, streamId: string, chunk: ArrayBuffer, position?: number) => {
      const handle = openFileHandles.get(streamId);
      if (!handle) throw new Error(`Export file handle not found: ${streamId}`);
      const buf = Buffer.from(chunk);
      await handle.write(buf, 0, buf.length, typeof position === 'number' ? position : null);
    },
  );

  ipcMain.handle('export:stream-end', async (_event, streamId: string) => {
    const handle = openFileHandles.get(streamId);
    if (!handle) return;
    await handle.close();
    openFileHandles.delete(streamId);
  });

  ipcMain.handle('export:bundle', async (_event, payload) => {
    const safeName = (payload.projectName || 'screencraft-session')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-');
    const res = await dialog.showSaveDialog({
      title: 'Export Telemetry & AI/MCP Bundle',
      defaultPath: path.join(app.getPath('documents'), `${safeName}-mcp-bundle.json`),
      filters: [{ name: 'JSON Bundle', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return null;

    const bundle = {
      schemaVersion: '1.2.0',
      generator: 'ScreenCraft',
      exportedAt: new Date().toISOString(),
      projectName: payload.projectName,
      telemetry: payload.telemetry,
      zoomBlocks: payload.zoomBlocks,
      clips: payload.clips ?? [],
      transcript: payload.transcript ?? [],
      style: payload.style,
    };
    fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf-8');
    return res.filePath;
  });

  ipcMain.handle('screenshot:capture', async (_event, displayId?: string) => {
    try {
      const target =
        (displayId
          ? screen.getAllDisplays().find((d) => String(d.id) === String(displayId))
          : undefined) ?? screen.getPrimaryDisplay();
      const thumbW = Math.round(target.bounds.width * Math.min(2, target.scaleFactor || 1));
      const thumbH = Math.round(target.bounds.height * Math.min(2, target.scaleFactor || 1));
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: thumbW, height: thumbH },
      });
      const matched =
        sources.find((s) => String(s.display_id) === String(target.id)) ?? sources[0];
      if (!matched || matched.thumbnail.isEmpty()) return null;
      const size = matched.thumbnail.getSize();
      return {
        dataUrl: matched.thumbnail.toDataURL(),
        width: size.width,
        height: size.height,
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle('screenshot:copy-clipboard', (_event, pngDataUrl: string) => {
    try {
      const img = nativeImage.createFromDataURL(pngDataUrl);
      if (img.isEmpty()) return false;
      clipboard.writeImage(img);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('clipboard:copy-text', (_event, text: string) => {
    try {
      clipboard.writeText(String(text ?? ''));
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle(
    'screenshot:save-png',
    async (_event, defaultFilename: string, pngDataUrl: string) => {
      const res = await dialog.showSaveDialog({
        title: 'Save Styled Screenshot',
        defaultPath: path.join(app.getPath('desktop'), defaultFilename),
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      });
      if (res.canceled || !res.filePath) return null;
      const img = nativeImage.createFromDataURL(pngDataUrl);
      fs.writeFileSync(res.filePath, img.toPNG());
      return res.filePath;
    },
  );

  ipcMain.handle('system:reveal-in-folder', (_event, filePath: string) => {
    shell.showItemInFolder(filePath);
  });
}

function focusOrCreateMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindowParked) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createSystemTray(): void {
  if (appTray) return;
  try {
    const iconCandidates = [
      path.join(__dirname, '../dist/tray-icon.png'),
      path.join(__dirname, '../public/tray-icon.png'),
      path.join(__dirname, '../build/icon.png'),
    ];
    const iconPath = iconCandidates.find((p) => fs.existsSync(p));
    let img = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    if (!img.isEmpty()) {
      img = img.resize({ width: 18, height: 18 });
    }
    appTray = new Tray(img);
    appTray.setToolTip('ScreenCraft — Free Auto-Zoom Screen Studio (⌘⇧2)');
    const menu = Menu.buildFromTemplate([
      {
        label: 'Open ScreenCraft Studio',
        accelerator: 'CommandOrControl+Shift+2',
        click: () => focusOrCreateMainWindow(),
      },
      {
        label: 'Capture Screenshot & Markup',
        accelerator: 'CommandOrControl+Shift+6',
        click: () => {
          focusOrCreateMainWindow();
          mainWindow?.webContents.send('global:action', 'screenshot');
        },
      },
      {
        label: 'VoiceFlow Quick Dictation',
        accelerator: 'CommandOrControl+Shift+D',
        click: () => {
          focusOrCreateMainWindow();
          mainWindow?.webContents.send('global:action', 'voiceflow');
        },
      },
      { type: 'separator' },
      {
        label: 'Quit ScreenCraft',
        click: () => app.quit(),
      },
    ]);
    appTray.setContextMenu(menu);
    appTray.on('click', () => focusOrCreateMainWindow());
  } catch {
    // Non-fatal in headless environments
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusOrCreateMainWindow();
  });

  app.whenReady().then(() => {
    telemetryRecorder = new TelemetryRecorder();
    projectStorage = new ProjectStorage();
    registerMediaProtocol();
    registerDisplayMediaHandler();
    registerIpcHandlers();
    createMainWindow();
    createSystemTray();

    try {
      globalShortcut.register('CommandOrControl+Shift+2', () => {
        focusOrCreateMainWindow();
      });
      globalShortcut.register('CommandOrControl+Shift+6', () => {
        focusOrCreateMainWindow();
        mainWindow?.webContents.send('global:action', 'screenshot');
      });
      globalShortcut.register('CommandOrControl+Shift+D', () => {
        focusOrCreateMainWindow();
        mainWindow?.webContents.send('global:action', 'voiceflow');
      });
    } catch {
      // Shortcut already claimed by another app
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      } else {
        focusOrCreateMainWindow();
      }
    });
  });
}

app.on('will-quit', () => {
  try {
    globalShortcut.unregisterAll();
  } catch {
    // Ignore
  }
});

app.on('window-all-closed', () => {
  cleanupBeforeExit();
  app.quit();
});

app.on('before-quit', () => {
  cleanupBeforeExit();
  for (const handle of openFileHandles.values()) {
    void handle.close();
  }
  openFileHandles.clear();
});
