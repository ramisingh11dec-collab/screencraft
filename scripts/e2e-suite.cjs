/**
 * ScreenCraft End-to-End Electron Product Test Suite (`npm run test:e2e`)
 *
 * Exercises every core product workflow inside a real Electron + Chromium + WebCodecs runtime:
 *  1. Recorder UI, guided workflow stepper, capture modes & macOS permission banner
 *  2. Transparent floating recording overlay (#overlay) + IPC state/command round-trip
 *  3. Transparent full-screen custom area rubber-band dragger (#region-selector)
 *  4. Real MediaRecorder (video + audio) capture while window is parked -> disk save ->
 *     screencraft-media:// reload -> non-black paused & playing canvas decode +
 *     Loop 2 audio/video continuity + no double cursor + project delete
 *  5. Magnetic Multi-Clip Studio Editor: zero-overlap matrix (all aspect ratios & window sizes),
 *     zero inspector right-edge clipping, Zoom Focus X/Y live panning, Split Clip,
 *     Framed Studio Slide (not black!), Drag-and-Drop Reorder to Intro, Append Video Clip at end,
 *     Delete Clip, Undo/Redo, and 100% Free verification
 *  6. Real Mediabunny + WebCodecs multi-clip MP4 export (Framed Slide + Demo + Appended Video)
 *     + decoded MP4 verification (exact dimensions, duration, bright non-black frames)
 */

const { app, BrowserWindow, ipcMain, net, powerSaveBlocker, protocol } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const MEDIA_PROTOCOL = 'screencraft-media';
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

const projectRoot = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screencraft-e2e-'));
const projectsDir = path.join(tmpDir, 'projects');
fs.mkdirSync(projectsDir, { recursive: true });
const exportMp4Path = path.join(tmpDir, 'e2e-studio-export.mp4');
const exportGifPath = path.join(tmpDir, 'e2e-studio-export.gif');
const screenshotDir = process.env.E2E_SCREENSHOT_DIR || tmpDir;

const openHandles = new Map();
const results = [];
let recordedWebmBase64 = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, message) {
  if (!cond) throw new Error(`Assertion failed: ${message}`);
}

