import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import { computeTargetSizeSettings } from './audioEngine';
import type { OfflineExportParams } from './exporter';
import { renderSlideFrame, renderStudioFrame } from './compositor';
import { getOutputDimensions } from './presets';
import { buildSmoothedCursorTrack } from './springCursor';
import { getTotalTimelineDurationMs, resolveTimelineAt } from './timelineMapper';

export function encodeRgbaFramesToGif(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  fps: number,
  maxColors = 160,
): Uint8Array {
  const gif = GIFEncoder();
  const delayMs = Math.max(20, Math.round(1000 / Math.max(1, fps)));
  for (let i = 0; i < frames.length; i++) {
    const rgba = frames[i];
    const palette = quantize(rgba, maxColors, { format: 'rgb565' });
    const indexed = applyPalette(rgba, palette, 'rgb565');
    gif.writeFrame(indexed, width, height, {
      palette,
      delay: delayMs,
      repeat: 0,
    });
  }
  gif.finish();
  return gif.bytes();
}

async function loadVideoElement(url: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.src = url;
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error('Failed to load video element for GIF export'));
  });
  return v;
}

async function seekVideo(v: HTMLVideoElement, targetSec: number): Promise<void> {
  if (Math.abs(v.currentTime - targetSec) < 0.012) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      v.removeEventListener('seeked', done);
      resolve();
    };
    v.addEventListener('seeked', done, { once: true });
    v.currentTime = Math.max(0, targetSec);
    setTimeout(done, 180);
  });
}

/**
 * Pure client-side animated GIF exporter powered by gifenc + ScreenCraft's unified compositor.
 * Works identically in Chrome/Edge Extension, Web Studio, and Desktop Electron with zero WASM/COOP requirements.
 */
