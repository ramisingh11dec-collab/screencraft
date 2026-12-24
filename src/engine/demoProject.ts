import type { LoadedProject, TelemetryData, TelemetryEvent, TranscriptWord } from '@shared/types';

/**
 * Creates a rich 12-second synthetic demo recording with realistic cursor motion,
 * 5 clicks (including a cluster that tests 2.2s glide merging) and a 750ms dwell.
 */
export function createSyntheticDemoProject(): LoadedProject {
  const durationMs = 14000;
  const fps = 60;
  const events: TelemetryEvent[] = [];

  interface KeyPoint {
    t: number;
    x: number;
    y: number;
    click?: boolean;
  }

  const path: KeyPoint[] = [
    { t: 0, x: 0.5, y: 0.5 },
    { t: 650, x: 0.22, y: 0.28 },
    { t: 1100, x: 0.17, y: 0.23, click: true }, // Block 1 (click 1): Sidebar "Analytics"
    { t: 1850, x: 0.38, y: 0.24 },
    { t: 2250, x: 0.41, y: 0.24, click: true }, // Block 1 (click 2, <2.2s): Glide to filter pill
    { t: 4950, x: 0.62, y: 0.52 },
    // Block 2 (dwell): Hover on chart peak for 800ms (>2.2s after click 2)
    { t: 5750, x: 0.621, y: 0.521 },
    { t: 7900, x: 0.78, y: 0.16 },
    { t: 8400, x: 0.84, y: 0.14, click: true }, // Block 3 (click 3): "Publish Share Link" CTA
    { t: 9300, x: 0.72, y: 0.42 },
    { t: 9700, x: 0.72, y: 0.42, click: true }, // Block 3 (click 4): Glide to modal confirm
    { t: 10900, x: 0.52, y: 0.66 },
    { t: 11300, x: 0.52, y: 0.66, click: true }, // Block 3 (click 5): Glide to copy link
    { t: 14000, x: 0.5, y: 0.5 },
  ];

  // Interpolate 60Hz cursor moves with tiny natural micro-jitter so spring smoothing shines
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const span = Math.max(1, b.t - a.t);
    const steps = Math.max(1, Math.round((span / 1000) * fps));
    const isDwellSegment = Math.hypot(b.x - a.x, b.y - a.y) < 0.005;

    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const smoothU = u * u * (3 - 2 * u);
      const t = Math.round(a.t + span * u);
      const jitterX = isDwellSegment ? 0 : Math.sin(t * 0.08) * 0.0022;
      const jitterY = isDwellSegment ? 0 : Math.cos(t * 0.11) * 0.0018;
      events.push({
        t,
        x: Math.max(0.02, Math.min(0.98, a.x + (b.x - a.x) * smoothU + jitterX)),
        y: Math.max(0.02, Math.min(0.98, a.y + (b.y - a.y) * smoothU + jitterY)),
        type: 'move',
      });
    }

    if (b.click) {
      events.push({
        t: b.t,
        x: b.x,
        y: b.y,
        type: 'click',
        button: 'left',
      });
    }
  }

  // Include representative keyboard shortcuts so Keystroke Keycaps showcase immediately in the demo
  events.push(
    {
      t: 1350,
      x: 0.17,
      y: 0.23,
      type: 'keydown',
      key: 'KeyK',
      keyLabel: '⌘K',
      modifiers: { meta: true },
      isShortcut: true,
    },
    {
      t: 8650,
      x: 0.84,
      y: 0.14,
      type: 'keydown',
      key: 'Enter',
      keyLabel: '⌘↵',
      modifiers: { meta: true },
      isShortcut: true,
    },
    {
      t: 11450,
      x: 0.52,
      y: 0.66,
      type: 'keydown',
      key: 'KeyC',
      keyLabel: '⌘C',
      modifiers: { meta: true },
      isShortcut: true,
    },
  );
  events.sort((a, b) => a.t - b.t);

  // Pre-timed word-level transcript (including sample fillers & pause) so users can test Doc-Style Editing instantly
  const demoTranscript: TranscriptWord[] = [
    { id: 'w_1', text: 'Welcome', startMs: 250, endMs: 650 },
    { id: 'w_2', text: 'to', startMs: 660, endMs: 820 },
    { id: 'w_3', text: 'ScreenCraft', startMs: 840, endMs: 1420 },
    { id: 'w_4', text: 'Studio.', startMs: 1440, endMs: 1920 },
    { id: 'w_5', text: 'Um,', startMs: 1960, endMs: 2340, isFiller: true },
    { id: 'w_6', text: 'every', startMs: 2380, endMs: 2740 },
    { id: 'w_7', text: 'click', startMs: 2760, endMs: 3120 },
    { id: 'w_8', text: 'generates', startMs: 3140, endMs: 3680 },
    { id: 'w_9', text: 'smooth', startMs: 3700, endMs: 4120 },
    { id: 'w_10', text: 'auto-zoom', startMs: 4140, endMs: 4720 },
    { id: 'w_11', text: '[1.4s pause]', startMs: 4750, endMs: 6150, isPause: true },
    { id: 'w_12', text: 'and', startMs: 6180, endMs: 6420 },
    { id: 'w_13', text: 'uh,', startMs: 6450, endMs: 6820, isFiller: true },
    { id: 'w_14', text: 'focus', startMs: 6860, endMs: 7240 },
    { id: 'w_15', text: 'lens', startMs: 7260, endMs: 7660 },
    { id: 'w_16', text: 'magnification.', startMs: 7680, endMs: 8450 },
    { id: 'w_17', text: 'Publish', startMs: 8520, endMs: 9040 },
    { id: 'w_18', text: 'crisp', startMs: 9060, endMs: 9440 },
    { id: 'w_19', text: '4K', startMs: 9460, endMs: 9820 },
    { id: 'w_20', text: 'MP4', startMs: 9840, endMs: 10300 },
    { id: 'w_21', text: 'or', startMs: 10320, endMs: 10520 },
    { id: 'w_22', text: 'GIF', startMs: 10540, endMs: 10940 },
    { id: 'w_23', text: 'locally', startMs: 10960, endMs: 11520 },
    { id: 'w_24', text: 'in', startMs: 11540, endMs: 11760 },
    { id: 'w_25', text: 'seconds.', startMs: 11780, endMs: 12650 },
  ];

  const telemetry: TelemetryData = {
    fps,
    durationMs,
    display: {
      width: 2560,
      height: 1440,
      scaleFactor: 2,
    },
    events,
  };

  return {
    id: 'demo_studio_session',
    name: 'Product Launch Demo (Sample)',
    createdAt: new Date().toISOString(),
    dirPath: '',
    screenVideoUrl: '',
    telemetry,
    transcript: demoTranscript,
    isSyntheticDemo: true,
  };
}

