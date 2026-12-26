export type AnnotationTool =
  | 'pointer'
  | 'pen'
  | 'highlighter'
  | 'laser'
  | 'arrow'
  | 'box'
  | 'circle'
  | 'text'
  | 'eraser';

export type StrokeThickness = 'sm' | 'md' | 'lg';

export interface StrokePoint {
  x: number;
  y: number;
  t: number;
}

export interface TextStrokeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function measureTextStrokeRect(
  stroke: AnnotationStroke,
  ctx?: CanvasRenderingContext2D | null,
): TextStrokeRect | null {
  if (stroke.tool !== 'text' || !stroke.text || stroke.points.length === 0) return null;
  const p = stroke.points[0];
  const fontSize = Math.max(14, stroke.size);
  const padX = Math.round(fontSize * 0.55);
  const padY = Math.round(fontSize * 0.32);
  let textW = Math.max(40, stroke.text.length * fontSize * 0.6);
  if (ctx) {
    ctx.save();
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
    textW = ctx.measureText(stroke.text).width;
    ctx.restore();
  }
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;
  return {
    x: p.x - padX,
    y: p.y - boxH / 2,
    width: boxW,
    height: boxH,
  };
}

export interface AnnotationStroke {
  id: string;
  tool: Exclude<AnnotationTool, 'pointer' | 'eraser'>;
  color: string;
  size: number;
  points: StrokePoint[];
  createdAt: number;
  text?: string;
  /** Laser strokes smoothly fade out over LASER_LIFETIME_MS */
  ephemeral?: boolean;
}

export const LASER_LIFETIME_MS = 2200;

export const ANNOTATION_COLORS = [
  { id: 'coral', hex: '#ff5e3a', label: 'Coral' },
  { id: 'amber', hex: '#ffd60a', label: 'Yellow' },
  { id: 'mint', hex: '#30d158', label: 'Green' },
  { id: 'sky', hex: '#0a84ff', label: 'Blue' },
  { id: 'violet', hex: '#bf5af2', label: 'Purple' },
  { id: 'white', hex: '#ffffff', label: 'White' },
] as const;

export function getStrokeSize(
  tool: Exclude<AnnotationTool, 'pointer' | 'eraser'>,
  thickness: StrokeThickness = 'md',
): number {
  const mult = thickness === 'sm' ? 0.72 : thickness === 'lg' ? 1.55 : 1;
  if (tool === 'highlighter') return Math.round(24 * mult);
  if (tool === 'laser') return Math.round(6 * mult);
  if (tool === 'text') return Math.round(22 * mult);
  return Math.round(4 * mult);
}

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function strokeHitTest(stroke: AnnotationStroke, x: number, y: number, radius: number): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  const tol = radius + Math.max(8, stroke.size * 0.7);

  if (stroke.tool === 'text') {
    const rect = measureTextStrokeRect(stroke);
    if (!rect) return false;
    return (
      x >= rect.x - radius &&
      x <= rect.x + rect.width + radius &&
      y >= rect.y - radius &&
      y <= rect.y + rect.height + radius
    );
  }

  if ((stroke.tool === 'box' || stroke.tool === 'circle') && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (stroke.tool === 'box') {
      return (
        pointToSegmentDist(x, y, minX, minY, maxX, minY) <= tol ||
        pointToSegmentDist(x, y, maxX, minY, maxX, maxY) <= tol ||
        pointToSegmentDist(x, y, maxX, maxY, minX, maxY) <= tol ||
        pointToSegmentDist(x, y, minX, maxY, minX, minY) <= tol
      );
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = Math.max(6, (maxX - minX) / 2);
    const ry = Math.max(6, (maxY - minY) / 2);
    const norm = Math.hypot((x - cx) / rx, (y - cy) / ry);
    return Math.abs(norm - 1) * Math.min(rx, ry) <= tol;
  }

  if (pts.length === 1) {
    return Math.hypot(x - pts[0].x, y - pts[0].y) <= tol;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDist(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= tol) {
      return true;
    }
  }
  return false;
}

export class AnnotationStore {
  private strokes: AnnotationStroke[] = [];
  private activeStroke: AnnotationStroke | null = null;
  private undoStack: AnnotationStroke[][] = [];
  private redoStack: AnnotationStroke[][] = [];

  private pushSnapshot(): void {
    const persistent = this.strokes.filter((s) => !s.ephemeral);
    this.undoStack.push(
      persistent.map((s) => ({ ...s, points: s.points.map((pt) => ({ ...pt })) })),
    );
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }

