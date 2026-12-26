import type { TimelineClip, TranscriptWord } from '@shared/types';
import { transcribePcmWithLocalWhisper } from './localWhisper';
import {
  mapPrimarySourceToOutputMs,
  type SourceCutInterval,
} from './timelineMapper';
import {
  applyGlossaryToTranscriptWords,
  loadVoiceFlowSettings,
} from './voiceFlowEngine';

const SINGLE_FILLERS = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'er',
  'erm',
  'ah',
  'ahh',
  'hmm',
  'hm',
  'like',
  'basically',
  'literally',
]);

function normalizeToken(text: string): string {
  return text
    .toLowerCase()
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')
    .trim();
}

export function isFillerWordText(text: string): boolean {
  const norm = normalizeToken(text);
  return SINGLE_FILLERS.has(norm);
}

/**
 * Annotates spoken filler words and inserts `[X.Xs pause]` tokens wherever
 * consecutive spoken words are separated by at least `minPauseMs`.
 */
export function enrichTranscriptWithFillersAndPauses(
  rawWords: TranscriptWord[],
  minPauseMs = 650,
): TranscriptWord[] {
  const sorted = [...rawWords]
    .filter((w) => !w.isPause && w.text.trim().length > 0)
    .sort((a, b) => a.startMs - b.startMs);

  const enriched: TranscriptWord[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    if (i > 0) {
      const prev = sorted[i - 1];
      const gapMs = curr.startMs - prev.endMs;
      if (gapMs >= minPauseMs) {
        enriched.push({
          id: `pause_${prev.endMs}_${curr.startMs}`,
          text: `[${(gapMs / 1000).toFixed(1)}s pause]`,
          startMs: prev.endMs,
          endMs: curr.startMs,
          isPause: true,
        });
      }
    }
    enriched.push({
      ...curr,
      isFiller: curr.isFiller ?? isFillerWordText(curr.text),
    });
  }
  return enriched;
}

/**
 * Computes source-time cut intervals from all deleted transcript words & deleted pauses.
 * For deleted pauses, preserves a natural short breath (`pauseKeepMs`) so cuts never clip words!
 */
export function computeDeletedIntervalsFromTranscript(
  words: TranscriptWord[],
  pauseKeepMs = 200,
): SourceCutInterval[] {
  const cuts: SourceCutInterval[] = [];
  for (const w of words) {
    if (!w.deleted) continue;
    if (w.isPause) {
      const span = w.endMs - w.startMs;
      if (span > pauseKeepMs + 80) {
        const halfKeep = Math.round(pauseKeepMs / 2);
        cuts.push({
          startMs: w.startMs + halfKeep,
          endMs: w.endMs - halfKeep,
        });
      }
    } else if (w.endMs > w.startMs) {
      cuts.push({ startMs: w.startMs, endMs: w.endMs });
    }
  }
  return cuts;
}

function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hrs = Math.floor(clamped / 3_600_000);
  const mins = Math.floor((clamped % 3_600_000) / 60_000);
  const secs = Math.floor((clamped % 60_000) / 1000);
  const remMs = clamped % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(remMs).padStart(3, '0')}`;
}

function formatVttTimestamp(ms: number): string {
  return formatSrtTimestamp(ms).replace(',', '.');
}

interface MappedCue {
  startOutMs: number;
  endOutMs: number;
  text: string;
}

/**
 * Maps every non-deleted spoken word through the unified timeline time-map so exported
 * SRT/VTT subtitles stay 100% synchronized through every cut, reorder, slide, and speed change!
 */
export function buildOutputSubtitleCues(
  words: TranscriptWord[],
  clips: TimelineClip[],
  maxWordsPerCue = 6,
): MappedCue[] {
  const mappedWords: Array<{ startOutMs: number; endOutMs: number; text: string }> = [];

  for (const w of words) {
    if (w.deleted || w.isPause || !w.text.trim()) continue;
    const outStart = mapPrimarySourceToOutputMs(w.startMs, clips);
    const outEnd = mapPrimarySourceToOutputMs(Math.max(w.startMs + 40, w.endMs), clips);
    if (outStart === null || outEnd === null || outEnd <= outStart) continue;
    mappedWords.push({
      startOutMs: outStart,
      endOutMs: Math.max(outStart + 80, outEnd),
      text: w.text.trim(),
    });
  }

  mappedWords.sort((a, b) => a.startOutMs - b.startOutMs);

  const cues: MappedCue[] = [];
  let batch: typeof mappedWords = [];

  const flush = () => {
    if (batch.length === 0) return;
    cues.push({
      startOutMs: batch[0].startOutMs,
      endOutMs: batch[batch.length - 1].endOutMs,
      text: batch.map((b) => b.text).join(' '),
    });
    batch = [];
  };

  for (const mw of mappedWords) {
    const prev = batch[batch.length - 1];
    const gap = prev ? mw.startOutMs - prev.endOutMs : 0;
    const prevEndedSentence = prev ? /[.!?]$/.test(prev.text) : false;
    if (batch.length >= maxWordsPerCue || gap > 850 || prevEndedSentence) {
      flush();
    }
    batch.push(mw);
  }
  flush();

  return cues;
}

export function exportTranscriptAsSrt(words: TranscriptWord[], clips: TimelineClip[]): string {
  const cues = buildOutputSubtitleCues(words, clips);
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(cue.startOutMs)} --> ${formatSrtTimestamp(cue.endOutMs)}\n${cue.text}`,
    )
    .join('\n\n');
}

