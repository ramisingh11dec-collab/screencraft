import type { CropRegion, LoadedProject, OverlayCommand, TelemetryData, TelemetryEvent } from '@shared/types';
import { deleteExtensionRecording, loadExtensionRecording } from '../../extension/recordingStore';

export interface ExtensionLaunchContext {
  isExtension: boolean;
  recordingId?: string;
  targetTabId?: number;
  targetTabTitle?: string;
  targetTabUrl?: string;
  canTrackClicks: boolean;
  mode?: 'tab' | 'screen' | 'camera';
  mic?: boolean;
  sysAudio?: boolean;
  countdown?: boolean;
}

interface ChromeRuntimeLike {
  id?: string;
  sendMessage: (message: unknown, callback?: (response: unknown) => void) => void;
  onMessage?: {
    addListener: (listener: (msg: unknown) => void) => void;
    removeListener: (listener: (msg: unknown) => void) => void;
  };
}

function getChromeRuntime(): ChromeRuntimeLike | null {
  if (typeof window === 'undefined') return null;
  const g = window as unknown as { chrome?: { runtime?: ChromeRuntimeLike } };
  if (g.chrome?.runtime?.id) {
    return g.chrome.runtime;
  }
  return null;
}

export function isExtensionEnvironment(): boolean {
  return getChromeRuntime() !== null;
}

export function parseExtensionLaunchContext(): ExtensionLaunchContext {
  const isExt = isExtensionEnvironment();
  if (!isExt || typeof window === 'undefined') {
    return { isExtension: false, canTrackClicks: false };
  }

  const params = new URLSearchParams(window.location.search);
  const recordingId = params.get('recordingId') || undefined;
  const rawTabId = params.get('targetTabId');
  const parsedTabId = rawTabId ? Number(rawTabId) : NaN;
  const targetTabId = Number.isFinite(parsedTabId) && parsedTabId > 0 ? parsedTabId : undefined;
  const targetTabTitle = params.get('tabTitle') || undefined;
  const targetTabUrl = params.get('tabUrl') || undefined;
  const canTrackClicks = params.get('trackClicks') === '1' && targetTabId !== undefined;
  const modeParam = params.get('mode');
  const mode =
    modeParam === 'tab' || modeParam === 'screen' || modeParam === 'camera'
      ? modeParam
      : undefined;
  const parseBool = (key: string): boolean | undefined => {
    const v = params.get(key);
    if (v === '1') return true;
    if (v === '0') return false;
    return undefined;
  };

  return {
    isExtension: true,
    recordingId,
    targetTabId,
    targetTabTitle,
    targetTabUrl,
    canTrackClicks,
    mode,
    mic: parseBool('mic'),
    sysAudio: parseBool('sysAudio'),
    countdown: parseBool('countdown'),
  };
}

const pendingRecordingLoads = new Map<string, Promise<LoadedProject | null>>();

export function consumeStoredExtensionRecording(
  recordingId: string,
): Promise<LoadedProject | null> {
  const existing = pendingRecordingLoads.get(recordingId);
  if (existing) return existing;

  const loadPromise = (async () => {
    const rec = await loadExtensionRecording(recordingId);
    if (!rec) return null;
    const screenVideoUrl = URL.createObjectURL(rec.screenBlob);
    // Remove temporary IndexedDB payload after hydrating into active session
    await deleteExtensionRecording(recordingId).catch(() => {});
    return {
      id: rec.id,
      name: rec.name,
      createdAt: rec.createdAt,
      dirPath: '',
      screenVideoUrl,
      telemetry: rec.telemetry,
    };
  })();

  pendingRecordingLoads.set(recordingId, loadPromise);
  return loadPromise;
}

export interface ExtensionTelemetrySession {
  notifyCountdown: (
    seconds: number,
    opts?: {
      micEnabled?: boolean;
      webcamEnabled?: boolean;
      focusTargetTab?: boolean;
      capturedSurface?: 'browser' | 'window' | 'monitor';
      capturedTrackLabel?: string;
    },
  ) => void;
  start: (
    startWallMs: number,
    options?: {
      focusTargetTab?: boolean;
      micEnabled?: boolean;
      webcamEnabled?: boolean;
      capturedSurface?: 'browser' | 'window' | 'monitor';
      capturedTrackLabel?: string;
    },
  ) => void;
  pause: () => void;
  resume: (additionalPausedMs: number) => void;
  stop: (durationMs: number, cropRegion?: CropRegion) => TelemetryData;
  getCounts: () => { totalPoints: number; clickCount: number; lastClickMs?: number };
  dispose: () => void;
}

/**
 * Connects the ScreenCraft Studio tab inside the Chrome/Edge MV3 extension
 * to the DOM click/pointer telemetry AND floating toolbar controls running on the recorded tab.
 */