/**
 * Renders a crisp, animated mock SaaS Analytics app onto an internal canvas
 * so the demo project showcases auto-zoom, glide transitions, and WebCodecs export cleanly.
 */
export function drawSyntheticAppFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number,
  h: number,
  timeMs: number,
): void {
  const s = w / 1280;

  // App background
  ctx.fillStyle = '#0c0d12';
  ctx.fillRect(0, 0, w, h);

  // macOS window chrome bar
  ctx.fillStyle = '#151722';
  ctx.fillRect(0, 0, w, 42 * s);
  ctx.fillStyle = '#26293a';
  ctx.fillRect(0, 42 * s, w, 1 * s);

  const dots = ['#ef4444', '#f59e0b', '#22c55e'];
  dots.forEach((color, idx) => {
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc((22 + idx * 18) * s, 21 * s, 5.5 * s, 0, Math.PI * 2);
    ctx.fill();
  });

  // URL bar
  ctx.fillStyle = '#0c0d12';
  roundRectPath(ctx, 430 * s, 9 * s, 420 * s, 24 * s, 6 * s);
  ctx.fill();
  ctx.fillStyle = '#94a3b8';
  ctx.font = `${12 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('app.screencraft.io / studio / analytics', 640 * s, 25 * s);
  ctx.textAlign = 'left';

  // Left sidebar
  ctx.fillStyle = '#11131c';
  ctx.fillRect(0, 43 * s, 250 * s, h - 43 * s);
  ctx.fillStyle = '#1f2233';
  ctx.fillRect(250 * s, 43 * s, 1 * s, h - 43 * s);

  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 ${17 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  ctx.fillText('ScreenCraft Studio', 24 * s, 84 * s);

  const navItems = ['Overview', 'Analytics', 'Slides & Cuts', 'Exports (4K)', 'JSON Bundle'];
  const analyticsActive = timeMs >= 1100;
  navItems.forEach((label, idx) => {
    const y = (118 + idx * 42) * s;
    const isActive = (idx === 1 && analyticsActive) || (idx === 0 && !analyticsActive);
    if (isActive) {
      ctx.fillStyle = 'rgba(124, 58, 237, 0.22)';
      roundRectPath(ctx, 16 * s, y - 22 * s, 218 * s, 34 * s, 8 * s);
      ctx.fill();
      ctx.strokeStyle = 'rgba(139, 92, 246, 0.55)';
      ctx.lineWidth = 1 * s;
      ctx.stroke();
    }
    ctx.fillStyle = isActive ? '#e9d5ff' : '#94a3b8';
    ctx.font = `500 ${14 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText(label, 32 * s, y);
  });

  // Top header inside main pane
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 ${26 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  ctx.fillText(analyticsActive ? 'Local GPU Export Metrics' : 'Workspace Overview', 290 * s, 106 * s);

  // Filter pill
  const filterSelected = timeMs >= 2250;
  ctx.fillStyle = filterSelected ? '#4c1d95' : '#1e2130';
  roundRectPath(ctx, 480 * s, 152 * s, 128 * s, 32 * s, 8 * s);
  ctx.fill();
  ctx.fillStyle = filterSelected ? '#f5f3ff' : '#cbd5e1';
  ctx.font = `600 ${13 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  ctx.fillText(filterSelected ? 'Last 30 Days ✓' : 'Last 7 Days', 498 * s, 173 * s);

  // Primary CTA button (Export 4K Video)
  const published = timeMs >= 8400;
  const grad = ctx.createLinearGradient(980 * s, 80 * s, 1180 * s, 120 * s);
  grad.addColorStop(0, '#ff5e3a');
  grad.addColorStop(1, '#ff8c1a');
  ctx.fillStyle = grad;
  roundRectPath(ctx, 985 * s, 80 * s, 190 * s, 38 * s, 10 * s);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 ${14 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  ctx.fillText(published ? '4K MP4 Ready ✓' : 'Export 4K Video', 1022 * s, 104 * s);

  // Metric cards
  const metrics = [
    { label: 'Local 4K Exports', value: 'Unlimited', delta: 'WebCodecs Local' },
    { label: 'Export Speed', value: '60 FPS', delta: 'WebCodecs' },
    { label: 'Watermark', value: 'None', delta: 'On-device' },
  ];
  metrics.forEach((m, i) => {
    const x = (290 + i * 315) * s;
    const y = 205 * s;
    ctx.fillStyle = '#151824';
    roundRectPath(ctx, x, y, 295 * s, 110 * s, 14 * s);
    ctx.fill();
    ctx.strokeStyle = '#23283d';
    ctx.lineWidth = 1 * s;
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 ${13 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText(m.label, x + 22 * s, y + 34 * s);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${28 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText(m.value, x + 22 * s, y + 78 * s);

    ctx.fillStyle = '#34d399';
    ctx.font = `600 ${13 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText(m.delta, x + 195 * s, y + 76 * s);
  });

  // Animated area chart card
  const chartX = 290 * s;
  const chartY = 340 * s;
  const chartW = 925 * s;
  const chartH = 310 * s;
  ctx.fillStyle = '#151824';
  roundRectPath(ctx, chartX, chartY, chartW, chartH, 16 * s);
  ctx.fill();
  ctx.strokeStyle = '#23283d';
  ctx.stroke();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 ${16 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  ctx.fillText('Hardware-Accelerated Export Throughput (FPS)', chartX + 24 * s, chartY + 38 * s);

  // Chart curve
  const points = [0.22, 0.34, 0.31, 0.56, 0.48, 0.72, 0.86, 0.78, 0.92, 0.89];
  const wave = Math.sin(timeMs * 0.003) * 0.02;
  ctx.beginPath();
  points.forEach((p, idx) => {
    const px = chartX + 40 * s + (idx / (points.length - 1)) * (chartW - 80 * s);
    const py = chartY + chartH - 42 * s - (p + (idx % 2 === 0 ? wave : -wave)) * (chartH - 110 * s);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = '#a855f7';
  ctx.lineWidth = 3.5 * s;
  ctx.stroke();

  // Dwell highlight dot on chart peak
  const peakX = chartX + 40 * s + (6 / 9) * (chartW - 80 * s);
  const peakY = chartY + chartH - 42 * s - 0.86 * (chartH - 110 * s);
  ctx.beginPath();
  ctx.fillStyle = '#f472b6';
  ctx.arc(peakX, peakY, 7 * s, 0, Math.PI * 2);
  ctx.fill();

  // Share modal after click 3 (t >= 8400ms)
  if (timeMs >= 8400) {
    const modalAlpha = Math.min(1, (timeMs - 8400) / 220);
    ctx.save();
    ctx.globalAlpha = modalAlpha;
    ctx.fillStyle = 'rgba(2, 6, 23, 0.62)';
    ctx.fillRect(0, 0, w, h);

    const mx = 420 * s;
    const my = 210 * s;
    const mw = 520 * s;
    const mh = 310 * s;
    ctx.fillStyle = '#181a28';
    roundRectPath(ctx, mx, my, mw, mh, 18 * s);
    ctx.fill();
    ctx.strokeStyle = '#4c1d95';
    ctx.lineWidth = 1.5 * s;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${20 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText('Hardware-Accelerated 4K MP4 Export', mx + 28 * s, my + 48 * s);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `400 ${14 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText('100% local · Auto-zoom & slides baked at 60 FPS H.264', mx + 28 * s, my + 78 * s);

    // Output path box
    ctx.fillStyle = '#0d0f18';
    roundRectPath(ctx, mx + 28 * s, my + 108 * s, mw - 56 * s, 46 * s, 10 * s);
    ctx.fill();
    ctx.fillStyle = '#14f195';
    ctx.font = `500 ${14 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText('~/Movies/product-launch-demo-4k-60fps.mp4', mx + 44 * s, my + 136 * s);

    // Confirm toggle pill
    const confirmed = timeMs >= 9700;
    ctx.fillStyle = confirmed ? '#065f46' : '#272a3f';
    roundRectPath(ctx, mx + 28 * s, my + 174 * s, 220 * s, 36 * s, 8 * s);
    ctx.fill();
    ctx.fillStyle = confirmed ? '#a7f3d0' : '#cbd5e1';
    ctx.font = `600 ${13 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText(confirmed ? '✓ Hardware Encoder Active' : 'Enable Hardware Encoder', mx + 42 * s, my + 197 * s);

    // Save button
    const copied = timeMs >= 11300;
    ctx.fillStyle = copied ? '#10b981' : '#ff5e3a';
    roundRectPath(ctx, mx + 170 * s, my + 236 * s, 180 * s, 42 * s, 10 * s);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${14 * s}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
    ctx.fillText(copied ? 'Saved to Disk ✓' : 'Save 4K MP4', mx + 210 * s, my + 262 * s);
    ctx.restore();
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
