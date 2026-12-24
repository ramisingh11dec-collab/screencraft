import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  FolderPlus,
  GripVertical,
  Layers,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import type { ProjectSummary, SlideClip, VideoClip, ZoomBlock } from '@shared/types';
import {
  getClipRanges,
  getTotalTimelineDurationMs,
  mapPrimaryIntervalToOutputRanges,
  resolveTimelineAt,
} from '@/engine/timelineMapper';
import { useEditorStore } from '@/store/useEditorStore';

function formatTimeShort(ms: number): string {
  const sec = Math.max(0, ms / 1000);
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

async function probeVideoDurationMs(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    const cleanup = () => {
      v.onloadedmetadata = null;
      v.ondurationchange = null;
      v.onerror = null;
      v.removeAttribute('src');
      v.load();
    };
    const finish = (sec: number) => {
      cleanup();
      resolve(Math.max(500, Math.round(sec * 1000)));
    };
    const timer = setTimeout(() => finish(5), 4000);
    v.onerror = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('Could not read video metadata'));
    };
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        clearTimeout(timer);
        finish(v.duration);
      } else {
        v.ondurationchange = () => {
          if (Number.isFinite(v.duration) && v.duration > 0) {
            clearTimeout(timer);
            finish(v.duration);
          }
        };
        try {
          v.currentTime = 1e7;
        } catch {
          clearTimeout(timer);
          finish(5);
        }
      }
    };
    v.src = url;
  });
}

type DragMode =
  | { kind: 'scrub' }
  | {
      kind: 'reorder-clip';
      clipId: string;
      fromIndex: number;
      startX: number;
      hasMoved: boolean;
      dropSlot: number;
    }
  | {
      kind: 'trim-clip-left';
      clipId: string;
      startX: number;
      initialSourceStartMs: number;
      sourceEndMs: number;
      speed: number;
      trackWidthPx: number;
      initialTotalOutMs: number;
    }
  | {
      kind: 'trim-clip-right';
      clipId: string;
      startX: number;
      sourceStartMs: number;
      initialSourceEndMs: number;
      sourceDurationMs: number;
      speed: number;
      trackWidthPx: number;
      initialTotalOutMs: number;
    }
  | {
      kind: 'resize-slide';
      clipId: string;
      startX: number;
      initialDurationMs: number;
      trackWidthPx: number;
      initialTotalOutMs: number;
    }
  | { kind: 'move-block'; blockId: string; offsetMs: number; durationMs: number }
  | { kind: 'resize-left'; blockId: string }
  | { kind: 'resize-right'; blockId: string };

interface TimelineProps {
  onNotify?: (msg: string) => void;
}