export function createExtensionTelemetrySession(
  targetTabId: number | undefined,
  onTick?: (tick: { totalPoints: number; clickCount: number; lastClickMs?: number }) => void,
  onOverlayCmd?: (cmd: OverlayCommand, payload?: { enabled?: boolean }) => void,
  onCountdownDone?: () => void,
): ExtensionTelemetrySession {
  const runtime = getChromeRuntime();
  let active = false;
  let paused = false;
  let startWallMs = Date.now();
  let totalPausedMs = 0;
  let events: TelemetryEvent[] = [];
  let clickCount = 0;
  let lastClickMs: number | undefined;
  let display = {
    width: typeof window !== 'undefined' ? Math.round(window.screen.width * (window.devicePixelRatio || 1)) : 1920,
    height: typeof window !== 'undefined' ? Math.round(window.screen.height * (window.devicePixelRatio || 1)) : 1080,
    scaleFactor: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  };

  const listener = (rawMsg: unknown) => {
    if (!rawMsg || typeof rawMsg !== 'object') return;
    const msg = rawMsg as {
      type?: string;
      command?: string;
      enabled?: boolean;
      tabId?: number;
      event?: {
        wallMs: number;
        x: number;
        y: number;
        type: 'move' | 'click' | 'keydown';
        button?: 'left' | 'right' | 'middle';
        key?: string;
      };
      viewport?: { width: number; height: number; dpr: number };
    };

    // Route Pause / Resume / Mic / Restart / Discard / Finish / Countdown-Done commands from the floating tab dock!
    if (msg.type === 'SC_STUDIO_OVERLAY_CMD' && msg.command) {
      if (msg.command === 'countdown-done') {
        onCountdownDone?.();
      } else if (msg.command === 'set-mic') {
        onOverlayCmd?.('toggle-mic', { enabled: msg.enabled });
      } else if (
        msg.command === 'stop' ||
        msg.command === 'pause' ||
        msg.command === 'resume' ||
        msg.command === 'restart' ||
        msg.command === 'discard' ||
        msg.command === 'toggle-mic'
      ) {
        onOverlayCmd?.(msg.command);
      }
      return;
    }

    if (!active || paused) return;
    if (msg.type !== 'SC_TELEMETRY_EVENT' || !msg.event) return;

    if (msg.viewport && msg.viewport.width > 0 && msg.viewport.height > 0) {
      const dpr = msg.viewport.dpr || 1;
      display = {
        width: Math.round(msg.viewport.width * dpr),
        height: Math.round(msg.viewport.height * dpr),
        scaleFactor: dpr,
      };
    }

    const t = Math.max(0, Math.round(msg.event.wallMs - startWallMs - totalPausedMs));
    const x = Math.max(0, Math.min(1, Number(msg.event.x.toFixed(5))));
    const y = Math.max(0, Math.min(1, Number(msg.event.y.toFixed(5))));

    const ev: TelemetryEvent = {
      t,
      x,
      y,
      type: msg.event.type,
      ...(msg.event.button ? { button: msg.event.button } : {}),
      ...(msg.event.key ? { key: msg.event.key } : {}),
    };
    events.push(ev);

    if (ev.type === 'click') {
      clickCount += 1;
      lastClickMs = t;
    }

    onTick?.({ totalPoints: events.length, clickCount, lastClickMs });
  };

  runtime?.onMessage?.addListener(listener);

  return {
    notifyCountdown(seconds, opts) {
      if (runtime) {
        runtime.sendMessage({
          type: 'SC_STUDIO_COUNTDOWN',
          tabId: targetTabId,
          seconds,
          micEnabled: opts?.micEnabled,
          webcamEnabled: opts?.webcamEnabled,
          focusTargetTab: Boolean(opts?.focusTargetTab),
          capturedSurface: opts?.capturedSurface,
          capturedTrackLabel: opts?.capturedTrackLabel,
        });
      }
    },
    start(wallMs, options) {
      events = [];
      clickCount = 0;
      lastClickMs = undefined;
      totalPausedMs = 0;
      startWallMs = wallMs;
      paused = false;
      active = true;
      if (runtime) {
        runtime.sendMessage({
          type: 'SC_TELEMETRY_START',
          tabId: targetTabId,
          focusTargetTab: Boolean(options?.focusTargetTab),
          micEnabled: options?.micEnabled,
          webcamEnabled: options?.webcamEnabled,
          capturedSurface: options?.capturedSurface,
          capturedTrackLabel: options?.capturedTrackLabel,
        });
      }
    },
    pause() {
      paused = true;
    },
    resume(additionalPausedMs) {
      totalPausedMs += Math.max(0, additionalPausedMs);
      paused = false;
    },
    stop(durationMs, cropRegion) {
      active = false;
      paused = false;
      if (runtime) {
        runtime.sendMessage({
          type: 'SC_TELEMETRY_STOP',
          tabId: targetTabId,
          focusStudioTab: true,
        });
      }
      return {
        fps: 60,
        durationMs: Math.max(500, durationMs),
        display,
        ...(cropRegion ? { cropRegion } : {}),
        events: [...events],
      };
    },
    getCounts() {
      return { totalPoints: events.length, clickCount, lastClickMs };
    },
    dispose() {
      active = false;
      runtime?.onMessage?.removeListener(listener);
    },
  };
}
