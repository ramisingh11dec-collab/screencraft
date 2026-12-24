import { app, screen, systemPreferences } from 'electron';
import { performance } from 'node:perf_hooks';
import type {
  CropRegion,
  DisplayMetrics,
  MouseButton,
  TelemetryData,
  TelemetryEvent,
  TelemetryStartResult,
  TelemetryTick,
} from '../shared/types';

interface UiohookMouseEvent {
  x: number;
  y: number;
  button?: number;
}

interface UiohookKeyEvent {
  keycode: number;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

const UIOHOOK_KEY_MAP: Record<number, string> = {
  1: 'Esc',
  14: '⌫',
  15: 'Tab',
  28: '↵',
  57: 'Space',
  30: 'A', 48: 'B', 46: 'C', 32: 'D', 18: 'E', 33: 'F', 34: 'G', 35: 'H',
  23: 'I', 36: 'J', 37: 'K', 38: 'L', 50: 'M', 49: 'N', 24: 'O', 25: 'P',
  16: 'Q', 19: 'R', 31: 'S', 20: 'T', 22: 'U', 47: 'V', 17: 'W', 45: 'X',
  21: 'Y', 44: 'Z',
  2: '1', 3: '2', 4: '3', 5: '4', 6: '5', 7: '6', 8: '7', 9: '8', 10: '9', 11: '0',
};

function formatUiohookKey(ev: UiohookKeyEvent): {
  label: string;
  isShortcut: boolean;
  modifiers: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean };
} | null {
  const base = UIOHOOK_KEY_MAP[ev.keycode];
  if (!base) return null;
  const isMac = process.platform === 'darwin';
  const hasMod = Boolean(ev.metaKey || ev.ctrlKey || ev.altKey);
  const isActionKey = base === 'Esc' || base === '↵' || base === 'Tab';
  const parts: string[] = [];
  if (ev.ctrlKey) parts.push(isMac ? '⌃' : 'Ctrl');
  if (ev.altKey) parts.push(isMac ? '⌥' : 'Alt');
  if (ev.shiftKey && (hasMod || isActionKey)) parts.push(isMac ? '⇧' : 'Shift');
  if (ev.metaKey) parts.push(isMac ? '⌘' : 'Win');
  parts.push(base);
  return {
    label: isMac ? parts.join('') : parts.join('+'),
    isShortcut: hasMod || isActionKey,
    modifiers: {
      meta: Boolean(ev.metaKey),
      ctrl: Boolean(ev.ctrlKey),
      alt: Boolean(ev.altKey),
      shift: Boolean(ev.shiftKey),
    },
  };
}

interface UiohookModule {
  uIOhook: {
    on: (event: string, listener: (e: never) => void) => void;
    removeAllListeners: (event?: string) => void;
    start: () => void;
    stop: () => void;
  };
}

const TARGET_FPS = 60;
const MOVE_SAMPLE_INTERVAL_MS = 1000 / TARGET_FPS;

function mapMouseButton(button?: number): MouseButton {
  if (button === 2) return 'right';
  if (button === 3) return 'middle';
  return 'left';
}

export class TelemetryRecorder {
  private events: TelemetryEvent[] = [];
  private isRecording = false;
  private hookActive = false;
  private startPerfMs = 0;
  private lastMoveRecordedMs = -Infinity;
  private activeDisplay: DisplayMetrics;
  private activeCropRegion?: CropRegion;
  private uiohook: UiohookModule['uIOhook'] | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private onTick?: (tick: TelemetryTick) => void;
  private clickCount = 0;
  private lastClickMs?: number;

  constructor() {
    this.activeDisplay = this.resolveDisplayMetrics();
  }

  public getAccessibilityStatus(): { granted: boolean; platform: string } {
    if (process.platform === 'darwin') {
      return {
        granted: systemPreferences.isTrustedAccessibilityClient(false),
        platform: process.platform,
      };
    }
    return { granted: true, platform: process.platform };
  }

  public resolveDisplayMetrics(displayId?: string): DisplayMetrics {
    const displays = screen.getAllDisplays();
    const matched =
      (displayId ? displays.find((d) => String(d.id) === String(displayId)) : undefined) ??
      screen.getPrimaryDisplay();

    return {
      id: matched.id,
      width: Math.round(matched.bounds.width * matched.scaleFactor),
      height: Math.round(matched.bounds.height * matched.scaleFactor),
      scaleFactor: matched.scaleFactor,
      bounds: { ...matched.bounds },
    };
  }

  private normalizePoint(rawX: number, rawY: number): { x: number; y: number } {
    const { bounds, scaleFactor } = this.activeDisplay;
    // On macOS uiohook reports logical coordinates matching display.bounds.
    // On Windows with DPI scaling, uiohook reports physical pixels while Electron
    // display.bounds are DIPs; convert bounds to physical pixels when needed.
    const isWin = process.platform === 'win32';
    const originX = isWin ? bounds.x * scaleFactor : bounds.x;
    const originY = isWin ? bounds.y * scaleFactor : bounds.y;
    const width = isWin ? bounds.width * scaleFactor : bounds.width;
    const height = isWin ? bounds.height * scaleFactor : bounds.height;

    const rawNx = width > 0 ? (rawX - originX) / width : 0.5;
    const rawNy = height > 0 ? (rawY - originY) / height : 0.5;

    // If recording a custom cropped screen region, map display coords directly into [0, 1] of that region
    const nx =
      this.activeCropRegion && this.activeCropRegion.width > 0
        ? (rawNx - this.activeCropRegion.x) / this.activeCropRegion.width
        : rawNx;
    const ny =
      this.activeCropRegion && this.activeCropRegion.height > 0
        ? (rawNy - this.activeCropRegion.y) / this.activeCropRegion.height
        : rawNy;

    return {
      x: Math.max(0, Math.min(1, Number(nx.toFixed(5)))),
      y: Math.max(0, Math.min(1, Number(ny.toFixed(5)))),
    };
  }