  public startStroke(
    tool: Exclude<AnnotationTool, 'pointer' | 'eraser' | 'text'>,
    color: string,
    x: number,
    y: number,
    nowMs = performance.now(),
    thickness: StrokeThickness = 'md',
  ): AnnotationStroke {
    const stroke: AnnotationStroke = {
      id: `st_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color,
      size: getStrokeSize(tool, thickness),
      points: [{ x, y, t: nowMs }],
      createdAt: nowMs,
      ephemeral: tool === 'laser',
    };
    this.activeStroke = stroke;
    return stroke;
  }

  public addTextStroke(
    color: string,
    x: number,
    y: number,
    text: string,
    nowMs = performance.now(),
    thickness: StrokeThickness = 'md',
  ): AnnotationStroke | null {
    const cleaned = text.trim();
    if (!cleaned) return null;
    this.pushSnapshot();
    const stroke: AnnotationStroke = {
      id: `txt_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      tool: 'text',
      color,
      size: getStrokeSize('text', thickness),
      points: [{ x, y, t: nowMs }],
      createdAt: nowMs,
      text: cleaned,
    };
    this.strokes.push(stroke);
    return stroke;
  }

  public appendPoint(x: number, y: number, nowMs = performance.now()): void {
    if (!this.activeStroke) return;
    const pts = this.activeStroke.points;
    if (
      this.activeStroke.tool === 'arrow' ||
      this.activeStroke.tool === 'box' ||
      this.activeStroke.tool === 'circle'
    ) {
      if (pts.length === 1) pts.push({ x, y, t: nowMs });
      else pts[1] = { x, y, t: nowMs };
      return;
    }
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) >= 2) {
      pts.push({ x, y, t: nowMs });
    }
  }

  public finishStroke(): AnnotationStroke | null {
    if (!this.activeStroke) return null;
    const done = this.activeStroke;
    this.activeStroke = null;
    if (done.points.length >= 1) {
      if (!done.ephemeral) {
        this.pushSnapshot();
      }
      this.strokes.push(done);
    }
    return done;
  }

  public eraseAt(x: number, y: number, radius = 18): boolean {
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      if (!this.strokes[i].ephemeral && strokeHitTest(this.strokes[i], x, y, radius)) {
        this.pushSnapshot();
        this.strokes.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  public getStrokeById(id: string): AnnotationStroke | null {
    return this.strokes.find((s) => s.id === id) ?? null;
  }

  public getTextStrokes(): AnnotationStroke[] {
    return this.strokes.filter((s) => s.tool === 'text' && Boolean(s.text));
  }

  public findTextStrokeAt(
    x: number,
    y: number,
    ctx?: CanvasRenderingContext2D | null,
    pad = 6,
  ): AnnotationStroke | null {
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      if (s.tool !== 'text' || !s.text) continue;
      const rect = measureTextStrokeRect(s, ctx);
      if (!rect) continue;
      if (
        x >= rect.x - pad &&
        x <= rect.x + rect.width + pad &&
        y >= rect.y - pad &&
        y <= rect.y + rect.height + pad
      ) {
        return s;
      }
    }
    return null;
  }

  public beginMoveStroke(id: string): boolean {
    const found = this.strokes.find((s) => s.id === id);
    if (!found) return false;
    this.pushSnapshot();
    return true;
  }

  public moveStrokeBy(id: string, dx: number, dy: number): boolean {
    const found = this.strokes.find((s) => s.id === id);
    if (!found) return false;
    found.points = found.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy }));
    return true;
  }

  public setStrokeOrigin(id: string, x: number, y: number): boolean {
    const found = this.strokes.find((s) => s.id === id);
    if (!found || found.points.length === 0) return false;
    const dx = x - found.points[0].x;
    const dy = y - found.points[0].y;
    found.points = found.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy }));
    return true;
  }

  public updateTextStroke(id: string, text: string): boolean {
    const idx = this.strokes.findIndex((s) => s.id === id && s.tool === 'text');
    if (idx < 0) return false;
    const cleaned = text.trim();
    this.pushSnapshot();
    if (!cleaned) {
      this.strokes.splice(idx, 1);
      return true;
    }
    this.strokes[idx] = { ...this.strokes[idx], text: cleaned };
    return true;
  }

  public deleteStroke(id: string): boolean {
    const idx = this.strokes.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    this.pushSnapshot();
    this.strokes.splice(idx, 1);
    return true;
  }

  public undo(): boolean {
    if (this.activeStroke) {
      this.activeStroke = null;
      return true;
    }
    const prev = this.undoStack.pop();
    if (!prev) return false;
    const currentPersistent = this.strokes.filter((s) => !s.ephemeral);
    const ephemeral = this.strokes.filter((s) => s.ephemeral);
    this.redoStack.push(
      currentPersistent.map((s) => ({ ...s, points: s.points.map((pt) => ({ ...pt })) })),
    );
    this.strokes = [...prev.map((s) => ({ ...s, points: s.points.map((pt) => ({ ...pt })) })), ...ephemeral];
    return true;
  }

  public redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    const currentPersistent = this.strokes.filter((s) => !s.ephemeral);
    const ephemeral = this.strokes.filter((s) => s.ephemeral);
    this.undoStack.push(
      currentPersistent.map((s) => ({ ...s, points: s.points.map((pt) => ({ ...pt })) })),
    );
    this.strokes = [...next.map((s) => ({ ...s, points: s.points.map((pt) => ({ ...pt })) })), ...ephemeral];
    return true;
  }

  public canUndo(): boolean {
    return Boolean(this.activeStroke) || this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public clear(): void {
    const hasPersistent = this.strokes.some((s) => !s.ephemeral);
    if (hasPersistent) {
      this.pushSnapshot();
    }
    this.activeStroke = null;
    this.strokes = [];
  }

  public pruneExpired(nowMs = performance.now()): boolean {
    const before = this.strokes.length;
    this.strokes = this.strokes.filter((s) => {
      if (!s.ephemeral) return true;
      const lastT = s.points[s.points.length - 1]?.t ?? s.createdAt;
      return nowMs - lastT < LASER_LIFETIME_MS;
    });
    return this.strokes.length !== before;
  }

  public getAllStrokes(): AnnotationStroke[] {
    return this.activeStroke ? [...this.strokes, this.activeStroke] : [...this.strokes];
  }

  public hasEphemeral(): boolean {
    return Boolean(this.activeStroke?.ephemeral) || this.strokes.some((s) => s.ephemeral);
  }
}