export function exportTranscriptAsVtt(words: TranscriptWord[], clips: TimelineClip[]): string {
  const cues = buildOutputSubtitleCues(words, clips);
  const body = cues
    .map(
      (cue) =>
        `${formatVttTimestamp(cue.startOutMs)} --> ${formatVttTimestamp(cue.endOutMs)}\n${cue.text}`,
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
}

function parseTimestampMs(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  }
  if (parts.length === 2) {
    return Math.round((parts[0] * 60 + parts[1]) * 1000);
  }
  return 0;
}

/**
 * Parses an imported SRT or WebVTT file into word-level TranscriptWord items.
 */
export function parseSrtOrVttToWords(rawText: string): TranscriptWord[] {
  const blocks = rawText
    .replace(/\r\n/g, '\n')
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const words: TranscriptWord[] = [];
  let seq = 1;

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [startRaw, endRaw] = lines[timeIdx].split('-->');
    const startMs = parseTimestampMs(startRaw);
    const endMs = Math.max(startMs + 120, parseTimestampMs(endRaw.split(/\s+/)[0]));
    const text = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    const totalChars = Math.max(1, tokens.reduce((s, t) => s + t.length, 0));
    let cursor = startMs;
    const span = endMs - startMs;

    for (const tok of tokens) {
      const share = Math.max(60, Math.round((tok.length / totalChars) * span));
      const wEnd = Math.min(endMs, cursor + share);
      words.push({
        id: `imp_${seq++}_${cursor}`,
        text: tok,
        startMs: cursor,
        endMs: Math.max(cursor + 60, wEnd),
        isFiller: isFillerWordText(tok),
      });
      cursor = wEnd;
    }
  }

  return enrichTranscriptWithFillersAndPauses(words);
}

/**
 * Analyzes mono PCM samples locally via RMS energy envelope to locate speech segments
 * and silence gaps (> minPauseMs) — works 100% offline with zero network calls.
 */
