import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { ExportConfig, ExportProgress } from '@shared/types';
import { computeTargetSizeSettings } from '@/engine/audioEngine';
import { exportProjectOffline } from '@/engine/exporter';
import { getOutputDimensions } from '@/engine/presets';
import { getTotalTimelineDurationMs } from '@/engine/timelineMapper';
import { useEditorStore } from '@/store/useEditorStore';

interface ExportModalProps {
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ onClose }) => {
  const project = useEditorStore((s) => s.project);
  const projectName = useEditorStore((s) => s.projectName);
  const clips = useEditorStore((s) => s.clips);
  const style = useEditorStore((s) => s.style);
  const zoomBlocks = useEditorStore((s) => s.zoomBlocks);
  const annotations = useEditorStore((s) => s.annotations);
  const transcript = useEditorStore((s) => s.transcript);
  const voiceovers = useEditorStore((s) => s.voiceovers);
  const cameraLayouts = useEditorStore((s) => s.cameraLayouts);

  const [config, setConfig] = useState<ExportConfig>({
    resolution: '1080p',
    fps: 60,
    bitrateMbps: 14,
    format: 'mp4',
    targetSizeMb: null,
  });

  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  if (!project) return null;

  const isGif = config.format === 'gif';
  const totalOutMs = Math.max(250, getTotalTimelineDurationMs(clips));
  const sizing = computeTargetSizeSettings(config, totalOutMs);
  const effectiveResolution = isGif
    ? config.targetSizeMb
      ? sizing.gifResolution
      : config.resolution === '4k' || config.resolution === '1080p'
        ? '720p'
        : config.resolution
    : config.resolution;
  const dims = getOutputDimensions(style.aspectRatio, effectiveResolution);
  const totalSec = (totalOutMs / 1000).toFixed(1);
  const videoCount = clips.filter((c) => c.kind === 'video').length;
  const slideCount = clips.filter((c) => c.kind === 'slide').length;

  const handleSelectFormat = (fmt: 'mp4' | 'webm' | 'gif') => {
    setConfig((c) => {
      if (fmt === 'gif') {
        return {
          ...c,
          format: 'gif',
          resolution: c.resolution === '480p' ? '480p' : '720p',
          fps: c.fps === 12 || c.fps === 15 ? c.fps : 15,
        };
      }
      return {
        ...c,
        format: fmt,
        resolution: c.resolution === '480p' ? '1080p' : c.resolution,
        fps: c.fps === 30 || c.fps === 60 ? c.fps : 60,
      };
    });
  };

  const handleStartExport = async () => {
    setIsExporting(true);
    setProgress({ phase: 'preparing', currentFrame: 0, totalFrames: 1, percent: 0 });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await exportProjectOffline({
        project: { ...project, name: projectName },
        clips,
        style,
        zoomBlocks,
        annotations,
        transcriptWords: transcript,
        voiceovers,
        cameraLayouts,
        config,
        onProgress: setProgress,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress(null);
      } else {
        setProgress({
          phase: 'error',
          currentFrame: 0,
          totalFrames: 0,
          percent: 0,
          error: err instanceof Error ? err.message : 'WebCodecs export failed.',
        });
      }
    } finally {
      setIsExporting(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
      <div className="studio-card w-full max-w-lg rounded-3xl">
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-[#ff8c1a]" />
            <h3 className="text-sm font-bold text-white">Export Video</h3>
            <span className="flex items-center gap-1 rounded-full bg-[#14f195]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#14f195]">
              <Sparkles className="h-2.5 w-2.5" />
              Local · No Watermark
            </span>
          </div>
          <button
            onClick={isExporting ? undefined : onClose}
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-30"
            disabled={isExporting}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-300">Format</label>
              <span className="text-[11px] text-zinc-500">
                {isGif
                  ? 'Compact loop for GitHub PRs, Slack & Notion'
                  : config.format === 'mp4'
                    ? 'Best for X, Reddit, LinkedIn & sharing'
                    : 'Open VP9 web video'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'mp4', label: 'MP4', sub: 'H.264' },
                  { id: 'webm', label: 'WebM', sub: 'VP9' },
                  { id: 'gif', label: 'GIF', sub: 'Animated' },
                ] as const
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  disabled={isExporting}
                  onClick={() => handleSelectFormat(fmt.id)}
                  className={`rounded-2xl border px-3 py-2 text-center transition active:scale-95 ${
                    config.format === fmt.id
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/18 text-white shadow-[0_0_18px_rgba(255,94,58,0.2)]'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <div className="text-xs font-bold uppercase">{fmt.label}</div>
                  <div className="text-[10px] opacity-70">{fmt.sub}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">Resolution</label>
            <div className={`grid gap-2 ${isGif ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {(isGif ? (['480p', '720p'] as const) : (['720p', '1080p', '4k'] as const)).map((res) => (
                <button
                  key={res}
                  disabled={isExporting}
                  onClick={() =>
                    setConfig((c) => ({
                      ...c,
                      resolution: res,
                      bitrateMbps: res === '4k' ? 28 : res === '1080p' ? 14 : 8,
                    }))
                  }
                  className={`rounded-2xl border px-3 py-2.5 text-center text-xs font-bold uppercase transition active:scale-95 ${
                    effectiveResolution === res
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/18 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {res === '4k' ? '4K Ultra HD' : res}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">Frame Rate</label>
            <div className="grid grid-cols-2 gap-2">
              {(isGif ? ([12, 15] as const) : ([30, 60] as const)).map((fps) => (
                <button
                  key={fps}
                  disabled={isExporting}
                  onClick={() => setConfig((c) => ({ ...c, fps }))}
                  className={`rounded-xl border py-2 text-xs font-semibold transition active:scale-95 ${
                    config.fps === fps
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/18 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {fps} FPS
                </button>
              ))}
            </div>
          </div>

          {/* Target File Size Limiter (Fit under 10 MB for GitHub/Discord or 20 MB for Slack) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-300">File Size Target</label>
              <span className="font-mono text-[10px] text-[#14f195]">
                Est. ~{sizing.estimatedMb} MB
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { mb: null, label: 'Auto Quality' },
                  { mb: 10, label: '< 10 MB (GitHub)' },
                  { mb: 20, label: '< 20 MB (Slack)' },
                ] as Array<{ mb: number | null; label: string }>
              ).map((opt) => (
                <button
                  key={String(opt.mb)}
                  data-target-size={String(opt.mb ?? 'auto')}
                  disabled={isExporting}
                  onClick={() => setConfig((c) => ({ ...c, targetSizeMb: opt.mb }))}
                  className={`rounded-xl border py-1.5 text-[11px] font-semibold transition active:scale-95 ${
                    (config.targetSizeMb ?? null) === opt.mb
                      ? 'border-[#14f195] bg-[#14f195]/18 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-white/8 bg-black/35 px-3.5 py-2.5 text-xs text-zinc-400">
            <span className="font-mono text-zinc-100">
              {dims.width}×{dims.height}
            </span>{' '}
            · {totalSec}s · {isGif && config.targetSizeMb ? sizing.gifFps : config.fps} FPS
            {!isGif && <> · {sizing.bitrateMbps} Mbps</>}
            <span className="text-sky-300">
              {' '}
              · {videoCount} {videoCount === 1 ? 'clip' : 'clips'}
            </span>
            {slideCount > 0 && (
              <span className="text-[#14f195]">
                {' '}
                · {slideCount} {slideCount === 1 ? 'slide' : 'slides'}
              </span>
            )}
          </div>

          {progress && (
            <div className="rounded-2xl border border-white/10 bg-black/45 p-3.5">
              {progress.phase === 'error' ? (
                <p className="text-xs text-red-400">{progress.error}</p>
              ) : progress.phase === 'done' ? (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#14f195]">
                    <CheckCircle2 className="h-4 w-4" />
                    Export complete!
                  </div>
                  {progress.outputPath && window.electronAPI && (
                    <button
                      onClick={() => window.electronAPI?.revealInFolder(progress.outputPath!)}
                      className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-xs text-white hover:bg-white/20"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Reveal File
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 capitalize text-zinc-200">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#ff7b54]" />
                      {progress.phase} ({progress.currentFrame}/{progress.totalFrames})
                    </span>
                    <span className="font-mono text-zinc-300">
                      {progress.percent}%
                      {progress.fpsEstimate ? ` · ${progress.fpsEstimate} fps` : ''}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <div
                      style={{ width: `${progress.percent}%` }}
                      className="h-full rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff9900] transition-all duration-150"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            {isExporting ? (
              <button
                onClick={handleCancel}
                className="rounded-full border border-red-500/40 bg-red-500/15 px-5 py-2 text-xs font-semibold text-red-200 transition active:scale-95 hover:bg-red-500/25"
              >
                Cancel Export
              </button>
            ) : (
              <button
                onClick={() => void handleStartExport()}
                className="flex items-center gap-2 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-6 py-2.5 text-xs font-bold text-white shadow-[0_8px_24px_rgba(255,94,58,0.4)] transition active:scale-95 hover:brightness-110"
              >
                <Download className="h-3.5 w-3.5" />
                Export {effectiveResolution.toUpperCase()} {config.format.toUpperCase()}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
