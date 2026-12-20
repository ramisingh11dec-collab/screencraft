/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

/**
 * Lightweight, zero-DOM-footprint 60 Hz pointer & click telemetry content script.
 * Injected ONLY into the active tab when the user clicks "Record This Tab + Auto-Zoom"
 * in the ScreenCraft toolbar popup. Never alters page DOM, never phones home.
 */
(() => {
  const KEY = '__screencraftDomTelemetryV1';
  const win = window as unknown as Record<string, any>;
  if (win[KEY]) {
    return;
  }

  const MOVE_THROTTLE_MS = 16; // ~60 Hz
  let recording = false;
  let lastMoveMs = 0;

  const getViewport = () => ({
    width: Math.max(1, window.innerWidth),
    height: Math.max(1, window.innerHeight),
    dpr: window.devicePixelRatio || 1,
  });

  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  const mapButton = (btn: number): 'left' | 'right' | 'middle' => {
    if (btn === 2) return 'right';
    if (btn === 1) return 'middle';
    return 'left';
  };

  const emit = (event: {
    wallMs: number;
    x: number;
    y: number;
    type: 'move' | 'click' | 'keydown';
    button?: 'left' | 'right' | 'middle';
    key?: string;
  }) => {
    if (!recording) return;
    try {
      chrome.runtime.sendMessage({
        type: 'SC_TELEMETRY_EVENT',
        event,
        viewport: getViewport(),
      });
    } catch {
      // Extension context invalidated on reload
      stopListening();
    }
  };

  let lastX = 0.5;
  let lastY = 0.5;

  const onPointerMove = (ev: PointerEvent) => {
    if (!recording) return;
    const now = Date.now();
    if (now - lastMoveMs < MOVE_THROTTLE_MS) return;
    lastMoveMs = now;
    const vp = getViewport();
    lastX = clamp01(ev.clientX / vp.width);
    lastY = clamp01(ev.clientY / vp.height);
    emit({ wallMs: now, x: lastX, y: lastY, type: 'move' });
  };

  const onPointerDown = (ev: PointerEvent) => {
    if (!recording) return;
    const now = Date.now();
    const vp = getViewport();
    lastX = clamp01(ev.clientX / vp.width);
    lastY = clamp01(ev.clientY / vp.height);
    emit({
      wallMs: now,
      x: lastX,
      y: lastY,
      type: 'click',
      button: mapButton(ev.button),
    });
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (!recording) return;
    emit({
      wallMs: Date.now(),
      x: lastX,
      y: lastY,
      type: 'keydown',
      key: ev.code || ev.key,
    });
  };

  const startListening = () => {
    if (recording) return;
    recording = true;
    lastMoveMs = 0;
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    window.addEventListener('keydown', onKeyDown, { capture: true, passive: true });
  };

  const stopListening = () => {
    if (!recording) return;
    recording = false;
    window.removeEventListener('pointermove', onPointerMove, { capture: true });
    window.removeEventListener('pointerdown', onPointerDown, { capture: true });
    window.removeEventListener('keydown', onKeyDown, { capture: true });
  };

  chrome.runtime.onMessage.addListener((msg: any) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'SC_TELEMETRY_BEGIN') {
      startListening();
    } else if (msg.type === 'SC_TELEMETRY_END') {
      stopListening();
    }
  });

  win[KEY] = { startListening, stopListening };
})();
