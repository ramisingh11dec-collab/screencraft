import React, { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Camera,
  Circle,
  EyeOff,
  Film,
  Highlighter,
  Layers,
  MousePointer2,
  Palette,
  Pencil,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Type,
  ZoomIn,
} from 'lucide-react';
import type { SlideCardLayout, SlideVariant, WebcamCorner } from '@shared/types';
import { clampCameraCenter } from '@/engine/autoZoom';
import { BACKDROP_PRESETS } from '@/engine/presets';
import { getTotalTimelineDurationMs } from '@/engine/timelineMapper';
import { useEditorStore } from '@/store/useEditorStore';

type TabId = 'frame' | 'annotate' | 'cursor' | 'webcam';

interface InspectorPanelProps {
  onNotify?: (msg: string) => void;
}

function formatSec(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({ onNotify }) => {
  const [tab, setTab] = useState<TabId>('frame');
  const [autoZoomScale, setAutoZoomScale] = useState<number>(2.0);

  const style = useEditorStore((s) => s.style);
  const clips = useEditorStore((s) => s.clips);
  const zoomBlocks = useEditorStore((s) => s.zoomBlocks);
  const annotations = useEditorStore((s) => s.annotations);
  const selectedBlockId = useEditorStore((s) => s.selectedBlockId);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedAnnotationId = useEditorStore((s) => s.selectedAnnotationId);
  const activeDrawTool = useEditorStore((s) => s.activeDrawTool);
  const activeDrawColor = useEditorStore((s) => s.activeDrawColor);
  const activeDrawThickness = useEditorStore((s) => s.activeDrawThickness);
  const hasWebcam = useEditorStore((s) => Boolean(s.project?.webcamVideoUrl));

  const updateStyle = useEditorStore((s) => s.updateStyle);
  const updateZoomBlock = useEditorStore((s) => s.updateZoomBlock);
  const deleteZoomBlock = useEditorStore((s) => s.deleteZoomBlock);
  const updateClip = useEditorStore((s) => s.updateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const reorderClip = useEditorStore((s) => s.reorderClip);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const rerunAutoZoom = useEditorStore((s) => s.rerunAutoZoom);
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const deleteAnnotation = useEditorStore((s) => s.deleteAnnotation);
  const clearAnnotations = useEditorStore((s) => s.clearAnnotations);
  const setSelectedAnnotationId = useEditorStore((s) => s.setSelectedAnnotationId);
  const setActiveDrawTool = useEditorStore((s) => s.setActiveDrawTool);
  const setActiveDrawColor = useEditorStore((s) => s.setActiveDrawColor);
  const setActiveDrawThickness = useEditorStore((s) => s.setActiveDrawThickness);

  const totalTimelineMs = Math.max(1000, getTotalTimelineDurationMs(clips));
  const selectedAnnotation = annotations.find((a) => a.id === selectedAnnotationId) ?? null;

  const selectedBlock = zoomBlocks.find((b) => b.id === selectedBlockId) ?? null;
  const selectedClipIndex = selectedClipId
    ? clips.findIndex((c) => c.id === selectedClipId)
    : -1;
  const selectedClip = selectedClipIndex >= 0 ? clips[selectedClipIndex] : null;

  const clampedCam = selectedBlock
    ? clampCameraCenter(selectedBlock.x, selectedBlock.y, selectedBlock.scale)
    : null;
  const isEdgeClamped =
    selectedBlock &&
    clampedCam &&
    (Math.abs(clampedCam.cx - selectedBlock.x) > 0.015 ||
      Math.abs(clampedCam.cy - selectedBlock.y) > 0.015);

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-white/8 bg-[#0e1016]">
      {/* Tabs */}
      <div className="grid grid-cols-4 gap-1 border-b border-white/8 p-2">
        <TabButton
          active={tab === 'frame'}
          onClick={() => setTab('frame')}
          icon={<Palette className="h-3.5 w-3.5" />}
          label="Backdrop"
        />
        <TabButton
          active={tab === 'annotate'}
          onClick={() => setTab('annotate')}
          icon={<Highlighter className="h-3.5 w-3.5" />}
          label="Draw"
        />
        <TabButton
          active={tab === 'cursor'}
          onClick={() => setTab('cursor')}
          icon={<MousePointer2 className="h-3.5 w-3.5" />}
          label="Cursor"
        />
        <TabButton
          active={tab === 'webcam'}
          onClick={() => setTab('webcam')}
          icon={<Camera className="h-3.5 w-3.5" />}
          label="Webcam"
        />
      </div>

      <div className="min-w-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto p-3.5">
        {/* Selected Studio Slide Inspector */}
        {selectedClip?.kind === 'slide' && (
          <div className="min-w-0 space-y-3 rounded-2xl border border-[#14f195]/35 bg-[#14f195]/8 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-bold text-[#14f195]">
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Studio Slide</span>
              </span>
              <button
                disabled={clips.length <= 1}
                onClick={() => {
                  if (deleteClip(selectedClip.id)) onNotify?.('Removed slide');
                }}
                className="shrink-0 text-[11px] font-medium text-red-300 hover:text-red-200 disabled:opacity-35"
              >
                Remove
              </button>
            </div>

            {/* Frame Style: Framed Studio Card (matches recording!) vs Full Bleed */}
            <div>
              <span className="mb-1 block text-[11px] text-zinc-400">Card Framing</span>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'framed', label: 'Framed Card' },
                    { id: 'full', label: 'Full Bleed' },
                  ] as Array<{ id: SlideCardLayout; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => updateClip(selectedClip.id, { layout: opt.id })}
                    className={`rounded-xl border px-2 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
                      selectedClip.layout === opt.id
                        ? 'border-[#14f195] bg-[#14f195]/20 text-white'
                        : 'border-white/8 bg-black/40 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Slide Template Switcher */}
            <div className="grid grid-cols-3 gap-1">
              {(['title', 'chapter', 'clean'] as SlideVariant[]).map((v) => (
                <button
                  key={v}
                  onClick={() =>
                    updateClip(selectedClip.id, {
                      variant: v,
                      ...(v === 'clean' ? { title: '', subtitle: '' } : {}),
                      ...(v === 'title' && !selectedClip.title
                        ? { title: 'Section Title', subtitle: 'Key steps & walkthrough' }
                        : {}),
                      ...(v === 'chapter' && !selectedClip.title
                        ? { title: 'Next Chapter', subtitle: 'Workflow highlight' }
                        : {}),
                    })
                  }
                  className={`rounded-xl border px-1.5 py-1 text-[11px] font-semibold capitalize transition active:scale-95 ${
                    selectedClip.variant === v
                      ? 'border-[#14f195] bg-[#14f195]/20 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:text-white'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>

            {/* Title & Subtitle inputs */}
            <div className="space-y-2">
              <input
                value={selectedClip.title}
                onChange={(e) => updateClip(selectedClip.id, { title: e.target.value })}
                placeholder="Headline (leave empty for clean card)"
                className="w-full min-w-0 rounded-xl border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#14f195]"
              />
              <input
                value={selectedClip.subtitle}
                onChange={(e) => updateClip(selectedClip.id, { subtitle: e.target.value })}
                placeholder="Subtitle (optional)"
                className="w-full min-w-0 rounded-xl border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-[#14f195]"
              />
            </div>

            {/* Duration slider */}
            <SliderField
              label="Slide Duration"
              value={formatSec(selectedClip.durationMs)}
              min={500}
              max={10000}
              step={100}
              raw={selectedClip.durationMs}
              onChange={(v) => updateClip(selectedClip.id, { durationMs: v })}
            />

            {/* Timeline Position (complementing direct drag-and-drop on the track) */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
                <span>Timeline Position</span>
                <span className="font-mono text-zinc-200">
                  #{selectedClipIndex + 1} of {clips.length}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  data-testid="move-clip-left-btn"
                  disabled={selectedClipIndex <= 0}
                  onClick={() => {
                    reorderClip(selectedClipIndex, selectedClipIndex - 1);
                    onNotify?.(`Moved slide to slot ${selectedClipIndex}`);
                  }}
                  className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-black/40 py-1.5 text-[11px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-white/10 disabled:opacity-35"
                >
                  <ArrowLeft className="h-3 w-3" />
                  Move Left
                </button>
                <button
                  data-testid="move-clip-right-btn"
                  disabled={selectedClipIndex >= clips.length - 1}
                  onClick={() => {
                    reorderClip(selectedClipIndex, selectedClipIndex + 1);
                    onNotify?.(`Moved slide to slot ${selectedClipIndex + 2}`);
                  }}
                  className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-black/40 py-1.5 text-[11px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-white/10 disabled:opacity-35"
                >
                  Move Right
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* Alignment + Slide Background */}
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">Alignment</span>
              <div className="flex gap-1">
                <button
                  onClick={() => updateClip(selectedClip.id, { align: 'center' })}
                  className={`rounded-lg border p-1.5 ${
                    selectedClip.align === 'center'
                      ? 'border-[#14f195] bg-[#14f195]/20 text-white'
                      : 'border-white/10 bg-black/40 text-zinc-400'
                  }`}
                >
                  <AlignCenter className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => updateClip(selectedClip.id, { align: 'left' })}
                  className={`rounded-lg border p-1.5 ${
                    selectedClip.align === 'left'
                      ? 'border-[#14f195] bg-[#14f195]/20 text-white'
                      : 'border-white/10 bg-black/40 text-zinc-400'
                  }`}
                >
                  <AlignLeft className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-[11px] text-zinc-400">Card Surface</span>
              <div className="grid grid-cols-5 gap-1.5">
                <button
                  onClick={() => updateClip(selectedClip.id, { backgroundId: 'match' })}
                  className={`h-7 rounded-lg border text-[9px] font-bold uppercase ${
                    selectedClip.backgroundId === 'match'
                      ? 'border-white bg-white/15 text-white ring-1 ring-[#14f195]'
                      : 'border-white/15 bg-black/40 text-zinc-400'
                  }`}
                >
                  Match
                </button>
                {BACKDROP_PRESETS.filter((p) => p.id !== 'none').map((preset) => {
                  const active = selectedClip.backgroundId === preset.id;
                  const bg =
                    preset.type === 'solid'
                      ? preset.colors[0]
                      : `linear-gradient(${preset.angle ?? 135}deg, ${preset.colors.join(', ')})`;
                  return (
                    <button
                      key={preset.id}
                      onClick={() => updateClip(selectedClip.id, { backgroundId: preset.id })}
                      title={preset.name}
                      style={{ background: bg }}
                      className={`h-7 rounded-lg border ${
                        active ? 'border-white ring-1 ring-[#14f195]' : 'border-white/15'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Selected Video Clip Inspector */}
        {selectedClip?.kind === 'video' && (
          <div className="min-w-0 space-y-3 rounded-2xl border border-sky-400/35 bg-sky-500/8 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-bold text-sky-300">
                <Film className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {selectedClip.isPrimaryRecording ? 'Recording Clip' : 'Added Clip'}
                </span>
              </span>
              <button
                disabled={clips.length <= 1}
                onClick={() => {
                  if (deleteClip(selectedClip.id)) onNotify?.('Removed clip from timeline');
                }}
                className="shrink-0 text-[11px] font-medium text-red-300 hover:text-red-200 disabled:opacity-35"
              >
                Remove
              </button>
            </div>

            <input
              value={selectedClip.label}
              onChange={(e) => updateClip(selectedClip.id, { label: e.target.value })}
              placeholder="Clip label"
              className="w-full min-w-0 rounded-xl border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-sky-400"
            />

            <div className="flex items-center justify-between rounded-xl bg-black/35 px-2.5 py-1.5 font-mono text-[10px] text-zinc-300">
              <span>
                In {formatSec(selectedClip.sourceStartMs)} → Out {formatSec(selectedClip.sourceEndMs)}
              </span>
              <span className="text-sky-300">
                {formatSec(
                  (selectedClip.sourceEndMs - selectedClip.sourceStartMs) /
                    (selectedClip.speed || 1),
                )}
              </span>
            </div>

            {/* Per-Clip Speed */}
            <div>
              <span className="mb-1 block text-[11px] text-zinc-400">Clip Speed</span>
              <div className="grid grid-cols-5 gap-1">
                {[0.5, 1, 1.25, 1.5, 2].map((sp) => (
                  <button
                    key={sp}
                    onClick={() => updateClip(selectedClip.id, { speed: sp })}
                    className={`rounded-lg border py-1 font-mono text-[10px] font-semibold transition active:scale-95 ${
                      selectedClip.speed === sp
                        ? 'border-sky-400 bg-sky-500/25 text-white'
                        : 'border-white/10 bg-black/40 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            <ToggleRow
              label="Mute Clip Audio"
              checked={selectedClip.muted}
              onChange={(checked) => updateClip(selectedClip.id, { muted: checked })}
            />

            {/* Quick Split + Order Controls */}
            <div className="grid grid-cols-3 gap-1">
              <button
                onClick={() => {
                  if (splitAtPlayhead()) onNotify?.('Split clip at playhead');
                  else onNotify?.('Move playhead inside this clip to split');
                }}
                className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-black/40 py-1.5 text-[10px] font-semibold text-sky-200 transition active:scale-95 hover:bg-white/10"
              >
                <Scissors className="h-3 w-3" />
                Split
              </button>
              <button
                disabled={selectedClipIndex <= 0}
                onClick={() => reorderClip(selectedClipIndex, selectedClipIndex - 1)}
                className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-black/40 py-1.5 text-[10px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-white/10 disabled:opacity-35"
              >
                <ArrowLeft className="h-3 w-3" />
                Left
              </button>
              <button
                disabled={selectedClipIndex >= clips.length - 1}
                onClick={() => reorderClip(selectedClipIndex, selectedClipIndex + 1)}
                className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-black/40 py-1.5 text-[10px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-white/10 disabled:opacity-35"
              >
                Right
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}

        {/* Selected Zoom Block Inspector */}
        {selectedBlock && (
          <div className="min-w-0 rounded-2xl border border-[#ff7b54]/35 bg-[#ff5e3a]/10 p-3">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-[#ffb396]">
                <ZoomIn className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Zoom ({selectedBlock.source})</span>
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={() => updateZoomBlock(selectedBlock.id, { x: 0.5, y: 0.5 })}
                  title="Center Focus (50%, 50%)"
                  className="flex items-center gap-0.5 text-[11px] text-zinc-300 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  Center
                </button>
                <button
                  onClick={() => deleteZoomBlock(selectedBlock.id)}
                  className="text-[11px] font-medium text-red-300 hover:text-red-200"
                >
                  Remove
                </button>
              </div>
            </div>

            <SliderField
              label="Magnification"
              value={`${selectedBlock.scale.toFixed(2)}×`}
              min={1.2}
              max={3.5}
              step={0.05}
              raw={selectedBlock.scale}
              onChange={(v) => updateZoomBlock(selectedBlock.id, { scale: v })}
            />
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <SliderField
                label="Focus X"
                value={`${Math.round(selectedBlock.x * 100)}%`}
                min={0}
                max={1}
                step={0.01}
                raw={selectedBlock.x}
                onChange={(v) => updateZoomBlock(selectedBlock.id, { x: v })}
              />
              <SliderField
                label="Focus Y"
                value={`${Math.round(selectedBlock.y * 100)}%`}
                min={0}
                max={1}
                step={0.01}
                raw={selectedBlock.y}
                onChange={(v) => updateZoomBlock(selectedBlock.id, { y: v })}
              />
            </div>
            {isEdgeClamped && (
              <p className="mt-2 text-[10px] leading-snug text-zinc-400">
                Viewport clamped at screen edge ({Math.round(clampedCam.cx * 100)}%,{' '}
                {Math.round(clampedCam.cy * 100)}%) to prevent black borders.
              </p>
            )}
          </div>
        )}

        {tab === 'frame' && (
          <>
            <div>
              <h4 className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Studio Backdrop
              </h4>
              <div className="grid grid-cols-4 gap-2">
                {BACKDROP_PRESETS.map((preset) => {
                  const active = style.backdropId === preset.id;
                  const bg =
                    preset.type === 'solid'
                      ? preset.colors[0]
                      : `linear-gradient(${preset.angle ?? 135}deg, ${preset.colors.join(', ')})`;
                  return (
                    <button
                      key={preset.id}
                      onClick={() =>
                        updateStyle((draft) => {
                          draft.backdropId = preset.id;
                          if (preset.id === 'none') {
                            draft.paddingPct = 0;
                            draft.borderRadius = 0;
                            draft.shadowIntensity = 0;
                            draft.insetBorder = false;
                          } else if (draft.paddingPct === 0) {
                            draft.paddingPct = 7;
                            draft.borderRadius = 18;
                            draft.shadowIntensity = 0.78;
                            draft.insetBorder = true;
                          }
                        })
                      }
                      title={preset.name}
                      style={{ background: bg }}
                      className={`relative h-11 rounded-xl border transition active:scale-95 ${
                        active
                          ? 'scale-[1.05] border-white shadow-[0_0_16px_rgba(255,94,58,0.4)] ring-2 ring-[#ff5e3a]'
                          : 'border-white/15 hover:scale-[1.04]'
                      }`}
                    >
                      {preset.id === 'none' && (
                        <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          None
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3.5">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Canvas Framing
              </h4>

              <SliderField
                label="Padding"
                value={`${style.paddingPct}%`}
                min={0}
                max={16}
                step={1}
                raw={style.paddingPct}
                onChange={(v) =>
                  updateStyle((d) => {
                    d.paddingPct = v;
                  })
                }
              />

              <SliderField
                label="Corner Radius"
                value={`${style.borderRadius}px`}
                min={0}
                max={36}
                step={1}
                raw={style.borderRadius}
                onChange={(v) =>
                  updateStyle((d) => {
                    d.borderRadius = v;
                  })
                }
              />

              <SliderField
                label="Drop Shadow"
                value={`${Math.round(style.shadowIntensity * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                raw={style.shadowIntensity}
                onChange={(v) =>
                  updateStyle((d) => {
                    d.shadowIntensity = v;
                  })
                }
              />

              <ToggleRow
                label="Glass Specular Border"
                checked={style.insetBorder}
                onChange={(checked) =>
                  updateStyle((d) => {
                    d.insetBorder = checked;
                  })
                }
              />
            </div>
          </>
        )}

        {tab === 'annotate' && (
          <div className="space-y-4">
            <div>
              <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Canvas Tools (Draw Directly on Video)
              </h4>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'highlight', label: 'Highlighter', icon: <Highlighter className="h-3.5 w-3.5" /> },
                    { id: 'pen', label: 'Freehand Pen', icon: <Pencil className="h-3.5 w-3.5" /> },
                    { id: 'arrow', label: 'Arrow Callout', icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
                    { id: 'box', label: 'Highlight Box', icon: <Square className="h-3.5 w-3.5" /> },
                    { id: 'circle', label: 'Circle / Oval', icon: <Circle className="h-3.5 w-3.5" /> },
                    { id: 'text', label: 'Text Label', icon: <Type className="h-3.5 w-3.5" /> },
                    { id: 'blur', label: 'Privacy Blur', icon: <EyeOff className="h-3.5 w-3.5" /> },
                    { id: 'select', label: 'Pointer / Done', icon: <MousePointer2 className="h-3.5 w-3.5" /> },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setActiveDrawTool(t.id)}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition active:scale-95 ${
                      activeDrawTool === t.id
                        ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                        : 'border-white/8 bg-white/4 text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {t.icon}
                    <span className="truncate">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">Ink Color</span>
                <div className="flex items-center gap-1.5">
                  {['#ffd60a', '#ff5e3a', '#30d158', '#0a84ff', '#bf5af2', '#ffffff'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => setActiveDrawColor(hex)}
                      style={{ backgroundColor: hex }}
                      className={`h-5 w-5 rounded-full border transition active:scale-90 ${
                        activeDrawColor === hex
                          ? 'scale-110 border-white ring-2 ring-[#ff5e3a]'
                          : 'border-white/20'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['sm', 'md', 'lg'] as const).map((sz) => (
                  <button
                    key={sz}
                    onClick={() => setActiveDrawThickness(sz)}
                    className={`rounded-xl border py-1.5 text-[11px] font-semibold capitalize ${
                      activeDrawThickness === sz
                        ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                        : 'border-white/8 bg-white/4 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {sz === 'sm' ? 'Thin' : sz === 'md' ? 'Medium' : 'Bold'}
                  </button>
                ))}
              </div>
            </div>

            {selectedAnnotation && (
              <div className="space-y-2.5 rounded-2xl border border-amber-400/35 bg-amber-400/8 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold capitalize text-amber-300">
                    Selected {selectedAnnotation.kind}
                  </span>
                  <button
                    onClick={() => deleteAnnotation(selectedAnnotation.id)}
                    className="text-[11px] font-medium text-red-300 hover:text-red-200"
                  >
                    Remove
                  </button>
                </div>

                {selectedAnnotation.kind === 'text' && (
                  <input
                    value={selectedAnnotation.text ?? ''}
                    onChange={(e) =>
                      updateAnnotation(selectedAnnotation.id, { text: e.target.value })
                    }
                    className="w-full rounded-xl border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400"
                  />
                )}

                {selectedAnnotation.kind === 'blur' && (
                  <SliderField
                    label="Blur Strength"
                    value={`${selectedAnnotation.blurRadius ?? 14}px`}
                    min={6}
                    max={28}
                    step={1}
                    raw={selectedAnnotation.blurRadius ?? 14}
                    onChange={(v) => updateAnnotation(selectedAnnotation.id, { blurRadius: v })}
                  />
                )}

                <SliderField
                  label="Visible From"
                  value={formatSec(selectedAnnotation.startMs)}
                  min={0}
                  max={Math.max(500, totalTimelineMs - 300)}
                  step={100}
                  raw={selectedAnnotation.startMs}
                  onChange={(v) => updateAnnotation(selectedAnnotation.id, { startMs: v })}
                />
                <SliderField
                  label="Visible Until"
                  value={formatSec(selectedAnnotation.endMs)}
                  min={Math.min(totalTimelineMs, selectedAnnotation.startMs + 200)}
                  max={totalTimelineMs}
                  step={100}
                  raw={selectedAnnotation.endMs}
                  onChange={(v) => updateAnnotation(selectedAnnotation.id, { endMs: v })}
                />
                <button
                  onClick={() =>
                    updateAnnotation(selectedAnnotation.id, { startMs: 0, endMs: totalTimelineMs })
                  }
                  className="w-full rounded-xl border border-white/10 bg-black/40 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/10"
                >
                  Show for Full Video
                </button>
              </div>
            )}

            <div className="border-t border-white/8 pt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Overlays ({annotations.length})
                </span>
                {annotations.length > 0 && (
                  <button
                    onClick={() => {
                      clearAnnotations();
                      onNotify?.('Cleared all annotations');
                    }}
                    className="text-[11px] font-medium text-red-300 hover:text-red-200"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {annotations.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/10 bg-black/30 p-3 text-[11px] leading-relaxed text-zinc-400">
                  Pick <strong className="text-zinc-200">Highlight</strong>,{' '}
                  <strong className="text-zinc-200">Arrow</strong>,{' '}
                  <strong className="text-zinc-200">Text</strong>, or{' '}
                  <strong className="text-zinc-200">Privacy Blur</strong> above and drag right on
                  the video preview. Every annotation tracks Auto-Zoom and exports into MP4 &amp; GIF.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {annotations.map((ann) => (
                    <div
                      key={ann.id}
                      onClick={() => setSelectedAnnotationId(ann.id, true)}
                      className={`flex cursor-pointer items-center justify-between rounded-xl border px-2.5 py-2 text-xs transition ${
                        selectedAnnotationId === ann.id
                          ? 'border-amber-400/50 bg-amber-400/12 text-white'
                          : 'border-white/8 bg-black/35 text-zinc-300 hover:bg-white/8'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          style={{
                            backgroundColor: ann.kind === 'blur' ? '#0a84ff' : ann.color,
                          }}
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                        />
                        <span className="truncate font-semibold capitalize">
                          {ann.kind === 'text' ? ann.text || 'Text' : ann.kind}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                        <span>
                          {formatSec(ann.startMs)}–{formatSec(ann.endMs)}
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteAnnotation(ann.id);
                          }}
                          className="rounded p-0.5 text-zinc-500 hover:bg-red-500/20 hover:text-red-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'cursor' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <ToggleRow
                label="Enhanced Vector Cursor"
                checked={style.cursor.enabled}
                onChange={(checked) =>
                  updateStyle((d) => {
                    d.cursor.enabled = checked;
                  })
                }
              />
              <p className="text-[10px] leading-snug text-zinc-500">
                Keep off on macOS screen captures (system cursor is already recorded) to avoid
                double cursors. Click ripples work independently.
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                Pointer Style
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['mac-dark', 'mac-light', 'minimal-ring'] as const).map((variant) => (
                  <button
                    key={variant}
                    onClick={() =>
                      updateStyle((d) => {
                        d.cursor.style = variant;
                      })
                    }
                    className={`rounded-xl border px-1.5 py-1.5 text-[10px] font-medium capitalize transition active:scale-95 ${
                      style.cursor.style === variant
                        ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                        : 'border-white/8 bg-white/4 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {variant.replace('-', ' ')}
                  </button>
                ))}
              </div>
            </div>

            <SliderField
              label="Spring Smoothing"
              value={`${Math.round(style.cursor.smoothing * 100)}%`}
              min={0}
              max={1}
              step={0.05}
              raw={style.cursor.smoothing}
              onChange={(v) =>
                updateStyle((d) => {
                  d.cursor.smoothing = v;
                })
              }
            />

            <SliderField
              label="Cursor Size"
              value={`${style.cursor.size.toFixed(2)}×`}
              min={0.8}
              max={2.4}
              step={0.05}
              raw={style.cursor.size}
              onChange={(v) =>
                updateStyle((d) => {
                  d.cursor.size = v;
                })
              }
            />

            <ToggleRow
              label="Radial Click Ripples"
              checked={style.cursor.clickRipple}
              onChange={(checked) =>
                updateStyle((d) => {
                  d.cursor.clickRipple = checked;
                })
              }
            />

            <ToggleRow
              label="Highlight Cursor Halo"
              checked={Boolean(style.cursor.highlightHalo)}
              onChange={(checked) =>
                updateStyle((d) => {
                  d.cursor.highlightHalo = checked;
                })
              }
            />

            {style.cursor.highlightHalo && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Highlight Halo Color
                </label>
                <div className="flex items-center gap-2">
                  {['#ffd60a', '#ff7b54', '#14f195', '#38bdf8', '#bf5af2', '#ffffff'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() =>
                        updateStyle((d) => {
                          d.cursor.haloColor = hex;
                        })
                      }
                      style={{ backgroundColor: hex }}
                      className={`h-6 w-6 rounded-full border transition active:scale-90 ${
                        (style.cursor.haloColor ?? '#ffd60a') === hex
                          ? 'scale-110 border-white ring-2 ring-[#ff5e3a]'
                          : 'border-white/20'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            <ToggleRow
              label="Cursor Spotlight"
              checked={Boolean(style.cursor.spotlight)}
              onChange={(checked) =>
                updateStyle((d) => {
                  d.cursor.spotlight = checked;
                })
              }
            />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                Ripple Accent
              </label>
              <div className="flex items-center gap-2">
                {['#ff7b54', '#14f195', '#38bdf8', '#f472b6', '#fbbf24', '#ffffff'].map((hex) => (
                  <button
                    key={hex}
                    onClick={() =>
                      updateStyle((d) => {
                        d.cursor.rippleColor = hex;
                      })
                    }
                    style={{ backgroundColor: hex }}
                    className={`h-6 w-6 rounded-full border transition active:scale-90 ${
                      style.cursor.rippleColor === hex
                        ? 'scale-110 border-white ring-2 ring-[#ff5e3a]'
                        : 'border-white/20'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="border-t border-white/8 pt-4">
              <label className="mb-2 block text-xs font-medium text-zinc-400">
                Auto-Zoom Strength
              </label>
              <div className="mb-2 grid grid-cols-3 gap-1.5">
                {[1.5, 2.0, 2.5].map((sc) => (
                  <button
                    key={sc}
                    onClick={() => setAutoZoomScale(sc)}
                    className={`rounded-xl border py-1.5 font-mono text-xs font-semibold transition active:scale-95 ${
                      autoZoomScale === sc
                        ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                        : 'border-white/8 bg-white/4 text-zinc-400'
                    }`}
                  >
                    {sc.toFixed(1)}×
                  </button>
                ))}
              </div>
              <button
                onClick={() => {
                  rerunAutoZoom({ defaultScale: autoZoomScale });
                  onNotify?.(`Re-generated ${autoZoomScale.toFixed(1)}× auto-zoom blocks`);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/6 py-2 text-xs font-semibold text-white transition active:scale-95 hover:bg-white/12"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#14f195]" />
                Apply {autoZoomScale.toFixed(1)}× Auto-Zoom
              </button>
            </div>
          </div>
        )}

        {tab === 'webcam' && (
          <div className="space-y-4">
            {!hasWebcam && (
              <div className="rounded-2xl border border-white/8 bg-black/35 p-3 text-xs text-zinc-400">
                No webcam stream recorded for this take. Toggle{' '}
                <span className="font-semibold text-zinc-200">Webcam Bubble</span> in Capture to
                overlay your floating camera.
              </div>
            )}

            <ToggleRow
              label="Show Webcam Bubble"
              checked={style.webcam.enabled}
              onChange={(checked) =>
                updateStyle((d) => {
                  d.webcam.enabled = checked;
                })
              }
            />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">Corner</label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as WebcamCorner[]).map(
                  (corner) => (
                    <button
                      key={corner}
                      onClick={() =>
                        updateStyle((d) => {
                          d.webcam.corner = corner;
                        })
                      }
                      className={`rounded-xl border px-2.5 py-1.5 text-xs capitalize transition active:scale-95 ${
                        style.webcam.corner === corner
                          ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                          : 'border-white/8 bg-white/4 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {corner.replace('-', ' ')}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {(['circle', 'rounded'] as const).map((shape) => (
                <button
                  key={shape}
                  onClick={() =>
                    updateStyle((d) => {
                      d.webcam.shape = shape;
                    })
                  }
                  className={`rounded-xl border px-2.5 py-1.5 text-xs capitalize transition active:scale-95 ${
                    style.webcam.shape === shape
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                      : 'border-white/8 bg-white/4 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {shape}
                </button>
              ))}
            </div>

            <SliderField
              label="Bubble Size"
              value={`${style.webcam.sizePct}%`}
              min={10}
              max={32}
              step={1}
              raw={style.webcam.sizePct}
              onChange={(v) =>
                updateStyle((d) => {
                  d.webcam.sizePct = v;
                })
              }
            />

            <ToggleRow
              label="Mirror Horizontally"
              checked={style.webcam.mirror}
              onChange={(checked) =>
                updateStyle((d) => {
                  d.webcam.mirror = checked;
                })
              }
            />
          </div>
        )}
      </div>
    </aside>
  );
};

const TabButton: React.FC<{
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}> = ({ active, onClick, icon, label }) => (
  <button
    onClick={onClick}
    className={`flex items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
      active ? 'bg-white/12 text-white shadow' : 'text-zinc-400 hover:text-zinc-200'
    }`}
  >
    {icon}
    {label}
  </button>
);

const SliderField: React.FC<{
  label: string;
  value: string;
  min: number;
  max: number;
  step: number;
  raw: number;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, raw, onChange }) => (
  <div className="min-w-0">
    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
      <span className="truncate text-zinc-400">{label}</span>
      <span className="shrink-0 font-mono text-[11px] text-zinc-200">{value}</span>
    </div>
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={raw}
      onChange={(e) => onChange(Number(e.target.value))}
      className="studio-slider w-full"
    />
  </div>
);

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
    <span className="truncate text-zinc-300">{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${
        checked ? 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a]' : 'bg-white/15'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  </label>
);
