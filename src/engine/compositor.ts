import type { CropRegion, EditorAnnotation, SlideClip, StudioStyle, ZoomBlock } from '@shared/types';
import { evaluateCameraAtTime } from './autoZoom';
import { drawSyntheticAppFrame } from './demoProject';
import { BACKDROP_PRESETS } from './presets';
import { sampleCursorAtTime, type SmoothedCursorTrack } from './springCursor';

export type DrawableVideoSource =
  | HTMLVideoElement
  | HTMLCanvasElement
  | OffscreenCanvas
  | ImageBitmap
  | VideoFrame;

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  width: number;
  height: number;
  timeMs: number;
  style: StudioStyle;
  zoomBlocks: ZoomBlock[];
  cursorTrack: SmoothedCursorTrack;
  source?: DrawableVideoSource | null;
  sourceWidth?: number;
  sourceHeight?: number;
  /** Optional custom capture region normalized to [0, 1] of the full display */
  cropRegion?: CropRegion;
  webcamSource?: DrawableVideoSource | null;
  webcamWidth?: number;
  webcamHeight?: number;
  isSyntheticDemo?: boolean;
  /** True for primary recording clips with telemetry/auto-zoom/cursor overlays; false for appended clips */
  applyTelemetry?: boolean;
  /** Optional timeline output timestamp & non-destructive annotations / privacy blurs */
  outputTimeMs?: number;
  annotations?: EditorAnnotation[];
  /** Optional in-progress annotation stroke being drawn live on the canvas */
  draftAnnotation?: EditorAnnotation | null;
  /** Reusable scratch canvas for synthetic demo rendering */
  syntheticScratch?: HTMLCanvasElement | OffscreenCanvas | null;
}

/**
 * Helper used by both compositor rendering and EditorView canvas hit-testing
 * to map between canvas pixel space and normalized video frame [0, 1] space.
 */
export function computeStudioFrameRect(
  width: number,
  height: number,
  paddingPct: number,
  sourceWidth: number,
  sourceHeight: number,
  cropRegion?: CropRegion,
): { frameX: number; frameY: number; frameW: number; frameH: number } {
  const regionW = Math.max(0.05, Math.min(1, cropRegion?.width ?? 1));
  const regionH = Math.max(0.05, Math.min(1, cropRegion?.height ?? 1));
  const baseSrcW = regionW * sourceWidth;
  const baseSrcH = regionH * sourceHeight;

  const padX = (paddingPct / 100) * width;
  const padY = (paddingPct / 100) * height;
  const availW = Math.max(10, width - padX * 2);
  const availH = Math.max(10, height - padY * 2);

  const mediaAspect = baseSrcW > 0 && baseSrcH > 0 ? baseSrcW / baseSrcH : 16 / 9;
  let frameW = availW;
  let frameH = availW / mediaAspect;
  if (frameH > availH) {
    frameH = availH;
    frameW = availH * mediaAspect;
  }
  return {
    frameX: (width - frameW) / 2,
    frameY: (height - frameH) / 2,
    frameW,
    frameH,
  };
}

function roundedRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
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

