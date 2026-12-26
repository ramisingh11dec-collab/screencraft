import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  Check,
  Copy,
  Cpu,
  FileText,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  decodeAudioBlobToMono16kPcm,
  transcribePcmWithLocalWhisper,
} from '@/engine/localWhisper';
import {
  clearVoiceFlowStats,
  computeVoiceFlowMetrics,
  createLiveSpeechController,
  isLiveSpeechRecognitionSupported,
  loadVoiceFlowSettings,
  loadVoiceFlowStats,
  polishDictatedText,
  recordVoiceFlowSession,
  saveVoiceFlowSettings,
  VOICEFLOW_LANGUAGES,
  type VoiceFlowSettings,
  type VoiceFlowStats,
} from '@/engine/voiceFlowEngine';

type VoiceTab = 'dictate' | 'glossary' | 'insights';
type SpeechEngineMode = 'live' | 'whisper';

interface VoiceFlowStudioProps {
  onClose: () => void;
  onSendToNotes?: (text: string) => void;
  onNotify?: (msg: string) => void;
  autoStart?: boolean;
}

export const VoiceFlowStudio: React.FC<VoiceFlowStudioProps> = ({
  onClose,
  onSendToNotes,
  onNotify,
  autoStart = false,
}) => {
  // Electron builds don't ship Google Speech API keys (webkitSpeechRecognition throws 'network'),
  // so default directly to on-device Whisper in Electron, and Live Browser Speech in Chrome/Edge!
  const defaultEngine: SpeechEngineMode =
    Boolean(window.electronAPI) || !isLiveSpeechRecognitionSupported() ? 'whisper' : 'live';

  const [tab, setTab] = useState<VoiceTab>('dictate');
  const [engineMode, setEngineMode] = useState<SpeechEngineMode>(defaultEngine);
  const [settings, setSettings] = useState<VoiceFlowSettings>(() => loadVoiceFlowSettings());
  const [stats, setStats] = useState<VoiceFlowStats>(() => loadVoiceFlowStats());

  const [listening, setListening] = useState(false);
  const [transcribingWhisper, setTranscribingWhisper] = useState(false);
  const [whisperProgress, setWhisperProgress] = useState<number | null>(null);
  const [interimText, setInterimText] = useState('');
  const [composedText, setComposedText] = useState('');
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [audioBars, setAudioBars] = useState<number[]>([0.2, 0.25, 0.3, 0.25, 0.2, 0.25, 0.3, 0.25, 0.2]);

  const [newGlossaryTerm, setNewGlossaryTerm] = useState('');
  const [glossaryTestInput, setGlossaryTestInput] = useState(
    'Um, push the screen craft web codecs update to github.',
  );

  const speechCtrlRef = useRef<ReturnType<typeof createLiveSpeechController> | null>(null);
  const whisperRecorderRef = useRef<MediaRecorder | null>(null);
  const whisperChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number>(0);
  const interimTextRef = useRef<string>('');
  const sessionStartPerfRef = useRef<number>(0);
  const sessionFillersRef = useRef<number>(0);
  const sessionGlossaryRef = useRef<number>(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateSettings = useCallback((updater: (prev: VoiceFlowSettings) => VoiceFlowSettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      saveVoiceFlowSettings(next);
      // Sync glossary into Chrome Extension storage so in-page VoiceFlow pill always uses it too
      try {
        const g = window as unknown as { chrome?: { storage?: { local?: { set: (o: Record<string, unknown>) => void } } } };
        g.chrome?.storage?.local?.set({ sc_voiceflow_glossary: next.glossary });
      } catch {
        // Ignore outside extension context
      }
      return next;
    });
  }, []);

  const stopAudioMeter = useCallback(() => {
    if (meterRafRef.current) cancelAnimationFrame(meterRafRef.current);
    meterRafRef.current = 0;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setAudioBars([0.18, 0.22, 0.26, 0.22, 0.18, 0.22, 0.26, 0.22, 0.18]);
  }, []);

  const attachAudioMeterToStream = useCallback((stream: MediaStream) => {
    try {
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const bins = new Uint8Array(analyser.frequencyBinCount);

      const pump = () => {
        if (ctx.state === 'closed') return;
        analyser.getByteFrequencyData(bins);
        const nextBars: number[] = [];
        for (let i = 0; i < 9; i++) {
          const v = bins[i + 1] ?? 0;
          nextBars.push(Math.max(0.16, Math.min(1, v / 150)));
        }
        setAudioBars(nextBars);
        meterRafRef.current = requestAnimationFrame(pump);
      };
      meterRafRef.current = requestAnimationFrame(pump);
    } catch {
      // Visualizer fallback
    }
  }, []);

  const startSyntheticPulseMeter = useCallback(() => {
    const startT = performance.now();
    const pump = (now: number) => {
      const phase = (now - startT) / 140;
      const bars = Array.from({ length: 9 }, (_, i) => {
        const wave = 0.34 + 0.34 * Math.abs(Math.sin(phase + i * 0.55));
        return Number(wave.toFixed(2));
      });
      setAudioBars(bars);
      meterRafRef.current = requestAnimationFrame(pump);
    };
    meterRafRef.current = requestAnimationFrame(pump);
  }, []);

  const copyText = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      try {
        if (window.electronAPI?.copyTextToClipboard) {
          await window.electronAPI.copyTextToClipboard(trimmed);
        } else if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(trimmed);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
        onNotify?.('Copied polished text to clipboard');
      } catch {
        onNotify?.('Select and copy text directly from the composer');
      }
    },
    [onNotify],
  );

  const startWhisperRecording = useCallback(async () => {
    setNotice(null);
    sessionStartPerfRef.current = performance.now();
    whisperChunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      micStreamRef.current = stream;
      attachAudioMeterToStream(stream);

      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
      );
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) whisperChunksRef.current.push(ev.data);
      };
      recorder.start(200);
      whisperRecorderRef.current = recorder;
      setListening(true);
      setNotice('Listening locally — click Stop to transcribe on-device with Whisper.');
    } catch (err) {
      stopAudioMeter();
      setListening(false);
      const msg = err instanceof Error ? err.message : 'Microphone permission denied';
      setNotice(`Could not access microphone (${msg}). Allow Microphone access and try again.`);
    }
  }, [attachAudioMeterToStream, stopAudioMeter]);

  const stopListening = useCallback(() => {
    // Path 1: On-Device Local Whisper Recorder
    if (whisperRecorderRef.current) {
      const rec = whisperRecorderRef.current;
      whisperRecorderRef.current = null;
      const durMs = Math.max(500, performance.now() - sessionStartPerfRef.current);
      setListening(false);

      const finalize = async () => {
        if (rec.state !== 'inactive') {
          await new Promise<void>((resolve) => {
            rec.onstop = () => resolve();
            rec.stop();
          });
        }
        stopAudioMeter();
        const blob = new Blob(whisperChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        whisperChunksRef.current = [];
        if (blob.size < 256) {
          setNotice('Recording was too short — speak for at least 1 second and click Stop.');
          return;
        }

        setTranscribingWhisper(true);
        setWhisperProgress(5);
        setNotice('Transcribing locally via on-device Whisper…');
        try {
          const pcm = await decodeAudioBlobToMono16kPcm(blob);
          const res = await transcribePcmWithLocalWhisper(pcm, {
            language: settingsRef.current.language,
            onStatus: (s) => setNotice(s),
            onProgress: (pct) => setWhisperProgress(pct),
          });
          const rawText = res.text.trim();
          if (!rawText) {
            setNotice('No speech detected in clip. Check your microphone input level and try again.');
            return;
          }
          const polished = polishDictatedText(rawText, {
            removeFillers: settingsRef.current.removeFillers,
            glossary: settingsRef.current.glossary,
          });
          let finalCopy = polished.text;
          setComposedText((prev) => {
            finalCopy = prev.trim() ? `${prev.trim()} ${polished.text}` : polished.text;
            return finalCopy;
          });
          setLastSummary(
            `Whisper · ${polished.fillersRemoved} filler(s) cleaned · ${polished.glossaryFixes} glossary fix(es)`,
          );
          setNotice(null);

          const updated = recordVoiceFlowSession(loadVoiceFlowStats(), {
            text: polished.text,
            durationMs: durMs,
            fillersRemoved: polished.fillersRemoved,
            glossaryFixes: polished.glossaryFixes,
            language: settingsRef.current.language,
          });
          setStats(updated);
          if (settingsRef.current.autoCopy && finalCopy) {
            void copyText(finalCopy);
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          setNotice(`Local Whisper error: ${errMsg}`);
        } finally {
          setTranscribingWhisper(false);
          setWhisperProgress(null);
        }
      };

      void finalize();
      return;
    }

    // Path 2: Live Browser SpeechRecognition — flush any remaining interim phrase so words never drop!
    speechCtrlRef.current?.stop();
    speechCtrlRef.current = null;
    stopAudioMeter();
    setListening(false);

    const trailingInterim = interimTextRef.current.trim();
    interimTextRef.current = '';
    setInterimText('');

    const durMs = Math.max(500, performance.now() - sessionStartPerfRef.current);
    setComposedText((curr) => {
      let merged = curr.trim();
      if (trailingInterim) {
        const polished = polishDictatedText(trailingInterim, {
          removeFillers: settingsRef.current.removeFillers,
          glossary: settingsRef.current.glossary,
        });
        sessionFillersRef.current += polished.fillersRemoved;
        sessionGlossaryRef.current += polished.glossaryFixes;
        if (polished.text) {
          merged = merged ? `${merged} ${polished.text}` : polished.text;
        }
      }
      if (merged) {
        const updated = recordVoiceFlowSession(loadVoiceFlowStats(), {
          text: merged,
          durationMs: durMs,
          fillersRemoved: sessionFillersRef.current,
          glossaryFixes: sessionGlossaryRef.current,
          language: settingsRef.current.language,
        });
        setStats(updated);
        if (settingsRef.current.autoCopy) {
          void copyText(merged);
        }
      }
      return merged;
    });
  }, [composedText, copyText, stopAudioMeter]);

  const startListening = useCallback(() => {
    if (transcribingWhisper) return;
    setNotice(null);
    sessionStartPerfRef.current = performance.now();
    sessionFillersRef.current = 0;
    sessionGlossaryRef.current = 0;
    interimTextRef.current = '';
    setInterimText('');

    if (engineMode === 'whisper') {
      void startWhisperRecording();
      return;
    }

    // Live Chrome/Edge SpeechRecognition — DO NOT open a competing getUserMedia stream simultaneously!
    const ctrl = createLiveSpeechController({
      language: settingsRef.current.language,
      onInterim: (txt) => {
        interimTextRef.current = txt;
        setInterimText(txt);
      },
      onFinalPhrase: (phrase) => {
        interimTextRef.current = '';
        const polished = polishDictatedText(phrase, {
          removeFillers: settingsRef.current.removeFillers,
          glossary: settingsRef.current.glossary,
        });
        sessionFillersRef.current += polished.fillersRemoved;
        sessionGlossaryRef.current += polished.glossaryFixes;
        if (polished.text) {
          setComposedText((prev) => (prev.trim() ? `${prev.trim()} ${polished.text}` : polished.text));
          if (polished.fillersRemoved > 0 || polished.glossaryFixes > 0) {
            setLastSummary(
              `Cleaned ${polished.fillersRemoved} filler(s) · ${polished.glossaryFixes} glossary fix(es)`,
            );
          }
        }
      },
      onError: (msg) => {
        // Auto-fallback cleanly to Local Whisper if browser speech service reports network/service error!
        if (/network|service-not-allowed|unavailable/i.test(msg)) {
          speechCtrlRef.current?.stop();
          speechCtrlRef.current = null;
          stopAudioMeter();
          setEngineMode('whisper');
          setNotice('Switched to On-Device Local Whisper (works 100% offline)…');
          void startWhisperRecording();
          return;
        }
        setNotice(msg);
      },
      onStateChange: (active) => {
        setListening(active);
        if (!active) stopAudioMeter();
      },
    });

    speechCtrlRef.current = ctrl;
    if (ctrl.start()) {
      startSyntheticPulseMeter();
    } else {
      // Seamless automatic failover to Local Whisper
      setEngineMode('whisper');
      void startWhisperRecording();
    }
  }, [engineMode, startSyntheticPulseMeter, startWhisperRecording, stopAudioMeter, transcribingWhisper]);

  // Auto-start dictation when opened via Extension fallback pill (?autostart=1)
  const didAutoStartRef = useRef(false);
  useEffect(() => {
    if (autoStart && !didAutoStartRef.current) {
      didAutoStartRef.current = true;
      startListening();
    }
  }, [autoStart, startListening]);

  // Cleanly release mic on unmount & support Escape to close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      speechCtrlRef.current?.stop();
      if (whisperRecorderRef.current && whisperRecorderRef.current.state !== 'inactive') {
        try {
          whisperRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      stopAudioMeter();
    };
  }, [onClose, stopAudioMeter]);

  const handleManualPolish = () => {
    if (!composedText.trim()) return;
    const polished = polishDictatedText(composedText, {
      removeFillers: settings.removeFillers,
      glossary: settings.glossary,
    });
    setComposedText(polished.text);
    const updated = recordVoiceFlowSession(stats, {
      text: polished.text,
      durationMs: Math.max(1500, Math.round((polished.text.split(/\s+/).length / 145) * 60_000)),
      fillersRemoved: polished.fillersRemoved,
      glossaryFixes: polished.glossaryFixes,
      language: settings.language,
    });
    setStats(updated);
    const msg = `Polished: ${polished.fillersRemoved} filler(s) removed · ${polished.glossaryFixes} glossary fix(es)`;
    setLastSummary(msg);
    onNotify?.(msg);
  };

  const handleAddGlossary = () => {
    const clean = newGlossaryTerm.trim();
    if (!clean) return;
    if (settings.glossary.some((g) => g.toLowerCase() === clean.toLowerCase())) {
      setNewGlossaryTerm('');
      return;
    }
    updateSettings((prev) => ({
      ...prev,
      glossary: [...prev.glossary, clean],
    }));
    setNewGlossaryTerm('');
    onNotify?.(`Added "${clean}" to Custom Glossary`);
  };

  const glossaryPreview = useMemo(
    () =>
      polishDictatedText(glossaryTestInput, {
        removeFillers: settings.removeFillers,
        glossary: settings.glossary,
      }),
    [glossaryTestInput, settings.glossary, settings.removeFillers],
  );

  const metrics = useMemo(() => computeVoiceFlowMetrics(stats), [stats]);

  // Build 12-week (84-day) local heatmap grid
  const heatmapDays = useMemo(() => {
    const days: Array<{ key: string; words: number }> = [];
    const today = new Date();
    for (let offset = 83; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const key = d.toISOString().slice(0, 10);
      days.push({ key, words: stats.dailyWords[key] ?? 0 });
    }
    return days;
  }, [stats.dailyWords]);

  return (
    <div
      data-testid="voiceflow-studio-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-card flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/12 bg-[#11131b] text-zinc-100 shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/8 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ff5e3a] to-[#ff8c1a] shadow-[0_4px_16px_rgba(255,94,58,0.4)]">
              <Mic className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-white">VoiceFlow Dictation</h3>
              <p className="truncate text-[11px] text-zinc-400">
                Live speech &amp; offline Whisper · Custom Glossary
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {(
              [
                { id: 'dictate', label: 'Dictate', icon: <Mic className="h-3.5 w-3.5" /> },
                {
                  id: 'glossary',
                  label: `Glossary (${settings.glossary.length})`,
                  icon: <BookMarked className="h-3.5 w-3.5" />,
                },
                { id: 'insights', label: 'Insights', icon: <BarChart3 className="h-3.5 w-3.5" /> },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                data-voice-tab={t.id}
                onClick={() => setTab(t.id)}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                  tab === t.id
                    ? 'bg-white/14 text-white'
                    : 'text-zinc-400 hover:bg-white/6 hover:text-zinc-200'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}

            <button
              onClick={onClose}
              className="ml-1 rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'dictate' && (
            <div className="space-y-4">
              {/* Floating Reactive Audio Pill */}
              <div className="flex flex-col items-center rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.04] to-black/35 p-5">
                <div className="mb-3 flex items-center gap-3 rounded-full border border-white/15 bg-[#0b0d14] px-5 py-2.5 shadow-xl">
                  <span
                    className={`h-2.5 w-2.5 rounded-full transition ${
                      listening
                        ? 'animate-pulse bg-[#ff5e3a] shadow-[0_0_12px_#ff5e3a]'
                        : 'bg-zinc-600'
                    }`}
                  />
                  <div className="flex h-7 items-center gap-1">
                    {audioBars.map((lvl, idx) => (
                      <span
                        key={idx}
                        style={{ height: `${Math.round(lvl * 100)}%` }}
                        className={`w-1 rounded-full transition-all duration-75 ${
                          listening
                            ? 'bg-gradient-to-t from-[#ff5e3a] to-[#ffbe55]'
                            : 'bg-zinc-700'
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    data-testid="voiceflow-mic-toggle"
                    disabled={transcribingWhisper}
                    onClick={() => (listening ? stopListening() : startListening())}
                    className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold transition active:scale-95 disabled:opacity-60 ${
                      listening
                        ? 'bg-red-500 text-white shadow-[0_0_20px_rgba(239,68,68,0.45)]'
                        : 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] text-white shadow-[0_4px_16px_rgba(255,94,58,0.35)]'
                    }`}
                  >
                    {transcribingWhisper ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Transcribing…
                      </>
                    ) : listening ? (
                      <>
                        <MicOff className="h-3.5 w-3.5" /> Stop
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" /> Start Speaking
                      </>
                    )}
                  </button>
                </div>

                {/* Live Streaming Interim Bubble */}
                {interimText && (
                  <div className="mb-2 max-w-lg rounded-xl border border-[#ff7b54]/35 bg-[#ff5e3a]/10 px-3.5 py-1.5 text-center text-xs font-medium text-[#ffd0be]">
                    {interimText}…
                  </div>
                )}

                {whisperProgress !== null && (
                  <div className="mb-2.5 w-full max-w-sm">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        style={{ width: `${Math.max(6, Math.min(100, whisperProgress))}%` }}
                        className="h-full rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#14f195] transition-all duration-200"
                      />
                    </div>
                  </div>
                )}

                {/* Speech Engine, Language & Cleanup Controls */}
                <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] text-zinc-400">
                  <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/50 p-0.5">
                    <button
                      type="button"
                      disabled={listening || transcribingWhisper}
                      onClick={() => setEngineMode('live')}
                      className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                        engineMode === 'live'
                          ? 'bg-white/15 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Live Stream
                    </button>
                    <button
                      type="button"
                      disabled={listening || transcribingWhisper}
                      onClick={() => setEngineMode('whisper')}
                      className={`flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                        engineMode === 'whisper'
                          ? 'bg-[#14f195]/20 text-[#a7f3d0]'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Cpu className="h-3 w-3" />
                      Local Whisper
                    </button>
                  </div>

                  <select
                    value={settings.language}
                    onChange={(e) =>
                      updateSettings((prev) => ({ ...prev, language: e.target.value }))
                    }
                    className="rounded-lg border border-white/10 bg-black/50 px-2.5 py-1 text-xs text-zinc-200 outline-none"
                  >
                    {VOICEFLOW_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>

                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={settings.removeFillers}
                      onChange={(e) =>
                        updateSettings((prev) => ({ ...prev, removeFillers: e.target.checked }))
                      }
                      className="accent-[#ff5e3a]"
                    />
                    Auto-clean fillers (um, uh)
                  </label>

                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={settings.autoCopy}
                      onChange={(e) =>
                        updateSettings((prev) => ({ ...prev, autoCopy: e.target.checked }))
                      }
                      className="accent-[#14f195]"
                    />
                    Auto-copy on stop
                  </label>
                </div>
              </div>

              {notice && (
                <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                  {notice}
                </div>
              )}

              {/* Dictated Prompt / Script Composer */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-300">Prompt / Narration Output</span>
                  {lastSummary && (
                    <span className="font-mono text-[10px] text-[#14f195]">{lastSummary}</span>
                  )}
                </div>
                <textarea
                  data-testid="voiceflow-composer"
                  value={composedText}
                  onChange={(e) => setComposedText(e.target.value)}
                  rows={5}
                  placeholder="Click Start Speaking to dictate prompts or scripts — or paste rough notes and click Polish with Glossary…"
                  className="w-full rounded-2xl border border-white/10 bg-black/45 p-3.5 text-sm leading-relaxed text-white placeholder-zinc-500 outline-none focus:border-[#ff7b54]"
                />
              </div>

              {/* Action Row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    data-testid="voiceflow-polish-btn"
                    disabled={!composedText.trim()}
                    onClick={handleManualPolish}
                    className="flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/14 px-3.5 py-1.5 text-xs font-bold text-amber-200 transition active:scale-95 hover:bg-amber-400/22 disabled:opacity-40"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    Polish with Glossary
                  </button>
                  <button
                    disabled={!composedText}
                    onClick={() => {
                      setComposedText('');
                      setLastSummary(null);
                    }}
                    className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-400 hover:text-white disabled:opacity-35"
                  >
                    Clear
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {onSendToNotes && (
                    <button
                      data-testid="voiceflow-send-notes-btn"
                      disabled={!composedText.trim()}
                      onClick={() => {
                        onSendToNotes(composedText.trim());
                        onNotify?.('Sent dictated text to Speaker Notes Teleprompter');
                        onClose();
                      }}
                      className="flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Send to Notes
                    </button>
                  )}

                  <button
                    data-testid="voiceflow-copy-btn"
                    disabled={!composedText.trim()}
                    onClick={() => void copyText(composedText)}
                    className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-4 py-1.5 text-xs font-bold text-white shadow disabled:opacity-40"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied!' : 'Copy Text'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'glossary' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                <h4 className="text-xs font-bold text-white">Custom Vocabulary &amp; Brand Glossary</h4>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                  Add product names, frameworks, APIs, and teammate names. ScreenCraft automatically
                  repairs split words and near-miss pronunciations across both{' '}
                  <strong className="text-zinc-200">VoiceFlow Dictation</strong> and{' '}
                  <strong className="text-zinc-200">Video Captions / Script Editor</strong>.
                </p>

                <div className="mt-3 flex gap-2">
                  <input
                    data-testid="glossary-term-input"
                    value={newGlossaryTerm}
                    onChange={(e) => setNewGlossaryTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddGlossary();
                    }}
                    placeholder="Add custom spelling (e.g. Kubernetes, Supabase, Tailscale)…"
                    className="flex-1 rounded-xl border border-white/12 bg-black/55 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-[#14f195]"
                  />
                  <button
                    data-testid="glossary-add-btn"
                    onClick={handleAddGlossary}
                    className="flex items-center gap-1 rounded-xl bg-[#14f195] px-4 py-2 text-xs font-bold text-zinc-950 transition active:scale-95 hover:brightness-110"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {settings.glossary.map((term) => (
                    <span
                      key={term}
                      data-glossary-term={term}
                      className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/8 px-3 py-1 text-xs font-semibold text-zinc-100"
                    >
                      {term}
                      <button
                        onClick={() =>
                          updateSettings((prev) => ({
                            ...prev,
                            glossary: prev.glossary.filter((g) => g !== term),
                          }))
                        }
                        className="text-zinc-400 hover:text-red-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              {/* Interactive Live Tester */}
              <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                  <Sparkles className="h-3.5 w-3.5 text-[#ff8c1a]" />
                  Live Glossary &amp; Filler Preview
                </div>
                <input
                  value={glossaryTestInput}
                  onChange={(e) => setGlossaryTestInput(e.target.value)}
                  className="mb-2.5 w-full rounded-xl border border-white/10 bg-black/55 px-3 py-2 text-xs text-zinc-300 outline-none focus:border-[#ff7b54]"
                />
                <div className="rounded-xl border border-[#14f195]/30 bg-[#14f195]/10 px-3 py-2 text-xs font-semibold text-[#d1fae5]">
                  {glossaryPreview.text || '—'}
                </div>
              </div>
            </div>
          )}

          {tab === 'insights' && (
            <div className="space-y-4">
              {/* KPI Grid */}
              <div className="grid grid-cols-4 gap-2.5">
                <StatCard label="Words Spoken" value={stats.totalWords.toLocaleString()} accent="text-white" />
                <StatCard
                  label="Time Saved"
                  value={
                    metrics.timeSavedMinutes >= 60
                      ? `${Math.floor(metrics.timeSavedMinutes / 60)}h ${metrics.timeSavedMinutes % 60}m`
                      : `${metrics.timeSavedMinutes}m`
                  }
                  accent="text-[#14f195]"
                />
                <StatCard
                  label="Pace"
                  value={metrics.avgWpm > 0 ? `${metrics.avgWpm} wpm` : '—'}
                  accent="text-[#ff8c1a]"
                />
                <StatCard
                  label="Active Streak"
                  value={`${metrics.currentStreakDays}d`}
                  accent="text-sky-300"
                />
              </div>

              {/* 12-Week Local Activity Grid */}
              <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-200">
                    Last 12 Weeks (100% On-Device)
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    {stats.totalFillersRemoved} fillers cleaned · {stats.totalGlossaryFixes} glossary fixes
                  </span>
                </div>
                <div className="grid grid-cols-14 gap-1">
                  {heatmapDays.map((day) => {
                    const intensity =
                      day.words === 0
                        ? 'bg-white/6'
                        : day.words < 60
                          ? 'bg-[#ff5e3a]/35'
                          : day.words < 200
                            ? 'bg-[#ff5e3a]/65'
                            : 'bg-[#ff5e3a]';
                    return (
                      <div
                        key={day.key}
                        title={`${day.key}: ${day.words} words`}
                        className={`h-3.5 rounded-[3px] ${intensity}`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Recent Dictations History (Never lose a prompt!) */}
              <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-200">
                    Recent Dictations ({stats.history.length})
                  </span>
                  {stats.totalSessions > 0 && (
                    <button
                      onClick={() => {
                        setStats(clearVoiceFlowStats());
                        onNotify?.('Cleared local VoiceFlow insights');
                      }}
                      className="flex items-center gap-1 text-[11px] text-red-300 hover:text-red-200"
                    >
                      <Trash2 className="h-3 w-3" />
                      Reset
                    </button>
                  )}
                </div>

                {stats.history.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    No dictations yet. Speak or polish a prompt in the Dictate tab to see local pace
                    &amp; history here.
                  </p>
                ) : (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {stats.history.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-white/6 bg-white/[0.03] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 text-zinc-200">{item.text}</p>
                          <span className="mt-0.5 block font-mono text-[10px] text-zinc-500">
                            {item.wordCount} words · {item.wpm} wpm
                          </span>
                        </div>
                        <button
                          onClick={() => void copyText(item.text)}
                          className="shrink-0 rounded-lg border border-white/10 bg-white/6 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/12"
                        >
                          Copy
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const StatCard: React.FC<{ label: string; value: string; accent: string }> = ({
  label,
  value,
  accent,
}) => (
  <div className="rounded-2xl border border-white/10 bg-black/35 px-3 py-2.5">
    <div className="text-[10px] font-medium text-zinc-400">{label}</div>
    <div className={`mt-0.5 font-mono text-base font-extrabold ${accent}`}>{value}</div>
  </div>
);
