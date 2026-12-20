import type { SlideClip, TimelineClip, VideoClip } from '@shared/types';

export interface ClipRange {
  clip: TimelineClip;
  index: number;
  startOutMs: number;
  endOutMs: number;
  durationOutMs: number;
}

export type ResolvedTimelinePoint =
  | {
      kind: 'video';
      clip: VideoClip;
      clipIndex: number;
      startOutMs: number;
      endOutMs: number;
      localOutMs: number;
      sourceTimeMs: number;
    }
  | {
      kind: 'slide';
      clip: SlideClip;
      clipIndex: number;
      startOutMs: number;
      endOutMs: number;
      localOutMs: number;
      progress: number;
    };

export function getClipOutputDurationMs(clip: TimelineClip): number {
  if (clip.kind === 'slide') {
    return Math.max(300, Math.round(clip.durationMs));
  }
  const span = Math.max(100, clip.sourceEndMs - clip.sourceStartMs);
  const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
  return Math.max(100, Math.round(span / speed));
}

export function getClipRanges(clips: TimelineClip[]): ClipRange[] {
  const ranges: ClipRange[] = [];
  let cursor = 0;
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const dur = getClipOutputDurationMs(clip);
    ranges.push({
      clip,
      index: i,
      startOutMs: cursor,
      endOutMs: cursor + dur,
      durationOutMs: dur,
    });
    cursor += dur;
  }
  return ranges;
}

export function getTotalTimelineDurationMs(clips: TimelineClip[]): number {
  if (clips.length === 0) return 0;
  const ranges = getClipRanges(clips);
  return ranges[ranges.length - 1]?.endOutMs ?? 0;
}

/**
 * Resolve any output timeline timestamp `outputTimeMs` into the exact sequential clip
 * (either a `VideoClip` with exact `sourceTimeMs` or a `SlideClip` with `localOutMs`).
 */
export function resolveTimelineAt(
  outputTimeMs: number,
  clips: TimelineClip[],
): ResolvedTimelinePoint | null {
  if (clips.length === 0) return null;
  const ranges = getClipRanges(clips);
  const total = ranges[ranges.length - 1].endOutMs;
  const t = Math.max(0, Math.min(total, outputTimeMs));

  for (const r of ranges) {
    const isLast = r.index === ranges.length - 1;
    if (t < r.endOutMs || (isLast && t <= r.endOutMs)) {
      const localOutMs = Math.max(0, Math.min(r.durationOutMs, t - r.startOutMs));
      if (r.clip.kind === 'slide') {
        return {
          kind: 'slide',
          clip: r.clip,
          clipIndex: r.index,
          startOutMs: r.startOutMs,
          endOutMs: r.endOutMs,
          localOutMs,
          progress: r.durationOutMs > 0 ? localOutMs / r.durationOutMs : 1,
        };
      }
      const speed = Math.max(0.25, Math.min(4, r.clip.speed || 1));
      const sourceTimeMs = Math.min(
        r.clip.sourceEndMs,
        r.clip.sourceStartMs + localOutMs * speed,
      );
      return {
        kind: 'video',
        clip: r.clip,
        clipIndex: r.index,
        startOutMs: r.startOutMs,
        endOutMs: r.endOutMs,
        localOutMs,
        sourceTimeMs,
      };
    }
  }

  return null;
}

/**
 * Map a source-media timestamp from the primary recording (e.g., telemetry click or zoom block)
 * onto the current magnetic output timeline. Returns `null` if that source moment was cut out.
 */
export function mapPrimarySourceToOutputMs(
  sourceMs: number,
  clips: TimelineClip[],
): number | null {
  const ranges = getClipRanges(clips);
  for (const r of ranges) {
    if (r.clip.kind !== 'video' || !r.clip.isPrimaryRecording) continue;
    if (sourceMs >= r.clip.sourceStartMs && sourceMs <= r.clip.sourceEndMs) {
      const speed = Math.max(0.25, Math.min(4, r.clip.speed || 1));
      return Math.round(r.startOutMs + (sourceMs - r.clip.sourceStartMs) / speed);
    }
  }
  return null;
}

/**
 * Map a primary recording interval [srcStart, srcEnd] onto visible output timeline segments
 * (handles cases where a zoom block spans across a split or cut cleanly!).
 */
export function mapPrimaryIntervalToOutputRanges(
  srcStartMs: number,
  srcEndMs: number,
  clips: TimelineClip[],
): Array<{ startOutMs: number; endOutMs: number; clipId: string }> {
  const ranges = getClipRanges(clips);
  const segments: Array<{ startOutMs: number; endOutMs: number; clipId: string }> = [];

  for (const r of ranges) {
    if (r.clip.kind !== 'video' || !r.clip.isPrimaryRecording) continue;
    const overlapStart = Math.max(srcStartMs, r.clip.sourceStartMs);
    const overlapEnd = Math.min(srcEndMs, r.clip.sourceEndMs);
    if (overlapEnd > overlapStart) {
      const speed = Math.max(0.25, Math.min(4, r.clip.speed || 1));
      segments.push({
        clipId: r.clip.id,
        startOutMs: Math.round(r.startOutMs + (overlapStart - r.clip.sourceStartMs) / speed),
        endOutMs: Math.round(r.startOutMs + (overlapEnd - r.clip.sourceStartMs) / speed),
      });
    }
  }
  return segments;
}

/**
 * Split the VideoClip under `outputTimeMs` into two contiguous clips.
 * Returns null if playhead is on a slide or too close (< 250ms) to a clip boundary.
 */
export function splitVideoClipAtOutputMs(
  clips: TimelineClip[],
  outputTimeMs: number,
  idSuffix = String(Date.now()),
): { clips: TimelineClip[]; rightClipId: string } | null {
  const resolved = resolveTimelineAt(outputTimeMs, clips);
  if (!resolved || resolved.kind !== 'video') return null;

  const { clip, clipIndex, sourceTimeMs } = resolved;
  const minPieceMs = 250;
  if (
    sourceTimeMs - clip.sourceStartMs < minPieceMs ||
    clip.sourceEndMs - sourceTimeMs < minPieceMs
  ) {
    return null;
  }

  const splitPoint = Math.round(sourceTimeMs);
  const leftClip: VideoClip = {
    ...clip,
    sourceEndMs: splitPoint,
  };
  const rightId = `clip_${idSuffix}_b`;
  const rightClip: VideoClip = {
    ...clip,
    id: rightId,
    label: clip.label.includes('(Part') ? clip.label : `${clip.label} (Part 2)`,
    sourceStartMs: splitPoint,
  };

  const next = [...clips];
  next.splice(clipIndex, 1, leftClip, rightClip);
  return { clips: next, rightClipId: rightId };
}

/**
 * Immutable drag-and-drop reorder helper for magnetic timeline clips.
 */
export function reorderTimelineClips(
  clips: TimelineClip[],
  fromIndex: number,
  toIndex: number,
): TimelineClip[] {
  if (
    fromIndex < 0 ||
    fromIndex >= clips.length ||
    toIndex < 0 ||
    toIndex >= clips.length ||
    fromIndex === toIndex
  ) {
    return clips;
  }
  const next = [...clips];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
