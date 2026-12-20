import { describe, expect, it } from 'vitest';
import type { SlideClip, TelemetryData, TimelineClip, VideoClip } from '@shared/types';
import {
  clampCameraCenter,
  evaluateCameraAtTime,
  generateAutoZoomBlocks,
} from '../autoZoom';
import { createSyntheticDemoProject } from '../demoProject';
import { buildSmoothedCursorTrack, sampleCursorAtTime } from '../springCursor';
import {
  getClipRanges,
  getTotalTimelineDurationMs,
  mapPrimaryIntervalToOutputRanges,
  mapPrimarySourceToOutputMs,
  reorderTimelineClips,
  resolveTimelineAt,
  splitVideoClipAtOutputMs,
} from '../timelineMapper';

describe('autoZoom engine', () => {
  it('merges clicks within 2.2s into a single glide block with waypoints', () => {
    const telemetry: TelemetryData = {
      fps: 60,
      durationMs: 10000,
      display: { width: 2560, height: 1440, scaleFactor: 2 },
      events: [
        { t: 1000, x: 0.2, y: 0.3, type: 'click', button: 'left' },
        { t: 2500, x: 0.7, y: 0.4, type: 'click', button: 'left' },
        { t: 7000, x: 0.5, y: 0.8, type: 'click', button: 'left' },
      ],
    };

    const blocks = generateAutoZoomBlocks(telemetry);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].waypoints).toHaveLength(2);
    expect(blocks[0].scale).toBe(2.0);
    expect(blocks[1].waypoints).toHaveLength(1);

    // Midway between click 1 and click 2, camera should glide smoothly between x=0.2 and x=0.7
    const midCam = evaluateCameraAtTime(1750, blocks);
    expect(midCam.scale).toBeGreaterThan(1.9);
    expect(midCam.cx).toBeGreaterThan(0.35);
    expect(midCam.cx).toBeLessThan(0.55);
  });

  it('triggers dwell auto-zoom when cursor stays within 8px radius for >= 500ms', () => {
    const telemetry: TelemetryData = {
      fps: 60,
      durationMs: 4000,
      display: { width: 2000, height: 1000, scaleFactor: 2 }, // logical 1000x500
      events: [
        { t: 0, x: 0.1, y: 0.1, type: 'move' },
        { t: 500, x: 0.6, y: 0.5, type: 'move' },
        { t: 750, x: 0.602, y: 0.502, type: 'move' }, // ~2.2px away
        { t: 1050, x: 0.603, y: 0.501, type: 'move' }, // 550ms dwell within 8px
        { t: 2500, x: 0.9, y: 0.9, type: 'move' },
      ],
    };

    const blocks = generateAutoZoomBlocks(telemetry);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].source).toBe('auto-dwell');
  });

  it('clamps virtual camera viewport strictly inside [0, 1] bounds', () => {
    const corner = clampCameraCenter(0.02, 0.99, 2.0);
    expect(corner.cx).toBeCloseTo(0.25, 5);
    expect(corner.cy).toBeCloseTo(0.75, 5);

    const cropLeft = corner.cx - 0.5 / 2.0;
    const cropRight = corner.cx + 0.5 / 2.0;
    const cropTop = corner.cy - 0.5 / 2.0;
    const cropBottom = corner.cy + 0.5 / 2.0;
    expect(cropLeft).toBeGreaterThanOrEqual(0);
    expect(cropRight).toBeLessThanOrEqual(1);
    expect(cropTop).toBeGreaterThanOrEqual(0);
    expect(cropBottom).toBeLessThanOrEqual(1);
  });

  it('generates clustered zoom blocks on the synthetic demo project', () => {
    const demo = createSyntheticDemoProject();
    const blocks = generateAutoZoomBlocks(demo.telemetry);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
  });
});

describe('springCursor engine', () => {
  it('smooths high-frequency tremor while converging cleanly onto target', () => {
    const events = Array.from({ length: 120 }, (_, i) => ({
      t: Math.round((i * 1000) / 60),
      // Step move from 0.2 to 0.7 with +/- 0.015 jitter
      x: (i < 30 ? 0.2 : 0.7) + (i % 2 === 0 ? 0.015 : -0.015),
      y: 0.5,
      type: 'move' as const,
    }));

    const telemetry: TelemetryData = {
      fps: 60,
      durationMs: 2000,
      display: { width: 1920, height: 1080, scaleFactor: 1 },
      events,
    };

    const rawTrack = buildSmoothedCursorTrack(telemetry, 0);
    const smoothTrack = buildSmoothedCursorTrack(telemetry, 0.75);

    const jitterAmplitude = (track: typeof smoothTrack) => {
      const slice = track.samples.slice(95, 115).map((s) => s.x);
      return Math.max(...slice) - Math.min(...slice);
    };

    expect(jitterAmplitude(smoothTrack)).toBeLessThan(jitterAmplitude(rawTrack) * 0.35);

    const settled = sampleCursorAtTime(smoothTrack, 1900);
    expect(settled.x).toBeGreaterThan(0.68);
    expect(settled.x).toBeLessThan(0.72);
  });

  it('emits click ripples during the 460ms window after a click', () => {
    const telemetry: TelemetryData = {
      fps: 60,
      durationMs: 2000,
      display: { width: 1920, height: 1080, scaleFactor: 1 },
      events: [
        { t: 0, x: 0.4, y: 0.4, type: 'move' },
        { t: 500, x: 0.4, y: 0.4, type: 'click', button: 'left' },
        { t: 1500, x: 0.4, y: 0.4, type: 'move' },
      ],
    };

    const track = buildSmoothedCursorTrack(telemetry, 0.5);
    const duringClick = sampleCursorAtTime(track, 560);
    expect(duringClick.pressing).toBe(true);
    expect(duringClick.ripples).toHaveLength(1);
    expect(duringClick.ripples[0].progress).toBeGreaterThan(0);

    const afterRipple = sampleCursorAtTime(track, 1200);
    expect(afterRipple.ripples).toHaveLength(0);
  });
});

