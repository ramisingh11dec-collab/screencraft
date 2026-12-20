import React, { useEffect, useState } from 'react';
import {
  GripVertical,
  Mic,
  MicOff,
  MousePointerClick,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import type { OverlayCommand, OverlayState } from '@shared/types';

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
}

export const OverlayPill: React.FC<OverlayPillProps> = ({
  state,
  onCommand,
  draggableWindow = false,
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
      className={`flex items-center gap-2.5 rounded-full border bg-[#111319]/95 px-3 py-2 shadow-[0_20px_60px_rgba(0,0,0,0.85)] ring-1 ring-white/5 backdrop-blur-2xl transition-colors duration-200 ${
        clickFlash ? 'border-[#14f195]/60' : 'border-white/15'
      }`}
    >
      {/* Drag grip for frameless Electron overlay */}
      <div
        className={`${draggableWindow ? 'app-drag cursor-grab active:cursor-grabbing' : ''} flex items-center pl-1 text-zinc-500`}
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

  useEffect(() => {
    document.documentElement.style.backgroundColor = 'transparent';
    document.body.style.backgroundColor = 'transparent';
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.backgroundColor = 'transparent';
    if (!window.electronAPI) return;
    return window.electronAPI.onOverlayState((next) => setState(next));
  }, []);

  return (
    <div className="flex h-full w-full items-center justify-center bg-transparent p-3">
      <OverlayPill
        state={state}
        draggableWindow
        onCommand={(cmd) => window.electronAPI?.sendOverlayCommand(cmd)}
      />
    </div>
  );
};
