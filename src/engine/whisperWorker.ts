/* eslint-disable @typescript-eslint/no-explicit-any */
import { env, pipeline } from '@huggingface/transformers';

interface TranscribeRequest {
  type: 'transcribe';
  requestId: string;
  pcm: Float32Array;
  language?: string;
  ortBaseUrl: string;
}

interface RawChunk {
  text?: string;
  timestamp?: [number | null, number | null];
}

let cachedModelId: string | null = null;
let cachedPipelinePromise: Promise<any> | null = null;

function resolveWhisperModel(language?: string): { modelId: string; langTag?: string } {
  const norm = (language || 'en-US').toLowerCase();
  if (!norm || norm.startsWith('en')) {
    return { modelId: 'onnx-community/whisper-tiny.en' };
  }
  const code = norm.split('-')[0];
  return { modelId: 'onnx-community/whisper-tiny', langTag: code };
}

async function getTranscriber(modelId: string, ortBaseUrl: string, requestId: string): Promise<any> {
  if (cachedPipelinePromise && cachedModelId === modelId) {
    return cachedPipelinePromise;
  }

  // Strictly point ONNX Runtime WASM to our self-hosted local `/ort/` binaries (zero CDN scripts!)
  const normalizedBase = ortBaseUrl.endsWith('/') ? ortBaseUrl : `${ortBaseUrl}/`;
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.wasmPaths = {
      mjs: `${normalizedBase}ort-wasm-simd-threaded.mjs`,
      wasm: `${normalizedBase}ort-wasm-simd-threaded.wasm`,
    };
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.proxy = false;
  }

  cachedModelId = modelId;
  cachedPipelinePromise = pipeline('automatic-speech-recognition', modelId, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (info: any) => {
      if (!info) return;
      if (info.status === 'progress' && typeof info.progress === 'number') {
        self.postMessage({
          type: 'progress',
          requestId,
          status: `Downloading local Whisper model (${Math.round(info.progress)}%)…`,
          progress: Math.round(info.progress),
        });
      } else if (info.status === 'initiate') {
        self.postMessage({
          type: 'progress',
          requestId,
          status: 'Preparing local Whisper speech model (cached after 1st run)…',
          progress: 5,
        });
      } else if (info.status === 'ready') {
        self.postMessage({
          type: 'progress',
          requestId,
          status: 'Whisper ready — transcribing audio locally…',
          progress: 100,
        });
      }
    },
  }).catch((err: unknown) => {
    cachedPipelinePromise = null;
    cachedModelId = null;
    throw err;
  });

  return cachedPipelinePromise;
}

function chunksToTimedWords(
  output: any,
  durationMs: number,
): Array<{ text: string; startMs: number; endMs: number }> {
  const words: Array<{ text: string; startMs: number; endMs: number }> = [];
  const rawChunks: RawChunk[] = Array.isArray(output?.chunks) ? output.chunks : [];

  if (rawChunks.length > 0) {
    for (let i = 0; i < rawChunks.length; i++) {
      const ch = rawChunks[i];
      const text = (ch.text || '').trim();
      if (!text) continue;
      const startSec = typeof ch.timestamp?.[0] === 'number' ? ch.timestamp[0] : 0;
      const nextStartSec =
        typeof rawChunks[i + 1]?.timestamp?.[0] === 'number'
          ? (rawChunks[i + 1].timestamp![0] as number)
          : durationMs / 1000;
      const endSec =
        typeof ch.timestamp?.[1] === 'number'
          ? ch.timestamp[1]
          : Math.max(startSec + 0.18, nextStartSec);

      const startMs = Math.max(0, Math.round(startSec * 1000));
      const endMs = Math.max(startMs + 80, Math.round(endSec * 1000));

      // Split any multi-word chunk evenly across its span
      const tokens = text.split(/\s+/).filter(Boolean);
      if (tokens.length <= 1) {
        words.push({ text, startMs, endMs });
      } else {
        const totalChars = Math.max(1, tokens.reduce((s, t) => s + t.length, 0));
        let cur = startMs;
        const span = endMs - startMs;
        tokens.forEach((tok, idx) => {
          const share = Math.max(60, Math.round((tok.length / totalChars) * span));
          const wEnd = idx === tokens.length - 1 ? endMs : Math.min(endMs, cur + share);
          words.push({ text: tok, startMs: cur, endMs: Math.max(cur + 60, wEnd) });
          cur = wEnd;
        });
      }
    }
    return words;
  }

  // Fallback if pipeline returned plain `.text` without chunk timestamps
  const fullText: string = typeof output?.text === 'string' ? output.text.trim() : '';
  const tokens: string[] = fullText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalChars = Math.max(1, tokens.reduce((s: number, t: string) => s + t.length, 0));
  let cur = 0;
  const safeDur = Math.max(tokens.length * 160, durationMs);
  return tokens.map((tok: string, idx: number) => {
    const share = Math.max(80, Math.round((tok.length / totalChars) * safeDur));
    const endMs = idx === tokens.length - 1 ? safeDur : Math.min(safeDur, cur + share);
    const item = { text: tok, startMs: cur, endMs: Math.max(cur + 80, endMs) };
    cur = endMs;
    return item;
  });
}

self.addEventListener('message', async (ev: MessageEvent<TranscribeRequest>) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'transcribe') return;
  const { requestId, pcm, language, ortBaseUrl } = msg;

  try {
    const { modelId, langTag } = resolveWhisperModel(language);
    const transcriber = await getTranscriber(modelId, ortBaseUrl, requestId);

    self.postMessage({
      type: 'progress',
      requestId,
      status: 'Transcribing speech locally on-device…',
      progress: 100,
    });

    const durationMs = Math.max(500, Math.round((pcm.length / 16000) * 1000));
    const callOpts: Record<string, unknown> = {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: 'word',
    };
    if (langTag) {
      callOpts.language = langTag;
      callOpts.task = 'transcribe';
    }

    let output: any;
    try {
      output = await transcriber(pcm, callOpts);
    } catch {
      // Retry with standard segment timestamps if word-level alignment throws on a short buffer
      output = await transcriber(pcm, {
        ...callOpts,
        return_timestamps: true,
      });
    }

    const words = chunksToTimedWords(output, durationMs);
    self.postMessage({
      type: 'result',
      requestId,
      text: typeof output?.text === 'string' ? output.text.trim() : words.map((w) => w.text).join(' '),
      words,
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