export async function exportProjectToGif(
  params: OfflineExportParams,
): Promise<{ outputPath?: string; blobUrl?: string; filename: string }> {
  const { project, clips, style, zoomBlocks, config, onProgress, signal } = params;

  const totalOutputMs = Math.max(250, getTotalTimelineDurationMs(clips));
  const sizing = computeTargetSizeSettings(config, totalOutputMs);
  const targetRes = config.targetSizeMb
    ? sizing.gifResolution
    : config.resolution === '4k' || config.resolution === '1080p'
      ? '720p'
      : config.resolution;
  const { width, height } = getOutputDimensions(style.aspectRatio, targetRes);
  const fps = config.targetSizeMb ? sizing.gifFps : Math.min(15, config.fps);
  const gifMaxColors = config.targetSizeMb ? sizing.gifColors : 160;
  const totalFrames = Math.max(1, Math.ceil((totalOutputMs / 1000) * fps));
  const delayMs = Math.max(20, Math.round(1000 / fps));

  const safeSlug = (project.name || 'screencraft-export')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const filename = `${safeSlug || 'screencraft'}-${targetRes}-${fps}fps.gif`;

  let savePath: string | null = null;
  let fileStreamId: string | null = null;
  if (window.electronAPI) {
    savePath = await window.electronAPI.exportSaveDialog(filename);
    if (!savePath) {
      throw new DOMException('Export canceled by user', 'AbortError');
    }
    fileStreamId = await window.electronAPI.beginFileStream(savePath);
  }

  onProgress({ phase: 'preparing', currentFrame: 0, totalFrames, percent: 0 });

  const cursorTrack = buildSmoothedCursorTrack(project.telemetry, style.cursor.smoothing, fps);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to create 2D canvas for GIF export');

  const hasSynthetic = clips.some((c) => c.kind === 'video' && c.isSyntheticDemo);
  const syntheticScratch = hasSynthetic ? new OffscreenCanvas(1280, 720) : null;

  const videoCache = new Map<string, HTMLVideoElement>();
  const webcamCache = new Map<string, HTMLVideoElement>();

  try {
    for (const clip of clips) {
      if (clip.kind !== 'video') continue;
      if (!clip.isSyntheticDemo && clip.videoUrl && !videoCache.has(clip.videoUrl)) {
        videoCache.set(clip.videoUrl, await loadVideoElement(clip.videoUrl));
      }
      if (
        style.webcam.enabled &&
        clip.webcamUrl &&
        !webcamCache.has(clip.webcamUrl)
      ) {
        webcamCache.set(clip.webcamUrl, await loadVideoElement(clip.webcamUrl));
      }
    }

    const gif = GIFEncoder();
    const startWall = performance.now();

    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new DOMException('Export canceled', 'AbortError');
      }

      const outMs = Math.min(totalOutputMs, Math.round((i / fps) * 1000));
      const resolved = resolveTimelineAt(outMs, clips);

      if (resolved?.kind === 'slide') {
        renderSlideFrame({
          ctx,
          width,
          height,
          slide: resolved.clip,
          slideLocalMs: resolved.localOutMs,
          style,
        });
      } else if (resolved?.kind === 'video') {
        const clip = resolved.clip;
        const vid = clip.videoUrl ? videoCache.get(clip.videoUrl) ?? null : null;
        const cam = clip.webcamUrl ? webcamCache.get(clip.webcamUrl) ?? null : null;
        if (vid && !clip.isSyntheticDemo) {
          await seekVideo(vid, resolved.sourceTimeMs / 1000);
        }
        if (cam) {
          await seekVideo(cam, resolved.sourceTimeMs / 1000);
        }
        const activeCamSeg = params.cameraLayouts?.find(
          (seg) => outMs >= seg.startOutMs && outMs <= seg.endOutMs,
        );
        renderStudioFrame({
          ctx,
          width,
          height,
          timeMs: resolved.sourceTimeMs,
          style,
          zoomBlocks,
          cursorTrack,
          source: clip.isSyntheticDemo ? null : vid,
          sourceWidth: vid?.videoWidth || project.telemetry.display.width,
          sourceHeight: vid?.videoHeight || project.telemetry.display.height,
          cropRegion: clip.isPrimaryRecording ? project.telemetry.cropRegion : undefined,
          webcamSource: cam,
          webcamWidth: cam?.videoWidth || 0,
          webcamHeight: cam?.videoHeight || 0,
          cameraLayoutOverride: activeCamSeg?.layout,
          isSyntheticDemo: clip.isSyntheticDemo,
          applyTelemetry: clip.isPrimaryRecording,
          telemetryEvents: clip.isPrimaryRecording ? project.telemetry.events : undefined,
          transcriptWords: clip.isPrimaryRecording ? params.transcriptWords : undefined,
          outputTimeMs: outMs,
          annotations: params.annotations,
          syntheticScratch,
        });
      }

      const imageData = ctx.getImageData(0, 0, width, height).data;
      const palette = quantize(imageData, gifMaxColors, { format: 'rgb565' });
      const indexed = applyPalette(imageData, palette, 'rgb565');
      gif.writeFrame(indexed, width, height, {
        palette,
        delay: delayMs,
        repeat: 0,
      });

      // Yield briefly to keep UI progress bar responsive
      if (i % 4 === 0 || i === totalFrames - 1) {
        const elapsedSec = Math.max(0.05, (performance.now() - startWall) / 1000);
        onProgress({
          phase: 'encoding',
          currentFrame: i + 1,
          totalFrames,
          percent: Math.min(96, Math.round(((i + 1) / totalFrames) * 96)),
          fpsEstimate: Math.round((i + 1) / elapsedSec),
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress({ phase: 'writing', currentFrame: totalFrames, totalFrames, percent: 98 });
    gif.finish();
    const bytes = gif.bytes();

    if (fileStreamId && savePath && window.electronAPI) {
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await window.electronAPI.writeFileChunk(fileStreamId, ab as ArrayBuffer, 0);
      await window.electronAPI.endFileStream(fileStreamId);
      fileStreamId = null;

      onProgress({
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        outputPath: savePath,
      });
      return { outputPath: savePath, filename };
    }

    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: 'image/gif',
    });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();

    onProgress({
      phase: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
    });
    return { blobUrl, filename };
  } catch (err) {
    if (fileStreamId && window.electronAPI) {
      await window.electronAPI.endFileStream(fileStreamId).catch(() => {});
    }
    throw err;
  }
}
