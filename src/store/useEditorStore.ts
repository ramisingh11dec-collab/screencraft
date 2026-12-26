import { temporal } from 'zundo';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  CameraLayoutMode,
  CameraLayoutSegment,
  EditorAnnotation,
  EditorAnnotationKind,
  LoadedProject,
  SlideClip,
  SlideVariant,
  StudioStyle,
  TimelineClip,
  TranscriptWord,
  VideoClip,
  VoiceoverClip,
  ZoomBlock,
} from '@shared/types';
import { generateAutoZoomBlocks, type AutoZoomOptions } from '@/engine/autoZoom';
import { DEFAULT_STUDIO_STYLE } from '@/engine/presets';
import {
  duplicateTimelineClip,
  getClipRanges,
  getTotalTimelineDurationMs,
  mapPrimarySourceToOutputMs,
  reorderTimelineClips,
  resolveTimelineAt,
  splitVideoClipAtOutputMs,
  syncPrimaryClipsWithDeletedIntervals,
} from '@/engine/timelineMapper';
import { computeDeletedIntervalsFromTranscript } from '@/engine/transcriptEngine';

export type EditorDrawTool = 'select' | EditorAnnotationKind;

export interface EditorState {
  project: LoadedProject | null;
  projectName: string;
  clips: TimelineClip[];
  zoomBlocks: ZoomBlock[];
  annotations: EditorAnnotation[];
  transcript: TranscriptWord[];
  voiceovers: VoiceoverClip[];
  cameraLayouts: CameraLayoutSegment[];
  style: StudioStyle;

  // Ephemeral playback/selection/tool state (excluded from Undo/Redo)
  currentTimeMs: number;
  isPlaying: boolean;
  playbackRate: number;
  previewMuted: boolean;
  selectedBlockId: string | null;
  selectedClipId: string | null;
  selectedAnnotationId: string | null;
  activeDrawTool: EditorDrawTool;
  activeDrawColor: string;
  activeDrawThickness: 'sm' | 'md' | 'lg';

  // Actions
  loadProject: (project: LoadedProject) => void;
  closeProject: () => void;
  setProjectName: (name: string) => void;
  rerunAutoZoom: (options?: AutoZoomOptions) => void;
  addZoomBlockAt: (sourceTimeMs: number, x?: number, y?: number) => void;
  updateZoomBlock: (id: string, patch: Partial<ZoomBlock>) => void;
  deleteZoomBlock: (id: string) => void;

  // Doc-Style Transcript Editing Actions
  setTranscript: (words: TranscriptWord[]) => void;
  toggleTranscriptWordDeleted: (wordId: string) => void;
  deleteTranscriptWordRange: (wordIds: string[]) => void;
  updateTranscriptWordText: (wordId: string, text: string) => void;
  removeAllFillerWords: () => number;
  shortenAllLongPauses: () => number;
  restoreAllTranscriptWords: () => void;

  // Audio Voiceover & Camera Layout Segments
  addVoiceover: (vo: Omit<VoiceoverClip, 'id'>) => VoiceoverClip;
  deleteVoiceover: (id: string) => void;
  addCameraLayoutSegment: (layout: CameraLayoutMode) => CameraLayoutSegment;
  deleteCameraLayoutSegment: (id: string) => void;

  // Non-destructive Canvas Annotation & Privacy Blur Actions
  addAnnotation: (annotation: Omit<EditorAnnotation, 'id'>) => EditorAnnotation;
  updateAnnotation: (id: string, patch: Partial<EditorAnnotation>) => void;
  deleteAnnotation: (id: string) => void;
  clearAnnotations: () => void;
  setSelectedAnnotationId: (id: string | null, jumpToAnnotation?: boolean) => void;
  setActiveDrawTool: (tool: EditorDrawTool) => void;
  setActiveDrawColor: (hex: string) => void;
  setActiveDrawThickness: (thickness: 'sm' | 'md' | 'lg') => void;

  // Unified Magnetic Multi-Clip Actions
  splitAtPlayhead: () => boolean;
  duplicateClip: (id: string) => boolean;
  insertSlideAtPlayhead: (variant?: SlideVariant, position?: 'playhead' | 'start' | 'end') => SlideClip;
  appendVideoClip: (payload: {
    label: string;
    videoUrl: string;
    webcamUrl?: string;
    durationMs: number;
  }) => VideoClip;
  updateClip: (id: string, patch: Partial<VideoClip> | Partial<SlideClip>) => void;
  deleteClip: (id: string) => boolean;
  reorderClip: (fromIndex: number, toIndex: number) => void;

