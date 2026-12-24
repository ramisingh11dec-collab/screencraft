import { contextBridge, ipcRenderer } from 'electron';
import type { ElectronAPI } from '../shared/types';

const api: ElectronAPI = {
  platform: process.platform,
  getCaptureSources: () => ipcRenderer.invoke('capture:get-sources'),
  getPermissionsStatus: () => ipcRenderer.invoke('system:permissions-status'),
  getAccessibilityStatus: () => ipcRenderer.invoke('system:accessibility-status'),
  openPrivacySettings: (pane) => ipcRenderer.invoke('system:open-privacy-settings', pane),
  relaunchApp: () => ipcRenderer.invoke('system:relaunch'),
  moveToApplications: () => ipcRenderer.invoke('system:move-to-applications'),
  startTelemetry: (displayId?: string, cropRegion?) =>
    ipcRenderer.invoke('telemetry:start', displayId, cropRegion),
  stopTelemetry: () => ipcRenderer.invoke('telemetry:stop'),
  onTelemetryTick: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, tick: Parameters<typeof cb>[0]) => cb(tick);
    ipcRenderer.on('telemetry:tick', listener);
    return () => ipcRenderer.removeListener('telemetry:tick', listener);
  },
  selectCaptureRegion: (displayId?: string) =>
    ipcRenderer.invoke('region:select', displayId),
  submitRegionSelection: (region) => ipcRenderer.send('region:submit', region),
  onRegionSelectorInit: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, metrics: Parameters<typeof cb>[0]) =>
      cb(metrics);
    ipcRenderer.on('region:init', listener);
    return () => ipcRenderer.removeListener('region:init', listener);
  },
  showOverlay: (options) => ipcRenderer.invoke('overlay:show', options),
  hideOverlay: (options) => ipcRenderer.invoke('overlay:hide', options),
  setOverlayDrawMode: (enabled) => ipcRenderer.invoke('overlay:set-draw-mode', enabled),
  updateOverlayState: (state) => ipcRenderer.send('overlay:update-state', state),
  sendOverlayCommand: (command) => ipcRenderer.send('overlay:command', command),
  onOverlayState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]) =>
      cb(state);
    ipcRenderer.on('overlay:state', listener);
    return () => ipcRenderer.removeListener('overlay:state', listener);
  },
  onOverlayCommand: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, command: Parameters<typeof cb>[0]) =>
      cb(command);
    ipcRenderer.on('overlay:command', listener);
    return () => ipcRenderer.removeListener('overlay:command', listener);
  },
  saveRecording: (payload) => ipcRenderer.invoke('projects:save', payload),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  loadProject: (projectId: string) => ipcRenderer.invoke('projects:load', projectId),
  deleteProject: (projectId: string) => ipcRenderer.invoke('projects:delete', projectId),
  exportSaveDialog: (defaultFilename: string) =>
    ipcRenderer.invoke('export:save-dialog', defaultFilename),
  beginFileStream: (filePath: string) => ipcRenderer.invoke('export:stream-begin', filePath),
  writeFileChunk: (streamId: string, chunk: ArrayBuffer, position?: number) =>
    ipcRenderer.invoke('export:stream-write', streamId, chunk, position),
  endFileStream: (streamId: string) => ipcRenderer.invoke('export:stream-end', streamId),
  exportBundle: (payload) => ipcRenderer.invoke('export:bundle', payload),
  captureDesktopScreenshot: (displayId?: string) =>
    ipcRenderer.invoke('screenshot:capture', displayId),
  copyImageToClipboard: (pngDataUrl: string) =>
    ipcRenderer.invoke('screenshot:copy-clipboard', pngDataUrl),
  copyTextToClipboard: (text: string) =>
    ipcRenderer.invoke('clipboard:copy-text', text),
  savePngDataUrl: (defaultFilename: string, pngDataUrl: string) =>
    ipcRenderer.invoke('screenshot:save-png', defaultFilename, pngDataUrl),
  onGlobalAction: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      action: 'screenshot' | 'record' | 'present' | 'voiceflow',
    ) => cb(action);
    ipcRenderer.on('global:action', listener);
    return () => ipcRenderer.removeListener('global:action', listener);
  },
  revealInFolder: (filePath: string) => ipcRenderer.invoke('system:reveal-in-folder', filePath),
};

contextBridge.exposeInMainWorld('electronAPI', api);
