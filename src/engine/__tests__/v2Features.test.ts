import { describe, expect, it } from 'vitest';
import {
  AnnotationStore,
  LASER_LIFETIME_MS,
} from '../../../extension/annotationEngine';
import { encodeRgbaFramesToGif } from '../gifExporter';
import { getOutputDimensions } from '../presets';
import { createExtensionTelemetrySession } from '../extensionBridge';

describe('v0.2.0 GIF Exporter', () => {
  it('encodes RGBA frames into a valid multi-frame GIF89a payload', () => {
    const width = 32;
    const height = 24;
    const makeFrame = (r: number, g: number, b: number) => {
      const buf = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = 255;
      }
      return buf;
    };

    const gifBytes = encodeRgbaFramesToGif(
      [
        makeFrame(255, 94, 58),
        makeFrame(20, 241, 149),
        makeFrame(10, 132, 255),
      ],
      width,
      height,
      12,
    );

    expect(gifBytes.byteLength).toBeGreaterThan(100);
    const header = String.fromCharCode(...gifBytes.slice(0, 6));
    expect(header).toBe('GIF89a');
    // GIF trailer byte is always 0x3B
    expect(gifBytes[gifBytes.length - 1]).toBe(0x3b);
  });

  it('computes even 480p dimensions across all aspect ratios', () => {
    for (const ratio of ['16:9', '9:16', '1:1', '4:3'] as const) {
      const dims = getOutputDimensions(ratio, '480p');
      expect(dims.width % 2).toBe(0);
      expect(dims.height % 2).toBe(0);
      expect(dims.width).toBeGreaterThanOrEqual(480);
      expect(dims.height).toBeGreaterThanOrEqual(480);
    }
  });
});

describe('v0.2.0 In-Page AnnotationStore', () => {
  it('records pen strokes with point throttling, supports arrow/box 2-point updates, Undo, and Clear', () => {
    const store = new AnnotationStore();

    // Pen stroke filters sub-2px jitter
    store.startStroke('pen', '#ff5e3a', 100, 100, 1000);
    store.appendPoint(100.5, 100.5, 1010); // ignored (< 2px)
    store.appendPoint(120, 140, 1020);
    const pen = store.finishStroke();
    expect(pen?.points.length).toBe(2);

    // Arrow keeps exactly start & end points
    store.startStroke('arrow', '#0a84ff', 10, 10, 1100);
    store.appendPoint(50, 50, 1110);
    store.appendPoint(200, 180, 1120);
    const arrow = store.finishStroke();
    expect(arrow?.points.length).toBe(2);
    expect(arrow?.points[1]).toEqual({ x: 200, y: 180, t: 1120 });

    // Ephemeral laser stroke is skipped by undo() and auto-pruned after LASER_LIFETIME_MS
    store.startStroke('laser', '#ff5e3a', 300, 300, 1200);
    store.appendPoint(340, 310, 1250);
    store.finishStroke();
    expect(store.getAllStrokes().length).toBe(3);
    expect(store.hasEphemeral()).toBe(true);

    // Undo removes the arrow (last non-ephemeral stroke), leaving pen + laser
    expect(store.undo()).toBe(true);
    expect(store.getAllStrokes().map((s) => s.tool)).toEqual(['pen', 'laser']);

    // Pruning before expiry keeps laser; pruning after expiry removes laser
    expect(store.pruneExpired(1250 + LASER_LIFETIME_MS - 100)).toBe(false);
    expect(store.pruneExpired(1250 + LASER_LIFETIME_MS + 50)).toBe(true);
    expect(store.getAllStrokes().map((s) => s.tool)).toEqual(['pen']);
    expect(store.hasEphemeral()).toBe(false);

    store.clear();
    expect(store.getAllStrokes().length).toBe(0);
  });

  it('supports circle, text callouts, eraser hit-testing, and full Undo/Redo stack', () => {
    const store = new AnnotationStore();

    store.startStroke('circle', '#30d158', 100, 100, 2000, 'lg');
    store.appendPoint(220, 200, 2020);
    const circle = store.finishStroke();
    expect(circle?.tool).toBe('circle');
    expect(circle?.points.length).toBe(2);

    const txt = store.addTextStroke('#ffd60a', 320, 140, 'Click here!', 2100, 'md');
    expect(txt?.text).toBe('Click here!');
    expect(store.getAllStrokes().length).toBe(2);

    // Undo then Redo restores text stroke
    expect(store.canUndo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.getAllStrokes().length).toBe(1);
    expect(store.canRedo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.getAllStrokes().length).toBe(2);

    // Eraser removes text callout at (340, 140) and Undo restores it cleanly!
    expect(store.eraseAt(340, 140, 16)).toBe(true);
    expect(store.getAllStrokes().map((s) => s.tool)).toEqual(['circle']);
    expect(store.undo()).toBe(true);
    expect(store.getAllStrokes().length).toBe(2);
    expect(store.redo()).toBe(true);
    expect(store.getAllStrokes().map((s) => s.tool)).toEqual(['circle']);
  });

  it('supports hovering, dragging, editing, deleting, and undoing placed Text callouts', () => {
    const store = new AnnotationStore();
    const txt = store.addTextStroke('#ffd60a', 200, 180, 'Drag me!', 3000, 'md');
    expect(txt).not.toBeNull();

    // Hit-test finds placed text on hover & misses empty canvas
    expect(store.findTextStrokeAt(225, 180)?.id).toBe(txt!.id);
    expect(store.findTextStrokeAt(20, 20)).toBeNull();

    // Begin drag (1 undo snapshot) and drag smoothly across multiple move ticks
    expect(store.beginMoveStroke(txt!.id)).toBe(true);
    store.setStrokeOrigin(txt!.id, 280, 210);
    store.setStrokeOrigin(txt!.id, 420, 310);
    expect(store.getStrokeById(txt!.id)?.points[0]).toMatchObject({ x: 420, y: 310 });
    expect(store.findTextStrokeAt(440, 310)?.id).toBe(txt!.id);
    expect(store.findTextStrokeAt(225, 180)).toBeNull();

    // Single Undo restores exact pre-drag position!
    expect(store.undo()).toBe(true);
    expect(store.getStrokeById(txt!.id)?.points[0]).toMatchObject({ x: 200, y: 180 });
    expect(store.redo()).toBe(true);
    expect(store.getStrokeById(txt!.id)?.points[0]).toMatchObject({ x: 420, y: 310 });

    // Edit text in-place and delete cleanly
    expect(store.updateTextStroke(txt!.id, 'Moved label')).toBe(true);
    expect(store.getStrokeById(txt!.id)?.text).toBe('Moved label');
    expect(store.deleteStroke(txt!.id)).toBe(true);
    expect(store.getTextStrokes().length).toBe(0);
  });
});