  public start(
    displayId?: string,
    cropRegion?: CropRegion,
    onTick?: (tick: TelemetryTick) => void,
  ): TelemetryStartResult {
    if (this.isRecording) {
      this.stop();
    }

    this.activeDisplay = this.resolveDisplayMetrics(displayId);
    this.activeCropRegion = cropRegion;
    this.events = [];
    this.clickCount = 0;
    this.lastClickMs = undefined;
    this.startPerfMs = performance.now();
    this.lastMoveRecordedMs = -Infinity;
    this.isRecording = true;
    this.hookActive = false;
    this.onTick = onTick;

    let warning: string | undefined;

    if (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false)) {
      const targetApp = app.isPackaged ? 'ScreenCraft' : 'your Terminal / IDE';
      warning = `macOS Accessibility permission is not granted yet. Enable ${targetApp} in System Settings > Privacy & Security > Accessibility to capture global cursor clicks for auto-zoom.`;
    } else {
      try {
        // Dynamic require so Electron builds cleanly even if native binding isn't present in CI
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require('uiohook-napi') as UiohookModule;
        this.uiohook = mod.uIOhook;
        this.uiohook.removeAllListeners();

        this.uiohook.on('mousemove', (ev: UiohookMouseEvent) => {
          if (!this.isRecording) return;
          const t = Math.round(performance.now() - this.startPerfMs);
          if (t - this.lastMoveRecordedMs < MOVE_SAMPLE_INTERVAL_MS) return;
          this.lastMoveRecordedMs = t;
          const { x, y } = this.normalizePoint(ev.x, ev.y);
          this.events.push({ t, x, y, type: 'move' });
        });

        this.uiohook.on('mousedown', (ev: UiohookMouseEvent) => {
          if (!this.isRecording) return;
          const t = Math.round(performance.now() - this.startPerfMs);
          const { x, y } = this.normalizePoint(ev.x, ev.y);
          this.events.push({
            t,
            x,
            y,
            type: 'click',
            button: mapMouseButton(ev.button),
          });
          this.clickCount += 1;
          this.lastClickMs = t;
          this.onTick?.({
            totalPoints: this.events.length,
            clickCount: this.clickCount,
            lastClickMs: this.lastClickMs,
          });
        });

        this.uiohook.on('keydown', (ev: UiohookKeyEvent) => {
          if (!this.isRecording) return;
          const formatted = formatUiohookKey(ev);
          if (!formatted) return;
          // Only record keyboard shortcuts & action keys globally so typed passwords are NEVER logged
          if (!formatted.isShortcut) return;
          const t = Math.round(performance.now() - this.startPerfMs);
          const last = this.events[this.events.length - 1];
          this.events.push({
            t,
            x: last?.x ?? 0.5,
            y: last?.y ?? 0.5,
            type: 'keydown',
            key: String(ev.keycode),
            keyLabel: formatted.label,
            modifiers: formatted.modifiers,
            isShortcut: true,
          });
        });

        this.uiohook.start();
        this.hookActive = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warning = `Global mouse hook unavailable (${msg}). Recording will continue without global cursor telemetry.`;
      }
    }

    if (this.onTick) {
      this.tickTimer = setInterval(() => {
        this.onTick?.({
          totalPoints: this.events.length,
          clickCount: this.clickCount,
          lastClickMs: this.lastClickMs,
        });
      }, 200);
    }

    return {
      started: true,
      hookActive: this.hookActive,
      warning,
      startPerfMs: this.startPerfMs,
    };
  }

  public stop(): TelemetryData {
    const durationMs = this.isRecording
      ? Math.max(0, Math.round(performance.now() - this.startPerfMs))
      : 0;

    this.isRecording = false;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    if (this.uiohook && this.hookActive) {
      try {
        this.uiohook.stop();
        this.uiohook.removeAllListeners();
      } catch {
        // Ignore hook shutdown errors
      }
    }
    this.hookActive = false;

    const regionW = this.activeCropRegion
      ? Math.round(this.activeDisplay.width * this.activeCropRegion.width)
      : this.activeDisplay.width;
    const regionH = this.activeCropRegion
      ? Math.round(this.activeDisplay.height * this.activeCropRegion.height)
      : this.activeDisplay.height;

    return {
      fps: TARGET_FPS,
      durationMs,
      display: {
        width: regionW,
        height: regionH,
        scaleFactor: this.activeDisplay.scaleFactor,
      },
      cropRegion: this.activeCropRegion,
      events: this.events,
    };
  }
}
