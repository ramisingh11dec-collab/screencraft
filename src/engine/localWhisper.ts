import type { TranscriptWord } from '@shared/types';
import { isFillerWordText } from './transcriptEngine';

interface WorkerResult {
  text: string;
  words: TranscriptWord[];
}

interface PendingJob {
  resolve: (res: WorkerResult) => void;
  reject: (err: Error) => void;
  onStatus?: (msg: string) => void;
  onProgress?: (pct: number) => void;
}

let sharedWorker: Worker | null = null;
const pendingJobs = new Map<string, PendingJob>();

function getOrtBaseUrl(): string {
  // Chrome/Edge extension pages expose `chrome.runtime.getURL('ort/')`
  const g = typeof window !== 'undefined'
    ? (window as unknown as { chrome?: { runtime?: { id?: string; getURL?: (p: string) => string } } })
    : undefined;
  if (g?.chrome?.runtime?.id && typeof g.chrome.runtime.getURL === 'function') {
    return g.chrome.runtime.getURL('ort/');
  }
  if (typeof window !== 'undefined' && window.location?.href) {
    return new URL('./ort/', window.location.href).href;
  }
  return './ort/';
}

function getOrCreateWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  const worker = new Worker(new URL('./whisperWorker.ts', import.meta.url), {
    type: 'module',
  });
  worker.addEventListener('message', (ev: MessageEvent) => {
    const data = ev.data as {
      type: 'progress' | 'result' | 'error';
      requestId: string;
      status?: string;
      progress?: number;
      text?: string;
      words?: Array<{ text: string; startMs: number; endMs: number }>;
      error?: string;
    };
    const job = pendingJobs.get(data.requestId);
    if (!job) return;

    if (data.type === 'progress') {
      if (data.status) job.onStatus?.(data.status);
      if (typeof data.progress === 'number') job.onProgress?.(data.progress);
      return;
    }

    pendingJobs.delete(data.requestId);
    if (data.type === 'error') {
      job.reject(new Error(data.error || 'Local Whisper transcription failed'));
      return;
    }

    const words: TranscriptWord[] = (data.words ?? []).map((w, idx) => ({
      id: `wh_${idx + 1}_${w.startMs}`,
      text: w.text,
      startMs: w.startMs,
      endMs: w.endMs,
      isFiller: isFillerWordText(w.text),
    }));
    job.resolve({ text: data.text ?? words.map((w) => w.text).join(' '), words });
  });

  worker.addEventListener('error', (ev) => {
    const err = new Error(ev.message || 'Whisper worker crashed');
    for (const [id, job] of pendingJobs.entries()) {
      pendingJobs.delete(id);
      job.reject(err);
    }
    sharedWorker = null;
  });

  sharedWorker = worker;
  return worker;
}

/**
 * Runs real on-device Whisper speech-to-text inside a dedicated Web Worker
 * using self-hosted ONNX Runtime WASM (zero uploads, works in Chrome, Extension, and Electron!).
 */
export function transcribePcmWithLocalWhisper(
  pcm: Float32Array,
  options?: {
    language?: string;
    onStatus?: (msg: string) => void;
    onProgress?: (pct: number) => void;
  },
): Promise<WorkerResult> {
  if (typeof Worker === 'undefined') {
    return Promise.reject(new Error('Web Workers unavailable in this runtime'));
  }

  const worker = getOrCreateWorker();
  const requestId = `wh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  return new Promise<WorkerResult>((resolve, reject) => {
    pendingJobs.set(requestId, {
      resolve,
      reject,
      onStatus: options?.onStatus,
      onProgress: options?.onProgress,
    });
    // Clone PCM so caller keeps access if needed
    const copy = new Float32Array(pcm);
    worker.postMessage(
      {
        type: 'transcribe',
        requestId,
        pcm: copy,
        language: options?.language ?? 'en-US',
        ortBaseUrl: getOrtBaseUrl(),
      },
      [copy.buffer],
    );
  });
}

/**
 * Decodes a recorded microphone Blob (WebM/Opus or WAV) to mono 16 kHz Float32Array PCM
 * ready for local Whisper dictation (works 100% locally in Electron & Chrome!).
 */
export async function decodeAudioBlobToMono16kPcm(blob: Blob): Promise<Float32Array> {
  const ab = await blob.arrayBuffer();
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(ab.slice(0));
    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  } finally {
    await ctx.close().catch(() => {});
  }
}