  updateStyle: (updater: (draft: StudioStyle) => void) => void;
  replaceStyle: (nextStyle: StudioStyle) => void;
  setCurrentTimeMs: (ms: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setPreviewMuted: (muted: boolean) => void;
  setSelectedBlockId: (id: string | null, jumpToBlock?: boolean) => void;
  setSelectedClipId: (id: string | null, jumpToClip?: boolean) => void;
}

const STYLE_PREFS_KEY = 'screencraft_studio_style_v1';

function loadInitialStudioStyle(): StudioStyle {
  const base = structuredClone(DEFAULT_STUDIO_STYLE);
  try {
    if (typeof window === 'undefined' || !window.localStorage) return base;
    const raw = window.localStorage.getItem(STYLE_PREFS_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<StudioStyle>;
    return {
      ...base,
      ...saved,
      cursor: { ...base.cursor, ...(saved.cursor ?? {}) },
      webcam: { ...base.webcam, ...(saved.webcam ?? {}) },
      keycaps: { ...base.keycaps!, ...(saved.keycaps ?? {}) },
      captions: { ...base.captions!, ...(saved.captions ?? {}) },
      audio: { ...base.audio!, ...(saved.audio ?? {}) },
    };
  } catch {
    return base;
  }
}

function persistStudioStyle(style: StudioStyle): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STYLE_PREFS_KEY, JSON.stringify(style));
  } catch {
    // Ignore private-browsing quota errors
  }
}

