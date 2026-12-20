import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Crop, Maximize2, Move, X } from 'lucide-react';
import type { CaptureRegion, DisplayMetrics } from '@shared/types';

type AspectLock = 'free' | '16:9' | '9:16' | '1:1';
type HandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type DragAction =
  | { kind: 'draw'; anchorX: number; anchorY: number }
  | { kind: 'move'; startX: number; startY: number; orig: Rect }
  | { kind: 'resize'; dir: HandleDir; startX: number; startY: number; orig: Rect };

const MIN_SIZE = 80;

function ratioForLock(lock: AspectLock): number | null {
  if (lock === '16:9') return 16 / 9;
  if (lock === '9:16') return 9 / 16;
  if (lock === '1:1') return 1;
  return null;
}

function clampRect(r: Rect, maxW: number, maxH: number): Rect {
  const w = Math.max(MIN_SIZE, Math.min(maxW, Math.round(r.w)));
  const h = Math.max(MIN_SIZE, Math.min(maxH, Math.round(r.h)));
  const x = Math.max(0, Math.min(maxW - w, Math.round(r.x)));
  const y = Math.max(0, Math.min(maxH - h, Math.round(r.y)));
  return { x, y, w, h };
}

interface RegionSelectorCanvasProps {
  metrics: DisplayMetrics;
  onConfirm: (region: CaptureRegion) => void;
  onCancel: () => void;
}