export function renderAnnotationsToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: AnnotationStroke[],
  nowMs = performance.now(),
  highlight?: { hoveredId?: string | null; draggingId?: string | null },
): void {
  ctx.clearRect(0, 0, width, height);

  for (const stroke of strokes) {
    const pts = stroke.points;
    if (pts.length === 0) continue;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    let alpha = 1;
    if (stroke.ephemeral) {
      const lastT = pts[pts.length - 1].t;
      const age = Math.max(0, nowMs - lastT);
      alpha = Math.max(0, 1 - age / LASER_LIFETIME_MS);
      if (alpha <= 0.01) {
        ctx.restore();
        continue;
      }
    }

    if (stroke.tool === 'highlighter') {
      ctx.globalAlpha = 0.36;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      drawSmoothPath(ctx, pts);
      ctx.stroke();
    } else if (stroke.tool === 'laser') {
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = stroke.color;
      ctx.shadowColor = stroke.color;
      ctx.shadowBlur = 18;
      ctx.lineWidth = stroke.size * 2.1;
      drawSmoothPath(ctx, pts);
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.shadowBlur = 6;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = stroke.size * 0.7;
      drawSmoothPath(ctx, pts);
      ctx.stroke();
    } else if (stroke.tool === 'pen') {
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 4;
      drawSmoothPath(ctx, pts);
      ctx.stroke();
    } else if (stroke.tool === 'arrow' && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const headLen = Math.max(14, Math.min(30, Math.hypot(b.x - a.x, b.y - a.y) * 0.25));

      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 6;

      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(
        b.x - headLen * Math.cos(angle - Math.PI / 6),
        b.y - headLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        b.x - headLen * Math.cos(angle + Math.PI / 6),
        b.y - headLen * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
    } else if (stroke.tool === 'box' && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, w, h, 10);
      } else {
        ctx.rect(x, y, w, h);
      }
      ctx.stroke();
    } else if (stroke.tool === 'circle' && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.max(2, Math.abs(b.x - a.x) / 2);
      const ry = Math.max(2, Math.abs(b.y - a.y) / 2);
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (stroke.tool === 'text' && stroke.text) {
      const p = pts[0];
      const fontSize = Math.max(14, stroke.size);
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
      const metrics = ctx.measureText(stroke.text);
      const padX = Math.round(fontSize * 0.55);
      const padY = Math.round(fontSize * 0.32);
      const boxW = metrics.width + padX * 2;
      const boxH = fontSize + padY * 2;

      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 5;
      ctx.fillStyle = 'rgba(17, 19, 25, 0.88)';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(p.x - padX, p.y - boxH / 2, boxW, boxH, 10);
      } else {
        ctx.rect(p.x - padX, p.y - boxH / 2, boxW, boxH);
      }
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = stroke.color === '#ffffff' ? '#ffffff' : stroke.color;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(stroke.text, p.x, p.y + 1);

      // Subtle interactive grab outline when hovering or dragging placed text
      if (highlight && (stroke.id === highlight.hoveredId || stroke.id === highlight.draggingId)) {
        const isDragging = stroke.id === highlight.draggingId;
        ctx.save();
        ctx.strokeStyle = isDragging ? '#14f195' : 'rgba(255, 255, 255, 0.88)';
        ctx.lineWidth = isDragging ? 2 : 1.5;
        ctx.setLineDash(isDragging ? [] : [5, 4]);
        ctx.beginPath();
        const pad = 4;
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(p.x - padX - pad, p.y - boxH / 2 - pad, boxW + pad * 2, boxH + pad * 2, 13);
        } else {
          ctx.rect(p.x - padX - pad, p.y - boxH / 2 - pad, boxW + pad * 2, boxH + pad * 2);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }
}

function drawSmoothPath(ctx: CanvasRenderingContext2D, pts: StrokePoint[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 1) {
    ctx.lineTo(pts[0].x + 0.5, pts[0].y + 0.5);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}
