import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppWindow,
  Camera,
  CameraOff,
  CheckCircle2,
  CircleDot,
  Clock,
  Crop,
  FileText,
  Film,
  FolderOpen,
  Layers,
  Mic,
  MicOff,
  Monitor,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CaptureRegion,
  CaptureSource,
  CropRegion,
  LoadedProject,
  OverlayCommand,
  OverlayState,
  ProjectSummary,
  ScreenPermissionStatus,
  TelemetryData,
  TranscriptWord,
} from '@shared/types';
import { createSyntheticDemoProject } from '@/engine/demoProject';
import {
  consumeStoredExtensionRecording,
  createExtensionTelemetrySession,
  parseExtensionLaunchContext,
  type ExtensionTelemetrySession,
} from '@/engine/extensionBridge';
import {
  appendRecoveryChunk,
  beginRecoverySession,
  checkStorageHeadroom,
  clearRecoverySession,
  getPendingRecoverySession,
  type RecoveredRecording,
} from '@/engine/recoveryStore';
import { enrichTranscriptWithFillersAndPauses } from '@/engine/transcriptEngine';
import {
  createLiveSpeechController,
  loadVoiceFlowSettings,
  phraseToTimedTranscriptWords,
} from '@/engine/voiceFlowEngine';
import { OverlayPill } from './OverlayHUD';
import { RegionSelectorCanvas } from './RegionSelector';
import { ScreenshotStudio } from './ScreenshotStudio';
import { VoiceFlowStudio } from './VoiceFlowStudio';
import { WorkflowHeader } from './WorkflowHeader';

interface RecorderViewProps {
  onOpenProject: (project: LoadedProject) => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

const RECORDER_PREFS_KEY = 'screencraft_recorder_prefs_v1';

function readRecorderPrefs(): {
  micEnabled: boolean;
  systemAudioEnabled: boolean;
  countdownEnabled: boolean;
  micDeviceId: string;
  camDeviceId: string;
} {
  const defaults = {
    micEnabled: true,
    systemAudioEnabled: false,
    countdownEnabled: true,
    micDeviceId: '',
    camDeviceId: '',
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(RECORDER_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<typeof defaults>;
    return {
      micEnabled: parsed.micEnabled ?? defaults.micEnabled,
      systemAudioEnabled: parsed.systemAudioEnabled ?? defaults.systemAudioEnabled,
      countdownEnabled: parsed.countdownEnabled ?? defaults.countdownEnabled,
      micDeviceId: typeof parsed.micDeviceId === 'string' ? parsed.micDeviceId : '',
      camDeviceId: typeof parsed.camDeviceId === 'string' ? parsed.camDeviceId : '',
    };
  } catch {
    return defaults;
  }
}

async function probeImportedDurationMs(url: string): Promise<{ durationMs: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.playsInline = true;
    const finish = () => {
      const dur = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 10;
      const res = {
        durationMs: Math.max(1000, Math.round(dur * 1000)),
        width: probe.videoWidth || 1920,
        height: probe.videoHeight || 1080,
      };
      probe.onloadedmetadata = null;
      probe.ondurationchange = null;
      probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      resolve(res);
    };
    const timer = setTimeout(finish, 3500);
    probe.onerror = () => {
      clearTimeout(timer);
      finish();
    };
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        clearTimeout(timer);
        finish();
      } else {
        probe.ondurationchange = () => {
          if (Number.isFinite(probe.duration) && probe.duration > 0) {
            clearTimeout(timer);
            finish();
          }
        };
        try {
          probe.currentTime = 1e7;
        } catch {
          clearTimeout(timer);
          finish();
        }
      }
    };
    probe.src = url;
  });
}