export const RegionSelectorCanvas: React.FC<RegionSelectorCanvasProps> = ({
  metrics,
  onConfirm,
  onCancel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [aspectLock, setAspectLock] = useState<AspectLock>('free');
  const [drag, setDrag] = useState<DragAction | null>(null);

  const viewW = metrics.bounds.width || window.innerWidth;
  const viewH = metrics.bounds.height || window.innerHeight;

  const buildCaptureRegion = useCallback(
    (r: Rect): CaptureRegion => {
      const clamped = clampRect(r, viewW, viewH);
      return {
        displayId: String(metrics.id),
        x: Number((clamped.x / viewW).toFixed(5)),
        y: Number((clamped.y / viewH).toFixed(5)),
        width: Number((clamped.w / viewW).toFixed(5)),
        height: Number((clamped.h / viewH).toFixed(5)),
        pxX: clamped.x,
        pxY: clamped.y,
        pxWidth: clamped.w,
        pxHeight: clamped.h,
        displayWidth: metrics.width,
        displayHeight: metrics.height,
        scaleFactor: metrics.scaleFactor,
      };
    },
    [metrics, viewH, viewW],
  );

  const confirmCurrent = useCallback(() => {
    if (!rect) return;
    onConfirm(buildCaptureRegion(rect));
  }, [buildCaptureRegion, onConfirm, rect]);

  // Keyboard shortcuts: Esc to cancel, Enter to confirm
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter' && rect) {
        e.preventDefault();
        confirmCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmCurrent, onCancel, rect]);

  const applyPresetBox = (lock: AspectLock) => {
    setAspectLock(lock);
    const ratio = ratioForLock(lock);
    if (!ratio) {
      if (!rect) {
        const w = Math.round(viewW * 0.62);
        const h = Math.round(viewH * 0.62);
        setRect({ x: Math.round((viewW - w) / 2), y: Math.round((viewH - h) / 2), w, h });
      }
      return;
    }

    let w = Math.round(viewW * 0.65);
    let h = Math.round(w / ratio);
    if (h > viewH * 0.78) {
      h = Math.round(viewH * 0.78);
      w = Math.round(h * ratio);
    }
    const cx = rect ? rect.x + rect.w / 2 : viewW / 2;
    const cy = rect ? rect.y + rect.h / 2 : viewH / 2;
    setRect(clampRect({ x: cx - w / 2, y: cy - h / 2, w, h }, viewW, viewH));
  };

  const getLocalPos = (e: React.PointerEvent) => {
    const bounds = containerRef.current?.getBoundingClientRect();
    const ox = bounds?.left ?? 0;
    const oy = bounds?.top ?? 0;
    return {
      px: Math.max(0, Math.min(viewW, e.clientX - ox)),
      py: Math.max(0, Math.min(viewH, e.clientY - oy)),
    };
  };

  const safeCapture = (el: HTMLElement, pointerId: number) => {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic pointer events without an active OS pointer id
    }
  };

  const handleBackdropPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { px, py } = getLocalPos(e);
    safeCapture(e.currentTarget as HTMLElement, e.pointerId);
    setDrag({ kind: 'draw', anchorX: px, anchorY: py });
    setRect({ x: px, y: py, w: 1, h: 1 });
  };

  const handleMoveStart = (e: React.PointerEvent) => {
    if (!rect || e.button !== 0) return;
    e.stopPropagation();
    const { px, py } = getLocalPos(e);
    safeCapture(e.currentTarget as HTMLElement, e.pointerId);
    setDrag({ kind: 'move', startX: px, startY: py, orig: { ...rect } });
  };

  const handleResizeStart = (e: React.PointerEvent, dir: HandleDir) => {
    if (!rect || e.button !== 0) return;
    e.stopPropagation();
    const { px, py } = getLocalPos(e);
    safeCapture(e.currentTarget as HTMLElement, e.pointerId);
    setDrag({ kind: 'resize', dir, startX: px, startY: py, orig: { ...rect } });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const { px, py } = getLocalPos(e);
    const ratio = ratioForLock(aspectLock);

    if (drag.kind === 'draw') {
      let dx = px - drag.anchorX;
      let dy = py - drag.anchorY;

      if (ratio) {
        const signX = dx >= 0 ? 1 : -1;
        const signY = dy >= 0 ? 1 : -1;
        const absW = Math.abs(dx);
        const absH = absW / ratio;
        dx = signX * absW;
        dy = signY * absH;
      }

      const x = dx >= 0 ? drag.anchorX : drag.anchorX + dx;
      const y = dy >= 0 ? drag.anchorY : drag.anchorY + dy;
      const w = Math.abs(dx);
      const h = Math.abs(dy);
      setRect({
        x: Math.max(0, Math.round(x)),
        y: Math.max(0, Math.round(y)),
        w: Math.max(1, Math.min(viewW - Math.max(0, x), Math.round(w))),
        h: Math.max(1, Math.min(viewH - Math.max(0, y), Math.round(h))),
      });
      return;
    }

    if (drag.kind === 'move') {
      const dx = px - drag.startX;
      const dy = py - drag.startY;
      setRect(
        clampRect(
          {
            x: drag.orig.x + dx,
            y: drag.orig.y + dy,
            w: drag.orig.w,
            h: drag.orig.h,
          },
          viewW,
          viewH,
        ),
      );
      return;
    }

    if (drag.kind === 'resize') {
      const dx = px - drag.startX;
      const dy = py - drag.startY;
      let { x, y, w, h } = drag.orig;

      if (drag.dir.includes('e')) w = drag.orig.w + dx;
      if (drag.dir.includes('s')) h = drag.orig.h + dy;
      if (drag.dir.includes('w')) {
        x = drag.orig.x + dx;
        w = drag.orig.w - dx;
      }
      if (drag.dir.includes('n')) {
        y = drag.orig.y + dy;
        h = drag.orig.h - dy;
      }

      if (ratio) {
        if (drag.dir === 'n' || drag.dir === 's') {
          w = h * ratio;
        } else {
          h = w / ratio;
        }
      }

      if (w < MIN_SIZE) {
        if (drag.dir.includes('w')) x = drag.orig.x + drag.orig.w - MIN_SIZE;
        w = MIN_SIZE;
      }
      if (h < MIN_SIZE) {
        if (drag.dir.includes('n')) y = drag.orig.y + drag.orig.h - MIN_SIZE;
        h = MIN_SIZE;
      }

      setRect(clampRect({ x, y, w, h }, viewW, viewH));
    }
  };

  const handlePointerUp = () => {
    if (drag?.kind === 'draw' && rect && (rect.w < MIN_SIZE || rect.h < MIN_SIZE)) {
      // Tiny accidental click -> reset cleanly so user can drag again
      setRect(null);
    }
    setDrag(null);
  };

  const handles: Array<{ dir: HandleDir; className: string; cursor: string }> = [
    { dir: 'nw', className: '-top-1.5 -left-1.5', cursor: 'nwse-resize' },
    { dir: 'n', className: '-top-1.5 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
    { dir: 'ne', className: '-top-1.5 -right-1.5', cursor: 'nesw-resize' },
    { dir: 'e', className: 'top-1/2 -right-1.5 -translate-y-1/2', cursor: 'ew-resize' },
    { dir: 'se', className: '-right-1.5 -bottom-1.5', cursor: 'nwse-resize' },
    { dir: 's', className: '-bottom-1.5 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
    { dir: 'sw', className: '-bottom-1.5 -left-1.5', cursor: 'nesw-resize' },
    { dir: 'w', className: 'top-1/2 -left-1.5 -translate-y-1/2', cursor: 'ew-resize' },
  ];

  // Position floating action toolbar cleanly below the box (or inside bottom if near screen bottom)
  const toolbarBelow = rect ? rect.y + rect.h + 72 < viewH : true;
  const isDrawing = drag?.kind === 'draw';
  const showRect = Boolean(rect && (rect.w > 12 || rect.h > 12));

  return (
    <div
      ref={containerRef}
      onPointerDown={handleBackdropPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={`relative h-full w-full overflow-hidden select-none ${
        showRect ? 'bg-transparent' : 'bg-black/30'
      } cursor-crosshair`}
    >
      {/* Initial centered guide pill before user starts dragging */}
      {!showRect && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-12 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-3"
        >
          <div className="flex items-center gap-3 rounded-full border border-white/15 bg-[#111319]/95 px-5 py-2.5 shadow-[0_18px_50px_rgba(0,0,0,0.8)] backdrop-blur-2xl">
            <Crop className="h-4 w-4 text-[#ff7b54]" />
            <span className="text-xs font-semibold text-white">
              Drag anywhere to select custom recording area
            </span>
            <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              ESC
            </span>
          </div>

          {/* Quick one-click preset starters */}
          <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-[#111319]/90 p-1 shadow-xl backdrop-blur-xl">
            {(['16:9', '9:16', '1:1'] as AspectLock[]).map((preset) => (
              <button
                key={preset}
                onClick={() => applyPresetBox(preset)}
                className="rounded-full px-3 py-1 text-[11px] font-semibold text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
              >
                {preset} Preset
              </button>
            ))}
            <button
              onClick={() =>
                onConfirm(buildCaptureRegion({ x: 0, y: 0, w: viewW, h: viewH }))
              }
              className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-white transition active:scale-95 hover:bg-white/20"
            >
              <Maximize2 className="h-3 w-3" />
              Full Screen
            </button>
            <button
              onClick={onCancel}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition hover:bg-red-500/20 hover:text-red-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Selected Clear Cutout Rectangle */}
      {showRect && rect && (
        <div
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
            backgroundColor: 'transparent',
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.42)',
          }}
          onPointerDown={handleMoveStart}
          className="absolute z-10 cursor-move border-2 border-[#ff6b3d] transition-shadow"
        >
          {/* Subtle rule-of-thirds guides while dragging/resizing */}
          {drag && (
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/20" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/20" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/20" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/20" />
            </div>
          )}

          {/* Live dimension badge */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-none absolute -top-9 left-0 flex items-center gap-1.5 rounded-full border border-white/15 bg-[#111319]/95 px-3 py-1 font-mono text-[11px] font-semibold text-white shadow-lg"
          >
            <Move className="h-3 w-3 text-[#ff7b54]" />
            <span>
              {Math.round(rect.w)} × {Math.round(rect.h)}
            </span>
            {metrics.scaleFactor > 1 && (
              <span className="text-[10px] text-zinc-400">
                ({Math.round(rect.w * metrics.scaleFactor)}×
                {Math.round(rect.h * metrics.scaleFactor)} px)
              </span>
            )}
          </div>

          {/* 8 tactile corner & edge resize handles */}
          {!isDrawing &&
            handles.map((h) => (
              <div
                key={h.dir}
                style={{ cursor: h.cursor }}
                onPointerDown={(e) => handleResizeStart(e, h.dir)}
                className={`absolute ${h.className} z-20 h-3.5 w-3.5 rounded-full border-2 border-[#ff5e3a] bg-white shadow-[0_2px_8px_rgba(0,0,0,0.6)] transition-transform hover:scale-125`}
              />
            ))}

          {/* Floating Confirm / Aspect Bar */}
          {!isDrawing && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className={`absolute left-1/2 z-30 flex w-max -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-[#111319]/95 p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.85)] backdrop-blur-2xl ${
                toolbarBelow ? '-bottom-16' : 'bottom-3'
              }`}
            >
              {(['free', '16:9', '9:16', '1:1'] as AspectLock[]).map((lock) => (
                <button
                  key={lock}
                  onClick={() => applyPresetBox(lock)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize transition active:scale-95 ${
                    aspectLock === lock
                      ? 'bg-white/15 text-white'
                      : 'text-zinc-400 hover:bg-white/8 hover:text-zinc-200'
                  }`}
                >
                  {lock}
                </button>
              ))}

              <div className="mx-0.5 h-4 w-px bg-white/15" />

              <button
                onClick={onCancel}
                title="Cancel (Esc)"
                className="flex items-center gap-1 rounded-full bg-white/6 px-3 py-1 text-xs font-medium text-zinc-300 transition active:scale-95 hover:bg-red-500/20 hover:text-red-200"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>

              <button
                onClick={confirmCurrent}
                className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-4 py-1 text-xs font-bold text-white shadow-[0_6px_20px_rgba(255,94,58,0.45)] transition active:scale-95 hover:brightness-110"
              >
                <Check className="h-3.5 w-3.5" />
                Use Area
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Dedicated Electron window entry for `#region-selector`.
 */
export const RegionSelectorWindowApp: React.FC = () => {
  const [metrics, setMetrics] = useState<DisplayMetrics>({
    id: 0,
    width: window.innerWidth * (window.devicePixelRatio || 1),
    height: window.innerHeight * (window.devicePixelRatio || 1),
    scaleFactor: window.devicePixelRatio || 1,
    bounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
  });

  useEffect(() => {
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.backgroundColor = 'transparent';
    if (!window.electronAPI) return;
    return window.electronAPI.onRegionSelectorInit((m) => setMetrics(m));
  }, []);

  return (
    <RegionSelectorCanvas
      metrics={metrics}
      onConfirm={(region) => window.electronAPI?.submitRegionSelection(region)}
      onCancel={() => window.electronAPI?.submitRegionSelection(null)}
    />
  );
};
