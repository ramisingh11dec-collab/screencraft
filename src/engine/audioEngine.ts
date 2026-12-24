import type {
  AudioPolishConfig,
  ExportConfig,
  TelemetryEvent,
  TimelineClip,
  VoiceoverClip,
} from '@shared/types';
import {
  getClipRanges,
  getTotalTimelineDurationMs,
  mapPrimarySourceToOutputMs,
} from './timelineMapper';

export interface TargetSizeRecommendation {
  bitrateMbps: number;
  gifResolution: '480p' | '720p';
  gifFps: 12 | 15;
  gifColors: number;
  estimatedMb: number;
}

/**
 * Computes safe encoder settings to fit exported MP4 / WebM / GIF cleanly under `targetSizeMb`
 * (e.g., <10 MB for GitHub/Discord or <20 MB for Slack).
 */
export function computeTargetSizeSettings(
  config: ExportConfig,
  totalOutputMs: number,
): TargetSizeRecommendation {
  const durationSec = Math.max(0.5, totalOutputMs / 1000);
  const targetMb = config.targetSizeMb && config.targetSizeMb > 0 ? config.targetSizeMb : null;

  if (!targetMb) {
    const estMp4 = ((config.bitrateMbps + 0.192) * durationSec) / 8;
    const estGif =
      durationSec *
      Math.min(15, config.fps) *
      (config.resolution === '480p' ? 0.028 : 0.058);
    return {
      bitrateMbps: config.bitrateMbps,
      gifResolution: config.resolution === '480p' ? '480p' : '720p',
      gifFps: config.fps === 12 ? 12 : 15,
      gifColors: 160,
      estimatedMb: Number((config.format === 'gif' ? estGif : estMp4).toFixed(1)),
    };
  }

  // Reserve ~10% headroom for container overhead and bitrate spikes
  const safeMb = targetMb * 0.88;

  if (config.format === 'gif') {
    const budgetPerSecMb = safeMb / durationSec;
    const gifResolution: '480p' | '720p' = budgetPerSecMb >= 0.72 ? '720p' : '480p';
    const gifFps: 12 | 15 = budgetPerSecMb >= 0.48 ? 15 : 12;
    const gifColors = budgetPerSecMb >= 0.6 ? 144 : budgetPerSecMb >= 0.35 ? 112 : 80;
    const estGif = Math.min(
      targetMb * 0.94,
      durationSec * gifFps * (gifResolution === '480p' ? 0.022 : 0.048) * (gifColors / 160),
    );
    return {
      bitrateMbps: config.bitrateMbps,
      gifResolution,
      gifFps,
      gifColors,
      estimatedMb: Number(estGif.toFixed(1)),
    };
  }

  const audioMbps = 0.192;
  const rawVideoMbps = (safeMb * 8) / durationSec - audioMbps;
  const clampedMbps = Number(Math.max(0.8, Math.min(28, rawVideoMbps)).toFixed(2));
  const estMb = ((clampedMbps + audioMbps) * durationSec) / 8;
  return {
    bitrateMbps: clampedMbps,
    gifResolution: '720p',
    gifFps: 15,
    gifColors: 160,
    estimatedMb: Number(estMb.toFixed(1)),
  };
}

/**
 * Generates a crisp, subtle tactile mechanical mouse click sample (~24ms).
 */
export function generateClickSfxSamples(sampleRate: number): Float32Array {
  const len = Math.max(64, Math.round(sampleRate * 0.024));
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 210);
    // Warm short body click + subtle crisp transient
    const body = Math.sin(2 * Math.PI * 1650 * t) * 0.55;
    const snap = Math.sin(2 * Math.PI * 3900 * t) * Math.exp(-t * 480) * 0.45;
    out[i] = (body + snap) * env * 0.65;
  }
  return out;
}

let previewAudioCtx: AudioContext | null = null;

/**
 * Plays a subtle live mechanical click sound during Studio preview when enabled.
 */
export function playLiveClickSound(volume = 0.45): void {
  if (typeof AudioContext === 'undefined' || volume <= 0.01) return;
  try {
    if (!previewAudioCtx) {
      previewAudioCtx = new AudioContext();
    }
    if (previewAudioCtx.state === 'suspended') {
      void previewAudioCtx.resume();
    }
    const samples = generateClickSfxSamples(previewAudioCtx.sampleRate);
    const buf = previewAudioCtx.createBuffer(1, samples.length, previewAudioCtx.sampleRate);
    buf.getChannelData(0).set(samples);
    const src = previewAudioCtx.createBufferSource();
    src.buffer = buf;
    const gain = previewAudioCtx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume));
    src.connect(gain);
    gain.connect(previewAudioCtx.destination);
    src.start();
  } catch {
    // Ignore autoplay restriction errors
  }
}