describe('timelineMapper (unified magnetic multi-clip timeline)', () => {
  const baseVideo: VideoClip = {
    id: 'clip_primary',
    kind: 'video',
    label: 'Main Recording',
    videoUrl: 'screencraft-media://local/p1/screen.webm',
    sourceStartMs: 0,
    sourceEndMs: 10000,
    sourceDurationMs: 10000,
    speed: 1,
    muted: false,
    isPrimaryRecording: true,
  };

  const introSlide: SlideClip = {
    id: 'slide_intro',
    kind: 'slide',
    durationMs: 2000,
    variant: 'title',
    layout: 'framed',
    title: 'Welcome',
    subtitle: 'Product walkthrough',
    backgroundId: 'match',
    textColor: '#ffffff',
    align: 'center',
  };

  const appendedClip: VideoClip = {
    id: 'clip_outro_demo',
    kind: 'video',
    label: 'Bonus Demo',
    videoUrl: 'blob:bonus-demo',
    sourceStartMs: 0,
    sourceEndMs: 4000,
    sourceDurationMs: 4000,
    speed: 2, // 4000ms at 2x speed -> 2000ms output
    muted: false,
    isPrimaryRecording: false,
  };

  it('splits a video clip cleanly at playhead and rejects edge/slide splits', () => {
    const split = splitVideoClipAtOutputMs([baseVideo], 4000, 'test');
    expect(split).not.toBeNull();
    expect(split!.clips).toHaveLength(2);
    const left = split!.clips[0] as VideoClip;
    const right = split!.clips[1] as VideoClip;
    expect(left.sourceStartMs).toBe(0);
    expect(left.sourceEndMs).toBe(4000);
    expect(right.sourceStartMs).toBe(4000);
    expect(right.sourceEndMs).toBe(10000);

    // Too close to edge (< 250ms) returns null
    expect(splitVideoClipAtOutputMs([baseVideo], 100)).toBeNull();
    // Cannot split a slide
    expect(splitVideoClipAtOutputMs([introSlide], 1000)).toBeNull();
  });

  it('resolves output timestamps across intro slide, split primary clips, and 2x appended video', () => {
    const split = splitVideoClipAtOutputMs([baseVideo], 4000, 't2')!;
    const clips: TimelineClip[] = [
      introSlide, // 0..2000ms
      split.clips[0], // 2000..6000ms (source 0..4000)
      { ...introSlide, id: 'slide_mid', durationMs: 1500 }, // 6000..7500ms
      split.clips[1], // 7500..13500ms (source 4000..10000)
      appendedClip, // 13500..15500ms (source 0..4000 @ 2x)
    ];

    expect(getTotalTimelineDurationMs(clips)).toBe(15500);
    expect(getClipRanges(clips)).toHaveLength(5);

    const pIntro = resolveTimelineAt(1000, clips);
    expect(pIntro?.kind).toBe('slide');
    if (pIntro?.kind === 'slide') expect(pIntro.clip.id).toBe('slide_intro');

    const pPart1 = resolveTimelineAt(3500, clips);
    expect(pPart1?.kind).toBe('video');
    if (pPart1?.kind === 'video') expect(pPart1.sourceTimeMs).toBe(1500);

    const pMid = resolveTimelineAt(6500, clips);
    expect(pMid?.kind).toBe('slide');
    if (pMid?.kind === 'slide') expect(pMid.clip.id).toBe('slide_mid');

    const pPart2 = resolveTimelineAt(8500, clips);
    expect(pPart2?.kind).toBe('video');
    if (pPart2?.kind === 'video') expect(pPart2.sourceTimeMs).toBe(5000);

    const pBonus = resolveTimelineAt(14500, clips);
    expect(pBonus?.kind).toBe('video');
    if (pBonus?.kind === 'video') {
      expect(pBonus.clip.id).toBe('clip_outro_demo');
      // 1000ms into 2x clip -> 2000ms source time
      expect(pBonus.sourceTimeMs).toBe(2000);
    }
  });

  it('reorders clips immutably and maps primary zoom intervals across splits', () => {
    const split = splitVideoClipAtOutputMs([baseVideo], 4000, 't3')!;
    const clips: TimelineClip[] = [
      split.clips[0], // 0..4000
      introSlide, // 4000..6000
      split.clips[1], // 6000..12000
    ];

    // Zoom spanning 3000..5000ms in primary source splits neatly across the mid slide!
    const segs = mapPrimaryIntervalToOutputRanges(3000, 5000, clips);
    expect(segs).toHaveLength(2);
    expect(segs[0]).toMatchObject({ startOutMs: 3000, endOutMs: 4000 });
    expect(segs[1]).toMatchObject({ startOutMs: 6000, endOutMs: 7000 });
    expect(mapPrimarySourceToOutputMs(5000, clips)).toBe(7000);

    // Drag-and-drop reorder slide from index 1 -> index 0 (Intro)
    const reordered = reorderTimelineClips(clips, 1, 0);
    expect(reordered.map((c) => c.id)).toEqual(['slide_intro', 'clip_primary', 'clip_t3_b']);
  });
});
