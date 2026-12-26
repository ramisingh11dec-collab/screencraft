import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Braces,
  Camera,
  Circle,
  Command,
  Crosshair,
  Download,
  EyeOff,
  Film,
  Gauge,
  Highlighter,
  Layers,
  Mic,
  MousePointer2,
  Pause,
  Pencil,
  Play,
  Redo2,
  RotateCcw,
  Square,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import type { AspectRatioId, EditorAnnotation } from '@shared/types';
import { playLiveClickSound } from '@/engine/audioEngine';
import { evaluateCameraAtTime } from '@/engine/autoZoom';
import {
  computeStudioFrameRect,
  renderSlideFrame,
  renderStudioFrame,
} from '@/engine/compositor';
import { ASPECT_RATIO_PRESETS } from '@/engine/presets';
import { buildSmoothedCursorTrack } from '@/engine/springCursor';
import {
  getTotalTimelineDurationMs,
  resolveTimelineAt,
} from '@/engine/timelineMapper';
import {
  exportTranscriptAsSrt,
  exportTranscriptAsVtt,
  transcribeMediaLocally,
} from '@/engine/transcriptEngine';
import { useEditorStore } from '@/store/useEditorStore';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import { ExportModal } from './ExportModal';
import { InspectorPanel } from './InspectorPanel';
import { ScreenshotStudio } from './ScreenshotStudio';
import { Timeline } from './Timeline';
import { VoiceFlowStudio } from './VoiceFlowStudio';
import { WorkflowHeader } from './WorkflowHeader';

const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2];

