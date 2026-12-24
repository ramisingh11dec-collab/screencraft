import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  UrlSource,
  VideoSampleSink,
  WebMOutputFormat,
  type StreamTargetChunk,
} from 'mediabunny';
import type {
  CameraLayoutSegment,
  EditorAnnotation,
  ExportConfig,
  ExportProgress,
  LoadedProject,
  StudioStyle,
  TimelineClip,
  TranscriptWord,
  VideoClip,
  VoiceoverClip,
  ZoomBlock,
} from '@shared/types';
import { computeTargetSizeSettings, renderMasteredAudioMix } from './audioEngine';
import { renderSlideFrame, renderStudioFrame } from './compositor';
import { exportProjectToGif } from './gifExporter';
import { getOutputDimensions } from './presets';
import { buildSmoothedCursorTrack } from './springCursor';
import {
  getClipRanges,
  getTotalTimelineDurationMs,
  resolveTimelineAt,
} from './timelineMapper';

export interface OfflineExportParams {
  project: LoadedProject;
  clips: TimelineClip[];
  style: StudioStyle;
  zoomBlocks: ZoomBlock[];
  annotations?: EditorAnnotation[];
  transcriptWords?: TranscriptWord[];
  voiceovers?: VoiceoverClip[];
  cameraLayouts?: CameraLayoutSegment[];
  config: ExportConfig;
  onProgress: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

interface MediaAssetDecoder {
  input: Input | null;
  videoSink: VideoSampleSink | null;
  audioSink: AudioSampleSink | null;
  fallbackVideo: HTMLVideoElement | null;
}

async function loadFallbackVideo(url: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video');
  v.src = url;
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error('Failed to load fallback video element for export'));
  });
  return v;
}

async function seekFallbackVideo(v: HTMLVideoElement, targetSec: number): Promise<void> {
  if (Math.abs(v.currentTime - targetSec) < 0.008) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      v.removeEventListener('seeked', done);
      resolve();
    };
    v.addEventListener('seeked', done, { once: true });
    v.currentTime = Math.max(0, targetSec);
    setTimeout(done, 150);
  });
}

async function openMediaAsset(url: string): Promise<MediaAssetDecoder> {
  try {
    const input = new Input({
      source: new UrlSource(url),
      formats: ALL_FORMATS,
    });
    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = await input.getPrimaryAudioTrack();
    return {
      input,
      videoSink: videoTrack ? new VideoSampleSink(videoTrack) : null,
      audioSink: audioTrack ? new AudioSampleSink(audioTrack) : null,
      fallbackVideo: null,
    };
  } catch {
    return {
      input: null,
      videoSink: null,
      audioSink: null,
      fallbackVideo: await loadFallbackVideo(url),
    };
  }
}

/**
 * Hardware-accelerated multi-clip offline exporter powered by Mediabunny + WebCodecs.
 * Supports:
 *  - Split / trimmed / reordered video segments
 *  - Appended external video clips (MP4 / WebM / MOV)
 *  - Inserted Studio Title / Chapter / Clean slides
 *  - Synchronized multi-clip audio muxing
 */
