import type {
  CameraLayoutMode,
  CropRegion,
  DeviceFrameId,
  EditorAnnotation,
  SlideClip,
  StudioStyle,
  TelemetryEvent,
  TranscriptWord,
  ZoomBlock,
} from '@shared/types';
import { clampCameraCenter, evaluateCameraAtTime } from './autoZoom';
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
  /** Optional timeline override for animated camera layout (pip/split/fullscreen/hidden) */
  cameraLayoutOverride?: CameraLayoutMode;
  isSyntheticDemo?: boolean;
  /** True for primary recording clips with telemetry/auto-zoom/cursor overlays; false for appended clips */
  applyTelemetry?: boolean;
  /** Optional raw telemetry events for Keystroke Keycaps overlay */
  telemetryEvents?: TelemetryEvent[];
  /** Optional source-time transcript words for synchronized Animated Captions */
  transcriptWords?: TranscriptWord[];
  /** Optional timeline output timestamp & non-destructive annotations / privacy blurs */
  outputTimeMs?: number;
  annotations?: EditorAnnotation[];
  /** Optional in-progress annotation stroke being drawn live on the canvas */
  draftAnnotation?: EditorAnnotation | null;
  /** Preview-only highlight IDs for draggable/selected annotations (never set during export) */
  hoveredAnnotationId?: string | null;
  selectedAnnotationId?: string | null;
  /** Reusable scratch canvas for synthetic demo rendering */
  syntheticScratch?: HTMLCanvasElement | OffscreenCanvas | null;
}

// Lightweight cache for custom uploaded wallpaper data URLs
const customWallpaperCache = new Map<string, HTMLImageElement>();