export const useEditorStore = create<EditorState>()(
  temporal(
    immer((set, get) => ({
      project: null,
      projectName: 'Untitled Recording',
      clips: [],
      zoomBlocks: [],
      annotations: [],
      transcript: [],
      voiceovers: [],
      cameraLayouts: [],
      style: loadInitialStudioStyle(),
      currentTimeMs: 0,
      isPlaying: false,
      playbackRate: 1,
      previewMuted: false,
      selectedBlockId: null,
      selectedClipId: null,
      selectedAnnotationId: null,
      activeDrawTool: 'select',
      activeDrawColor: '#ffd60a',
      activeDrawThickness: 'md',

      loadProject: (project) => {
        const autoBlocks = generateAutoZoomBlocks(project.telemetry);
        const duration = Math.max(1000, project.telemetry.durationMs || 10000);
        const primaryClip: VideoClip = {
          id: 'clip_primary',
          kind: 'video',
          label: project.name || 'Main Recording',
          videoUrl: project.screenVideoUrl,
          webcamUrl: project.webcamVideoUrl,
          sourceStartMs: 0,
          sourceEndMs: duration,
          sourceDurationMs: duration,
          speed: 1,
          muted: false,
          isPrimaryRecording: true,
          isSyntheticDemo: project.isSyntheticDemo,
        };

        set((draft) => {
          draft.project = project;
          draft.projectName = project.name;
          draft.clips = [primaryClip];
          draft.zoomBlocks = autoBlocks;
          draft.annotations = [];
          draft.transcript = project.transcript ? structuredClone(project.transcript) : [];
          if (!project.isSyntheticDemo && draft.transcript.length > 0 && draft.style.captions) {
            draft.style.captions.enabled = true;
          }
          draft.voiceovers = [];
          draft.cameraLayouts = [];
          draft.currentTimeMs = 0;
          draft.isPlaying = false;
          draft.playbackRate = 1;
          draft.previewMuted = false;
          draft.selectedBlockId = autoBlocks[0]?.id ?? null;
          draft.selectedClipId = null;
          draft.selectedAnnotationId = null;
          draft.activeDrawTool = 'select';
          draft.style.webcam.enabled = Boolean(project.webcamVideoUrl);
          // On real macOS captures where OS cursor is already baked into the video,
          // default Vector Cursor overlay OFF to avoid double-cursor ghosting (while keeping Click Ripples ON!).
          draft.style.cursor.enabled = Boolean(project.isSyntheticDemo);
          draft.style.cursor.clickRipple = true;
        });
        useEditorStore.temporal.getState().clear();
      },

      closeProject: () => {
        set((draft) => {
          draft.project = null;
          draft.clips = [];
          draft.zoomBlocks = [];
          draft.annotations = [];
          draft.transcript = [];
          draft.voiceovers = [];
          draft.cameraLayouts = [];
          draft.isPlaying = false;
          draft.currentTimeMs = 0;
          draft.selectedBlockId = null;
          draft.selectedClipId = null;
          draft.selectedAnnotationId = null;
          draft.activeDrawTool = 'select';
        });
      },

      setTranscript: (words) => {
        set((draft) => {
          draft.transcript = words;
        });
      },

      toggleTranscriptWordDeleted: (wordId) => {
        set((draft) => {
          const target = draft.transcript.find((w) => w.id === wordId);
          if (!target || !draft.project) return;
          target.deleted = !target.deleted;
          const dur = Math.max(1000, draft.project.telemetry.durationMs || 10000);
          const template: VideoClip = {
            id: 'clip_primary',
            kind: 'video',
            label: draft.projectName || 'Main Recording',
            videoUrl: draft.project.screenVideoUrl,
            webcamUrl: draft.project.webcamVideoUrl,
            sourceStartMs: 0,
            sourceEndMs: dur,
            sourceDurationMs: dur,
            speed: 1,
            muted: false,
            isPrimaryRecording: true,
            isSyntheticDemo: draft.project.isSyntheticDemo,
          };
          const cuts = computeDeletedIntervalsFromTranscript(draft.transcript);
          draft.clips = syncPrimaryClipsWithDeletedIntervals(draft.clips, template, cuts);
          const maxOut = getTotalTimelineDurationMs(draft.clips);
          if (draft.currentTimeMs > maxOut) draft.currentTimeMs = Math.max(0, maxOut - 50);
        });
      },

      deleteTranscriptWordRange: (wordIds) => {
        if (wordIds.length === 0) return;
        const idSet = new Set(wordIds);
        set((draft) => {
          if (!draft.project) return;
          for (const w of draft.transcript) {
            if (idSet.has(w.id)) w.deleted = true;
          }
          const dur = Math.max(1000, draft.project.telemetry.durationMs || 10000);
          const template: VideoClip = {
            id: 'clip_primary',
            kind: 'video',
            label: draft.projectName || 'Main Recording',
            videoUrl: draft.project.screenVideoUrl,
            webcamUrl: draft.project.webcamVideoUrl,
            sourceStartMs: 0,
            sourceEndMs: dur,
            sourceDurationMs: dur,
            speed: 1,
            muted: false,
            isPrimaryRecording: true,
            isSyntheticDemo: draft.project.isSyntheticDemo,
          };
          const cuts = computeDeletedIntervalsFromTranscript(draft.transcript);
          draft.clips = syncPrimaryClipsWithDeletedIntervals(draft.clips, template, cuts);
          const maxOut = getTotalTimelineDurationMs(draft.clips);
          if (draft.currentTimeMs > maxOut) draft.currentTimeMs = Math.max(0, maxOut - 50);
        });
      },

      updateTranscriptWordText: (wordId, text) => {
        set((draft) => {
          const target = draft.transcript.find((w) => w.id === wordId);
          if (target) {
            target.text = text.trim() || target.text;
          }
        });
      },

      removeAllFillerWords: () => {
        let count = 0;
        set((draft) => {
          if (!draft.project) return;
          for (const w of draft.transcript) {
            if (w.isFiller && !w.deleted) {
              w.deleted = true;
              count++;
            }
          }
          if (count === 0) return;
          const dur = Math.max(1000, draft.project.telemetry.durationMs || 10000);
          const template: VideoClip = {
            id: 'clip_primary',
            kind: 'video',
            label: draft.projectName || 'Main Recording',
            videoUrl: draft.project.screenVideoUrl,
            webcamUrl: draft.project.webcamVideoUrl,
            sourceStartMs: 0,
            sourceEndMs: dur,
            sourceDurationMs: dur,
            speed: 1,
            muted: false,
            isPrimaryRecording: true,
            isSyntheticDemo: draft.project.isSyntheticDemo,
          };
          const cuts = computeDeletedIntervalsFromTranscript(draft.transcript);
          draft.clips = syncPrimaryClipsWithDeletedIntervals(draft.clips, template, cuts);
          const maxOut = getTotalTimelineDurationMs(draft.clips);
          if (draft.currentTimeMs > maxOut) draft.currentTimeMs = Math.max(0, maxOut - 50);
        });
        return count;
      },

      shortenAllLongPauses: () => {
        let count = 0;
        set((draft) => {
          if (!draft.project) return;
          for (const w of draft.transcript) {
            if (w.isPause && !w.deleted) {
              w.deleted = true;
              count++;
            }
          }
          if (count === 0) return;
          const dur = Math.max(1000, draft.project.telemetry.durationMs || 10000);
          const template: VideoClip = {
            id: 'clip_primary',
            kind: 'video',
            label: draft.projectName || 'Main Recording',
            videoUrl: draft.project.screenVideoUrl,
            webcamUrl: draft.project.webcamVideoUrl,
            sourceStartMs: 0,
            sourceEndMs: dur,
            sourceDurationMs: dur,
            speed: 1,
            muted: false,
            isPrimaryRecording: true,
            isSyntheticDemo: draft.project.isSyntheticDemo,
          };
          const cuts = computeDeletedIntervalsFromTranscript(draft.transcript);
          draft.clips = syncPrimaryClipsWithDeletedIntervals(draft.clips, template, cuts);
          const maxOut = getTotalTimelineDurationMs(draft.clips);
          if (draft.currentTimeMs > maxOut) draft.currentTimeMs = Math.max(0, maxOut - 50);
        });
        return count;
      },

      restoreAllTranscriptWords: () => {
        set((draft) => {
          if (!draft.project) return;
          for (const w of draft.transcript) {
            w.deleted = false;
          }
          const dur = Math.max(1000, draft.project.telemetry.durationMs || 10000);
          const template: VideoClip = {
            id: 'clip_primary',
            kind: 'video',
            label: draft.projectName || 'Main Recording',
            videoUrl: draft.project.screenVideoUrl,
            webcamUrl: draft.project.webcamVideoUrl,
            sourceStartMs: 0,
            sourceEndMs: dur,
            sourceDurationMs: dur,
            speed: 1,
            muted: false,
            isPrimaryRecording: true,
            isSyntheticDemo: draft.project.isSyntheticDemo,
          };
          draft.clips = syncPrimaryClipsWithDeletedIntervals(draft.clips, template, []);
        });
      },

      addVoiceover: (vo) => {
        const created: VoiceoverClip = {
          ...vo,
          id: `vo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        };
        set((draft) => {
          draft.voiceovers.push(created);
        });
        return created;
      },

      deleteVoiceover: (id) => {
        set((draft) => {
          draft.voiceovers = draft.voiceovers.filter((v) => v.id !== id);
        });
      },

      addCameraLayoutSegment: (layout) => {
        const state = get();
        const total = Math.max(1000, getTotalTimelineDurationMs(state.clips));
        const startOutMs = Math.max(0, Math.round(state.currentTimeMs));
        const endOutMs = Math.min(total, startOutMs + 2500);
        const seg: CameraLayoutSegment = {
          id: `camlay_${Date.now()}`,
          startOutMs,
          endOutMs: Math.max(startOutMs + 400, endOutMs),
          layout,
        };
        set((draft) => {
          draft.cameraLayouts.push(seg);
          draft.cameraLayouts.sort((a, b) => a.startOutMs - b.startOutMs);
        });
        return seg;
      },

      deleteCameraLayoutSegment: (id) => {
        set((draft) => {
          draft.cameraLayouts = draft.cameraLayouts.filter((s) => s.id !== id);
        });
      },

      addAnnotation: (ann) => {
        const created: EditorAnnotation = {
          ...ann,
          id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        };
        set((draft) => {
          draft.annotations.push(created);
          draft.selectedAnnotationId = created.id;
          draft.selectedBlockId = null;
          draft.selectedClipId = null;
        });
        return created;
      },

      updateAnnotation: (id, patch) => {
        set((draft) => {
          const target = draft.annotations.find((a) => a.id === id);
          if (!target) return;
          Object.assign(target, patch);
          target.startMs = Math.max(0, Math.round(target.startMs));
          target.endMs = Math.max(target.startMs + 200, Math.round(target.endMs));
        });
      },

      deleteAnnotation: (id) => {
        set((draft) => {
          draft.annotations = draft.annotations.filter((a) => a.id !== id);
          if (draft.selectedAnnotationId === id) {
            draft.selectedAnnotationId = null;
          }
        });
      },

      clearAnnotations: () => {
        set((draft) => {
          draft.annotations = [];
          draft.selectedAnnotationId = null;
        });
      },

      setSelectedAnnotationId: (id, jumpToAnnotation = false) => {
        set((draft) => {
          draft.selectedAnnotationId = id;
          if (id) {
            draft.selectedBlockId = null;
            draft.selectedClipId = null;
            if (jumpToAnnotation && !draft.isPlaying) {
              const found = draft.annotations.find((a) => a.id === id);
              if (found) {
                draft.currentTimeMs = Math.round((found.startMs + found.endMs) / 2);
              }
            }
          }
        });
      },

      setActiveDrawTool: (tool) => {
        set((draft) => {
          draft.activeDrawTool = tool;
          if (tool === 'highlight' && draft.activeDrawColor === '#ff5e3a') {
            draft.activeDrawColor = '#ffd60a';
          }
        });
      },

      setActiveDrawColor: (hex) => {
        set((draft) => {
          draft.activeDrawColor = hex;
        });
      },

      setActiveDrawThickness: (thickness) => {
        set((draft) => {
          draft.activeDrawThickness = thickness;
        });
      },

      setProjectName: (name) => {
        set((draft) => {
          draft.projectName = name;
        });
      },

      rerunAutoZoom: (options) => {
        const project = get().project;
        if (!project) return;
        const blocks = generateAutoZoomBlocks(project.telemetry, options);
        set((draft) => {
          draft.zoomBlocks = blocks;
          draft.selectedBlockId = blocks[0]?.id ?? null;
          draft.selectedClipId = null;
        });
      },

      addZoomBlockAt: (sourceTimeMs, x = 0.5, y = 0.5) => {
        const state = get();
        const duration = state.project?.telemetry.durationMs ?? 10000;
        const startMs = Math.max(0, Math.min(duration - 1000, Math.round(sourceTimeMs)));
        const endMs = Math.min(duration, startMs + 2200);
        const id = `zoom_manual_${Date.now()}`;

        const newBlock: ZoomBlock = {
          id,
          startMs,
          endMs,
          scale: 2.0,
          x,
          y,
          waypoints: [{ t: Math.round((startMs + endMs) / 2), x, y }],
          source: 'manual',
          transitionMs: 450,
        };

        const midOutMs = mapPrimarySourceToOutputMs(
          Math.round((startMs + endMs) / 2),
          state.clips,
        );

        set((draft) => {
          draft.zoomBlocks.push(newBlock);
          draft.zoomBlocks.sort((a, b) => a.startMs - b.startMs);
          draft.selectedBlockId = id;
          draft.selectedClipId = null;
          if (!draft.isPlaying && midOutMs !== null) {
            draft.currentTimeMs = midOutMs;
          }
        });
      },

      updateZoomBlock: (id, patch) => {
        set((draft) => {
          const target = draft.zoomBlocks.find((b) => b.id === id);
          if (!target) return;
          Object.assign(target, patch);

          if (patch.x !== undefined || patch.y !== undefined) {
            target.x = Math.max(0, Math.min(1, target.x));
            target.y = Math.max(0, Math.min(1, target.y));
            target.waypoints = [
              {
                t: Math.round((target.startMs + target.endMs) / 2),
                x: target.x,
                y: target.y,
              },
            ];
          }

          // Auto-jump playhead into full-zoom center of block while paused so Focus X/Y pans live!
          if (
            !draft.isPlaying &&
            (patch.x !== undefined || patch.y !== undefined || patch.scale !== undefined)
          ) {
            const resolved = resolveTimelineAt(draft.currentTimeMs, draft.clips);
            const activeSourceMs =
              resolved && resolved.kind === 'video' && resolved.clip.isPrimaryRecording
                ? resolved.sourceTimeMs
                : -1;
            const transition = Math.min(
              target.transitionMs || 450,
              Math.max(1, target.endMs - target.startMs) * 0.42,
            );
            const inFullZoomWindow =
              activeSourceMs >= target.startMs + transition &&
              activeSourceMs <= target.endMs - transition;

            if (!inFullZoomWindow) {
              const focusOutMs = mapPrimarySourceToOutputMs(
                Math.round((target.startMs + target.endMs) / 2),
                draft.clips,
              );
              if (focusOutMs !== null) {
                draft.currentTimeMs = focusOutMs;
              }
            }
          }

          draft.zoomBlocks.sort((a, b) => a.startMs - b.startMs);
        });
      },

      deleteZoomBlock: (id) => {
        set((draft) => {
          draft.zoomBlocks = draft.zoomBlocks.filter((b) => b.id !== id);
          if (draft.selectedBlockId === id) {
            draft.selectedBlockId = null;
          }
        });
      },

      splitAtPlayhead: () => {
        const state = get();
        const res = splitVideoClipAtOutputMs(state.clips, state.currentTimeMs);
        if (!res) return false;
        set((draft) => {
          draft.clips = res.clips;
          draft.selectedClipId = res.rightClipId;
          draft.selectedBlockId = null;
          draft.isPlaying = false;
        });
        return true;
      },

      duplicateClip: (id) => {
        const state = get();
        const res = duplicateTimelineClip(state.clips, id);
        if (!res) return false;
        set((draft) => {
          draft.clips = res.clips;
          draft.selectedClipId = res.duplicatedId;
          draft.selectedBlockId = null;
        });
        return true;
      },

      insertSlideAtPlayhead: (variant = 'title', position = 'playhead') => {
        const state = get();
        const id = `slide_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const presets: Record<SlideVariant, { title: string; subtitle: string; bg: string }> = {
          title: {
            title: state.projectName || 'Product Walkthrough',
            subtitle: 'Key steps & live demo',
            bg: 'match',
          },
          chapter: {
            title: 'Next Section',
            subtitle: 'Walkthrough highlight',
            bg: 'ocean-glass',
          },
          clean: {
            title: '',
            subtitle: '',
            bg: 'match',
          },
        };
        const p = presets[variant];
        const newSlide: SlideClip = {
          id,
          kind: 'slide',
          durationMs: 2500,
          variant,
          layout: 'framed',
          title: p.title,
          subtitle: p.subtitle,
          backgroundId: p.bg,
          textColor: '#ffffff',
          align: 'center',
        };

        set((draft) => {
          if (position === 'start') {
            draft.clips.unshift(newSlide);
          } else if (position === 'end') {
            draft.clips.push(newSlide);
          } else {
            // Smart insertion at playhead: split video if mid-clip, or insert neatly at nearest seam!
            const total = getTotalTimelineDurationMs(draft.clips);
            if (draft.currentTimeMs <= 300) {
              draft.clips.unshift(newSlide);
            } else if (draft.currentTimeMs >= total - 300) {
              draft.clips.push(newSlide);
            } else {
              const split = splitVideoClipAtOutputMs(draft.clips, draft.currentTimeMs);
              if (split) {
                const rightIdx = split.clips.findIndex((c) => c.id === split.rightClipId);
                split.clips.splice(rightIdx, 0, newSlide);
                draft.clips = split.clips;
              } else {
                const resolved = resolveTimelineAt(draft.currentTimeMs, draft.clips);
                const insertIdx = resolved ? resolved.clipIndex + 1 : draft.clips.length;
                draft.clips.splice(insertIdx, 0, newSlide);
              }
            }
          }

          draft.selectedClipId = id;
          draft.selectedBlockId = null;
          draft.isPlaying = false;
          const range = getClipRanges(draft.clips).find((r) => r.clip.id === id);
          if (range) {
            draft.currentTimeMs = Math.round((range.startOutMs + range.endOutMs) / 2);
          }
        });

        return newSlide;
      },

      appendVideoClip: ({ label, videoUrl, webcamUrl, durationMs }) => {
        const dur = Math.max(500, Math.round(durationMs));
        const newClip: VideoClip = {
          id: `clip_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          kind: 'video',
          label: label || 'Added Clip',
          videoUrl,
          webcamUrl,
          sourceStartMs: 0,
          sourceEndMs: dur,
          sourceDurationMs: dur,
          speed: 1,
          muted: false,
          isPrimaryRecording: false,
        };

        set((draft) => {
          draft.clips.push(newClip);
          draft.selectedClipId = newClip.id;
          draft.selectedBlockId = null;
          draft.isPlaying = false;
          const range = getClipRanges(draft.clips).find((r) => r.clip.id === newClip.id);
          if (range) {
            draft.currentTimeMs = range.startOutMs + 50;
          }
        });

        return newClip;
      },

      updateClip: (id, patch) => {
        set((draft) => {
          const target = draft.clips.find((c) => c.id === id);
          if (!target) return;
          if (target.kind === 'video') {
            const p = patch as Partial<VideoClip>;
            Object.assign(target, p);
            target.sourceStartMs = Math.max(
              0,
              Math.min(target.sourceEndMs - 250, Math.round(target.sourceStartMs)),
            );
            target.sourceEndMs = Math.min(
              target.sourceDurationMs,
              Math.max(target.sourceStartMs + 250, Math.round(target.sourceEndMs)),
            );
            target.speed = Math.max(0.25, Math.min(8.0, Number((target.speed || 1).toFixed(2))));
            if (target.volume !== undefined) {
              target.volume = Math.max(0, Math.min(2.0, Number(target.volume.toFixed(2))));
            }
          } else {
            const p = patch as Partial<SlideClip>;
            Object.assign(target, p);
            target.durationMs = Math.max(500, Math.min(10000, Math.round(target.durationMs)));
          }
          const maxOut = getTotalTimelineDurationMs(draft.clips);
          if (draft.currentTimeMs > maxOut) {
            draft.currentTimeMs = Math.max(0, maxOut - 50);
          }
        });
      },

      deleteClip: (id) => {
        const state = get();
        if (state.clips.length <= 1) return false;
        set((draft) => {
          draft.clips = draft.clips.filter((c) => c.id !== id);
          if (draft.selectedClipId === id) {
            draft.selectedClipId = null;
          }
          const maxOut = getTotalTimelineDurationMs(draft.clips);
          if (draft.currentTimeMs > maxOut) {
            draft.currentTimeMs = Math.max(0, maxOut - 50);
          }
        });
        return true;
      },

      reorderClip: (fromIndex, toIndex) => {
        set((draft) => {
          const movedId = draft.clips[fromIndex]?.id;
          draft.clips = reorderTimelineClips(draft.clips, fromIndex, toIndex);
          if (movedId && !draft.isPlaying) {
            const range = getClipRanges(draft.clips).find((r) => r.clip.id === movedId);
            if (range) {
              draft.currentTimeMs = Math.round((range.startOutMs + range.endOutMs) / 2);
            }
          }
        });
      },

      updateStyle: (updater) => {
        set((draft) => {
          updater(draft.style);
        });
        persistStudioStyle(get().style);
      },

      replaceStyle: (nextStyle) => {
        set((draft) => {
          draft.style = nextStyle;
        });
        persistStudioStyle(get().style);
      },

      setCurrentTimeMs: (ms) => {
        set((draft) => {
          draft.currentTimeMs = Math.max(0, ms);
        });
      },

      setIsPlaying: (playing) => {
        set((draft) => {
          draft.isPlaying = playing;
        });
      },

      setPlaybackRate: (rate) => {
        set((draft) => {
          draft.playbackRate = Math.max(0.5, Math.min(2, rate));
        });
      },

      setPreviewMuted: (muted) => {
        set((draft) => {
          draft.previewMuted = muted;
        });
      },

      setSelectedBlockId: (id, jumpToBlock = false) => {
        set((draft) => {
          draft.selectedBlockId = id;
          if (id) {
            draft.selectedClipId = null;
            if (jumpToBlock && !draft.isPlaying) {
              const blk = draft.zoomBlocks.find((b) => b.id === id);
              if (blk) {
                const outMs = mapPrimarySourceToOutputMs(
                  Math.round((blk.startMs + blk.endMs) / 2),
                  draft.clips,
                );
                if (outMs !== null) draft.currentTimeMs = outMs;
              }
            }
          }
        });
      },

      setSelectedClipId: (id, jumpToClip = false) => {
        set((draft) => {
          draft.selectedClipId = id;
          if (id) {
            draft.selectedBlockId = null;
            if (jumpToClip && !draft.isPlaying) {
              const range = getClipRanges(draft.clips).find((r) => r.clip.id === id);
              if (range) {
                const target =
                  range.clip.kind === 'slide'
                    ? Math.round((range.startOutMs + range.endOutMs) / 2)
                    : range.startOutMs + Math.min(250, Math.round(range.durationOutMs / 2));
                draft.currentTimeMs = target;
              }
            }
          }
        });
      },
    })),
    {
      limit: 80,
      partialize: (state) => ({
        clips: state.clips,
        zoomBlocks: state.zoomBlocks,
        annotations: state.annotations,
        transcript: state.transcript,
        voiceovers: state.voiceovers,
        cameraLayouts: state.cameraLayouts,
        style: state.style,
        projectName: state.projectName,
      }),
    },
  ),
);
