/* eslint-disable @typescript-eslint/no-explicit-any */
import type { TelemetryData, TelemetryEvent } from '@shared/types';
import { saveExtensionRecording } from './recordingStore';

declare const chrome: any;

interface OffscreenSession {
  tabId: number;
  title: string;
  recorder: MediaRecorder;
  chunks: Blob[];
  streams: MediaStream[];
  audioCtx: AudioContext | null;
  micTrack: MediaStreamTrack | null;
  micEnabled: boolean;
  pushToTalk: boolean;
  startWallMs: number;
  startPerfMs: number;
  pausedTotalMs: number;
  pauseStartedPerfMs: number | null;
  isPaused: boolean;
  events: TelemetryEvent[];
  clickCount: number;
  display: { width: number; height: number; scaleFactor: number };
}

let active: OffscreenSession | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function cleanupSession(sess: OffscreenSession): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  for (const s of sess.streams) {
    s.getTracks().forEach((t) => t.stop());
  }
  try {
    sess.recorder?.stream?.getTracks().forEach((t) => t.stop());
  } catch {
    // Ignore
  }
  sess.streams = [];
  sess.micTrack = null;
  sess.audioCtx?.close().catch(() => {});
  sess.audioCtx = null;
}

// Always release microphone & tab streams immediately if the offscreen document unloads
window.addEventListener('pagehide', () => {
  if (active) {
    cleanupSession(active);
    active = null;
  }
});
window.addEventListener('beforeunload', () => {
  if (active) {
    cleanupSession(active);
    active = null;
  }
});

function stopRecorder(rec: MediaRecorder): Promise<void> {
  if (rec.state === 'inactive') return Promise.resolve();
  return new Promise((resolve) => {
    rec.onstop = () => resolve();
    rec.stop();
  });
}

async function startTabCapture(msg: {
  streamId: string;
  tabId: number;
  title?: string;
  micEnabled: boolean;
  micDeviceId?: string;
  systemAudioEnabled: boolean;
  pushToTalk: boolean;
}): Promise<{ ok: boolean; warning?: string; error?: string }> {
  if (active) {
    cleanupSession(active);
    active = null;
  }

  const streams: MediaStream[] = [];
  let audioCtx: AudioContext | null = null;
  let micTrack: MediaStreamTrack | null = null;
  let warning: string | undefined;

  try {
    const tabConstraints: any = {
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: msg.streamId,
          maxFrameRate: 60,
        },
      },
      audio: msg.systemAudioEnabled
        ? {
            mandatory: {
              chromeMediaSource: 'tab',
              chromeMediaSourceId: msg.streamId,
            },
          }
        : false,
    };

    const tabStream = await navigator.mediaDevices.getUserMedia(tabConstraints);
    streams.push(tabStream);

    // Build mixed audio output so (1) tab speakers stay audible while recording, and
    // (2) tab audio + mic voiceover mix cleanly into the final MediaRecorder track.
    const tabAudioTracks = tabStream.getAudioTracks();
    let micStream: MediaStream | null = null;

    if (msg.micEnabled) {
      try {
        const audioOpts: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(msg.micDeviceId ? { deviceId: { ideal: msg.micDeviceId } } : {}),
        };
        micStream = await navigator.mediaDevices.getUserMedia({ audio: audioOpts, video: false });
        streams.push(micStream);
        micTrack = micStream.getAudioTracks()[0] ?? null;
        if (micTrack && msg.pushToTalk) {
          micTrack.enabled = false;
        }
      } catch {
        warning = 'Microphone unavailable (grant mic access in Studio to enable narration).';
      }
    }

    const combinedTracks: MediaStreamTrack[] = [...tabStream.getVideoTracks()];

    if (tabAudioTracks.length > 0 || micTrack) {
      audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();

      if (tabAudioTracks.length > 0) {
        const tabSource = audioCtx.createMediaStreamSource(new MediaStream(tabAudioTracks));
        // Keep tab audio audible to the user while recording!
        tabSource.connect(audioCtx.destination);
        tabSource.connect(dest);
      }

      if (micStream && micTrack) {
        const micSource = audioCtx.createMediaStreamSource(micStream);
        micSource.connect(dest);
      }

      combinedTracks.push(...dest.stream.getAudioTracks());
    }

    const combinedStream = new MediaStream(combinedTracks);
    const hasAudio = combinedStream.getAudioTracks().length > 0;
    const mimeCandidates = hasAudio
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';

    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 12_000_000,
    });
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const videoSettings = tabStream.getVideoTracks()[0]?.getSettings();
    const display = {
      width: videoSettings?.width || 1920,
      height: videoSettings?.height || 1080,
      scaleFactor: 1,
    };

    const startWallMs = Date.now();
    const startPerfMs = performance.now();

    active = {
      tabId: msg.tabId,
      title: msg.title || 'Tab Recording',
      recorder,
      chunks,
      streams,
      audioCtx,
      micTrack,
      micEnabled: Boolean(micTrack) && !msg.pushToTalk,
      pushToTalk: msg.pushToTalk,
      startWallMs,
      startPerfMs,
      pausedTotalMs: 0,
      pauseStartedPerfMs: null,
      isPaused: false,
      events: [],
      clickCount: 0,
      display,
    };

    // If user closes the captured tab or Chrome ends the capture track, finalize cleanly
    const primaryVideo = tabStream.getVideoTracks()[0];
    if (primaryVideo) {
      primaryVideo.onended = () => {
        if (active) {
          void finalizeCapture();
        }
      };
    }

    recorder.start(250);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (!active) return;
      try {
        chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_HEARTBEAT', tabId: active.tabId }, () => {
          void chrome.runtime?.lastError;
        });
      } catch {
        // Ignore
      }
    }, 10_000);
    return { ok: true, warning };
  } catch (err) {
    for (const s of streams) s.getTracks().forEach((t) => t.stop());
    audioCtx?.close().catch(() => {});
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to capture tab media stream.',
    };
  }
}

