/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  ANNOTATION_COLORS,
  AnnotationStore,
  renderAnnotationsToCanvas,
  type AnnotationTool,
} from './annotationEngine';

declare const chrome: any;

type CursorFxMode = 'ripples' | 'halo' | 'spotlight' | 'off';

/**
 * ScreenCraft v0.2.0 In-Page Studio Overlay Suite (Shadow DOM isolated).
 * Provides:
 *  - 3-2-1 circular glass countdown right over the recorded tab
 *  - Apple HIG / Material 3 frosted-glass draggable recording dock
 *  - Live 60 Hz DOM click telemetry for automatic Auto-Zoom
 *  - Live Retina drawing canvas (Pen, Highlighter, Auto-Fade Laser, Arrow, Box, Undo, Clear)
 *  - 1-Click Live Privacy Blur on any webpage DOM element (auto-restored on stop!)
 *  - Live Cursor FX (Click Ripples, Highlight Halo, Spotlight vignette)
 *  - Optional draggable circular Webcam bubble + Push-to-Talk + Auto-Hide
 */
(() => {
  const GLOBAL_KEY = '__screencraftOverlaySuiteV2';
  const win = window as unknown as Record<string, any>;
  if (win[GLOBAL_KEY]) {
    return;
  }

  const HOST_ID = 'screencraft-studio-overlay-host';
  const BLUR_ATTR = 'data-screencraft-blurred';
  const BLUR_STYLE_ID = 'screencraft-privacy-blur-style';
  const MOVE_THROTTLE_MS = 16;

  let hostEl: HTMLDivElement | null = null;
  let shadow: ShadowRoot | null = null;
  let canvasEl: HTMLCanvasElement | null = null;
  let canvasCtx: CanvasRenderingContext2D | null = null;
  let dockEl: HTMLDivElement | null = null;
  let drawBarEl: HTMLDivElement | null = null;
  let blurHoverBoxEl: HTMLDivElement | null = null;
  let spotlightEl: HTMLDivElement | null = null;
  let haloEl: HTMLDivElement | null = null;
  let rippleLayerEl: HTMLDivElement | null = null;
  let countdownEl: HTMLDivElement | null = null;
  let toastEl: HTMLDivElement | null = null;
  let webcamBubbleEl: HTMLDivElement | null = null;
  let webcamStream: MediaStream | null = null;

  const store = new AnnotationStore();
  let activeTool: AnnotationTool = 'pointer';
  let activeColor: string = ANNOTATION_COLORS[0].hex;
  let blurMode = false;
  let cursorFx: CursorFxMode = 'ripples';
  let autoHide = false;
  let recording = false;
  let paused = false;
  let micEnabled = true;
  let pushToTalk = false;
  let pttHeld = false;
  let drawPaletteOpen = false;

  let startPerfMs = 0;
  let pausedAccumMs = 0;
  let pauseStartMs: number | null = null;
  let clickCount = 0;
  let lastMoveMs = 0;
  let lastX = 0.5;
  let lastY = 0.5;
  let timerInterval: ReturnType<typeof setInterval> | null = null;
  let countdownInterval: ReturnType<typeof setInterval> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let rafId = 0;
  let isDrawing = false;
  let blurredElements = new Set<HTMLElement>();
  let hoveredBlurTarget: HTMLElement | null = null;

  const emitRuntime = (payload: unknown): void => {
    try {
      if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
        chrome.runtime.sendMessage(payload, () => {
          void chrome.runtime?.lastError;
        });
      }
      window.dispatchEvent(new CustomEvent('screencraft:runtime-message', { detail: payload }));
    } catch {
      // Ignore invalidated extension context
    }
  };

  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  const isInsideOverlay = (target: EventTarget | null): boolean => {
    if (!target || !(target instanceof Node)) return false;
    return target === hostEl || Boolean(hostEl && hostEl.contains(target));
  };

  const formatTimer = (ms: number): string => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  const ensureBlurStylesheet = (): void => {
    if (document.getElementById(BLUR_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = BLUR_STYLE_ID;
    style.textContent = `[${BLUR_ATTR}="1"] { filter: blur(11px) !important; transition: filter 0.16s ease !important; user-select: none !important; }`;
    (document.head || document.documentElement).appendChild(style);
  };

  const clearAllBlurs = (): void => {
    for (const el of blurredElements) {
      el.removeAttribute(BLUR_ATTR);
    }
    blurredElements.clear();
    if (blurHoverBoxEl) blurHoverBoxEl.style.display = 'none';
    hoveredBlurTarget = null;
    updateToolbarUi();
  };

  const showToast = (msg: string): void => {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    setTimeout(() => {
      if (toastEl && toastEl.textContent === msg) {
        toastEl.classList.remove('show');
      }
    }, 2400);
  };

  const resizeCanvas = (): void => {
    if (!canvasEl || !canvasCtx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvasEl.width = Math.round(w * dpr);
    canvasEl.height = Math.round(h * dpr);
    canvasEl.style.width = `${w}px`;
    canvasEl.style.height = `${h}px`;
    canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redrawCanvas();
  };

  const redrawCanvas = (): void => {
    if (!canvasCtx) return;
    const now = performance.now();
    store.pruneExpired(now);
    renderAnnotationsToCanvas(canvasCtx, window.innerWidth, window.innerHeight, store.getAllStrokes(), now);
    if (store.hasEphemeral() || isDrawing) {
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          redrawCanvas();
        });
      }
    }
  };

  const spawnRipple = (clientX: number, clientY: number): void => {
    if (!rippleLayerEl) return;
    const r = document.createElement('div');
    r.className = 'sc-ripple';
    r.style.left = `${clientX}px`;
    r.style.top = `${clientY}px`;
    rippleLayerEl.appendChild(r);
    setTimeout(() => r.remove(), 520);
  };

  const resetIdleAutoHide = (): void => {
    if (!dockEl) return;
    dockEl.classList.remove('minimized');
    if (idleTimer) clearTimeout(idleTimer);
    if (autoHide && recording && !drawPaletteOpen && !blurMode) {
      idleTimer = setTimeout(() => {
        dockEl?.classList.add('minimized');
      }, 2400);
    }
  };

  const updateToolbarUi = (): void => {
    if (!shadow || !dockEl) return;
    const q = (sel: string) => shadow!.querySelector(sel) as HTMLElement | null;

    const pauseBtn = q('[data-cmd="pause-toggle"]');
    if (pauseBtn) {
      pauseBtn.dataset.active = paused ? '1' : '0';
      pauseBtn.title = paused ? 'Resume Recording (Alt+Shift+P)' : 'Pause Recording (Alt+Shift+P)';
      pauseBtn.innerHTML = paused
        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`
        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.5"/><rect x="14" y="4" width="4" height="16" rx="1.5"/></svg>`;
    }

    const recDot = q('.sc-rec-dot');
    if (recDot) recDot.classList.toggle('paused', paused);

    const clickBadge = q('.sc-clicks');
    if (clickBadge) clickBadge.textContent = `${clickCount}`;

    const micBtn = q('[data-cmd="mic"]');
    const effectiveMic = pushToTalk ? pttHeld : micEnabled;
    if (micBtn) {
      micBtn.dataset.active = effectiveMic ? '1' : '0';
      micBtn.title = pushToTalk
        ? 'Push-to-Talk: Hold Alt to speak'
        : effectiveMic
          ? 'Mute Microphone'
          : 'Unmute Microphone';
    }

    const drawBtn = q('[data-cmd="draw-toggle"]');
    if (drawBtn) drawBtn.dataset.active = drawPaletteOpen || activeTool !== 'pointer' ? '1' : '0';

    const blurBtn = q('[data-cmd="blur-toggle"]');
    if (blurBtn) {
      blurBtn.dataset.active = blurMode ? '1' : '0';
      const countSpan = q('.sc-blur-count');
      if (countSpan) {
        countSpan.textContent = blurredElements.size > 0 ? String(blurredElements.size) : '';
        countSpan.style.display = blurredElements.size > 0 ? 'inline-flex' : 'none';
      }
    }

    const clearBlurBtn = q('[data-cmd="blur-clear"]');
    if (clearBlurBtn) {
      clearBlurBtn.style.display = blurredElements.size > 0 ? 'inline-flex' : 'none';
    }

    const fxBtn = q('[data-cmd="cursor-fx"]');
    if (fxBtn) {
      fxBtn.dataset.active = cursorFx !== 'off' ? '1' : '0';
      const label =
        cursorFx === 'ripples'
          ? 'Cursor: Click Ripples'
          : cursorFx === 'halo'
            ? 'Cursor: Highlight Halo'
            : cursorFx === 'spotlight'
              ? 'Cursor: Spotlight'
              : 'Cursor FX: Off';
      fxBtn.title = `${label} (click to cycle)`;
    }

    const hideBtn = q('[data-cmd="autohide"]');
    if (hideBtn) hideBtn.dataset.active = autoHide ? '1' : '0';

    if (drawBarEl) {
      drawBarEl.style.display = drawPaletteOpen ? 'flex' : 'none';
      drawBarEl.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => {
        b.dataset.active = b.dataset.tool === activeTool ? '1' : '0';
      });
      drawBarEl.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => {
        b.dataset.active = b.dataset.color === activeColor ? '1' : '0';
      });
    }

    if (canvasEl) {
      canvasEl.style.pointerEvents = activeTool !== 'pointer' && !blurMode ? 'auto' : 'none';
      canvasEl.style.cursor = activeTool !== 'pointer' ? 'crosshair' : 'default';
    }

    if (spotlightEl) {
      spotlightEl.style.display = cursorFx === 'spotlight' && recording ? 'block' : 'none';
    }
    if (haloEl) {
      haloEl.style.display = cursorFx === 'halo' && recording ? 'block' : 'none';
    }
  };

  const setTool = (tool: AnnotationTool): void => {
    activeTool = tool;
    if (tool !== 'pointer') {
      blurMode = false;
      if (blurHoverBoxEl) blurHoverBoxEl.style.display = 'none';
    }
    updateToolbarUi();
  };

  const mountWebcamBubble = async (): Promise<void> => {
    if (!shadow || webcamBubbleEl) return;
    try {
      webcamStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 320, frameRate: 30 },
        audio: false,
      });
      const bubble = document.createElement('div');
      bubble.className = 'sc-webcam';
      bubble.innerHTML = `<video autoplay muted playsinline></video>`;
      const vid = bubble.querySelector('video')!;
      vid.srcObject = webcamStream;
      shadow.appendChild(bubble);
      webcamBubbleEl = bubble;
      makeDraggable(bubble);
    } catch {
      // Skip silently if camera permission not granted
    }
  };

  const unmountWebcamBubble = (): void => {
    webcamStream?.getTracks().forEach((t) => t.stop());
    webcamStream = null;
    webcamBubbleEl?.remove();
    webcamBubbleEl = null;
  };

  const makeDraggable = (el: HTMLElement, handle?: HTMLElement): void => {
    const dragTarget = handle || el;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    dragTarget.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      const rect = el.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      startX = e.clientX;
      startY = e.clientY;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.transform = 'none';
      el.style.left = `${origLeft}px`;
      el.style.top = `${origTop}px`;
      dragTarget.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });

    dragTarget.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const maxL = Math.max(8, window.innerWidth - el.offsetWidth - 8);
      const maxT = Math.max(8, window.innerHeight - el.offsetHeight - 8);
      const nextL = Math.max(8, Math.min(maxL, origLeft + (e.clientX - startX)));
      const nextT = Math.max(8, Math.min(maxT, origTop + (e.clientY - startY)));
      el.style.left = `${nextL}px`;
      el.style.top = `${nextT}px`;
    });

    dragTarget.addEventListener('pointerup', () => {
      dragging = false;
    });
  };

  const mountOverlayHost = (): void => {
    if (hostEl && document.contains(hostEl)) return;
    ensureBlurStylesheet();

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",system-ui,sans-serif;';
    shadow = hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; }
      .sc-canvas { position: fixed; inset: 0; pointer-events: none; }
      .sc-spotlight {
        position: fixed; inset: 0; pointer-events: none; display: none;
        background: radial-gradient(circle 128px at 50% 50%, transparent 0%, rgba(8, 10, 14, 0.56) 100%);
        transition: opacity 0.2s ease;
      }
      .sc-halo {
        position: fixed; width: 46px; height: 46px; border-radius: 999px; pointer-events: none; display: none;
        transform: translate(-50%, -50%);
        background: radial-gradient(circle, rgba(255, 214, 10, 0.36) 0%, rgba(255, 94, 58, 0.14) 70%, transparent 100%);
        border: 1.5px solid rgba(255, 214, 10, 0.72);
      }
      .sc-ripple-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
      .sc-ripple {
        position: fixed; width: 16px; height: 16px; border-radius: 999px;
        transform: translate(-50%, -50%) scale(0.5);
        border: 2.5px solid #ff5e3a;
        background: rgba(255, 94, 58, 0.22);
        animation: scRipple 0.5s cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      @keyframes scRipple {
        to { transform: translate(-50%, -50%) scale(3.4); opacity: 0; }
      }
      .sc-blur-hover {
        position: fixed; display: none; pointer-events: none; border-radius: 8px;
        border: 2px dashed #0a84ff; background: rgba(10, 132, 255, 0.12);
        box-shadow: 0 0 0 2px rgba(10, 132, 255, 0.2);
        transition: all 0.08s ease;
      }
      .sc-countdown {
        position: fixed; inset: 0; display: none; align-items: center; justify-content: center;
        background: rgba(9, 10, 14, 0.36); backdrop-filter: blur(6px); pointer-events: auto;
      }
      .sc-countdown-card {
        display: flex; flex-direction: column; align-items: center; gap: 12px;
        padding: 34px 48px; border-radius: 32px;
        background: rgba(20, 22, 28, 0.88); backdrop-filter: blur(28px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.55);
      }
      .sc-countdown-num {
        font-size: 76px; font-weight: 800; line-height: 1; color: #ffffff;
        letter-spacing: -0.04em; font-variant-numeric: tabular-nums;
      }
      .sc-countdown-sub { font-size: 13px; color: #a1a1aa; font-weight: 500; }
      .sc-countdown-cancel {
        margin-top: 4px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.08);
        color: #f4f4f5; border-radius: 999px; padding: 6px 16px; font-size: 12px; font-weight: 600;
        cursor: pointer;
      }
      .sc-countdown-cancel:hover { background: rgba(255,255,255,0.16); }

      .sc-dock-wrap {
        position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
        display: none; flex-direction: column; align-items: center; gap: 8px;
        pointer-events: none; transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .sc-dock-wrap.visible { display: flex; }
      .sc-dock-wrap.minimized { opacity: 0.32; transform: translateX(-50%) translateY(10px) scale(0.92); }
      .sc-dock-wrap.minimized:hover { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }

      .sc-drawbar {
        display: none; align-items: center; gap: 6px; padding: 6px 10px;
        border-radius: 18px; pointer-events: auto;
        background: rgba(20, 22, 28, 0.9); backdrop-filter: blur(24px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.48);
      }
      .sc-dock {
        display: flex; align-items: center; gap: 6px; padding: 6px 8px;
        border-radius: 999px; pointer-events: auto;
        background: rgba(20, 22, 28, 0.88); backdrop-filter: blur(28px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255,255,255,0.08);
      }
      .sc-grip {
        width: 18px; height: 32px; display: flex; align-items: center; justify-content: center;
        color: #71717a; cursor: grab; user-select: none; border-radius: 8px;
      }
      .sc-grip:active { cursor: grabbing; }
      .sc-status {
        display: flex; align-items: center; gap: 7px; padding: 0 8px 0 4px;
        font-size: 12.5px; font-weight: 700; color: #f5f5f7; font-variant-numeric: tabular-nums;
      }
      .sc-rec-dot {
        width: 9px; height: 9px; border-radius: 999px; background: #ff453a;
        box-shadow: 0 0 10px rgba(255, 69, 58, 0.8);
        animation: scPulse 1.3s ease-in-out infinite;
      }
      .sc-rec-dot.paused { background: #ffd60a; box-shadow: none; animation: none; }
      @keyframes scPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
      .sc-click-pill {
        display: inline-flex; align-items: center; gap: 3px;
        padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700;
        color: #30d158; background: rgba(48, 209, 88, 0.14);
        border: 1px solid rgba(48, 209, 88, 0.3);
      }
      .sc-sep { width: 1px; height: 22px; background: rgba(255, 255, 255, 0.11); margin: 0 2px; }
      .sc-btn {
        position: relative; height: 34px; min-width: 34px; padding: 0 9px;
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        border: 1px solid transparent; border-radius: 999px;
        background: transparent; color: #d4d4d8; font-size: 11.5px; font-weight: 600;
        cursor: pointer; transition: all 0.14s ease;
      }
      .sc-btn:hover { background: rgba(255, 255, 255, 0.1); color: #ffffff; }
      .sc-btn:active { transform: scale(0.95); }
      .sc-btn[data-active="1"] {
        background: rgba(10, 132, 255, 0.22); border-color: rgba(10, 132, 255, 0.55); color: #ffffff;
      }
      .sc-btn[data-cmd="mic"][data-active="1"] {
        background: rgba(48, 209, 88, 0.18); border-color: rgba(48, 209, 88, 0.5); color: #30d158;
      }
      .sc-btn[data-cmd="blur-toggle"][data-active="1"] {
        background: rgba(10, 132, 255, 0.24); border-color: rgba(10, 132, 255, 0.65); color: #60a5fa;
      }
      .sc-btn-finish {
        background: linear-gradient(95deg, #ff453a, #ff7b3a); color: #ffffff;
        padding: 0 14px; font-weight: 700;
        box-shadow: 0 4px 16px rgba(255, 69, 58, 0.4);
      }
      .sc-btn-finish:hover { filter: brightness(1.08); background: linear-gradient(95deg, #ff453a, #ff7b3a); }
      .sc-btn-danger:hover { background: rgba(255, 69, 58, 0.18); color: #ff6961; }
      .sc-blur-count {
        display: none; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px;
        align-items: center; justify-content: center; font-size: 10px; font-weight: 800;
        background: #0a84ff; color: #fff;
      }
      .sc-color {
        width: 18px; height: 18px; border-radius: 999px; border: 2px solid transparent;
        cursor: pointer; transition: transform 0.12s ease;
      }
      .sc-color:hover { transform: scale(1.15); }
      .sc-color[data-active="1"] { border-color: #ffffff; transform: scale(1.15); }
      .sc-toast {
        position: fixed; top: 18px; left: 50%; transform: translateX(-50%) translateY(-8px);
        opacity: 0; pointer-events: none; padding: 8px 16px; border-radius: 999px;
        background: rgba(20, 22, 28, 0.92); backdrop-filter: blur(20px);
        border: 1px solid rgba(255,255,255,0.16); color: #f5f5f7;
        font-size: 12px; font-weight: 600; box-shadow: 0 12px 32px rgba(0,0,0,0.45);
        transition: all 0.2s ease;
      }
      .sc-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
      .sc-webcam {
        position: fixed; right: 24px; bottom: 92px; width: 148px; height: 148px;
        border-radius: 999px; overflow: hidden; pointer-events: auto; cursor: grab;
        border: 3px solid rgba(255, 255, 255, 0.85);
        box-shadow: 0 18px 42px rgba(0, 0, 0, 0.5);
        background: #0b0c10;
      }
      .sc-webcam video { width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); }
    `;
    shadow.appendChild(style);

    spotlightEl = document.createElement('div');
    spotlightEl.className = 'sc-spotlight';
    shadow.appendChild(spotlightEl);

    haloEl = document.createElement('div');
    haloEl.className = 'sc-halo';
    shadow.appendChild(haloEl);

    rippleLayerEl = document.createElement('div');
    rippleLayerEl.className = 'sc-ripple-layer';
    shadow.appendChild(rippleLayerEl);

    blurHoverBoxEl = document.createElement('div');
    blurHoverBoxEl.className = 'sc-blur-hover';
    shadow.appendChild(blurHoverBoxEl);

    canvasEl = document.createElement('canvas');
    canvasEl.className = 'sc-canvas';
    canvasCtx = canvasEl.getContext('2d');
    shadow.appendChild(canvasEl);

    countdownEl = document.createElement('div');
    countdownEl.className = 'sc-countdown';
    countdownEl.innerHTML = `
      <div class="sc-countdown-card">
        <div class="sc-countdown-num">3</div>
        <div class="sc-countdown-sub">Recording this tab with Auto-Zoom…</div>
        <button class="sc-countdown-cancel" type="button">Cancel (Esc)</button>
      </div>
    `;
    countdownEl.querySelector('.sc-countdown-cancel')!.addEventListener('click', () => cancelCountdown());
    shadow.appendChild(countdownEl);

    toastEl = document.createElement('div');
    toastEl.className = 'sc-toast';
    shadow.appendChild(toastEl);

    dockEl = document.createElement('div');
    dockEl.className = 'sc-dock-wrap';

    // Draw sub-palette (Apple HIG progressive disclosure)
    drawBarEl = document.createElement('div');
    drawBarEl.className = 'sc-drawbar';
    drawBarEl.innerHTML = `
      <button class="sc-btn" data-tool="pointer" title="Interact with page (V)">Pointer</button>
      <button class="sc-btn" data-tool="pen" title="Freehand Pen (D)">Pen</button>
      <button class="sc-btn" data-tool="highlighter" title="Highlighter (H)">Highlight</button>
      <button class="sc-btn" data-tool="laser" title="Auto-fade Laser Pointer (L)">Laser</button>
      <button class="sc-btn" data-tool="arrow" title="Arrow Callout (A)">Arrow</button>
      <button class="sc-btn" data-tool="box" title="Highlight Box (R)">Box</button>
      <div class="sc-sep"></div>
      ${ANNOTATION_COLORS.map(
        (c) => `<button class="sc-color" data-color="${c.hex}" title="${c.label}" style="background:${c.hex}"></button>`,
      ).join('')}
      <div class="sc-sep"></div>
      <button class="sc-btn" data-draw-action="undo" title="Undo stroke (Cmd+Z)">Undo</button>
      <button class="sc-btn sc-btn-danger" data-draw-action="clear" title="Clear all drawings">Clear</button>
    `;

    // Main frosted-glass control dock
    const mainDock = document.createElement('div');
    mainDock.className = 'sc-dock';
    mainDock.innerHTML = `
      <div class="sc-grip" title="Drag toolbar">⋮⋮</div>
      <div class="sc-status">
        <span class="sc-rec-dot"></span>
        <span class="sc-timer">00:00</span>
        <span class="sc-click-pill" title="Captured Auto-Zoom clicks">⚡ <span class="sc-clicks">0</span></span>
      </div>
      <div class="sc-sep"></div>
      <button class="sc-btn" data-cmd="pause-toggle" title="Pause Recording (Alt+Shift+P)"></button>
      <button class="sc-btn" data-cmd="mic" title="Toggle Microphone">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
      </button>
      <div class="sc-sep"></div>
      <button class="sc-btn" data-cmd="draw-toggle" title="Draw & Laser Annotations (D)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
        <span>Draw</span>
      </button>
      <button class="sc-btn" data-cmd="blur-toggle" title="Click any sensitive element on page to blur (B)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/><line x1="3" y1="3" x2="21" y2="21"/></svg>
        <span>Blur</span>
        <span class="sc-blur-count"></span>
      </button>
      <button class="sc-btn" data-cmd="blur-clear" style="display:none" title="Unblur all elements">Unblur</button>
      <button class="sc-btn" data-cmd="cursor-fx" title="Cycle Cursor Effect">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>
      </button>
      <button class="sc-btn" data-cmd="autohide" title="Auto-hide toolbar while idle">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <div class="sc-sep"></div>
      <button class="sc-btn" data-cmd="restart" title="Restart recording">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
      </button>
      <button class="sc-btn sc-btn-danger" data-cmd="discard" title="Discard recording">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
      </button>
      <button class="sc-btn sc-btn-finish" data-cmd="stop" title="Finish & Open in Studio (Alt+Shift+S)">Finish</button>
    `;

    dockEl.appendChild(drawBarEl);
    dockEl.appendChild(mainDock);
    shadow.appendChild(dockEl);
    document.documentElement.appendChild(hostEl);

    makeDraggable(dockEl, mainDock.querySelector('.sc-grip') as HTMLElement);
    wireDockEvents(mainDock, drawBarEl);
    wireCanvasDrawing();
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
  };

  const wireDockEvents = (mainDock: HTMLElement, drawBar: HTMLElement): void => {
    mainDock.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-cmd]');
      if (!btn) return;
      const cmd = btn.dataset.cmd;
      if (cmd === 'pause-toggle') {
        paused = !paused;
        if (paused) {
          pauseStartMs = performance.now();
          emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'pause' });
          showToast('Recording paused');
        } else {
          if (pauseStartMs !== null) {
            pausedAccumMs += performance.now() - pauseStartMs;
            pauseStartMs = null;
          }
          emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'resume' });
          showToast('Recording resumed');
        }
        updateToolbarUi();
      } else if (cmd === 'mic') {
        if (pushToTalk) {
          showToast('Push-to-Talk active — hold Alt to speak');
          return;
        }
        micEnabled = !micEnabled;
        emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'set-mic', enabled: micEnabled });
        showToast(micEnabled ? 'Microphone unmuted' : 'Microphone muted');
        updateToolbarUi();
      } else if (cmd === 'draw-toggle') {
        drawPaletteOpen = !drawPaletteOpen;
        if (drawPaletteOpen && activeTool === 'pointer') {
          activeTool = 'pen';
          blurMode = false;
        } else if (!drawPaletteOpen) {
          activeTool = 'pointer';
        }
        updateToolbarUi();
      } else if (cmd === 'blur-toggle') {
        blurMode = !blurMode;
        if (blurMode) {
          activeTool = 'pointer';
          drawPaletteOpen = false;
          showToast('Privacy Blur on — click any element on the page to blur');
        } else if (blurHoverBoxEl) {
          blurHoverBoxEl.style.display = 'none';
        }
        updateToolbarUi();
      } else if (cmd === 'blur-clear') {
        clearAllBlurs();
        showToast('Cleared all blurred elements');
      } else if (cmd === 'cursor-fx') {
        const order: CursorFxMode[] = ['ripples', 'halo', 'spotlight', 'off'];
        cursorFx = order[(order.indexOf(cursorFx) + 1) % order.length];
        showToast(
          cursorFx === 'ripples'
            ? 'Cursor: Click Ripples'
            : cursorFx === 'halo'
              ? 'Cursor: Highlight Halo'
              : cursorFx === 'spotlight'
                ? 'Cursor: Spotlight'
                : 'Cursor FX off',
        );
        updateToolbarUi();
      } else if (cmd === 'autohide') {
        autoHide = !autoHide;
        showToast(autoHide ? 'Toolbar auto-hide enabled' : 'Toolbar always visible');
        resetIdleAutoHide();
        updateToolbarUi();
      } else if (cmd === 'restart') {
        clickCount = 0;
        paused = false;
        pausedAccumMs = 0;
        pauseStartMs = null;
        startPerfMs = performance.now();
        store.clear();
        redrawCanvas();
        emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'restart' });
        showToast('Recording restarted');
        updateToolbarUi();
      } else if (cmd === 'discard') {
        emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'discard' });
        teardownOverlay();
      } else if (cmd === 'stop') {
        emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'stop' });
        teardownOverlay();
      }
    });

    drawBar.addEventListener('click', (e) => {
      const toolBtn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-tool]');
      if (toolBtn?.dataset.tool) {
        setTool(toolBtn.dataset.tool as AnnotationTool);
        return;
      }
      const colorBtn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-color]');
      if (colorBtn?.dataset.color) {
        activeColor = colorBtn.dataset.color;
        updateToolbarUi();
        return;
      }
      const actBtn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-draw-action]');
      if (actBtn?.dataset.drawAction === 'undo') {
        store.undo();
        redrawCanvas();
      } else if (actBtn?.dataset.drawAction === 'clear') {
        store.clear();
        redrawCanvas();
      }
    });
  };

  const wireCanvasDrawing = (): void => {
    if (!canvasEl) return;
    canvasEl.addEventListener('pointerdown', (e) => {
      if (activeTool === 'pointer' || e.button !== 0) return;
      isDrawing = true;
      try {
        canvasEl!.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors for synthetic pointer events
      }
      store.startStroke(activeTool, activeColor, e.clientX, e.clientY);
      redrawCanvas();
    });
    canvasEl.addEventListener('pointermove', (e) => {
      if (!isDrawing) return;
      store.appendPoint(e.clientX, e.clientY);
      redrawCanvas();
    });
    const finish = () => {
      if (!isDrawing) return;
      isDrawing = false;
      store.finishStroke();
      redrawCanvas();
    };
    canvasEl.addEventListener('pointerup', finish);
    canvasEl.addEventListener('pointercancel', finish);
  };

  const onPagePointerMove = (ev: PointerEvent): void => {
    resetIdleAutoHide();

    if (spotlightEl && cursorFx === 'spotlight' && recording) {
      spotlightEl.style.background = `radial-gradient(circle 128px at ${ev.clientX}px ${ev.clientY}px, transparent 0%, rgba(8, 10, 14, 0.56) 100%)`;
    }
    if (haloEl && cursorFx === 'halo' && recording) {
      haloEl.style.left = `${ev.clientX}px`;
      haloEl.style.top = `${ev.clientY}px`;
    }

    if (blurMode && blurHoverBoxEl) {
      const target = document.elementFromPoint(ev.clientX, ev.clientY);
      if (
        target instanceof HTMLElement &&
        target !== document.body &&
        target !== document.documentElement &&
        !isInsideOverlay(target)
      ) {
        hoveredBlurTarget = target;
        const r = target.getBoundingClientRect();
        blurHoverBoxEl.style.display = 'block';
        blurHoverBoxEl.style.left = `${r.left - 2}px`;
        blurHoverBoxEl.style.top = `${r.top - 2}px`;
        blurHoverBoxEl.style.width = `${r.width + 4}px`;
        blurHoverBoxEl.style.height = `${r.height + 4}px`;
      } else {
        hoveredBlurTarget = null;
        blurHoverBoxEl.style.display = 'none';
      }
      return;
    }

    if (!recording || paused || isInsideOverlay(ev.target)) return;
    const now = Date.now();
    if (now - lastMoveMs < MOVE_THROTTLE_MS) return;
    lastMoveMs = now;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    lastX = clamp01(ev.clientX / w);
    lastY = clamp01(ev.clientY / h);
    emitRuntime({
      type: 'SC_TELEMETRY_EVENT',
      event: { wallMs: now, x: lastX, y: lastY, type: 'move' },
      viewport: { width: w, height: h, dpr: window.devicePixelRatio || 1 },
    });
  };

  const onPagePointerDown = (ev: PointerEvent): void => {
    if (isInsideOverlay(ev.target)) return;

    if (blurMode) {
      ev.preventDefault();
      ev.stopPropagation();
      const target = hoveredBlurTarget || (ev.target instanceof HTMLElement ? ev.target : null);
      if (
        target &&
        target !== document.body &&
        target !== document.documentElement &&
        !isInsideOverlay(target)
      ) {
        if (blurredElements.has(target)) {
          target.removeAttribute(BLUR_ATTR);
          blurredElements.delete(target);
        } else {
          target.setAttribute(BLUR_ATTR, '1');
          blurredElements.add(target);
        }
        updateToolbarUi();
      }
      return;
    }

    if (!recording || paused) return;
    if (cursorFx === 'ripples') {
      spawnRipple(ev.clientX, ev.clientY);
    }

    // Do not count drawing strokes as UI click auto-zooms
    if (activeTool !== 'pointer') return;

    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    lastX = clamp01(ev.clientX / w);
    lastY = clamp01(ev.clientY / h);
    clickCount += 1;
    updateToolbarUi();
    emitRuntime({
      type: 'SC_TELEMETRY_EVENT',
      event: {
        wallMs: Date.now(),
        x: lastX,
        y: lastY,
        type: 'click',
        button: ev.button === 2 ? 'right' : ev.button === 1 ? 'middle' : 'left',
      },
      viewport: { width: w, height: h, dpr: window.devicePixelRatio || 1 },
    });
  };

  const onPageClickCapture = (ev: MouseEvent): void => {
    // Prevent navigating links or submitting forms while toggling Privacy Blur!
    if (blurMode && !isInsideOverlay(ev.target)) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (countdownInterval && ev.key === 'Escape') {
      cancelCountdown();
      return;
    }
    if (!recording) return;

    // Push-to-Talk: hold Alt to unmute live
    if (pushToTalk && ev.key === 'Alt' && !pttHeld) {
      pttHeld = true;
      emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'set-mic', enabled: true });
      updateToolbarUi();
      return;
    }

    const inInput =
      ev.target instanceof HTMLInputElement ||
      ev.target instanceof HTMLTextAreaElement ||
      (ev.target instanceof HTMLElement && ev.target.isContentEditable);

    if (ev.altKey && ev.shiftKey && ev.code === 'KeyP') {
      ev.preventDefault();
      (shadow?.querySelector('[data-cmd="pause-toggle"]') as HTMLElement | null)?.click();
      return;
    }
    if (ev.altKey && ev.shiftKey && ev.code === 'KeyS') {
      ev.preventDefault();
      (shadow?.querySelector('[data-cmd="stop"]') as HTMLElement | null)?.click();
      return;
    }
    if ((ev.metaKey || ev.ctrlKey) && ev.code === 'KeyZ' && drawPaletteOpen) {
      ev.preventDefault();
      store.undo();
      redrawCanvas();
      return;
    }
    if (!inInput && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (ev.key === 'Escape' && (blurMode || activeTool !== 'pointer')) {
        blurMode = false;
        setTool('pointer');
        if (blurHoverBoxEl) blurHoverBoxEl.style.display = 'none';
        return;
      }
      if (drawPaletteOpen) {
        const lower = ev.key.toLowerCase();
        if (lower === 'v') setTool('pointer');
        else if (lower === 'd') setTool('pen');
        else if (lower === 'h') setTool('highlighter');
        else if (lower === 'l') setTool('laser');
        else if (lower === 'a') setTool('arrow');
        else if (lower === 'r') setTool('box');
      }
    }

    if (!paused) {
      emitRuntime({
        type: 'SC_TELEMETRY_EVENT',
        event: { wallMs: Date.now(), x: lastX, y: lastY, type: 'keydown', key: ev.code || ev.key },
        viewport: {
          width: Math.max(1, window.innerWidth),
          height: Math.max(1, window.innerHeight),
          dpr: window.devicePixelRatio || 1,
        },
      });
    }
  };

  const onKeyUp = (ev: KeyboardEvent): void => {
    if (pushToTalk && ev.key === 'Alt' && pttHeld) {
      pttHeld = false;
      emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'set-mic', enabled: false });
      updateToolbarUi();
    }
  };

  const attachGlobalListeners = (): void => {
    window.addEventListener('pointermove', onPagePointerMove, { capture: true, passive: true });
    window.addEventListener('pointerdown', onPagePointerDown, { capture: true });
    window.addEventListener('click', onPageClickCapture, { capture: true });
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
  };

  const detachGlobalListeners = (): void => {
    window.removeEventListener('pointermove', onPagePointerMove, { capture: true });
    window.removeEventListener('pointerdown', onPagePointerDown, { capture: true });
    window.removeEventListener('click', onPageClickCapture, { capture: true });
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('keyup', onKeyUp, { capture: true });
  };

  const startCountdown = (seconds: number, opts?: { webcamEnabled?: boolean }): void => {
    mountOverlayHost();
    attachGlobalListeners();
    if (opts?.webcamEnabled) void mountWebcamBubble();
    if (!countdownEl) return;
    let left = Math.max(1, seconds);
    const numEl = countdownEl.querySelector('.sc-countdown-num')!;
    numEl.textContent = String(left);
    countdownEl.style.display = 'flex';

    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        if (countdownInterval) clearInterval(countdownInterval);
        countdownInterval = null;
        if (countdownEl) countdownEl.style.display = 'none';
        emitRuntime({ type: 'SC_OVERLAY_COUNTDOWN_DONE' });
      } else {
        numEl.textContent = String(left);
      }
    }, 850);
  };

  const cancelCountdown = (): void => {
    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = null;
    emitRuntime({ type: 'SC_OVERLAY_COUNTDOWN_CANCELED' });
    teardownOverlay();
  };

  const beginRecordingSession = (opts?: {
    micEnabled?: boolean;
    pushToTalk?: boolean;
    webcamEnabled?: boolean;
    warning?: string;
    showDock?: boolean;
  }): void => {
    mountOverlayHost();
    attachGlobalListeners();
    if (countdownEl) countdownEl.style.display = 'none';
    recording = true;
    paused = false;
    micEnabled = opts?.micEnabled ?? true;
    pushToTalk = Boolean(opts?.pushToTalk);
    pttHeld = false;
    clickCount = 0;
    pausedAccumMs = 0;
    pauseStartMs = null;
    startPerfMs = performance.now();
    store.clear();
    redrawCanvas();

    if (opts?.webcamEnabled) {
      void mountWebcamBubble();
    }

    if (dockEl && opts?.showDock !== false) {
      dockEl.classList.add('visible');
    }
    updateToolbarUi();
    resetIdleAutoHide();

    if (opts?.warning) {
      showToast(opts.warning);
    } else if (pushToTalk) {
      showToast('Recording live — hold Alt for Push-to-Talk');
    }

    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      if (!recording || !shadow) return;
      const timerEl = shadow.querySelector('.sc-timer');
      if (!timerEl) return;
      const extraPause = paused && pauseStartMs !== null ? performance.now() - pauseStartMs : 0;
      const elapsed = Math.max(0, performance.now() - startPerfMs - pausedAccumMs - extraPause);
      timerEl.textContent = formatTimer(elapsed);
    }, 200);
  };

  const teardownOverlay = (toastMsg?: string): void => {
    recording = false;
    paused = false;
    blurMode = false;
    activeTool = 'pointer';
    drawPaletteOpen = false;
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = null;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;

    detachGlobalListeners();
    window.removeEventListener('resize', resizeCanvas);
    clearAllBlurs();
    store.clear();
    unmountWebcamBubble();

    if (toastMsg && toastEl && hostEl) {
      if (dockEl) dockEl.classList.remove('visible');
      if (countdownEl) countdownEl.style.display = 'none';
      showToast(toastMsg);
      const ref = hostEl;
      setTimeout(() => {
        if (hostEl === ref && !recording) {
          ref.remove();
          hostEl = null;
          shadow = null;
        }
      }, 2500);
      return;
    }

    hostEl?.remove();
    hostEl = null;
    shadow = null;
  };

  if (typeof chrome !== 'undefined' && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg: any) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'SC_OVERLAY_START_COUNTDOWN') {
        startCountdown(msg.seconds ?? 3, { webcamEnabled: msg.webcamEnabled });
      } else if (msg.type === 'SC_OVERLAY_RECORDING_STARTED') {
        beginRecordingSession({
          micEnabled: msg.micEnabled,
          pushToTalk: msg.pushToTalk,
          webcamEnabled: msg.webcamEnabled,
          warning: msg.warning,
          showDock: true,
        });
      } else if (msg.type === 'SC_OVERLAY_TEARDOWN') {
        teardownOverlay(msg.toast);
      } else if (msg.type === 'SC_TELEMETRY_BEGIN') {
        // Legacy Studio-tab capture mode: still enable click telemetry + subtle ripples!
        beginRecordingSession({ showDock: false });
      } else if (msg.type === 'SC_TELEMETRY_END') {
        teardownOverlay();
      }
    });
  }

  // Export clean control handle for automated E2E verification
  win[GLOBAL_KEY] = {
    startCountdown,
    beginRecordingSession,
    teardownOverlay,
    setTool,
    getState: () => ({
      recording,
      paused,
      blurMode,
      blurredCount: blurredElements.size,
      activeTool,
      cursorFx,
      clickCount,
      strokeCount: store.getAllStrokes().length,
    }),
  };
})();
