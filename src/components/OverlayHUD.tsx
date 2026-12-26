import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  GripVertical,
  Highlighter,
  Mic,
  MicOff,
  MousePointerClick,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import type { OverlayCommand, OverlayState } from '@shared/types';
import {
  ANNOTATION_COLORS,
  AnnotationStore,
  renderAnnotationsToCanvas,
  type AnnotationTool,
  type StrokeThickness,
} from '../../extension/annotationEngine';

function formatTimer(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

interface OverlayPillProps {
  state: OverlayState;
  onCommand: (cmd: OverlayCommand) => void;
  draggableWindow?: boolean;
  drawMode?: boolean;
  onToggleDraw?: (tool?: AnnotationTool) => void;
}

export const OverlayPill: React.FC<OverlayPillProps> = ({
  state,
  onCommand,
  draggableWindow = false,
  drawMode = false,
  onToggleDraw,
}) => {
  const [clickFlash, setClickFlash] = useState(false);

  useEffect(() => {
    if (state.clickCount <= 0) return;
    setClickFlash(true);
    const t = setTimeout(() => setClickFlash(false), 520);
    return () => clearTimeout(t);
  }, [state.clickCount]);

  if (state.phase === 'countdown') {
    return (
      <div className="flex items-center gap-3.5 rounded-full border border-white/15 bg-[#111319]/95 px-6 py-3 shadow-[0_18px_50px_rgba(0,0,0,0.75)] backdrop-blur-2xl">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#ff5e3a] to-[#ff9900] text-lg font-bold text-white shadow-[0_0_24px_rgba(255,94,58,0.6)]">
          {state.countdownValue ?? 3}
        </span>
        <div className="pr-2">
          <div className="text-xs font-semibold text-white">Get ready to record</div>
          <div className="text-[11px] text-zinc-400">
            Overlay is hidden from your screen capture
          </div>
        </div>
        <button
          onClick={() => onCommand('discard')}
          className="app-no-drag rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
        >
          Cancel
        </button>
      </div>
    );
  }

  const isPaused = state.phase === 'paused';
  const bars = [0.45, 0.85, 1.0, 0.72, 0.5];

  return (
    <div
      className={`flex items-center gap-2 rounded-full border bg-[#111319]/95 px-3 py-2 shadow-[0_20px_60px_rgba(0,0,0,0.85)] ring-1 ring-white/5 backdrop-blur-2xl transition-colors duration-200 ${
        clickFlash ? 'border-[#14f195]/60' : 'border-white/15'
      }`}
    >
      {/* Drag grip for frameless Electron overlay */}
      <div
        className={`${draggableWindow && !drawMode ? 'app-drag cursor-grab active:cursor-grabbing' : ''} flex items-center pl-1 text-zinc-500`}
        title="Drag overlay bar"
      >
        <GripVertical className="h-4 w-4" />
      </div>

      {/* Status LED + Timer */}
      <div className="flex items-center gap-2 rounded-full bg-black/45 px-3 py-1.5 ring-1 ring-white/5">
        <span
          className={`h-2.5 w-2.5 rounded-full ${
            isPaused
              ? 'bg-amber-400'
              : 'animate-pulse bg-[#ff5e3a] shadow-[0_0_12px_rgba(255,94,58,0.95)]'
          }`}
        />
        <span className="font-mono text-xs font-semibold tracking-wider text-white tabular-nums">
          {formatTimer(state.elapsedMs)}
        </span>
      </div>

      {/* Reactive Mic Level Meter + Mute Toggle */}
      <button
        onClick={() => onCommand('toggle-mic')}
        title={state.micEnabled ? 'Mute microphone' : 'Unmute microphone'}
        className={`app-no-drag flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs transition active:scale-95 ${
          state.micEnabled
            ? 'bg-white/6 text-zinc-200 hover:bg-white/12'
            : 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
        }`}
      >
        {state.micEnabled ? (
          <Mic className="h-3.5 w-3.5 text-[#14f195]" />
        ) : (
          <MicOff className="h-3.5 w-3.5" />
        )}
        <div className="flex h-3.5 items-end gap-[2px]">
          {bars.map((mult, idx) => {
            const level = state.micEnabled && !isPaused ? Math.min(1, state.micLevel * mult) : 0;
            const hPct = Math.max(20, Math.round(level * 100));
            return (
              <span
                key={idx}
                style={{ height: `${hPct}%` }}
                className={`w-[2.5px] rounded-full transition-all duration-75 ${
                  state.micEnabled ? 'bg-[#14f195]' : 'bg-zinc-600'
                }`}
              />
            );
          })}
        </div>
      </button>

      {/* Auto-Zoom Click Capture Pulse */}
      <div
        className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium transition-all duration-200 ${
          clickFlash
            ? 'scale-105 bg-[#14f195]/20 text-[#14f195] ring-1 ring-[#14f195]/50'
            : 'bg-white/5 text-zinc-400'
        }`}
        title="Global clicks captured for auto-zoom"
      >
        <MousePointerClick className="h-3.5 w-3.5" />
        <span className="font-mono tabular-nums">{state.clickCount}</span>
      </div>

      {/* Live Desktop Highlight & Draw Tools (when supported) */}
      {onToggleDraw && (
        <>
          <div className="h-5 w-px bg-white/10" />
          <button
            onClick={() => onToggleDraw('highlighter')}
            title="Live Desktop Highlighter & Annotations"
            className={`app-no-drag flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
              drawMode
                ? 'bg-amber-400 text-zinc-950 shadow-[0_0_16px_rgba(251,191,36,0.45)]'
                : 'bg-white/6 text-zinc-200 hover:bg-white/14 hover:text-white'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" />
            <span>Highlight</span>
          </button>
          <button
            onClick={() => onToggleDraw('pen')}
            title="Draw, Laser, Arrow, Box, Circle, Text & Spotlight"
            className={`app-no-drag flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
              drawMode
                ? 'bg-[#0a84ff] text-white'
                : 'bg-white/6 text-zinc-200 hover:bg-white/14 hover:text-white'
            }`}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Draw</span>
          </button>
        </>
      )}

      <div className="h-5 w-px bg-white/10" />

      {/* Pause / Resume */}
      <button
        onClick={() => onCommand(isPaused ? 'resume' : 'pause')}
        title={isPaused ? 'Resume recording' : 'Pause recording'}
        className="app-no-drag flex h-8 w-8 items-center justify-center rounded-full bg-white/6 text-zinc-200 transition active:scale-90 hover:bg-white/15 hover:text-white"
      >
        {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5" />}
      </button>

      {/* Restart */}
      <button
        onClick={() => onCommand('restart')}
        title="Restart recording"
        className="app-no-drag flex h-8 w-8 items-center justify-center rounded-full bg-white/6 text-zinc-300 transition active:scale-90 hover:bg-white/15 hover:text-white"
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </button>

      {/* Discard */}
      <button
        onClick={() => onCommand('discard')}
        title="Discard recording"
        className="app-no-drag flex h-8 w-8 items-center justify-center rounded-full bg-white/6 text-zinc-400 transition active:scale-90 hover:bg-red-500/20 hover:text-red-300"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {/* Primary Stop & Edit Action */}
      <button
        onClick={() => onCommand('stop')}
        className="app-no-drag flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-4 py-1.5 text-xs font-semibold text-white shadow-[0_6px_22px_rgba(255,94,58,0.45)] transition active:scale-95 hover:brightness-110"
      >
        <Square className="h-3 w-3 fill-current" />
        Finish
      </button>
    </div>
  );
};