export const Timeline: React.FC<TimelineProps> = ({ onNotify }) => {
  const project = useEditorStore((s) => s.project);
  const clips = useEditorStore((s) => s.clips);
  const zoomBlocks = useEditorStore((s) => s.zoomBlocks);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);
  const selectedBlockId = useEditorStore((s) => s.selectedBlockId);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);

  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);
  const setSelectedBlockId = useEditorStore((s) => s.setSelectedBlockId);
  const setSelectedClipId = useEditorStore((s) => s.setSelectedClipId);
  const addZoomBlockAt = useEditorStore((s) => s.addZoomBlockAt);
  const updateZoomBlock = useEditorStore((s) => s.updateZoomBlock);
  const deleteZoomBlock = useEditorStore((s) => s.deleteZoomBlock);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const insertSlideAtPlayhead = useEditorStore((s) => s.insertSlideAtPlayhead);
  const appendVideoClip = useEditorStore((s) => s.appendVideoClip);
  const updateClip = useEditorStore((s) => s.updateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const reorderClip = useEditorStore((s) => s.reorderClip);
  const rerunAutoZoom = useEditorStore((s) => s.rerunAutoZoom);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addClipMenuRef = useRef<HTMLDivElement | null>(null);

  const [drag, setDrag] = useState<DragMode | null>(null);
  const [showAddClipMenu, setShowAddClipMenu] = useState(false);
  const [savedProjects, setSavedProjects] = useState<ProjectSummary[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [clipThumbs, setClipThumbs] = useState<Record<string, string[]>>({});

  // Extract subtle visual filmstrip thumbnails for video clips cleanly in background
  useEffect(() => {
    let cancelled = false;
    const videoClips = clips.filter(
      (c): c is VideoClip => c.kind === 'video' && !c.isSyntheticDemo && Boolean(c.videoUrl),
    );
    const urls = Array.from(new Set(videoClips.map((c) => c.videoUrl)));

    for (const url of urls) {
      if (clipThumbs[url]) continue;
      void (async () => {
        try {
          const v = document.createElement('video');
          v.src = url;
          v.muted = true;
          v.playsInline = true;
          v.preload = 'auto';
          await new Promise<void>((res, rej) => {
            v.onloadeddata = () => res();
            v.onerror = () => rej(new Error('thumb-load'));
            setTimeout(() => res(), 2500);
          });
          if (cancelled || v.videoWidth <= 0) return;
          const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 4;
          const c = document.createElement('canvas');
          c.width = 96;
          c.height = 54;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          const frames: string[] = [];
          for (const frac of [0.1, 0.35, 0.6, 0.85]) {
            if (cancelled) return;
            await new Promise<void>((res) => {
              const done = () => res();
              v.addEventListener('seeked', done, { once: true });
              try {
                v.currentTime = Math.max(0, Math.min(dur - 0.05, dur * frac));
              } catch {
                res();
              }
              setTimeout(done, 180);
            });
            ctx.drawImage(v, 0, 0, c.width, c.height);
            frames.push(c.toDataURL('image/jpeg', 0.55));
          }
          if (!cancelled && frames.length > 0) {
            setClipThumbs((prev) => ({ ...prev, [url]: frames }));
          }
        } catch {
          // Non-fatal thumbnail extraction error
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [clips, clipThumbs]);

  const rawDurationMs = Math.max(1000, project?.telemetry.durationMs ?? 10000);
  const clipRanges = useMemo(() => getClipRanges(clips), [clips]);
  const totalOutMs = Math.max(500, getTotalTimelineDurationMs(clips));

  const videoCount = useMemo(() => clips.filter((c) => c.kind === 'video').length, [clips]);
  const slideCount = useMemo(() => clips.filter((c) => c.kind === 'slide').length, [clips]);

  const clickEvents = useMemo(
    () => (project?.telemetry.events ?? []).filter((e) => e.type === 'click'),
    [project],
  );

  // Close Add Clip popover on outside click
  useEffect(() => {
    if (!showAddClipMenu) return;
    const onDown = (e: MouseEvent) => {
      if (addClipMenuRef.current && !addClipMenuRef.current.contains(e.target as Node)) {
        setShowAddClipMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showAddClipMenu]);

  // Can we split the video at the current playhead?
  const resolvedAtPlayhead = useMemo(
    () => resolveTimelineAt(currentTimeMs, clips),
    [currentTimeMs, clips],
  );
  const canSplitAtPlayhead = useMemo(() => {
    if (!resolvedAtPlayhead || resolvedAtPlayhead.kind !== 'video') return false;
    const { clip, sourceTimeMs } = resolvedAtPlayhead;
    return sourceTimeMs - clip.sourceStartMs >= 250 && clip.sourceEndMs - sourceTimeMs >= 250;
  }, [resolvedAtPlayhead]);

  const pxToOutMs = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * totalOutMs);
  };

  const outToPrimarySourceMs = (outMs: number): number => {
    const resolved = resolveTimelineAt(outMs, clips);
    if (resolved && resolved.kind === 'video' && resolved.clip.isPrimaryRecording) {
      return resolved.sourceTimeMs;
    }
    return Math.round((outMs / totalOutMs) * rawDurationMs);
  };

  const toPct = (outMs: number) => `${Math.max(0, Math.min(100, (outMs / totalOutMs) * 100))}%`;

  // Compute drop slot (0..clips.length) for magnetic drag-and-drop reorder
  const computeDropSlot = (clientX: number): number => {
    const outMs = pxToOutMs(clientX);
    for (let i = 0; i < clipRanges.length; i++) {
      const mid = (clipRanges[i].startOutMs + clipRanges[i].endOutMs) / 2;
      if (outMs < mid) return i;
    }
    return clipRanges.length;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const outMs = pxToOutMs(e.clientX);

    if (drag.kind === 'scrub') {
      setCurrentTimeMs(Math.max(0, Math.min(totalOutMs, outMs)));
    } else if (drag.kind === 'reorder-clip') {
      const moved = drag.hasMoved || Math.abs(e.clientX - drag.startX) > 6;
      const dropSlot = computeDropSlot(e.clientX);
      if (moved !== drag.hasMoved || dropSlot !== drag.dropSlot) {
        setDrag({ ...drag, hasMoved: moved, dropSlot });
      }
    } else if (drag.kind === 'trim-clip-left') {
      const dxPx = e.clientX - drag.startX;
      const deltaOutMs = (dxPx / Math.max(1, drag.trackWidthPx)) * drag.initialTotalOutMs;
      const deltaSourceMs = deltaOutMs * drag.speed;
      const nextStart = Math.max(
        0,
        Math.min(drag.sourceEndMs - 250, Math.round(drag.initialSourceStartMs + deltaSourceMs)),
      );
      updateClip(drag.clipId, { sourceStartMs: nextStart });
    } else if (drag.kind === 'trim-clip-right') {
      const dxPx = e.clientX - drag.startX;
      const deltaOutMs = (dxPx / Math.max(1, drag.trackWidthPx)) * drag.initialTotalOutMs;
      const deltaSourceMs = deltaOutMs * drag.speed;
      const nextEnd = Math.min(
        drag.sourceDurationMs,
        Math.max(drag.sourceStartMs + 250, Math.round(drag.initialSourceEndMs + deltaSourceMs)),
      );
      updateClip(drag.clipId, { sourceEndMs: nextEnd });
    } else if (drag.kind === 'resize-slide') {
      const dxPx = e.clientX - drag.startX;
      const deltaMs = (dxPx / Math.max(1, drag.trackWidthPx)) * drag.initialTotalOutMs;
      const nextDur = Math.max(500, Math.min(10000, Math.round(drag.initialDurationMs + deltaMs)));
      updateClip(drag.clipId, { durationMs: nextDur });
    } else if (drag.kind === 'move-block') {
      const srcMs = outToPrimarySourceMs(outMs);
      const nextStart = Math.max(
        0,
        Math.min(rawDurationMs - drag.durationMs, srcMs - drag.offsetMs),
      );
      updateZoomBlock(drag.blockId, {
        startMs: Math.round(nextStart),
        endMs: Math.round(nextStart + drag.durationMs),
      });
    } else if (drag.kind === 'resize-left') {
      const blk = zoomBlocks.find((b) => b.id === drag.blockId);
      if (blk) {
        const srcMs = outToPrimarySourceMs(outMs);
        updateZoomBlock(blk.id, { startMs: Math.max(0, Math.min(blk.endMs - 500, srcMs)) });
      }
    } else if (drag.kind === 'resize-right') {
      const blk = zoomBlocks.find((b) => b.id === drag.blockId);
      if (blk) {
        const srcMs = outToPrimarySourceMs(outMs);
        updateZoomBlock(blk.id, {
          endMs: Math.min(rawDurationMs, Math.max(blk.startMs + 500, srcMs)),
        });
      }
    }
  };

  const handlePointerUp = () => {
    if (drag?.kind === 'reorder-clip') {
      if (drag.hasMoved) {
        const targetIdx =
          drag.dropSlot > drag.fromIndex ? drag.dropSlot - 1 : drag.dropSlot;
        const clampedTarget = Math.max(0, Math.min(clips.length - 1, targetIdx));
        if (clampedTarget !== drag.fromIndex) {
          const movedClip = clips[drag.fromIndex];
          reorderClip(drag.fromIndex, clampedTarget);
          const name =
            movedClip?.kind === 'slide'
              ? movedClip.title.trim() || 'Studio Slide'
              : movedClip?.label || 'Clip';
          onNotify?.(`Moved "${name}" to slot ${clampedTarget + 1}`);
        }
      } else {
        setSelectedClipId(drag.clipId, true);
      }
    }
    setDrag(null);
  };

  const startDrag = (e: React.PointerEvent, mode: DragMode) => {
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events
    }
    if (mode.kind === 'scrub') {
      setIsPlaying(false);
      setCurrentTimeMs(pxToOutMs(e.clientX));
    } else if (mode.kind === 'reorder-clip') {
      setSelectedClipId(mode.clipId, false);
    }
    setDrag(mode);
  };

  const rulerTicks = useMemo(() => {
    const count = 8;
    return Array.from({ length: count + 1 }, (_, i) => Math.round((totalOutMs / count) * i));
  }, [totalOutMs]);

  const handleDeleteSelected = () => {
    if (selectedClipId) {
      const ok = deleteClip(selectedClipId);
      if (ok) {
        onNotify?.('Removed clip from timeline');
      } else {
        onNotify?.('At least one clip must remain on the timeline');
      }
    } else if (selectedBlockId) {
      deleteZoomBlock(selectedBlockId);
      onNotify?.('Removed zoom block');
    }
  };

  const handleOpenAddClipMenu = async () => {
    const next = !showAddClipMenu;
    setShowAddClipMenu(next);
    if (next && window.electronAPI) {
      setLoadingSaved(true);
      try {
        const list = await window.electronAPI.listProjects();
        setSavedProjects(list);
      } catch {
        setSavedProjects([]);
      } finally {
        setLoadingSaved(false);
      }
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setShowAddClipMenu(false);
    if (!file) return;

    const blobUrl = URL.createObjectURL(file);
    try {
      const durationMs = await probeVideoDurationMs(blobUrl);
      const label = file.name.replace(/\.[^.]+$/, '') || 'Imported Clip';
      appendVideoClip({ label, videoUrl: blobUrl, durationMs });
      onNotify?.(`Added "${label}" (${(durationMs / 1000).toFixed(1)}s) to timeline`);
    } catch {
      URL.revokeObjectURL(blobUrl);
      onNotify?.('Could not load selected video file');
    }
  };

  const handleAppendSavedProject = async (summary: ProjectSummary) => {
    setShowAddClipMenu(false);
    if (!window.electronAPI) return;
    try {
      const loaded = await window.electronAPI.loadProject(summary.id);
      const dur = Math.max(500, loaded.telemetry.durationMs || summary.durationMs || 5000);
      appendVideoClip({
        label: loaded.name,
        videoUrl: loaded.screenVideoUrl,
        webcamUrl: loaded.webcamVideoUrl,
        durationMs: dur,
      });
      onNotify?.(`Appended "${loaded.name}" to end of timeline`);
    } catch {
      onNotify?.('Failed to append saved capture');
    }
  };

  // Drop indicator X percent during magnetic reorder drag
  const dropIndicatorLeftPct = useMemo(() => {
    if (drag?.kind !== 'reorder-clip' || !drag.hasMoved) return null;
    if (drag.dropSlot <= 0) return 0;
    if (drag.dropSlot >= clipRanges.length) return 100;
    return (clipRanges[drag.dropSlot].startOutMs / totalOutMs) * 100;
  }, [drag, clipRanges, totalOutMs]);

  return (
    <section
      className="flex h-52 shrink-0 flex-col border-t border-white/8 bg-[#0e1016] px-4 py-3"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* Hidden local video file importer */}
      <input
        ref={fileInputRef}
        data-testid="add-clip-file-input"
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        onChange={(e) => void handleFileImport(e)}
        className="hidden"
      />

      {/* Timeline toolbar */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-bold tracking-tight text-zinc-200">Studio Timeline</span>
          <span className="rounded-full bg-black/50 px-2.5 py-0.5 font-mono text-[11px] text-zinc-300 ring-1 ring-white/8">
            {formatTimeShort(currentTimeMs)} / {formatTimeShort(totalOutMs)}
          </span>
          <span className="text-[11px] text-zinc-500">
            {videoCount} {videoCount === 1 ? 'clip' : 'clips'}
            {slideCount > 0 && ` · ${slideCount} ${slideCount === 1 ? 'slide' : 'slides'}`}
            {' · '}
            {zoomBlocks.length} {zoomBlocks.length === 1 ? 'zoom' : 'zooms'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Split clip at playhead */}
          <button
            data-testid="split-clip-btn"
            disabled={!canSplitAtPlayhead}
            onClick={() => {
              const ok = splitAtPlayhead();
              if (ok) onNotify?.(`Split clip at ${formatTimeShort(currentTimeMs)}`);
            }}
            title="Split video clip at playhead (S)"
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/6 px-3 py-1 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:border-sky-400/50 hover:bg-sky-500/15 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Scissors className="h-3.5 w-3.5 text-sky-400" />
            Split
          </button>

          {/* Add Clip (Import local MP4/WebM/MOV or append saved capture) */}
          <div ref={addClipMenuRef} className="relative">
            <button
              data-testid="add-clip-btn"
              onClick={() => void handleOpenAddClipMenu()}
              title="Append a video clip to the end of your timeline"
              className="flex items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-500/12 px-3 py-1 text-xs font-semibold text-sky-200 transition active:scale-95 hover:bg-sky-500/22 hover:text-white"
            >
              <Film className="h-3.5 w-3.5 text-sky-300" />
              + Add Clip
            </button>

            {showAddClipMenu && (
              <div className="absolute right-0 bottom-full z-40 mb-2 w-64 rounded-2xl border border-white/12 bg-[#141722]/98 p-2 shadow-2xl backdrop-blur-xl">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-white transition hover:bg-white/10"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-400" />
                  <div>
                    <div>Import Video File…</div>
                    <div className="text-[10px] font-normal text-zinc-400">
                      Append MP4, WebM, or MOV
                    </div>
                  </div>
                </button>

                {window.electronAPI && (
                  <div className="mt-1.5 border-t border-white/8 pt-1.5">
                    <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      Append Saved Capture
                    </div>
                    {loadingSaved ? (
                      <div className="px-3 py-2 text-[11px] text-zinc-400">Loading takes…</div>
                    ) : savedProjects.length === 0 ? (
                      <div className="px-3 py-2 text-[11px] text-zinc-500">
                        No saved captures yet
                      </div>
                    ) : (
                      <div className="max-h-40 space-y-0.5 overflow-y-auto">
                        {savedProjects.slice(0, 6).map((p) => (
                          <button
                            key={p.id}
                            onClick={() => void handleAppendSavedProject(p)}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-xs text-zinc-200 transition hover:bg-white/10 hover:text-white"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <FolderPlus className="h-3.5 w-3.5 shrink-0 text-[#14f195]" />
                              <span className="truncate">{p.name}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-zinc-400">
                              {(p.durationMs / 1000).toFixed(1)}s
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Insert Studio Slide (framed to match recording) */}
          <button
            data-testid="add-slide-btn"
            onClick={() => {
              insertSlideAtPlayhead('title');
              onNotify?.('Inserted Studio Slide — drag any clip to reorder');
            }}
            title="Insert a framed Studio Slide at the playhead (drag anywhere on the track to reorder)"
            className="flex items-center gap-1.5 rounded-full border border-[#14f195]/35 bg-[#14f195]/10 px-3 py-1 text-xs font-semibold text-[#a7f3d0] transition active:scale-95 hover:bg-[#14f195]/20 hover:text-white"
          >
            <Layers className="h-3.5 w-3.5 text-[#14f195]" />
            + Add Slide
          </button>

          <button
            onClick={() => {
              const srcMs = outToPrimarySourceMs(currentTimeMs);
              addZoomBlockAt(srcMs);
              onNotify?.(`Added 2.0× zoom at ${formatTimeShort(currentTimeMs)}`);
            }}
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/6 px-3 py-1 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:border-[#ff7b54]/50 hover:bg-[#ff5e3a]/15"
          >
            <Plus className="h-3.5 w-3.5 text-[#ff7b54]" />
            Add Zoom
          </button>

          <button
            onClick={() => {
              rerunAutoZoom();
              onNotify?.('Re-computed auto-zoom blocks from telemetry');
            }}
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/6 px-3 py-1 text-xs font-medium text-zinc-300 transition active:scale-95 hover:bg-white/12 hover:text-white"
            title="Re-run click & dwell auto-zoom clustering"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#ff8c1a]" />
            Auto-Zoom
          </button>

          {(selectedBlockId || selectedClipId) && (
            <button
              data-testid="delete-selected-btn"
              onClick={handleDeleteSelected}
              disabled={Boolean(selectedClipId && clips.length <= 1)}
              className="flex items-center gap-1 rounded-full border border-red-500/35 bg-red-500/12 px-3 py-1 text-xs font-medium text-red-300 transition active:scale-95 hover:bg-red-500/25 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          )}
        </div>
      </div>

      {/* Interactive Magnetic Multi-Clip Track Area */}
      <div
        ref={trackRef}
        onPointerDown={(e) => startDrag(e, { kind: 'scrub' })}
        className="relative flex flex-1 cursor-pointer flex-col justify-between rounded-2xl border border-white/8 bg-[#090a0e] px-0 py-1.5"
      >
        {/* Ruler ticks */}
        <div className="relative h-4 border-b border-white/6">
          {rulerTicks.map((ms, idx) => (
            <span
              key={`${ms}_${idx}`}
              style={{ left: toPct(ms) }}
              className={`pointer-events-none absolute font-mono text-[10px] text-zinc-500 ${
                idx === 0
                  ? 'translate-x-1'
                  : idx === rulerTicks.length - 1
                    ? '-translate-x-full pr-1'
                    : '-translate-x-1/2'
              }`}
            >
              {formatTimeShort(ms)}
            </span>
          ))}
        </div>

        {/* Track 1: Unified Magnetic Clips & Slides (drag body to reorder, drag edges to trim/resize) */}
        <div className="relative my-1.5 h-10 bg-black/40" data-testid="magnetic-clips-track">
          {clipRanges.map((range) => {
            const { clip, index, startOutMs, durationOutMs } = range;
            const leftPct = (startOutMs / totalOutMs) * 100;
            const widthPct = Math.max(1.8, (durationOutMs / totalOutMs) * 100);
            const selected = clip.id === selectedClipId;
            const isBeingDragged =
              drag?.kind === 'reorder-clip' && drag.clipId === clip.id && drag.hasMoved;

            if (clip.kind === 'slide') {
              const slide = clip as SlideClip;
              const label =
                slide.title.trim() ||
                (slide.variant === 'clean' ? 'Clean Studio Card' : `${slide.variant} slide`);

              return (
                <div
                  key={slide.id}
                  data-clip-id={slide.id}
                  data-clip-kind="slide"
                  data-clip-index={index}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  onPointerDown={(e) =>
                    startDrag(e, {
                      kind: 'reorder-clip',
                      clipId: slide.id,
                      fromIndex: index,
                      startX: e.clientX,
                      hasMoved: false,
                      dropSlot: index,
                    })
                  }
                  className={`group absolute inset-y-0.5 flex cursor-grab items-center justify-between overflow-hidden rounded-lg border px-2 text-[10px] font-bold transition-shadow active:cursor-grabbing ${
                    isBeingDragged ? 'z-20 opacity-60 ring-2 ring-white' : 'z-10'
                  } ${
                    selected
                      ? 'border-[#14f195] bg-[#14f195]/28 text-white shadow-[0_0_16px_rgba(20,241,149,0.35)] ring-1 ring-[#14f195]'
                      : 'border-[#14f195]/50 bg-[#14f195]/16 text-[#a7f3d0] hover:bg-[#14f195]/25'
                  }`}
                >
                  <span className="pointer-events-none flex min-w-0 items-center gap-1 truncate">
                    <GripVertical className="h-3 w-3 shrink-0 opacity-60" />
                    <Layers className="h-3 w-3 shrink-0" />
                    <span className="truncate">{label}</span>
                  </span>
                  <span className="pointer-events-none ml-1 shrink-0 font-mono text-[9px] opacity-85">
                    {(durationOutMs / 1000).toFixed(1)}s
                  </span>

                  {/* Right edge drag handle to resize slide duration */}
                  <div
                    onPointerDown={(e) => {
                      setSelectedClipId(slide.id);
                      const rect = trackRef.current?.getBoundingClientRect();
                      startDrag(e, {
                        kind: 'resize-slide',
                        clipId: slide.id,
                        startX: e.clientX,
                        initialDurationMs: slide.durationMs,
                        trackWidthPx: rect?.width ?? 800,
                        initialTotalOutMs: totalOutMs,
                      });
                    }}
                    title="Drag to resize slide duration"
                    className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-white/40"
                  />
                </div>
              );
            }

            const video = clip as VideoClip;
            const srcSpan = Math.max(1, video.sourceEndMs - video.sourceStartMs);

            return (
              <div
                key={video.id}
                data-clip-id={video.id}
                data-clip-kind="video"
                data-clip-index={index}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                onPointerDown={(e) =>
                  startDrag(e, {
                    kind: 'reorder-clip',
                    clipId: video.id,
                    fromIndex: index,
                    startX: e.clientX,
                    hasMoved: false,
                    dropSlot: index,
                  })
                }
                className={`group absolute inset-y-0.5 flex cursor-grab items-center justify-between overflow-hidden rounded-lg border px-2 text-[10px] font-semibold transition-shadow active:cursor-grabbing ${
                  isBeingDragged ? 'z-20 opacity-60 ring-2 ring-white' : 'z-10'
                } ${
                  selected
                    ? 'border-sky-300 bg-sky-500/28 text-white shadow-[0_0_16px_rgba(56,189,248,0.35)] ring-1 ring-sky-300'
                    : video.isPrimaryRecording
                      ? 'border-sky-400/35 bg-sky-500/14 text-sky-100 hover:bg-sky-500/22'
                      : 'border-violet-400/45 bg-violet-500/18 text-violet-100 hover:bg-violet-500/26'
                }`}
              >
                {/* Left trim handle */}
                <div
                  onPointerDown={(e) => {
                    setSelectedClipId(video.id);
                    const rect = trackRef.current?.getBoundingClientRect();
                    startDrag(e, {
                      kind: 'trim-clip-left',
                      clipId: video.id,
                      startX: e.clientX,
                      initialSourceStartMs: video.sourceStartMs,
                      sourceEndMs: video.sourceEndMs,
                      speed: video.speed || 1,
                      trackWidthPx: rect?.width ?? 800,
                      initialTotalOutMs: totalOutMs,
                    });
                  }}
                  title={`Trim in (${formatTimeShort(video.sourceStartMs)})`}
                  className="absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize bg-sky-300/35 opacity-60 transition group-hover:opacity-100 hover:bg-sky-200"
                />

                {/* Subtle Filmstrip Thumbnails inside VideoClip */}
                {clipThumbs[video.videoUrl]?.length ? (
                  <div className="pointer-events-none absolute inset-0 flex overflow-hidden opacity-28">
                    {clipThumbs[video.videoUrl].map((src, tIdx) => (
                      <img
                        key={tIdx}
                        src={src}
                        alt=""
                        className="h-full flex-1 object-cover"
                      />
                    ))}
                  </div>
                ) : null}

                {/* Click markers mapped cleanly inside primary recording clips */}
                {video.isPrimaryRecording &&
                  clickEvents.map((ev, cIdx) => {
                    if (ev.t < video.sourceStartMs || ev.t > video.sourceEndMs) return null;
                    const localPct = ((ev.t - video.sourceStartMs) / srcSpan) * 100;
                    return (
                      <div
                        key={`${video.id}_${ev.t}_${cIdx}`}
                        style={{ left: `${localPct}%` }}
                        className="pointer-events-none absolute top-1/2 h-3.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff9900] shadow-[0_0_8px_rgba(255,153,0,0.85)]"
                      />
                    );
                  })}

                <span className="pointer-events-none relative z-10 flex min-w-0 items-center gap-1 truncate pl-1">
                  <GripVertical className="h-3 w-3 shrink-0 opacity-50" />
                  <Film className="h-3 w-3 shrink-0 opacity-80" />
                  <span className="truncate">{video.label}</span>
                  {video.speed !== 1 && (
                    <span className="rounded bg-black/40 px-1 py-0.2 font-mono text-[9px] text-amber-300">
                      {video.speed}×
                    </span>
                  )}
                  {video.muted && <VolumeX className="h-3 w-3 shrink-0 text-red-300" />}
                </span>

                <span className="pointer-events-none relative z-10 ml-1 shrink-0 pr-1 font-mono text-[9px] opacity-80">
                  {(durationOutMs / 1000).toFixed(1)}s
                </span>

                {/* Right trim handle */}
                <div
                  onPointerDown={(e) => {
                    setSelectedClipId(video.id);
                    const rect = trackRef.current?.getBoundingClientRect();
                    startDrag(e, {
                      kind: 'trim-clip-right',
                      clipId: video.id,
                      startX: e.clientX,
                      sourceStartMs: video.sourceStartMs,
                      initialSourceEndMs: video.sourceEndMs,
                      sourceDurationMs: video.sourceDurationMs,
                      speed: video.speed || 1,
                      trackWidthPx: rect?.width ?? 800,
                      initialTotalOutMs: totalOutMs,
                    });
                  }}
                  title={`Trim out (${formatTimeShort(video.sourceEndMs)})`}
                  className="absolute inset-y-0 right-0 z-10 w-2 cursor-ew-resize bg-sky-300/35 opacity-60 transition group-hover:opacity-100 hover:bg-sky-200"
                />
              </div>
            );
          })}

          {/* Magnetic drop insertion indicator during clip drag-and-drop */}
          {dropIndicatorLeftPct !== null && (
            <div
              style={{ left: `${dropIndicatorLeftPct}%` }}
              className="pointer-events-none absolute inset-y-0 z-30 w-1 -translate-x-1/2 rounded-full bg-[#14f195] shadow-[0_0_14px_#14f195]"
            />
          )}
        </div>

        {/* Track 2: Zoom Blocks Track (mapped across split/reordered primary recording clips) */}
        <div className="relative h-10 bg-black/25">
          {zoomBlocks.flatMap((block: ZoomBlock) => {
            const segments = mapPrimaryIntervalToOutputRanges(block.startMs, block.endMs, clips);
            return segments.map((seg, segIdx) => {
              const leftPct = (seg.startOutMs / totalOutMs) * 100;
              const widthPct = Math.max(2, ((seg.endOutMs - seg.startOutMs) / totalOutMs) * 100);
              const selected = block.id === selectedBlockId;

              return (
                <div
                  key={`${block.id}_${seg.clipId}_${segIdx}`}
                  data-zoom-block={block.id}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  onPointerDown={(e) => {
                    setSelectedBlockId(block.id, true);
                    const clickSrcMs = outToPrimarySourceMs(pxToOutMs(e.clientX));
                    startDrag(e, {
                      kind: 'move-block',
                      blockId: block.id,
                      offsetMs: clickSrcMs - block.startMs,
                      durationMs: block.endMs - block.startMs,
                    });
                  }}
                  className={`group absolute inset-y-1 flex cursor-grab items-center justify-between overflow-hidden rounded-xl border px-2.5 text-[11px] font-semibold transition-shadow active:cursor-grabbing ${
                    selected
                      ? 'z-10 border-[#ff7b54] bg-gradient-to-r from-[#ff5e3a]/55 to-[#ff8c1a]/45 text-white shadow-[0_0_20px_rgba(255,94,58,0.35)] ring-1 ring-[#ff9966]'
                      : 'border-indigo-400/40 bg-indigo-500/25 text-indigo-100 hover:bg-indigo-500/35'
                  }`}
                >
                  <div
                    onPointerDown={(e) => {
                      setSelectedBlockId(block.id);
                      startDrag(e, { kind: 'resize-left', blockId: block.id });
                    }}
                    className="absolute inset-y-0 left-0 w-2 cursor-ew-resize hover:bg-white/30"
                  />

                  <div className="pointer-events-none flex items-center gap-1.5 truncate">
                    <ZoomIn className="h-3 w-3 shrink-0" />
                    <span>{block.scale.toFixed(1)}×</span>
                    {block.waypoints.length > 1 && (
                      <span className="rounded-full bg-black/35 px-1.5 py-0.2 text-[9px] text-white/90">
                        glide · {block.waypoints.length}
                      </span>
                    )}
                  </div>

                  <div
                    onPointerDown={(e) => {
                      setSelectedBlockId(block.id);
                      startDrag(e, { kind: 'resize-right', blockId: block.id });
                    }}
                    className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-white/30"
                  />
                </div>
              );
            });
          })}
        </div>

        {/* Playhead needle */}
        <div
          style={{ left: toPct(currentTimeMs) }}
          className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-[#ff5e3a] shadow-[0_0_12px_rgba(255,94,58,0.95)]"
        >
          <div className="absolute -top-0.5 -left-1.5 h-3 w-3.5 rounded-b-sm bg-[#ff5e3a]" />
        </div>
      </div>
    </section>
  );
};