export const RecorderView: React.FC<RecorderViewProps> = ({ onOpenProject }) => {
  const isElectron = Boolean(window.electronAPI);
  const initialPrefs = useRef(readRecorderPrefs()).current;
  const extCtx = useRef(parseExtensionLaunchContext()).current;

  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [captureMode, setCaptureMode] = useState<'screen' | 'window' | 'region' | 'camera'>(
    extCtx.mode === 'camera' ? 'camera' : 'screen',
  );
  const [customRegion, setCustomRegion] = useState<CaptureRegion | null>(null);
  const [browserRegionModalOpen, setBrowserRegionModalOpen] = useState(false);
  const [loadingSources, setLoadingSources] = useState(false);
  const [screenPermission, setScreenPermission] = useState<ScreenPermissionStatus>('granted');
  const [appIsPackaged, setAppIsPackaged] = useState(false);
  const [appBundlePath, setAppBundlePath] = useState('');
  const [isRunningFromDmg, setIsRunningFromDmg] = useState(false);
  const [isInApplicationsFolder, setIsInApplicationsFolder] = useState(true);
  const [movingToApps, setMovingToApps] = useState(false);
  const [nativePickerAvailable, setNativePickerAvailable] = useState(false);

  const [micEnabled, setMicEnabled] = useState(extCtx.mic ?? initialPrefs.micEnabled);
  const [systemAudioEnabled, setSystemAudioEnabled] = useState(
    extCtx.sysAudio ?? initialPrefs.systemAudioEnabled,
  );
  const [webcamEnabled, setWebcamEnabled] = useState(false);
  const [countdownEnabled, setCountdownEnabled] = useState(
    extCtx.countdown ?? initialPrefs.countdownEnabled,
  );
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [camDevices, setCamDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>(initialPrefs.micDeviceId);
  const [selectedCamId, setSelectedCamId] = useState<string>(initialPrefs.camDeviceId);
  const [hydratingExtRecording, setHydratingExtRecording] = useState<boolean>(
    Boolean(extCtx.isExtension && extCtx.recordingId && !isElectron),
  );
  const [previewOverlayOpen, setPreviewOverlayOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [accessibility, setAccessibility] = useState<{ granted: boolean; platform: string } | null>(
    null,
  );
  const [projects, setProjects] = useState<ProjectSummary[]>([]);

  const [overlayState, setOverlayState] = useState<OverlayState | null>(null);
  const [micPreviewLevel, setMicPreviewLevel] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [screenshotOpen, setScreenshotOpen] = useState(false);
  const [voiceFlowOpen, setVoiceFlowOpen] = useState(false);
  const [voiceFlowAutoStart, setVoiceFlowAutoStart] = useState(false);
  const [liveScriptEnabled, setLiveScriptEnabled] = useState(false);
  const [screenshotSeed, setScreenshotSeed] = useState<string | null>(null);
  const [pendingRecovery, setPendingRecovery] = useState<RecoveredRecording | null>(null);
  const [lowStorageWarning, setLowStorageWarning] = useState<string | null>(null);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [teleprompterText, setTeleprompterText] = useState(
    '1. Welcome viewers & state the problem in 5 seconds.\n2. Click through the key workflow slowly so Auto-Zoom lands cleanly.\n3. Highlight key metrics, blur sensitive fields, and wrap with a CTA.',
  );
  const recoverySessionIdRef = useRef<string | null>(null);
  const recoverySeqRef = useRef<number>(0);
  const liveSpeechRef = useRef<ReturnType<typeof createLiveSpeechController> | null>(null);
  const liveTranscriptRef = useRef<TranscriptWord[]>([]);

  const screenRecorderRef = useRef<MediaRecorder | null>(null);
  const webcamRecorderRef = useRef<MediaRecorder | null>(null);
  const screenChunksRef = useRef<Blob[]>([]);
  const webcamChunksRef = useRef<Blob[]>([]);
  const activeStreamsRef = useRef<MediaStream[]>([]);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const recordStartPerfRef = useRef<number>(0);
  const pausedDurationRef = useRef<number>(0);
  const pauseStartedPerfRef = useRef<number | null>(null);
  const isPausedRef = useRef<boolean>(false);
  const isRecordingRef = useRef<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const telemetryTickRef = useRef<{ totalPoints: number; clickCount: number; lastClickMs?: number }>({
    totalPoints: 0,
    clickCount: 0,
  });
  const micLevelRef = useRef<number>(0);
  const micEnabledRef = useRef<boolean>(micEnabled);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const webcamPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenPumpVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewWebcamStreamRef = useRef<MediaStream | null>(null);
  const previewMicStreamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourcesCountRef = useRef<number>(0);
  const extTelemetryRef = useRef<ExtensionTelemetrySession | null>(null);
  const handleOverlayCommandRef = useRef<(cmd: OverlayCommand) => void>(() => {});
  const countdownDoneRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!extCtx.isExtension || window.electronAPI) return undefined;
    const session = createExtensionTelemetrySession(
      extCtx.targetTabId,
      (tick) => {
        telemetryTickRef.current = tick;
      },
      (cmd, payload) => {
        if (cmd === 'toggle-mic' && typeof payload?.enabled === 'boolean') {
          micEnabledRef.current = payload.enabled;
          setMicEnabled(payload.enabled);
          if (micTrackRef.current) micTrackRef.current.enabled = payload.enabled;
          return;
        }
        handleOverlayCommandRef.current(cmd);
      },
      () => {
        countdownDoneRef.current?.();
      },
    );
    extTelemetryRef.current = session;
    return () => {
      session.dispose();
      extTelemetryRef.current = null;
    };
  }, [extCtx.isExtension, extCtx.targetTabId]);

  // Auto-open completed 1-click extension tab recording stored in local IndexedDB
  useEffect(() => {
    if (!extCtx.isExtension || !extCtx.recordingId || window.electronAPI) return undefined;
    let cancelled = false;
    setHydratingExtRecording(true);
    consumeStoredExtensionRecording(extCtx.recordingId)
      .then((loaded) => {
        if (cancelled) return;
        if (loaded) {
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('recordingId');
            window.history.replaceState({}, '', url.toString());
          } catch {
            // Ignore URL rewrite errors
          }
          onOpenProject(loaded);
        } else {
          setHydratingExtRecording(false);
          setWarning('Previous tab capture was already opened or cleared. Start a new recording anytime.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setHydratingExtRecording(false);
        setError(err instanceof Error ? err.message : 'Unable to load extension recording.');
      });
    return () => {
      cancelled = true;
    };
  }, [extCtx.isExtension, extCtx.recordingId, onOpenProject]);

  // Enumerate local microphone & camera devices for clean picker dropdowns
  const refreshMediaDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
      const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
      setMicDevices(mics);
      setCamDevices(cams);
      setSelectedMicId((curr) => (curr && mics.some((m) => m.deviceId === curr) ? curr : ''));
      setSelectedCamId((curr) => (curr && cams.some((c) => c.deviceId === curr) ? curr : ''));
    } catch {
      // Ignore device enumeration errors
    }
  }, []);

  useEffect(() => {
    void refreshMediaDevices();
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return undefined;
    const onChange = () => void refreshMediaDevices();
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, [refreshMediaDevices]);

  useEffect(() => {
    micEnabledRef.current = micEnabled;
    try {
      window.localStorage.setItem(
        RECORDER_PREFS_KEY,
        JSON.stringify({
          micEnabled,
          systemAudioEnabled,
          countdownEnabled,
          micDeviceId: selectedMicId,
          camDeviceId: selectedCamId,
        }),
      );
    } catch {
      // Ignore storage failures
    }
  }, [micEnabled, systemAudioEnabled, countdownEnabled, selectedMicId, selectedCamId]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  }, []);

  const refreshSources = useCallback(async (options?: { silent?: boolean }) => {
    if (!window.electronAPI) return;
    const silent = options?.silent ?? false;
    if (!silent) {
      setLoadingSources(true);
      setError(null);
    }
    try {
      const result = await window.electronAPI.getCaptureSources();
      sourcesCountRef.current = result.sources.length;
      setSources(result.sources);
      setScreenPermission(result.screenPermission);
      setAppIsPackaged(Boolean(result.appIsPackaged));
      setNativePickerAvailable(result.nativePickerAvailable);
      // Functional update keeps this callback stable (no selectedSourceId dependency),
      // and clears any stale selection when sources become empty.
      setSelectedSourceId((current) => {
        if (result.sources.length === 0) return '';
        return result.sources.some((s) => s.id === current) ? current : result.sources[0].id;
      });
      if (
        !silent &&
        result.error &&
        result.sources.length === 0 &&
        result.screenPermission === 'granted'
      ) {
        setError(result.error);
      }
    } catch (err) {
      if (!silent) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to enumerate screens. Check macOS Screen Recording permission.',
        );
      }
    } finally {
      if (!silent) setLoadingSources(false);
    }
  }, []);

  // Pure, non-prompting permission & install-location check (NEVER calls desktopCapturer.getSources!)
  const refreshPermissions = useCallback(async (): Promise<{
    screenPermission: ScreenPermissionStatus;
    accessibilityGranted: boolean;
  } | null> => {
    if (!window.electronAPI) return null;
    try {
      if (typeof window.electronAPI.getPermissionsStatus === 'function') {
        const status = await window.electronAPI.getPermissionsStatus();
        setScreenPermission(status.screenPermission);
        setAccessibility({ granted: status.accessibilityGranted, platform: status.platform });
        setAppIsPackaged(status.appIsPackaged);
        setAppBundlePath(status.appBundlePath);
        setIsRunningFromDmg(status.isRunningFromDmg);
        setIsInApplicationsFolder(status.isInApplicationsFolder);
        setNativePickerAvailable(status.platform === 'darwin');
        return {
          screenPermission: status.screenPermission,
          accessibilityGranted: status.accessibilityGranted,
        };
      }
      const acc = await window.electronAPI.getAccessibilityStatus();
      setAccessibility(acc);
      return null;
    } catch {
      return null;
    }
  }, []);

  const refreshPermissionsAndSources = useCallback(
    async (options?: { silent?: boolean }) => {
      const status = await refreshPermissions();
      if (!status || status.screenPermission === 'granted') {
        await refreshSources(options);
      } else {
        sourcesCountRef.current = 0;
        setSources([]);
        setSelectedSourceId('');
      }
    },
    [refreshPermissions, refreshSources],
  );

  const handleMoveToApplications = useCallback(async () => {
    if (!window.electronAPI?.moveToApplications) return;
    setMovingToApps(true);
    setError(null);
    try {
      const res = await window.electronAPI.moveToApplications();
      if (!res.moved) {
        setMovingToApps(false);
        if (res.error) setError(res.error);
      }
    } catch (err) {
      setMovingToApps(false);
      setError(
        err instanceof Error ? err.message : 'Unable to move ScreenCraft to /Applications.',
      );
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    if (!window.electronAPI) return;
    try {
      const list = await window.electronAPI.listProjects();
      setProjects(list);
    } catch {
      // Ignore storage list error
    }
  }, []);

  // Live webcam preview bubble before recording
  useEffect(() => {
    let active = true;
    if (!webcamEnabled || overlayState) {
      previewWebcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      previewWebcamStreamRef.current = null;
      return;
    }

    navigator.mediaDevices
      ?.getUserMedia({
        video: {
          width: 480,
          height: 480,
          frameRate: 30,
          ...(selectedCamId ? { deviceId: { ideal: selectedCamId } } : {}),
        },
        audio: false,
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        previewWebcamStreamRef.current = stream;
        if (webcamPreviewVideoRef.current) {
          webcamPreviewVideoRef.current.srcObject = stream;
        }
        void refreshMediaDevices();
      })
      .catch(() => {
        if (active) setWarning('Camera preview unavailable — check Camera permission.');
      });

    return () => {
      active = false;
      previewWebcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      previewWebcamStreamRef.current = null;
    };
  }, [webcamEnabled, overlayState, selectedCamId, refreshMediaDevices]);

  // Live mic level meter preview before recording (and during recording)
  const attachMicMeter = useCallback((stream: MediaStream) => {
    try {
      audioCtxRef.current?.close().catch(() => {});
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      let rafId = 0;
      const sample = () => {
        if (ctx.state === 'closed') return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const level = Math.min(1, rms * 4.5);
        micLevelRef.current = level;
        setMicPreviewLevel(level);
        rafId = requestAnimationFrame(sample);
      };
      rafId = requestAnimationFrame(sample);
      return () => {
        cancelAnimationFrame(rafId);
        ctx.close().catch(() => {});
      };
    } catch {
      return () => {};
    }
  }, []);

  // Release preview & active media hardware immediately on window/tab close or background hide
  useEffect(() => {
    const releasePreviewHardware = () => {
      previewWebcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      previewWebcamStreamRef.current = null;
      previewMicStreamRef.current?.getTracks().forEach((t) => t.stop());
      previewMicStreamRef.current = null;
      if (!isRecordingRef.current) {
        audioCtxRef.current?.close().catch(() => {});
        audioCtxRef.current = null;
        setMicPreviewLevel(0);
      }
    };
    const releaseAllOnExit = () => {
      releasePreviewHardware();
      for (const s of activeStreamsRef.current) {
        s.getTracks().forEach((t) => t.stop());
      }
      activeStreamsRef.current = [];
      micTrackRef.current?.stop();
      micTrackRef.current = null;
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && !isRecordingRef.current) {
        releasePreviewHardware();
      }
    };
    window.addEventListener('pagehide', releaseAllOnExit);
    window.addEventListener('beforeunload', releaseAllOnExit);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', releaseAllOnExit);
      window.removeEventListener('beforeunload', releaseAllOnExit);
      document.removeEventListener('visibilitychange', onVisibility);
      releaseAllOnExit();
    };
  }, []);

  // Only open a live preview mic stream when the user actively enables Mic (never grab OS mic silently on initial page load!)
  const micTouchedByUserRef = useRef(false);

  useEffect(() => {
    let active = true;
    let stopMeter = () => {};

    if (!micEnabled || overlayState || !micTouchedByUserRef.current) {
      previewMicStreamRef.current?.getTracks().forEach((t) => t.stop());
      previewMicStreamRef.current = null;
      setMicPreviewLevel(0);
      return;
    }

    navigator.mediaDevices
      ?.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          ...(selectedMicId ? { deviceId: { ideal: selectedMicId } } : {}),
        },
        video: false,
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        previewMicStreamRef.current = stream;
        stopMeter = attachMicMeter(stream);
        void refreshMediaDevices();
      })
      .catch(() => {
        // Silent if mic denied during preview
      });

    return () => {
      active = false;
      stopMeter();
      previewMicStreamRef.current?.getTracks().forEach((t) => t.stop());
      previewMicStreamRef.current = null;
    };
  }, [micEnabled, overlayState, attachMicMeter, selectedMicId, refreshMediaDevices]);

  useEffect(() => {
    void refreshPermissionsAndSources();
    void refreshProjects();

    // Check crash-safe recovery store & available storage headroom
    void getPendingRecoverySession().then((rec) => {
      if (rec) setPendingRecovery(rec);
    });
    void checkStorageHeadroom().then((res) => {
      if (res.lowSpace) {
        setLowStorageWarning(
          `Low available storage (${res.availableGb.toFixed(2)} GB free). Free up space before recording long takes.`,
        );
      }
    });

    // Check if launched directly into Screenshot Markup mode from Chrome Extension
    try {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get('mode') === 'voiceflow') {
        setVoiceFlowAutoStart(qs.get('autostart') === '1');
        setVoiceFlowOpen(true);
      } else if (qs.get('mode') === 'screenshot') {
        const extChrome = (window as unknown as { chrome?: { storage?: { local?: { get: (k: string, cb: (r: Record<string, string>) => void) => void; remove: (k: string) => void } } } }).chrome;
        if (extChrome?.storage?.local) {
          extChrome.storage.local.get('sc_pending_screenshot', (res) => {
            if (res?.sc_pending_screenshot) {
              setScreenshotSeed(res.sc_pending_screenshot);
              extChrome.storage?.local?.remove('sc_pending_screenshot');
            }
            setScreenshotOpen(true);
          });
        } else {
          const stored = sessionStorage.getItem('screencraft_pending_screenshot');
          if (stored) {
            setScreenshotSeed(stored);
            sessionStorage.removeItem('screencraft_pending_screenshot');
          }
          setScreenshotOpen(true);
        }
      }
    } catch {
      // Ignore query errors
    }

    if (!window.electronAPI) return undefined;

    const unsubTick = window.electronAPI.onTelemetryTick((tick) => {
      telemetryTickRef.current = tick;
    });
    const unsubCmd = window.electronAPI.onOverlayCommand((cmd) => {
      handleOverlayCommandRef.current(cmd);
    });
    const unsubGlobal = window.electronAPI.onGlobalAction?.((action) => {
      if (action === 'screenshot') {
        void window.electronAPI?.captureDesktopScreenshot?.().then((shot) => {
          setScreenshotSeed(shot?.dataUrl ?? null);
          setScreenshotOpen(true);
        });
      } else if (action === 'voiceflow') {
        setVoiceFlowOpen(true);
      }
    });
    return () => {
      unsubTick();
      unsubCmd();
      unsubGlobal?.();
    };
  }, [refreshPermissionsAndSources, refreshProjects]);

  const installLocationBannerVisible =
    isElectron && appIsPackaged && (isRunningFromDmg || !isInApplicationsFolder);
  const screenBannerVisible = isElectron && screenPermission !== 'granted';
  const accessibilityBannerVisible = Boolean(
    accessibility && !accessibility.granted && accessibility.platform === 'darwin',
  );
  const permissionBannerVisible = screenBannerVisible || accessibilityBannerVisible;

  // Lightweight, non-prompting permission re-check on focus & while a banner is shown.
  // Never calls desktopCapturer.getSources() in a loop (prevents macOS TCC dialog spam
  // and unnecessary WindowServer thumbnail captures).
  useEffect(() => {
    if (!window.electronAPI || overlayState) return undefined;
    const syncPermissions = async () => {
      const status = await refreshPermissions();
      if (status?.screenPermission === 'granted' && sourcesCountRef.current === 0) {
        await refreshSources({ silent: true });
      }
    };
    const onFocus = () => void syncPermissions();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncPermissions();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const pollId = permissionBannerVisible
      ? setInterval(() => {
          if (document.visibilityState === 'visible') void syncPermissions();
        }, 2000)
      : null;
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      if (pollId) clearInterval(pollId);
    };
  }, [permissionBannerVisible, overlayState, refreshPermissions, refreshSources]);

  const handleSelectCustomRegion = useCallback(async () => {
    if (window.electronAPI) {
      const activeScreen = sources.find((s) => s.id === selectedSourceId && s.kind === 'screen');
      const picked = await window.electronAPI.selectCaptureRegion(activeScreen?.displayId);
      if (picked) {
        setCustomRegion(picked);
        setCaptureMode('region');
        // Auto-select matching display source if available
        const matchingScreen = sources.find(
          (s) => s.kind === 'screen' && String(s.displayId) === String(picked.displayId),
        );
        if (matchingScreen) {
          setSelectedSourceId(matchingScreen.id);
        }
        showToast(`Selected custom area (${picked.pxWidth} × ${picked.pxHeight})`);
      }
    } else {
      setBrowserRegionModalOpen(true);
    }
  }, [selectedSourceId, showToast, sources]);
  const cleanupStreams = useCallback(() => {
    for (const stream of activeStreamsRef.current) {
      stream.getTracks().forEach((t) => t.stop());
    }
    activeStreamsRef.current = [];
    micTrackRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    if (screenPumpVideoRef.current) {
      screenPumpVideoRef.current.srcObject = null;
    }
  }, []);

  const stopRecorderPromise = (rec: MediaRecorder | null): Promise<void> => {
    if (!rec || rec.state === 'inactive') return Promise.resolve();
    return new Promise((resolve) => {
      rec.onstop = () => resolve();
      rec.stop();
    });
  };

  const pushOverlayState = useCallback((next: OverlayState) => {
    setOverlayState(next);
    window.electronAPI?.updateOverlayState(next);
  }, []);

  const discardRecording = useCallback(async () => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    isRecordingRef.current = false;
    isPausedRef.current = false;

    liveSpeechRef.current?.stop();
    liveSpeechRef.current = null;
    liveTranscriptRef.current = [];

    try {
      await Promise.all([
        stopRecorderPromise(screenRecorderRef.current),
        stopRecorderPromise(webcamRecorderRef.current),
      ]);
      if (window.electronAPI) {
        await window.electronAPI.stopTelemetry();
        await window.electronAPI.hideOverlay({ restoreMainWindow: true });
      } else if (extTelemetryRef.current) {
        extTelemetryRef.current.stop(0);
      }
    } finally {
      cleanupStreams();
      setOverlayState(null);
      if (recoverySessionIdRef.current) {
        void clearRecoverySession(recoverySessionIdRef.current);
        recoverySessionIdRef.current = null;
      }
      showToast('Recording discarded');
    }
  }, [cleanupStreams, showToast]);

  const finishRecording = useCallback(async () => {
    if (!isRecordingRef.current) return;
    setSaving(true);
    isRecordingRef.current = false;
    isPausedRef.current = false;

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    liveSpeechRef.current?.stop();
    liveSpeechRef.current = null;
    const capturedTranscript =
      liveTranscriptRef.current.length > 0
        ? enrichTranscriptWithFillersAndPauses(liveTranscriptRef.current)
        : undefined;
    liveTranscriptRef.current = [];

    try {
      const elapsed = Math.max(
        500,
        Math.round(performance.now() - recordStartPerfRef.current - pausedDurationRef.current),
      );
      const activeCrop: CropRegion | undefined =
        captureMode === 'region' && customRegion
          ? {
              x: customRegion.x,
              y: customRegion.y,
              width: customRegion.width,
              height: customRegion.height,
            }
          : undefined;

      const telemetryPromise: Promise<TelemetryData> = window.electronAPI
        ? window.electronAPI.stopTelemetry()
        : extTelemetryRef.current
          ? Promise.resolve(extTelemetryRef.current.stop(elapsed, activeCrop))
          : Promise.resolve({
              fps: 60,
              durationMs: elapsed,
              display: { width: window.screen.width, height: window.screen.height, scaleFactor: 1 },
              cropRegion: activeCrop,
              events: [],
            });

      await Promise.all([
        stopRecorderPromise(screenRecorderRef.current),
        stopRecorderPromise(webcamRecorderRef.current),
      ]);

      const telemetry = await telemetryPromise;
      if (!telemetry.durationMs || telemetry.durationMs < 200) {
        telemetry.durationMs = elapsed;
      }
      if (activeCrop && !telemetry.cropRegion) {
        telemetry.cropRegion = activeCrop;
      }

      if (window.electronAPI) {
        await window.electronAPI.hideOverlay({ restoreMainWindow: true });
      }
      cleanupStreams();
      setOverlayState(null);
      if (recoverySessionIdRef.current) {
        void clearRecoverySession(recoverySessionIdRef.current);
        recoverySessionIdRef.current = null;
      }

      const screenBlob = new Blob(screenChunksRef.current, { type: 'video/webm' });
      const targetApp = appIsPackaged ? 'ScreenCraft' : 'your Terminal / IDE';
      if (screenBlob.size === 0) {
        throw new Error(
          `Recorded video was empty. Ensure macOS Screen Recording permission is granted for ${targetApp} and try again.`,
        );
      }
      const webcamBlob =
        webcamChunksRef.current.length > 0
          ? new Blob(webcamChunksRef.current, { type: 'video/webm' })
          : null;

      const defaultName = `Capture ${new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })}`;

      const instantScreenBlobUrl = URL.createObjectURL(screenBlob);
      const instantWebcamBlobUrl = webcamBlob ? URL.createObjectURL(webcamBlob) : undefined;

      // Verify the recorded blob actually contains a decodable video track before saving
      const verifiedDims = await new Promise<{ w: number; h: number }>((resolve) => {
        const probe = document.createElement('video');
        probe.muted = true;
        probe.preload = 'metadata';
        probe.src = instantScreenBlobUrl;
        const done = () => resolve({ w: probe.videoWidth, h: probe.videoHeight });
        probe.onloadedmetadata = done;
        probe.onerror = () => resolve({ w: 0, h: 0 });
        setTimeout(done, 1500);
      });
      if (verifiedDims.w === 0 || verifiedDims.h === 0) {
        URL.revokeObjectURL(instantScreenBlobUrl);
        if (instantWebcamBlobUrl) URL.revokeObjectURL(instantWebcamBlobUrl);
        const restartHint = appIsPackaged ? 'Quit & Relaunch ScreenCraft' : 'restart your terminal';
        throw new Error(
          `Recorded stream contained audio only (0 video frames). Please enable Screen & System Audio Recording for ${targetApp} in System Settings, ${restartHint}, and try again.`,
        );
      }

      if (window.electronAPI) {
        const screenBuffer = await screenBlob.arrayBuffer();
        const webcamBuffer = webcamBlob ? await webcamBlob.arrayBuffer() : undefined;
        const saved = await window.electronAPI.saveRecording({
          name: defaultName,
          screenBuffer,
          webcamBuffer,
          telemetry,
        });
        await refreshProjects();
        // Use the instant in-memory Blob URL for the active session while disk copy stays persisted
        onOpenProject({
          ...saved,
          screenVideoUrl: instantScreenBlobUrl,
          webcamVideoUrl: instantWebcamBlobUrl,
          transcript: capturedTranscript,
          autoTranscribe: liveScriptEnabled && (!capturedTranscript || capturedTranscript.length === 0),
        });
      } else {
        onOpenProject({
          id: `local_${Date.now()}`,
          name: defaultName,
          createdAt: new Date().toISOString(),
          dirPath: '',
          screenVideoUrl: instantScreenBlobUrl,
          webcamVideoUrl: instantWebcamBlobUrl,
          telemetry,
          transcript: capturedTranscript,
          autoTranscribe: liveScriptEnabled && (!capturedTranscript || capturedTranscript.length === 0),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to finalize recording.');
      if (window.electronAPI) {
        await window.electronAPI.hideOverlay({ restoreMainWindow: true });
      }
      setOverlayState(null);
    } finally {
      setSaving(false);
    }
  }, [appIsPackaged, captureMode, cleanupStreams, customRegion, onOpenProject, refreshProjects]);

  const startCapturePipeline = useCallback(async () => {
    setError(null);
    setWarning(null);
    setPreviewOverlayOpen(false);
    screenChunksRef.current = [];
    webcamChunksRef.current = [];
    pausedDurationRef.current = 0;
    pauseStartedPerfRef.current = null;
    isPausedRef.current = false;
    telemetryTickRef.current = { totalPoints: 0, clickCount: 0 };

    // Stop preview streams cleanly before opening recording streams
    previewWebcamStreamRef.current?.getTracks().forEach((t) => t.stop());
    previewWebcamStreamRef.current = null;
    previewMicStreamRef.current?.getTracks().forEach((t) => t.stop());
    previewMicStreamRef.current = null;

    try {
      // 1. Acquire capture stream FIRST (standard Screen Studio flow: picker -> countdown -> record!)
      let screenStream: MediaStream;
      const activeCrop: CropRegion | undefined =
        captureMode === 'region' && customRegion
          ? {
              x: customRegion.x,
              y: customRegion.y,
              width: customRegion.width,
              height: customRegion.height,
            }
          : undefined;

      const selectedSource =
        captureMode === 'region' && customRegion
          ? (sources.find(
              (s) => s.kind === 'screen' && String(s.displayId) === String(customRegion.displayId),
            ) ?? sources.find((s) => s.kind === 'screen'))
          : sources.find((s) => s.id === selectedSourceId);

      if (captureMode === 'camera') {
        screenStream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
            ...(selectedCamId ? { deviceId: { ideal: selectedCamId } } : {}),
          },
          audio: false,
        });
      } else if (window.electronAPI && selectedSource) {
        const constraints = {
          audio: systemAudioEnabled
            ? ({
                mandatory: {
                  chromeMediaSource: 'desktop',
                  chromeMediaSourceId: selectedSource.id,
                },
              } as unknown as MediaTrackConstraints)
            : false,
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: selectedSource.id,
              maxFrameRate: 60,
            },
          } as unknown as MediaTrackConstraints,
        };
        screenStream = await navigator.mediaDevices.getUserMedia(constraints);
      } else {
        // Pass `video: true` without strict frameRate so macOS ScreenCaptureKit ProMotion/Retina
        // streams start immediately without constraint stalls. In browsers/extensions, attach
        // CaptureController + focus-captured-surface so Chrome/Edge immediately navigates to the
        // picked Tab or OS Window the moment the user clicks Share!
        const CaptureCtrlCtor = (
          window as unknown as {
            CaptureController?: new () => {
              setFocusBehavior?: (b: 'focus-captured-surface' | 'no-focus-change') => void;
            };
          }
        ).CaptureController;
        const captureController =
          !window.electronAPI && CaptureCtrlCtor ? new CaptureCtrlCtor() : undefined;

        const displayOpts = {
          video: true,
          audio: systemAudioEnabled,
          ...(!window.electronAPI
            ? {
                selfBrowserSurface: 'exclude',
                surfaceSwitching: 'include',
                ...(captureController ? { controller: captureController } : {}),
              }
            : {}),
        } as DisplayMediaStreamOptions;

        screenStream = await navigator.mediaDevices.getDisplayMedia(displayOpts);
        // MUST be called synchronously right after getDisplayMedia resolves per W3C spec!
        try {
          captureController?.setFocusBehavior?.('focus-captured-surface');
        } catch {
          // Ignore on surfaces/browsers where setFocusBehavior is unsupported
        }
      }
      activeStreamsRef.current.push(screenStream);

      // Automatically stop recording if user stops sharing from macOS menu bar
      const primaryVideoTrack = screenStream.getVideoTracks()[0];
      const primaryTrackSettings = primaryVideoTrack?.getSettings?.() as
        | (MediaTrackSettings & { displaySurface?: 'browser' | 'window' | 'monitor' })
        | undefined;
      const capturedSurface = primaryTrackSettings?.displaySurface;
      const capturedTrackLabel = primaryVideoTrack?.label || '';
      const shouldFocusCapturedTab =
        !window.electronAPI &&
        capturedSurface !== 'window' &&
        capturedSurface !== 'monitor';
      if (primaryVideoTrack) {
        primaryVideoTrack.onended = () => {
          if (isRecordingRef.current) {
            void finishRecording();
          }
        };
      }

      // Attach microphone audio into a fresh combined MediaStream (NEVER mutate getDisplayMedia stream in-place!)
      const extraAudioTracks: MediaStreamTrack[] = [];
      if (micEnabled) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              ...(selectedMicId ? { deviceId: { ideal: selectedMicId } } : {}),
            },
            video: false,
          });
          activeStreamsRef.current.push(micStream);
          const track = micStream.getAudioTracks()[0];
          if (track) {
            micTrackRef.current = track;
            extraAudioTracks.push(track);
          }
          attachMicMeter(micStream);
        } catch {
          setWarning('Microphone access unavailable — recording without voiceover.');
        }
      }

      // Optional separate webcam PiP track (skip duplicate camera when already in Camera-Only mode)
      let webcamStream: MediaStream | null = null;
      if (webcamEnabled && captureMode !== 'camera') {
        try {
          webcamStream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: 720,
              height: 720,
              frameRate: 30,
              ...(selectedCamId ? { deviceId: { ideal: selectedCamId } } : {}),
            },
            audio: false,
          });
          activeStreamsRef.current.push(webcamStream);
        } catch {
          setWarning('Webcam access unavailable — continuing without webcam bubble.');
        }
      }

      // 2. Attach live offscreen <video> consumer to ONLY the video tracks BEFORE stepping Studio window aside,
      // and verify macOS is actually delivering real non-black video frames.
      const videoOnlyStream = new MediaStream(screenStream.getVideoTracks());
      if (screenPumpVideoRef.current) {
        const pump = screenPumpVideoRef.current;
        pump.srcObject = videoOnlyStream;
        await pump.play().catch(() => {});
        await new Promise<void>((resolve) => {
          if (pump.readyState >= 2 && pump.videoWidth > 0) {
            resolve();
            return;
          }
          const done = () => {
            pump.removeEventListener('loadeddata', done);
            resolve();
          };
          pump.addEventListener('loadeddata', done, { once: true });
          setTimeout(done, 2000);
        });

        if (pump.videoWidth === 0 || pump.videoHeight === 0) {
          const targetApp = appIsPackaged ? 'ScreenCraft' : 'your Terminal / IDE';
          const restartHint = appIsPackaged ? 'Quit & Relaunch ScreenCraft' : 'quit and reopen your terminal';
          throw new Error(
            `macOS delivered 0 video frames from the selected capture source. Enable Screen & System Audio Recording for ${targetApp} in System Settings, ${restartHint}, then try again.`,
          );
        }

        // Detect macOS privacy-redacted black screen (black frame + cursor only) before recording
        try {
          const probe = document.createElement('canvas');
          probe.width = 64;
          probe.height = 36;
          const pctx = probe.getContext('2d');
          if (pctx) {
            pctx.drawImage(pump, 0, 0, 64, 36);
            const px = pctx.getImageData(0, 0, 64, 36).data;
            let bright = 0;
            for (let i = 0; i < px.length; i += 4) {
              if (px[i] + px[i + 1] + px[i + 2] > 18) bright++;
            }
            // < 0.8% bright pixels means macOS is sending a privacy-redacted black display + cursor
            if (bright < 18) {
              const targetApp = appIsPackaged ? 'ScreenCraft' : 'your Terminal / IDE';
              const restartHint = appIsPackaged ? 'Quit & Relaunch ScreenCraft' : 'quit & reopen your terminal';
              setWarning(
                `macOS Screen Recording permission appears blocked (black display frame detected). Toggle ON ${targetApp} in System Settings → Privacy & Security → Screen & System Audio Recording, then ${restartHint}.`,
              );
            }
          }
        } catch {
          // Ignore probe errors
        }
      }

      // 3. Step Studio window aside (click-through + excluded from ScreenCaptureKit, NOT occluded!),
      // navigate directly to the chosen Window / Display, and float the bottom Recording Overlay HUD on that display!
      if (window.electronAPI) {
        const targetDisplayId =
          captureMode === 'region' && customRegion
            ? customRegion.displayId
            : selectedSource?.displayId;
        await window.electronAPI.showOverlay({
          hideMainWindow: true,
          targetSourceId: selectedSource?.id,
          targetSourceName: selectedSource?.name,
          targetSourceKind: selectedSource?.kind,
          targetDisplayId,
        });
        if (!countdownEnabled) {
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      // 4. Optional 3-2-1 countdown right inside the floating overlay pill (and on the recorded tab in Chrome Extension!)
      if (countdownEnabled) {
        if (!window.electronAPI && extTelemetryRef.current) {
          extTelemetryRef.current.notifyCountdown(3, {
            micEnabled: micEnabledRef.current,
            webcamEnabled,
            focusTargetTab: shouldFocusCapturedTab,
            capturedSurface,
            capturedTrackLabel,
          });
        }
        await new Promise<void>((resolve, reject) => {
          const totalDurationMs = 3 * 820;
          const startedAt = Date.now();
          let settled = false;
          const finishCountdown = () => {
            if (settled) return;
            settled = true;
            countdownDoneRef.current = null;
            if (countdownTimerRef.current) {
              clearInterval(countdownTimerRef.current);
              countdownTimerRef.current = null;
            }
            resolve();
          };
          countdownDoneRef.current = finishCountdown;

          pushOverlayState({
            phase: 'countdown',
            countdownValue: 3,
            elapsedMs: 0,
            clickCount: 0,
            telemetryPoints: 0,
            micLevel: 0,
            micEnabled: micEnabledRef.current,
          });

          // Wall-clock driven check prevents background-tab setInterval throttling from delaying start!
          countdownTimerRef.current = setInterval(() => {
            const remainingMs = totalDurationMs - (Date.now() - startedAt);
            if (remainingMs <= 0) {
              finishCountdown();
            } else {
              const count = Math.max(1, Math.min(3, Math.ceil(remainingMs / 820)));
              pushOverlayState({
                phase: 'countdown',
                countdownValue: count,
                elapsedMs: 0,
                clickCount: 0,
                telemetryPoints: 0,
                micLevel: 0,
                micEnabled: micEnabledRef.current,
              });
            }
          }, 250);

          // If user clicks cancel on countdown overlay
          handleOverlayCommandRef.current = (cmd) => {
            if (cmd === 'discard') {
              if (settled) return;
              settled = true;
              countdownDoneRef.current = null;
              if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
              countdownTimerRef.current = null;
              reject(new DOMException('Countdown canceled', 'AbortError'));
            }
          };
        });
      }

      // 5. Begin synchronized raw media + 60Hz telemetry capture using a clean combined MediaStream
      const recordingStream = new MediaStream([
        ...screenStream.getVideoTracks(),
        ...screenStream.getAudioTracks(),
        ...extraAudioTracks,
      ]);
      const hasAudioTrack = recordingStream.getAudioTracks().length > 0;
      const mimeCandidates = hasAudioTrack
        ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const preferredMime =
        mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';

      const screenRec = new MediaRecorder(recordingStream, {
        mimeType: preferredMime,
        videoBitsPerSecond: 14_000_000,
      });
      const recSessionId = `rec_${Date.now()}`;
      recoverySessionIdRef.current = recSessionId;
      recoverySeqRef.current = 0;
      void beginRecoverySession(recSessionId, 'Interrupted Capture', preferredMime);

      screenRec.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          screenChunksRef.current.push(ev.data);
          const seq = recoverySeqRef.current++;
          void appendRecoveryChunk(recSessionId, seq, ev.data);
        }
      };

      let webcamRec: MediaRecorder | null = null;
      if (webcamStream) {
        webcamRec = new MediaRecorder(webcamStream, {
          mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
            ? 'video/webm;codecs=vp8'
            : 'video/webm',
          videoBitsPerSecond: 3_500_000,
        });
        webcamRec.ondataavailable = (ev) => {
          if (ev.data.size > 0) webcamChunksRef.current.push(ev.data);
        };
      }

      if (window.electronAPI) {
        const targetDisplayId =
          captureMode === 'region' && customRegion
            ? customRegion.displayId
            : selectedSource?.displayId;
        const res = await window.electronAPI.startTelemetry(targetDisplayId, activeCrop);
        if (res.warning) setWarning(res.warning);
      } else if (extTelemetryRef.current) {
        extTelemetryRef.current.start(Date.now(), {
          focusTargetTab: shouldFocusCapturedTab,
          micEnabled: micEnabledRef.current,
          webcamEnabled,
          capturedSurface,
          capturedTrackLabel,
        });
      }

      recordStartPerfRef.current = performance.now();
      liveTranscriptRef.current = [];
      if (liveScriptEnabled && micEnabled && !window.electronAPI) {
        const vf = loadVoiceFlowSettings();
        const speechCtrl = createLiveSpeechController({
          language: vf.language,
          onInterim: () => {},
          onFinalPhrase: (phrase, startPerf, endPerf) => {
            if (!isRecordingRef.current || isPausedRef.current) return;
            const relStart = Math.max(
              0,
              startPerf - recordStartPerfRef.current - pausedDurationRef.current,
            );
            const relEnd = Math.max(
              relStart + 160,
              endPerf - recordStartPerfRef.current - pausedDurationRef.current,
            );
            const timed = phraseToTimedTranscriptWords(phrase, relStart, relEnd, vf.glossary);
            liveTranscriptRef.current.push(...timed);
          },
        });
        liveSpeechRef.current = speechCtrl;
        speechCtrl.start();
      }
      screenRec.start(250);
      webcamRec?.start(250);
      screenRecorderRef.current = screenRec;
      webcamRecorderRef.current = webcamRec;
      isRecordingRef.current = true;

      // Wire live overlay controls
      handleOverlayCommandRef.current = (cmd: OverlayCommand) => {
        if (cmd === 'stop') {
          void finishRecording();
        } else if (cmd === 'discard') {
          void discardRecording();
        } else if (cmd === 'restart') {
          void discardRecording().then(() => void startCapturePipeline());
        } else if (cmd === 'pause' && !isPausedRef.current) {
          isPausedRef.current = true;
          pauseStartedPerfRef.current = performance.now();
          extTelemetryRef.current?.pause();
          if (screenRecorderRef.current?.state === 'recording') {
            screenRecorderRef.current.pause();
          }
          if (webcamRecorderRef.current?.state === 'recording') {
            webcamRecorderRef.current.pause();
          }
        } else if (cmd === 'resume' && isPausedRef.current) {
          isPausedRef.current = false;
          if (pauseStartedPerfRef.current !== null) {
            const delta = performance.now() - pauseStartedPerfRef.current;
            pausedDurationRef.current += delta;
            extTelemetryRef.current?.resume(delta);
            pauseStartedPerfRef.current = null;
          }
          if (screenRecorderRef.current?.state === 'paused') {
            screenRecorderRef.current.resume();
          }
          if (webcamRecorderRef.current?.state === 'paused') {
            webcamRecorderRef.current.resume();
          }
        } else if (cmd === 'toggle-mic') {
          const next = !micEnabledRef.current;
          micEnabledRef.current = next;
          setMicEnabled(next);
          if (micTrackRef.current) {
            micTrackRef.current.enabled = next;
          }
        }
      };

      timerRef.current = setInterval(() => {
        const now = performance.now();
        const extraPause =
          isPausedRef.current && pauseStartedPerfRef.current !== null
            ? now - pauseStartedPerfRef.current
            : 0;
        const elapsedMs = Math.max(
          0,
          Math.round(now - recordStartPerfRef.current - pausedDurationRef.current - extraPause),
        );

        pushOverlayState({
          phase: isPausedRef.current ? 'paused' : 'recording',
          elapsedMs,
          clickCount: telemetryTickRef.current.clickCount,
          telemetryPoints: telemetryTickRef.current.totalPoints,
          micLevel: micLevelRef.current,
          micEnabled: micEnabledRef.current,
          lastClickMs: telemetryTickRef.current.lastClickMs,
        });
      }, 90);
    } catch (err) {
      cleanupStreams();
      if (window.electronAPI) {
        await window.electronAPI.hideOverlay({ restoreMainWindow: true });
      }
      setOverlayState(null);
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Failed to start screen recording.');
      }
    }
  }, [
    appIsPackaged,
    attachMicMeter,
    captureMode,
    cleanupStreams,
    countdownEnabled,
    customRegion,
    discardRecording,
    finishRecording,
    micEnabled,
    pushOverlayState,
    selectedSourceId,
    sources,
    systemAudioEnabled,
    webcamEnabled,
  ]);

  const openImportedVideoFile = useCallback(
    async (file: File) => {
      const url = URL.createObjectURL(file);
      const { durationMs, width, height } = await probeImportedDurationMs(url);
      onOpenProject({
        id: `import_${Date.now()}`,
        name: file.name.replace(/\.[^.]+$/, '') || 'Imported Video',
        createdAt: new Date().toISOString(),
        dirPath: '',
        screenVideoUrl: url,
        telemetry: {
          fps: 60,
          durationMs,
          display: { width, height, scaleFactor: 1 },
          events: [],
        },
      });
    },
    [onOpenProject],
  );

  const handleImportFile = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    void openImportedVideoFile(file);
  };

  const handleDropFile = (ev: React.DragEvent) => {
    ev.preventDefault();
    setIsDraggingFile(false);
    const file = ev.dataTransfer.files?.[0];
    if (file && file.type.startsWith('video/')) {
      void openImportedVideoFile(file);
    } else if (file) {
      showToast('Please drop an MP4, WebM, or MOV video file');
    }
  };

  const handleOpenSavedProject = async (id: string) => {
    if (!window.electronAPI) return;
    try {
      const loaded = await window.electronAPI.loadProject(id);
      onOpenProject(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open project.');
    }
  };

  const handleDeleteSavedProject = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!window.electronAPI) return;
    try {
      await window.electronAPI.deleteProject(id);
      await refreshProjects();
      showToast('Deleted recording');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project.');
    }
  };

  const togglePreviewOverlay = useCallback(async () => {
    if (overlayState) return;
    if (!previewOverlayOpen) {
      setPreviewOverlayOpen(true);
      if (window.electronAPI) {
        await window.electronAPI.showOverlay({ hideMainWindow: false });
        setTimeout(() => {
          window.electronAPI?.updateOverlayState({
            phase: 'recording',
            elapsedMs: 14200,
            clickCount: 4,
            telemetryPoints: 852,
            micLevel: Math.max(0.35, micLevelRef.current),
            micEnabled: micEnabledRef.current,
          });
        }, 350);
        handleOverlayCommandRef.current = (cmd) => {
          if (cmd === 'stop' || cmd === 'discard') {
            setPreviewOverlayOpen(false);
            void window.electronAPI?.hideOverlay({ restoreMainWindow: false });
          } else {
            showToast(`Floating overlay "${cmd}" clicked — works live while recording!`);
          }
        };
      }
    } else {
      setPreviewOverlayOpen(false);
      if (window.electronAPI) {
        await window.electronAPI.hideOverlay({ restoreMainWindow: false });
      }
    }
  }, [overlayState, previewOverlayOpen, showToast]);

  return (
    <div className="relative flex h-full flex-col bg-[#0b0c10] text-zinc-100">
      <WorkflowHeader
        activeStep="capture"
        hasProject={false}
        rightExtra={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className="hidden"
              onChange={handleImportFile}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-white/5 px-3.5 text-xs font-medium leading-none text-zinc-200 transition active:scale-95 hover:bg-white/10 hover:text-white"
            >
              <Upload className="h-3.5 w-3.5" />
              Import
            </button>
            <button
              onClick={() => onOpenProject(createSyntheticDemoProject())}
              className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#ff7b54]/40 bg-[#ff5e3a]/15 px-3.5 text-xs font-semibold leading-none text-[#ffaa85] transition active:scale-95 hover:bg-[#ff5e3a]/25 hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Interactive Demo
            </button>
          </>
        }
      />

      <div className="flex flex-1 overflow-hidden">
        {/* Main Capture Stage */}
        <main className="flex flex-1 flex-col overflow-y-auto p-5">
          {/* Crash-Safe Interrupted Recording Recovery Banner */}
          {pendingRecovery && (
            <div
              data-testid="recovery-banner"
              className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-[#14f195]/40 bg-[#14f195]/10 px-4 py-3 text-xs text-emerald-100"
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#14f195]" />
                <div>
                  <span className="font-bold text-white">Interrupted Recording Recovered</span>
                  <p className="mt-0.5 text-emerald-100/80">
                    ScreenCraft safely saved chunks from your previous session (
                    {(pendingRecovery.blob.size / (1024 * 1024)).toFixed(2)} MB).
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={() => {
                    const url = URL.createObjectURL(pendingRecovery.blob);
                    const rec = pendingRecovery;
                    setPendingRecovery(null);
                    void clearRecoverySession(rec.id);
                    onOpenProject({
                      id: rec.id,
                      name: rec.name,
                      createdAt: rec.startedAt,
                      dirPath: '',
                      screenVideoUrl: url,
                      telemetry: rec.telemetry,
                    });
                  }}
                  className="rounded-full bg-[#14f195] px-3.5 py-1.5 text-xs font-bold text-zinc-950"
                >
                  Open in Studio
                </button>
                <button
                  onClick={() => {
                    void clearRecoverySession(pendingRecovery.id);
                    setPendingRecovery(null);
                  }}
                  className="rounded-full border border-white/15 bg-white/8 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/15"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {lowStorageWarning && (
            <div className="mb-4 flex items-center gap-2.5 rounded-2xl border border-amber-400/40 bg-amber-500/12 px-4 py-2.5 text-xs text-amber-100">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{lowStorageWarning}</span>
            </div>
          )}

          {/* Speaker Notes Teleprompter Card */}
          {teleprompterOpen && (
            <div
              data-testid="teleprompter-panel"
              className="mb-4 rounded-2xl border border-white/12 bg-[#12151f]/95 p-3.5 shadow-xl"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <FileText className="h-3.5 w-3.5 text-[#14f195]" />
                  Speaker Notes Teleprompter
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setVoiceFlowOpen(true)}
                    className="flex items-center gap-1 rounded-full border border-[#ff7b54]/40 bg-[#ff5e3a]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#ffbb99] hover:bg-[#ff5e3a]/25"
                  >
                    <Mic className="h-3 w-3" />
                    Dictate Script
                  </button>
                  <span className="text-[10px] text-zinc-400">
                    Hidden from desktop screen capture
                  </span>
                </div>
              </div>
              <textarea
                value={teleprompterText}
                onChange={(e) => setTeleprompterText(e.target.value)}
                rows={3}
                className="w-full rounded-xl border border-white/10 bg-black/45 p-2.5 text-xs leading-relaxed text-zinc-100 outline-none focus:border-[#14f195]"
              />
            </div>
          )}

          {/* Running from mounted DMG or outside /Applications banner */}
          {installLocationBannerVisible && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-sky-500/35 bg-sky-500/12 px-4 py-3 text-xs text-sky-100">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                <div>
                  <span className="font-bold text-white">
                    {isRunningFromDmg
                      ? 'ScreenCraft Is Running Directly From a Disk Image (DMG)'
                      : 'Install ScreenCraft in /Applications for macOS Permissions to Stick'}
                  </span>
                  <p className="mt-0.5 text-sky-200/85">
                    macOS ties Screen Recording &amp; Accessibility permissions to one installed app
                    bundle. Running from{' '}
                    <code className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[11px] text-white">
                      {appBundlePath}
                    </code>{' '}
                    causes permissions to keep failing even after Quit &amp; Relaunch.
                  </p>
                </div>
              </div>
              <button
                onClick={() => void handleMoveToApplications()}
                disabled={movingToApps}
                className="shrink-0 rounded-full bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white shadow transition active:scale-95 hover:bg-sky-400 disabled:opacity-50"
              >
                {movingToApps ? 'Moving…' : 'Move to /Applications & Relaunch'}
              </button>
            </div>
          )}

          {/* macOS Screen Recording Permission Banner (calm Apple HIG alert card) */}
          {screenBannerVisible && (
            <div className="mb-4 flex items-center justify-between gap-4 rounded-2xl border border-red-500/28 bg-red-500/[0.08] px-4 py-3 text-xs text-red-100">
              <div className="flex min-w-0 items-start gap-3">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <div className="min-w-0">
                  <div className="font-semibold text-white">
                    Screen Recording Permission Needed
                  </div>
                  <p className="mt-0.5 leading-relaxed text-red-200/80">
                    Enable{' '}
                    <span className="font-semibold text-white">
                      {appIsPackaged ? 'ScreenCraft' : 'your Terminal / IDE'}
                    </span>{' '}
                    in System Settings &rarr; Privacy &amp; Security, then{' '}
                    {appIsPackaged ? 'relaunch' : 'reopen your terminal'} — or record immediately
                    using <span className="font-medium text-white">macOS Picker</span> below.
                  </p>
                  {appIsPackaged && (
                    <details className="mt-1 text-[11px] text-red-200/70">
                      <summary className="cursor-pointer font-medium text-red-200/90 hover:text-white">
                        Already toggled ON? View macOS reset tip
                      </summary>
                      <p className="mt-1 leading-relaxed">
                        In System Settings, select ScreenCraft, click <strong>&minus;</strong> to
                        remove the cached entry, click <strong>+</strong> to add{' '}
                        <code className="rounded bg-black/35 px-1 py-0.5 font-mono text-[10px] text-white">
                          {isInApplicationsFolder
                            ? '/Applications/ScreenCraft.app'
                            : appBundlePath || '/Applications/ScreenCraft.app'}
                        </code>
                        , then click Quit &amp; Relaunch.
                      </p>
                    </details>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={() => void window.electronAPI?.openPrivacySettings('screen')}
                  className="whitespace-nowrap rounded-full bg-red-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow transition active:scale-95 hover:bg-red-400"
                >
                  Open Settings
                </button>
                {appIsPackaged && (
                  <button
                    onClick={() => void window.electronAPI?.relaunchApp()}
                    className="whitespace-nowrap rounded-full border border-red-400/35 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-100 transition active:scale-95 hover:bg-red-500/25"
                  >
                    Relaunch
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Accessibility notice (calm compact banner) */}
          {accessibilityBannerVisible && (
            <div className="mb-4 flex items-center justify-between gap-4 rounded-2xl border border-amber-500/22 bg-amber-500/[0.07] px-4 py-2.5 text-xs text-amber-200">
              <div className="flex min-w-0 items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0">
                  <span className="font-semibold text-amber-100">
                    Enable Accessibility for Automatic Click Zooms
                  </span>
                  <p className="mt-0.5 text-amber-200/75">
                    Allow {appIsPackaged ? 'ScreenCraft' : 'your Terminal / IDE'} under System
                    Settings &rarr; Privacy &amp; Security &rarr; Accessibility for 60 Hz auto-zoom.
                  </p>
                </div>
              </div>
              <button
                onClick={() => void window.electronAPI?.openPrivacySettings('accessibility')}
                className="shrink-0 whitespace-nowrap rounded-full border border-amber-400/35 bg-amber-500/15 px-3.5 py-1.5 text-xs font-semibold text-amber-100 transition active:scale-95 hover:bg-amber-500/25"
              >
                Open Settings
              </button>
            </div>
          )}

          {warning && (
            <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              {warning}
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          {/* Single-row unified Capture Mode Switcher + Studio Quick Tools (uniform 32px height!) */}
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex h-8 items-center gap-0.5 rounded-full border border-white/10 bg-black/50 p-0.5">
              <button
                onClick={() => setCaptureMode('screen')}
                className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium leading-none transition active:scale-95 ${
                  captureMode === 'screen'
                    ? 'bg-white font-semibold text-zinc-950 shadow'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                Display
              </button>
              <button
                onClick={() => setCaptureMode('window')}
                className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium leading-none transition active:scale-95 ${
                  captureMode === 'window'
                    ? 'bg-white font-semibold text-zinc-950 shadow'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <AppWindow className="h-3.5 w-3.5" />
                Window
              </button>
              <button
                onClick={() => {
                  setCaptureMode('region');
                  if (!customRegion) {
                    void handleSelectCustomRegion();
                  }
                }}
                className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium leading-none transition active:scale-95 ${
                  captureMode === 'region'
                    ? 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] font-semibold text-white shadow-[0_3px_12px_rgba(255,94,58,0.4)]'
                    : 'text-zinc-300 hover:bg-white/6 hover:text-white'
                }`}
              >
                <Crop className="h-3.5 w-3.5" />
                Custom Area
              </button>
              <button
                onClick={() => setCaptureMode('camera')}
                className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium leading-none transition active:scale-95 ${
                  captureMode === 'camera'
                    ? 'bg-white font-semibold text-zinc-950 shadow'
                    : 'text-zinc-300 hover:bg-white/6 hover:text-white'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                Camera
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Studio Quick Tools (exact 32px uniform height matching left switcher!) */}
              <div className="flex h-8 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.03] p-0.5">
                <button
                  data-testid="recorder-voiceflow-btn"
                  onClick={() => setVoiceFlowOpen(true)}
                  title="VoiceFlow Dictation & Custom Vocabulary Glossary (⌘⇧D)"
                  className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium leading-none text-[#ffbb99] transition active:scale-95 hover:bg-[#ff5e3a]/18 hover:text-white"
                >
                  <Mic className="h-3.5 w-3.5 text-[#ff7b54]" />
                  VoiceFlow
                </button>
                <button
                  data-testid="recorder-screenshot-btn"
                  onClick={async () => {
                    try {
                      if (window.electronAPI?.captureDesktopScreenshot) {
                        const shot = await window.electronAPI.captureDesktopScreenshot();
                        setScreenshotSeed(shot?.dataUrl ?? null);
                      } else {
                        setScreenshotSeed(null);
                      }
                    } catch {
                      setScreenshotSeed(null);
                    }
                    setScreenshotOpen(true);
                  }}
                  title="Capture or Paste Screenshot with Studio Markup (⌘⇧6)"
                  className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium leading-none text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
                >
                  <Camera className="h-3.5 w-3.5 text-sky-400" />
                  Screenshot
                </button>
                <button
                  data-testid="recorder-teleprompter-btn"
                  onClick={() => setTeleprompterOpen((v) => !v)}
                  title="Toggle Speaker Notes Teleprompter"
                  className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium leading-none transition active:scale-95 ${
                    teleprompterOpen
                      ? 'bg-[#14f195]/18 text-[#14f195]'
                      : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Notes
                </button>
                {isElectron && (
                  <button
                    onClick={() => void togglePreviewOverlay()}
                    title="Preview always-on-top floating recording overlay HUD"
                    className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium leading-none transition active:scale-95 ${
                      previewOverlayOpen
                        ? 'bg-[#14f195]/18 text-[#14f195]'
                        : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">{previewOverlayOpen ? 'Hide HUD' : 'HUD'}</span>
                  </button>
                )}
              </div>

              {captureMode === 'region' && (
                <button
                  onClick={() => void handleSelectCustomRegion()}
                  className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#ff7b54]/45 bg-[#ff5e3a]/15 px-3 text-xs font-semibold leading-none text-[#ffaa85] transition active:scale-95 hover:bg-[#ff5e3a]/25 hover:text-white"
                >
                  <Crop className="h-3.5 w-3.5" />
                  {customRegion ? 'Redraw Area' : 'Select Area'}
                </button>
              )}
              {isElectron && (
                <button
                  onClick={() => void refreshPermissionsAndSources()}
                  title="Refresh screens & windows"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSources ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          </div>

          {/* Capture Source Cards or Custom Region Preview */}
          <div className="flex-1">
            {captureMode === 'camera' ? (
              <div className="studio-card flex min-h-[270px] flex-col items-center justify-center rounded-2xl p-6 text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#ff5e3a]/25 to-[#ff8c1a]/25 ring-1 ring-[#ff7b54]/50">
                  <Camera className="h-7 w-7 text-[#ff8c1a]" />
                </div>
                <p className="text-base font-bold text-white">Camera-Only Studio Mode</p>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
                  Record directly from your webcam with Studio backdrops, framed slides, live
                  annotations, and local 4K MP4 / Animated GIF export — zero uploads.
                </p>
                <button
                  onClick={() => void startCapturePipeline()}
                  className="mt-4 flex items-center gap-2 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-5 py-2.5 text-xs font-bold text-white shadow-[0_8px_24px_rgba(255,94,58,0.4)] transition active:scale-95 hover:brightness-110"
                >
                  <CircleDot className="h-3.5 w-3.5" />
                  Record Camera Now
                </button>
              </div>
            ) : captureMode === 'region' ? (
              <div className="studio-card flex min-h-[270px] flex-col items-center justify-center rounded-2xl p-6 text-center">
                {customRegion ? (
                  <div className="flex w-full max-w-xl flex-col items-center gap-4">
                    {/* Mini visual display diagram highlighting the user's exact dragged area */}
                    <div className="relative aspect-video w-full max-w-md overflow-hidden rounded-xl border border-white/15 bg-[#090a0f] shadow-inner">
                      {/* Subtle display grid */}
                      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.06)_1px,transparent_1px)] [background-size:16px_16px]" />
                      {/* Highlighted dragged selection box */}
                      <div
                        style={{
                          left: `${customRegion.x * 100}%`,
                          top: `${customRegion.y * 100}%`,
                          width: `${customRegion.width * 100}%`,
                          height: `${customRegion.height * 100}%`,
                        }}
                        className="absolute flex items-center justify-center rounded border-2 border-[#ff6b3d] bg-[#ff5e3a]/20 shadow-[0_0_24px_rgba(255,94,58,0.45)]"
                      >
                        <span className="rounded-full bg-black/80 px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                          {customRegion.pxWidth} × {customRegion.pxHeight}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-300">
                      <span className="rounded-full border border-[#14f195]/35 bg-[#14f195]/10 px-3 py-1 font-semibold text-[#14f195]">
                        Custom Area Locked
                      </span>
                      <span className="font-mono text-zinc-400">
                        Origin ({customRegion.pxX}, {customRegion.pxY}) ·{' '}
                        {Math.round(customRegion.pxWidth * customRegion.scaleFactor)}×
                        {Math.round(customRegion.pxHeight * customRegion.scaleFactor)} px
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <button
                        onClick={() => void handleSelectCustomRegion()}
                        className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-4 py-2 text-xs font-semibold text-white transition active:scale-95 hover:bg-white/15"
                      >
                        <Crop className="h-3.5 w-3.5 text-[#ff8c1a]" />
                        Drag New Selection
                      </button>
                      <button
                        onClick={() => {
                          setCustomRegion(null);
                          setCaptureMode('screen');
                        }}
                        className="rounded-full border border-white/8 bg-black/40 px-4 py-2 text-xs font-medium text-zinc-400 transition active:scale-95 hover:text-white"
                      >
                        Clear Selection
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ff5e3a]/18 text-[#ff7b54] ring-1 ring-[#ff5e3a]/35">
                      <Crop className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-bold text-white">Drag Custom Recording Area</p>
                    <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
                      Draw a custom marquee anywhere on your screen with live pixel readout, 8-point
                      resize handles, and 16:9 / 9:16 / 1:1 snap presets. Global cursor clicks auto-map
                      directly into your selected crop!
                    </p>
                    <button
                      onClick={() => void handleSelectCustomRegion()}
                      className="mt-4 flex items-center gap-2 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-5 py-2.5 text-xs font-bold text-white shadow-[0_8px_24px_rgba(255,94,58,0.4)] transition active:scale-95 hover:brightness-110"
                    >
                      <Crop className="h-3.5 w-3.5" />
                      Drag Area on Screen
                    </button>
                  </>
                )}
              </div>
            ) : isElectron ? (
              (() => {
                const filteredSources = sources.filter((s) => s.kind === captureMode);
                const visibleSources = filteredSources.length > 0 ? filteredSources : sources;
                return visibleSources.length > 0 ? (
                  <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                    {visibleSources.map((src) => {
                      const active = src.id === selectedSourceId;
                      return (
                        <button
                          key={src.id}
                          onClick={() => setSelectedSourceId(src.id)}
                          className={`group relative overflow-hidden rounded-2xl border text-left transition-all duration-150 active:scale-[0.985] ${
                            active
                              ? 'border-[#ff5e3a] bg-[#ff5e3a]/10 shadow-[0_0_28px_rgba(255,94,58,0.22)] ring-1 ring-[#ff5e3a]/60'
                              : 'border-white/8 bg-[#12141b] hover:border-white/20 hover:bg-[#171a23]'
                          }`}
                        >
                          <div className="relative aspect-video w-full overflow-hidden bg-black">
                            <img
                              src={src.thumbnailDataUrl}
                              alt={src.name}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                            />
                            <span className="absolute top-2.5 left-2.5 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-200 backdrop-blur">
                              {src.kind}
                            </span>
                            {active && (
                              <span className="absolute top-2.5 right-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ff5e3a] text-white shadow">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              </span>
                            )}
                            {src.displayMetrics && (
                              <span className="absolute right-2.5 bottom-2.5 rounded-md bg-black/75 px-2 py-0.5 font-mono text-[10px] text-zinc-300 backdrop-blur">
                                {src.displayMetrics.width}×{src.displayMetrics.height} @
                                {src.displayMetrics.scaleFactor}x
                              </span>
                            )}
                          </div>
                          <div className="truncate px-3.5 py-2.5 text-xs font-semibold text-zinc-100">
                            {src.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="studio-card flex min-h-[210px] flex-col items-center justify-center rounded-2xl p-6 text-center">
                    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ff5e3a]/15 text-[#ff7b54] ring-1 ring-[#ff5e3a]/30">
                      <Monitor className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-semibold text-white">
                      {screenPermission !== 'granted'
                        ? 'Ready to Record with macOS Native Picker'
                        : 'No Capture Sources Found Yet'}
                    </p>
                    <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-400">
                      Click{' '}
                      <span className="font-semibold text-[#ff9966]">Record via macOS Picker</span>{' '}
                      below, switch to{' '}
                      <span className="font-semibold text-white">Custom Area</span> to drag any
                      screen region, or grant{' '}
                      <span className="font-medium text-zinc-200">Screen Recording</span> permission
                      for live thumbnails.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        onClick={() => void handleSelectCustomRegion()}
                        className="flex items-center gap-1.5 rounded-full border border-[#ff7b54]/45 bg-[#ff5e3a]/15 px-4 py-2 text-xs font-semibold text-[#ffaa85] transition active:scale-95 hover:bg-[#ff5e3a]/25"
                      >
                        <Crop className="h-3.5 w-3.5" />
                        Drag Custom Area
                      </button>
                      <button
                        onClick={() => void window.electronAPI?.openPrivacySettings('screen')}
                        className="rounded-full border border-white/12 bg-white/6 px-4 py-2 text-xs font-semibold text-zinc-100 transition active:scale-95 hover:bg-white/12"
                      >
                        Open Screen Recording Settings
                      </button>
                      <button
                        onClick={() => void refreshPermissionsAndSources()}
                        className="rounded-full border border-white/10 bg-black/40 px-4 py-2 text-xs font-medium text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
                      >
                        Refresh Sources
                      </button>
                    </div>
                  </div>
                );
              })()
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDropFile}
                className={`studio-card flex min-h-[290px] flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${
                  isDraggingFile
                    ? 'border-[#14f195] bg-[#14f195]/10'
                    : 'border-white/12 hover:border-white/20'
                }`}
              >
                <span className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-[#14f195]/35 bg-[#14f195]/12 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#14f195]">
                  <Sparkles className="h-3 w-3" />
                  {extCtx.isExtension
                    ? extCtx.canTrackClicks
                      ? 'Chrome Extension · DOM Auto-Zoom Active'
                      : 'Chrome Extension · Local & Offline'
                    : 'Local Processing · Zero Uploads · No Watermark'}
                </span>
                <p className="text-lg font-bold tracking-tight text-white">
                  {extCtx.isExtension
                    ? extCtx.canTrackClicks && extCtx.targetTabTitle
                      ? `Ready to Record "${extCtx.targetTabTitle.slice(0, 48)}"`
                      : 'ScreenCraft Browser Extension Studio'
                    : 'Free Online Screen Studio & Auto-Zoom Editor'}
                </p>
                <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400">
                  {extCtx.isExtension && extCtx.canTrackClicks ? (
                    <>
                      Click{' '}
                      <span className="font-semibold text-white">
                        Record Tab with Auto-Zoom
                      </span>{' '}
                      below and pick that tab in Chrome&apos;s picker—every DOM click is captured
                      at 60 Hz for automatic smooth zooms, with 100% local WebCodecs MP4 export.
                    </>
                  ) : (
                    <>
                      Drop any{' '}
                      <span className="font-semibold text-zinc-200">MP4, WebM, or MOV</span> here
                      to add Studio Backdrops, Zooms, Framed Slides &amp; Split Cuts — or start a
                      browser screen capture below. Everything renders 100% locally via WebCodecs.
                    </>
                  )}
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  {extCtx.isExtension && (
                    <button
                      onClick={() => void startCapturePipeline()}
                      className="flex items-center gap-2 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-5 py-2.5 text-xs font-bold text-white shadow-[0_8px_24px_rgba(255,94,58,0.4)] transition active:scale-95 hover:brightness-110"
                    >
                      <CircleDot className="h-3.5 w-3.5" />
                      {extCtx.canTrackClicks ? 'Record Tab with Auto-Zoom' : 'Start Browser Capture'}
                    </button>
                  )}
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className={`flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold transition active:scale-95 ${
                      extCtx.isExtension
                        ? 'border border-white/15 bg-white/8 text-white hover:bg-white/15'
                        : 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] text-white shadow-[0_8px_24px_rgba(255,94,58,0.35)] hover:brightness-110'
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Drop or Choose Video (MP4 / WebM)
                  </button>
                  <button
                    onClick={() => onOpenProject(createSyntheticDemoProject())}
                    className="flex items-center gap-2 rounded-full border border-white/15 bg-white/8 px-4 py-2.5 text-xs font-semibold text-white transition active:scale-95 hover:bg-white/15"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#ff8c1a]" />
                    Try 14s Interactive Demo
                  </button>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-xl border border-white/8 bg-black/35 px-4 py-2 text-[11px] text-zinc-400">
                  <span>1-Click Extension &amp; Native Desktop:</span>
                  <a
                    href="https://chromewebstore.google.com/detail/screencraft-%E2%80%94-auto-zoom-s/oaiailmbikpgncjjciikhebnmobbogbc"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-sky-300 underline decoration-sky-400/40 underline-offset-2 hover:text-white"
                  >
                    Chrome Web Store
                  </a>
                  <span>·</span>
                  <a
                    href="https://microsoftedge.microsoft.com/addons/detail/screencraft-%E2%80%94-free-autoz/ciincajpoacbahhonjgmejdjdodalkmb"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-[#14f195] underline decoration-[#14f195]/40 underline-offset-2 hover:text-white"
                  >
                    Edge Add-ons
                  </a>
                  <span>·</span>
                  <a
                    href={
                      (import.meta.env.VITE_RELEASES_URL as string | undefined) ||
                      'https://github.com/toolcraft-labs/screencraft/releases/latest'
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-[#ff9966] underline decoration-[#ff9966]/40 underline-offset-2 hover:text-white"
                  >
                    Desktop App (Mac / Win / Linux)
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Step B: Tactile Studio Control Dock */}
          <div className="studio-card mt-3.5 rounded-3xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Input Device Pills with live tactile meters & clean device pickers */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Mic pill + live equalizer + optional device selector (uniform 36px height) */}
                <div
                  className={`flex h-9 items-center rounded-xl border transition ${
                    micEnabled
                      ? 'border-[#14f195]/40 bg-[#14f195]/10 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:border-white/15 hover:text-zinc-200'
                  }`}
                >
                  <button
                    onClick={() => {
                      micTouchedByUserRef.current = true;
                      setMicEnabled((v) => !v);
                    }}
                    className="flex h-full items-center gap-2 px-3 text-xs font-medium leading-none transition active:scale-95"
                  >
                    {micEnabled ? (
                      <Mic className="h-3.5 w-3.5 text-[#14f195]" />
                    ) : (
                      <MicOff className="h-3.5 w-3.5" />
                    )}
                    <span className="whitespace-nowrap">{micEnabled ? 'Mic Live' : 'Mic Off'}</span>
                    {micEnabled && (
                      <span className="flex h-3 items-end gap-[2px]">
                        {[0.45, 0.9, 1, 0.65].map((m, i) => (
                          <span
                            key={i}
                            style={{ height: `${Math.max(22, Math.round(micPreviewLevel * m * 100))}%` }}
                            className="w-[2.5px] rounded-full bg-[#14f195] transition-all duration-75"
                          />
                        ))}
                      </span>
                    )}
                  </button>
                  {micEnabled && micDevices.length > 1 && (
                    <select
                      aria-label="Microphone device"
                      value={selectedMicId}
                      onChange={(e) => setSelectedMicId(e.target.value)}
                      className="h-full max-w-[130px] truncate border-l border-white/10 bg-transparent pl-2 pr-2 text-[11px] font-medium text-zinc-200 outline-none hover:text-white"
                    >
                      <option value="" className="bg-[#141720] text-white">
                        Default Mic
                      </option>
                      {micDevices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId} className="bg-[#141720] text-white">
                          {d.label || `Microphone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* System Audio pill */}
                <button
                  onClick={() => setSystemAudioEnabled((v) => !v)}
                  className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium leading-none transition active:scale-95 ${
                    systemAudioEnabled
                      ? 'border-[#14f195]/40 bg-[#14f195]/10 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:border-white/15 hover:text-zinc-200'
                  }`}
                >
                  {systemAudioEnabled ? (
                    <Volume2 className="h-3.5 w-3.5 text-[#14f195]" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                  <span>{systemAudioEnabled ? 'System Audio' : 'System Audio Off'}</span>
                </button>

                {/* Webcam pill + live mini circular preview + optional device selector */}
                <div
                  className={`flex h-9 items-center rounded-xl border transition ${
                    webcamEnabled
                      ? 'border-[#ff7b54]/45 bg-[#ff5e3a]/12 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:border-white/15 hover:text-zinc-200'
                  }`}
                >
                  <button
                    onClick={() => setWebcamEnabled((v) => !v)}
                    className="flex h-full items-center gap-2 px-3 text-xs font-medium leading-none transition active:scale-95"
                  >
                    {webcamEnabled ? (
                      <div className="h-4.5 w-4.5 overflow-hidden rounded-full ring-1 ring-[#ff7b54]">
                        <video
                          ref={webcamPreviewVideoRef}
                          autoPlay
                          muted
                          playsInline
                          className="h-full w-full -scale-x-100 object-cover"
                        />
                      </div>
                    ) : (
                      <CameraOff className="h-3.5 w-3.5" />
                    )}
                    <span className="whitespace-nowrap">{webcamEnabled ? 'Webcam On' : 'Webcam Off'}</span>
                  </button>
                  {webcamEnabled && camDevices.length > 1 && (
                    <select
                      aria-label="Camera device"
                      value={selectedCamId}
                      onChange={(e) => setSelectedCamId(e.target.value)}
                      className="h-full max-w-[130px] truncate border-l border-white/10 bg-transparent pl-2 pr-2 text-[11px] font-medium text-zinc-200 outline-none hover:text-white"
                    >
                      <option value="" className="bg-[#141720] text-white">
                        Default Camera
                      </option>
                      {camDevices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId} className="bg-[#141720] text-white">
                          {d.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Countdown pill */}
                <button
                  onClick={() => setCountdownEnabled((v) => !v)}
                  className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium leading-none transition active:scale-95 ${
                    countdownEnabled
                      ? 'border-white/20 bg-white/10 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:border-white/15 hover:text-zinc-200'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5 text-[#ff9900]" />
                  <span>{countdownEnabled ? '3s Countdown' : 'Instant Start'}</span>
                </button>

                {/* Live Narration-to-Script pill */}
                <button
                  data-testid="live-script-toggle"
                  onClick={() => {
                    setLiveScriptEnabled((v) => {
                      const next = !v;
                      if (next && isElectron) {
                        showToast('Auto-Captions On — On-Device Whisper will transcribe your narration on stop!');
                      }
                      return next;
                    });
                  }}
                  title="Transcribe your voice live during recording (or automatically via local Whisper on stop) so Script Cut Editor & Captions are ready instantly"
                  className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium leading-none transition active:scale-95 ${
                    liveScriptEnabled
                      ? 'border-[#14f195]/45 bg-[#14f195]/14 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400 hover:border-white/15 hover:text-zinc-200'
                  }`}
                >
                  <Sparkles className={`h-3.5 w-3.5 ${liveScriptEnabled ? 'text-[#14f195]' : ''}`} />
                  <span>{liveScriptEnabled ? 'Live Captions On' : 'Live Captions Off'}</span>
                </button>
              </div>

              {/* Primary Tactile Record Action (aligned uniform 36px height!) */}
              <button
                onClick={() => {
                  if (captureMode === 'region' && !customRegion) {
                    void handleSelectCustomRegion();
                  } else {
                    void startCapturePipeline();
                  }
                }}
                disabled={
                  Boolean(overlayState) ||
                  saving ||
                  (captureMode !== 'region' &&
                    captureMode !== 'camera' &&
                    isElectron &&
                    !selectedSourceId &&
                    !nativePickerAvailable)
                }
                className="flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-5 text-xs font-bold leading-none text-white shadow-[0_8px_24px_rgba(255,94,58,0.42)] transition active:scale-95 hover:brightness-110 disabled:opacity-50"
              >
                {captureMode === 'region' && !customRegion ? (
                  <Crop className="h-4 w-4" />
                ) : (
                  <CircleDot className="h-4 w-4" />
                )}
                {saving
                  ? 'Opening Studio…'
                  : captureMode === 'camera'
                    ? 'Record Camera'
                    : captureMode === 'region'
                      ? customRegion
                        ? `Record Area (${customRegion.pxWidth}×${customRegion.pxHeight})`
                        : 'Select Area to Record'
                      : isElectron && !selectedSourceId && nativePickerAvailable
                        ? 'Record via macOS Picker'
                        : 'Start Recording'}
              </button>
            </div>
          </div>
        </main>

        {/* Right Sidebar: Saved Local Projects */}
        <aside className="flex w-72 shrink-0 flex-col border-l border-white/8 bg-[#0e1016]/85 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-[#ff8c1a]" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                Recent Captures
              </h3>
            </div>
            <span className="rounded-full bg-white/8 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              {projects.length}
            </span>
          </div>

          {projects.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-black/25 p-5 text-center">
              <Film className="mb-2 h-6 w-6 text-zinc-600" />
              <p className="text-xs font-semibold text-zinc-300">No saved takes yet</p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Every recording is saved locally with raw video +{' '}
                <code className="text-zinc-400">telemetry.json</code> so zooms stay editable forever.
              </p>
              <button
                onClick={() => onOpenProject(createSyntheticDemoProject())}
                className="mt-3.5 rounded-full border border-[#ff7b54]/40 bg-[#ff5e3a]/15 px-3.5 py-1.5 text-[11px] font-semibold text-[#ffaa85] transition active:scale-95 hover:bg-[#ff5e3a]/25"
              >
                Load Sample Project
              </button>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-2 overflow-y-auto">
              {projects.map((p) => (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleOpenSavedProject(p.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') void handleOpenSavedProject(p.id);
                  }}
                  className="group relative cursor-pointer rounded-2xl border border-white/8 bg-black/35 p-3 text-left transition active:scale-[0.98] hover:border-[#ff5e3a]/50 hover:bg-white/6"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="truncate text-xs font-semibold text-zinc-100">{p.name}</div>
                    <button
                      type="button"
                      onClick={(e) => void handleDeleteSavedProject(e, p.id)}
                      title="Delete recording"
                      className="rounded-lg p-1 text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:bg-red-500/20 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
                    <span className="font-mono">{formatDuration(p.durationMs)}</span>
                    <span className="flex items-center gap-1 text-[#14f195]">
                      <Camera className="h-3 w-3" />
                      {p.telemetryEventCount} pts
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* In-app Floating Overlay Pill (for Browser Mode when Electron native overlay window isn't present) */}
      {!isElectron && (overlayState || previewOverlayOpen) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-7 z-50 flex justify-center px-4">
          <div className="pointer-events-auto">
            <OverlayPill
              state={
                overlayState ?? {
                  phase: 'recording',
                  elapsedMs: 14200,
                  clickCount: 4,
                  telemetryPoints: 852,
                  micLevel: Math.max(0.25, micPreviewLevel),
                  micEnabled,
                }
              }
              onCommand={(cmd) => {
                if (overlayState) {
                  handleOverlayCommandRef.current(cmd);
                } else {
                  showToast(
                    `Overlay "${cmd}" button works live while recording (floats above all apps!)`,
                  );
                  if (cmd === 'stop' || cmd === 'discard') setPreviewOverlayOpen(false);
                }
              }}
            />
          </div>
        </div>
      )}

      {/* In-app Browser Region Selector Modal */}
      {browserRegionModalOpen && (
        <div className="fixed inset-0 z-50">
          <RegionSelectorCanvas
            metrics={{
              id: 0,
              width: window.innerWidth * (window.devicePixelRatio || 1),
              height: window.innerHeight * (window.devicePixelRatio || 1),
              scaleFactor: window.devicePixelRatio || 1,
              bounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
            }}
            onConfirm={(region) => {
              setCustomRegion(region);
              setCaptureMode('region');
              setBrowserRegionModalOpen(false);
              showToast(`Selected custom area (${region.pxWidth} × ${region.pxHeight})`);
            }}
            onCancel={() => setBrowserRegionModalOpen(false)}
          />
        </div>
      )}

      {/* Offscreen live stream consumer so macOS ScreenCaptureKit always pumps live video frames */}
      <video
        ref={screenPumpVideoRef}
        muted
        playsInline
        className="pointer-events-none fixed top-0 left-0 h-px w-px opacity-[0.001]"
      />

      {/* Frosted hydration overlay when opening a 1-click Extension Tab Capture */}
      {hydratingExtRecording && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0c10]/85 backdrop-blur-xl">
          <div className="studio-card flex items-center gap-3 rounded-2xl px-5 py-4 text-sm font-semibold text-white">
            <RefreshCw className="h-4 w-4 animate-spin text-[#ff7b54]" />
            <span>Opening your tab capture in Studio…</span>
          </div>
        </div>
      )}

      {/* Screenshot & Markup Studio Modal */}
      {screenshotOpen && (
        <ScreenshotStudio
          initialImageDataUrl={screenshotSeed}
          onClose={() => setScreenshotOpen(false)}
          onNotify={showToast}
        />
      )}

      {/* VoiceFlow Dictation & Glossary Modal */}
      {voiceFlowOpen && (
        <VoiceFlowStudio
          autoStart={voiceFlowAutoStart}
          onClose={() => {
            setVoiceFlowOpen(false);
            setVoiceFlowAutoStart(false);
          }}
          onSendToNotes={(txt) => {
            setTeleprompterText(txt);
            setTeleprompterOpen(true);
          }}
          onNotify={showToast}
        />
      )}

      {/* Tactile Toast */}
      {toast && (
        <div className="pointer-events-none fixed top-16 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-[#151822]/95 px-4 py-1.5 text-xs font-medium text-white shadow-2xl backdrop-blur-xl">
          {toast}
        </div>
      )}
    </div>
  );
};