export const EditorView: React.FC = () => {
  const project = useEditorStore((s) => s.project);
  const projectName = useEditorStore((s) => s.projectName);
  const clips = useEditorStore((s) => s.clips);
  const style = useEditorStore((s) => s.style);
  const zoomBlocks = useEditorStore((s) => s.zoomBlocks);
  const annotations = useEditorStore((s) => s.annotations);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const previewMuted = useEditorStore((s) => s.previewMuted);
  const selectedBlockId = useEditorStore((s) => s.selectedBlockId);
  const selectedAnnotationId = useEditorStore((s) => s.selectedAnnotationId);
  const voiceovers = useEditorStore((s) => s.voiceovers);
  const activeDrawTool = useEditorStore((s) => s.activeDrawTool);
  const activeDrawColor = useEditorStore((s) => s.activeDrawColor);
  const activeDrawThickness = useEditorStore((s) => s.activeDrawThickness);

  const setProjectName = useEditorStore((s) => s.setProjectName);
  const updateStyle = useEditorStore((s) => s.updateStyle);
  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);
  const setPreviewMuted = useEditorStore((s) => s.setPreviewMuted);
  const setSelectedBlockId = useEditorStore((s) => s.setSelectedBlockId);
  const closeProject = useEditorStore((s) => s.closeProject);
  const addZoomBlockAt = useEditorStore((s) => s.addZoomBlockAt);
  const updateZoomBlock = useEditorStore((s) => s.updateZoomBlock);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const addAnnotation = useEditorStore((s) => s.addAnnotation);
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const deleteAnnotation = useEditorStore((s) => s.deleteAnnotation);
  const setSelectedAnnotationId = useEditorStore((s) => s.setSelectedAnnotationId);
  const clearAnnotations = useEditorStore((s) => s.clearAnnotations);
  const setActiveDrawTool = useEditorStore((s) => s.setActiveDrawTool);
  const setActiveDrawColor = useEditorStore((s) => s.setActiveDrawColor);
  const setActiveDrawThickness = useEditorStore((s) => s.setActiveDrawThickness);
  const removeAllFillerWords = useEditorStore((s) => s.removeAllFillerWords);
  const shortenAllLongPauses = useEditorStore((s) => s.shortenAllLongPauses);
  const insertSlideAtPlayhead = useEditorStore((s) => s.insertSlideAtPlayhead);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const deleteZoomBlock = useEditorStore((s) => s.deleteZoomBlock);
  const setTranscript = useEditorStore((s) => s.setTranscript);
  const transcript = useEditorStore((s) => s.transcript);

  const [showExport, setShowExport] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showScreenshot, setShowScreenshot] = useState(false);
  const [showVoiceFlow, setShowVoiceFlow] = useState(false);
  const [screenshotSeed, setScreenshotSeed] = useState<string | null>(null);
  const [aimMode, setAimMode] = useState(false);
  const [isAimDragging, setIsAimDragging] = useState(false);
  const [textDraft, setTextDraft] = useState<{
    canvasPctX: number;
    canvasPctY: number;
    normX: number;
    normY: number;
    value: string;
    openedAt: number;
    editId?: string;
  } | null>(null);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);
  const [draggingAnnotationId, setDraggingAnnotationId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [stageBox, setStageBox] = useState<{ w: number; h: number }>({ w: 800, h: 450 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draftAnnotationRef = useRef<EditorAnnotation | null>(null);
  const hoveredAnnotationIdRef = useRef<string | null>(null);
  const draggingAnnotationRef = useRef<{
    id: string;
    offsetX: number;
    offsetY: number;
    liveX: number;
    liveY: number;
    moved: boolean;
  } | null>(null);
  const videoElsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const webcamElsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const voiceoverElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const bgMusicElRef = useRef<HTMLAudioElement | null>(null);
  const primedUrlsRef = useRef<Set<string>>(new Set());
  const syntheticScratchRef = useRef<HTMLCanvasElement | null>(null);
  const lastActiveClipIdRef = useRef<string | null>(null);
  const loopRestartLockRef = useRef<number>(0);
  const lastClickSfxSourceMsRef = useRef<number>(-1);

  // Unique offscreen <video> URLs across all timeline clips (instant cuts between clips!)
  const uniqueVideoUrls = useMemo(() => {
    const urls = new Set<string>();
    for (const c of clips) {
      if (c.kind === 'video' && !c.isSyntheticDemo && c.videoUrl) {
        urls.add(c.videoUrl);
      }
    }
    return Array.from(urls);
  }, [clips]);

  const uniqueWebcamUrls = useMemo(() => {
    const urls = new Set<string>();
    for (const c of clips) {
      if (c.kind === 'video' && c.webcamUrl) {
        urls.add(c.webcamUrl);
      }
    }
    return Array.from(urls);
  }, [clips]);

  // Measure available canvas stage box so <canvas> ALWAYS fits with 0px overlap at every aspect ratio
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageBox({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [videoError, project?.id]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2400);
  }, []);

  const selectedBlock = zoomBlocks.find((b) => b.id === selectedBlockId) ?? null;

  const cursorTrack = useMemo(() => {
    if (!project) return { fps: 60, dtMs: 1000 / 60, samples: [], clicks: [] };
    return buildSmoothedCursorTrack(project.telemetry, style.cursor.smoothing, 60);
  }, [project, style.cursor.smoothing]);

  // Reset error & prime tracker when switching projects, and auto-transcribe if Live Captions requested it
  const autoTranscribedIdRef = useRef<string | null>(null);
  useEffect(() => {
    setVideoError(null);
    primedUrlsRef.current.clear();
    lastActiveClipIdRef.current = null;

    if (
      project?.autoTranscribe &&
      !project.isSyntheticDemo &&
      project.screenVideoUrl &&
      autoTranscribedIdRef.current !== project.id
    ) {
      autoTranscribedIdRef.current = project.id;
      showToast('Auto-transcribing narration locally with On-Device Whisper…');
      void transcribeMediaLocally(project.screenVideoUrl).then((res) => {
        if (useEditorStore.getState().project?.id !== project.id) return;
        if (res.words.length > 0) {
          setTranscript(res.words);
          updateStyle((d) => {
            if (d.captions) d.captions.enabled = true;
          });
          showToast(
            `Auto-captioned ${res.words.filter((w) => !w.isPause).length} words locally via Whisper!`,
          );
        }
      });
    }
  }, [project?.id, project?.autoTranscribe, project?.isSyntheticDemo, project?.screenVideoUrl, setTranscript, showToast, updateStyle]);

  // Helper: pause every backing <video> & <audio> element except the currently active one(s)
  const pauseAllVideosExcept = useCallback((keepVideoUrl?: string, keepWebcamUrl?: string) => {
    videoElsRef.current.forEach((v, url) => {
      if (url !== keepVideoUrl && !v.paused) v.pause();
    });
    webcamElsRef.current.forEach((v, url) => {
      if (url !== keepWebcamUrl && !v.paused) v.pause();
    });
  }, []);

  const pauseAllAuxiliaryAudio = useCallback(() => {
    voiceoverElsRef.current.forEach((a) => {
      if (!a.paused) a.pause();
    });
    if (bgMusicElRef.current && !bgMusicElRef.current.paused) {
      bgMusicElRef.current.pause();
    }
  }, []);

  // Prime first decoded video frame cleanly for MediaRecorder WebMs and appended clips
  const primeVideoElement = useCallback(async (url: string, sv: HTMLVideoElement) => {
    if (primedUrlsRef.current.has(url)) return;
    primedUrlsRef.current.add(url);

    if (sv.readyState >= 1 && sv.videoWidth === 0 && sv.videoHeight === 0) {
      if (url === useEditorStore.getState().project?.screenVideoUrl) {
        setVideoError(
          'This recording has no video track (audio only). Delete it and record a fresh take.',
        );
      }
      return;
    }

    try {
      sv.muted = true;
      await sv.play();
      await new Promise<void>((resolve) => {
        const rvfc = (
          sv as HTMLVideoElement & {
            requestVideoFrameCallback?: (cb: () => void) => number;
          }
        ).requestVideoFrameCallback;
        if (typeof rvfc === 'function') {
          rvfc.call(sv, () => resolve());
          setTimeout(resolve, 250);
        } else {
          setTimeout(resolve, 140);
        }
      });
      const st = useEditorStore.getState();
      const resolved = resolveTimelineAt(st.currentTimeMs, st.clips);
      const isActivePlaying =
        st.isPlaying &&
        resolved?.kind === 'video' &&
        !resolved.clip.isSyntheticDemo &&
        resolved.clip.videoUrl === url;
      if (!isActivePlaying) {
        sv.pause();
      }
      sv.muted =
        st.previewMuted || (resolved?.kind === 'video' ? Boolean(resolved.clip.muted) : false);
    } catch {
      sv.muted = useEditorStore.getState().previewMuted;
    }
  }, []);

  // Helper to start/resume media at an exact output timeline position
  const resumeAtOutputMs = useCallback(
    (outMs: number) => {
      const st = useEditorStore.getState();
      const resolved = resolveTimelineAt(outMs, st.clips);
      if (!resolved || resolved.kind !== 'video' || resolved.clip.isSyntheticDemo) {
        pauseAllVideosExcept();
        lastActiveClipIdRef.current = null;
        return;
      }

      const { clip, sourceTimeMs } = resolved;
      const targetSec = Math.max(0, sourceTimeMs / 1000);
      const effRate = Math.max(0.25, Math.min(4, (clip.speed || 1) * st.playbackRate));
      const effMuted = Boolean(clip.muted || st.previewMuted);

      pauseAllVideosExcept(clip.videoUrl, clip.webcamUrl);
      lastActiveClipIdRef.current = clip.id;

      const sv = videoElsRef.current.get(clip.videoUrl);
      if (sv) {
        sv.muted = effMuted;
        sv.playbackRate = effRate;
        if (Number.isFinite(targetSec) && Math.abs(sv.currentTime - targetSec) > 0.06) {
          sv.currentTime = targetSec;
        }
        if (sv.paused || sv.ended) {
          void sv.play().catch(() => {});
        }
      }

      if (clip.webcamUrl) {
        const wv = webcamElsRef.current.get(clip.webcamUrl);
        if (wv) {
          wv.playbackRate = effRate;
          if (Number.isFinite(targetSec) && Math.abs(wv.currentTime - targetSec) > 0.06) {
            wv.currentTime = targetSec;
          }
          if (wv.paused || wv.ended) {
            void wv.play().catch(() => {});
          }
        }
      }
    },
    [pauseAllVideosExcept],
  );

  // Global Keyboard-First Shortcuts (Cmd+K, Cmd+E, Space, S/C Split, Z Zoom, X Delete, Undo/Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowPalette((prev) => !prev);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setIsPlaying(false);
        setShowExport(true);
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        const st = useEditorStore.getState();
        if (st.activeDrawTool !== 'select') {
          st.setActiveDrawTool('select');
          return;
        }
      }
      if (e.code === 'Space') {
        e.preventDefault();
        const st = useEditorStore.getState();
        st.setIsPlaying(!st.isPlaying);
      } else if (
        (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'c') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        const ok = splitAtPlayhead();
        if (ok) {
          showToast('Split clip at playhead');
        }
      } else if (e.key.toLowerCase() === 'z' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const st = useEditorStore.getState();
        const resolved = resolveTimelineAt(st.currentTimeMs, st.clips);
        const srcMs =
          resolved?.kind === 'video' && resolved.clip.isPrimaryRecording
            ? resolved.sourceTimeMs
            : st.currentTimeMs;
        addZoomBlockAt(srcMs);
        showToast('Added 2.0× zoom at playhead');
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        const st = useEditorStore.getState();
        if (st.selectedAnnotationId) {
          e.preventDefault();
          deleteAnnotation(st.selectedAnnotationId);
          showToast('Deleted selected annotation');
        }
      } else if (e.key.toLowerCase() === 'x' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const st = useEditorStore.getState();
        if (st.selectedClipId && st.clips.length > 1) {
          e.preventDefault();
          if (deleteClip(st.selectedClipId)) showToast('Ripple-deleted selected clip');
        } else if (st.selectedBlockId) {
          e.preventDefault();
          deleteZoomBlock(st.selectedBlockId);
          showToast('Removed selected zoom block');
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          useEditorStore.temporal.getState().redo();
          showToast('Redid last change');
        } else {
          useEditorStore.temporal.getState().undo();
          showToast('Undid last change');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [addZoomBlockAt, deleteAnnotation, deleteClip, deleteZoomBlock, setIsPlaying, showToast, splitAtPlayhead]);

  // Keep preview mute, clip volume, bg music volume & playbackRate synced
  useEffect(() => {
    const resolved = resolveTimelineAt(currentTimeMs, clips);
    if (resolved?.kind === 'video' && !resolved.clip.isSyntheticDemo) {
      const sv = videoElsRef.current.get(resolved.clip.videoUrl);
      const effRate = Math.max(0.25, Math.min(4, (resolved.clip.speed || 1) * playbackRate));
      if (sv) {
        sv.muted = Boolean(resolved.clip.muted || previewMuted);
        sv.volume = Math.max(0, Math.min(1, resolved.clip.volume ?? 1));
        sv.playbackRate = effRate;
      }
      if (resolved.clip.webcamUrl) {
        const wv = webcamElsRef.current.get(resolved.clip.webcamUrl);
        if (wv) wv.playbackRate = effRate;
      }
    }
    if (bgMusicElRef.current) {
      bgMusicElRef.current.muted = previewMuted;
      bgMusicElRef.current.volume = Math.max(0, Math.min(1, style.audio?.bgMusicVolume ?? 0.18));
    }
    voiceoverElsRef.current.forEach((a) => {
      a.muted = previewMuted;
    });
  }, [previewMuted, playbackRate, clips, currentTimeMs, style.audio?.bgMusicVolume]);

  // Sync backing video elements when seeking while paused
  useEffect(() => {
    if (isPlaying) return;
    const resolved = resolveTimelineAt(currentTimeMs, clips);
    if (!resolved || resolved.kind !== 'video' || resolved.clip.isSyntheticDemo) return;
    const targetSec = Math.max(0, resolved.sourceTimeMs / 1000);
    const sv = videoElsRef.current.get(resolved.clip.videoUrl);
    if (
      sv &&
      sv.readyState >= 2 &&
      Number.isFinite(targetSec) &&
      Math.abs(sv.currentTime - targetSec) > 0.04
    ) {
      sv.currentTime = targetSec;
    }
    if (resolved.clip.webcamUrl) {
      const wv = webcamElsRef.current.get(resolved.clip.webcamUrl);
      if (
        wv &&
        wv.readyState >= 2 &&
        Number.isFinite(targetSec) &&
        Math.abs(wv.currentTime - targetSec) > 0.04
      ) {
        wv.currentTime = targetSec;
      }
    }
  }, [currentTimeMs, isPlaying, clips]);

  // Start/pause hidden video & auxiliary audio elements when Play/Pause toggles
  useEffect(() => {
    if (isPlaying) {
      resumeAtOutputMs(useEditorStore.getState().currentTimeMs);
      if (bgMusicElRef.current && useEditorStore.getState().style.audio?.bgMusicUrl) {
        bgMusicElRef.current.muted = useEditorStore.getState().previewMuted;
        bgMusicElRef.current.volume = Math.max(
          0,
          Math.min(1, useEditorStore.getState().style.audio?.bgMusicVolume ?? 0.18),
        );
        void bgMusicElRef.current.play().catch(() => {});
      }
    } else {
      pauseAllVideosExcept();
      pauseAllAuxiliaryAudio();
    }
  }, [isPlaying, resumeAtOutputMs, pauseAllVideosExcept, pauseAllAuxiliaryAudio]);

  // 60 FPS Live Canvas Preview Render Loop (unified multi-clip video + Studio slides + Loop 2+ audio!)
  useEffect(() => {
    if (!project) return;
    if (project.isSyntheticDemo && !syntheticScratchRef.current) {
      const c = document.createElement('canvas');
      c.width = 1280;
      c.height = 720;
      syntheticScratchRef.current = c;
    }

    let rafId = 0;
    let lastPerf = performance.now();

    const preset =
      ASPECT_RATIO_PRESETS.find((p) => p.id === style.aspectRatio) ?? ASPECT_RATIO_PRESETS[0];
    const previewScale = 720 / Math.min(preset.width, preset.height);
    const canvasW = Math.round(preset.width * Math.min(1, previewScale));
    const canvasH = Math.round(preset.height * Math.min(1, previewScale));

    const canvas = canvasRef.current;
    if (canvas && (canvas.width !== canvasW || canvas.height !== canvasH)) {
      canvas.width = canvasW;
      canvas.height = canvasH;
    }

    const tick = (now: number) => {
      const dt = Math.min(50, now - lastPerf);
      lastPerf = now;

      const state = useEditorStore.getState();
      const totalOutputMs = Math.max(100, getTotalTimelineDurationMs(state.clips));
      let outTimeMs = state.currentTimeMs;

      if (state.isPlaying) {
        const prevResolved = resolveTimelineAt(outTimeMs, state.clips);
        outTimeMs += dt * state.playbackRate;

        // Check if active video element hit its natural EOF slightly before declared end
        let hitLastClipNaturalEnd = false;
        if (prevResolved?.kind === 'video' && !prevResolved.clip.isSyntheticDemo) {
          const prevSv = videoElsRef.current.get(prevResolved.clip.videoUrl);
          if (prevSv && prevSv.ended && now - loopRestartLockRef.current > 250) {
            if (prevResolved.clipIndex < state.clips.length - 1) {
              // Smoothly jump into the next clip on the magnetic timeline!
              outTimeMs = prevResolved.endOutMs + 1;
            } else {
              hitLastClipNaturalEnd = true;
            }
          }
        }

        if (outTimeMs >= totalOutputMs || hitLastClipNaturalEnd) {
          loopRestartLockRef.current = now;
          outTimeMs = 0;
          const loopStart = resolveTimelineAt(0, state.clips);
          if (loopStart?.kind === 'video' && !loopStart.clip.isSyntheticDemo) {
            const sv = videoElsRef.current.get(loopStart.clip.videoUrl);
            const effRate = Math.max(
              0.25,
              Math.min(4, (loopStart.clip.speed || 1) * state.playbackRate),
            );
            pauseAllVideosExcept(loopStart.clip.videoUrl, loopStart.clip.webcamUrl);
            lastActiveClipIdRef.current = loopStart.clip.id;
            if (sv) {
              // Explicitly seek AND call play() so audio ALWAYS continues on Loop 2, Loop 3, etc.!
              sv.muted = Boolean(loopStart.clip.muted || state.previewMuted);
              sv.playbackRate = effRate;
              sv.currentTime = Math.max(0, loopStart.sourceTimeMs / 1000);
              void sv.play().catch(() => {});
            }
            if (loopStart.clip.webcamUrl) {
              const wv = webcamElsRef.current.get(loopStart.clip.webcamUrl);
              if (wv) {
                wv.playbackRate = effRate;
                wv.currentTime = Math.max(0, loopStart.sourceTimeMs / 1000);
                void wv.play().catch(() => {});
              }
            }
          } else {
            pauseAllVideosExcept();
            lastActiveClipIdRef.current = null;
          }
        } else {
          const currResolved = resolveTimelineAt(outTimeMs, state.clips);
          if (!currResolved || currResolved.kind === 'slide' || currResolved.clip.isSyntheticDemo) {
            pauseAllVideosExcept();
            lastActiveClipIdRef.current = null;
          } else {
            const { clip, sourceTimeMs } = currResolved;
            const enteringClip = lastActiveClipIdRef.current !== clip.id;
            const targetSec = sourceTimeMs / 1000;
            const effRate = Math.max(0.25, Math.min(4, (clip.speed || 1) * state.playbackRate));
            const effMuted = Boolean(clip.muted || state.previewMuted);

            if (enteringClip) {
              pauseAllVideosExcept(clip.videoUrl, clip.webcamUrl);
            }

            const sv = videoElsRef.current.get(clip.videoUrl);
            if (sv) {
              const voDuck = state.voiceovers.some(
                (vo) => outTimeMs >= vo.startOutMs && outTimeMs <= vo.startOutMs + vo.durationMs,
              )
                ? 0.25
                : 1.0;
              sv.muted = effMuted;
              sv.volume = Math.max(0, Math.min(1, (clip.volume ?? 1) * voDuck));
              sv.playbackRate = effRate;
              if (enteringClip || sv.paused || sv.ended) {
                sv.currentTime = Math.max(0, targetSec);
                void sv.play().catch(() => {});
              } else if (Math.abs(sv.currentTime - targetSec) > 0.28) {
                sv.currentTime = Math.max(0, targetSec);
              }
            }
            if (clip.webcamUrl) {
              const wv = webcamElsRef.current.get(clip.webcamUrl);
              if (wv) {
                wv.playbackRate = effRate;
                if (enteringClip || wv.paused || wv.ended) {
                  wv.currentTime = Math.max(0, targetSec);
                  void wv.play().catch(() => {});
                }
              }
            }
            lastActiveClipIdRef.current = clip.id;
          }
        }

        // Synchronize Punch-In Voiceovers & Looping Background Music live in Studio preview
        for (const vo of state.voiceovers) {
          const el = voiceoverElsRef.current.get(vo.id);
          if (!el) continue;
          const inWindow = outTimeMs >= vo.startOutMs && outTimeMs <= vo.startOutMs + vo.durationMs;
          if (inWindow) {
            const targetVoSec = Math.max(0, (outTimeMs - vo.startOutMs) / 1000);
            el.muted = state.previewMuted;
            el.volume = Math.max(0, Math.min(1, vo.volume ?? 1));
            el.playbackRate = Math.max(0.25, Math.min(4, state.playbackRate));
            if (el.paused || Math.abs(el.currentTime - targetVoSec) > 0.25) {
              el.currentTime = targetVoSec;
              if (el.paused) void el.play().catch(() => {});
            }
          } else if (!el.paused) {
            el.pause();
          }
        }
        if (bgMusicElRef.current && state.style.audio?.bgMusicUrl) {
          bgMusicElRef.current.muted = state.previewMuted;
          bgMusicElRef.current.volume = Math.max(0, Math.min(1, state.style.audio.bgMusicVolume ?? 0.18));
          if (bgMusicElRef.current.paused) {
            void bgMusicElRef.current.play().catch(() => {});
          }
        }

        state.setCurrentTimeMs(outTimeMs);
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx && canvasRef.current) {
        const frame = resolveTimelineAt(outTimeMs, state.clips);
        if (frame?.kind === 'slide') {
          renderSlideFrame({
            ctx,
            width: canvasRef.current.width,
            height: canvasRef.current.height,
            slide: frame.clip,
            slideLocalMs: frame.localOutMs,
            style: state.style,
          });
        } else if (frame?.kind === 'video') {
          const isPrimary = Boolean(frame.clip.isPrimaryRecording);
          const sv = !frame.clip.isSyntheticDemo
            ? (videoElsRef.current.get(frame.clip.videoUrl) ?? null)
            : null;
          const wv = frame.clip.webcamUrl
            ? (webcamElsRef.current.get(frame.clip.webcamUrl) ?? null)
            : null;

          // Trigger tactile live Click SFX when passing a click timestamp during playback
          if (
            state.isPlaying &&
            isPrimary &&
            state.style.cursor.clickSound &&
            !state.previewMuted
          ) {
            const prevSrc = lastClickSfxSourceMsRef.current;
            if (prevSrc >= 0 && frame.sourceTimeMs >= prevSrc && frame.sourceTimeMs - prevSrc < 120) {
              for (const ev of project.telemetry.events) {
                if (ev.type === 'click' && ev.t > prevSrc && ev.t <= frame.sourceTimeMs) {
                  playLiveClickSound(state.style.audio?.clickSoundVolume ?? 0.45);
                  break;
                }
              }
            }
            lastClickSfxSourceMsRef.current = frame.sourceTimeMs;
          } else {
            lastClickSfxSourceMsRef.current = -1;
          }

          const activeCamSeg = state.cameraLayouts.find(
            (seg) => outTimeMs >= seg.startOutMs && outTimeMs <= seg.endOutMs,
          );

          const dragAnn = draggingAnnotationRef.current;
          const renderAnnotations = dragAnn
            ? state.annotations.map((ann) =>
                ann.id === dragAnn.id
                  ? { ...ann, points: [{ x: dragAnn.liveX, y: dragAnn.liveY }] }
                  : ann,
              )
            : state.annotations;

          renderStudioFrame({
            ctx,
            width: canvasRef.current.width,
            height: canvasRef.current.height,
            timeMs: frame.sourceTimeMs,
            style: state.style,
            zoomBlocks: isPrimary ? state.zoomBlocks : [],
            cursorTrack,
            source: sv && sv.readyState >= 2 ? sv : null,
            sourceWidth: sv?.videoWidth ?? 0,
            sourceHeight: sv?.videoHeight ?? 0,
            cropRegion: isPrimary ? project.telemetry.cropRegion : undefined,
            webcamSource: wv && wv.readyState >= 2 ? wv : null,
            webcamWidth: wv?.videoWidth ?? 0,
            webcamHeight: wv?.videoHeight ?? 0,
            cameraLayoutOverride: activeCamSeg?.layout,
            isSyntheticDemo: frame.clip.isSyntheticDemo,
            applyTelemetry: isPrimary,
            telemetryEvents: isPrimary ? project.telemetry.events : undefined,
            transcriptWords: isPrimary ? state.transcript : undefined,
            outputTimeMs: outTimeMs,
            annotations: renderAnnotations,
            draftAnnotation: draftAnnotationRef.current,
            hoveredAnnotationId: hoveredAnnotationIdRef.current,
            selectedAnnotationId: state.selectedAnnotationId,
            syntheticScratch: syntheticScratchRef.current,
          });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [project, style.aspectRatio, cursorTrack, pauseAllVideosExcept]);

  if (!project) return null;

  const resolvedNow = resolveTimelineAt(currentTimeMs, clips);
  const rawCamera =
    resolvedNow?.kind === 'video' && resolvedNow.clip.isPrimaryRecording
      ? evaluateCameraAtTime(resolvedNow.sourceTimeMs, zoomBlocks)
      : { scale: 1, cx: 0.5, cy: 0.5, activeBlockId: null };
  const activeZoomMode = style.zoomMode ?? 'camera';
  const activeCamera =
    activeZoomMode === 'loupe'
      ? { scale: 1, cx: 0.5, cy: 0.5, activeBlockId: rawCamera.activeBlockId }
      : activeZoomMode === 'both'
        ? {
            scale: 1 + (rawCamera.scale - 1) * 0.45,
            cx: rawCamera.cx,
            cy: rawCamera.cy,
            activeBlockId: rawCamera.activeBlockId,
          }
        : rawCamera;

  const aspectPreset =
    ASPECT_RATIO_PRESETS.find((p) => p.id === style.aspectRatio) ?? ASPECT_RATIO_PRESETS[0];
  const aspectRatio = aspectPreset.width / aspectPreset.height;
  const maxStageW = Math.max(120, stageBox.w - 8);
  const maxStageH = Math.max(120, stageBox.h - 8);
  let fittedCanvasW = maxStageW;
  let fittedCanvasH = fittedCanvasW / aspectRatio;
  if (fittedCanvasH > maxStageH) {
    fittedCanvasH = maxStageH;
    fittedCanvasW = fittedCanvasH * aspectRatio;
  }
  fittedCanvasW = Math.floor(fittedCanvasW);
  fittedCanvasH = Math.floor(fittedCanvasH);

  // Convert pointer coordinates on the preview canvas into normalized [0, 1] video frame space
  // (accounting for Studio padding AND active Auto-Zoom crop so drawings & blurs lock pixel-exact!)
  const canvasEventToVideoNorm = (
    e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cw = canvasRef.current?.width || 1280;
    const ch = canvasRef.current?.height || 720;
    const canvasX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * cw;
    const canvasY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * ch;

    const isPrimary = resolvedNow?.kind === 'video' && Boolean(resolvedNow.clip.isPrimaryRecording);
    const sv =
      resolvedNow?.kind === 'video' && !resolvedNow.clip.isSyntheticDemo
        ? videoElsRef.current.get(resolvedNow.clip.videoUrl)
        : null;
    const srcW = sv?.videoWidth || project.telemetry.display.width || 1920;
    const srcH = sv?.videoHeight || project.telemetry.display.height || 1080;

    const { frameX, frameY, frameW, frameH } = computeStudioFrameRect(
      cw,
      ch,
      style.paddingPct,
      srcW,
      srcH,
      isPrimary ? project.telemetry.cropRegion : undefined,
      style.deviceFrame ?? 'none',
    );
    const cropW = 1 / activeCamera.scale;
    const cropH = 1 / activeCamera.scale;
    const cropLeft = activeCamera.cx - cropW / 2;
    const cropTop = activeCamera.cy - cropH / 2;

    const fx = Math.max(0, Math.min(1, (canvasX - frameX) / Math.max(1, frameW)));
    const fy = Math.max(0, Math.min(1, (canvasY - frameY) / Math.max(1, frameH)));
    const nx = Math.max(0, Math.min(1, cropLeft + fx * cropW));
    const ny = Math.max(0, Math.min(1, cropTop + fy * cropH));
    return {
      x: Number(nx.toFixed(4)),
      y: Number(ny.toFixed(4)),
      pctX: Math.max(4, Math.min(92, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100)),
      pctY: Math.max(6, Math.min(92, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100)),
    };
  };

  // Convert pointer coordinates on the preview canvas into normalized [0, 1] focal point
  const canvasEventToNormalized = (
    e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
    return { x: Number(nx.toFixed(3)), y: Number(ny.toFixed(3)) };
  };

  // Hit-test currently visible placed Text callouts on the preview canvas (for hover grab & drag-to-move!)
  const hitTestTextAnnotation = (
    e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>,
  ): EditorAnnotation | null => {
    const canvas = canvasRef.current;
    if (!canvas || resolvedNow?.kind !== 'video') return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const cw = canvas.width || 1280;
    const ch = canvas.height || 720;
    const canvasX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * cw;
    const canvasY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * ch;

    const isPrimary = Boolean(resolvedNow.clip.isPrimaryRecording);
    const sv = !resolvedNow.clip.isSyntheticDemo
      ? videoElsRef.current.get(resolvedNow.clip.videoUrl)
      : null;
    const srcW = sv?.videoWidth || project.telemetry.display.width || 1920;
    const srcH = sv?.videoHeight || project.telemetry.display.height || 1080;

    const { frameX, frameY, frameW, frameH } = computeStudioFrameRect(
      cw,
      ch,
      style.paddingPct,
      srcW,
      srcH,
      isPrimary ? project.telemetry.cropRegion : undefined,
      style.deviceFrame ?? 'none',
    );
    const cropW = 1 / activeCamera.scale;
    const cropH = 1 / activeCamera.scale;
    const cropLeft = activeCamera.cx - cropW / 2;
    const cropTop = activeCamera.cy - cropH / 2;
    const toFrameX = (nx: number) => frameX + ((nx - cropLeft) / cropW) * frameW;
    const toFrameY = (ny: number) => frameY + ((ny - cropTop) / cropH) * frameH;
    const resolutionScale = ch / 1080;
    const ctx = canvas.getContext('2d');

    for (let i = annotations.length - 1; i >= 0; i--) {
      const ann = annotations[i];
      if (ann.kind !== 'text' || !ann.text || !ann.points[0]) continue;
      if (currentTimeMs < ann.startMs || currentTimeMs > ann.endMs) continue;
      const thickMult = ann.thickness === 'sm' ? 0.72 : ann.thickness === 'lg' ? 1.55 : 1;
      const fontSize = Math.max(14, Math.round(28 * thickMult * resolutionScale));
      const tPadX = Math.round(fontSize * 0.55);
      const tPadY = Math.round(fontSize * 0.34);
      let tw = ann.text.length * fontSize * 0.6;
      if (ctx) {
        ctx.save();
        ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
        tw = ctx.measureText(ann.text).width;
        ctx.restore();
      }
      const boxW = tw + tPadX * 2;
      const boxH = fontSize + tPadY * 2;
      const tx = toFrameX(ann.points[0].x);
      const ty = toFrameY(ann.points[0].y);
      const pad = Math.round(6 * resolutionScale);
      if (
        canvasX >= tx - tPadX - pad &&
        canvasX <= tx - tPadX + boxW + pad &&
        canvasY >= ty - boxH / 2 - pad &&
        canvasY <= ty + boxH / 2 + pad
      ) {
        return ann;
      }
    }
    return null;
  };

  const commitTextDraft = () => {
    if (!textDraft) return;
    const txt = textDraft.value.trim();
    if (textDraft.editId) {
      if (txt) {
        updateAnnotation(textDraft.editId, { text: txt });
        showToast('Updated text callout');
      } else {
        deleteAnnotation(textDraft.editId);
        showToast('Removed empty text callout');
      }
    } else if (txt) {
      const totalMs = Math.max(1000, getTotalTimelineDurationMs(clips));
      const startMs = Math.max(0, Math.round(currentTimeMs));
      const endMs = Math.min(totalMs, startMs + 3500);
      addAnnotation({
        kind: 'text',
        startMs,
        endMs: Math.max(startMs + 500, endMs),
        color: activeDrawColor,
        thickness: activeDrawThickness,
        points: [{ x: textDraft.normX, y: textDraft.normY }],
        text: txt,
      });
      showToast('Added text callout — hover & drag anytime to reposition');
    }
    setTextDraft(null);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Allow grabbing & dragging placed Text callouts immediately in BOTH Select and Text modes!
    if ((activeDrawTool === 'select' || activeDrawTool === 'text') && resolvedNow?.kind === 'video') {
      const hitText = hitTestTextAnnotation(e);
      if (hitText && hitText.points[0]) {
        e.preventDefault();
        e.stopPropagation();
        setIsPlaying(false);
        setSelectedAnnotationId(hitText.id);
        const pt = canvasEventToVideoNorm(e);
        draggingAnnotationRef.current = {
          id: hitText.id,
          offsetX: pt.x - hitText.points[0].x,
          offsetY: pt.y - hitText.points[0].y,
          liveX: hitText.points[0].x,
          liveY: hitText.points[0].y,
          moved: false,
        };
        setDraggingAnnotationId(hitText.id);
        hoveredAnnotationIdRef.current = hitText.id;
        setHoveredAnnotationId(hitText.id);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        return;
      }
    }

    if (activeDrawTool !== 'select' && resolvedNow?.kind === 'video') {
      setIsPlaying(false);
      const pt = canvasEventToVideoNorm(e);
      if (activeDrawTool === 'text') {
        e.preventDefault();
        e.stopPropagation();
        setTextDraft({
          canvasPctX: pt.pctX,
          canvasPctY: pt.pctY,
          normX: pt.x,
          normY: pt.y,
          value: '',
          openedAt: performance.now(),
        });
        return;
      }
      const totalMs = Math.max(1000, getTotalTimelineDurationMs(clips));
      const startMs = Math.max(0, Math.round(currentTimeMs));
      const defaultSpan = activeDrawTool === 'blur' ? totalMs : Math.min(totalMs, startMs + 3500);
      draftAnnotationRef.current = {
        id: 'draft',
        kind: activeDrawTool,
        startMs: activeDrawTool === 'blur' ? 0 : startMs,
        endMs: Math.max(startMs + 500, defaultSpan),
        color: activeDrawColor,
        thickness: activeDrawThickness,
        points: [{ x: pt.x, y: pt.y }],
        blurRadius: activeDrawTool === 'blur' ? 14 : undefined,
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic event capture errors
      }
      return;
    }

    if (aimMode && selectedBlock) {
      setIsPlaying(false);
      setIsAimDragging(true);
      const pt = canvasEventToNormalized(e);
      updateZoomBlock(selectedBlock.id, { x: pt.x, y: pt.y });
      return;
    }
    if (selectedAnnotationId) {
      setSelectedAnnotationId(null);
    }
    setIsPlaying(!isPlaying);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingAnnotationRef.current) {
      const drag = draggingAnnotationRef.current;
      const pt = canvasEventToVideoNorm(e);
      const nx = Math.max(0.02, Math.min(0.96, Number((pt.x - drag.offsetX).toFixed(4))));
      const ny = Math.max(0.04, Math.min(0.96, Number((pt.y - drag.offsetY).toFixed(4))));
      if (Math.hypot(nx - drag.liveX, ny - drag.liveY) >= 0.002) {
        drag.moved = true;
      }
      drag.liveX = nx;
      drag.liveY = ny;
      return;
    }

    if (draftAnnotationRef.current) {
      const pt = canvasEventToVideoNorm(e);
      const draft = draftAnnotationRef.current;
      if (
        draft.kind === 'arrow' ||
        draft.kind === 'box' ||
        draft.kind === 'circle' ||
        draft.kind === 'blur'
      ) {
        if (draft.points.length === 1) draft.points.push({ x: pt.x, y: pt.y });
        else draft.points[1] = { x: pt.x, y: pt.y };
      } else {
        const last = draft.points[draft.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.004) {
          draft.points.push({ x: pt.x, y: pt.y });
        }
      }
      return;
    }

    if (isAimDragging && aimMode && selectedBlock) {
      const pt = canvasEventToNormalized(e);
      updateZoomBlock(selectedBlock.id, { x: pt.x, y: pt.y });
      return;
    }

    // Hover feedback for draggable placed Text callouts
    if (activeDrawTool === 'select' || activeDrawTool === 'text') {
      const hit = hitTestTextAnnotation(e);
      const nextId = hit?.id ?? null;
      if (nextId !== hoveredAnnotationIdRef.current) {
        hoveredAnnotationIdRef.current = nextId;
        setHoveredAnnotationId(nextId);
      }
    } else if (hoveredAnnotationIdRef.current) {
      hoveredAnnotationIdRef.current = null;
      setHoveredAnnotationId(null);
    }
  };

  const handleCanvasPointerUp = () => {
    if (draggingAnnotationRef.current) {
      const drag = draggingAnnotationRef.current;
      draggingAnnotationRef.current = null;
      setDraggingAnnotationId(null);
      if (drag.moved) {
        updateAnnotation(drag.id, { points: [{ x: drag.liveX, y: drag.liveY }] });
      }
      return;
    }

    if (draftAnnotationRef.current) {
      const finished = draftAnnotationRef.current;
      draftAnnotationRef.current = null;
      const isShape =
        finished.kind === 'arrow' ||
        finished.kind === 'box' ||
        finished.kind === 'circle' ||
        finished.kind === 'blur';
      const valid = isShape
        ? finished.points.length >= 2 &&
          Math.hypot(
            finished.points[1].x - finished.points[0].x,
            finished.points[1].y - finished.points[0].y,
          ) >= 0.015
        : finished.points.length >= 1;
      if (valid) {
        const { id: _ignore, ...rest } = finished;
        addAnnotation(rest);
        showToast(
          finished.kind === 'blur'
            ? 'Added Privacy Blur region (baked into export)'
            : `Added ${finished.kind} annotation`,
        );
      }
      return;
    }

    if (isAimDragging && selectedBlock) {
      setIsAimDragging(false);
      showToast(
        `Zoom target set to (${Math.round(selectedBlock.x * 100)}%, ${Math.round(selectedBlock.y * 100)}%)`,
      );
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    // Double-click any placed text callout to edit it in-place
    const hitText = hitTestTextAnnotation(e);
    if (hitText && hitText.points[0]) {
      e.preventDefault();
      const pt = canvasEventToVideoNorm(e);
      setIsPlaying(false);
      setTextDraft({
        canvasPctX: pt.pctX,
        canvasPctY: pt.pctY,
        normX: hitText.points[0].x,
        normY: hitText.points[0].y,
        value: hitText.text || '',
        openedAt: performance.now(),
        editId: hitText.id,
      });
      return;
    }
    if (activeDrawTool !== 'select') return;
    if (resolvedNow?.kind !== 'video' || !resolvedNow.clip.isPrimaryRecording) return;
    const pt = canvasEventToNormalized(e);
    addZoomBlockAt(resolvedNow.sourceTimeMs, pt.x, pt.y);
    showToast(`Added 2.0× zoom at ${(resolvedNow.sourceTimeMs / 1000).toFixed(1)}s`);
  };

  const cyclePlaybackSpeed = () => {
    const idx = PLAYBACK_SPEEDS.indexOf(playbackRate);
    const next = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length];
    setPlaybackRate(next);
    showToast(`Preview speed: ${next}×`);
  };

  const handleExportMcpBundle = async () => {
    if (window.electronAPI) {
      const saved = await window.electronAPI.exportBundle({
        projectName,
        telemetry: project.telemetry,
        zoomBlocks,
        clips,
        transcript,
        style,
      });
      if (saved) showToast('Saved project JSON bundle');
    } else {
      const blob = new Blob(
        [
          JSON.stringify(
            {
              schemaVersion: '1.2.0',
              projectName,
              telemetry: project.telemetry,
              zoomBlocks,
              clips,
              transcript,
              style,
            },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      );
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-bundle.json`;
      a.click();
      showToast('Downloaded project JSON bundle');
    }
  };

  const paletteCommands: PaletteCommand[] = [
    {
      id: 'split',
      category: 'Timeline',
      label: 'Split Video Clip at Playhead',
      shortcut: 'S / C',
      keywords: 'cut slice trim',
      run: () => {
        if (splitAtPlayhead()) showToast('Split clip at playhead');
      },
    },
    {
      id: 'add-slide',
      category: 'Timeline',
      label: 'Insert Framed Studio Slide',
      keywords: 'title chapter card',
      run: () => {
        insertSlideAtPlayhead('title');
        showToast('Inserted Studio Slide');
      },
    },
    {
      id: 'add-zoom',
      category: 'Zoom',
      label: 'Add 2.0× Zoom at Playhead',
      shortcut: 'Z',
      run: () => {
        const srcMs =
          resolvedNow?.kind === 'video' && resolvedNow.clip.isPrimaryRecording
            ? resolvedNow.sourceTimeMs
            : currentTimeMs;
        addZoomBlockAt(srcMs);
        showToast('Added 2.0× zoom');
      },
    },
    {
      id: 'toggle-loupe',
      category: 'Zoom',
      label: 'Toggle Optical Focus Lens',
      keywords: 'lens loupe magnify zoom',
      run: () => {
        updateStyle((d) => {
          d.zoomMode = d.zoomMode === 'loupe' ? 'camera' : 'loupe';
        });
        showToast('Toggled Optical Focus Lens');
      },
    },
    {
      id: 'toggle-captions',
      category: 'Script',
      label: 'Toggle Burn-In Animated Captions',
      keywords: 'subtitles transcript text',
      run: () => {
        updateStyle((d) => {
          if (d.captions) d.captions.enabled = !d.captions.enabled;
        });
        showToast('Toggled Captions');
      },
    },
    {
      id: 'remove-fillers',
      category: 'Script',
      label: 'Trim All Filler Words (um, uh, like)',
      keywords: 'transcript script clean cut',
      run: () => {
        const n = removeAllFillerWords();
        showToast(n > 0 ? `Trimmed ${n} filler words` : 'No filler words remaining');
      },
    },
    {
      id: 'shorten-pauses',
      category: 'Script',
      label: 'Tighten All Long Pauses',
      keywords: 'silence gap trim script',
      run: () => {
        const n = shortenAllLongPauses();
        showToast(n > 0 ? `Tightened ${n} pauses` : 'No long pauses remaining');
      },
    },
    {
      id: 'frame-macbook',
      category: 'Look',
      label: 'Frame in MacBook Bezel',
      keywords: 'device laptop mockup',
      run: () => {
        updateStyle((d) => {
          d.deviceFrame = d.deviceFrame === 'macbook' ? 'none' : 'macbook';
        });
        showToast('Toggled MacBook device frame');
      },
    },
    {
      id: 'toggle-keycaps',
      category: 'Look',
      label: 'Toggle On-Screen Keystroke Keycaps',
      keywords: 'shortcuts keyboard overlay',
      run: () => {
        updateStyle((d) => {
          if (d.keycaps) d.keycaps.enabled = !d.keycaps.enabled;
        });
        showToast('Toggled Keystroke Keycaps');
      },
    },
    {
      id: 'toggle-voice-polish',
      category: 'Audio',
      label: 'Toggle Broadcast Voice Polish (-14 LUFS)',
      keywords: 'noise de-esser loudness mic',
      run: () => {
        updateStyle((d) => {
          if (d.audio) d.audio.voicePolish = !d.audio.voicePolish;
        });
        showToast('Toggled Voice Polish');
      },
    },
    {
      id: 'open-voiceflow',
      category: 'Voice',
      label: 'Open VoiceFlow Dictation & Custom Glossary',
      shortcut: '⌘⇧D',
      keywords: 'dictate voice prompt speech glossary',
      run: () => setShowVoiceFlow(true),
    },
    {
      id: 'screenshot-frame',
      category: 'Capture',
      label: 'Open Current Frame in Screenshot Markup Studio',
      keywords: 'png copy annotate capture',
      run: () => {
        const url = canvasRef.current?.toDataURL('image/png') ?? null;
        setScreenshotSeed(url);
        setShowScreenshot(true);
      },
    },
    {
      id: 'export-srt',
      category: 'Export',
      label: 'Export Cut-Aligned .SRT Subtitles',
      keywords: 'captions vtt transcript',
      run: () => {
        const srt = exportTranscriptAsSrt(transcript, clips);
        if (!srt.trim()) {
          showToast('No transcript words to export');
          return;
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([srt], { type: 'text/plain' }));
        a.download = 'screencraft-subtitles.srt';
        a.click();
        showToast('Exported .SRT subtitles');
      },
    },
    {
      id: 'export-vtt',
      category: 'Export',
      label: 'Export Cut-Aligned .VTT Subtitles',
      keywords: 'webvtt captions',
      run: () => {
        const vtt = exportTranscriptAsVtt(transcript, clips);
        if (vtt.trim() === 'WEBVTT') {
          showToast('No transcript words to export');
          return;
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
        a.download = 'screencraft-subtitles.vtt';
        a.click();
        showToast('Exported .VTT subtitles');
      },
    },
    {
      id: 'export-video',
      category: 'Export',
      label: 'Export Video (MP4 / WebM / GIF)',
      shortcut: '⌘E',
      run: () => {
        setIsPlaying(false);
        setShowExport(true);
      },
    },
  ];

  return (
    <div className="relative flex h-full flex-col bg-[#0b0c10] text-zinc-100">
      {/* Offscreen-rendered (NOT display:none!) video pool for every unique clip URL */}
      {uniqueVideoUrls.map((url) => (
        <video
          key={url}
          ref={(el) => {
            if (el) {
              videoElsRef.current.set(url, el);
              if (el.readyState >= 1) void primeVideoElement(url, el);
            } else {
              videoElsRef.current.delete(url);
            }
          }}
          src={url}
          preload="auto"
          playsInline
          onLoadedMetadata={(e) => {
            void primeVideoElement(url, e.currentTarget);
          }}
          onEnded={() => {
            const st = useEditorStore.getState();
            if (!st.isPlaying) return;
            const resolved = resolveTimelineAt(st.currentTimeMs, st.clips);
            if (resolved?.kind === 'video' && resolved.clip.videoUrl === url) {
              if (resolved.clipIndex < st.clips.length - 1) {
                const nextStart = resolved.endOutMs + 1;
                st.setCurrentTimeMs(nextStart);
                resumeAtOutputMs(nextStart);
              } else {
                st.setCurrentTimeMs(0);
                resumeAtOutputMs(0);
              }
            }
          }}
          onError={() => {
            if (url === project.screenVideoUrl) {
              setVideoError(
                'Unable to decode recorded video. Check macOS Screen Recording permission and record again.',
              );
            }
          }}
          className="pointer-events-none fixed top-0 left-0 h-px w-px opacity-[0.001]"
        />
      ))}

      {uniqueWebcamUrls.map((url) => (
        <video
          key={`cam_${url}`}
          ref={(el) => {
            if (el) webcamElsRef.current.set(url, el);
            else webcamElsRef.current.delete(url);
          }}
          src={url}
          preload="auto"
          muted
          playsInline
          className="pointer-events-none fixed top-0 left-0 h-px w-px opacity-[0.001]"
        />
      ))}

      {/* Hidden live preview <audio> pool for Punch-In Voiceovers & Looping Background Music */}
      {voiceovers.map((vo) => (
        <audio
          key={vo.id}
          ref={(el) => {
            if (el) voiceoverElsRef.current.set(vo.id, el);
            else voiceoverElsRef.current.delete(vo.id);
          }}
          src={vo.audioUrl}
          preload="auto"
        />
      ))}
      {style.audio?.bgMusicUrl && (
        <audio
          ref={bgMusicElRef}
          src={style.audio.bgMusicUrl}
          loop
          preload="auto"
        />
      )}

      {/* Guided 3-Step Workflow Header */}
      <WorkflowHeader
        activeStep={showExport ? 'export' : 'edit'}
        hasProject
        onSelectStep={(step) => {
          if (step === 'capture') closeProject();
          if (step === 'edit') setShowExport(false);
          if (step === 'export') {
            setIsPlaying(false);
            setShowExport(true);
          }
        }}
        leftExtra={
          <input
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            aria-label="Project title"
            className="h-8 w-36 rounded-lg border border-transparent bg-white/5 px-2.5 text-xs font-semibold leading-none text-zinc-100 outline-none transition focus:border-[#ff5e3a]/60 focus:bg-black/60 lg:w-44"
          />
        }
        rightExtra={
          <>
            <div className="flex h-8 shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-0.5">
              <button
                onClick={() => {
                  useEditorStore.temporal.getState().undo();
                  showToast('Undid last change');
                }}
                title="Undo (⌘Z)"
                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-300 transition active:scale-90 hover:bg-white/10 hover:text-white"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => {
                  useEditorStore.temporal.getState().redo();
                  showToast('Redid last change');
                }}
                title="Redo (⌘⇧Z)"
                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-300 transition active:scale-90 hover:bg-white/10 hover:text-white"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex h-8 shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-0.5">
              <button
                data-testid="open-command-palette-btn"
                onClick={() => setShowPalette(true)}
                title="Command Palette (⌘K)"
                className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold leading-none text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
              >
                <Command className="h-3 w-3 text-[#ff8c1a]" />K
              </button>

              <button
                data-testid="open-voiceflow-btn"
                onClick={() => setShowVoiceFlow(true)}
                title="VoiceFlow Dictation & Custom Glossary (⌘⇧D)"
                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-300 transition active:scale-90 hover:bg-white/10 hover:text-white"
              >
                <Mic className="h-3.5 w-3.5 text-[#ff7b54]" />
              </button>

              <button
                data-testid="open-screenshot-studio-btn"
                onClick={() => {
                  const url = canvasRef.current?.toDataURL('image/png') ?? null;
                  setScreenshotSeed(url);
                  setShowScreenshot(true);
                }}
                title="Markup Current Frame as Screenshot (⌘C / ⌘S)"
                className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-300 transition active:scale-90 hover:bg-white/10 hover:text-white"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>

              <button
                onClick={() => void handleExportMcpBundle()}
                title="Export telemetry & timeline JSON bundle"
                className="flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[11px] font-medium leading-none text-zinc-300 transition active:scale-95 hover:bg-white/10 hover:text-white"
              >
                <Braces className="h-3 w-3 text-[#14f195]" />
                <span className="hidden xl:inline">JSON</span>
              </button>
            </div>

            <button
              onClick={() => {
                setIsPlaying(false);
                setShowExport(true);
              }}
              className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-4 text-xs font-bold leading-none text-white shadow-[0_6px_20px_rgba(255,94,58,0.35)] transition active:scale-95 hover:brightness-110"
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
          </>
        }
      />

      {/* Middle Studio Stage + Right Inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="relative flex min-h-0 flex-1 flex-col items-center overflow-hidden bg-[#0b0c10] p-4">
          {/* Top Canvas Micro-Bar */}
          <div className="mb-2 flex w-full max-w-4xl shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {resolvedNow?.kind === 'slide' ? (
                <span className="flex items-center gap-1.5 rounded-full bg-[#14f195]/18 px-3 py-1 text-[11px] font-semibold text-[#14f195] ring-1 ring-[#14f195]/40">
                  <Layers className="h-3 w-3" />
                  Slide · {resolvedNow.clip.layout === 'framed' ? 'Framed' : 'Full'}
                </span>
              ) : resolvedNow?.kind === 'video' && !resolvedNow.clip.isPrimaryRecording ? (
                <span className="flex items-center gap-1.5 rounded-full bg-violet-500/20 px-3 py-1 text-[11px] font-semibold text-violet-200 ring-1 ring-violet-400/40">
                  <Film className="h-3 w-3" />
                  {resolvedNow.clip.label}
                </span>
              ) : (
                <span
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition ${
                    activeCamera.scale > 1.02
                      ? 'bg-[#ff5e3a]/20 text-[#ff9966] ring-1 ring-[#ff5e3a]/50'
                      : 'bg-white/6 text-zinc-400'
                  }`}
                >
                  <ZoomIn className="h-3 w-3" />
                  {activeCamera.scale.toFixed(2)}×
                </span>
              )}

              {selectedBlock && (
                <button
                  onClick={() => {
                    const next = !aimMode;
                    setAimMode(next);
                    if (next) {
                      setIsPlaying(false);
                      setSelectedBlockId(selectedBlock.id, true);
                    }
                  }}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition active:scale-95 ${
                    aimMode
                      ? 'border-[#14f195] bg-[#14f195]/15 text-[#14f195]'
                      : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Crosshair className="h-3 w-3" />
                  {aimMode ? 'Drag Video to Aim Zoom' : 'Aim Zoom on Canvas'}
                </button>
              )}
            </div>

            {/* Aspect Ratio Switcher */}
            <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/50 p-0.5">
              {ASPECT_RATIO_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() =>
                    updateStyle((d) => {
                      d.aspectRatio = preset.id as AspectRatioId;
                    })
                  }
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 ${
                    style.aspectRatio === preset.id
                      ? 'bg-white text-black shadow'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {preset.id}
                </button>
              ))}
            </div>
          </div>

          {/* Live Canvas Annotation & Privacy Blur Tool Strip (Apple HIG frosted pill) */}
          <div
            data-testid="studio-annotation-bar"
            className="mb-1.5 flex w-full max-w-4xl shrink-0 flex-wrap items-center justify-center gap-1 rounded-full border border-white/10 bg-[#141720]/90 px-2 py-1 backdrop-blur-xl"
          >
            {(
              [
                { id: 'select', label: 'Select', icon: <MousePointer2 className="h-3 w-3" /> },
                { id: 'highlight', label: 'Highlight', icon: <Highlighter className="h-3 w-3" /> },
                { id: 'pen', label: 'Draw', icon: <Pencil className="h-3 w-3" /> },
                { id: 'arrow', label: 'Arrow', icon: <ArrowUpRight className="h-3 w-3" /> },
                { id: 'box', label: 'Box', icon: <Square className="h-3 w-3" /> },
                { id: 'circle', label: 'Circle', icon: <Circle className="h-3 w-3" /> },
                { id: 'text', label: 'Text', icon: <Type className="h-3 w-3" /> },
                { id: 'blur', label: 'Blur', icon: <EyeOff className="h-3 w-3" /> },
              ] as const
            ).map((tool) => (
              <button
                key={tool.id}
                data-studio-tool={tool.id}
                onClick={() => {
                  setActiveDrawTool(tool.id);
                  if (tool.id !== 'select') {
                    setAimMode(false);
                    setIsPlaying(false);
                  }
                }}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 ${
                  activeDrawTool === tool.id
                    ? tool.id === 'blur'
                      ? 'bg-[#0a84ff] text-white shadow-[0_2px_12px_rgba(10,132,255,0.45)]'
                      : tool.id === 'highlight'
                        ? 'bg-amber-400 text-zinc-950 shadow-[0_2px_12px_rgba(251,191,36,0.4)]'
                        : 'bg-[#ff5e3a] text-white shadow-[0_2px_12px_rgba(255,94,58,0.4)]'
                    : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                {tool.icon}
                <span>{tool.label}</span>
              </button>
            ))}

            {activeDrawTool !== 'select' && activeDrawTool !== 'blur' && (
              <>
                <span className="mx-0.5 h-4 w-px bg-white/12" />
                <div className="flex items-center gap-1 px-0.5">
                  {['#ffd60a', '#ff5e3a', '#30d158', '#0a84ff', '#ffffff'].map((hex) => (
                    <button
                      key={hex}
                      aria-label={`Color ${hex}`}
                      onClick={() => setActiveDrawColor(hex)}
                      style={{ backgroundColor: hex }}
                      className={`h-4 w-4 rounded-full border transition active:scale-90 ${
                        activeDrawColor === hex
                          ? 'scale-115 border-white ring-1 ring-white'
                          : 'border-white/25'
                      }`}
                    />
                  ))}
                </div>
                <span className="mx-0.5 h-4 w-px bg-white/12" />
                <div className="flex items-center gap-0.5">
                  {(['sm', 'md', 'lg'] as const).map((sz) => (
                    <button
                      key={sz}
                      onClick={() => setActiveDrawThickness(sz)}
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        activeDrawThickness === sz
                          ? 'bg-white/20 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {sz === 'sm' ? 'S' : sz === 'md' ? 'M' : 'L'}
                    </button>
                  ))}
                </div>
              </>
            )}

            {annotations.length > 0 && (
              <>
                <span className="mx-0.5 h-4 w-px bg-white/12" />
                <button
                  onClick={() => {
                    clearAnnotations();
                    showToast('Cleared canvas annotations');
                  }}
                  title="Clear all annotations & blurs"
                  className="flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-semibold text-red-300 transition hover:bg-red-500/20"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{annotations.length}</span>
                </button>
              </>
            )}
          </div>

          {/* Diagnostic Error Banner */}
          {videoError && (
            <div className="mb-2 w-full max-w-4xl shrink-0 rounded-xl border border-red-500/35 bg-red-500/12 px-4 py-2 text-center text-xs font-medium text-red-200">
              {videoError}
            </div>
          )}

          {/* 60 FPS Preview Canvas fitted cleanly inside ResizeObserver bounds (guaranteed 0px overlap) */}
          <div
            ref={stageRef}
            className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden py-1"
          >
            <div
              style={{ width: fittedCanvasW, height: fittedCanvasH }}
              className="relative shrink-0"
            >
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerLeave={handleCanvasPointerUp}
                onDoubleClick={handleCanvasDoubleClick}
                className={`h-full w-full rounded-2xl border border-white/10 shadow-[0_24px_70px_rgba(0,0,0,0.75)] transition ${
                  draggingAnnotationId
                    ? 'cursor-grabbing ring-2 ring-[#14f195]/60'
                    : hoveredAnnotationId
                      ? 'cursor-grab'
                      : activeDrawTool === 'text'
                        ? 'cursor-text ring-2 ring-amber-400/50'
                        : activeDrawTool !== 'select'
                          ? 'cursor-crosshair ring-2 ring-amber-400/50'
                          : aimMode
                            ? 'cursor-crosshair ring-2 ring-[#14f195]/50'
                            : 'cursor-pointer'
                }`}
              />

              {/* Inline Text Callout Input when Text tool is clicked on canvas */}
              {textDraft && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  style={{
                    left: `${textDraft.canvasPctX}%`,
                    top: `${textDraft.canvasPctY}%`,
                  }}
                  className="absolute z-20 flex -translate-y-1/2 items-center gap-1.5 rounded-xl border border-white/30 bg-[#111319]/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-xl"
                >
                  <input
                    autoFocus
                    value={textDraft.value}
                    onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitTextDraft();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setTextDraft(null);
                      }
                    }}
                    onBlur={() => {
                      if (performance.now() - textDraft.openedAt < 220) return;
                      if (textDraft.value.trim()) commitTextDraft();
                    }}
                    placeholder="Type callout & Enter…"
                    className="w-44 bg-transparent text-xs font-semibold text-white placeholder-zinc-400 outline-none"
                  />
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={commitTextDraft}
                    className="rounded-full bg-[#30d158] px-2 py-0.5 text-[10px] font-bold text-zinc-950 hover:brightness-110"
                  >
                    {textDraft.editId ? 'Save' : 'Add'}
                  </button>
                  <button
                    type="button"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => setTextDraft(null)}
                    className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300 hover:bg-red-500/30 hover:text-white"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Visual Focal Target Reticle locked 1:1 to exact canvas dimensions */}
              {aimMode &&
                selectedBlock &&
                resolvedNow?.kind === 'video' &&
                resolvedNow.clip.isPrimaryRecording && (
                  <div
                    style={{
                      left: `${selectedBlock.x * 100}%`,
                      top: `${selectedBlock.y * 100}%`,
                    }}
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#14f195] bg-[#14f195]/15 shadow-[0_0_24px_rgba(20,241,149,0.5)]">
                      <div className="h-2 w-2 rounded-full bg-[#14f195]" />
                    </div>
                  </div>
                )}
            </div>
          </div>

          {/* Transport Bar (shrink-0 so it NEVER gets overlapped) */}
          <div className="mt-2 flex shrink-0 items-center gap-2.5">
            <button
              onClick={() => {
                setIsPlaying(false);
                setCurrentTimeMs(0);
              }}
              title="Jump to start"
              className="rounded-full border border-white/10 bg-white/5 p-2 text-zinc-300 transition active:scale-90 hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={() => setIsPlaying(!isPlaying)}
              className="flex items-center gap-2 rounded-full bg-white px-6 py-2 text-xs font-bold text-zinc-950 shadow-lg transition active:scale-95 hover:bg-zinc-100"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" /> Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" /> Play Preview
                </>
              )}
            </button>

            <button
              onClick={cyclePlaybackSpeed}
              title="Change preview playback speed"
              className="flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-[11px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-white/10"
            >
              <Gauge className="h-3.5 w-3.5 text-[#ff8c1a]" />
              {playbackRate}×
            </button>

            <button
              onClick={() => setPreviewMuted(!previewMuted)}
              title={previewMuted ? 'Unmute preview audio' : 'Mute preview audio'}
              className={`rounded-full border p-2 transition active:scale-90 ${
                previewMuted
                  ? 'border-red-500/40 bg-red-500/15 text-red-300'
                  : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {previewMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            <span className="hidden text-[11px] text-zinc-500 lg:inline">
              S to split · Drag clips to reorder · Space to play
            </span>
          </div>
        </main>

        <InspectorPanel onNotify={showToast} />
      </div>

      {/* Bottom Interactive Magnetic Timeline */}
      <Timeline onNotify={showToast} />

      {showExport && <ExportModal onClose={() => setShowExport(false)} />}

      <CommandPalette
        open={showPalette}
        commands={paletteCommands}
        onClose={() => setShowPalette(false)}
      />

      {showScreenshot && (
        <ScreenshotStudio
          initialImageDataUrl={screenshotSeed}
          onClose={() => setShowScreenshot(false)}
          onNotify={showToast}
        />
      )}

      {showVoiceFlow && (
        <VoiceFlowStudio
          onClose={() => setShowVoiceFlow(false)}
          onNotify={showToast}
        />
      )}

      {/* Tactile Toast (bottom-right so it never overlaps canvas or aspect ratio bar) */}
      {toast && (
        <div className="pointer-events-none fixed right-5 bottom-5 z-50 rounded-full border border-white/15 bg-[#151822]/95 px-4 py-1.5 text-xs font-medium text-white shadow-2xl backdrop-blur-xl">
          {toast}
        </div>
      )}
    </div>
  );
};