function drawBackdropById(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number,
  h: number,
  backdropId: string,
): void {
  const preset = BACKDROP_PRESETS.find((b) => b.id === backdropId) ?? BACKDROP_PRESETS[0];

  if (preset.type === 'solid') {
    ctx.fillStyle = preset.colors[0];
    ctx.fillRect(0, 0, w, h);
    return;
  }

  const angleRad = ((preset.angle ?? 135) * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  const len = Math.hypot(w, h) / 2;
  const x0 = cx - Math.cos(angleRad) * len;
  const y0 = cy - Math.sin(angleRad) * len;
  const x1 = cx + Math.cos(angleRad) * len;
  const y1 = cy + Math.sin(angleRad) * len;

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  preset.colors.forEach((color, idx) => {
    grad.addColorStop(idx / Math.max(1, preset.colors.length - 1), color);
  });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle ambient glow for depth
  const radial = ctx.createRadialGradient(w * 0.2, h * 0.15, 0, w * 0.2, h * 0.15, w * 0.7);
  radial.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
  radial.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, w, h);
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number,
  h: number,
  style: StudioStyle,
): void {
  drawBackdropById(ctx, w, h, style.backdropId);
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  if (!text.trim()) return [];
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = `${current} ${words[i]}`;
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

/**
 * Renders an inserted Studio Slide Card (Title / Chapter / Clean) cleanly for BOTH
 * live 60 FPS preview and offline Mediabunny WebCodecs MP4 export.
 *
 * When `slide.layout === 'framed'`, renders inside the exact same Studio Backdrop +
 * padded rounded drop-shadow card aesthetic as your recorded screen clips!
 */
export function renderSlideFrame(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  width: number;
  height: number;
  slide: SlideClip;
  slideLocalMs: number;
  style: StudioStyle;
}): void {
  const { ctx, width, height, slide, slideLocalMs, style } = params;
  ctx.clearRect(0, 0, width, height);

  const outerBgId = style.backdropId === 'none' ? 'nordic-slate' : style.backdropId;
  const cardBgId = slide.backgroundId === 'match' ? outerBgId : slide.backgroundId;

  const isFramed = slide.layout === 'framed' && style.backdropId !== 'none';
  const resolutionScale = height / 1080;

  // Compute slide card bounding rect (either full-bleed or matching Studio padded card)
  let cardX = 0;
  let cardY = 0;
  let cardW = width;
  let cardH = height;
  let cornerRadius = 0;

  if (isFramed) {
    drawBackdropById(ctx, width, height, outerBgId);
    const padPct = Math.max(5, style.paddingPct || 7);
    const padX = (padPct / 100) * width;
    const padY = (padPct / 100) * height;
    cardX = padX;
    cardY = padY;
    cardW = Math.max(20, width - padX * 2);
    cardH = Math.max(20, height - padY * 2);
    cornerRadius = Math.max(12, style.borderRadius || 18) * resolutionScale;

    // Soft Studio drop shadow matching video clips
    if (style.shadowIntensity > 0) {
      ctx.save();
      ctx.shadowColor = `rgba(0, 0, 0, ${0.72 * style.shadowIntensity})`;
      ctx.shadowBlur = 58 * resolutionScale * style.shadowIntensity;
      ctx.shadowOffsetY = 24 * resolutionScale * style.shadowIntensity;
      ctx.fillStyle = '#0d0f16';
      roundedRect(ctx, cardX, cardY, cardW, cardH, cornerRadius);
      ctx.fill();
      ctx.restore();
    }
  }

  // Draw card fill inside clipped rounded rect
  ctx.save();
  if (isFramed) {
    roundedRect(ctx, cardX, cardY, cardW, cardH, cornerRadius);
    ctx.clip();
  }

  if (slide.backgroundId === 'match' && isFramed) {
    // Sleek dark obsidian studio glass card that harmonizes with the outer Studio Backdrop
    const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
    cardGrad.addColorStop(0, '#131620');
    cardGrad.addColorStop(0.55, '#0d0f17');
    cardGrad.addColorStop(1, '#18141f');
    ctx.fillStyle = cardGrad;
    ctx.fillRect(cardX, cardY, cardW, cardH);

    // Subtle warm top-left ambient studio sheen
    const sheen = ctx.createRadialGradient(
      cardX + cardW * 0.22,
      cardY + cardH * 0.18,
      0,
      cardX + cardW * 0.22,
      cardY + cardH * 0.18,
      cardW * 0.65,
    );
    sheen.addColorStop(0, 'rgba(255, 123, 84, 0.14)');
    sheen.addColorStop(1, 'rgba(255, 123, 84, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(cardX, cardY, cardW, cardH);
  } else {
    drawBackdropById(ctx, width, height, cardBgId);
    const vig = ctx.createRadialGradient(
      cardX + cardW / 2,
      cardY + cardH / 2,
      Math.min(cardW, cardH) * 0.15,
      cardX + cardW / 2,
      cardY + cardH / 2,
      Math.max(cardW, cardH) * 0.72,
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0.14)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(cardX, cardY, cardW, cardH);
  }

  // Smooth fade + gentle float-up transition
  const fadeMs = Math.min(260, slide.durationMs * 0.24);
  let alpha = 1;
  if (slideLocalMs < fadeMs) {
    alpha = Math.max(0, Math.min(1, slideLocalMs / Math.max(1, fadeMs)));
  } else if (slideLocalMs > slide.durationMs - fadeMs) {
    alpha = Math.max(0, Math.min(1, (slide.durationMs - slideLocalMs) / Math.max(1, fadeMs)));
  }
  const easedAlpha = alpha * alpha * (3 - 2 * alpha);
  const slideUpPx = (1 - easedAlpha) * (cardH * 0.02);

  const titleText = slide.title.trim();
  const subtitleText = slide.subtitle.trim();

  if (titleText || subtitleText) {
    const s = Math.min(cardW, cardH) / 960;
    const maxTextW = cardW * 0.78;
    const isLeft = slide.align === 'left';
    const anchorX = isLeft ? cardX + cardW * 0.11 : cardX + cardW / 2;

    ctx.save();
    ctx.globalAlpha = easedAlpha;
    ctx.textAlign = isLeft ? 'left' : 'center';
    ctx.textBaseline = 'middle';

    const titleFontPx = Math.round(74 * s);
    const subFontPx = Math.round(30 * s);
    const titleLineH = Math.round(titleFontPx * 1.18);
    const subLineH = Math.round(subFontPx * 1.42);

    ctx.font = `800 ${titleFontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
    const titleLines = wrapTextLines(ctx, titleText, maxTextW);

    ctx.font = `500 ${subFontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
    const subLines = wrapTextLines(ctx, subtitleText, maxTextW);

    const badgeH = slide.variant === 'chapter' ? 40 * s : 0;
    const gapBadge = slide.variant === 'chapter' ? 22 * s : 0;
    const gapSub = titleLines.length > 0 && subLines.length > 0 ? 20 * s : 0;
    const totalBlockH =
      badgeH + gapBadge + titleLines.length * titleLineH + gapSub + subLines.length * subLineH;

    let curY = cardY + (cardH - totalBlockH) / 2 + slideUpPx;

    if (slide.variant === 'chapter') {
      const label = 'CHAPTER';
      ctx.font = `700 ${Math.round(17 * s)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const pillW = ctx.measureText(label).width + 34 * s;
      const pillX = isLeft ? anchorX : anchorX - pillW / 2;
      ctx.fillStyle = 'rgba(255, 94, 58, 0.24)';
      roundedRect(ctx, pillX, curY, pillW, badgeH, badgeH / 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 140, 26, 0.65)';
      ctx.lineWidth = Math.max(1.5, 2 * s);
      ctx.stroke();

      ctx.fillStyle = '#ffbb99';
      const prevAlign = ctx.textAlign;
      ctx.textAlign = 'center';
      ctx.fillText(label, pillX + pillW / 2, curY + badgeH / 2 + 1 * s);
      ctx.textAlign = prevAlign;
      curY += badgeH + gapBadge;
    }

    if (titleLines.length > 0) {
      ctx.font = `800 ${titleFontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
      ctx.fillStyle = slide.textColor || '#ffffff';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 22 * s;
      ctx.shadowOffsetY = 6 * s;
      for (const line of titleLines) {
        ctx.fillText(line, anchorX, curY + titleLineH / 2);
        curY += titleLineH;
      }
      curY += gapSub;
    }

    if (subLines.length > 0) {
      ctx.font = `500 ${subFontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
      ctx.fillStyle = slide.textColor || '#ffffff';
      ctx.globalAlpha = easedAlpha * 0.78;
      ctx.shadowBlur = 12 * s;
      for (const line of subLines) {
        ctx.fillText(line, anchorX, curY + subLineH / 2);
        curY += subLineH;
      }
    }

    ctx.restore();
  }

  ctx.restore();

  // Matching glass specular border on framed studio slide card
  if (isFramed && style.insetBorder) {
    ctx.save();
    roundedRect(ctx, cardX, cardY, cardW, cardH, cornerRadius);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1, 1.5 * resolutionScale);
    ctx.stroke();
    ctx.restore();
  }
}

function drawVectorCursor(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  scaleFactor: number,
  pressing: boolean,
  cursorStyle: StudioStyle['cursor']['style'],
): void {
  ctx.save();
  ctx.translate(x, y);
  const pressScale = pressing ? 0.88 : 1.0;
  const s = scaleFactor * pressScale;
  ctx.scale(s, s);

  if (cursorStyle === 'minimal-ring') {
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    return;
  }

  // Crisp macOS-style vector pointer arrow
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetX = 1.5;
  ctx.shadowOffsetY = 3;

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 22);
  ctx.lineTo(5.4, 17.2);
  ctx.lineTo(9.2, 25.5);
  ctx.lineTo(12.8, 23.8);
  ctx.lineTo(9.0, 15.6);
  ctx.lineTo(15.8, 15.6);
  ctx.closePath();

  ctx.fillStyle = cursorStyle === 'mac-dark' ? '#09090b' : '#ffffff';
  ctx.fill();
  ctx.lineWidth = 1.75;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = cursorStyle === 'mac-dark' ? '#ffffff' : '#09090b';
  ctx.stroke();

  ctx.restore();
}

function drawWebcamBubble(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  style: StudioStyle,
  webcamSource: DrawableVideoSource,
  webcamW: number,
  webcamH: number,
): void {
  const { webcam } = style;
  if (!webcam.enabled || webcamW <= 0 || webcamH <= 0) return;

  const minDim = Math.min(canvasW, canvasH);
  const bubbleSize = (webcam.sizePct / 100) * minDim;
  const margin = Math.max(18, minDim * 0.035);

  let bx = canvasW - margin - bubbleSize;
  let by = canvasH - margin - bubbleSize;
  if (webcam.corner === 'bottom-left') {
    bx = margin;
    by = canvasH - margin - bubbleSize;
  } else if (webcam.corner === 'top-right') {
    bx = canvasW - margin - bubbleSize;
    by = margin;
  } else if (webcam.corner === 'top-left') {
    bx = margin;
    by = margin;
  }

  const radius = webcam.shape === 'circle' ? bubbleSize / 2 : bubbleSize * 0.22;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = bubbleSize * 0.16;
  ctx.shadowOffsetY = bubbleSize * 0.06;
  ctx.fillStyle = '#09090b';
  roundedRect(ctx, bx, by, bubbleSize, bubbleSize, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedRect(ctx, bx, by, bubbleSize, bubbleSize, radius);
  ctx.clip();

  // Center-crop webcam video to square
  const cropSide = Math.min(webcamW, webcamH);
  const sx = (webcamW - cropSide) / 2;
  const sy = (webcamH - cropSide) / 2;

  if (webcam.mirror) {
    ctx.translate(bx + bubbleSize, by);
    ctx.scale(-1, 1);
    ctx.drawImage(webcamSource, sx, sy, cropSide, cropSide, 0, 0, bubbleSize, bubbleSize);
  } else {
    ctx.drawImage(webcamSource, sx, sy, cropSide, cropSide, bx, by, bubbleSize, bubbleSize);
  }
  ctx.restore();

  // Crisp subtle glass border
  ctx.save();
  roundedRect(ctx, bx, by, bubbleSize, bubbleSize, radius);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = Math.max(2, bubbleSize * 0.018);
  ctx.stroke();
  ctx.restore();
}

/**
 * Unified 60 FPS Studio Compositor used by BOTH live HTML5 Canvas preview
 * and offline Mediabunny + WebCodecs OffscreenCanvas export.
 */
export function renderStudioFrame(params: RenderFrameParams): void {
  const {
    ctx,
    width,
    height,
    timeMs,
    style,
    zoomBlocks,
    cursorTrack,
    webcamSource,
    webcamWidth = 0,
    webcamHeight = 0,
    isSyntheticDemo,
    syntheticScratch,
  } = params;

  ctx.clearRect(0, 0, width, height);

  // 1. Backdrop
  drawBackdrop(ctx, width, height, style);

  // 2. Resolve source drawable
  let activeSource: DrawableVideoSource | null = params.source ?? null;
  let srcW = params.sourceWidth ?? 0;
  let srcH = params.sourceHeight ?? 0;

  if (isSyntheticDemo && syntheticScratch) {
    const sCtx = syntheticScratch.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (sCtx) {
      drawSyntheticAppFrame(sCtx, syntheticScratch.width, syntheticScratch.height, timeMs);
      activeSource = syntheticScratch;
      srcW = syntheticScratch.width;
      srcH = syntheticScratch.height;
    }
  }

  // 3. Compute effective base crop region (full video by default, or custom selected screen area)
  const regionX = Math.max(0, Math.min(0.95, params.cropRegion?.x ?? 0));
  const regionY = Math.max(0, Math.min(0.95, params.cropRegion?.y ?? 0));
  const regionW = Math.max(0.05, Math.min(1 - regionX, params.cropRegion?.width ?? 1));
  const regionH = Math.max(0.05, Math.min(1 - regionY, params.cropRegion?.height ?? 1));

  const baseSrcX = regionX * srcW;
  const baseSrcY = regionY * srcH;
  const baseSrcW = regionW * srcW;
  const baseSrcH = regionH * srcH;

  // 4. Compute fitted destination frame rect with padding using cropped region aspect ratio
  const padX = (style.paddingPct / 100) * width;
  const padY = (style.paddingPct / 100) * height;
  const availW = Math.max(10, width - padX * 2);
  const availH = Math.max(10, height - padY * 2);

  const mediaAspect = baseSrcW > 0 && baseSrcH > 0 ? baseSrcW / baseSrcH : 16 / 9;
  let frameW = availW;
  let frameH = availW / mediaAspect;
  if (frameH > availH) {
    frameH = availH;
    frameW = availH * mediaAspect;
  }

  const frameX = (width - frameW) / 2;
  const frameY = (height - frameH) / 2;
  const resolutionScale = height / 1080;
  const cornerRadius = style.borderRadius * resolutionScale;

  // 5. Drop shadow behind rounded screen frame
  if (style.shadowIntensity > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0, 0, 0, ${0.72 * style.shadowIntensity})`;
    ctx.shadowBlur = 58 * resolutionScale * style.shadowIntensity;
    ctx.shadowOffsetY = 24 * resolutionScale * style.shadowIntensity;
    ctx.fillStyle = '#09090b';
    roundedRect(ctx, frameX, frameY, frameW, frameH, cornerRadius);
    ctx.fill();
    ctx.restore();
  }

  const applyTelemetry = params.applyTelemetry !== false;

  // 6. Evaluate virtual camera (auto-zoom + safe viewport clamping within cropped region)
  const camera = applyTelemetry
    ? evaluateCameraAtTime(timeMs, zoomBlocks)
    : { scale: 1, cx: 0.5, cy: 0.5, activeBlockId: null };
  const cropW = 1 / camera.scale;
  const cropH = 1 / camera.scale;
  const cropLeft = camera.cx - cropW / 2;
  const cropTop = camera.cy - cropH / 2;

  // 7. Clipped screen video + click ripples + optional vector cursor
  ctx.save();
  roundedRect(ctx, frameX, frameY, frameW, frameH, cornerRadius);
  ctx.clip();

  if (activeSource && baseSrcW > 0 && baseSrcH > 0) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      activeSource,
      baseSrcX + cropLeft * baseSrcW,
      baseSrcY + cropTop * baseSrcH,
      cropW * baseSrcW,
      cropH * baseSrcH,
      frameX,
      frameY,
      frameW,
      frameH,
    );
  } else {
    ctx.fillStyle = '#111116';
    ctx.fillRect(frameX, frameY, frameW, frameH);
  }

  // 8. Non-destructive Studio Annotations & Live Privacy Blur (locked to zoom camera!)
  const outMs = params.outputTimeMs ?? timeMs;
  const visibleAnnotations: EditorAnnotation[] = [];
  if (params.annotations?.length) {
    for (const ann of params.annotations) {
      if (outMs >= ann.startMs && outMs <= ann.endMs) {
        visibleAnnotations.push(ann);
      }
    }
  }
  if (params.draftAnnotation) {
    visibleAnnotations.push(params.draftAnnotation);
  }

  const toFrameX = (nx: number) => frameX + ((nx - cropLeft) / cropW) * frameW;
  const toFrameY = (ny: number) => frameY + ((ny - cropTop) / cropH) * frameH;

  for (const ann of visibleAnnotations) {
    const pts = ann.points;
    if (!pts || pts.length === 0) continue;
    const thickMult = ann.thickness === 'sm' ? 0.72 : ann.thickness === 'lg' ? 1.55 : 1;

    if (ann.kind === 'blur' && pts.length >= 2) {
      const x1 = toFrameX(pts[0].x);
      const y1 = toFrameY(pts[0].y);
      const x2 = toFrameX(pts[pts.length - 1].x);
      const y2 = toFrameY(pts[pts.length - 1].y);
      const bx = Math.min(x1, x2);
      const by = Math.min(y1, y2);
      const bw = Math.abs(x2 - x1);
      const bh = Math.abs(y2 - y1);
      if (bw >= 4 && bh >= 4) {
        ctx.save();
        roundedRect(ctx, bx, by, bw, bh, Math.min(12 * resolutionScale, bw / 4, bh / 4));
        ctx.clip();
        if (activeSource && baseSrcW > 0 && baseSrcH > 0) {
          const blurPx = Math.max(6, Math.round((ann.blurRadius ?? 14) * resolutionScale));
          ctx.filter = `blur(${blurPx}px)`;
          ctx.drawImage(
            activeSource,
            baseSrcX + cropLeft * baseSrcW,
            baseSrcY + cropTop * baseSrcH,
            cropW * baseSrcW,
            cropH * baseSrcH,
            frameX,
            frameY,
            frameW,
            frameH,
          );
          ctx.filter = 'none';
        }
        ctx.fillStyle = 'rgba(15, 18, 26, 0.14)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.restore();
      }
      continue;
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (ann.kind === 'highlight') {
      ctx.globalAlpha = 0.38;
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(6, 26 * thickMult * resolutionScale * Math.sqrt(camera.scale));
      ctx.beginPath();
      ctx.moveTo(toFrameX(pts[0].x), toFrameY(pts[0].y));
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(toFrameX(pts[i].x), toFrameY(pts[i].y));
      }
      if (pts.length === 1) ctx.lineTo(toFrameX(pts[0].x) + 1, toFrameY(pts[0].y) + 1);
      ctx.stroke();
    } else if (ann.kind === 'pen') {
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(2, 5 * thickMult * resolutionScale * Math.sqrt(camera.scale));
      ctx.shadowColor = 'rgba(0,0,0,0.32)';
      ctx.shadowBlur = 5 * resolutionScale;
      ctx.beginPath();
      ctx.moveTo(toFrameX(pts[0].x), toFrameY(pts[0].y));
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(toFrameX(pts[i].x), toFrameY(pts[i].y));
      }
      if (pts.length === 1) ctx.lineTo(toFrameX(pts[0].x) + 1, toFrameY(pts[0].y) + 1);
      ctx.stroke();
    } else if (ann.kind === 'arrow' && pts.length >= 2) {
      const ax = toFrameX(pts[0].x);
      const ay = toFrameY(pts[0].y);
      const bx = toFrameX(pts[pts.length - 1].x);
      const by = toFrameY(pts[pts.length - 1].y);
      const angle = Math.atan2(by - ay, bx - ax);
      const headLen = Math.max(14 * resolutionScale, Math.min(34 * resolutionScale, Math.hypot(bx - ax, by - ay) * 0.25));
      ctx.strokeStyle = ann.color;
      ctx.fillStyle = ann.color;
      ctx.lineWidth = Math.max(2.5, 5.5 * thickMult * resolutionScale);
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 8 * resolutionScale;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx - headLen * Math.cos(angle - Math.PI / 6), by - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(bx - headLen * Math.cos(angle + Math.PI / 6), by - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    } else if (ann.kind === 'box' && pts.length >= 2) {
      const ax = toFrameX(pts[0].x);
      const ay = toFrameY(pts[0].y);
      const bx = toFrameX(pts[pts.length - 1].x);
      const by = toFrameY(pts[pts.length - 1].y);
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(2.5, 5 * thickMult * resolutionScale);
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 10 * resolutionScale;
      roundedRect(ctx, Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), 10 * resolutionScale);
      ctx.stroke();
    } else if (ann.kind === 'circle' && pts.length >= 2) {
      const ax = toFrameX(pts[0].x);
      const ay = toFrameY(pts[0].y);
      const bx = toFrameX(pts[pts.length - 1].x);
      const by = toFrameY(pts[pts.length - 1].y);
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(2.5, 5 * thickMult * resolutionScale);
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 10 * resolutionScale;
      ctx.beginPath();
      ctx.ellipse((ax + bx) / 2, (ay + by) / 2, Math.max(2, Math.abs(bx - ax) / 2), Math.max(2, Math.abs(by - ay) / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ann.kind === 'text' && ann.text) {
      const tx = toFrameX(pts[0].x);
      const ty = toFrameY(pts[0].y);
      const fontSize = Math.max(14, Math.round(28 * thickMult * resolutionScale));
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
      const tw = ctx.measureText(ann.text).width;
      const padX = Math.round(fontSize * 0.55);
      const padY = Math.round(fontSize * 0.34);
      const boxW = tw + padX * 2;
      const boxH = fontSize + padY * 2;

      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 18 * resolutionScale;
      ctx.shadowOffsetY = 6 * resolutionScale;
      ctx.fillStyle = 'rgba(17, 19, 25, 0.9)';
      roundedRect(ctx, tx - padX, ty - boxH / 2, boxW, boxH, 10 * resolutionScale);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(1.5, 2.2 * resolutionScale);
      ctx.stroke();

      ctx.fillStyle = ann.color;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(ann.text, tx, ty + 1 * resolutionScale);
    }
    ctx.restore();
  }

  // 9. Cursor Spotlight, Highlight Halo, Click Ripples & optional Vector Cursor
  const wantsAnyCursorFx =
    style.cursor.enabled ||
    style.cursor.clickRipple ||
    Boolean(style.cursor.highlightHalo) ||
    Boolean(style.cursor.spotlight);

  if (applyTelemetry && wantsAnyCursorFx) {
    const cursorState = sampleCursorAtTime(cursorTrack, timeMs);
    const cxPx = frameX + ((cursorState.x - cropLeft) / cropW) * frameW;
    const cyPx = frameY + ((cursorState.y - cropTop) / cropH) * frameH;

    // Cursor Spotlight (dims entire screen frame except a crisp feathered beam on the cursor)
    if (style.cursor.spotlight && cursorState.visible) {
      const spotR = 132 * resolutionScale * Math.max(0.85, style.cursor.size * 0.85);
      const grad = ctx.createRadialGradient(cxPx, cyPx, spotR * 0.58, cxPx, cyPx, spotR * 1.45);
      grad.addColorStop(0, 'rgba(6, 8, 12, 0)');
      grad.addColorStop(1, 'rgba(6, 8, 12, 0.58)');
      ctx.save();
      ctx.fillStyle = grad;
      ctx.fillRect(frameX, frameY, frameW, frameH);
      ctx.restore();
    }

    // Cursor Highlight Halo (Screenity-style glowing highlight ring around cursor)
    if (style.cursor.highlightHalo && cursorState.visible) {
      const haloR = 28 * resolutionScale * style.cursor.size;
      const haloHex = style.cursor.haloColor || '#ffd60a';
      ctx.save();
      ctx.beginPath();
      ctx.arc(cxPx, cyPx, haloR, 0, Math.PI * 2);
      ctx.fillStyle = haloHex;
      ctx.globalAlpha = 0.28;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2.4 * resolutionScale);
      ctx.strokeStyle = haloHex;
      ctx.globalAlpha = 0.78;
      ctx.stroke();
      ctx.restore();
    }

    if (style.cursor.clickRipple) {
      for (const ripple of cursorState.ripples) {
        const rx = frameX + ((ripple.x - cropLeft) / cropW) * frameW;
        const ry = frameY + ((ripple.y - cropTop) / cropH) * frameH;
        const easeOut = 1 - Math.pow(1 - ripple.progress, 3);
        const radius = (10 + easeOut * 34) * resolutionScale * style.cursor.size;
        const alpha = (1 - ripple.progress) * 0.72;

        ctx.save();
        ctx.beginPath();
        ctx.arc(rx, ry, radius, 0, Math.PI * 2);
        ctx.strokeStyle = style.cursor.rippleColor;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = Math.max(2, 3.2 * resolutionScale);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(rx, ry, radius * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = style.cursor.rippleColor;
        ctx.globalAlpha = alpha * 0.32;
        ctx.fill();
        ctx.restore();
      }
    }

    if (style.cursor.enabled && cursorState.visible) {
      const cursorScale =
        resolutionScale * style.cursor.size * (1 + (camera.scale - 1) * 0.18);
      drawVectorCursor(ctx, cxPx, cyPx, cursorScale, cursorState.pressing, style.cursor.style);
    }
  }

  ctx.restore();

  // 8. Crisp glass inset highlight border on screen frame
  if (style.insetBorder) {
    ctx.save();
    roundedRect(ctx, frameX, frameY, frameW, frameH, cornerRadius);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1, 1.5 * resolutionScale);
    ctx.stroke();
    ctx.restore();
  }

  // 9. Optional webcam PiP overlay
  if (webcamSource) {
    drawWebcamBubble(ctx, width, height, style, webcamSource, webcamWidth, webcamHeight);
  }
}