/**
 * Applies local broadcast voice normalization (-14 LUFS target RMS + soft-knee brickwall limiter)
 * and gentle noise-floor gating in-place on an AudioBuffer.
 */
export function applyVoiceMasterDynamics(
  buffer: AudioBuffer,
  opts: { noiseReduction: boolean; loudnessNormalize: boolean },
): void {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  if (length === 0 || channels === 0) return;

  // 1. Gentle soft downward noise gate on quiet segments
  if (opts.noiseReduction) {
    const win = Math.max(64, Math.round(buffer.sampleRate * 0.02));
    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += win) {
        const end = Math.min(length, i + win);
        let sumSq = 0;
        for (let k = i; k < end; k++) sumSq += data[k] * data[k];
        const rms = Math.sqrt(sumSq / Math.max(1, end - i));
        if (rms < 0.011) {
          const atten = Math.max(0.18, rms / 0.011);
          for (let k = i; k < end; k++) data[k] *= atten;
        }
      }
    }
  }

  // 2. Loudness leveling toward ~ -14 LUFS (approx 0.199 linear RMS on active speech) + brickwall limiter
  if (opts.loudnessNormalize) {
    let activeSq = 0;
    let activeCount = 0;
    const ch0 = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const a = Math.abs(ch0[i]);
      if (a > 0.012) {
        activeSq += ch0[i] * ch0[i];
        activeCount++;
      }
    }
    const activeRms = activeCount > 256 ? Math.sqrt(activeSq / activeCount) : 0;
    const targetRms = 0.199; // ~ -14 dBFS / LUFS broadcast loudness
    const gain =
      activeRms > 0.005 ? Math.max(0.5, Math.min(4.0, targetRms / activeRms)) : 1.0;
    const ceiling = 0.891; // -1 dBFS limiter

    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        let v = data[i] * gain;
        // Soft-knee tanh limiting near ceiling so audio NEVER clips
        if (Math.abs(v) > ceiling * 0.85) {
          v = Math.tanh(v / ceiling) * ceiling;
        }
        data[i] = v;
      }
    }
  }
}

async function decodeUrlToAudioBuffer(
  url: string,
  ctx: BaseAudioContext,
): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    return await ctx.decodeAudioData(ab.slice(0));
  } catch {
    return null;
  }
}

export interface MasteredAudioMixParams {
  clips: TimelineClip[];
  telemetryEvents: TelemetryEvent[];
  audioConfig?: AudioPolishConfig;
  clickSoundEnabled: boolean;
  voiceovers?: VoiceoverClip[];
  sampleRate?: number;
}

/**
 * Renders a unified mastered stereo AudioBuffer combining:
 *  - Multi-clip source audio (trimmed, speed-mapped, per-clip 0%–200% volume)
 *  - Broadcast Voice Polish chain (85 Hz HPF, De-Esser @ 6.5 kHz, Compressor, Noise Gate, -14 LUFS Limiter)
 *  - Synthesized tactile Click SFX synced through the timeline mapper
 *  - Punch-in Voiceovers (auto-ducking underlying track cleanly)
 *  - Seamless looping Background Music track
 */
