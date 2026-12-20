import type { TelemetryData, ZoomBlock, ZoomWaypoint } from '@shared/types';

export interface AutoZoomOptions {
  /** Magnification factor for auto-generated blocks (default 2.0) */
  defaultScale?: number;
  /** Dwell radius in logical pixels (default 8) */
  dwellRadiusPx?: number;
  /** Minimum dwell duration in milliseconds (default 500) */
  dwellDurationMs?: number;
  /** Merge consecutive actions occurring within this window into a single glide block (default 2200) */
  mergeWindowMs?: number;
  /** Lead-in time before trigger so zoom begins smoothly (default 350) */
  leadInMs?: number;
  /** Tail hold time after final action in block (default 1100) */
  tailMs?: number;
  /** Zoom in/out transition duration in ms (default 450) */
  transitionMs?: number;
}

interface RawTrigger {
  t: number;
  x: number;
  y: number;
  source: 'auto-click' | 'auto-dwell';
}

export interface CameraState {
  scale: number;
  cx: number;
  cy: number;
  activeBlockId: string | null;
}

const DEFAULTS: Required<AutoZoomOptions> = {
  defaultScale: 2.0,
  dwellRadiusPx: 8,
  dwellDurationMs: 500,
  mergeWindowMs: 2200,
  leadInMs: 350,
  tailMs: 1100,
  transitionMs: 450,
};

/**
 * Clamp the virtual camera center (cx, cy) so the zoomed crop viewport
 * [cx - 0.5/scale, cx + 0.5/scale] stays strictly inside [0, 1] x [0, 1].
 */
export function clampCameraCenter(
  cx: number,
  cy: number,
  scale: number,
): { cx: number; cy: number } {
  const safeScale = Math.max(1, scale);
  const halfSpan = 0.5 / safeScale;
  const clampedX = Math.max(halfSpan, Math.min(1 - halfSpan, cx));
  const clampedY = Math.max(halfSpan, Math.min(1 - halfSpan, cy));
  return { cx: clampedX, cy: clampedY };
}

function easeInOutCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

/**
 * Deterministic auto-zoom pass over telemetry.json:
 * - Triggers zoom on every click event
 * - Triggers zoom whenever the cursor dwells within `dwellRadiusPx` for >= `dwellDurationMs`
 * - Merges consecutive triggers within `mergeWindowMs` (~2.2s) into a single smooth glide block
 */