export async function exportProjectOffline(
  params: OfflineExportParams,
): Promise<{ outputPath?: string; blobUrl?: string; filename: string }> {
  const { project, clips, style, zoomBlocks, config, onProgress, signal } = params;
  if (clips.length === 0) {
    throw new Error('Timeline has no clips to export.');
  }

  if (config.format === 'gif') {
    return exportProjectToGif(params);
  }

  const { width, height } = getOutputDimensions(style.aspectRatio, config.resolution);
  const fps = config.fps;
  const frameDurationSec = 1 / fps;
  const totalOutputMs = Math.max(250, getTotalTimelineDurationMs(clips));
  const durationSec = totalOutputMs / 1000;
  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));

  const safeSlug = (project.name || 'screencraft-export')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const filename = `${safeSlug || 'screencraft'}-${config.resolution}-${fps}fps.${config.format}`;

  let savePath: string | null = null;
  let fileStreamId: string | null = null;
  if (window.electronAPI) {
    savePath = await window.electronAPI.exportSaveDialog(filename);
    if (!savePath) {
      throw new DOMException('Export canceled by user', 'AbortError');
    }
    fileStreamId = await window.electronAPI.beginFileStream(savePath);
  }

  onProgress({
    phase: 'preparing',
    currentFrame: 0,
    totalFrames,
    percent: 0,
  });

  const cursorTrack = buildSmoothedCursorTrack(project.telemetry, style.cursor.smoothing, fps);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to initialize 2D OffscreenCanvas context for export');
  }

  const hasSyntheticClip = clips.some((c) => c.kind === 'video' && c.isSyntheticDemo);
  const syntheticScratch = hasSyntheticClip ? new OffscreenCanvas(1920, 1080) : null;

  // Cache decoders per unique video & webcam URL across split/appended clips
  const videoDecoders = new Map<string, MediaAssetDecoder>();
  const webcamDecoders = new Map<string, MediaAssetDecoder>();

  try {
    const videoClips = clips.filter((c): c is VideoClip => c.kind === 'video');
    for (const vc of videoClips) {
      if (!vc.isSyntheticDemo && vc.videoUrl && !videoDecoders.has(vc.videoUrl)) {
        videoDecoders.set(vc.videoUrl, await openMediaAsset(vc.videoUrl));
      }
      if (style.webcam.enabled && vc.webcamUrl && !webcamDecoders.has(vc.webcamUrl)) {
        webcamDecoders.set(vc.webcamUrl, await openMediaAsset(vc.webcamUrl));
      }
    }

    const needsMasteredMix = Boolean(
      style.audio?.voicePolish ||
        style.audio?.bgMusicUrl ||
        style.cursor.clickSound ||
        (params.voiceovers && params.voiceovers.length > 0) ||
        videoClips.some((vc) => vc.volume !== undefined && Math.abs(vc.volume - 1) > 0.02),
    );

    const hasAnyAudio =
      needsMasteredMix ||
      videoClips.some(
        (vc) => !vc.muted && vc.videoUrl && Boolean(videoDecoders.get(vc.videoUrl)?.audioSink),
      );

    const targetSizing = computeTargetSizeSettings(config, totalOutputMs);
    const effectiveBitrateMbps = targetSizing.bitrateMbps;

    const outputFormat =
      config.format === 'mp4'
        ? new Mp4OutputFormat({ fastStart: 'in-memory' })
        : new WebMOutputFormat();

    const bufferTarget = fileStreamId ? null : new BufferTarget();
    const target = fileStreamId
      ? new StreamTarget(
          new WritableStream<StreamTargetChunk>({
            async write(chunk) {
              if (!window.electronAPI || !fileStreamId) return;
              const ab = chunk.data.buffer.slice(
                chunk.data.byteOffset,
                chunk.data.byteOffset + chunk.data.byteLength,
              );
              await window.electronAPI.writeFileChunk(fileStreamId, ab, chunk.position);
            },
          }),
          { chunked: true, chunkSize: 4 * 1024 * 1024 },
        )
      : bufferTarget!;

    const output = new Output({
      format: outputFormat,
      target,
    });

    const videoSource = new CanvasSource(canvas, {
      codec: config.format === 'mp4' ? 'avc' : 'vp9',
      bitrate: Math.round(effectiveBitrateMbps * 1_000_000),
      hardwareAcceleration: 'prefer-hardware',
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: AudioSampleSource | null = null;
    if (hasAnyAudio) {
      audioSource = new AudioSampleSource({
        codec: config.format === 'mp4' ? 'aac' : 'opus',
        bitrate: 192_000,
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    // Build per-clip sequential frame plans so VideoSampleSink.samplesAtTimestamps stays monotonic per clip!
    const clipRanges = getClipRanges(clips);
    const exportStartPerf = performance.now();
    let encodedCount = 0;

    for (const range of clipRanges) {
      const startFrame = Math.floor((range.startOutMs / 1000) * fps);
      const endFrame =
        range.index === clipRanges.length - 1
          ? totalFrames
          : Math.min(totalFrames, Math.floor((range.endOutMs / 1000) * fps));

      if (endFrame <= startFrame) continue;

      if (range.clip.kind === 'slide') {
        const slide = range.clip;
        for (let frameIdx = startFrame; frameIdx < endFrame; frameIdx++) {
          if (signal?.aborted) {
            await output.cancel();
            throw new DOMException('Export canceled', 'AbortError');
          }
          const outTimeMs = frameIdx * (1000 / fps);
          const slideLocalMs = Math.max(0, Math.min(slide.durationMs, outTimeMs - range.startOutMs));
          renderSlideFrame({
            ctx,
            width,
            height,
            slide,
            slideLocalMs,
            style,
          });
          await videoSource.add(frameIdx * frameDurationSec, frameDurationSec);
          encodedCount++;

          if (encodedCount % 4 === 0 || encodedCount === totalFrames) {
            const elapsedSec = Math.max(0.01, (performance.now() - exportStartPerf) / 1000);
            onProgress({
              phase: 'encoding',
              currentFrame: encodedCount,
              totalFrames,
              percent: Math.min(94, Math.round((encodedCount / totalFrames) * 94)),
              fpsEstimate: Math.round(encodedCount / elapsedSec),
            });
          }
        }
        continue;
      }

      // VideoClip segment
      const vc = range.clip;
      const vDecoder = vc.videoUrl ? videoDecoders.get(vc.videoUrl) : undefined;
      const wDecoder = vc.webcamUrl ? webcamDecoders.get(vc.webcamUrl) : undefined;

      const segmentTimestampsSec: number[] = [];
      for (let frameIdx = startFrame; frameIdx < endFrame; frameIdx++) {
        const outTimeMs = frameIdx * (1000 / fps);
        const resolved = resolveTimelineAt(outTimeMs, clips);
        const srcMs =
          resolved && resolved.kind === 'video' ? resolved.sourceTimeMs : vc.sourceStartMs;
        segmentTimestampsSec.push(srcMs / 1000);
      }

      const screenIter =
        vDecoder?.videoSink && segmentTimestampsSec.length > 0
          ? vDecoder.videoSink.samplesAtTimestamps(segmentTimestampsSec)
          : null;
      const webcamIter =
        wDecoder?.videoSink && segmentTimestampsSec.length > 0
          ? wDecoder.videoSink.samplesAtTimestamps(segmentTimestampsSec)
          : null;

      for (let i = 0; i < segmentTimestampsSec.length; i++) {
        if (signal?.aborted) {
          await output.cancel();
          throw new DOMException('Export canceled', 'AbortError');
        }
        const frameIdx = startFrame + i;
        const outTimeMs = frameIdx * (1000 / fps);
        const sourceTimeMs = segmentTimestampsSec[i] * 1000;

        const screenSample = screenIter ? (await screenIter.next()).value ?? null : null;
        const webcamSample = webcamIter ? (await webcamIter.next()).value ?? null : null;
        const screenFrame = screenSample ? screenSample.toVideoFrame() : null;
        const webcamFrame = webcamSample ? webcamSample.toVideoFrame() : null;

        if (!screenFrame && vDecoder?.fallbackVideo) {
          await seekFallbackVideo(vDecoder.fallbackVideo, sourceTimeMs / 1000);
        }
        if (!webcamFrame && wDecoder?.fallbackVideo) {
          await seekFallbackVideo(wDecoder.fallbackVideo, sourceTimeMs / 1000);
        }

        try {
          const activeCamSeg = params.cameraLayouts?.find(
            (seg) => outTimeMs >= seg.startOutMs && outTimeMs <= seg.endOutMs,
          );
          renderStudioFrame({
            ctx,
            width,
            height,
            timeMs: sourceTimeMs,
            style,
            zoomBlocks: vc.isPrimaryRecording ? zoomBlocks : [],
            cursorTrack,
            source: screenFrame ?? vDecoder?.fallbackVideo ?? null,
            sourceWidth:
              screenFrame?.displayWidth ??
              screenSample?.displayWidth ??
              vDecoder?.fallbackVideo?.videoWidth ??
              0,
            sourceHeight:
              screenFrame?.displayHeight ??
              screenSample?.displayHeight ??
              vDecoder?.fallbackVideo?.videoHeight ??
              0,
            cropRegion: vc.isPrimaryRecording ? project.telemetry.cropRegion : undefined,
            webcamSource: webcamFrame ?? wDecoder?.fallbackVideo ?? null,
            webcamWidth:
              webcamFrame?.displayWidth ??
              webcamSample?.displayWidth ??
              wDecoder?.fallbackVideo?.videoWidth ??
              0,
            webcamHeight:
              webcamFrame?.displayHeight ??
              webcamSample?.displayHeight ??
              wDecoder?.fallbackVideo?.videoHeight ??
              0,
            cameraLayoutOverride: activeCamSeg?.layout,
            isSyntheticDemo: vc.isSyntheticDemo,
            applyTelemetry: Boolean(vc.isPrimaryRecording),
            telemetryEvents: vc.isPrimaryRecording ? project.telemetry.events : undefined,
            transcriptWords: vc.isPrimaryRecording ? params.transcriptWords : undefined,
            outputTimeMs: outTimeMs,
            annotations: params.annotations,
            syntheticScratch,
          });

          await videoSource.add(frameIdx * frameDurationSec, frameDurationSec);
        } finally {
          screenFrame?.close();
          screenSample?.close();
          webcamFrame?.close();
          webcamSample?.close();
        }

        encodedCount++;
        if (encodedCount % 4 === 0 || encodedCount === totalFrames) {
          const elapsedSec = Math.max(0.01, (performance.now() - exportStartPerf) / 1000);
          onProgress({
            phase: 'encoding',
            currentFrame: encodedCount,
            totalFrames,
            percent: Math.min(94, Math.round((encodedCount / totalFrames) * 94)),
            fpsEstimate: Math.round(encodedCount / elapsedSec),
          });
        }
      }
    }

    videoSource.close();

    // Transfer mastered or direct trimmed & shifted audio from every unmuted VideoClip
    if (audioSource) {
      onProgress({
        phase: 'muxing',
        currentFrame: totalFrames,
        totalFrames,
        percent: 95,
      });

      let wroteMastered = false;
      if (needsMasteredMix) {
        const mastered = await renderMasteredAudioMix({
          clips,
          telemetryEvents: project.telemetry.events,
          audioConfig: style.audio,
          clickSoundEnabled: Boolean(style.cursor.clickSound),
          voiceovers: params.voiceovers,
          sampleRate: 48000,
        });
        if (mastered && mastered.length > 0) {
          const sr = mastered.sampleRate;
          const chCount = mastered.numberOfChannels;
          const chunkFrames = 4096;
          for (let offset = 0; offset < mastered.length; offset += chunkFrames) {
            if (signal?.aborted) break;
            const len = Math.min(chunkFrames, mastered.length - offset);
            const planar = new Float32Array(len * chCount);
            for (let ch = 0; ch < chCount; ch++) {
              const chData = mastered.getChannelData(ch).subarray(offset, offset + len);
              planar.set(chData, ch * len);
            }
            const sample = new AudioSample({
              format: 'f32-planar',
              sampleRate: sr,
              numberOfChannels: chCount,
              timestamp: offset / sr,
              data: planar,
            });
            try {
              await audioSource.add(sample);
            } finally {
              sample.close();
            }
          }
          wroteMastered = true;
        }
      }

      if (!wroteMastered) {
        let lastAudioOutSec = -1;
        for (const range of clipRanges) {
          if (range.clip.kind !== 'video' || range.clip.muted || !range.clip.videoUrl) continue;
          const decoder = videoDecoders.get(range.clip.videoUrl);
          if (!decoder?.audioSink) continue;

          const srcStartSec = range.clip.sourceStartMs / 1000;
          const srcEndSec = range.clip.sourceEndMs / 1000;
          const outBaseSec = range.startOutMs / 1000;
          const clipSpeed = Math.max(0.25, Math.min(8, range.clip.speed || 1));

          for await (const audioSample of decoder.audioSink.samples(srcStartSec, srcEndSec)) {
            try {
              if (signal?.aborted) break;
              const localSec = Math.max(0, audioSample.timestamp - srcStartSec) / clipSpeed;
              const outTs = Math.max(lastAudioOutSec + 0.001, outBaseSec + localSec);
              audioSample.setTimestamp(outTs);
              lastAudioOutSec = outTs;
              await audioSource.add(audioSample);
            } finally {
              audioSample.close();
            }
          }
        }
      }
      audioSource.close();
    }

    onProgress({
      phase: 'writing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 98,
    });

    await output.finalize();

    if (fileStreamId && window.electronAPI) {
      await window.electronAPI.endFileStream(fileStreamId);
      fileStreamId = null;
    }

    let blobUrl: string | undefined;
    if (bufferTarget?.buffer) {
      const mime = config.format === 'mp4' ? 'video/mp4' : 'video/webm';
      const blob = new Blob([bufferTarget.buffer], { type: mime });
      blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.click();
    }

    onProgress({
      phase: 'done',
      currentFrame: totalFrames,
      totalFrames,
      percent: 100,
      outputPath: savePath ?? undefined,
    });

    return { outputPath: savePath ?? undefined, blobUrl, filename };
  } finally {
    if (fileStreamId && window.electronAPI) {
      await window.electronAPI.endFileStream(fileStreamId);
    }
    for (const d of videoDecoders.values()) d.input?.dispose();
    for (const d of webcamDecoders.values()) d.input?.dispose();
  }
}