function getCachedWallpaperImage(dataUrl?: string): HTMLImageElement | null {
  if (!dataUrl || typeof Image === 'undefined') return null;
  const cached = customWallpaperCache.get(dataUrl);
  if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
  const img = new Image();
  img.src = dataUrl;
  customWallpaperCache.set(dataUrl, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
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
  deviceFrame: DeviceFrameId = 'none',
): { frameX: number; frameY: number; frameW: number; frameH: number } {
  const regionW = Math.max(0.05, Math.min(1, cropRegion?.width ?? 1));
  const regionH = Math.max(0.05, Math.min(1, cropRegion?.height ?? 1));
  const baseSrcW = regionW * sourceWidth;
  const baseSrcH = regionH * sourceHeight;

  const extraTop = deviceFrame === 'browser' ? 0.036 : deviceFrame === 'macbook' ? 0.02 : 0;
  const extraBottom = deviceFrame === 'macbook' ? 0.055 : deviceFrame === 'iphone' ? 0.025 : 0;
  const extraSide = deviceFrame === 'macbook' ? 0.045 : deviceFrame === 'ipad' ? 0.025 : 0;

  const padX = ((paddingPct / 100) + extraSide) * width;
  const padTop = ((paddingPct / 100) + extraTop) * height;
  const padBottom = ((paddingPct / 100) + extraBottom) * height;
  const availW = Math.max(10, width - padX * 2);
  const availH = Math.max(10, height - padTop - padBottom);

  const mediaAspect =
    deviceFrame === 'iphone'
      ? 9 / 19.5
      : baseSrcW > 0 && baseSrcH > 0
        ? baseSrcW / baseSrcH
        : 16 / 9;

  let frameW = availW;
  let frameH = availW / mediaAspect;
  if (frameH > availH) {
    frameH = availH;
    frameW = availH * mediaAspect;
  }
  return {
    frameX: (width - frameW) / 2,
    frameY: padTop + (availH - frameH) / 2,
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
  customDataUrl?: string,
  blurPx = 0,
): void {
  if (backdropId === 'custom' && customDataUrl) {
    const img = getCachedWallpaperImage(customDataUrl);
    if (img) {
      ctx.save();
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const canvasAspect = w / Math.max(1, h);
      let drawW = w;
      let drawH = h;
      let dx = 0;
      let dy = 0;
      if (imgAspect > canvasAspect) {
        drawW = h * imgAspect;
        dx = (w - drawW) / 2;
      } else {
        drawH = w / imgAspect;
        dy = (h - drawH) / 2;
      }
      if (blurPx > 0) {
        const bleed = blurPx * 2.5;
        ctx.filter = `blur(${blurPx}px)`;
        ctx.drawImage(img, dx - bleed, dy - bleed, drawW + bleed * 2, drawH + bleed * 2);
        ctx.filter = 'none';
      } else {
        ctx.drawImage(img, dx, dy, drawW, drawH);
      }
      ctx.restore();
      return;
    }
  }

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

  if (preset.type === 'mesh') {
    // Rich silk mesh lighting orbs that stay sharp at any resolution
    const c1 = preset.colors[preset.colors.length - 1] ?? '#ffffff';
    const c2 = preset.colors[Math.max(0, preset.colors.length - 2)] ?? '#0a84ff';

    ctx.save();
    ctx.globalAlpha = 0.36;
    const orb1 = ctx.createRadialGradient(w * 0.18, h * 0.2, 0, w * 0.18, h * 0.2, w * 0.65);
    orb1.addColorStop(0, c2);
    orb1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = orb1;
    ctx.fillRect(0, 0, w, h);

    ctx.globalAlpha = 0.28;
    const orb2 = ctx.createRadialGradient(w * 0.85, h * 0.82, 0, w * 0.85, h * 0.82, w * 0.62);
    orb2.addColorStop(0, c1);
    orb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = orb2;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else {
    // Subtle ambient glow for depth
    const radial = ctx.createRadialGradient(w * 0.2, h * 0.15, 0, w * 0.2, h * 0.15, w * 0.7);
    radial.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
    radial.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, w, h);
  }
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number,
  h: number,
  style: StudioStyle,
): void {
  drawBackdropById(
    ctx,
    w,
    h,
    style.backdropId,
    style.customBackdropDataUrl,
    style.backdropBlurPx ?? 0,
  );
}

function drawDeviceFrameBack(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frameX: number,
  frameY: number,
  frameW: number,
  frameH: number,
  cornerRadius: number,
  resolutionScale: number,
  deviceFrame: DeviceFrameId,
  shadowIntensity: number,
): void {
  if (deviceFrame === 'none') return;

  if (deviceFrame === 'browser') {
    const barH = Math.round(36 * resolutionScale);
    const outerY = frameY - barH;
    const outerH = frameH + barH;
    const r = Math.max(12 * resolutionScale, cornerRadius);

    ctx.save();
    if (shadowIntensity > 0) {
      ctx.shadowColor = `rgba(0, 0, 0, ${0.72 * shadowIntensity})`;
      ctx.shadowBlur = 58 * resolutionScale * shadowIntensity;
      ctx.shadowOffsetY = 24 * resolutionScale * shadowIntensity;
    }
    ctx.fillStyle = '#181b24';
    roundedRect(ctx, frameX, outerY, frameW, outerH, r);
    ctx.fill();
    ctx.restore();

    // Browser titlebar dots & subtle address pill
    ctx.save();
    roundedRect(ctx, frameX, outerY, frameW, outerH, r);
    ctx.clip();
    const headerGrad = ctx.createLinearGradient(frameX, outerY, frameX, frameY);
    headerGrad.addColorStop(0, '#232734');
    headerGrad.addColorStop(1, '#191c26');
    ctx.fillStyle = headerGrad;
    ctx.fillRect(frameX, outerY, frameW, barH);

    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(frameX, frameY - 1, frameW, 1);

    const dotY = outerY + barH / 2;
    const dotR = 5.5 * resolutionScale;
    const colors = ['#ff5f57', '#febc2e', '#28c840'];
    colors.forEach((col, i) => {
      ctx.beginPath();
      ctx.arc(frameX + (20 + i * 19) * resolutionScale, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    });

    const pillW = Math.min(frameW * 0.42, 340 * resolutionScale);
    const pillH = Math.round(20 * resolutionScale);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    roundedRect(ctx, frameX + (frameW - pillW) / 2, dotY - pillH / 2, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (deviceFrame === 'macbook') {
    const bezel = Math.round(14 * resolutionScale);
    const topBezel = Math.round(22 * resolutionScale);
    const lidX = frameX - bezel;
    const lidY = frameY - topBezel;
    const lidW = frameW + bezel * 2;
    const lidH = frameH + topBezel + bezel;
    const lidR = Math.max(16 * resolutionScale, cornerRadius + 6 * resolutionScale);

    // Outer MacBook lid + shadow
    ctx.save();
    if (shadowIntensity > 0) {
      ctx.shadowColor = `rgba(0, 0, 0, ${0.78 * shadowIntensity})`;
      ctx.shadowBlur = 64 * resolutionScale * shadowIntensity;
      ctx.shadowOffsetY = 26 * resolutionScale * shadowIntensity;
    }
    ctx.fillStyle = '#0b0c10';
    roundedRect(ctx, lidX, lidY, lidW, lidH, lidR);
    ctx.fill();
    ctx.restore();

    // Aluminum lid edge highlight
    ctx.save();
    roundedRect(ctx, lidX, lidY, lidW, lidH, lidR);
    ctx.strokeStyle = 'rgba(210, 218, 232, 0.38)';
    ctx.lineWidth = Math.max(1.5, 2.2 * resolutionScale);
    ctx.stroke();

    // Camera notch at top center
    const notchW = Math.round(92 * resolutionScale);
    const notchH = Math.round(16 * resolutionScale);
    ctx.fillStyle = '#09090c';
    roundedRect(ctx, lidX + (lidW - notchW) / 2, lidY + 2 * resolutionScale, notchW, notchH, 6 * resolutionScale);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lidX + lidW / 2, lidY + 10 * resolutionScale, 2.5 * resolutionScale, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b';
    ctx.fill();

    // Metallic tapered MacBook base deck beneath lid
    const deckW = lidW * 1.12;
    const deckH = Math.round(18 * resolutionScale);
    const deckX = lidX - (deckW - lidW) / 2;
    const deckY = lidY + lidH - 2 * resolutionScale;
    const deckGrad = ctx.createLinearGradient(deckX, deckY, deckX + deckW, deckY);
    deckGrad.addColorStop(0, '#525866');
    deckGrad.addColorStop(0.12, '#9ca3af');
    deckGrad.addColorStop(0.5, '#d4d8df');
    deckGrad.addColorStop(0.88, '#9ca3af');
    deckGrad.addColorStop(1, '#525866');
    ctx.fillStyle = deckGrad;
    roundedRect(ctx, deckX, deckY, deckW, deckH, 8 * resolutionScale);
    ctx.fill();

    // Thumb indentation groove on front lip
    const indentW = Math.round(96 * resolutionScale);
    ctx.fillStyle = 'rgba(30, 34, 44, 0.45)';
    roundedRect(ctx, deckX + (deckW - indentW) / 2, deckY, indentW, 6 * resolutionScale, 4 * resolutionScale);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (deviceFrame === 'iphone' || deviceFrame === 'ipad') {
    const bezel = Math.round((deviceFrame === 'iphone' ? 14 : 18) * resolutionScale);
    const bx = frameX - bezel;
    const by = frameY - bezel;
    const bw = frameW + bezel * 2;
    const bh = frameH + bezel * 2;
    const br = Math.round((deviceFrame === 'iphone' ? 42 : 26) * resolutionScale);

    ctx.save();
    if (shadowIntensity > 0) {
      ctx.shadowColor = `rgba(0, 0, 0, ${0.78 * shadowIntensity})`;
      ctx.shadowBlur = 58 * resolutionScale * shadowIntensity;
      ctx.shadowOffsetY = 24 * resolutionScale * shadowIntensity;
    }
    ctx.fillStyle = '#0c0d11';
    roundedRect(ctx, bx, by, bw, bh, br);
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundedRect(ctx, bx, by, bw, bh, br);
    ctx.strokeStyle = 'rgba(212, 218, 228, 0.44)';
    ctx.lineWidth = Math.max(2, 3 * resolutionScale);
    ctx.stroke();
    ctx.restore();
  }
}

function drawDeviceFrameFront(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frameX: number,
  frameY: number,
  frameW: number,
  frameH: number,
  resolutionScale: number,
  deviceFrame: DeviceFrameId,
): void {
  if (deviceFrame === 'iphone') {
    // Dynamic Island pill + subtle home indicator
    ctx.save();
    const islandW = Math.min(frameW * 0.3, 96 * resolutionScale);
    const islandH = Math.round(20 * resolutionScale);
    ctx.fillStyle = '#060709';
    roundedRect(
      ctx,
      frameX + (frameW - islandW) / 2,
      frameY + 10 * resolutionScale,
      islandW,
      islandH,
      islandH / 2,
    );
    ctx.fill();

    const homeW = Math.min(frameW * 0.36, 118 * resolutionScale);
    const homeH = Math.max(3, 4 * resolutionScale);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    roundedRect(
      ctx,
      frameX + (frameW - homeW) / 2,
      frameY + frameH - 12 * resolutionScale,
      homeW,
      homeH,
      homeH / 2,
    );
    ctx.fill();
    ctx.restore();
  }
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

  let cardX = 0;
  let cardY = 0;
  let cardW = width;
  let cardH = height;
  let cornerRadius = 0;

  if (isFramed) {
    drawBackdropById(
      ctx,
      width,
      height,
      outerBgId,
      style.customBackdropDataUrl,
      style.backdropBlurPx ?? 0,
    );
    const padPct = Math.max(5, style.paddingPct || 7);
    const padX = (padPct / 100) * width;
    const padY = (padPct / 100) * height;
    cardX = padX;
    cardY = padY;
    cardW = Math.max(20, width - padX * 2);
    cardH = Math.max(20, height - padY * 2);
    cornerRadius = Math.max(12, style.borderRadius || 18) * resolutionScale;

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

  ctx.save();
  if (isFramed) {
    roundedRect(ctx, cardX, cardY, cardW, cardH, cornerRadius);
    ctx.clip();
  }

  if (slide.backgroundId === 'match' && isFramed) {
    const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
    cardGrad.addColorStop(0, '#131620');
    cardGrad.addColorStop(0.55, '#0d0f17');
    cardGrad.addColorStop(1, '#18141f');
    ctx.fillStyle = cardGrad;
    ctx.fillRect(cardX, cardY, cardW, cardH);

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

  if (isFramed && style.insetBorder) {
    ctx.save();
    roundedRect(ctx, cardX, cardY, cardW, cardH, cornerRadius);
    ctx.strokeStyle = style.insetBorderColor || 'rgba(255, 255, 255, 0.16)';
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
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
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

/**
 * Draws a crisp floating circular Glass Magnifying Loupe centered over the focal point.
 * Keeps the surrounding screen calm while magnifying UI text & buttons sharply at 2×–3×!
 */
function drawGlassLoupe(params: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  width: number;
  height: number;
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  source: DrawableVideoSource;
  baseSrcX: number;
  baseSrcY: number;
  baseSrcW: number;
  baseSrcH: number;
  cropLeft: number;
  cropTop: number;
  cropW: number;
  cropH: number;
  focusNx: number;
  focusNy: number;
  magnification: number;
  weight: number;
  loupeSizePct: number;
  resolutionScale: number;
}): void {
  const {
    ctx,
    width,
    height,
    frameX,
    frameY,
    frameW,
    frameH,
    source,
    baseSrcX,
    baseSrcY,
    baseSrcW,
    baseSrcH,
    cropLeft,
    cropTop,
    cropW,
    cropH,
    focusNx,
    focusNy,
    magnification,
    weight,
    loupeSizePct,
    resolutionScale,
  } = params;

  if (weight <= 0.02) return;

  const minDim = Math.min(width, height);
  const fullRadius = ((Math.max(16, Math.min(44, loupeSizePct)) / 100) * minDim) / 2;
  const radius = fullRadius * (0.72 + 0.28 * weight);

  // Position loupe right over the focal target inside the frame, clamped softly inside canvas
  const rawCenterX = frameX + ((focusNx - cropLeft) / cropW) * frameW;
  const rawCenterY = frameY + ((focusNy - cropTop) / cropH) * frameH;
  const pad = radius + 14 * resolutionScale;
  const cx = Math.max(pad, Math.min(width - pad, rawCenterX));
  const cy = Math.max(pad, Math.min(height - pad, rawCenterY));

  const effMag = Math.max(1.5, magnification);
  const sampleW = (radius * 2) / ((frameW / baseSrcW) * effMag);
  const sampleH = (radius * 2) / ((frameH / baseSrcH) * effMag);
  const srcCenterX = baseSrcX + focusNx * baseSrcW;
  const srcCenterY = baseSrcY + focusNy * baseSrcH;
  const sx = Math.max(baseSrcX, Math.min(baseSrcX + baseSrcW - sampleW, srcCenterX - sampleW / 2));
  const sy = Math.max(baseSrcY, Math.min(baseSrcY + baseSrcH - sampleH, srcCenterY - sampleH / 2));

  ctx.save();
  ctx.globalAlpha = Math.min(1, weight * 1.15);

  // Floating glass shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
  ctx.shadowBlur = 42 * resolutionScale;
  ctx.shadowOffsetY = 16 * resolutionScale;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#09090b';
  ctx.fill();
  ctx.restore();

  // Magnified crisp video inside glass lens
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sampleW, sampleH, cx - radius, cy - radius, radius * 2, radius * 2);

  // Subtle curved optical glass sheen at top-left (keep dark-mode UI text crisp & bright inside lens)
  const sheen = ctx.createRadialGradient(
    cx - radius * 0.36,
    cy - radius * 0.38,
    radius * 0.05,
    cx,
    cy,
    radius * 1.05,
  );
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  sheen.addColorStop(0.28, 'rgba(255, 255, 255, 0.02)');
  sheen.addColorStop(0.86, 'rgba(10, 14, 24, 0)');
  sheen.addColorStop(1, 'rgba(10, 14, 24, 0.14)');
  ctx.fillStyle = sheen;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  ctx.restore();

  // Crisp double-ring glass bevel
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = Math.max(2, 3 * resolutionScale);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius - 3 * resolutionScale, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 123, 84, 0.35)';
  ctx.lineWidth = Math.max(1, 1.4 * resolutionScale);
  ctx.stroke();

  ctx.restore();
}

/**
 * Renders crisp floating macOS/Windows keystroke keycaps for recent keyboard shortcuts.
 */
function drawKeycapsOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  timeMs: number,
  style: StudioStyle,
  telemetryEvents?: TelemetryEvent[],
): void {
  const cfg = style.keycaps;
  if (!cfg?.enabled || !telemetryEvents || telemetryEvents.length === 0) return;

  const holdMs = 1350;
  let latest: TelemetryEvent | null = null;
  for (let i = telemetryEvents.length - 1; i >= 0; i--) {
    const ev = telemetryEvents[i];
    if (ev.type !== 'keydown') continue;
    if (ev.t > timeMs) continue;
    if (timeMs - ev.t > holdMs) break;
    if (cfg.shortcutsOnly && !ev.isShortcut) continue;
    if (ev.keyLabel || ev.key) {
      latest = ev;
      break;
    }
  }
  if (!latest) return;

  const label = latest.keyLabel || latest.key || '';
  if (!label) return;

  const age = timeMs - latest.t;
  const fadeIn = Math.min(1, age / 130);
  const fadeOut = age > holdMs - 260 ? Math.max(0, (holdMs - age) / 260) : 1;
  const alpha = fadeIn * fadeOut;
  if (alpha <= 0.02) return;

  const resolutionScale = height / 1080;
  const sizeMult = cfg.size === 'sm' ? 0.82 : cfg.size === 'lg' ? 1.24 : 1.0;
  const fontPx = Math.round(28 * sizeMult * resolutionScale);

  // Split composite shortcut string like "⌘⇧K" or "Ctrl+K" into individual visual keycaps
  const tokens = label.includes('+')
    ? label.split('+').filter(Boolean)
    : label.match(/(⌘|⇧|⌥|⌃|Enter|Esc|Tab|Space|⌫|↵|[A-Za-z0-9]+)/g) ?? [label];

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `700 ${fontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;

  const capPadX = Math.round(18 * sizeMult * resolutionScale);
  const capH = Math.round(52 * sizeMult * resolutionScale);
  const gap = Math.round(9 * sizeMult * resolutionScale);
  const widths = tokens.map((tok) => Math.max(capH, ctx.measureText(tok).width + capPadX * 2));
  const totalW = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, tokens.length - 1);

  const margin = Math.round(42 * resolutionScale);
  // Shift up slightly when bottom captions are enabled so they never collide
  const captionOffset =
    style.captions?.enabled && style.captions.position === 'bottom'
      ? Math.round(96 * resolutionScale)
      : 0;
  const y = height - margin - capH - captionOffset + (1 - fadeIn) * (10 * resolutionScale);

  let x = (width - totalW) / 2;
  if (cfg.position === 'bottom-left') x = margin;
  else if (cfg.position === 'bottom-right') x = width - margin - totalW;

  for (let i = 0; i < tokens.length; i++) {
    const capW = widths[i];
    const r = Math.round(13 * sizeMult * resolutionScale);

    // 3D Keycap base lip + shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
    ctx.shadowBlur = 22 * resolutionScale;
    ctx.shadowOffsetY = 8 * resolutionScale;
    ctx.fillStyle = 'rgba(13, 15, 22, 0.92)';
    roundedRect(ctx, x, y, capW, capH + 4 * resolutionScale, r);
    ctx.fill();
    ctx.restore();

    // Keycap surface
    const capGrad = ctx.createLinearGradient(x, y, x, y + capH);
    capGrad.addColorStop(0, 'rgba(42, 46, 62, 0.96)');
    capGrad.addColorStop(1, 'rgba(20, 23, 33, 0.96)');
    ctx.fillStyle = capGrad;
    roundedRect(ctx, x, y, capW, capH, r);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = Math.max(1.2, 1.8 * resolutionScale);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tokens[i], x + capW / 2, y + capH / 2 + 1 * resolutionScale);

    x += capW + gap;
  }

  ctx.restore();
}

/**
 * Renders synchronized Word-by-Word or Line Captions directly from source-time transcript words.
 * Deleted words and pause markers are automatically excluded.
 */
function drawCaptionsOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  timeMs: number,
  style: StudioStyle,
  transcriptWords?: TranscriptWord[],
): void {
  const cfg = style.captions;
  if (!cfg?.enabled || !transcriptWords || transcriptWords.length === 0) return;

  const spoken = transcriptWords.filter((w) => !w.deleted && !w.isPause && w.text.trim().length > 0);
  if (spoken.length === 0) return;

  // Group into clean 5-word chunks (breaking on punctuation or >900ms gap)
  const chunks: TranscriptWord[][] = [];
  let cur: TranscriptWord[] = [];
  for (const w of spoken) {
    const prev = cur[cur.length - 1];
    const gap = prev ? w.startMs - prev.endMs : 0;
    const prevEndedSentence = prev ? /[.!?]$/.test(prev.text.trim()) : false;
    if (cur.length >= 5 || gap > 900 || prevEndedSentence) {
      if (cur.length > 0) chunks.push(cur);
      cur = [w];
    } else {
      cur.push(w);
    }
  }
  if (cur.length > 0) chunks.push(cur);

  // Locate active chunk containing `timeMs` (with small 180ms grace tail)
  const activeChunk = chunks.find(
    (ch) => timeMs >= ch[0].startMs - 60 && timeMs <= ch[ch.length - 1].endMs + 180,
  );
  if (!activeChunk) return;

  const resolutionScale = height / 1080;
  const sizeMult = cfg.fontSize === 'sm' ? 0.8 : cfg.fontSize === 'lg' ? 1.25 : 1.0;
  const fontPx = Math.round(42 * sizeMult * resolutionScale);

  ctx.save();
  ctx.font = `800 ${fontPx}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
  ctx.textBaseline = 'middle';

  const spaceW = Math.max(fontPx * 0.34, ctx.measureText(' ').width * 1.35);
  const wordWidths = activeChunk.map((w) => ctx.measureText(w.text).width);
  const totalTextW =
    wordWidths.reduce((s, w) => s + w, 0) + spaceW * Math.max(0, activeChunk.length - 1);

  const padX = Math.round(28 * resolutionScale);
  const padY = Math.round(16 * resolutionScale);
  const boxW = Math.min(width * 0.88, totalTextW + padX * 2);
  const boxH = fontPx + padY * 2;

  let centerY = height - Math.round(74 * resolutionScale);
  if (cfg.position === 'top') centerY = Math.round(78 * resolutionScale);
  else if (cfg.position === 'center') centerY = height * 0.5;

  if (cfg.style === 'pill') {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24 * resolutionScale;
    ctx.shadowOffsetY = 8 * resolutionScale;
    ctx.fillStyle = 'rgba(11, 13, 20, 0.84)';
    roundedRect(ctx, (width - boxW) / 2, centerY - boxH / 2, boxW, boxH, Math.round(20 * resolutionScale));
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1.2, 1.6 * resolutionScale);
    ctx.stroke();
    ctx.restore();
  }

  let drawX = (width - totalTextW) / 2;
  ctx.textAlign = 'left';

  // Highlight strictly ONE active word at a time so neighboring words never collide
  let activeIdx = -1;
  if (cfg.mode === 'word') {
    for (let i = 0; i < activeChunk.length; i++) {
      if (timeMs >= activeChunk[i].startMs && timeMs <= activeChunk[i].endMs) {
        activeIdx = i;
        break;
      }
    }
    if (activeIdx < 0) {
      for (let i = activeChunk.length - 1; i >= 0; i--) {
        if (timeMs >= activeChunk[i].startMs) {
          activeIdx = i;
          break;
        }
      }
    }
  }

  for (let i = 0; i < activeChunk.length; i++) {
    const w = activeChunk[i];
    const isActiveWord = cfg.mode === 'word' && i === activeIdx;

    ctx.save();
    if (isActiveWord) {
      const midX = drawX + wordWidths[i] / 2;
      ctx.translate(midX, centerY);
      ctx.scale(1.05, 1.05);
      ctx.translate(-midX, -centerY);
    }

    if (cfg.style === 'bold') {
      ctx.lineWidth = Math.max(4, 7 * resolutionScale);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(6, 7, 11, 0.92)';
      ctx.strokeText(w.text, drawX, centerY);
    } else if (cfg.style === 'minimal') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 14 * resolutionScale;
      ctx.shadowOffsetY = 3 * resolutionScale;
    }

    ctx.fillStyle = isActiveWord ? cfg.highlightColor || '#ff7b54' : '#ffffff';
    ctx.fillText(w.text, drawX, centerY);
    ctx.restore();

    drawX += wordWidths[i] + spaceW;
  }

  ctx.restore();
}

function drawWebcamOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  style: StudioStyle,
  webcamSource: DrawableVideoSource,
  webcamW: number,
  webcamH: number,
  layoutOverride?: CameraLayoutMode,
): void {
  const { webcam } = style;
  const activeLayout = layoutOverride ?? webcam.layout ?? 'pip';
  if (!webcam.enabled || activeLayout === 'hidden' || webcamW <= 0 || webcamH <= 0) return;

  const resolutionScale = canvasH / 1080;

  if (activeLayout === 'fullscreen') {
    const padX = (style.paddingPct / 100) * canvasW;
    const padY = (style.paddingPct / 100) * canvasH;
    const fw = Math.max(20, canvasW - padX * 2);
    const fh = Math.max(20, canvasH - padY * 2);
    const r = style.borderRadius * resolutionScale;

    ctx.save();
    roundedRect(ctx, padX, padY, fw, fh, r);
    ctx.clip();
    const imgAspect = webcamW / webcamH;
    const boxAspect = fw / fh;
    let dw = fw;
    let dh = fh;
    let dx = padX;
    let dy = padY;
    if (imgAspect > boxAspect) {
      dw = fh * imgAspect;
      dx = padX + (fw - dw) / 2;
    } else {
      dh = fw / imgAspect;
      dy = padY + (fh - dh) / 2;
    }
    if (webcam.mirror) {
      ctx.translate(padX * 2 + fw, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(webcamSource, dx, dy, dw, dh);
    } else {
      ctx.drawImage(webcamSource, dx, dy, dw, dh);
    }
    ctx.restore();
    return;
  }

  if (activeLayout === 'split') {
    const pad = Math.max(16 * resolutionScale, (style.paddingPct / 100) * canvasW);
    const gap = Math.round(16 * resolutionScale);
    const camW = Math.round((canvasW - pad * 2 - gap) * 0.34);
    const camH = Math.max(20, canvasH - pad * 2);
    const camX = canvasW - pad - camW;
    const camY = pad;
    const r = Math.max(14 * resolutionScale, style.borderRadius * resolutionScale);

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.58)';
    ctx.shadowBlur = 32 * resolutionScale;
    ctx.shadowOffsetY = 12 * resolutionScale;
    ctx.fillStyle = '#09090b';
    roundedRect(ctx, camX, camY, camW, camH, r);
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundedRect(ctx, camX, camY, camW, camH, r);
    ctx.clip();
    const imgAspect = webcamW / webcamH;
    const boxAspect = camW / camH;
    let dw = camW;
    let dh = camH;
    let dx = camX;
    let dy = camY;
    if (imgAspect > boxAspect) {
      dw = camH * imgAspect;
      dx = camX + (camW - dw) / 2;
    } else {
      dh = camW / imgAspect;
      dy = camY + (camH - dh) / 2;
    }
    if (webcam.mirror) {
      ctx.translate(camX * 2 + camW, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(webcamSource, dx, dy, dw, dh);
    } else {
      ctx.drawImage(webcamSource, dx, dy, dw, dh);
    }
    ctx.restore();

    ctx.save();
    roundedRect(ctx, camX, camY, camW, camH, r);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = Math.max(1.5, 2 * resolutionScale);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Standard floating PiP Bubble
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

  const radius =
    webcam.shape === 'circle'
      ? bubbleSize / 2
      : webcam.shape === 'square'
        ? Math.round(bubbleSize * 0.08)
        : bubbleSize * 0.22;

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

  // Soft portrait bokeh vignette when virtual backgroundBlur is enabled
  if ((webcam.backgroundBlur ?? 0) > 0) {
    const strength = Math.min(1, (webcam.backgroundBlur ?? 0) / 20);
    const vig = ctx.createRadialGradient(
      bx + bubbleSize * 0.5,
      by + bubbleSize * 0.45,
      bubbleSize * 0.28,
      bx + bubbleSize * 0.5,
      by + bubbleSize * 0.5,
      bubbleSize * 0.62,
    );
    vig.addColorStop(0, 'rgba(10, 12, 18, 0)');
    vig.addColorStop(1, `rgba(10, 12, 18, ${(0.52 * strength).toFixed(2)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(bx, by, bubbleSize, bubbleSize);
  }
  ctx.restore();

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
    cameraLayoutOverride,
    isSyntheticDemo,
    syntheticScratch,
  } = params;

  ctx.clearRect(0, 0, width, height);

  // 1. Backdrop (solid, gradient, procedural mesh silk, or custom uploaded wallpaper with blur)
  drawBackdrop(ctx, width, height, style);

  const activeWebcamLayout = cameraLayoutOverride ?? style.webcam.layout ?? 'pip';
  if (webcamSource && style.webcam.enabled && activeWebcamLayout === 'fullscreen') {
    drawWebcamOverlay(ctx, width, height, style, webcamSource, webcamWidth, webcamHeight, 'fullscreen');
    drawCaptionsOverlay(ctx, width, height, timeMs, style, params.transcriptWords);
    return;
  }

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

  // 3. Compute effective base crop region
  const regionX = Math.max(0, Math.min(0.95, params.cropRegion?.x ?? 0));
  const regionY = Math.max(0, Math.min(0.95, params.cropRegion?.y ?? 0));
  const regionW = Math.max(0.05, Math.min(1 - regionX, params.cropRegion?.width ?? 1));
  const regionH = Math.max(0.05, Math.min(1 - regionY, params.cropRegion?.height ?? 1));

  const baseSrcX = regionX * srcW;
  const baseSrcY = regionY * srcH;
  const baseSrcW = regionW * srcW;
  const baseSrcH = regionH * srcH;

  const deviceFrame: DeviceFrameId = style.deviceFrame ?? 'none';
  const resolutionScale = height / 1080;

  // 4. Compute destination screen rect (supporting Split-Screen camera & Device Frames!)
  const isSplitCam = Boolean(webcamSource && style.webcam.enabled && activeWebcamLayout === 'split');
  const stageW = isSplitCam ? Math.round(width * 0.64) : width;

  const { frameX, frameY, frameW, frameH } = computeStudioFrameRect(
    stageW,
    height,
    style.paddingPct,
    baseSrcW > 0 ? baseSrcW : 1920,
    baseSrcH > 0 ? baseSrcH : 1080,
    undefined,
    deviceFrame,
  );
  const cornerRadius =
    deviceFrame === 'iphone'
      ? Math.round(30 * resolutionScale)
      : deviceFrame === 'browser'
        ? Math.max(8 * resolutionScale, style.borderRadius * resolutionScale)
        : style.borderRadius * resolutionScale;

  // 5. Device Frame Backplate OR Standard Drop Shadow
  if (deviceFrame !== 'none') {
    drawDeviceFrameBack(
      ctx,
      frameX,
      frameY,
      frameW,
      frameH,
      cornerRadius,
      resolutionScale,
      deviceFrame,
      style.shadowIntensity,
    );
  } else if (style.shadowIntensity > 0) {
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
  const cursorState = applyTelemetry
    ? sampleCursorAtTime(cursorTrack, timeMs)
    : { x: 0.5, y: 0.5, visible: false, pressing: false, ripples: [] };

  // 6. Evaluate virtual camera (Camera Zoom vs Optical Focus Lens vs Hybrid + Narrow-Format Auto-Pan)
  const rawCamera = applyTelemetry
    ? evaluateCameraAtTime(timeMs, zoomBlocks)
    : { scale: 1, cx: 0.5, cy: 0.5, activeBlockId: null };

  const zoomMode = style.zoomMode ?? 'camera';
  let effectiveCameraScale =
    zoomMode === 'loupe'
      ? 1.0
      : zoomMode === 'both'
        ? 1 + (rawCamera.scale - 1) * 0.45
        : rawCamera.scale;
  let effectiveCx = zoomMode === 'loupe' ? 0.5 : rawCamera.cx;
  let effectiveCy = zoomMode === 'loupe' ? 0.5 : rawCamera.cy;

  // Smart Narrow-Format Cursor Auto-Pan (9:16, 1:1, 4:5) so the cursor never leaves frame!
  const canvasAspect = width / Math.max(1, height);
  const srcAspect = baseSrcW > 0 && baseSrcH > 0 ? baseSrcW / baseSrcH : 16 / 9;
  const isNarrowFormat = canvasAspect < srcAspect * 0.86;
  if (applyTelemetry && isNarrowFormat && style.narrowAutoPan !== false && effectiveCameraScale < 1.35) {
    const panBoost = Math.min(1.85, Math.max(1.22, srcAspect / Math.max(0.45, canvasAspect) * 0.72));
    effectiveCameraScale = Math.max(effectiveCameraScale, panBoost);
    const clamped = clampCameraCenter(cursorState.x, cursorState.y, effectiveCameraScale);
    effectiveCx = clamped.cx;
    effectiveCy = clamped.cy;
  }

  const cropW = 1 / effectiveCameraScale;
  const cropH = 1 / effectiveCameraScale;
  const cropLeft = effectiveCx - cropW / 2;
  const cropTop = effectiveCy - cropH / 2;

  // 7. Clipped screen video + annotations + cursor effects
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

  // 8. Non-destructive Studio Annotations & Privacy Blur (locked to zoom camera!)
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
      ctx.lineWidth = Math.max(6, 26 * thickMult * resolutionScale * Math.sqrt(effectiveCameraScale));
      ctx.beginPath();
      ctx.moveTo(toFrameX(pts[0].x), toFrameY(pts[0].y));
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(toFrameX(pts[i].x), toFrameY(pts[i].y));
      }
      if (pts.length === 1) ctx.lineTo(toFrameX(pts[0].x) + 1, toFrameY(pts[0].y) + 1);
      ctx.stroke();
    } else if (ann.kind === 'pen') {
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = Math.max(2, 5 * thickMult * resolutionScale * Math.sqrt(effectiveCameraScale));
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
      const headLen = Math.max(
        14 * resolutionScale,
        Math.min(34 * resolutionScale, Math.hypot(bx - ax, by - ay) * 0.25),
      );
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
      ctx.lineTo(
        bx - headLen * Math.cos(angle - Math.PI / 6),
        by - headLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        bx - headLen * Math.cos(angle + Math.PI / 6),
        by - headLen * Math.sin(angle + Math.PI / 6),
      );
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
      roundedRect(
        ctx,
        Math.min(ax, bx),
        Math.min(ay, by),
        Math.abs(bx - ax),
        Math.abs(by - ay),
        10 * resolutionScale,
      );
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
      ctx.ellipse(
        (ax + bx) / 2,
        (ay + by) / 2,
        Math.max(2, Math.abs(bx - ax) / 2),
        Math.max(2, Math.abs(by - ay) / 2),
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    } else if (ann.kind === 'text' && ann.text) {
      const tx = toFrameX(pts[0].x);
      const ty = toFrameY(pts[0].y);
      const fontSize = Math.max(14, Math.round(28 * thickMult * resolutionScale));
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
      const tw = ctx.measureText(ann.text).width;
      const tPadX = Math.round(fontSize * 0.55);
      const tPadY = Math.round(fontSize * 0.34);
      const boxW = tw + tPadX * 2;
      const boxH = fontSize + tPadY * 2;

      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 18 * resolutionScale;
      ctx.shadowOffsetY = 6 * resolutionScale;
      ctx.fillStyle = 'rgba(17, 19, 25, 0.9)';
      roundedRect(ctx, tx - tPadX, ty - boxH / 2, boxW, boxH, 10 * resolutionScale);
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

      // Preview-only subtle dashed drag frame when hovering or selecting text in Studio Editor
      const isHovered = params.hoveredAnnotationId && ann.id === params.hoveredAnnotationId;
      const isSelected = params.selectedAnnotationId && ann.id === params.selectedAnnotationId;
      if (isHovered || isSelected) {
        const pad = Math.round(5 * resolutionScale);
        ctx.save();
        ctx.strokeStyle = isSelected ? '#14f195' : 'rgba(255, 255, 255, 0.88)';
        ctx.lineWidth = Math.max(1.5, 2 * resolutionScale);
        ctx.setLineDash(isSelected ? [] : [6 * resolutionScale, 4 * resolutionScale]);
        roundedRect(
          ctx,
          tx - tPadX - pad,
          ty - boxH / 2 - pad,
          boxW + pad * 2,
          boxH + pad * 2,
          13 * resolutionScale,
        );
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 9. Cursor Spotlight, Highlight Halo, Click Ripples, Click Swell, Motion Blur & Vector Cursor
  const wantsAnyCursorFx =
    style.cursor.enabled ||
    style.cursor.clickRipple ||
    Boolean(style.cursor.clickSwell) ||
    Boolean(style.cursor.highlightHalo) ||
    Boolean(style.cursor.spotlight);

  if (applyTelemetry && wantsAnyCursorFx) {
    const cxPx = frameX + ((cursorState.x - cropLeft) / cropW) * frameW;
    const cyPx = frameY + ((cursorState.y - cropTop) / cropH) * frameH;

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

    if (style.cursor.clickRipple || style.cursor.clickSwell) {
      for (const ripple of cursorState.ripples) {
        const rx = frameX + ((ripple.x - cropLeft) / cropW) * frameW;
        const ry = frameY + ((ripple.y - cropTop) / cropH) * frameH;
        const easeOut = 1 - Math.pow(1 - ripple.progress, 3);

        if (style.cursor.clickSwell) {
          const swellR = (22 + easeOut * 115) * resolutionScale;
          const swellAlpha = (1 - ripple.progress) * 0.42;
          ctx.save();
          const swGrad = ctx.createRadialGradient(rx, ry, swellR * 0.55, rx, ry, swellR);
          swGrad.addColorStop(0, 'rgba(255,255,255,0)');
          swGrad.addColorStop(0.75, `rgba(255,255,255,${(swellAlpha * 0.6).toFixed(3)})`);
          swGrad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = swGrad;
          ctx.beginPath();
          ctx.arc(rx, ry, swellR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        if (style.cursor.clickRipple) {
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
    }

    if (style.cursor.enabled && cursorState.visible) {
      const cursorScale =
        resolutionScale * style.cursor.size * (1 + (effectiveCameraScale - 1) * 0.18);

      // Subtle velocity-aware motion blur ghosts behind fast cursor sweeps
      if (style.cursor.motionBlur && timeMs > 24) {
        for (const lag of [28, 14]) {
          const prev = sampleCursorAtTime(cursorTrack, timeMs - lag);
          const px = frameX + ((prev.x - cropLeft) / cropW) * frameW;
          const py = frameY + ((prev.y - cropTop) / cropH) * frameH;
          if (Math.hypot(cxPx - px, cyPx - py) > 6 * resolutionScale) {
            drawVectorCursor(
              ctx,
              px,
              py,
              cursorScale,
              false,
              style.cursor.style,
              lag === 28 ? 0.14 : 0.28,
            );
          }
        }
      }

      drawVectorCursor(ctx, cxPx, cyPx, cursorScale, cursorState.pressing, style.cursor.style, 1);
    }
  }

  // Front bezel accents (e.g., iPhone Dynamic Island & Home indicator)
  drawDeviceFrameFront(ctx, frameX, frameY, frameW, frameH, resolutionScale, deviceFrame);

  ctx.restore();

  // 10. Crisp glass inset highlight border on screen frame
  if (style.insetBorder && deviceFrame === 'none') {
    ctx.save();
    roundedRect(ctx, frameX, frameY, frameW, frameH, cornerRadius);
    ctx.strokeStyle = style.insetBorderColor || 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1, 1.5 * resolutionScale);
    ctx.stroke();
    ctx.restore();
  }

  // 11. Floating Glass Magnifying Loupe (when zoomMode is 'loupe' or 'both')
  if (
    applyTelemetry &&
    (zoomMode === 'loupe' || zoomMode === 'both') &&
    activeSource &&
    baseSrcW > 0 &&
    baseSrcH > 0
  ) {
    const hasActiveZoom = rawCamera.scale > 1.02;
    const loupeWeight =
      zoomMode === 'loupe'
        ? cursorState.visible || hasActiveZoom
          ? 1.0
          : 0
        : hasActiveZoom
          ? Math.min(1, 0.55 + (rawCamera.scale - 1) * 0.9)
          : cursorState.visible
            ? 0.92
            : 0;
    // Follow active zoom target during click/dwell zooms (or smoothed cursor when idle)
    const focusNx = hasActiveZoom ? rawCamera.cx : cursorState.x;
    const focusNy = hasActiveZoom ? rawCamera.cy : cursorState.y;
    const loupeMag = Math.max(1.85, Math.min(2.4, hasActiveZoom ? rawCamera.scale : 2.0));

    drawGlassLoupe({
      ctx,
      width,
      height,
      frameX,
      frameY,
      frameW,
      frameH,
      source: activeSource,
      baseSrcX,
      baseSrcY,
      baseSrcW,
      baseSrcH,
      cropLeft,
      cropTop,
      cropW,
      cropH,
      focusNx,
      focusNy,
      magnification: loupeMag,
      weight: loupeWeight,
      loupeSizePct: style.loupeSizePct ?? 28,
      resolutionScale,
    });
  }

  // 12. Optional webcam overlay (PiP / Split-Screen)
  if (webcamSource) {
    drawWebcamOverlay(
      ctx,
      width,
      height,
      style,
      webcamSource,
      webcamWidth,
      webcamHeight,
      activeWebcamLayout,
    );
  }

  // 13. On-Screen Keystroke Keycaps & Synchronized Animated Captions
  if (applyTelemetry) {
    drawKeycapsOverlay(ctx, width, height, timeMs, style, params.telemetryEvents);
    drawCaptionsOverlay(ctx, width, height, timeMs, style, params.transcriptWords);
  }
}