export async function renderMasteredAudioMix(
  params: MasteredAudioMixParams,
): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;

  const totalOutMs = Math.max(250, getTotalTimelineDurationMs(params.clips));
  const sampleRate = params.sampleRate ?? 48000;
  const totalFrames = Math.max(1, Math.ceil((totalOutMs / 1000) * sampleRate));

  const offline = new OfflineAudioContext(2, totalFrames, sampleRate);
  const clipRanges = getClipRanges(params.clips);
  const decodedCache = new Map<string, AudioBuffer | null>();

  let hasAnySource = false;

  // Build voice bus (with optional HPF + De-Esser + Broadcast Compressor)
  const voiceBus = offline.createGain();
  voiceBus.gain.value = 1;

  if (params.audioConfig?.voicePolish) {
    let tail: AudioNode = voiceBus;

    const hpf = offline.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 85;
    tail.connect(hpf);
    tail = hpf;

    if (params.audioConfig.deEsser) {
      const deEss = offline.createBiquadFilter();
      deEss.type = 'peaking';
      deEss.frequency.value = 6500;
      deEss.Q.value = 2.2;
      deEss.gain.value = -4.5;
      tail.connect(deEss);
      tail = deEss;
    }

    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.008;
    comp.release.value = 0.14;
    tail.connect(comp);
    comp.connect(offline.destination);
  } else {
    voiceBus.connect(offline.destination);
  }

  // Schedule primary & appended VideoClip audio segments
  for (const range of clipRanges) {
    if (range.clip.kind !== 'video' || range.clip.muted || !range.clip.videoUrl) continue;
    const url = range.clip.videoUrl;
    if (!decodedCache.has(url)) {
      decodedCache.set(url, await decodeUrlToAudioBuffer(url, offline));
    }
    const buf = decodedCache.get(url);
    if (!buf) continue;

    hasAnySource = true;
    const src = offline.createBufferSource();
    src.buffer = buf;
    const speed = Math.max(0.25, Math.min(8, range.clip.speed || 1));
    src.playbackRate.value = speed;

    const clipGain = offline.createGain();
    const vol = Math.max(0, Math.min(2, range.clip.volume ?? 1));
    clipGain.gain.setValueAtTime(vol, range.startOutMs / 1000);

    // Auto-duck primary audio underneath any overlapping punch-in voiceover
    for (const vo of params.voiceovers ?? []) {
      const voStart = vo.startOutMs / 1000;
      const voEnd = (vo.startOutMs + vo.durationMs) / 1000;
      if (voEnd > range.startOutMs / 1000 && voStart < range.endOutMs / 1000) {
        clipGain.gain.setTargetAtTime(vol * 0.25, Math.max(0, voStart), 0.04);
        clipGain.gain.setTargetAtTime(vol, voEnd, 0.08);
      }
    }

    src.connect(clipGain);
    clipGain.connect(voiceBus);

    const offsetSec = Math.max(0, range.clip.sourceStartMs / 1000);
    const sourceSpanSec = Math.max(0.05, (range.clip.sourceEndMs - range.clip.sourceStartMs) / 1000);
    src.start(range.startOutMs / 1000, offsetSec, sourceSpanSec);
  }

  // Schedule Punch-In Voiceover clips
  for (const vo of params.voiceovers ?? []) {
    if (!vo.audioUrl) continue;
    const buf = await decodeUrlToAudioBuffer(vo.audioUrl, offline);
    if (!buf) continue;
    hasAnySource = true;
    const src = offline.createBufferSource();
    src.buffer = buf;
    const g = offline.createGain();
    g.gain.value = Math.max(0, Math.min(2, vo.volume ?? 1));
    src.connect(g);
    g.connect(voiceBus);
    src.start(Math.max(0, vo.startOutMs / 1000));
  }

  // Schedule Tactile Click SFX mapped through the unified time map
  if (params.clickSoundEnabled && params.telemetryEvents.length > 0) {
    const clickVol = Math.max(0, Math.min(1, params.audioConfig?.clickSoundVolume ?? 0.45));
    const clickSamples = generateClickSfxSamples(sampleRate);
    const clickBuf = offline.createBuffer(1, clickSamples.length, sampleRate);
    clickBuf.getChannelData(0).set(clickSamples);

    for (const ev of params.telemetryEvents) {
      if (ev.type !== 'click') continue;
      const outMs = mapPrimarySourceToOutputMs(ev.t, params.clips);
      if (outMs === null || outMs < 0 || outMs > totalOutMs) continue;
      hasAnySource = true;
      const src = offline.createBufferSource();
      src.buffer = clickBuf;
      const g = offline.createGain();
      g.gain.value = clickVol;
      src.connect(g);
      g.connect(offline.destination);
      src.start(outMs / 1000);
    }
  }

  // Schedule Seamless Looping Background Music Track
  if (params.audioConfig?.bgMusicUrl) {
    const bgBuf = await decodeUrlToAudioBuffer(params.audioConfig.bgMusicUrl, offline);
    if (bgBuf) {
      hasAnySource = true;
      const src = offline.createBufferSource();
      src.buffer = bgBuf;
      src.loop = true;
      const g = offline.createGain();
      g.gain.value = Math.max(0, Math.min(1, params.audioConfig.bgMusicVolume ?? 0.18));
      src.connect(g);
      g.connect(offline.destination);
      src.start(0, 0, totalOutMs / 1000);
    }
  }

  if (!hasAnySource) return null;

  const rendered = await offline.startRendering();
  if (params.audioConfig?.voicePolish) {
    applyVoiceMasterDynamics(rendered, {
      noiseReduction: params.audioConfig.noiseReduction,
      loudnessNormalize: params.audioConfig.loudnessNormalize,
    });
  }
  return rendered;
}