export function generateAutoZoomBlocks(
  telemetry: TelemetryData,
  options?: AutoZoomOptions,
): ZoomBlock[] {
  const opts = { ...DEFAULTS, ...options };
  const events = [...telemetry.events].sort((a, b) => a.t - b.t);
  if (events.length === 0) return [];

  const durationMs =
    telemetry.durationMs > 0
      ? telemetry.durationMs
      : (events[events.length - 1]?.t ?? 0) + 500;

  const logicalWidth =
    telemetry.display.width / Math.max(1, telemetry.display.scaleFactor || 1);
  const logicalHeight =
    telemetry.display.height / Math.max(1, telemetry.display.scaleFactor || 1);

  const triggers: RawTrigger[] = [];

  // 1. Click triggers
  for (const ev of events) {
    if (ev.type === 'click') {
      triggers.push({ t: ev.t, x: ev.x, y: ev.y, source: 'auto-click' });
    }
  }

  // 2. Dwell triggers (cursor remains within 8px radius for >= 500ms)
  const moveEvents = events.filter((e) => e.type === 'move' || e.type === 'click');
  let anchorIdx = 0;
  let dwellTriggeredForAnchor = false;

  for (let i = 1; i < moveEvents.length; i++) {
    const anchor = moveEvents[anchorIdx];
    const curr = moveEvents[i];
    const dxPx = (curr.x - anchor.x) * logicalWidth;
    const dyPx = (curr.y - anchor.y) * logicalHeight;
    const distPx = Math.hypot(dxPx, dyPx);

    if (distPx <= opts.dwellRadiusPx) {
      if (!dwellTriggeredForAnchor && curr.t - anchor.t >= opts.dwellDurationMs) {
        // Check we didn't already have a click right at this spot/time
        const hasNearbyClick = triggers.some(
          (tr) => tr.source === 'auto-click' && Math.abs(tr.t - anchor.t) < opts.dwellDurationMs,
        );
        if (!hasNearbyClick) {
          triggers.push({
            t: anchor.t + Math.round(opts.dwellDurationMs * 0.5),
            x: anchor.x,
            y: anchor.y,
            source: 'auto-dwell',
          });
        }
        dwellTriggeredForAnchor = true;
      }
    } else {
      anchorIdx = i;
      dwellTriggeredForAnchor = false;
    }
  }

  if (triggers.length === 0) return [];
  triggers.sort((a, b) => a.t - b.t);

  // 3. Cluster consecutive triggers within mergeWindowMs into glide blocks
  const clusters: RawTrigger[][] = [];
  for (const tr of triggers) {
    const current = clusters[clusters.length - 1];
    if (!current) {
      clusters.push([tr]);
    } else {
      const prev = current[current.length - 1];
      if (tr.t - prev.t <= opts.mergeWindowMs) {
        current.push(tr);
      } else {
        clusters.push([tr]);
      }
    }
  }

  // 4. Convert clusters to non-overlapping ZoomBlocks
  const blocks: ZoomBlock[] = clusters.map((cluster, idx) => {
    const first = cluster[0];
    const last = cluster[cluster.length - 1];
    const startMs = Math.max(0, first.t - opts.leadInMs);
    const endMs = Math.min(durationMs, Math.max(last.t + opts.tailMs, startMs + 1200));

    const waypoints: ZoomWaypoint[] = cluster.map((item) => ({
      t: item.t,
      x: item.x,
      y: item.y,
    }));

    return {
      id: `zoom_${idx + 1}_${first.t}`,
      startMs,
      endMs,
      scale: opts.defaultScale,
      x: first.x,
      y: first.y,
      waypoints,
      source: cluster.some((c) => c.source === 'auto-click') ? 'auto-click' : 'auto-dwell',
      transitionMs: opts.transitionMs,
    };
  });

  // Resolve any boundary overlap between neighboring blocks cleanly
  for (let i = 1; i < blocks.length; i++) {
    const prev = blocks[i - 1];
    const curr = blocks[i];
    if (prev.endMs > curr.startMs) {
      const mid = Math.round((prev.endMs + curr.startMs) / 2);
      prev.endMs = mid;
      curr.startMs = mid;
    }
  }

  return blocks;
}

function interpolateWaypoints(block: ZoomBlock, timeMs: number): { x: number; y: number } {
  const waypoints = block.waypoints;
  if (!waypoints || waypoints.length === 0) {
    return { x: block.x, y: block.y };
  }
  if (waypoints.length === 1 || timeMs <= waypoints[0].t) {
    return { x: waypoints[0].x, y: waypoints[0].y };
  }
  const last = waypoints[waypoints.length - 1];
  if (timeMs >= last.t) {
    return { x: last.x, y: last.y };
  }

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    if (timeMs >= a.t && timeMs <= b.t) {
      const span = Math.max(1, b.t - a.t);
      const u = easeInOutCubic((timeMs - a.t) / span);
      return {
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
      };
    }
  }

  return { x: block.x, y: block.y };
}

/**
 * Evaluate exact virtual camera zoom & clamped center at timestamp `timeMs`.
 */
export function evaluateCameraAtTime(timeMs: number, zoomBlocks: ZoomBlock[]): CameraState {
  for (const block of zoomBlocks) {
    if (timeMs >= block.startMs && timeMs <= block.endMs) {
      const duration = Math.max(1, block.endMs - block.startMs);
      const transition = Math.min(block.transitionMs || 450, duration * 0.42);

      let weight = 1;
      if (timeMs < block.startMs + transition) {
        weight = easeInOutCubic((timeMs - block.startMs) / Math.max(1, transition));
      } else if (timeMs > block.endMs - transition) {
        weight = easeInOutCubic((block.endMs - timeMs) / Math.max(1, transition));
      }

      const target = interpolateWaypoints(block, timeMs);
      const scale = 1 + (block.scale - 1) * weight;

      // Blend center from neutral (0.5, 0.5) to target as we zoom in, then clamp safely
      const rawCx = 0.5 + (target.x - 0.5) * weight;
      const rawCy = 0.5 + (target.y - 0.5) * weight;
      const clamped = clampCameraCenter(rawCx, rawCy, scale);

      return {
        scale,
        cx: clamped.cx,
        cy: clamped.cy,
        activeBlockId: block.id,
      };
    }
  }

  return { scale: 1, cx: 0.5, cy: 0.5, activeBlockId: null };
}
