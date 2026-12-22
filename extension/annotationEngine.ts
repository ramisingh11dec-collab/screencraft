export type AnnotationTool = 'pointer' | 'pen' | 'highlighter' | 'laser' | 'arrow' | 'box';

export interface StrokePoint {
  x: number;
  y: number;
  t: number;
}

export interface AnnotationStroke {
  id: string;
  tool: Exclude<AnnotationTool, 'pointer'>;
  color: string;
  size: number;
  points: StrokePoint[];
  createdAt: number;
  /** Laser strokes smoothly fade out over LASER_LIFETIME_MS */
  ephemeral?: boolean;
}

export const LASER_LIFETIME_MS = 2200;

export const ANNOTATION_COLORS = [
  { id: 'coral', hex: '#ff5e3a', label: 'Coral' },
  { id: 'mint', hex: '#30d158', label: 'Green' },
  { id: 'sky', hex: '#0a84ff', label: 'Blue' },
  { id: 'amber', hex: '#ffd60a', label: 'Yellow' },
  { id: 'white', hex: '#ffffff', label: 'White' },
] as const;

export class AnnotationStore {
  private strokes: AnnotationStroke[] = [];
  private activeStroke: AnnotationStroke | null = null;

  public startStroke(
    tool: Exclude<AnnotationTool, 'pointer'>,
    color: string,
    x: number,
    y: number,
    nowMs = performance.now(),
  ): AnnotationStroke {
    const size = tool === 'highlighter' ? 22 : tool === 'laser' ? 6 : 4;
    const stroke: AnnotationStroke = {
      id: `st_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color,
      size,
      points: [{ x, y, t: nowMs }],
      createdAt: nowMs,
      ephemeral: tool === 'laser',
    };
    this.activeStroke = stroke;
    return stroke;
  }

  public appendPoint(x: number, y: number, nowMs = performance.now()): void {
    if (!this.activeStroke) return;
    const pts = this.activeStroke.points;
    if (this.activeStroke.tool === 'arrow' || this.activeStroke.tool === 'box') {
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
      this.strokes.push(done);
    }
    return done;
  }

  public undo(): boolean {
    if (this.activeStroke) {
      this.activeStroke = null;
      return true;
    }
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      if (!this.strokes[i].ephemeral) {
        this.strokes.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  public clear(): void {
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
      ctx.globalAlpha = 0.34;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      drawSmoothPath(ctx, pts);
      ctx.stroke();
    } else if (stroke.tool === 'laser') {
      // Glowing outer beam + bright crisp core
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
      const headLen = Math.max(14, Math.min(26, Math.hypot(b.x - a.x, b.y - a.y) * 0.25));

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