async function finalizeCapture(): Promise<void> {
  const sess = active;
  if (!sess) return;
  active = null;

  try {
    const extraPause =
      sess.isPaused && sess.pauseStartedPerfMs !== null
        ? performance.now() - sess.pauseStartedPerfMs
        : 0;
    const durationMs = Math.max(
      500,
      Math.round(performance.now() - sess.startPerfMs - sess.pausedTotalMs - extraPause),
    );

    await stopRecorder(sess.recorder);
    cleanupSession(sess);

    const screenBlob = new Blob(sess.chunks, { type: 'video/webm' });
    if (screenBlob.size === 0) {
      chrome.runtime.sendMessage({
        type: 'SC_OFFSCREEN_ERROR',
        error: 'Recorded video was empty.',
      });
      return;
    }

    const telemetry: TelemetryData = {
      fps: 60,
      durationMs,
      display: sess.display,
      events: sess.events,
    };

    const recordingId = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const cleanTitle = sess.title.replace(/\s+/g, ' ').trim().slice(0, 44) || 'Tab Capture';

    await saveExtensionRecording({
      id: recordingId,
      name: cleanTitle,
      createdAt: new Date().toISOString(),
      screenBlob,
      telemetry,
    });

    chrome.runtime.sendMessage({
      type: 'SC_RECORDING_READY',
      recordingId,
      tabId: sess.tabId,
    });
  } catch (err) {
    cleanupSession(sess);
    chrome.runtime.sendMessage({
      type: 'SC_OFFSCREEN_ERROR',
      error: err instanceof Error ? err.message : 'Failed to finalize recording.',
    });
  }
}

chrome.runtime.onMessage.addListener((msg: any, _sender: any, sendResponse: (res?: any) => void) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'SC_OFFSCREEN_START') {
    void startTabCapture(msg).then(sendResponse);
    return true;
  }

  if (msg.type === 'SC_OFFSCREEN_TELEMETRY' && active) {
    if (active.isPaused || !msg.event) return false;
    if (msg.viewport && msg.viewport.width > 0 && msg.viewport.height > 0) {
      const dpr = msg.viewport.dpr || 1;
      active.display = {
        width: Math.round(msg.viewport.width * dpr),
        height: Math.round(msg.viewport.height * dpr),
        scaleFactor: dpr,
      };
    }
    const t = Math.max(
      0,
      Math.round(msg.event.wallMs - active.startWallMs - active.pausedTotalMs),
    );
    const ev: TelemetryEvent = {
      t,
      x: Math.max(0, Math.min(1, Number(msg.event.x.toFixed(5)))),
      y: Math.max(0, Math.min(1, Number(msg.event.y.toFixed(5)))),
      type: msg.event.type,
      ...(msg.event.button ? { button: msg.event.button } : {}),
      ...(msg.event.key ? { key: msg.event.key } : {}),
    };
    active.events.push(ev);
    if (ev.type === 'click') active.clickCount += 1;
    return false;
  }

  if (msg.type === 'SC_OFFSCREEN_PAUSE' && active && !active.isPaused) {
    active.isPaused = true;
    active.pauseStartedPerfMs = performance.now();
    if (active.recorder.state === 'recording') active.recorder.pause();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'SC_OFFSCREEN_RESUME' && active && active.isPaused) {
    active.isPaused = false;
    if (active.pauseStartedPerfMs !== null) {
      active.pausedTotalMs += performance.now() - active.pauseStartedPerfMs;
      active.pauseStartedPerfMs = null;
    }
    if (active.recorder.state === 'paused') active.recorder.resume();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'SC_OFFSCREEN_SET_MIC' && active) {
    if (active.micTrack) {
      active.micTrack.enabled = Boolean(msg.enabled);
      active.micEnabled = Boolean(msg.enabled);
    }
    sendResponse({ ok: true, micEnabled: active.micEnabled });
    return false;
  }

  if (msg.type === 'SC_OFFSCREEN_RESET_CHUNKS' && active) {
    // Restart cleanly in-place by stopping current recorder and starting fresh on the same live stream!
    const sess = active;
    void (async () => {
      const stream = sess.recorder.stream;
      const mimeType = sess.recorder.mimeType;
      await stopRecorder(sess.recorder);
      sess.chunks = [];
      sess.events = [];
      sess.clickCount = 0;
      sess.pausedTotalMs = 0;
      sess.pauseStartedPerfMs = null;
      sess.isPaused = false;
      sess.startWallMs = Date.now();
      sess.startPerfMs = performance.now();
      const nextRec = new MediaRecorder(stream, {
        mimeType: mimeType || 'video/webm',
        videoBitsPerSecond: 12_000_000,
      });
      nextRec.ondataavailable = (ev) => {
        if (ev.data.size > 0) sess.chunks.push(ev.data);
      };
      sess.recorder = nextRec;
      nextRec.start(250);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'SC_OFFSCREEN_STOP') {
    void finalizeCapture().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'SC_OFFSCREEN_DISCARD') {
    const sess = active;
    active = null;
    if (sess) {
      void stopRecorder(sess.recorder).finally(() => {
        cleanupSession(sess);
        sendResponse({ ok: true });
      });
      return true;
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
