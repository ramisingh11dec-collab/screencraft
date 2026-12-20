import type { TelemetryData, TelemetryEvent } from '@shared/types';

export interface CursorSample {
  t: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface ClickRipple {
  x: number;
  y: number;
  /** 0 at click moment -> 1 when fully faded */
  progress: number;
  button: 'left' | 'right' | 'middle';
}

export interface SmoothedCursorTrack {
  fps: number;
  dtMs: number;
  samples: CursorSample[];
  clicks: Array<{ t: number; x: number; y: number; button: 'left' | 'right' | 'middle' }>;
}

export interface CursorFrameState {
  x: number;
  y: number;
  visible: boolean;
  pressing: boolean;
  ripples: ClickRipple[];
}

const RIPPLE_DURATION_MS = 460;

function sampleRawPointerAt(events: TelemetryEvent[], t: number, startIdx: number): {
  x: number;
  y: number;
  nextIdx: number;
} {
  let idx = startIdx;
  while (idx + 1 < events.length && events[idx + 1].t <= t) {
    idx++;
  }
  const curr = events[idx];
  const next = events[idx + 1];
  if (!next || next.t <= curr.t) {
    return { x: curr.x, y: curr.y, nextIdx: idx };
  }
  const u = Math.max(0, Math.min(1, (t - curr.t) / (next.t - curr.t)));
  return {
    x: curr.x + (next.x - curr.x) * u,
    y: curr.y + (next.y - curr.y) * u,
    nextIdx: idx,
  };
}

/**
 * Second-order mass-spring-damper simulation over raw telemetry cursor events.
 * Eliminates high-frequency hand jitter while preserving crisp intentional motion.
 *
 * smoothing = 0   -> raw pointer coordinates
 * smoothing = 0.65 -> balanced Screen Studio feel
 * smoothing = 1.0  -> ultra-silky cinematic glide
 */
export function buildSmoothedCursorTrack(
  telemetry: TelemetryData,
  smoothing: number,
  fps = 60,
): SmoothedCursorTrack {
  const pointerEvents = telemetry.events
    .filter((e) => e.type === 'move' || e.type === 'click')
    .sort((a, b) => a.t - b.t);

  const clicks = telemetry.events
    .filter((e) => e.type === 'click')
    .sort((a, b) => a.t - b.t)
    .map((e) => ({
      t: e.t,
      x: e.x,
      y: e.y,
      button: e.button ?? ('left' as const),
    }));

  const dtMs = 1000 / fps;
  if (pointerEvents.length === 0) {
    return { fps, dtMs, samples: [], clicks };
  }

  const durationMs = Math.max(
    telemetry.durationMs,
    pointerEvents[pointerEvents.length - 1].t,
  );
  const totalSteps = Math.max(1, Math.ceil(durationMs / dtMs) + 1);

  const s = Math.max(0, Math.min(1, smoothing));
  // Higher smoothing -> lower stiffness omega -> softer spring response
  // Critically damped (zeta = 1.0) avoids unwanted cursor overshoot around small buttons
  const omega = 42 - s * 28; // rad/s: 42 (snappy) -> 14 (silky)
  const stiffness = omega * omega;
  const damping = 2 * omega; // zeta = 1.0
  const dtSec = 1 / fps;

  let px = pointerEvents[0].x;
  let py = pointerEvents[0].y;
  let vx = 0;
  let vy = 0;
  let eventIdx = 0;

  const samples: CursorSample[] = new Array(totalSteps);

  for (let step = 0; step < totalSteps; step++) {
    const t = step * dtMs;
    const raw = sampleRawPointerAt(pointerEvents, t, eventIdx);
    eventIdx = raw.nextIdx;

    if (s <= 0.01) {
      vx = (raw.x - px) / dtSec;
      vy = (raw.y - py) / dtSec;
      px = raw.x;
      py = raw.y;
    } else {
      // Sub-step twice for numerical stability at high stiffness
      const subSteps = 2;
      const subDt = dtSec / subSteps;
      for (let sub = 0; sub < subSteps; sub++) {
        const ax = stiffness * (raw.x - px) - damping * vx;
        const ay = stiffness * (raw.y - py) - damping * vy;
        vx += ax * subDt;
        vy += ay * subDt;
        px += vx * subDt;
        py += vy * subDt;
      }
    }

    samples[step] = {
      t,
      x: Math.max(0, Math.min(1, px)),
      y: Math.max(0, Math.min(1, py)),
      vx,
      vy,
    };
  }

  return { fps, dtMs, samples, clicks };
}

/**
 * O(1) cursor position & click ripple query at timestamp `timeMs`.
 */
export function sampleCursorAtTime(
  track: SmoothedCursorTrack,
  timeMs: number,
): CursorFrameState {
  if (track.samples.length === 0) {
    return { x: 0.5, y: 0.5, visible: false, pressing: false, ripples: [] };
  }

  const exactIndex = Math.max(0, timeMs / track.dtMs);
  const idx0 = Math.min(track.samples.length - 1, Math.floor(exactIndex));
  const idx1 = Math.min(track.samples.length - 1, idx0 + 1);
  const frac = exactIndex - idx0;

  const a = track.samples[idx0];
  const b = track.samples[idx1];
  const x = a.x + (b.x - a.x) * frac;
  const y = a.y + (b.y - a.y) * frac;

  const ripples: ClickRipple[] = [];
  let pressing = false;

  for (const click of track.clicks) {
    const age = timeMs - click.t;
    if (age >= 0 && age <= RIPPLE_DURATION_MS) {
      ripples.push({
        x: click.x,
        y: click.y,
        progress: age / RIPPLE_DURATION_MS,
        button: click.button,
      });
      if (age <= 110) {
        pressing = true;
      }
    }
  }

  return { x, y, visible: true, pressing, ripples };
}