async function testCase(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    const dt = Date.now() - t0;
    results.push({ name, passed: true, dt });
    console.log(`  PASS  ${name} (${dt}ms)`);
  } catch (err) {
    const dt = Date.now() - t0;
    results.push({ name, passed: false, dt, error: err instanceof Error ? err.message : String(err) });
    console.error(`  FAIL  ${name} (${dt}ms): ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
}

async function runSuite() {
  console.log('\nScreenCraft End-to-End Electron Suite');
  console.log('-------------------------------------');

  await app.whenReady();

  // Register exact production media protocol handler backed by isolated tmpDir/projects
  protocol.handle(MEDIA_PROTOCOL, async (request) => {
    const url = new URL(request.url);
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return new Response('Not found', { status: 404 });
    const filePath = path.join(
      projectsDir,
      path.basename(decodeURIComponent(segments[0])),
      path.basename(decodeURIComponent(segments[1])),
    );
    if (!fs.existsSync(filePath)) return new Response('File not found', { status: 404 });

    const rangeHeader = request.headers.get('range');
    const contentType = filePath.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
    if (rangeHeader) {
      const stat = fs.statSync(filePath);
      const totalSize = stat.size;
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (match && totalSize > 0) {
        const start = Math.min(Number(match[1]), totalSize - 1);
        const requestedEnd = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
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
    const resp = await net.fetch(pathToFileURL(filePath).toString());
    return new Response(resp.body, {
      status: resp.status,
      headers: { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' },
    });
  });

  // Wire isolated test IPC handlers mirroring electron/main.ts
  let mockScreenPermission = 'denied';
  let mockAccessibilityGranted = true;
  let mockIsRunningFromDmg = false;
  let getSourcesCallCount = 0;
  let mockSubmittedRegion = null;
  let lastOverlayCommand = null;

  ipcMain.handle('system:permissions-status', () => ({
    platform: 'darwin',
    screenPermission: mockScreenPermission,
    accessibilityGranted: mockAccessibilityGranted,
    appIsPackaged: true,
    appBundlePath: mockIsRunningFromDmg
      ? '/Volumes/ScreenCraft 0.1.0/ScreenCraft.app'
      : '/Applications/ScreenCraft.app',
    isRunningFromDmg: mockIsRunningFromDmg,
    isInApplicationsFolder: !mockIsRunningFromDmg,
  }));
  ipcMain.handle('capture:get-sources', async () => {
    getSourcesCallCount += 1;
    return {
      sources: [],
      screenPermission: mockScreenPermission,
      appIsPackaged: true,
      nativePickerAvailable: true,
    };
  });
  ipcMain.handle('system:accessibility-status', () => ({
    granted: mockAccessibilityGranted,
    platform: 'darwin',
  }));
  ipcMain.handle('system:open-privacy-settings', async () => {});
  ipcMain.handle('system:relaunch', () => {});
  ipcMain.handle('system:move-to-applications', () => ({ moved: true }));
  ipcMain.handle('region:select', async () => mockSubmittedRegion);
  ipcMain.on('region:submit', (_e, region) => {
    mockSubmittedRegion = region;
  });
  ipcMain.on('overlay:command', (_e, cmd) => {
    lastOverlayCommand = cmd;
  });
  ipcMain.handle('projects:list', () => {
    return fs
      .readdirSync(projectsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(projectsDir, e.name, 'project.json')))
      .map((e) => JSON.parse(fs.readFileSync(path.join(projectsDir, e.name, 'project.json'), 'utf8')))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  ipcMain.handle('projects:load', (_e, id) => {
    const dir = path.join(projectsDir, path.basename(id));
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
    const telemetry = JSON.parse(fs.readFileSync(path.join(dir, 'telemetry.json'), 'utf8'));
    return {
      id: meta.id,
      name: meta.name,
      createdAt: meta.createdAt,
      dirPath: dir,
      screenVideoUrl: `${MEDIA_PROTOCOL}://local/${encodeURIComponent(meta.id)}/${encodeURIComponent(meta.screenFile)}`,
      telemetry,
    };
  });
  ipcMain.handle('projects:delete', (_e, id) => {
    const dir = path.join(projectsDir, path.basename(id));
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  });
  ipcMain.handle('export:save-dialog', async (_e, defaultFilename) =>
    typeof defaultFilename === 'string' && defaultFilename.toLowerCase().endsWith('.gif')
      ? exportGifPath
      : exportMp4Path,
  );
  ipcMain.handle('export:stream-begin', async (_e, filePath) => {
    const id = crypto.randomUUID();
    openHandles.set(id, await fs.promises.open(filePath, 'w'));
    return id;
  });
  ipcMain.handle('export:stream-write', async (_e, id, ab, pos) => {
    const h = openHandles.get(id);
    const buf = Buffer.from(ab);
    await h.write(buf, 0, buf.length, typeof pos === 'number' ? pos : null);
  });
  ipcMain.handle('export:stream-end', async (_e, id) => {
    const h = openHandles.get(id);
    if (h) {
      await h.close();
      openHandles.delete(id);
    }
  });
  ipcMain.handle('screenshot:capture', async () => null);
  ipcMain.handle('screenshot:copy-clipboard', () => true);
  ipcMain.handle('clipboard:copy-text', () => true);
  ipcMain.handle('screenshot:save-png', async () => null);
  ipcMain.handle('overlay:set-draw-mode', () => {});

  const mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    show: false,
    backgroundColor: '#0b0c10',
    webPreferences: {
      preload: path.join(projectRoot, 'dist-electron/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  const pageErrors = [];
  mainWin.webContents.on('render-process-gone', (_e, details) => {
    pageErrors.push(`render-process-gone: ${JSON.stringify(details)}`);
  });

  // ---------------------------------------------------------------------------
  // Test 1: Recorder UI, Workflow Stepper & macOS Permission Banner
  // ---------------------------------------------------------------------------
  await testCase('1. Recorder boots cleanly with workflow stepper & non-prompting permission checks', async () => {
    getSourcesCallCount = 0;
    mockScreenPermission = 'denied';
    mockIsRunningFromDmg = true;
    await mainWin.loadFile(path.join(projectRoot, 'dist/index.html'));
    await mainWin.webContents.executeJavaScript('window.localStorage.clear()');
    await mainWin.loadFile(path.join(projectRoot, 'dist/index.html'));
    await sleep(600);
    const check = await mainWin.webContents.executeJavaScript(`(() => {
      const txt = document.body.innerText;
      const headerBtns = [...document.querySelectorAll('header button')];
      const maxHeaderBtnHeight = Math.max(0, ...headerBtns.map(b => Math.round(b.getBoundingClientRect().height)));
      return {
        hasStepper: txt.includes('Capture') && txt.includes('Edit') && txt.includes('Export'),
        hasModes: txt.includes('Display') && txt.includes('Window') && txt.includes('Custom Area'),
        hasPermissionBanner: txt.includes('Screen Recording Permission Needed'),
        hasDmgBanner: txt.includes('Running Directly From a Disk Image (DMG)') && txt.includes('Move to /Applications & Relaunch'),
        hasRawIpcError: txt.includes('Failed to get sources'),
        maxHeaderBtnHeight,
      };
    })()`);
    assert(check.hasStepper, 'Guided 3-step workflow stepper missing');
    assert(check.hasModes, 'Display / Window / Custom Area switcher missing');
    assert(check.hasPermissionBanner, 'Screen Recording permission banner missing when denied');
    assert(check.hasDmgBanner, 'DMG install-location warning banner missing when running from /Volumes');
    assert(!check.hasRawIpcError, 'Raw IPC Failed to get sources error appeared');
    assert(check.maxHeaderBtnHeight > 0 && check.maxHeaderBtnHeight <= 36, `Header button wrapped vertically (${check.maxHeaderBtnHeight}px)`);
    assert(
      getSourcesCallCount === 0,
      `Expected capture:get-sources NOT to be called when denied (prevents macOS system dialog spam), got ${getSourcesCallCount} calls`,
    );
    mockIsRunningFromDmg = false;
  });

  // ---------------------------------------------------------------------------
  // Test 2: Transparent Floating Recording Overlay (#overlay)
  // ---------------------------------------------------------------------------
  await testCase('2. Floating recording overlay (#overlay) is transparent & interactive', async () => {
    const overlayWin = new BrowserWindow({
      width: 560,
      height: 104,
      show: false,
      frame: false,
      transparent: true,
      roundedCorners: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(projectRoot, 'dist-electron/preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    await overlayWin.loadFile(path.join(projectRoot, 'dist/index.html'), { hash: 'overlay' });
    await sleep(450);

    overlayWin.webContents.send('overlay:state', {
      phase: 'countdown',
      countdownValue: 3,
      elapsedMs: 0,
      clickCount: 0,
      telemetryPoints: 0,
      micLevel: 0,
      micEnabled: true,
    });
    await sleep(150);
    const cdText = await overlayWin.webContents.executeJavaScript('document.body.innerText');
    assert(cdText.includes('3') && cdText.includes('Get ready'), 'Countdown overlay did not render');

    overlayWin.webContents.send('overlay:state', {
      phase: 'recording',
      elapsedMs: 18400,
      clickCount: 5,
      telemetryPoints: 1100,
      micLevel: 0.72,
      micEnabled: true,
    });
    await sleep(150);

    const check = await overlayWin.webContents.executeJavaScript(`(() => {
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const rootBg = getComputedStyle(document.getElementById('root')).backgroundColor;
      const txt = document.body.innerText;
      const finishBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Finish'));
      if (finishBtn) finishBtn.click();
      return { htmlBg, bodyBg, rootBg, txt };
    })()`);
    await sleep(150);

    assert(check.htmlBg === 'rgba(0, 0, 0, 0)', `overlay html bg not transparent: ${check.htmlBg}`);
    assert(check.bodyBg === 'rgba(0, 0, 0, 0)', `overlay body bg not transparent: ${check.bodyBg}`);
    assert(check.rootBg === 'rgba(0, 0, 0, 0)', `overlay #root bg not transparent: ${check.rootBg}`);
    assert(check.txt.includes('00:18') && check.txt.includes('5'), 'Overlay timer/click count missing');
    assert(lastOverlayCommand === 'stop', `Expected Finish to emit stop command, got ${lastOverlayCommand}`);

    overlayWin.close();
  });

  // ---------------------------------------------------------------------------
  // Test 3: Transparent Custom Area Dragger (#region-selector)
  // ---------------------------------------------------------------------------
  await testCase('3. Custom Area dragger (#region-selector) is transparent & captures exact bounds', async () => {
    const selWin = new BrowserWindow({
      width: 1280,
      height: 720,
      show: false,
      frame: false,
      transparent: true,
      roundedCorners: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(projectRoot, 'dist-electron/preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    await selWin.loadFile(path.join(projectRoot, 'dist/index.html'), { hash: 'region-selector' });
    await sleep(450);
    selWin.webContents.send('region:init', {
      id: 1,
      width: 2560,
      height: 1440,
      scaleFactor: 2,
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
    });
    await sleep(200);

    selWin.webContents.sendInputEvent({ type: 'mouseDown', x: 200, y: 120, button: 'left', clickCount: 1 });
    await sleep(40);
    selWin.webContents.sendInputEvent({ type: 'mouseMove', x: 1000, y: 570, button: 'left' });
    await sleep(40);
    selWin.webContents.sendInputEvent({ type: 'mouseUp', x: 1000, y: 570, button: 'left', clickCount: 1 });
    await sleep(250);

    const selCheck = await selWin.webContents.executeJavaScript(`(() => {
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const rootBg = getComputedStyle(document.getElementById('root')).backgroundColor;
      const useBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Use Area'));
      const btnRect = useBtn ? useBtn.getBoundingClientRect() : null;
      const txt = document.body.innerText;
      if (useBtn) useBtn.click();
      return { htmlBg, bodyBg, rootBg, txt, btnHeight: btnRect ? Math.round(btnRect.height) : 0 };
    })()`);
    await sleep(200);

    assert(selCheck.htmlBg === 'rgba(0, 0, 0, 0)', 'region-selector html not transparent');
    assert(selCheck.bodyBg === 'rgba(0, 0, 0, 0)', 'region-selector body not transparent');
    assert(selCheck.rootBg === 'rgba(0, 0, 0, 0)', 'region-selector #root not transparent');
    assert(selCheck.txt.includes('800 × 450'), 'Expected 800 × 450 badge');
    assert(selCheck.btnHeight > 0 && selCheck.btnHeight <= 36, `Use Area button wrapped vertically (${selCheck.btnHeight}px)`);
    assert(mockSubmittedRegion && mockSubmittedRegion.pxWidth === 800 && mockSubmittedRegion.pxHeight === 450, 'Submitted region bounds mismatch');
    selWin.close();

    await mainWin.webContents.executeJavaScript(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Custom Area');
      if (!btn) throw new Error('Custom Area tab not found');
      btn.click();
    })()`);
    await sleep(300);
    const locked = await mainWin.webContents.executeJavaScript(
      `document.body.innerText.includes('Custom Area Locked') && document.body.innerText.includes('Record Area (800×450)')`,
    );
    assert(locked, 'RecorderView did not show locked custom area preview');
  });

  // ---------------------------------------------------------------------------
  // Test 4: Real Video+Audio MediaRecorder Capture While Parked -> Save -> Reload -> Loop 2 Audio + Delete
  // ---------------------------------------------------------------------------
  await testCase('4. Real combined video+audio MediaRecorder (parked) -> reload -> Loop 2 audio -> delete', async () => {
    const psb = powerSaveBlocker.start('prevent-app-suspension');
    mainWin.setContentProtection(true);
    mainWin.setIgnoreMouseEvents(true);
    mainWin.setOpacity(0.01);

    const webmBytes = await mainWin.webContents.executeJavaScript(`(async () => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const ctx = c.getContext('2d');
      const draw = (f) => {
        ctx.fillStyle = '#00e5a0';
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#ff5e3a';
        ctx.fillRect(40 + f * 8, 60, 220, 120);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 34px sans-serif';
        ctx.fillText('E2E CLIP ' + f, 60, 260);
      };
      draw(0);
      const videoStream = c.captureStream(30);
      const audioCtx = new AudioContext();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      gain.gain.value = 0.01;
      const dest = audioCtx.createMediaStreamDestination();
      osc.connect(gain);
      gain.connect(dest);
      osc.start();

      const combined = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';
      const rec = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      rec.start(100);
      for (let i = 1; i <= 26; i++) {
        draw(i);
        await new Promise(r => setTimeout(r, 40));
      }
      await new Promise(res => { rec.onstop = res; rec.stop(); });
      videoStream.getTracks().forEach(t => t.stop());
      dest.stream.getTracks().forEach(t => t.stop());
      osc.stop();
      await audioCtx.close();
      const ab = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer();
      return Array.from(new Uint8Array(ab));
    })()`);

    powerSaveBlocker.stop(psb);
    mainWin.setContentProtection(false);
    mainWin.setIgnoreMouseEvents(false);
    mainWin.setOpacity(1);

    const webmBuffer = Buffer.from(webmBytes);
    recordedWebmBase64 = webmBuffer.toString('base64');

    const projId = 'proj_e2e_live_recording';
    const projDir = path.join(projectsDir, projId);
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'screen.webm'), webmBuffer);
    fs.writeFileSync(
      path.join(projDir, 'telemetry.json'),
      JSON.stringify({
        fps: 60,
        durationMs: 1200,
        display: { width: 640, height: 360, scaleFactor: 1 },
        events: [
          { t: 100, x: 0.3, y: 0.3, type: 'move' },
          { t: 500, x: 0.5, y: 0.5, type: 'click', button: 'left' },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(projDir, 'project.json'),
      JSON.stringify({
        id: projId,
        name: 'E2E Live Capture',
        createdAt: new Date().toISOString(),
        durationMs: 1200,
        hasWebcam: false,
        telemetryEventCount: 2,
        screenFile: 'screen.webm',
      }),
    );

    mockScreenPermission = 'granted';
    await mainWin.loadFile(path.join(projectRoot, 'dist/index.html'));
    await sleep(500);

    await mainWin.webContents.executeJavaScript(`(() => {
      const card = [...document.querySelectorAll('[role="button"]')].find(el => el.textContent.includes('E2E Live Capture'));
      if (!card) throw new Error('Saved E2E Live Capture card not found');
      card.click();
    })()`);
    await sleep(1000);

    // Verify Enhanced Vector Cursor defaults OFF on real capture (prevents double macOS cursor!)
    const cursorDefaultCheck = await mainWin.webContents.executeJavaScript(`(async () => {
      const cursorTab = document.querySelector('[data-testid="inspector-tab-cursor"]');
      cursorTab?.click();
      await new Promise(r => setTimeout(r, 120));
      const vectorSw = document.querySelector('button[role="switch"][aria-label="Enhanced Vector Cursor"]');
      const rippleSw = document.querySelector('button[role="switch"][aria-label="Radial Click Ripples"]');
      const vectorCursorChecked = vectorSw?.getAttribute('aria-checked');
      const clickRippleChecked = rippleSw?.getAttribute('aria-checked');
      const backdropTab = document.querySelector('[data-testid="inspector-tab-backdrop"]');
      backdropTab?.click();
      return { vectorCursorChecked, clickRippleChecked };
    })()`);
    assert(
      cursorDefaultCheck.vectorCursorChecked === 'false' && cursorDefaultCheck.clickRippleChecked === 'true',
      `Real capture cursor defaults wrong (double-cursor risk): ${JSON.stringify(cursorDefaultCheck)}`,
    );

    const pausedCheck = await mainWin.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('video');
      const c = document.querySelector('canvas');
      const ctx = c.getContext('2d');
      const data = ctx.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5)).data;
      let mintPixels = 0;
      for (let i = 0; i < data.length; i += 40) {
        if (data[i+1] > 160 && data[i+2] > 100) mintPixels++;
      }
      return { readyState: v?.readyState, w: v?.videoWidth, h: v?.videoHeight, mintPixels };
    })()`);
    assert(pausedCheck.w === 640 && pausedCheck.h === 360, `Unexpected decoded video dims: ${JSON.stringify(pausedCheck)}`);
    assert(pausedCheck.mintPixels > 200, `Paused initial frame rendered black/blank: ${JSON.stringify(pausedCheck)}`);

    // Play Preview -> verify Loop 1 & Loop 2 audio/video stay active and unmuted
    await mainWin.webContents.executeJavaScript(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Play Preview'));
      if (!btn) throw new Error('Play Preview button not found');
      btn.click();
    })()`);
    await sleep(550);
    const playCheck = await mainWin.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('video');
      return { currentTime: v?.currentTime || 0, paused: v?.paused };
    })()`);
    assert(playCheck.currentTime > 0.15, `Playback did not advance: ${JSON.stringify(playCheck)}`);

    await sleep(1450);
    const loop2Check = await mainWin.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('video');
      const c = document.querySelector('canvas');
      const ctx = c.getContext('2d');
      const data = ctx.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5)).data;
      let mintPixels = 0;
      for (let i = 0; i < data.length; i += 40) {
        if (data[i+1] > 160 && data[i+2] > 100) mintPixels++;
      }
      return { paused: v?.paused, ended: v?.ended, muted: v?.muted, currentTime: v?.currentTime || 0, mintPixels };
    })()`);
    assert(
      !loop2Check.paused && !loop2Check.ended && !loop2Check.muted && loop2Check.mintPixels > 200,
      `Second loop broke audio/video playback: ${JSON.stringify(loop2Check)}`,
    );

    // Go back to Recorder and verify deleting the recording removes it cleanly
    await mainWin.webContents.executeJavaScript(`(() => {
      const capBtn = [...document.querySelectorAll('nav button')].find(b => b.textContent.includes('Capture'));
      if (capBtn) capBtn.click();
    })()`);
    await sleep(350);
    await mainWin.webContents.executeJavaScript(`(() => {
      const del = document.querySelector('button[title="Delete recording"]');
      if (!del) throw new Error('Delete recording button not found');
      del.click();
    })()`);
    await sleep(300);
    assert(!fs.existsSync(projDir), 'Project directory was not deleted from disk');
  });

  // ---------------------------------------------------------------------------
  // Test 5: Magnetic Multi-Clip Editor, Split, Framed Slide, Drag-Reorder, Add Clip & Zero Overlap
  // ---------------------------------------------------------------------------
  await testCase('5. Magnetic Multi-Clip Editor (Split, Framed Slide, Drag-Reorder, Add Clip, Zoom X/Y, Zero Overlap)', async () => {
    await mainWin.webContents.executeJavaScript(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Interactive Demo'));
      if (!btn) throw new Error('Interactive Demo button not found');
      btn.click();
    })()`);
    await sleep(600);

    const canvasTitle = await mainWin.webContents.executeJavaScript(
      `document.querySelector('canvas')?.getAttribute('title')`,
    );
    assert(canvasTitle === null, `Canvas still has hover title tooltip: "${canvasTitle}"`);

    const sizes = [
      { w: 1360, h: 860 },
      { w: 1024, h: 700 },
    ];
    const ratios = ['16:9', '9:16', '1:1', '4:3'];

    for (const sz of sizes) {
      mainWin.setSize(sz.w, sz.h);
      await sleep(220);
      for (const ratio of ratios) {
        await mainWin.webContents.executeJavaScript(`(() => {
          const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(ratio)});
          if (!btn) throw new Error('Aspect button not found: ' + ${JSON.stringify(ratio)});
          btn.click();
        })()`);
        await sleep(160);

        const layout = await mainWin.webContents.executeJavaScript(`(() => {
          const canvas = document.querySelector('canvas').getBoundingClientRect();
          const playBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Play Preview') || b.textContent.includes('Pause')).getBoundingClientRect();
          const ratioBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '16:9').getBoundingClientRect();
          const aside = document.querySelector('aside');
          const asideOverflow = aside ? aside.scrollWidth - aside.clientWidth : 0;
          return {
            canvasTop: Math.round(canvas.top),
            canvasBottom: Math.round(canvas.bottom),
            canvasW: Math.round(canvas.width),
            canvasH: Math.round(canvas.height),
            topBarBottom: Math.round(ratioBtn.bottom),
            playTop: Math.round(playBtn.top),
            asideOverflow,
          };
        })()`);
        assert(
          layout.canvasTop >= layout.topBarBottom,
          `Top overlap at ${sz.w}x${sz.h} ${ratio}: ${JSON.stringify(layout)}`,
        );
        assert(
          layout.canvasBottom <= layout.playTop,
          `Bottom Play/Pause overlap at ${sz.w}x${sz.h} ${ratio}: ${JSON.stringify(layout)}`,
        );
        assert(layout.canvasW >= 100 && layout.canvasH >= 100, `Canvas collapsed at ${sz.w}x${sz.h} ${ratio}`);
        assert(layout.asideOverflow <= 2, `Right Inspector horizontally clipped (${layout.asideOverflow}px) at ${sz.w}x${sz.h}`);
      }
    }

    // Reset to 1360x860 & 16:9, verify Add Zoom + Undo + NONE backdrop + Solar Ember restore
    mainWin.setSize(1360, 860);
    await sleep(200);
    await mainWin.webContents.executeJavaScript(`(() => {
      const b169 = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '16:9');
      b169?.click();
      const addZoom = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Add Zoom'));
      addZoom?.click();
    })()`);
    await sleep(200);
    assert(
      await mainWin.webContents.executeJavaScript(`document.body.innerText.includes('4 zooms')`),
      'Add Zoom did not increment zoom count from 3 to 4',
    );
    await mainWin.webContents.executeJavaScript(`document.querySelector('button[title^="Undo"]')?.click()`);
    await sleep(180);
    assert(
      await mainWin.webContents.executeJavaScript(`document.body.innerText.includes('3 zooms')`),
      'Undo did not restore 3 zooms',
    );

    await mainWin.webContents.executeJavaScript(`(() => {
      const noneBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim().toLowerCase() === 'none');
      noneBtn?.click();
    })()`);
    await sleep(120);
    assert(
      await mainWin.webContents.executeJavaScript(`document.body.innerText.includes('0%')`),
      'NONE backdrop did not set padding to 0%',
    );
    await mainWin.webContents.executeJavaScript(`document.querySelector('button[title="Solar Ember"]')?.click()`);
    await sleep(150);

    // Verify Focus X & Focus Y sliders pan live on canvas!
    const focusPanCheck = await mainWin.webContents.executeJavaScript(`(async () => {
      const zoomChip = document.querySelector('[data-zoom-block]');
      if (!zoomChip) throw new Error('Timeline zoom block not found');
      zoomChip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      zoomChip.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
      await new Promise(r => setTimeout(r, 150));

      const setRange = (label, val) => {
        const input = document.querySelector('input[type="range"][aria-label="' + label + '"]');
        if (!input) throw new Error('Slider not found: ' + label);
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, String(val));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const sampleHash = () => {
        const c = document.querySelector('canvas');
        const ctx = c.getContext('2d');
        const d = ctx.getImageData(Math.floor(c.width * 0.2), Math.floor(c.height * 0.2), Math.floor(c.width * 0.6), Math.floor(c.height * 0.6)).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 97) sum = (sum + d[i] * ((i % 7) + 1)) % 1000000007;
        return sum;
      };
      setRange('Focus X', 0.25);
      setRange('Focus Y', 0.25);
      await new Promise(r => setTimeout(r, 150));
      const h1 = sampleHash();
      setRange('Focus X', 0.75);
      setRange('Focus Y', 0.75);
      await new Promise(r => setTimeout(r, 150));
      const h2 = sampleHash();
      return { h1, h2, panned: h1 !== h2 };
    })()`);
    assert(focusPanCheck.panned, `Zoom Focus X/Y sliders did not pan canvas: ${JSON.stringify(focusPanCheck)}`);

    // 5a. Split video clip at playhead (~mid-clip)!
    const splitRes = await mainWin.webContents.executeJavaScript(`(async () => {
      const splitBtn = document.querySelector('[data-testid="split-clip-btn"]');
      if (!splitBtn) throw new Error('Split button not found');
      if (splitBtn.disabled) throw new Error('Split button unexpectedly disabled mid-clip');
      splitBtn.click();
      await new Promise(r => setTimeout(r, 180));
      return {
        videoClips: document.querySelectorAll('[data-clip-kind="video"]').length,
        hasTwoClipsText: document.body.innerText.includes('2 clips'),
      };
    })()`);
    assert(splitRes.videoClips === 2 && splitRes.hasTwoClipsText, `Split clip failed: ${JSON.stringify(splitRes)}`);

    // 5b. Insert Framed Studio Slide (+ Add Slide) and verify it renders a rich framed Studio card (NOT plain black!)
    await mainWin.webContents.executeJavaScript(`document.querySelector('[data-testid="add-slide-btn"]')?.click()`);
    await sleep(250);

    const slideCheck = await mainWin.webContents.executeJavaScript(`(() => {
      const txt = document.body.innerText;
      const c = document.querySelector('canvas');
      const ctx = c.getContext('2d');
      // Sample corner pixel (outer Studio Backdrop) and interior pixels (framed card + white typography)
      const corner = ctx.getImageData(12, 12, 1, 1).data;
      const center = ctx.getImageData(Math.floor(c.width * 0.2), Math.floor(c.height * 0.2), Math.floor(c.width * 0.6), Math.floor(c.height * 0.6)).data;
      let brightPixels = 0;
      for (let i = 0; i < center.length; i += 80) {
        if (center[i] + center[i+1] + center[i+2] > 180) brightPixels++;
      }
      const aside = document.querySelector('aside');
      const asideOverflow = aside ? aside.scrollWidth - aside.clientWidth : 0;
      return {
        hasFramedBadge: txt.includes('Slide · Framed'),
        hasOneSlide: txt.includes('1 slide'),
        slideCount: document.querySelectorAll('[data-clip-kind="slide"]').length,
        cornerBrightness: corner[0] + corner[1] + corner[2],
        brightPixels,
        asideOverflow,
      };
    })()`);
    assert(
      slideCheck.hasFramedBadge && slideCheck.hasOneSlide && slideCheck.slideCount === 1,
      `Framed Studio Slide did not insert cleanly: ${JSON.stringify(slideCheck)}`,
    );
    assert(
      slideCheck.cornerBrightness > 120 && slideCheck.brightPixels > 200,
      `Studio Slide rendered black/unframed instead of framed Studio card: ${JSON.stringify(slideCheck)}`,
    );
    assert(slideCheck.asideOverflow <= 2, `Slide Inspector clipped horizontally (${slideCheck.asideOverflow}px)`);

    // Capture verified Studio Slide screenshot (shows Framed Studio Card + magnetic track + unclipped Inspector!)
    const shotSlide = await mainWin.webContents.capturePage();
    fs.writeFileSync(path.join(screenshotDir, 'e2e-verified-slide.png'), shotSlide.toPNG());

    // Set slide duration to 1.0s for crisp export verification
    await mainWin.webContents.executeJavaScript(`(() => {
      const input = document.querySelector('input[type="range"][aria-label="Slide Duration"]');
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '1000');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    await sleep(150);

    // 5c. REAL DRAG-AND-DROP REORDER on the magnetic track: drag slide to slot 0 (Intro)!
    const dragCoords = await mainWin.webContents.executeJavaScript(`(() => {
      const slideEl = document.querySelector('[data-clip-kind="slide"]');
      const trackEl = document.querySelector('[data-testid="magnetic-clips-track"]');
      const s = slideEl.getBoundingClientRect();
      const t = trackEl.getBoundingClientRect();
      return {
        startX: Math.round(s.left + s.width / 2),
        startY: Math.round(s.top + s.height / 2),
        endX: Math.round(t.left + 12),
        endY: Math.round(s.top + s.height / 2),
        initialIndex: Number(slideEl.getAttribute('data-clip-index')),
      };
    })()`);
    assert(dragCoords.initialIndex > 0, `Expected slide to start after index 0 before drag test, got ${dragCoords.initialIndex}`);

    mainWin.webContents.sendInputEvent({ type: 'mouseDown', x: dragCoords.startX, y: dragCoords.startY, button: 'left', clickCount: 1 });
    await sleep(60);
    mainWin.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round((dragCoords.startX + dragCoords.endX) / 2), y: dragCoords.endY, button: 'left', modifiers: ['leftButtonDown'] });
    await sleep(60);
    mainWin.webContents.sendInputEvent({ type: 'mouseMove', x: dragCoords.endX, y: dragCoords.endY, button: 'left', modifiers: ['leftButtonDown'] });
    await sleep(60);
    mainWin.webContents.sendInputEvent({ type: 'mouseUp', x: dragCoords.endX, y: dragCoords.endY, button: 'left', clickCount: 1 });
    await sleep(250);

    const afterDragOrder = await mainWin.webContents.executeJavaScript(`(() => {
      return [...document.querySelectorAll('[data-clip-id]')].map(el => ({
        kind: el.getAttribute('data-clip-kind'),
        index: Number(el.getAttribute('data-clip-index')),
      }));
    })()`);
    assert(
      afterDragOrder[0]?.kind === 'slide',
      `Drag-and-drop reorder failed to move slide to Intro slot 0: ${JSON.stringify(afterDragOrder)}`,
    );

    // 5d. APPEND VIDEO CLIP AT END (+ Add Clip via real magenta WebM file import!)
    const appendRes = await mainWin.webContents.executeJavaScript(`(async () => {
      // Generate a distinct vivid-magenta real WebM clip so we can prove with 100% certainty it renders & exports!
      const mc = document.createElement('canvas');
      mc.width = 640;
      mc.height = 360;
      const mctx = mc.getContext('2d');
      const drawMag = (f) => {
        mctx.fillStyle = '#e600d6';
        mctx.fillRect(0, 0, 640, 360);
        mctx.fillStyle = '#ffffff';
        mctx.font = 'bold 40px sans-serif';
        mctx.fillText('APPENDED OUTRO ' + f, 80, 195);
      };
      drawMag(0);
      const vs = mc.captureStream(30);
      const rec = new MediaRecorder(vs, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      rec.start(100);
      for (let i = 1; i <= 20; i++) {
        drawMag(i);
        await new Promise(r => setTimeout(r, 50));
      }
      await new Promise(res => { rec.onstop = res; rec.stop(); });
      vs.getTracks().forEach(t => t.stop());
      const file = new File(chunks, 'Outro Demo.webm', { type: 'video/webm' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid="add-clip-file-input"]');
      if (!input) throw new Error('Add clip file input not found');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 900));
      const c = document.querySelector('canvas');
      const ctx = c.getContext('2d');
      const d = ctx.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5)).data;
      let magentaPixels = 0;
      for (let i = 0; i < d.length; i += 40) {
        if (d[i] > 180 && d[i+1] < 80 && d[i+2] > 160) magentaPixels++;
      }
      return {
        totalClips: document.querySelectorAll('[data-clip-id]').length,
        videoClips: document.querySelectorAll('[data-clip-kind="video"]').length,
        hasOutroLabel: document.body.innerText.includes('Outro Demo'),
        magentaPixels,
      };
    })()`);
    assert(
      appendRes.videoClips === 3 && appendRes.hasOutroLabel && appendRes.magentaPixels > 200,
      `Appended video clip failed to load/render vivid magenta frame: ${JSON.stringify(appendRes)}`,
    );

    // 5e. Delete split Part 2 (index 2) and verify Outro Demo remains as final clip [slide, video (Part 1), video (Outro Demo)]
    const deleteRes = await mainWin.webContents.executeJavaScript(`(async () => {
      const part2 = document.querySelector('[data-clip-index="2"]');
      if (!part2) throw new Error('Split Part 2 clip not found');
      part2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      await new Promise(r => setTimeout(r, 60));
      part2.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
      await new Promise(r => setTimeout(r, 150));
      const delBtn = document.querySelector('[data-testid="delete-selected-btn"]');
      if (!delBtn) throw new Error('Delete selected button not found');
      delBtn.click();
      await new Promise(r => setTimeout(r, 200));
      return [...document.querySelectorAll('[data-clip-id]')].map(el => ({
        kind: el.getAttribute('data-clip-kind'),
        text: el.textContent || '',
      }));
    })()`);
    assert(
      deleteRes.length === 3 &&
        deleteRes[0].kind === 'slide' &&
        deleteRes[1].kind === 'video' &&
        deleteRes[2].kind === 'video' &&
        deleteRes[2].text.includes('Outro Demo'),
      `Expected [slide, Part 1, Outro Demo] after deleting split Part 2, got ${JSON.stringify(deleteRes)}`,
    );

    const shot = await mainWin.webContents.capturePage();
    fs.writeFileSync(path.join(screenshotDir, 'e2e-verified-studio.png'), shot.toPNG());
  });

  // ---------------------------------------------------------------------------
  // Test 6: Real Mediabunny + WebCodecs Multi-Clip MP4 Export + Decoded Output Check
  // ---------------------------------------------------------------------------
  await testCase('6. Real Mediabunny + WebCodecs multi-clip MP4 export (Slide + Demo + Appended Video)', async () => {
    if (fs.existsSync(exportMp4Path)) fs.unlinkSync(exportMp4Path);

    await mainWin.webContents.executeJavaScript(`(() => {
      const exportBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Export' || b.textContent.includes('Export MP4'));
      exportBtn.click();
    })()`);
    await sleep(250);

    // Verify 100% Free UI (no paid/R2 cloud share tabs or pricing stubs) + multi-clip summary
    const modalCheck = await mainWin.webContents.executeJavaScript(`(() => {
      const txt = document.body.innerText;
      const lower = txt.toLowerCase();
      return {
        isFreeBadge: lower.includes('no watermark'),
        hasNoPaidCloud: !txt.includes('Cloudflare R2') && !txt.includes('$8/mo') && !txt.includes('$49'),
        includesClipsAndSlides: txt.includes('2 clips') && txt.includes('1 slide'),
      };
    })()`);
    assert(modalCheck.isFreeBadge && modalCheck.hasNoPaidCloud, `Paid/cloud stub still present: ${JSON.stringify(modalCheck)}`);
    assert(modalCheck.includesClipsAndSlides, `Export modal missing multi-clip/slide summary: ${JSON.stringify(modalCheck)}`);

    await mainWin.webContents.executeJavaScript(`(() => {
      const res720 = [...document.querySelectorAll('button')].find(b => b.textContent.trim().toLowerCase() === '720p');
      res720?.click();
      const fps30 = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '30 FPS');
      fps30?.click();
    })()`);
    await sleep(150);
    await mainWin.webContents.executeJavaScript(`(() => {
      const go = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Export 720P MP4'));
      if (!go) throw new Error('Export 720P MP4 button not found');
      go.click();
    })()`);

    let done = false;
    for (let i = 0; i < 90; i++) {
      await sleep(500);
      const txt = await mainWin.webContents.executeJavaScript('document.body.innerText');
      if (txt.includes('Export complete!')) {
        done = true;
        break;
      }
      if (txt.includes('WebCodecs export failed')) {
        throw new Error('Export modal reported error');
      }
    }
    assert(done, 'MP4 export timed out before completion');

    const stat = fs.statSync(exportMp4Path);
    assert(stat.size > 60_000, `Exported MP4 unexpectedly small: ${stat.size} bytes`);
    const header = Buffer.alloc(16);
    const fd = fs.openSync(exportMp4Path, 'r');
    fs.readSync(fd, header, 0, 16, 0);
    fs.closeSync(fd);
    assert(header.subarray(4, 8).toString('ascii') === 'ftyp', 'Exported MP4 missing ISO BMFF ftyp header');

    // Decode the actual exported multi-clip MP4 back inside Chromium: check BOTH start (Slide) and end (Appended Clip)!
    const mp4Buf = fs.readFileSync(exportMp4Path);
    const decoded = await mainWin.webContents.executeJavaScript(`(async () => {
      const bin = Uint8Array.from(atob(${JSON.stringify(mp4Buf.toString('base64'))}), ch => ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bin], { type: 'video/mp4' }));
      const v = document.createElement('video');
      v.src = url;
      v.muted = true;
      v.playsInline = true;
      v.style.cssText = 'position:fixed;top:0;left:0;width:320px;height:180px;opacity:0.01;';
      document.body.appendChild(v);
      await new Promise(res => { v.onloadeddata = res; v.onerror = res; setTimeout(res, 3000); });
      await v.play().catch(() => {});
      await new Promise(res => setTimeout(res, 400));
      v.pause();

      const c = document.createElement('canvas');
      c.width = v.videoWidth || 1;
      c.height = v.videoHeight || 1;
      const ctx = c.getContext('2d');
      ctx.drawImage(v, 0, 0);
      const d1 = ctx.getImageData(0, 0, c.width, c.height).data;
      let startBright = 0;
      for (let i = 0; i < d1.length; i += 400) {
        if (d1[i] + d1[i+1] + d1[i+2] > 100) startBright++;
      }
      const pngStart = c.toDataURL('image/png');

      // Seek into the appended vivid-magenta Outro Demo clip near the end of the exported MP4!
      v.currentTime = Math.max(0, v.duration - 0.5);
      await new Promise(res => { v.onseeked = res; setTimeout(res, 800); });
      await v.play().catch(() => {});
      await new Promise(res => setTimeout(res, 180));
      v.pause();
      ctx.drawImage(v, 0, 0);
      const d2 = ctx.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5)).data;
      let endMagenta = 0;
      for (let i = 0; i < d2.length; i += 40) {
        if (d2[i] > 170 && d2[i+1] < 90 && d2[i+2] > 150) endMagenta++;
      }

      const res = {
        w: v.videoWidth,
        h: v.videoHeight,
        duration: v.duration,
        startBright,
        endMagenta,
        pngStart,
      };
      v.remove();
      URL.revokeObjectURL(url);
      return res;
    })()`);
    fs.writeFileSync(
      path.join(screenshotDir, 'e2e-exported-mp4-frame.png'),
      Buffer.from(decoded.pngStart.split(',')[1], 'base64'),
    );
    assert(decoded.w === 1280 && decoded.h === 720, `Exported MP4 wrong dims: ${JSON.stringify({ w: decoded.w, h: decoded.h })}`);
    assert(decoded.duration >= 3.0, `Exported multi-clip MP4 duration too short (${decoded.duration}s)`);
    assert(decoded.startBright > 200, `Exported MP4 slide start frame decoded black: ${decoded.startBright}`);
    assert(decoded.endMagenta > 150, `Exported MP4 appended magenta outro clip missing/black: ${decoded.endMagenta}`);
  });

  // ---------------------------------------------------------------------------
  // Test 7: Real Animated GIF Export via ExportModal (GIF89a Verification)
  // ---------------------------------------------------------------------------
  await testCase('7. Real client-side Animated GIF export via ExportModal (GIF89a verification)', async () => {
    if (fs.existsSync(exportGifPath)) fs.unlinkSync(exportGifPath);

    await mainWin.webContents.executeJavaScript(`(() => {
      const gifBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('GIF'));
      if (!gifBtn) throw new Error('GIF format button not found');
      gifBtn.click();
    })()`);
    await sleep(160);

    await mainWin.webContents.executeJavaScript(`(() => {
      const res480 = [...document.querySelectorAll('button')].find(b => b.textContent.trim().toLowerCase() === '480p');
      res480?.click();
      const fps12 = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '12 FPS');
      fps12?.click();
    })()`);
    await sleep(160);

    await mainWin.webContents.executeJavaScript(`(() => {
      const go = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Export 480P GIF'));
      if (!go) throw new Error('Export 480P GIF button not found');
      go.click();
    })()`);

    let gifDone = false;
    for (let i = 0; i < 90; i++) {
      await sleep(400);
      const txt = await mainWin.webContents.executeJavaScript('document.body.innerText');
      if (txt.includes('Export complete!')) {
        gifDone = true;
        break;
      }
      if (txt.includes('export failed')) {
        throw new Error('GIF export modal reported error');
      }
    }
    assert(gifDone, 'Animated GIF export timed out before completion');

    const stat = fs.statSync(exportGifPath);
    assert(stat.size > 40_000, `Exported GIF unexpectedly small: ${stat.size} bytes`);
    const buf = fs.readFileSync(exportGifPath);
    assert(buf.subarray(0, 6).toString('ascii') === 'GIF89a', 'Exported GIF missing GIF89a header');
    assert(buf[buf.length - 1] === 0x3b, 'Exported GIF missing 0x3B trailer byte');
  });

  // ---------------------------------------------------------------------------
  // Test 8: Extension In-Page Shadow-DOM Studio Overlay (Draw, Privacy Blur, Cursor FX, Telemetry)
  // ---------------------------------------------------------------------------
  await testCase('8. Extension In-Page Shadow-DOM Overlay (Draw, Privacy Blur, Spotlight & Click Telemetry)', async () => {
    const overlayBundlePath = path.join(projectRoot, 'dist-extension/content-studio-overlay.js');
    assert(fs.existsSync(overlayBundlePath), 'dist-extension/content-studio-overlay.js missing — run npm run build:extension first');
    const overlayBundleSrc = fs.readFileSync(overlayBundlePath, 'utf8');

    const fixturePath = path.join(tmpDir, 'overlay-test-page.html');
    fs.writeFileSync(
      fixturePath,
      `<!doctype html><html><body style="margin:0;padding:48px;background:#ffffff;font-family:system-ui;">
        <h1 style="margin:0 0 16px;">Demo SaaS Dashboard</h1>
        <div id="secret-email" style="display:inline-block;padding:10px 16px;background:#f4f4f5;border-radius:8px;">founder@acme-corp.io</div>
        <div id="secret-api-key" style="display:inline-block;margin-left:12px;padding:10px 16px;background:#fef2f2;border-radius:8px;">sk_live_982341098234</div>
        <div style="margin-top:24px;">
          <button id="cta-button" style="padding:12px 24px;background:#ff5e3a;color:#fff;border:none;border-radius:999px;font-weight:700;">Launch Campaign</button>
        </div>
      </body></html>`,
    );

    const extWin = new BrowserWindow({
      width: 1200,
      height: 760,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    await extWin.loadFile(fixturePath);
    await sleep(300);

    // Inject the real built MV3 overlay bundle into the page
    await extWin.webContents.executeJavaScript(overlayBundleSrc);
    await sleep(150);

    const suiteResult = await extWin.webContents.executeJavaScript(`(async () => {
      const emitted = [];
      window.addEventListener('screencraft:runtime-message', (ev) => emitted.push(ev.detail));

      const api = window.__screencraftOverlaySuiteV2;
      if (!api) throw new Error('__screencraftOverlaySuiteV2 not attached');

      // Regression check: concurrent startCountdown + beginRecordingSession with slow getUserMedia
      // must NEVER create duplicate webcam bubbles!
      let stoppedTracks = 0;
      const origGUM = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: () => new Promise((resolve) => {
            setTimeout(() => {
              const fakeCanvas = document.createElement('canvas');
              fakeCanvas.width = 64; fakeCanvas.height = 64;
              const s = fakeCanvas.captureStream(5);
              s.getTracks().forEach((t) => {
                const origStop = t.stop.bind(t);
                t.stop = () => { stoppedTracks += 1; origStop(); };
              });
              resolve(s);
            }, 140);
          }),
        },
      });

      api.startCountdown(2, { webcamEnabled: true });
      api.beginRecordingSession({ micEnabled: true, pushToTalk: false, webcamEnabled: true, showDock: true });
      await new Promise(r => setTimeout(r, 260));

      const host = document.getElementById('screencraft-studio-overlay-host');
      const shadow = host?.shadowRoot;
      if (!host || !shadow) throw new Error('Shadow DOM overlay host missing');

      const webcamCountDuringRec = shadow.querySelectorAll('.sc-webcam').length;
      // Turn webcam off via dock toggle and verify 0 bubbles & tracks stopped
      shadow.querySelector('[data-cmd="cam-toggle"]').click();
      await new Promise(r => setTimeout(r, 50));
      const webcamCountAfterToggleOff = shadow.querySelectorAll('.sc-webcam').length;
      if (origGUM) {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getUserMedia: origGUM },
        });
      }

      const dockVisible = shadow.querySelector('.sc-dock-wrap')?.classList.contains('visible');

      // 1. Click webpage CTA -> should record 1 auto-zoom click telemetry event
      const cta = document.getElementById('cta-button');
      const ctaRect = cta.getBoundingClientRect();
      cta.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true,
        clientX: ctaRect.left + ctaRect.width / 2,
        clientY: ctaRect.top + ctaRect.height / 2,
        button: 0,
      }));

      // 2. Toggle Privacy Blur and click two sensitive DOM elements
      const blurBtn = shadow.querySelector('[data-cmd="blur-toggle"]');
      blurBtn.click();
      await new Promise(r => setTimeout(r, 60));

      const emailEl = document.getElementById('secret-email');
      const keyEl = document.getElementById('secret-api-key');
      emailEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      keyEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      await new Promise(r => setTimeout(r, 60));

      const emailBlurred = emailEl.getAttribute('data-screencraft-blurred') === '1';
      const emailFilter = getComputedStyle(emailEl).filter;
      const keyBlurred = keyEl.getAttribute('data-screencraft-blurred') === '1';
      const blurredCountMid = api.getState().blurredCount;

      // 3. Click 1-click Highlight button -> draw Highlighter stroke -> verify Undo + Redo + Text + Eraser!
      const hlBtn = shadow.querySelector('[data-cmd="highlight-quick"]');
      hlBtn.click();
      await new Promise(r => setTimeout(r, 80));

      const canvas = shadow.querySelector('canvas.sc-canvas');
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 260, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 340, clientY: 310, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 480, clientY: 280, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 480, clientY: 280, button: 0 }));
      await new Promise(r => setTimeout(r, 60));

      // 3b. Click Text tool -> click canvas -> type letters that collide with hotkeys ('h','d','t','o','v','a','r','e')!
      // Verify text input box stays open, host page NEVER receives the keys, and Enter commits the text stroke!
      let hostGotKeyWhileTyping = false;
      const hostKeyTrap = () => { hostGotKeyWhileTyping = true; };
      document.addEventListener('keydown', hostKeyTrap);

      shadow.querySelector('[data-cmd="text-quick"]').click();
      await new Promise(r => setTimeout(r, 40));
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 240, clientY: 190, button: 0 }));
      await new Promise(r => setTimeout(r, 40));

      const textBox = shadow.querySelector('.sc-text-box');
      const textInput = shadow.querySelector('.sc-text-input');
      const textBoxVisibleBeforeTyping = Boolean(textBox && getComputedStyle(textBox).display !== 'none');

      // Type "Hello Demo" char by char dispatching real composed Shadow DOM keydown events!
      const phrase = 'Hello Demo';
      for (const ch of phrase) {
        const kd = new KeyboardEvent('keydown', { key: ch, bubbles: true, composed: true });
        textInput.dispatchEvent(kd);
        textInput.value += ch;
      }
      const textBoxStillOpenWhileTyping = Boolean(textBox && getComputedStyle(textBox).display !== 'none') && textInput.value === phrase;
      textInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
      await new Promise(r => setTimeout(r, 50));
      document.removeEventListener('keydown', hostKeyTrap);

      const strokeCountAfterDraw = api.getState().strokeCount;
      const ctx = canvas.getContext('2d');
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let drawnPixels = 0;
      for (let i = 3; i < px.length; i += 64) {
        if (px[i] > 40) drawnPixels++;
      }

      shadow.querySelector('[data-draw-action="undo"]').click();
      await new Promise(r => setTimeout(r, 40));
      const strokeCountAfterUndo = api.getState().strokeCount;
      shadow.querySelector('[data-draw-action="redo"]').click();
      await new Promise(r => setTimeout(r, 40));
      const strokeCountAfterRedo = api.getState().strokeCount;

      // 4. Cycle Cursor FX until Spotlight is active and verify readable label!
      const fxBtn = shadow.querySelector('[data-cmd="cursor-fx"]');
      fxBtn.click(); // halo
      const haloLabel = shadow.querySelector('.sc-fx-label')?.textContent?.trim();
      fxBtn.click(); // spotlight
      await new Promise(r => setTimeout(r, 50));
      const spotlightEl = shadow.querySelector('.sc-spotlight');
      const spotlightActive = Boolean(spotlightEl && getComputedStyle(spotlightEl).display === 'block');
      const spotlightLabel = shadow.querySelector('.sc-fx-label')?.textContent?.trim();
      const fxMode = api.getState().cursorFx;

      const clickTelemetryCount = emitted.filter((m) => m.type === 'SC_TELEMETRY_EVENT' && m.event?.type === 'click').length;

      // 5. Teardown overlay -> ALL blurred elements MUST be automatically restored!
      api.teardownOverlay();
      await new Promise(r => setTimeout(r, 60));

      return {
        dockVisible,
        webcamCountDuringRec,
        webcamCountAfterToggleOff,
        stoppedTracks,
        clickTelemetryCount,
        emailBlurred,
        emailFilter,
        keyBlurred,
        blurredCountMid,
        strokeCountAfterDraw,
        textBoxVisibleBeforeTyping,
        textBoxStillOpenWhileTyping,
        hostGotKeyWhileTyping,
        drawnPixels,
        strokeCountAfterUndo,
        strokeCountAfterRedo,
        haloLabel,
        spotlightLabel,
        spotlightActive,
        fxMode,
        emailRestoredAfterStop: emailEl.getAttribute('data-screencraft-blurred') === null,
        keyRestoredAfterStop: keyEl.getAttribute('data-screencraft-blurred') === null,
        hostRemovedAfterStop: document.getElementById('screencraft-studio-overlay-host') === null,
      };
    })()`);

    extWin.close();

    assert(suiteResult.dockVisible, 'Shadow-DOM floating dock did not become visible');
    assert(
      suiteResult.webcamCountDuringRec === 1 && suiteResult.webcamCountAfterToggleOff === 0 && suiteResult.stoppedTracks >= 1,
      `Duplicate or leaked webcam bubble regression: ${JSON.stringify({ during: suiteResult.webcamCountDuringRec, after: suiteResult.webcamCountAfterToggleOff, stopped: suiteResult.stoppedTracks })}`,
    );
    assert(suiteResult.clickTelemetryCount === 1, `Expected exactly 1 webpage click telemetry event (dock clicks excluded), got ${suiteResult.clickTelemetryCount}`);
    assert(
      suiteResult.emailBlurred && suiteResult.keyBlurred && suiteResult.blurredCountMid === 2 && suiteResult.emailFilter.includes('blur'),
      `Live Privacy Blur failed: ${JSON.stringify(suiteResult)}`,
    );
    assert(
      suiteResult.textBoxVisibleBeforeTyping && suiteResult.textBoxStillOpenWhileTyping && !suiteResult.hostGotKeyWhileTyping,
      `Text tool typing regression (disappeared on keystroke or leaked key to host page): ${JSON.stringify({ visible: suiteResult.textBoxVisibleBeforeTyping, stayedOpen: suiteResult.textBoxStillOpenWhileTyping, leakedToHost: suiteResult.hostGotKeyWhileTyping })}`,
    );
    assert(
      suiteResult.strokeCountAfterDraw === 2 && suiteResult.drawnPixels > 20 && suiteResult.strokeCountAfterUndo === 1 && suiteResult.strokeCountAfterRedo === 2,
      `Live Highlight / Text / Undo / Redo canvas check failed: ${JSON.stringify(suiteResult)}`,
    );
    assert(
      suiteResult.spotlightActive && suiteResult.fxMode === 'spotlight' && suiteResult.haloLabel === 'Halo' && suiteResult.spotlightLabel === 'Spotlight',
      `Cursor Spotlight FX failed: ${JSON.stringify(suiteResult)}`,
    );
    assert(
      suiteResult.emailRestoredAfterStop && suiteResult.keyRestoredAfterStop && suiteResult.hostRemovedAfterStop,
      `Overlay teardown failed to restore blurred elements / remove host: ${JSON.stringify(suiteResult)}`,
    );
  });

  // ---------------------------------------------------------------------------
  // Test 9: Studio Editor Live Highlight, Privacy Blur, Cursor Halo & Spotlight
  // ---------------------------------------------------------------------------
  await testCase('9. Studio Editor Live Highlight, Privacy Blur & Cursor Highlight Halo / Spotlight', async () => {
    // Close ExportModal if still open from Test 7
    await mainWin.webContents.executeJavaScript(`(() => {
      const closeBtn = [...document.querySelectorAll('button')].find(b => b.querySelector('svg.lucide-x'));
      closeBtn?.click();
    })()`);
    await sleep(180);

    // Select a video clip so canvas drawing tools are active
    await mainWin.webContents.executeJavaScript(`(() => {
      const vidClip = document.querySelector('[data-clip-kind="video"]');
      vidClip?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      vidClip?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
    })()`);
    await sleep(180);

    const studioToolsRes = await mainWin.webContents.executeJavaScript(`(async () => {
      const bar = document.querySelector('[data-testid="studio-annotation-bar"]');
      if (!bar) throw new Error('Studio annotation bar missing');

      // 1. Draw Highlight stroke on canvas
      bar.querySelector('[data-studio-tool="highlight"]').click();
      await new Promise(r => setTimeout(r, 80));
      const canvas = document.querySelector('canvas');
      const r = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width * 0.3, clientY: r.top + r.height * 0.4, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width * 0.65, clientY: r.top + r.height * 0.45, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + r.width * 0.65, clientY: r.top + r.height * 0.45, button: 0 }));
      await new Promise(r => setTimeout(r, 80));

      // 2. Draw Privacy Blur box on canvas
      bar.querySelector('[data-studio-tool="blur"]').click();
      await new Promise(r => setTimeout(r, 80));
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width * 0.25, clientY: r.top + r.height * 0.55, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width * 0.55, clientY: r.top + r.height * 0.72, button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + r.width * 0.55, clientY: r.top + r.height * 0.72, button: 0 }));
      await new Promise(r => setTimeout(r, 100));

      // 3. Add Text callout on Studio canvas (type "Hello Studio" & click Add)
      bar.querySelector('[data-studio-tool="text"]').click();
      await new Promise(r => setTimeout(r, 60));
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width * 0.45, clientY: r.top + r.height * 0.3, button: 0 }));
      await new Promise(r => setTimeout(r, 80));
      const studioTxtInput = document.querySelector('input[placeholder*="callout"]');
      if (!studioTxtInput) throw new Error('Studio inline text input did not appear');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(studioTxtInput, 'Hello Studio');
      studioTxtInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 40));
      const addBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add');
      addBtn?.click();
      await new Promise(r => setTimeout(r, 100));

      // Switch to Draw inspector tab and confirm Overlays (3)
      const drawTab = [...document.querySelectorAll('aside button')].find(b => b.textContent.trim() === 'Draw');
      drawTab?.click();
      await new Promise(r => setTimeout(r, 120));
      const hasThreeOverlays = document.body.innerText.toLowerCase().includes('overlays (3)');

      // Switch to Cursor tab -> verify Highlight Cursor Halo & Cursor Spotlight toggles exist & toggle ON!
      const cursorTab = document.querySelector('[data-testid="inspector-tab-cursor"]');
      cursorTab?.click();
      await new Promise(r => setTimeout(r, 100));
      const hasHaloText = document.body.innerText.includes('Highlight Cursor Halo');
      const hasSpotlightText = document.body.innerText.includes('Cursor Spotlight');
      const haloSw = document.querySelector('button[role="switch"][aria-label="Highlight Cursor Halo"]');
      const spotSw = document.querySelector('button[role="switch"][aria-label="Cursor Spotlight"]');
      haloSw?.click();
      spotSw?.click();
      await new Promise(r => setTimeout(r, 120));
      const haloChecked = haloSw?.getAttribute('aria-checked');
      const spotlightChecked = spotSw?.getAttribute('aria-checked');

      return { hasThreeOverlays, hasHaloText, hasSpotlightText, haloChecked, spotlightChecked };
    })()`);

    assert(studioToolsRes.hasThreeOverlays, `Studio canvas Highlight + Privacy Blur + Text did not register 3 overlays: ${JSON.stringify(studioToolsRes)}`);
    assert(
      studioToolsRes.hasHaloText && studioToolsRes.hasSpotlightText && studioToolsRes.haloChecked === 'true' && studioToolsRes.spotlightChecked === 'true',
      `Studio Cursor Halo / Spotlight toggles failed: ${JSON.stringify(studioToolsRes)}`,
    );
  });

  // ---------------------------------------------------------------------------
  // Test 10: Doc-Style Video Editing, Captions, Glass Loupe, Device Frames, Cmd+K & Target Size
  // ---------------------------------------------------------------------------
  await testCase('10. Doc-Style Transcript Cutting, Burn-In Captions, Glass Loupe, MacBook Frame & Cmd+K', async () => {
    const v4Res = await mainWin.webContents.executeJavaScript(`(async () => {
      // 1. Open Doc tab & verify interactive demo transcript loaded with fillers + pause
      document.querySelector('[data-testid="inspector-tab-doc"]').click();
      await new Promise(r => setTimeout(r, 140));
      const wordsBefore = document.querySelectorAll('[data-word-id]').length;
      const clipsBefore = document.querySelectorAll('[data-clip-kind="video"]').length;

      // 2. Click Remove Fillers & Shorten Pauses -> video timeline splits & cuts cleanly!
      document.querySelector('[data-testid="remove-fillers-btn"]').click();
      await new Promise(r => setTimeout(r, 100));
      document.querySelector('[data-testid="shorten-pauses-btn"]').click();
      await new Promise(r => setTimeout(r, 120));
      const deletedAfterCuts = document.querySelectorAll('[data-word-deleted="true"]').length;
      const clipsAfterDocCut = document.querySelectorAll('[data-clip-kind="video"]').length;

      // 3. Toggle Burn-In Captions ON
      const capSw = document.querySelector('[data-testid="toggle-captions-switch"]');
      capSw.click();
      await new Promise(r => setTimeout(r, 120));
      const captionsOn = capSw.getAttribute('aria-checked') === 'true';

      // 4. Restore all cut transcript words losslessly
      document.querySelector('[data-testid="restore-transcript-btn"]').click();
      await new Promise(r => setTimeout(r, 120));
      const deletedAfterRestore = document.querySelectorAll('[data-word-deleted="true"]').length;

      // 5. Switch to Cursor tab -> activate Glass Magnifying Loupe
      document.querySelector('[data-testid="inspector-tab-cursor"]').click();
      await new Promise(r => setTimeout(r, 100));
      document.querySelector('[data-zoom-mode="loupe"]').click();
      await new Promise(r => setTimeout(r, 140));
      const loupeActive = document.querySelector('[data-zoom-mode="loupe"]').className.includes('14f195');

      // 6. Switch to Backdrop tab -> activate MacBook Device Frame
      document.querySelector('[data-testid="inspector-tab-backdrop"]').click();
      await new Promise(r => setTimeout(r, 100));
      document.querySelector('[data-device-frame="macbook"]').click();
      await new Promise(r => setTimeout(r, 140));
      const macbookActive = document.querySelector('[data-device-frame="macbook"]').className.includes('ff5e3a');

      // 7. Open Cmd+K Command Palette, filter for "loupe", execute command
      document.querySelector('[data-testid="open-command-palette-btn"]').click();
      await new Promise(r => setTimeout(r, 100));
      const palInput = document.querySelector('[data-testid="command-palette-input"]');
      const paletteOpened = Boolean(palInput);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(palInput, 'loupe');
      palInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 80));
      document.querySelector('[data-command-id="toggle-loupe"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      const paletteClosedAfterRun = !document.querySelector('[data-testid="command-palette"]');

      // 8. Verify Screenshot Studio launches cleanly from Editor with frame & closes
      document.querySelector('[data-testid="open-screenshot-studio-btn"]').click();
      await new Promise(r => setTimeout(r, 140));
      const shotOpen = Boolean(document.querySelector('[data-testid="screenshot-studio-modal"]'));
      const copyEnabled = !document.querySelector('[data-testid="screenshot-copy-btn"]').disabled;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise(r => setTimeout(r, 100));
      const shotClosed = !document.querySelector('[data-testid="screenshot-studio-modal"]');

      // 9. Open Export Modal & verify Target Size (<10 MB GitHub) limiter updates cleanly
      const exportBtn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Export' || b.textContent.includes('Export MP4'));
      exportBtn.click();
      await new Promise(r => setTimeout(r, 120));
      const target10Btn = document.querySelector('[data-target-size="10"]');
      target10Btn.click();
      await new Promise(r => setTimeout(r, 100));
      const target10Selected = target10Btn.className.includes('14f195');
      const closeX = [...document.querySelectorAll('button')].find(b => b.querySelector('svg.lucide-x'));
      closeX?.click();
      await new Promise(r => setTimeout(r, 100));

      return {
        wordsBefore,
        clipsBefore,
        deletedAfterCuts,
        clipsAfterDocCut,
        captionsOn,
        deletedAfterRestore,
        loupeActive,
        macbookActive,
        paletteOpened,
        paletteClosedAfterRun,
        shotOpen,
        copyEnabled,
        shotClosed,
        target10Selected,
      };
    })()`);

    assert(v4Res.wordsBefore >= 20, `Demo transcript did not load: ${JSON.stringify(v4Res)}`);
    assert(v4Res.deletedAfterCuts >= 3 && v4Res.clipsAfterDocCut > v4Res.clipsBefore, `Doc-style filler/pause cut did not split video clips: ${JSON.stringify(v4Res)}`);
    assert(v4Res.captionsOn && v4Res.deletedAfterRestore === 0, `Captions toggle or lossless restore failed: ${JSON.stringify(v4Res)}`);
    assert(v4Res.loupeActive && v4Res.macbookActive, `Glass Loupe or MacBook device frame failed: ${JSON.stringify(v4Res)}`);
    assert(v4Res.paletteOpened && v4Res.paletteClosedAfterRun, `Cmd+K Command Palette round-trip failed: ${JSON.stringify(v4Res)}`);
    assert(v4Res.shotOpen && v4Res.copyEnabled && v4Res.shotClosed, `Screenshot Studio round-trip failed: ${JSON.stringify(v4Res)}`);
    assert(v4Res.target10Selected, `Target size <10 MB option failed: ${JSON.stringify(v4Res)}`);
  });

  // ---------------------------------------------------------------------------
  // Test 11: Recorder Screenshot Mode, Teleprompter Notes & Present Whiteboard HUD
  // ---------------------------------------------------------------------------
  await testCase('11. Recorder Teleprompter Notes, Screenshot Modal & Overlay Present Whiteboard', async () => {
    // Navigate back to Capture step via WorkflowHeader
    const recorderRes = await mainWin.webContents.executeJavaScript(`(async () => {
      const capBtn = [...document.querySelectorAll('header button')].find(b => b.textContent.includes('Capture'));
      capBtn?.click();
      await new Promise(r => setTimeout(r, 250));
      document.querySelector('[data-testid="recorder-teleprompter-btn"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      const notesVisible = Boolean(document.querySelector('[data-testid="teleprompter-panel"]'));
      document.querySelector('[data-testid="recorder-screenshot-btn"]')?.click();
      await new Promise(r => setTimeout(r, 120));
      const shotModalOpen = Boolean(document.querySelector('[data-testid="screenshot-studio-modal"]'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return { notesVisible, shotModalOpen };
    })()`);

    assert(recorderRes.notesVisible && recorderRes.shotModalOpen, `Recorder Teleprompter / Screenshot modal failed: ${JSON.stringify(recorderRes)}`);

    // Verify Present Mode Blank Whiteboard ("Board (2)") in Overlay HUD
    const hudWin = new BrowserWindow({
      width: 900,
      height: 600,
      show: false,
      transparent: true,
      frame: false,
      webPreferences: {
        preload: path.join(projectRoot, 'dist-electron/preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    await hudWin.loadFile(path.join(projectRoot, 'dist/index.html'), { hash: 'overlay' });
    await sleep(300);
    const boardCheck = await hudWin.webContents.executeJavaScript(`(async () => {
      const hlBtn = [...document.querySelectorAll('button')].find(b => (b.title || '').includes('Highlighter'));
      hlBtn?.click();
      await new Promise(r => setTimeout(r, 120));
      const boardBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Board (2)'));
      boardBtn?.click();
      await new Promise(r => setTimeout(r, 120));
      const rootDiv = document.querySelector('#root > div');
      const boardActive = rootDiv?.className.includes('bg-[#0f131d]');
      return { hasBoardBtn: Boolean(boardBtn), boardActive };
    })()`);
    hudWin.destroy();
    assert(boardCheck.hasBoardBtn && boardCheck.boardActive, `Overlay Present Whiteboard mode failed: ${JSON.stringify(boardCheck)}`);
  });

  // ---------------------------------------------------------------------------
  // Test 12: VoiceFlow Dictation Studio, Custom Glossary, Local Insights & Live Captions Toggle
  // ---------------------------------------------------------------------------
  await testCase('12. VoiceFlow Dictation Studio, Custom Glossary Rewrite, Local Insights & Live Captions Toggle', async () => {
    const vfRes = await mainWin.webContents.executeJavaScript(`(async () => {
      // 1. Toggle Live Captions pill in Recorder dock
      const liveCapBtn = document.querySelector('[data-testid="live-script-toggle"]');
      liveCapBtn?.click();
      await new Promise(r => setTimeout(r, 80));
      const liveCaptionsOn = Boolean(liveCapBtn?.textContent?.includes('Live Captions On'));

      // 2. Open VoiceFlow Studio from Recorder header
      document.querySelector('[data-testid="recorder-voiceflow-btn"]')?.click();
      await new Promise(r => setTimeout(r, 140));
      const modalOpen = Boolean(document.querySelector('[data-testid="voiceflow-studio-modal"]'));

      // 3. Switch to Glossary tab & add a custom brand term ("Tailscale")
      document.querySelector('[data-voice-tab="glossary"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      const termInput = document.querySelector('[data-testid="glossary-term-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(termInput, 'Tailscale');
      termInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 40));
      document.querySelector('[data-testid="glossary-add-btn"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      const hasTailscaleTag = Boolean(document.querySelector('[data-glossary-term="Tailscale"]'));

      // 4. Switch back to Dictate tab, type rough text with fillers & split brand names, click Polish with Glossary
      document.querySelector('[data-voice-tab="dictate"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      const composer = document.querySelector('[data-testid="voiceflow-composer"]');
      const taSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      taSetter.call(composer, 'Um, connect tail scale and screen craft to github, uh, today.');
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 40));
      document.querySelector('[data-testid="voiceflow-polish-btn"]')?.click();
      await new Promise(r => setTimeout(r, 120));
      const polishedText = composer.value;

      // 5. Switch to Insights tab & verify stats updated locally (word count + history entry)
      document.querySelector('[data-voice-tab="insights"]')?.click();
      await new Promise(r => setTimeout(r, 100));
      const insightsHasHistory = document.body.innerText.includes('Recent Dictations (1)');

      // 6. Close VoiceFlow modal via Escape
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise(r => setTimeout(r, 100));
      const closedCleanly = !document.querySelector('[data-testid="voiceflow-studio-modal"]');

      return {
        liveCaptionsOn,
        modalOpen,
        hasTailscaleTag,
        polishedText,
        insightsHasHistory,
        closedCleanly,
      };
    })()`);

    assert(vfRes.liveCaptionsOn && vfRes.modalOpen, `VoiceFlow modal / Live Captions toggle failed: ${JSON.stringify(vfRes)}`);
    assert(vfRes.hasTailscaleTag, `Custom Glossary add term failed: ${JSON.stringify(vfRes)}`);
    assert(
      vfRes.polishedText === 'Connect Tailscale and ScreenCraft to GitHub today.',
      `VoiceFlow Polish with Glossary output mismatch: ${JSON.stringify(vfRes)}`,
    );
    assert(vfRes.insightsHasHistory && vfRes.closedCleanly, `VoiceFlow Insights / Escape close failed: ${JSON.stringify(vfRes)}`);
  });

  // ---------------------------------------------------------------------------
  // Test 13: Draggable Placed Text (Extension Overlay + Studio Canvas) & MV3 Self-Hosted ORT/Permissions
  // ---------------------------------------------------------------------------
  await testCase('13. Draggable Placed Text on Hover (Extension + Studio) & MV3 Package Integrity', async () => {
    // 1. Verify Extension MV3 manifest & self-hosted ORT Whisper + permissions files
    const extDir = path.join(projectRoot, 'dist-extension');
    const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
    assert(
      Array.isArray(manifest.host_permissions) &&
        manifest.host_permissions.includes('https://*/*') &&
        manifest.host_permissions.includes('http://*/*'),
      `Extension manifest missing host_permissions for multi-tab overlay: ${JSON.stringify(manifest.host_permissions)}`,
    );
    assert(
      String(manifest.content_security_policy?.extension_pages || '').includes('wasm-unsafe-eval'),
      'Extension manifest missing wasm-unsafe-eval CSP for local Whisper',
    );
    assert(
      fs.existsSync(path.join(extDir, 'permissions.html')) &&
        fs.existsSync(path.join(extDir, 'permissions.js')) &&
        fs.existsSync(path.join(extDir, 'ort/ort-wasm-simd-threaded.mjs')) &&
        fs.existsSync(path.join(extDir, 'ort/ort-wasm-simd-threaded.wasm')),
      'Extension build missing permissions page or self-hosted ORT WASM binaries',
    );

    // 2. Test Extension Overlay placed Text hover & drag in an isolated BrowserWindow
    const extTestWin = new BrowserWindow({
      width: 1100,
      height: 700,
      show: false,
      webPreferences: { contextIsolation: false, nodeIntegration: false },
    });
    await extTestWin.loadURL('data:text/html,<html><body style="margin:0;height:100vh;background:#fff"><h1>Test Page</h1></body></html>');
    const overlayBundle = fs.readFileSync(path.join(extDir, 'content-studio-overlay.js'), 'utf8');
    await extTestWin.webContents.executeJavaScript(overlayBundle);
    const extDragRes = await extTestWin.webContents.executeJavaScript(`(async () => {
      const api = window.__screencraftOverlaySuiteV2;
      api.beginRecordingSession({ showDock: true, micEnabled: true });
      api.addText(220, 180, 'Drag Label');
      await new Promise(r => setTimeout(r, 80));
      const host = document.getElementById('screencraft-studio-overlay-host');
      const handle = host?.shadowRoot?.querySelector('.sc-text-handle');
      if (!handle) return { hasHandle: false };
      const beforeLeft = parseFloat(handle.style.left);
      const beforeTop = parseFloat(handle.style.top);
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: beforeLeft + 20, clientY: beforeTop + 15, pointerId: 1 }));
      handle.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: beforeLeft + 220, clientY: beforeTop + 135, pointerId: 1 }));
      handle.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: beforeLeft + 220, clientY: beforeTop + 135, pointerId: 1 }));
      await new Promise(r => setTimeout(r, 80));
      const afterHandle = host.shadowRoot.querySelector('.sc-text-handle');
      const afterLeft = parseFloat(afterHandle.style.left);
      const afterTop = parseFloat(afterHandle.style.top);
      return { hasHandle: true, beforeLeft, beforeTop, afterLeft, afterTop };
    })()`);
    extTestWin.destroy();
    assert(
      extDragRes.hasHandle &&
        extDragRes.afterLeft - extDragRes.beforeLeft > 150 &&
        extDragRes.afterTop - extDragRes.beforeTop > 90,
      `Extension placed text drag failed: ${JSON.stringify(extDragRes)}`,
    );

    // 3. Test Studio Editor placed Text hover cursor-grab & drag-to-reposition
    const studioDragRes = await mainWin.webContents.executeJavaScript(`(async () => {
      const demoBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Interactive Demo'));
      demoBtn?.click();
      await new Promise(r => setTimeout(r, 350));

      const textToolBtn = document.querySelector('[data-studio-tool="text"]');
      textToolBtn?.click();
      await new Promise(r => setTimeout(r, 80));

      const canvas = document.querySelector('canvas');
      const r = canvas.getBoundingClientRect();
      const placeX = r.left + r.width * 0.38;
      const placeY = r.top + r.height * 0.45;
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: placeX, clientY: placeY, pointerId: 1 }));
      await new Promise(r => setTimeout(r, 100));

      const textInput = document.querySelector('input[placeholder*="callout"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(textInput, 'Draggable Studio Text');
      textInput.dispatchEvent(new Event('input', { bubbles: true }));
      textInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise(r => setTimeout(r, 120));

      // Switch to Select mode & hover over placed text -> should become cursor-grab!
      document.querySelector('[data-studio-tool="select"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: placeX + 24, clientY: placeY, pointerId: 2 }));
      await new Promise(r => setTimeout(r, 80));
      const hasGrabCursor = canvas.className.includes('cursor-grab');

      // Drag the placed text right + down on canvas
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: placeX + 24, clientY: placeY, pointerId: 2 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: placeX + 140, clientY: placeY + 80, pointerId: 2 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: placeX + 140, clientY: placeY + 80, pointerId: 2 }));
      await new Promise(r => setTimeout(r, 100));

      // Hover at old spot should no longer show grab; hover at new spot SHOULD show grab!
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: placeX + 24, clientY: placeY, pointerId: 3 }));
      await new Promise(r => setTimeout(r, 60));
      const oldSpotGrab = canvas.className.includes('cursor-grab');
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: placeX + 140, clientY: placeY + 80, pointerId: 3 }));
      await new Promise(r => setTimeout(r, 60));
      const newSpotGrab = canvas.className.includes('cursor-grab');

      return { hasGrabCursor, oldSpotGrab, newSpotGrab };
    })()`);

    assert(
      studioDragRes.hasGrabCursor && !studioDragRes.oldSpotGrab && studioDragRes.newSpotGrab,
      `Studio placed text hover/drag failed: ${JSON.stringify(studioDragRes)}`,
    );
  });

  // =========================================================================
  // TEST 14: Desktop Target-Window Focus & Extension Auto-Navigate + Bottom Bar State Machine
  // =========================================================================
  await testCase('14. Desktop & Extension Auto-Navigate to Recorded Window/Tab + Bottom Bar Sync', async () => {
    const vm = require('node:vm');
    const mainBundle = fs.readFileSync(path.join(projectRoot, 'dist-electron', 'main.cjs'), 'utf8');
    assert(
      mainBundle.includes('focusCaptureTarget') &&
        mainBundle.includes('resolveTargetDisplay') &&
        mainBundle.includes('lastOverlayState'),
      'Desktop main bundle missing target-window focus, multi-display overlay placement, or initial state replay',
    );

    const extDir = path.join(projectRoot, 'dist-extension');
    const bgSource = fs.readFileSync(path.join(extDir, 'background.js'), 'utf8');

    // Execute real compiled MV3 background.js inside a faithful chrome.* harness!
    const tabsMap = new Map([
      [10, { id: 10, windowId: 1, active: false, url: 'https://app.example.com/dashboard', title: 'Acme Dashboard' }],
      [20, { id: 20, windowId: 1, active: true, url: 'chrome-extension://test-id/index.html?ext=1&mode=screen', title: 'ScreenCraft Studio' }],
      [30, { id: 30, windowId: 1, active: false, url: 'https://docs.example.com/guide', title: 'Docs Guide' }],
    ]);
    const focusedTabs = [];
    const injectedFiles = [];
    const tabMessages = [];
    let msgListener = null;
    let activatedListener = null;

    const mockChrome = {
      action: {
        setBadgeText: () => {},
        setBadgeBackgroundColor: () => {},
      },
      storage: {
        session: {
          _store: {},
          set: async (obj) => Object.assign(mockChrome.storage.session._store, obj),
          get: async (k) => ({ [k]: mockChrome.storage.session._store[k] }),
          remove: async (k) => { delete mockChrome.storage.session._store[k]; },
        },
        local: { set: async () => {}, get: async () => ({}) },
      },
      windows: {
        WINDOW_ID_NONE: -1,
        update: async () => ({}),
        getAll: (_q, cb) => cb && cb([{ id: 1 }]),
        onRemoved: { addListener: () => {} },
        onFocusChanged: { addListener: () => {} },
      },
      tabs: {
        get: async (id) => tabsMap.get(id),
        query: async (q) => {
          const all = [...tabsMap.values()];
          return all.filter((t) => (q.active !== undefined ? t.active === q.active : true));
        },
        update: async (id, props) => {
          if (props.active) {
            for (const t of tabsMap.values()) t.active = t.id === id;
            focusedTabs.push(id);
          }
          return tabsMap.get(id);
        },
        sendMessage: (tabId, payload, cb) => {
          tabMessages.push({ tabId, payload });
          if (cb) cb();
        },
        onRemoved: { addListener: () => {} },
        onActivated: { addListener: (fn) => { activatedListener = fn; } },
        onUpdated: { addListener: () => {} },
      },
      scripting: {
        executeScript: async ({ target, files }) => {
          injectedFiles.push({ tabId: target.tabId, files });
        },
      },
      runtime: {
        lastError: null,
        getURL: (p) => `chrome-extension://test-id/${p}`,
        sendMessage: (_m, cb) => cb && cb({ ok: true }),
        onMessage: { addListener: (fn) => { msgListener = fn; } },
      },
    };

    const ctx = vm.createContext({ chrome: mockChrome, console, setTimeout, clearTimeout, Date, URLSearchParams });
    vm.runInContext(bgSource, ctx);
    assert(typeof msgListener === 'function' && typeof activatedListener === 'function', 'Extension background listeners failed to register');

    const sendRuntime = (msg, senderTabId = 20) =>
      new Promise((resolve) => {
        const ret = msgListener(msg, { tab: { id: senderTabId } }, (r) => resolve(r));
        if (!ret) resolve(undefined);
      });

    // 1. Studio tab (id 20) starts countdown with focusTargetTab=true while still stuck on Studio tab ->
    // MUST navigate to webpage tab 10 AND inject floating overlay + start countdown!
    await sendRuntime({
      type: 'SC_STUDIO_COUNTDOWN',
      tabId: 10,
      seconds: 3,
      micEnabled: true,
      webcamEnabled: false,
      focusTargetTab: true,
      capturedSurface: 'browser',
      capturedTrackLabel: 'Acme Dashboard',
    }, 20);
    await sleep(30);

    assert(focusedTabs.includes(10), `Expected background.js to navigate from Studio tab 20 to target tab 10; focused=${JSON.stringify(focusedTabs)}`);
    assert(
      injectedFiles.some((x) => x.tabId === 10 && x.files.includes('content-studio-overlay.js')),
      `Expected overlay injected on tab 10; injected=${JSON.stringify(injectedFiles)}`,
    );
    assert(
      tabMessages.some((m) => m.tabId === 10 && m.payload.type === 'SC_OVERLAY_START_COUNTDOWN'),
      'Expected SC_OVERLAY_START_COUNTDOWN sent to tab 10',
    );

    // 2. Foreground tab finishes countdown -> MUST forward countdown-done back to Studio tab 20
    await sendRuntime({ type: 'SC_OVERLAY_COUNTDOWN_DONE' }, 10);
    await sleep(20);
    assert(
      tabMessages.some((m) => m.tabId === 20 && m.payload.type === 'SC_STUDIO_OVERLAY_CMD' && m.payload.command === 'countdown-done'),
      'Expected countdown-done forwarded to Studio tab 20',
    );

    // 3. Studio tab starts recording -> MUST mount bottom bar (SC_OVERLAY_RECORDING_STARTED) on tab 10
    await sendRuntime({
      type: 'SC_TELEMETRY_START',
      tabId: 10,
      focusTargetTab: true,
      micEnabled: true,
      capturedSurface: 'browser',
    }, 20);
    await sleep(30);
    assert(
      tabMessages.some((m) => m.tabId === 10 && m.payload.type === 'SC_OVERLAY_RECORDING_STARTED'),
      'Expected floating bottom bar started on tab 10',
    );

    // 4. User switches to tab 30 mid-recording -> MUST tear down tab 10 and mount bottom bar on tab 30!
    for (const t of tabsMap.values()) t.active = t.id === 30;
    activatedListener({ tabId: 30 });
    await sleep(30);
    assert(
      tabMessages.some((m) => m.tabId === 10 && m.payload.type === 'SC_OVERLAY_TEARDOWN') &&
        tabMessages.some((m) => m.tabId === 30 && m.payload.type === 'SC_OVERLAY_RECORDING_STARTED'),
      'Expected floating bottom bar to follow user seamlessly to tab 30',
    );

    // 5. User clicks Finish on tab 30 -> MUST stop Studio tab 20 and navigate back to Studio tab 20!
    await sendRuntime({ type: 'SC_OVERLAY_CMD', command: 'stop' }, 30);
    await sleep(30);
    assert(
      tabMessages.some((m) => m.tabId === 20 && m.payload.type === 'SC_STUDIO_OVERLAY_CMD' && m.payload.command === 'stop') &&
        focusedTabs[focusedTabs.length - 1] === 20,
      `Expected Finish to stop recording and return focus to Studio tab 20; focused=${JSON.stringify(focusedTabs)}`,
    );
  });

  assert(pageErrors.length === 0, `Uncaught Electron page errors: ${pageErrors.join('; ')}`);

  console.log('-------------------------------------');
  console.log(`ALL ${results.length}/${results.length} END-TO-END TESTS PASSED!`);
  console.log(`Temp test artifacts: ${tmpDir}\n`);

  mainWin.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  app.quit();
}

runSuite().catch((err) => {
  console.error('\nEND-TO-END SUITE FAILED:', err.message);
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup error
  }
  app.exit(1);
});