describe('v0.2.0 Extension Telemetry Bridge', () => {
  it('shifts timestamps cleanly across pause/resume and scales viewport DPR', () => {
    const listeners: Array<(msg: unknown) => void> = [];
    const sent: unknown[] = [];

    const origWindow = globalThis.window;
    (globalThis as unknown as { window: unknown }).window = {
      screen: { width: 1440, height: 900 },
      devicePixelRatio: 2,
      chrome: {
        runtime: {
          id: 'test-ext-id',
          sendMessage: (m: unknown) => sent.push(m),
          onMessage: {
            addListener: (fn: (msg: unknown) => void) => listeners.push(fn),
            removeListener: (fn: (msg: unknown) => void) => {
              const idx = listeners.indexOf(fn);
              if (idx >= 0) listeners.splice(idx, 1);
            },
          },
        },
      },
    };

    try {
      const ticks: Array<{ totalPoints: number; clickCount: number }> = [];
      const commands: Array<{ cmd: string; enabled?: boolean }> = [];
      const session = createExtensionTelemetrySession(
        42,
        (t) => ticks.push(t),
        (cmd, payload) => commands.push({ cmd, enabled: payload?.enabled }),
      );
      session.start(10000, { micEnabled: true, webcamEnabled: false });

      // Overlay Pause / Mic / Finish commands from floating tab dock route straight to Studio
      listeners[0]({ type: 'SC_STUDIO_OVERLAY_CMD', command: 'pause' });
      listeners[0]({ type: 'SC_STUDIO_OVERLAY_CMD', command: 'set-mic', enabled: false });
      listeners[0]({ type: 'SC_STUDIO_OVERLAY_CMD', command: 'stop' });
      expect(commands).toEqual([
        { cmd: 'pause', enabled: undefined },
        { cmd: 'toggle-mic', enabled: false },
        { cmd: 'stop', enabled: undefined },
      ]);

      // Click 1 at +500ms
      listeners[0]({
        type: 'SC_TELEMETRY_EVENT',
        tabId: 42,
        event: { wallMs: 10500, x: 0.4, y: 0.6, type: 'click', button: 'left' },
        viewport: { width: 1280, height: 720, dpr: 2 },
      });

      // Ignored during pause
      session.pause();
      listeners[0]({
        type: 'SC_TELEMETRY_EVENT',
        tabId: 42,
        event: { wallMs: 11200, x: 0.2, y: 0.2, type: 'click', button: 'left' },
        viewport: { width: 1280, height: 720, dpr: 2 },
      });

      // Resume after 1000ms pause -> event at 12500ms should land at t=1500ms
      session.resume(1000);
      listeners[0]({
        type: 'SC_TELEMETRY_EVENT',
        tabId: 42,
        event: { wallMs: 12500, x: 0.7, y: 0.3, type: 'click', button: 'left' },
        viewport: { width: 1280, height: 720, dpr: 2 },
      });

      const data = session.stop(2200);
      session.dispose();

      expect(data.display).toEqual({ width: 2560, height: 1440, scaleFactor: 2 });
      expect(data.events.length).toBe(2);
      expect(data.events[0].t).toBe(500);
      expect(data.events[1].t).toBe(1500);
      expect(ticks[ticks.length - 1].clickCount).toBe(2);
      expect(sent.length).toBe(2);
    } finally {
      (globalThis as unknown as { window: unknown }).window = origWindow;
    }
  });
});