/**
 * Standalone entry mounted inside Electron's transparent frameless `#overlay` window.
 * Supports BOTH compact floating recording dock AND full-screen live desktop Highlight / Draw / Laser / Text / Spotlight canvas!
 */
export const OverlayWindowApp: React.FC = () => {
  const [state, setState] = useState<OverlayState>({
    phase: 'recording',
    elapsedMs: 0,
    clickCount: 0,
    telemetryPoints: 0,
    micLevel: 0,
    micEnabled: true,
  });

  const [drawMode, setDrawMode] = useState(false);
  const [presentBackdrop, setPresentBackdrop] = useState<'live' | 'board'>('live');
  const [tool, setTool] = useState<AnnotationTool>('highlighter');
  const [color, setColor] = useState<string>('#ffd60a');
  const [thickness, setThickness] = useState<StrokeThickness>('md');
  const [spotlightOn, setSpotlightOn] = useState(false);
  const [spotPos, setSpotPos] = useState<{ x: number; y: number }>({ x: 640, y: 360 });
  const [textDraft, setTextDraft] = useState<{
    x: number;
    y: number;
    value: string;
    openedAt: number;
    editId?: string;
  } | null>(null);
  const [hoveredTextId, setHoveredTextId] = useState<string | null>(null);
  const [draggingTextId, setDraggingTextId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveStoreRef = useRef(new AnnotationStore());
  const boardStoreRef = useRef(new AnnotationStore());
  const storeRef = presentBackdrop === 'board' ? boardStoreRef : liveStoreRef;
  const isDrawingRef = useRef(false);
  const isErasingRef = useRef(false);
  const textDragRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const hoveredTextIdRef = useRef<string | null>(null);
  const draggingTextIdRef = useRef<string | null>(null);
  const rafRef = useRef(0);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const now = performance.now();
    const activeStore = presentBackdrop === 'board' ? boardStoreRef.current : liveStoreRef.current;
    activeStore.pruneExpired(now);
    renderAnnotationsToCanvas(ctx, window.innerWidth, window.innerHeight, activeStore.getAllStrokes(), now, {
      hoveredId: hoveredTextIdRef.current,
      draggingId: draggingTextIdRef.current,
    });
    if (activeStore.hasEphemeral() || isDrawingRef.current) {
      if (!rafRef.current) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = 0;
          redraw();
        });
      }
    }
  }, [presentBackdrop]);

  const exitDrawMode = useCallback(() => {
    setDrawMode(false);
    setPresentBackdrop('live');
    setSpotlightOn(false);
    setTextDraft(null);
    void window.electronAPI?.setOverlayDrawMode?.(false);
  }, []);

  const handleToggleDraw = useCallback(
    (requestedTool?: AnnotationTool) => {
      if (drawMode && (!requestedTool || requestedTool === tool)) {
        exitDrawMode();
        return;
      }
      if (requestedTool) {
        setTool(requestedTool);
        if (requestedTool === 'highlighter') setColor('#ffd60a');
      }
      if (!drawMode) {
        setDrawMode(true);
        void window.electronAPI?.setOverlayDrawMode?.(true);
      }
    },
    [drawMode, exitDrawMode, tool],
  );

  useEffect(() => {
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.backgroundColor = 'transparent';
    if (!window.electronAPI) return;
    return window.electronAPI.onOverlayState((next) => setState(next));
  }, []);

  useEffect(() => {
    if (!drawMode) return;
    const resize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      const ctx = canvas.getContext('2d');
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    };
    resize();
    window.addEventListener('resize', resize);
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'Escape') {
        exitDrawMode();
      } else if (e.key === '1') {
        setPresentBackdrop('live');
      } else if (e.key === '2') {
        setPresentBackdrop('board');
      } else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) storeRef.current.redo();
        else storeRef.current.undo();
        redraw();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKey);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [drawMode, exitDrawMode, redraw]);

  const commitText = () => {
    if (!textDraft) return;
    if (textDraft.editId) {
      storeRef.current.updateTextStroke(textDraft.editId, textDraft.value);
      redraw();
    } else if (textDraft.value.trim()) {
      storeRef.current.addTextStroke(color, textDraft.x, textDraft.y, textDraft.value, performance.now(), thickness);
      redraw();
    }
    setTextDraft(null);
  };

  if (!drawMode) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-transparent p-3">
        <OverlayPill
          state={state}
          draggableWindow
          drawMode={false}
          onToggleDraw={handleToggleDraw}
          onCommand={(cmd) => window.electronAPI?.sendOverlayCommand(cmd)}
        />
      </div>
    );
  }

  return (
    <div
      className={`fixed inset-0 transition-colors duration-200 ${
        presentBackdrop === 'board' ? 'bg-[#0f131d]' : 'bg-transparent'
      }`}
      onPointerMove={(e) => setSpotPos({ x: e.clientX, y: e.clientY })}
    >
      {spotlightOn && (
        <div
          className="pointer-events-none fixed inset-0"
          style={{
            background: `radial-gradient(circle 136px at ${spotPos.x}px ${spotPos.y}px, transparent 0%, rgba(8, 10, 14, 0.56) 100%)`,
          }}
        />
      )}

      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const ctx = canvasRef.current?.getContext('2d') ?? null;
          if (tool === 'text' || tool === 'pointer') {
            const hitText = storeRef.current.findTextStrokeAt(e.clientX, e.clientY, ctx);
            if (hitText && hitText.points[0]) {
              e.preventDefault();
              e.stopPropagation();
              textDragRef.current = {
                id: hitText.id,
                startClientX: e.clientX,
                startClientY: e.clientY,
                origX: hitText.points[0].x,
                origY: hitText.points[0].y,
                moved: false,
              };
              draggingTextIdRef.current = hitText.id;
              setDraggingTextId(hitText.id);
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
              redraw();
              return;
            }
          }
          if (tool === 'pointer') return;
          if (tool === 'text') {
            e.preventDefault();
            e.stopPropagation();
            setTextDraft({ x: e.clientX, y: e.clientY, value: '', openedAt: performance.now() });
            return;
          }
          if (tool === 'eraser') {
            isErasingRef.current = true;
            if (storeRef.current.eraseAt(e.clientX, e.clientY)) redraw();
            return;
          }
          isDrawingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
          storeRef.current.startStroke(tool, color, e.clientX, e.clientY, performance.now(), thickness);
          redraw();
        }}
        onPointerMove={(e) => {
          if (textDragRef.current) {
            const drag = textDragRef.current;
            const dx = e.clientX - drag.startClientX;
            const dy = e.clientY - drag.startClientY;
            if (!drag.moved && Math.hypot(dx, dy) >= 2) {
              drag.moved = true;
              storeRef.current.beginMoveStroke(drag.id);
            }
            if (drag.moved) {
              const nx = Math.max(18, Math.min(window.innerWidth - 36, drag.origX + dx));
              const ny = Math.max(24, Math.min(window.innerHeight - 24, drag.origY + dy));
              storeRef.current.setStrokeOrigin(drag.id, nx, ny);
              redraw();
            }
            return;
          }
          if (isErasingRef.current) {
            if (storeRef.current.eraseAt(e.clientX, e.clientY)) redraw();
            return;
          }
          if (!isDrawingRef.current) {
            if (tool === 'text' || tool === 'pointer') {
              const ctx = canvasRef.current?.getContext('2d') ?? null;
              const hit = storeRef.current.findTextStrokeAt(e.clientX, e.clientY, ctx);
              const nextId = hit?.id ?? null;
              if (nextId !== hoveredTextIdRef.current) {
                hoveredTextIdRef.current = nextId;
                setHoveredTextId(nextId);
                redraw();
              }
            } else if (hoveredTextIdRef.current) {
              hoveredTextIdRef.current = null;
              setHoveredTextId(null);
              redraw();
            }
            return;
          }
          storeRef.current.appendPoint(e.clientX, e.clientY);
          redraw();
        }}
        onPointerUp={() => {
          if (textDragRef.current) {
            textDragRef.current = null;
            draggingTextIdRef.current = null;
            setDraggingTextId(null);
            redraw();
            return;
          }
          isErasingRef.current = false;
          if (isDrawingRef.current) {
            isDrawingRef.current = false;
            storeRef.current.finishStroke();
            redraw();
          }
        }}
        onDoubleClick={(e) => {
          const ctx = canvasRef.current?.getContext('2d') ?? null;
          const hit = storeRef.current.findTextStrokeAt(e.clientX, e.clientY, ctx);
          if (hit && hit.points[0]) {
            e.preventDefault();
            setTextDraft({
              x: hit.points[0].x,
              y: hit.points[0].y,
              value: hit.text || '',
              openedAt: performance.now(),
              editId: hit.id,
            });
          }
        }}
        className={`fixed inset-0 h-full w-full ${
          draggingTextId
            ? 'cursor-grabbing'
            : hoveredTextId
              ? 'cursor-grab'
              : tool === 'text'
                ? 'cursor-text'
                : 'cursor-crosshair'
        }`}
      />

      {textDraft && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: textDraft.x, top: textDraft.y, borderColor: color }}
          className="fixed z-30 flex -translate-y-1/2 items-center gap-1.5 rounded-xl border-2 bg-[#111319]/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-xl"
        >
          <input
            autoFocus
            value={textDraft.value}
            onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commitText();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTextDraft(null);
              }
            }}
            onBlur={() => {
              if (performance.now() - textDraft.openedAt < 220) return;
              if (textDraft.value.trim()) commitText();
            }}
            placeholder="Type callout & Enter…"
            className="w-48 bg-transparent text-sm font-bold text-white placeholder-zinc-400 outline-none"
          />
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={commitText}
            className="rounded-full bg-[#30d158] px-2 py-0.5 text-[11px] font-bold text-zinc-950"
          >
            Add
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => setTextDraft(null)}
            className="rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] font-bold text-zinc-300"
          >
            ✕
          </button>
        </div>
      )}

      {/* Bottom Floating Draw Palette + Recording Pill */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center gap-2 px-4">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-2xl border border-white/15 bg-[#111319]/92 px-2.5 py-1.5 shadow-2xl backdrop-blur-2xl">
          {/* Present Mode Backdrop Switcher (1: Live Screen, 2: Blank Whiteboard) */}
          <div className="flex items-center gap-0.5 rounded-full bg-white/6 p-0.5">
            <button
              onClick={() => setPresentBackdrop('live')}
              title="Draw on Live Screen (1)"
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                presentBackdrop === 'live' ? 'bg-white text-zinc-950' : 'text-zinc-300'
              }`}
            >
              Live (1)
            </button>
            <button
              onClick={() => setPresentBackdrop('board')}
              title="Blank Presentation Whiteboard (2)"
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                presentBackdrop === 'board' ? 'bg-[#14f195] text-zinc-950' : 'text-zinc-300'
              }`}
            >
              Board (2)
            </button>
          </div>
          <div className="mx-1 h-4 w-px bg-white/12" />
          {(
            [
              { id: 'highlighter', label: 'Highlight' },
              { id: 'pen', label: 'Pen' },
              { id: 'laser', label: 'Laser' },
              { id: 'arrow', label: 'Arrow' },
              { id: 'box', label: 'Box' },
              { id: 'circle', label: 'Circle' },
              { id: 'text', label: 'Text' },
              { id: 'eraser', label: 'Eraser' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTool(t.id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                tool === t.id
                  ? 'bg-[#0a84ff] text-white'
                  : 'text-zinc-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
          <div className="mx-1 h-4 w-px bg-white/12" />
          {ANNOTATION_COLORS.map((c) => (
            <button
              key={c.id}
              onClick={() => setColor(c.hex)}
              title={c.label}
              style={{ backgroundColor: c.hex }}
              className={`h-4 w-4 rounded-full border transition ${
                color === c.hex ? 'scale-115 border-white' : 'border-white/25'
              }`}
            />
          ))}
          <div className="mx-1 h-4 w-px bg-white/12" />
          {(['sm', 'md', 'lg'] as const).map((sz) => (
            <button
              key={sz}
              onClick={() => setThickness(sz)}
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                thickness === sz ? 'bg-white/20 text-white' : 'text-zinc-400'
              }`}
            >
              {sz === 'sm' ? 'S' : sz === 'md' ? 'M' : 'L'}
            </button>
          ))}
          <div className="mx-1 h-4 w-px bg-white/12" />
          <button
            onClick={() => setSpotlightOn((v) => !v)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              spotlightOn ? 'bg-amber-400 text-zinc-950' : 'text-zinc-300 hover:bg-white/10'
            }`}
          >
            Spotlight
          </button>
          <button
            onClick={() => {
              storeRef.current.undo();
              redraw();
            }}
            className="rounded-full px-2 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10"
          >
            Undo
          </button>
          <button
            onClick={() => {
              storeRef.current.redo();
              redraw();
            }}
            className="rounded-full px-2 py-1 text-[11px] font-semibold text-zinc-300 hover:bg-white/10"
          >
            Redo
          </button>
          <button
            onClick={() => {
              storeRef.current.clear();
              redraw();
            }}
            className="rounded-full px-2 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-500/20"
          >
            Clear
          </button>
          <button
            onClick={exitDrawMode}
            className="rounded-full bg-white/12 px-3 py-1 text-[11px] font-bold text-white hover:bg-white/20"
          >
            Back to Apps (Esc)
          </button>
        </div>

        <div className="pointer-events-auto">
          <OverlayPill
            state={state}
            drawMode
            onToggleDraw={handleToggleDraw}
            onCommand={(cmd) => {
              if (cmd === 'stop' || cmd === 'discard') exitDrawMode();
              window.electronAPI?.sendOverlayCommand(cmd);
            }}
          />
        </div>
      </div>
    </div>
  );
};