export function detectSpeechAndSilencesFromPcm(
  pcm: Float32Array,
  sampleRate: number,
  options?: { frameMs?: number; minPauseMs?: number; thresholdRms?: number },
): {
  speechSegments: Array<{ startMs: number; endMs: number }>;
  silenceSegments: Array<{ startMs: number; endMs: number }>;
} {
  const frameMs = options?.frameMs ?? 40;
  const minPauseMs = options?.minPauseMs ?? 650;
  const samplesPerFrame = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const totalFrames = Math.floor(pcm.length / samplesPerFrame);
  if (totalFrames === 0) {
    return { speechSegments: [], silenceSegments: [] };
  }

  const rmsValues = new Float32Array(totalFrames);
  let maxRms = 0;
  for (let f = 0; f < totalFrames; f++) {
    let sumSq = 0;
    const offset = f * samplesPerFrame;
    for (let i = 0; i < samplesPerFrame; i++) {
      const v = pcm[offset + i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / samplesPerFrame);
    rmsValues[f] = rms;
    if (rms > maxRms) maxRms = rms;
  }

  const threshold = options?.thresholdRms ?? Math.max(0.012, maxRms * 0.14);
  const speechSegments: Array<{ startMs: number; endMs: number }> = [];
  const silenceSegments: Array<{ startMs: number; endMs: number }> = [];

  let inSpeech = rmsValues[0] >= threshold;
  let segStartFrame = 0;

  for (let f = 1; f <= totalFrames; f++) {
    const active = f < totalFrames ? rmsValues[f] >= threshold : !inSpeech;
    if (active !== inSpeech) {
      const startMs = Math.round(segStartFrame * frameMs);
      const endMs = Math.round(f * frameMs);
      if (inSpeech) {
        if (endMs - startMs >= 160) speechSegments.push({ startMs, endMs });
      } else if (endMs - startMs >= minPauseMs) {
        silenceSegments.push({ startMs, endMs });
      }
      inSpeech = active;
      segStartFrame = f;
    }
  }

  return { speechSegments, silenceSegments };
}

/**
 * Extracts mono 16 kHz PCM from any recorded video/audio URL completely locally via Web Audio API.
 */
export async function extractMono16kPcm(mediaUrl: string): Promise<{
  pcm: Float32Array;
  sampleRate: number;
  durationMs: number;
} | null> {
  if (!mediaUrl || typeof AudioContext === 'undefined') return null;
  try {
    const resp = await fetch(mediaUrl);
    if (!resp.ok) return null;
    const ab = await resp.arrayBuffer();
    const audioCtx = new AudioContext();
    try {
      const decoded = await audioCtx.decodeAudioData(ab.slice(0));
      const targetRate = 16000;
      const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
      const offline = new OfflineAudioContext(1, frameCount, targetRate);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      return {
        pcm: rendered.getChannelData(0),
        sampleRate: targetRate,
        durationMs: Math.round(decoded.duration * 1000),
      };
    } finally {
      await audioCtx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export interface LocalTranscribeResult {
  words: TranscriptWord[];
  engine: 'whisper-local' | 'vad-offline' | 'demo';
  note?: string;
}

/**
 * Local on-device transcription pipeline:
 * 1. Decodes audio to 16 kHz PCM locally via Web Audio API (zero server uploads).
 * 2. Runs real on-device Whisper speech-to-text in a dedicated Web Worker with word-level
 *    timestamps, filler detection, pause tagging, and Custom Glossary spelling repair!
 * 3. Falls back cleanly to offline Voice Activity Detection (VAD) if offline before model cache.
 */
export async function transcribeMediaLocally(
  mediaUrl: string,
  onStatus?: (msg: string) => void,
  options?: { language?: string; onProgress?: (pct: number) => void },
): Promise<LocalTranscribeResult> {
  onStatus?.('Extracting local audio track…');
  const extracted = await extractMono16kPcm(mediaUrl);
  if (!extracted || extracted.pcm.length === 0) {
    return {
      words: [],
      engine: 'vad-offline',
      note: 'No audio track found in this clip. Record with Microphone enabled or import an SRT/VTT file.',
    };
  }

  // Optional custom/test hook override
  const globalHook = (
    window as unknown as {
      __screencraftTranscribePcm?: (
        pcm: Float32Array,
        sampleRate: number,
      ) => Promise<TranscriptWord[]>;
    }
  ).__screencraftTranscribePcm;

  const vfSettings = loadVoiceFlowSettings();
  const activeLanguage = options?.language || vfSettings.language || 'en-US';

  if (typeof globalHook === 'function') {
    try {
      onStatus?.('Running on-device Whisper transcription…');
      const whisperWords = await globalHook(extracted.pcm, extracted.sampleRate);
      if (whisperWords.length > 0) {
        const enriched = enrichTranscriptWithFillersAndPauses(whisperWords);
        const { words } = applyGlossaryToTranscriptWords(enriched, vfSettings.glossary);
        return {
          words,
          engine: 'whisper-local',
          note: `Transcribed ${words.filter((w) => !w.isPause).length} words locally via Whisper.`,
        };
      }
    } catch {
      // Fall through cleanly
    }
  }

  // Real local on-device Whisper via self-hosted ONNX Runtime WASM Web Worker
  if (typeof Worker !== 'undefined') {
    try {
      const whisperRes = await transcribePcmWithLocalWhisper(extracted.pcm, {
        language: activeLanguage,
        onStatus,
        onProgress: options?.onProgress,
      });
      if (whisperRes.words.length > 0) {
        const enriched = enrichTranscriptWithFillersAndPauses(whisperRes.words);
        const { words, fixCount } = applyGlossaryToTranscriptWords(enriched, vfSettings.glossary);
        const spokenCount = words.filter((w) => !w.isPause).length;
        return {
          words,
          engine: 'whisper-local',
          note:
            fixCount > 0
              ? `Transcribed ${spokenCount} words locally via Whisper (+${fixCount} Custom Glossary fix${fixCount === 1 ? '' : 'es'}).`
              : `Transcribed ${spokenCount} words locally via on-device Whisper.`,
        };
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      onStatus?.(`Local Whisper unavailable (${errMsg.slice(0, 60)}) — using offline silence analysis…`);
    }
  }

  onStatus?.('Analyzing speech & pauses locally…');
  const { speechSegments } = detectSpeechAndSilencesFromPcm(
    extracted.pcm,
    extracted.sampleRate,
  );

  const vadWords: TranscriptWord[] = speechSegments.map((seg, idx) => ({
    id: `vad_${idx + 1}_${seg.startMs}`,
    text: `Segment ${idx + 1}`,
    startMs: seg.startMs,
    endMs: seg.endMs,
  }));

  return {
    words: enrichTranscriptWithFillersAndPauses(vadWords),
    engine: 'vad-offline',
    note:
      vadWords.length > 0
        ? `Offline silence mode: detected ${vadWords.length} spoken segments. Connect once to download the ~40 MB local Whisper model, double-click labels to edit, or import .SRT/.VTT.`
        : 'Audio was very quiet — no speech detected above threshold.',
  };
}
