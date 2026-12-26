/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  ANNOTATION_COLORS,
  AnnotationStore,
  measureTextStrokeRect,
  renderAnnotationsToCanvas,
  type AnnotationTool,
  type StrokeThickness,
} from './annotationEngine';

declare const chrome: any;

type CursorFxMode = 'ripples' | 'halo' | 'spotlight' | 'off';

/**
 * ScreenCraft v0.3.0 In-Page Studio Overlay Suite (Shadow DOM isolated).
 * Full Screenity-surpassing live recording toolkit:
 *  - 3-2-1 circular glass countdown right over the recorded tab
 *  - Apple HIG / Material 3 frosted-glass draggable recording dock
 *  - 1-Click Highlight, Draw (Pen, Highlighter, Auto-Fade Laser, Arrow, Box, Circle, Text, Eraser),
 *    6 colors, S/M/L thickness, Undo/Redo, Clear
 *  - 1-Click Live Privacy Blur on any webpage DOM element (auto-restored on stop!)
 *  - Live Cursor FX with readable label (Ripples -> Highlight Halo -> Spotlight -> Off)
 *  - Live Toggleable Draggable Webcam Bubble with Circle/Rect, Mirror & Size controls
 *  - 60 Hz DOM click telemetry for automatic Auto-Zoom + Push-to-Talk + Auto-Hide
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
  let textBoxEl: HTMLDivElement | null = null;
  let textInputEl: HTMLInputElement | null = null;
  let textHandlesEl: HTMLDivElement | null = null;
  let textOpenedAtMs = 0;
  let editingTextStrokeId: string | null = null;
  let hoveredTextId: string | null = null;
  let draggingTextId: string | null = null;
  let lastClientX = Math.round(window.innerWidth / 2);
  let lastClientY = Math.round(window.innerHeight / 2);
  let webcamBubbleEl: HTMLDivElement | null = null;
  let webcamStream: MediaStream | null = null;
  let webcamMounting = false;
  let webcamMountToken = 0;
  let webcamDeviceId: string | undefined;
  let teardownToastTimer: ReturnType<typeof setTimeout> | null = null;
  let webcamShape: 'circle' | 'rounded' = 'circle';
  let webcamMirrored = true;
  let webcamSizeIdx = 1; // 0 = 116px, 1 = 152px, 2 = 204px
  const WEBCAM_SIZES = [116, 152, 204];

  const store = new AnnotationStore();
  let activeTool: AnnotationTool = 'pointer';
  let activeColor: string = ANNOTATION_COLORS[1].hex; // Vibrant Yellow default for Highlight/Draw!
  let activeThickness: StrokeThickness = 'md';
  let blurMode = false;
  let cursorFx: CursorFxMode = 'ripples';
  let autoHide = false;
  let sessionAlive = false;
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
  let isErasing = false;
  let pendingTextPoint: { x: number; y: number } | null = null;
  const blurredElements = new Set<HTMLElement>();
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
    }, 2200);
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

  const syncTextHandles = (): void => {
    if (!textHandlesEl) return;
    const interactive = (activeTool === 'pointer' || activeTool === 'text') && !blurMode;
    textHandlesEl.innerHTML = '';
    if (!interactive || !recording) return;

    const texts = store.getTextStrokes();
    for (const st of texts) {
      const rect = measureTextStrokeRect(st, canvasCtx);
      if (!rect) continue;

      const handle = document.createElement('div');
      handle.className = `sc-text-handle${draggingTextId === st.id ? ' dragging' : ''}`;
      handle.dataset.strokeId = st.id;
      handle.style.left = `${rect.x - 4}px`;
      handle.style.top = `${rect.y - 4}px`;
      handle.style.width = `${rect.width + 8}px`;
      handle.style.height = `${rect.height + 8}px`;
      handle.title = 'Drag to move · Double-click to edit';
      handle.innerHTML = `
        <div class="sc-text-handle-tools">
          <button type="button" data-txt-act="edit" title="Edit text">✎</button>
          <button type="button" data-txt-act="del" title="Delete text">✕</button>
        </div>
      `;

      handle.addEventListener('pointerenter', () => {
        if (!draggingTextId) {
          hoveredTextId = st.id;
          redrawCanvas();
        }
      });
      handle.addEventListener('pointerleave', () => {
        if (hoveredTextId === st.id && !draggingTextId) {
          hoveredTextId = null;
          redrawCanvas();
        }
      });

      handle.addEventListener('click', (ev) => {
        const btn = (ev.target as HTMLElement)?.closest<HTMLElement>('[data-txt-act]');
        if (!btn) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (btn.dataset.txtAct === 'del') {
          store.deleteStroke(st.id);
          if (hoveredTextId === st.id) hoveredTextId = null;
          redrawCanvas();
          syncTextHandles();
        } else if (btn.dataset.txtAct === 'edit') {
          const cur = store.getStrokeById(st.id);
          if (cur?.points[0]) {
            openFloatingTextAt(cur.points[0].x, cur.points[0].y, cur.id, cur.text || '');
          }
        }
      });

      handle.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const cur = store.getStrokeById(st.id);
        if (cur?.points[0]) {
          openFloatingTextAt(cur.points[0].x, cur.points[0].y, cur.id, cur.text || '');
        }
      });

      handle.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || (ev.target as HTMLElement)?.closest('[data-txt-act]')) return;
        ev.preventDefault();
        ev.stopPropagation();
        const cur = store.getStrokeById(st.id);
        if (!cur || !cur.points[0]) return;

        const startClientX = ev.clientX;
        const startClientY = ev.clientY;
        const origX = cur.points[0].x;
        const origY = cur.points[0].y;
        let moved = false;
        draggingTextId = st.id;
        hoveredTextId = st.id;
        handle.classList.add('dragging');
        try {
          handle.setPointerCapture(ev.pointerId);
        } catch {
          // Ignore synthetic pointer errors
        }

        const onMove = (moveEv: PointerEvent) => {
          const dx = moveEv.clientX - startClientX;
          const dy = moveEv.clientY - startClientY;
          if (!moved && Math.hypot(dx, dy) >= 2) {
            moved = true;
            store.beginMoveStroke(st.id);
          }
          if (!moved) return;
          const nextX = Math.max(18, Math.min(window.innerWidth - 36, origX + dx));
          const nextY = Math.max(24, Math.min(window.innerHeight - 24, origY + dy));
          store.setStrokeOrigin(st.id, nextX, nextY);
          const updated = store.getStrokeById(st.id);
          const updatedRect = updated ? measureTextStrokeRect(updated, canvasCtx) : null;
          if (updatedRect) {
            handle.style.left = `${updatedRect.x - 4}px`;
            handle.style.top = `${updatedRect.y - 4}px`;
          }
          redrawCanvas();
        };

        const onUp = () => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          draggingTextId = null;
          handle.classList.remove('dragging');
          redrawCanvas();
          syncTextHandles();
        };

        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });

      textHandlesEl.appendChild(handle);
    }
  };

  const redrawCanvas = (): void => {
    if (!canvasCtx) return;
    const now = performance.now();
    store.pruneExpired(now);
    renderAnnotationsToCanvas(
      canvasCtx,
      window.innerWidth,
      window.innerHeight,
      store.getAllStrokes(),
      now,
      { hoveredId: hoveredTextId, draggingId: draggingTextId },
    );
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

  const commitFloatingText = (): void => {
    if (!textInputEl || !textBoxEl || !pendingTextPoint) return;
    const val = textInputEl.value.trim();
    if (editingTextStrokeId) {
      store.updateTextStroke(editingTextStrokeId, val);
      editingTextStrokeId = null;
      redrawCanvas();
      syncTextHandles();
    } else if (val) {
      store.addTextStroke(activeColor, pendingTextPoint.x, pendingTextPoint.y, val, performance.now(), activeThickness);
      redrawCanvas();
      syncTextHandles();
    }
    pendingTextPoint = null;
    textInputEl.value = '';
    textBoxEl.style.display = 'none';
  };

  const cancelFloatingText = (): void => {
    pendingTextPoint = null;
    editingTextStrokeId = null;
    if (textInputEl) textInputEl.value = '';
    if (textBoxEl) textBoxEl.style.display = 'none';
  };

  const openFloatingTextAt = (x: number, y: number, editId?: string, initialValue = ''): void => {
    if (!textInputEl || !textBoxEl) return;
    if (pendingTextPoint && !editId && textInputEl.value.trim()) {
      commitFloatingText();
    }
    editingTextStrokeId = editId ?? null;
    pendingTextPoint = { x, y };
    textOpenedAtMs = performance.now();
    const safeX = Math.max(16, Math.min(window.innerWidth - 290, x));
    const safeY = Math.max(28, Math.min(window.innerHeight - 104, y));
    textBoxEl.style.left = `${safeX}px`;
    textBoxEl.style.top = `${safeY}px`;
    textBoxEl.style.borderColor = activeColor;
    textBoxEl.style.display = 'flex';
    textInputEl.value = initialValue;
    textInputEl.focus();
    textInputEl.select();
    requestAnimationFrame(() => {
      if (pendingTextPoint && textInputEl) textInputEl.focus();
    });
  };

  const updateToolbarUi = (): void => {
    if (!shadow || !dockEl) return;
    const q = (sel: string) => shadow!.querySelector(sel) as HTMLElement | null;

    const pauseBtn = q('[data-cmd="pause-toggle"]');
    if (pauseBtn) {
      pauseBtn.dataset.active = paused ? '1' : '0';
      pauseBtn.title = paused ? 'Resume Recording (Alt+Shift+P)' : 'Pause Recording (Alt+Shift+P)';
      pauseBtn.innerHTML = paused
        ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`
        : `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.5"/><rect x="14" y="4" width="4" height="16" rx="1.5"/></svg>`;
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

    const hlBtn = q('[data-cmd="highlight-quick"]');
    if (hlBtn) hlBtn.dataset.active = activeTool === 'highlighter' ? '1' : '0';

    const drawBtn = q('[data-cmd="draw-toggle"]');
    if (drawBtn) {
      drawBtn.dataset.active =
        drawPaletteOpen || (activeTool !== 'pointer' && activeTool !== 'highlighter' && activeTool !== 'text')
          ? '1'
          : '0';
    }

    const textBtn = q('[data-cmd="text-quick"]');
    if (textBtn) textBtn.dataset.active = activeTool === 'text' ? '1' : '0';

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
      const shortLbl =
        cursorFx === 'ripples'
          ? 'Ripples'
          : cursorFx === 'halo'
            ? 'Halo'
            : cursorFx === 'spotlight'
              ? 'Spotlight'
              : 'FX Off';
      const lblEl = q('.sc-fx-label');
      if (lblEl) lblEl.textContent = shortLbl;
      fxBtn.title = `Cursor: ${shortLbl} (click to cycle Ripples / Halo / Spotlight / Off)`;
    }

    const camBtn = q('[data-cmd="cam-toggle"]');
    if (camBtn) {
      camBtn.dataset.active = webcamBubbleEl || webcamMounting ? '1' : '0';
      camBtn.title = webcamBubbleEl || webcamMounting ? 'Hide Camera Bubble' : 'Show Camera Bubble';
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
      drawBarEl.querySelectorAll<HTMLElement>('[data-thickness]').forEach((b) => {
        b.dataset.active = b.dataset.thickness === activeThickness ? '1' : '0';
      });
    }

    if (canvasEl) {
      canvasEl.style.pointerEvents = activeTool !== 'pointer' && !blurMode ? 'auto' : 'none';
      canvasEl.style.cursor =
        activeTool === 'text'
          ? 'text'
          : activeTool === 'eraser'
            ? 'cell'
            : activeTool !== 'pointer'
              ? 'crosshair'
              : 'default';
    }

    if (spotlightEl) {
      spotlightEl.style.display = cursorFx === 'spotlight' && recording ? 'block' : 'none';
      if (cursorFx === 'spotlight') {
        spotlightEl.style.background = `radial-gradient(circle 132px at ${lastClientX}px ${lastClientY}px, transparent 0%, rgba(8, 10, 14, 0.58) 100%)`;
      }
    }
    if (haloEl) {
      haloEl.style.display = cursorFx === 'halo' && recording ? 'block' : 'none';
      if (cursorFx === 'halo') {
        haloEl.style.left = `${lastClientX}px`;
        haloEl.style.top = `${lastClientY}px`;
      }
    }
    syncTextHandles();
  };

  const setTool = (tool: AnnotationTool): void => {
    if (pendingTextPoint && tool !== 'text') commitFloatingText();
    activeTool = tool;
    if (tool !== 'pointer') {
      blurMode = false;
      if (blurHoverBoxEl) blurHoverBoxEl.style.display = 'none';
    }
    updateToolbarUi();
  };

  const applyWebcamStyle = (): void => {
    if (!webcamBubbleEl) return;
    const sz = WEBCAM_SIZES[webcamSizeIdx] ?? 152;
    webcamBubbleEl.style.width = `${sz}px`;
    webcamBubbleEl.style.height = `${sz}px`;
    webcamBubbleEl.style.borderRadius = webcamShape === 'circle' ? '999px' : '22px';
    const vid = webcamBubbleEl.querySelector('video');
    if (vid) {
      vid.style.transform = webcamMirrored ? 'scaleX(-1)' : 'none';
    }
  };

  const mountWebcamBubble = async (): Promise<void> => {
    if (!shadow || webcamBubbleEl || webcamMounting) return;
    webcamMounting = true;
    const token = ++webcamMountToken;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 480 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
          ...(webcamDeviceId ? { deviceId: { ideal: webcamDeviceId } } : {}),
        },
        audio: false,
      });

      // Abort & release camera if canceled, unmounted, or superseded while awaiting permission/hardware
      if (token !== webcamMountToken || !shadow || !sessionAlive) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      // Guarantee single webcam bubble in DOM (never duplicate!)
      shadow.querySelectorAll('.sc-webcam').forEach((node) => node.remove());
      webcamStream?.getTracks().forEach((t) => t.stop());
      webcamStream = stream;

      const bubble = document.createElement('div');
      bubble.className = 'sc-webcam';
      bubble.innerHTML = `
        <video autoplay muted playsinline></video>
        <div class="sc-webcam-controls">
          <button type="button" data-cam-act="shape" title="Toggle Circle / Rounded">◐</button>
          <button type="button" data-cam-act="mirror" title="Flip Camera">⇄</button>
          <button type="button" data-cam-act="size" title="Cycle Size (S/M/L)">⤢</button>
          <button type="button" data-cam-act="close" title="Hide Camera">✕</button>
        </div>
      `;
      const vid = bubble.querySelector('video')!;
      vid.muted = true;
      vid.playsInline = true;
      vid.srcObject = stream;
      void vid.play().catch(() => {});

      bubble.querySelector('.sc-webcam-controls')!.addEventListener('click', (e) => {
        e.stopPropagation();
        const btn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-cam-act]');
        if (!btn) return;
        const act = btn.dataset.camAct;
        if (act === 'shape') webcamShape = webcamShape === 'circle' ? 'rounded' : 'circle';
        else if (act === 'mirror') webcamMirrored = !webcamMirrored;
        else if (act === 'size') webcamSizeIdx = (webcamSizeIdx + 1) % WEBCAM_SIZES.length;
        else if (act === 'close') {
          unmountWebcamBubble();
          updateToolbarUi();
          return;
        }
        applyWebcamStyle();
      });
      shadow.appendChild(bubble);
      webcamBubbleEl = bubble;
      applyWebcamStyle();
      makeDraggable(bubble);
      updateToolbarUi();
    } catch {
      if (token === webcamMountToken) {
        showToast('Camera unavailable — allow Camera access in browser settings');
      }
    } finally {
      if (token === webcamMountToken) {
        webcamMounting = false;
      }
    }
  };

  const unmountWebcamBubble = (): void => {
    webcamMountToken += 1;
    webcamMounting = false;
    webcamStream?.getTracks().forEach((t) => t.stop());
    webcamStream = null;
    webcamBubbleEl?.remove();
    webcamBubbleEl = null;
    shadow?.querySelectorAll('.sc-webcam').forEach((node) => node.remove());
  };

  const makeDraggable = (el: HTMLElement, handle?: HTMLElement): void => {
    const dragTarget = handle || el;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    dragTarget.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement)?.closest('button')) return;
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
      try {
        dragTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic event errors
      }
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
    if (teardownToastTimer) {
      clearTimeout(teardownToastTimer);
      teardownToastTimer = null;
    }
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
        background: radial-gradient(circle 132px at 50% 50%, transparent 0%, rgba(8, 10, 14, 0.58) 100%);
        transition: opacity 0.2s ease;
      }
      .sc-halo {
        position: fixed; width: 48px; height: 48px; border-radius: 999px; pointer-events: none; display: none;
        transform: translate(-50%, -50%);
        background: radial-gradient(circle, rgba(255, 214, 10, 0.4) 0%, rgba(255, 94, 58, 0.16) 70%, transparent 100%);
        border: 2px solid rgba(255, 214, 10, 0.85);
      }
      .sc-ripple-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
      .sc-ripple {
        position: fixed; width: 16px; height: 16px; border-radius: 999px;
        transform: translate(-50%, -50%) scale(0.5);
        border: 2.5px solid #ff5e3a;
        background: rgba(255, 94, 58, 0.22);
        animation: scRipple 0.5s cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      @keyframes scRipple { to { transform: translate(-50%, -50%) scale(3.4); opacity: 0; } }
      .sc-blur-hover {
        position: fixed; display: none; pointer-events: none; border-radius: 8px;
        border: 2px dashed #0a84ff; background: rgba(10, 132, 255, 0.12);
        box-shadow: 0 0 0 2px rgba(10, 132, 255, 0.2);
        transition: all 0.08s ease;
      }
      .sc-text-box {
        position: fixed; display: none; align-items: center; gap: 6px; pointer-events: auto;
        padding: 5px 7px 5px 11px; border-radius: 14px; border: 2px solid #ffd60a;
        background: rgba(18, 20, 26, 0.96); transform: translateY(-50%);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.58); backdrop-filter: blur(20px);
        z-index: 20;
      }
      .sc-text-input {
        width: 210px; border: none; background: transparent; color: #ffffff;
        font-size: 14px; font-weight: 700; outline: none; font-family: inherit;
      }
      .sc-text-input::placeholder { color: rgba(255, 255, 255, 0.45); font-weight: 500; }
      .sc-text-act {
        width: 26px; height: 26px; border-radius: 999px; border: none; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 800;
      }
      .sc-text-ok { background: #30d158; color: #051b0c; }
      .sc-text-ok:hover { filter: brightness(1.08); }
      .sc-text-cancel { background: rgba(255, 255, 255, 0.12); color: #d4d4d8; }
      .sc-text-cancel:hover { background: rgba(255, 69, 58, 0.25); color: #fff; }
      .sc-text-handles { position: fixed; inset: 0; pointer-events: none; z-index: 12; }
      .sc-text-handle {
        position: fixed; pointer-events: auto; cursor: grab; border-radius: 13px;
        background: transparent; transition: background 0.12s ease;
      }
      .sc-text-handle:hover { background: rgba(255, 255, 255, 0.04); }
      .sc-text-handle.dragging { cursor: grabbing; }
      .sc-text-handle-tools {
        position: absolute; top: -24px; right: 0; display: flex; gap: 3px;
        opacity: 0; pointer-events: none; transition: opacity 0.14s ease;
      }
      .sc-text-handle:hover .sc-text-handle-tools { opacity: 1; pointer-events: auto; }
      .sc-text-handle.dragging .sc-text-handle-tools { opacity: 0; pointer-events: none; }
      .sc-text-handle-tools button {
        width: 21px; height: 21px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.22);
        background: rgba(17, 19, 25, 0.92); color: #f4f4f5; font-size: 10.5px; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .sc-text-handle-tools button:hover { background: #0a84ff; color: #fff; }
      .sc-text-handle-tools button[data-txt-act="del"]:hover { background: #ff453a; }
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
      .sc-countdown-num { font-size: 76px; font-weight: 800; line-height: 1; color: #fff; font-variant-numeric: tabular-nums; }
      .sc-countdown-sub { font-size: 13px; color: #a1a1aa; font-weight: 500; }
      .sc-countdown-cancel {
        margin-top: 4px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.08);
        color: #f4f4f5; border-radius: 999px; padding: 6px 16px; font-size: 12px; font-weight: 600; cursor: pointer;
      }
      .sc-countdown-cancel:hover { background: rgba(255,255,255,0.16); }

      .sc-dock-wrap {
        position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%);
        display: none; flex-direction: column; align-items: center; gap: 8px;
        pointer-events: none; transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .sc-dock-wrap.visible { display: flex; }
      .sc-dock-wrap.minimized { opacity: 0.32; transform: translateX(-50%) translateY(10px) scale(0.92); }
      .sc-dock-wrap.minimized:hover { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }

      .sc-drawbar {
        display: none; flex-wrap: nowrap; align-items: center; justify-content: center; gap: 3px;
        padding: 5px 8px; border-radius: 16px; pointer-events: auto;
        background: rgba(20, 22, 28, 0.92); backdrop-filter: blur(24px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.48);
      }
      .sc-drawbar .sc-btn { height: 28px; min-width: 24px; padding: 0 6px; font-size: 10.5px; }
      .sc-drawbar .sc-color { width: 15px; height: 15px; }
      .sc-dock {
        display: flex; align-items: center; gap: 5px; padding: 6px 8px;
        border-radius: 999px; pointer-events: auto;
        background: rgba(20, 22, 28, 0.9); backdrop-filter: blur(28px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255,255,255,0.08);
      }
      .sc-grip { width: 16px; height: 32px; display: flex; align-items: center; justify-content: center; color: #71717a; cursor: grab; user-select: none; }
      .sc-grip:active { cursor: grabbing; }
      .sc-status {
        display: flex; align-items: center; gap: 6px; padding: 0 6px 0 2px;
        font-size: 12px; font-weight: 700; color: #f5f5f7; font-variant-numeric: tabular-nums;
      }
      .sc-rec-dot { width: 9px; height: 9px; border-radius: 999px; background: #ff453a; box-shadow: 0 0 10px rgba(255,69,58,0.8); animation: scPulse 1.3s ease-in-out infinite; }
      .sc-rec-dot.paused { background: #ffd60a; box-shadow: none; animation: none; }
      @keyframes scPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
      .sc-click-pill {
        display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; border-radius: 999px;
        font-size: 10.5px; font-weight: 700; color: #30d158; background: rgba(48,209,88,0.14);
        border: 1px solid rgba(48,209,88,0.3);
      }
      .sc-sep { width: 1px; height: 20px; background: rgba(255, 255, 255, 0.11); margin: 0 1px; }
      .sc-btn {
        position: relative; height: 32px; min-width: 32px; padding: 0 8px;
        display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        border: 1px solid transparent; border-radius: 999px;
        background: transparent; color: #d4d4d8; font-size: 11px; font-weight: 600;
        cursor: pointer; transition: all 0.14s ease; white-space: nowrap;
      }
      .sc-btn:hover { background: rgba(255, 255, 255, 0.1); color: #ffffff; }
      .sc-btn:active { transform: scale(0.95); }
      .sc-btn[data-active="1"] { background: rgba(10, 132, 255, 0.24); border-color: rgba(10, 132, 255, 0.6); color: #ffffff; }
      .sc-btn[data-cmd="highlight-quick"][data-active="1"] { background: rgba(255, 214, 10, 0.24); border-color: rgba(255, 214, 10, 0.7); color: #ffd60a; }
      .sc-btn[data-cmd="mic"][data-active="1"] { background: rgba(48, 209, 88, 0.18); border-color: rgba(48, 209, 88, 0.5); color: #30d158; }
      .sc-btn[data-cmd="blur-toggle"][data-active="1"] { background: rgba(10, 132, 255, 0.26); border-color: rgba(10, 132, 255, 0.7); color: #60a5fa; }
      .sc-btn-finish { background: linear-gradient(95deg, #ff453a, #ff7b3a); color: #fff; padding: 0 13px; font-weight: 700; box-shadow: 0 4px 16px rgba(255,69,58,0.4); }
      .sc-btn-finish:hover { filter: brightness(1.08); background: linear-gradient(95deg, #ff453a, #ff7b3a); }
      .sc-btn-danger:hover { background: rgba(255, 69, 58, 0.18); color: #ff6961; }
      .sc-blur-count {
        display: none; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px;
        align-items: center; justify-content: center; font-size: 10px; font-weight: 800; background: #0a84ff; color: #fff;
      }
      .sc-color { width: 17px; height: 17px; border-radius: 999px; border: 2px solid transparent; cursor: pointer; transition: transform 0.12s ease; }
      .sc-color:hover, .sc-color[data-active="1"] { border-color: #fff; transform: scale(1.16); }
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
        position: fixed; right: 24px; bottom: 92px; width: 152px; height: 152px;
        border-radius: 999px; overflow: hidden; pointer-events: auto; cursor: grab;
        border: 3px solid rgba(255, 255, 255, 0.85);
        box-shadow: 0 18px 42px rgba(0, 0, 0, 0.5); background: #0b0c10;
        transition: border-radius 0.18s ease, width 0.18s ease, height 0.18s ease;
      }
      .sc-webcam video { width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); }
      .sc-webcam-controls {
        position: absolute; inset: auto 0 8px 0; display: flex; justify-content: center; gap: 4px;
        opacity: 0.45; transition: opacity 0.15s ease;
      }
      .sc-webcam:hover .sc-webcam-controls { opacity: 1; }
      .sc-webcam-controls button {
        width: 24px; height: 24px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.25);
        background: rgba(15, 17, 22, 0.85); color: #fff; font-size: 11px; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
      }
      .sc-webcam-controls button:hover { background: #0a84ff; }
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

    textHandlesEl = document.createElement('div');
    textHandlesEl.className = 'sc-text-handles';
    shadow.appendChild(textHandlesEl);

    textBoxEl = document.createElement('div');
    textBoxEl.className = 'sc-text-box';
    textBoxEl.innerHTML = `
      <input type="text" class="sc-text-input" placeholder="Type label & press Enter…" />
      <button type="button" class="sc-text-act sc-text-ok" title="Place text (Enter)">✓</button>
      <button type="button" class="sc-text-act sc-text-cancel" title="Cancel (Esc)">✕</button>
    `;
    textInputEl = textBoxEl.querySelector('.sc-text-input') as HTMLInputElement;
    const textOkBtn = textBoxEl.querySelector('.sc-text-ok') as HTMLButtonElement;
    const textCancelBtn = textBoxEl.querySelector('.sc-text-cancel') as HTMLButtonElement;

    const swallowHostKey = (e: KeyboardEvent) => {
      e.stopPropagation();
    };
    textInputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commitFloatingText();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelFloatingText();
      }
    });
    textInputEl.addEventListener('keypress', swallowHostKey);
    textInputEl.addEventListener('keyup', swallowHostKey);
    textInputEl.addEventListener('blur', () => {
      if (performance.now() - textOpenedAtMs < 240) {
        if (pendingTextPoint) {
          requestAnimationFrame(() => textInputEl?.focus());
        }
        return;
      }
      if (pendingTextPoint && textInputEl?.value.trim()) {
        commitFloatingText();
      }
    });
    textBoxEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    textOkBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    textOkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      commitFloatingText();
    });
    textCancelBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    textCancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      cancelFloatingText();
    });
    shadow.appendChild(textBoxEl);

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

    // Complete Screenity-parity Draw Sub-Palette
    drawBarEl = document.createElement('div');
    drawBarEl.className = 'sc-drawbar';
    drawBarEl.innerHTML = `
      <button class="sc-btn" data-tool="pointer" title="Interact with page (V)">Pointer</button>
      <button class="sc-btn" data-tool="highlighter" title="Highlighter Marker (H)">Highlight</button>
      <button class="sc-btn" data-tool="pen" title="Freehand Pen (D)">Pen</button>
      <button class="sc-btn" data-tool="laser" title="Auto-fade Laser (L)">Laser</button>
      <button class="sc-btn" data-tool="arrow" title="Arrow Callout (A)">Arrow</button>
      <button class="sc-btn" data-tool="box" title="Box (R)">Box</button>
      <button class="sc-btn" data-tool="circle" title="Circle / Oval (O)">Circle</button>
      <button class="sc-btn" data-tool="text" title="Text Callout (T)">Text</button>
      <button class="sc-btn" data-tool="eraser" title="Eraser (E)">Eraser</button>
      <div class="sc-sep"></div>
      ${ANNOTATION_COLORS.map(
        (c) => `<button class="sc-color" data-color="${c.hex}" title="${c.label}" style="background:${c.hex}"></button>`,
      ).join('')}
      <div class="sc-sep"></div>
      <button class="sc-btn" data-thickness="sm" title="Thin stroke">S</button>
      <button class="sc-btn" data-thickness="md" title="Medium stroke">M</button>
      <button class="sc-btn" data-thickness="lg" title="Bold stroke">L</button>
      <div class="sc-sep"></div>
      <button class="sc-btn" data-draw-action="undo" title="Undo (Cmd+Z)">Undo</button>
      <button class="sc-btn" data-draw-action="redo" title="Redo (Cmd+Shift+Z)">Redo</button>
      <button class="sc-btn sc-btn-danger" data-draw-action="clear" title="Clear all drawings">Clear</button>
    `;

    // Main Frosted-Glass Dock — every key Screenity feature clearly labeled & 1-click accessible!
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
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
      </button>
      <div class="sc-sep"></div>
      <button class="sc-btn" data-cmd="highlight-quick" title="1-Click Highlighter (H)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>
        <span>Highlight</span>
      </button>
      <button class="sc-btn" data-cmd="draw-toggle" title="Pen, Laser, Arrow, Box, Circle & Eraser (D)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
        <span>Draw</span>
      </button>
      <button class="sc-btn" data-cmd="text-quick" title="Type Text Callout on Page (T)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>
        <span>Text</span>
      </button>
      <button class="sc-btn" data-cmd="blur-toggle" title="Click any sensitive element on page to blur (B)">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/><line x1="3" y1="3" x2="21" y2="21"/></svg>
        <span>Blur</span>
        <span class="sc-blur-count"></span>
      </button>
      <button class="sc-btn" data-cmd="blur-clear" style="display:none" title="Unblur all elements">Unblur</button>
      <button class="sc-btn" data-cmd="cursor-fx" title="Cycle Cursor Effect: Ripples / Halo / Spotlight / Off">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>
        <span class="sc-fx-label">Ripples</span>
      </button>
      <button class="sc-btn" data-cmd="cam-toggle" title="Toggle Webcam Bubble">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2" ry="2"/></svg>
      </button>
      <button class="sc-btn" data-cmd="autohide" title="Auto-hide toolbar while idle">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <div class="sc-sep"></div>
      <button class="sc-btn" data-cmd="restart" title="Restart recording">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
      </button>
      <button class="sc-btn sc-btn-danger" data-cmd="discard" title="Discard recording">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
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
      } else if (cmd === 'highlight-quick') {
        if (activeTool === 'highlighter') {
          activeTool = 'pointer';
          drawPaletteOpen = false;
        } else {
          drawPaletteOpen = true;
          blurMode = false;
          activeTool = 'highlighter';
          activeColor = '#ffd60a';
        }
        updateToolbarUi();
      } else if (cmd === 'text-quick') {
        if (activeTool === 'text') {
          activeTool = 'pointer';
          drawPaletteOpen = false;
        } else {
          drawPaletteOpen = true;
          blurMode = false;
          activeTool = 'text';
          showToast('Click anywhere on the page to add text');
        }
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
        if (pendingTextPoint) commitFloatingText();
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
      } else if (cmd === 'cam-toggle') {
        if (webcamBubbleEl || webcamMounting) {
          unmountWebcamBubble();
          updateToolbarUi();
        } else {
          void mountWebcamBubble();
          updateToolbarUi();
        }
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
      const thickBtn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-thickness]');
      if (thickBtn?.dataset.thickness) {
        activeThickness = thickBtn.dataset.thickness as StrokeThickness;
        updateToolbarUi();
        return;
      }
      const actBtn = (e.target as HTMLElement)?.closest<HTMLElement>('[data-draw-action]');
      if (actBtn?.dataset.drawAction === 'undo') {
        store.undo();
        redrawCanvas();
        syncTextHandles();
      } else if (actBtn?.dataset.drawAction === 'redo') {
        store.redo();
        redrawCanvas();
        syncTextHandles();
      } else if (actBtn?.dataset.drawAction === 'clear') {
        store.clear();
        redrawCanvas();
        syncTextHandles();
      }
    });
  };

  const wireCanvasDrawing = (): void => {
    if (!canvasEl) return;
    canvasEl.addEventListener('pointerdown', (e) => {
      if (activeTool === 'pointer' || e.button !== 0) return;
      if (activeTool === 'text') {
        e.preventDefault();
        e.stopPropagation();
        openFloatingTextAt(e.clientX, e.clientY);
        return;
      }
      if (activeTool === 'eraser') {
        isErasing = true;
        if (store.eraseAt(e.clientX, e.clientY)) {
          redrawCanvas();
          syncTextHandles();
        }
        return;
      }
      isDrawing = true;
      try {
        canvasEl!.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic event capture errors
      }
      store.startStroke(activeTool, activeColor, e.clientX, e.clientY, performance.now(), activeThickness);
      redrawCanvas();
    });
    canvasEl.addEventListener('pointermove', (e) => {
      if (isErasing) {
        if (store.eraseAt(e.clientX, e.clientY)) {
          redrawCanvas();
          syncTextHandles();
        }
        return;
      }
      if (!isDrawing) return;
      store.appendPoint(e.clientX, e.clientY);
      redrawCanvas();
    });
    const finish = () => {
      if (isErasing) {
        isErasing = false;
        return;
      }
      if (!isDrawing) return;
      isDrawing = false;
      store.finishStroke();
      redrawCanvas();
    };
    canvasEl.addEventListener('pointerup', finish);
    canvasEl.addEventListener('pointercancel', finish);
  };

  const onPagePointerMove = (ev: PointerEvent): void => {
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;
    resetIdleAutoHide();

    if (spotlightEl && cursorFx === 'spotlight') {
      spotlightEl.style.background = `radial-gradient(circle 132px at ${ev.clientX}px ${ev.clientY}px, transparent 0%, rgba(8, 10, 14, 0.58) 100%)`;
    }
    if (haloEl && cursorFx === 'halo') {
      haloEl.style.left = `${ev.clientX}px`;
      haloEl.style.top = `${ev.clientY}px`;
    }

    if (blurMode && blurHoverBoxEl) {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (target && target !== document.body && target !== document.documentElement && !isInsideOverlay(target)) {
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
      if (target && target !== document.body && target !== document.documentElement && !isInsideOverlay(target)) {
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
    if (blurMode && !isInsideOverlay(ev.target)) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };

  const isEventInsideEditable = (ev: KeyboardEvent): boolean => {
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
    for (const node of path) {
      if (
        node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement ||
        (node instanceof HTMLElement && node.isContentEditable)
      ) {
        return true;
      }
    }
    return false;
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (countdownInterval && ev.key === 'Escape') {
      cancelCountdown();
      return;
    }
    if (!recording) return;

    // Never hijack keystrokes while typing inside our Shadow-DOM Text Callout or any webpage input!
    if (pendingTextPoint || isEventInsideEditable(ev)) {
      return;
    }

    if (pushToTalk && ev.key === 'Alt' && !pttHeld) {
      pttHeld = true;
      emitRuntime({ type: 'SC_OVERLAY_CMD', command: 'set-mic', enabled: true });
      updateToolbarUi();
      return;
    }

    const inInput = isEventInsideEditable(ev);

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
      if (ev.shiftKey) store.redo();
      else store.undo();
      redrawCanvas();
      syncTextHandles();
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
        else if (lower === 'o') setTool('circle');
        else if (lower === 't') setTool('text');
        else if (lower === 'e') setTool('eraser');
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

  const startCountdown = (seconds: number, opts?: { webcamEnabled?: boolean; camDeviceId?: string }): void => {
    sessionAlive = true;
    webcamDeviceId = opts?.camDeviceId;
    mountOverlayHost();
    attachGlobalListeners();
    if (opts?.webcamEnabled) void mountWebcamBubble();
    else unmountWebcamBubble();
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
    camDeviceId?: string;
    warning?: string;
    showDock?: boolean;
    elapsedMs?: number;
    paused?: boolean;
  }): void => {
    sessionAlive = true;
    webcamDeviceId = opts?.camDeviceId;
    mountOverlayHost();
    attachGlobalListeners();
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    if (countdownEl) countdownEl.style.display = 'none';
    const wasAlreadyRecording = recording;
    recording = true;
    paused = Boolean(opts?.paused);
    micEnabled = opts?.micEnabled ?? true;
    pushToTalk = Boolean(opts?.pushToTalk);
    pttHeld = false;
    if (!wasAlreadyRecording) {
      clickCount = 0;
      store.clear();
    }
    pausedAccumMs = 0;
    const seedElapsed = Math.max(0, Number(opts?.elapsedMs) || 0);
    startPerfMs = performance.now() - seedElapsed;
    pauseStartMs = paused ? performance.now() : null;
    redrawCanvas();
    syncTextHandles();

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
    sessionAlive = false;
    recording = false;
    paused = false;
    blurMode = false;
    activeTool = 'pointer';
    drawPaletteOpen = false;
    cancelFloatingText();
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
      if (teardownToastTimer) clearTimeout(teardownToastTimer);
      teardownToastTimer = setTimeout(() => {
        teardownToastTimer = null;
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
        startCountdown(msg.seconds ?? 3, {
          webcamEnabled: msg.webcamEnabled,
          camDeviceId: msg.camDeviceId,
        });
      } else if (msg.type === 'SC_OVERLAY_RECORDING_STARTED') {
        beginRecordingSession({
          micEnabled: msg.micEnabled,
          pushToTalk: msg.pushToTalk,
          webcamEnabled: msg.webcamEnabled,
          camDeviceId: msg.camDeviceId,
          warning: msg.warning,
          showDock: true,
          elapsedMs: msg.elapsedMs,
          paused: msg.paused,
        });
      } else if (msg.type === 'SC_OVERLAY_TEARDOWN') {
        teardownOverlay(msg.toast);
      } else if (msg.type === 'SC_TELEMETRY_BEGIN') {
        // Show the full floating annotation & blur dock in Studio-tab recording mode too!
        beginRecordingSession({
          showDock: true,
          micEnabled: msg.micEnabled,
          webcamEnabled: msg.webcamEnabled,
          elapsedMs: msg.elapsedMs,
          paused: msg.paused,
        });
      } else if (msg.type === 'SC_TELEMETRY_END') {
        teardownOverlay();
      }
    });
  }

  win[GLOBAL_KEY] = {
    startCountdown,
    beginRecordingSession,
    teardownOverlay,
    setTool,
    addText: (x: number, y: number, text: string) => {
      store.addTextStroke(activeColor, x, y, text, performance.now(), activeThickness);
      redrawCanvas();
      syncTextHandles();
    },
    getState: () => ({
      recording,
      paused,
      blurMode,
      blurredCount: blurredElements.size,
      activeTool,
      activeThickness,
      cursorFx,
      clickCount,
      strokeCount: store.getAllStrokes().length,
      canUndo: store.canUndo(),
      canRedo: store.canRedo(),
    }),
  };
})();
