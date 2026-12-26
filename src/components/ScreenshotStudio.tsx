import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Camera,
  Check,
  Circle,
  Copy,
  Download,
  EyeOff,
  Highlighter,
  Image as ImageIcon,
  Pencil,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type { DeviceFrameId } from '@shared/types';
import { BACKDROP_PRESETS } from '@/engine/presets';

type ShotTool = 'arrow' | 'box' | 'circle' | 'highlight' | 'pen' | 'text' | 'pixelate';

interface ShotStroke {
  id: string;
  tool: ShotTool;
  color: string;
  points: Array<{ x: number; y: number }>;
  text?: string;
}

interface ScreenshotStudioProps {
  initialImageDataUrl?: string | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export const ScreenshotStudio: React.FC<ScreenshotStudioProps> = ({
  initialImageDataUrl,
  onClose,
  onNotify,
}) => {
  const [imageUrl, setImageUrl] = useState<string | null>(initialImageDataUrl ?? null);
  const [imageTick, setImageTick] = useState(0);
  const [tool, setTool] = useState<ShotTool>('arrow');
  const [color, setColor] = useState('#ff5e3a');
  const [backdropId, setBackdropId] = useState('solar-ember');
  const [paddingPct, setPaddingPct] = useState(7);
  const [radiusPx, setRadiusPx] = useState(16);
  const [deviceFrame, setDeviceFrame] = useState<DeviceFrameId>('browser');
  const [strokes, setStrokes] = useState<ShotStroke[]>([]);
  const [copied, setCopied] = useState(false);
  const [textDraft, setTextDraft] = useState<{
    x: number;
    y: number;
    value: string;
    editId?: string;
  } | null>(null);
  const [hoveredTextId, setHoveredTextId] = useState<string | null>(null);
  const [draggingTextId, setDraggingTextId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const draftStrokeRef = useRef<ShotStroke | null>(null);
  const textDragRef = useRef<{
    id: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadImage = useCallback((url: string) => {
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImageUrl(url);
      setImageTick((n) => n + 1);
    };
    img.src = url;
  }, []);

  useEffect(() => {
    if (initialImageDataUrl) {
      loadImage(initialImageDataUrl);
    }
  }, [initialImageDataUrl, loadImage]);

  const captureScreenFrame = async () => {
    try {
      if (window.electronAPI?.captureDesktopScreenshot) {
        const res = await window.electronAPI.captureDesktopScreenshot();
        if (res?.dataUrl) {
          loadImage(res.dataUrl);
          setStrokes([]);
          onNotify?.('Captured desktop screenshot');
          return;
        }
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      try {
        const v = document.createElement('video');
        v.srcObject = stream;
        v.muted = true;
        await v.play();
        await new Promise((r) => setTimeout(r, 120));
        const c = document.createElement('canvas');
        c.width = v.videoWidth || 1920;
        c.height = v.videoHeight || 1080;
        const ctx = c.getContext('2d');
        ctx?.drawImage(v, 0, 0, c.width, c.height);
        loadImage(c.toDataURL('image/png'));
        setStrokes([]);
        onNotify?.('Captured screen frame for markup');
      } finally {
        stream.getTracks().forEach((t) => t.stop());
      }
    } catch {
      onNotify?.('Screenshot capture canceled');
    }
  };

  // Render framed + annotated screenshot onto canvas
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const srcW = img?.naturalWidth || 1280;
    const srcH = img?.naturalHeight || 720;
    const padX = Math.round((paddingPct / 100) * srcW);
    const padY = Math.round((paddingPct / 100) * srcH);
    const barH = deviceFrame === 'browser' ? Math.round(34 * (srcH / 720)) : 0;
    const outW = srcW + padX * 2;
    const outH = srcH + padY * 2 + barH;

    if (canvas.width !== outW || canvas.height !== outH) {
      canvas.width = outW;
      canvas.height = outH;
    }

    ctx.clearRect(0, 0, outW, outH);

    // 1. Studio Wallpaper Backdrop
    const preset = BACKDROP_PRESETS.find((b) => b.id === backdropId) ?? BACKDROP_PRESETS[0];
    if (preset.type === 'solid') {
      ctx.fillStyle = preset.colors[0];
      ctx.fillRect(0, 0, outW, outH);
    } else {
      const grad = ctx.createLinearGradient(0, 0, outW, outH);
      preset.colors.forEach((c, i) =>
        grad.addColorStop(i / Math.max(1, preset.colors.length - 1), c),
      );
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, outW, outH);
    }

    const frameX = padX;
    const frameY = padY + barH;
    const r = radiusPx * (srcH / 720);

    // 2. Shadow + optional Browser Titlebar
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.62)';
    ctx.shadowBlur = 44 * (srcH / 720);
    ctx.shadowOffsetY = 18 * (srcH / 720);
    ctx.fillStyle = '#141720';
    drawRoundedRect(ctx, frameX, padY, srcW, srcH + barH, r);
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRect(ctx, frameX, padY, srcW, srcH + barH, r);
    ctx.clip();

    if (barH > 0) {
      ctx.fillStyle = '#1e222e';
      ctx.fillRect(frameX, padY, srcW, barH);
      const dotR = 5 * (srcH / 720);
      ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
        ctx.beginPath();
        ctx.arc(frameX + (18 + i * 18) * (srcH / 720), padY + barH / 2, dotR, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      });
    }

    if (img) {
      ctx.drawImage(img, frameX, frameY, srcW, srcH);
    } else {
      ctx.fillStyle = '#0f121a';
      ctx.fillRect(frameX, frameY, srcW, srcH);
    }

    // 3. Draw Markup Strokes & Pixelate/Blur Regions
    const allStrokes = draftStrokeRef.current ? [...strokes, draftStrokeRef.current] : strokes;
    const scale = srcH / 720;

    for (const st of allStrokes) {
      if (st.points.length === 0) continue;
      const toX = (nx: number) => frameX + nx * srcW;
      const toY = (ny: number) => frameY + ny * srcH;

      if (st.tool === 'pixelate' && st.points.length >= 2) {
        const x1 = toX(st.points[0].x);
        const y1 = toY(st.points[0].y);
        const x2 = toX(st.points[st.points.length - 1].x);
        const y2 = toY(st.points[st.points.length - 1].y);
        const bx = Math.min(x1, x2);
        const by = Math.min(y1, y2);
        const bw = Math.abs(x2 - x1);
        const bh = Math.abs(y2 - y1);
        if (bw >= 4 && bh >= 4 && img) {
          ctx.save();
          drawRoundedRect(ctx, bx, by, bw, bh, 8 * scale);
          ctx.clip();
          ctx.filter = `blur(${Math.round(14 * scale)}px)`;
          ctx.drawImage(img, frameX, frameY, srcW, srcH);
          ctx.filter = 'none';
          ctx.fillStyle = 'rgba(15, 18, 28, 0.14)';
          ctx.fillRect(bx, by, bw, bh);
          ctx.restore();
        }
        continue;
      }

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (st.tool === 'highlight') {
        ctx.globalAlpha = 0.38;
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 24 * scale;
        ctx.beginPath();
        ctx.moveTo(toX(st.points[0].x), toY(st.points[0].y));
        for (let i = 1; i < st.points.length; i++) ctx.lineTo(toX(st.points[i].x), toY(st.points[i].y));
        ctx.stroke();
      } else if (st.tool === 'pen') {
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 4.5 * scale;
        ctx.beginPath();
        ctx.moveTo(toX(st.points[0].x), toY(st.points[0].y));
        for (let i = 1; i < st.points.length; i++) ctx.lineTo(toX(st.points[i].x), toY(st.points[i].y));
        ctx.stroke();
      } else if (st.tool === 'arrow' && st.points.length >= 2) {
        const ax = toX(st.points[0].x);
        const ay = toY(st.points[0].y);
        const bx = toX(st.points[st.points.length - 1].x);
        const by = toY(st.points[st.points.length - 1].y);
        const ang = Math.atan2(by - ay, bx - ax);
        const head = Math.max(14 * scale, Math.min(30 * scale, Math.hypot(bx - ax, by - ay) * 0.25));
        ctx.strokeStyle = st.color;
        ctx.fillStyle = st.color;
        ctx.lineWidth = 5 * scale;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - head * Math.cos(ang - Math.PI / 6), by - head * Math.sin(ang - Math.PI / 6));
        ctx.lineTo(bx - head * Math.cos(ang + Math.PI / 6), by - head * Math.sin(ang + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
      } else if (st.tool === 'box' && st.points.length >= 2) {
        const ax = toX(st.points[0].x);
        const ay = toY(st.points[0].y);
        const bx = toX(st.points[st.points.length - 1].x);
        const by = toY(st.points[st.points.length - 1].y);
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 4.5 * scale;
        drawRoundedRect(ctx, Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), 8 * scale);
        ctx.stroke();
      } else if (st.tool === 'circle' && st.points.length >= 2) {
        const ax = toX(st.points[0].x);
        const ay = toY(st.points[0].y);
        const bx = toX(st.points[st.points.length - 1].x);
        const by = toY(st.points[st.points.length - 1].y);
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 4.5 * scale;
        ctx.beginPath();
        ctx.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (st.tool === 'text' && st.text) {
        const tx = toX(st.points[0].x);
        const ty = toY(st.points[0].y);
        const fs = Math.round(24 * scale);
        ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
        const tw = ctx.measureText(st.text).width;
        ctx.fillStyle = 'rgba(15, 18, 26, 0.9)';
        drawRoundedRect(ctx, tx - 10 * scale, ty - fs * 0.78, tw + 20 * scale, fs * 1.56, 8 * scale);
        ctx.fill();
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 2 * scale;
        ctx.stroke();
        ctx.fillStyle = st.color;
        ctx.textBaseline = 'middle';
        ctx.fillText(st.text, tx, ty);

        if (st.id === hoveredTextId || st.id === draggingTextId) {
          const pad = 5 * scale;
          ctx.save();
          ctx.strokeStyle = st.id === draggingTextId ? '#14f195' : 'rgba(255, 255, 255, 0.9)';
          ctx.lineWidth = 2 * scale;
          ctx.setLineDash(st.id === draggingTextId ? [] : [6 * scale, 4 * scale]);
          drawRoundedRect(
            ctx,
            tx - 10 * scale - pad,
            ty - fs * 0.78 - pad,
            tw + 20 * scale + pad * 2,
            fs * 1.56 + pad * 2,
            11 * scale,
          );
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    ctx.restore();
  }, [backdropId, deviceFrame, draggingTextId, hoveredTextId, paddingPct, radiusPx, strokes]);

  useEffect(() => {
    renderCanvas();
  }, [imageUrl, imageTick, renderCanvas]);

  const toNorm = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const padX = Math.round((paddingPct / 100) * img.naturalWidth);
    const padY = Math.round((paddingPct / 100) * img.naturalHeight);
    const barH = deviceFrame === 'browser' ? Math.round(34 * (img.naturalHeight / 720)) : 0;
    return {
      x: Math.max(0, Math.min(1, (cx - padX) / img.naturalWidth)),
      y: Math.max(0, Math.min(1, (cy - padY - barH) / img.naturalHeight)),
    };
  };

  const hitTestTextStroke = (pt: { x: number; y: number }): ShotStroke | null => {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return null;
    const ctx = canvas.getContext('2d');
    const srcW = img.naturalWidth || 1280;
    const srcH = img.naturalHeight || 720;
    const scale = srcH / 720;
    const fs = Math.round(24 * scale);

    for (let i = strokes.length - 1; i >= 0; i--) {
      const st = strokes[i];
      if (st.tool !== 'text' || !st.text || !st.points[0]) continue;
      let tw = st.text.length * fs * 0.6;
      if (ctx) {
        ctx.save();
        ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
        tw = ctx.measureText(st.text).width;
        ctx.restore();
      }
      const px = pt.x * srcW;
      const py = pt.y * srcH;
      const tx = st.points[0].x * srcW;
      const ty = st.points[0].y * srcH;
      if (
        px >= tx - 14 * scale &&
        px <= tx + tw + 14 * scale &&
        py >= ty - fs * 0.9 &&
        py <= ty + fs * 0.9
      ) {
        return st;
      }
    }
    return null;
  };

  const commitShotText = () => {
    if (!textDraft) return;
    const val = textDraft.value.trim();
    if (textDraft.editId) {
      setStrokes((prev) =>
        val
          ? prev.map((s) => (s.id === textDraft.editId ? { ...s, text: val } : s))
          : prev.filter((s) => s.id !== textDraft.editId),
      );
    } else if (val) {
      setStrokes((prev) => [
        ...prev,
        {
          id: `txt_${Date.now()}`,
          tool: 'text',
          color,
          points: [{ x: textDraft.x, y: textDraft.y }],
          text: val,
        },
      ]);
    }
    setTextDraft(null);
  };

  const handleCopyPng = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !imageUrl) return;
    const dataUrl = canvas.toDataURL('image/png');
    try {
      if (window.electronAPI?.copyImageToClipboard) {
        await window.electronAPI.copyImageToClipboard(dataUrl);
      } else {
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
        if (blob && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        }
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      onNotify?.('Copied styled screenshot to clipboard!');
    } catch {
      onNotify?.('Clipboard unavailable — click Save PNG instead');
    }
  }, [imageUrl, onNotify]);

  const handleSavePng = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !imageUrl) return;
    const dataUrl = canvas.toDataURL('image/png');
    const filename = `screencraft-shot-${Date.now()}.png`;
    if (window.electronAPI?.savePngDataUrl) {
      const saved = await window.electronAPI.savePngDataUrl(filename, dataUrl);
      if (saved) onNotify?.(`Saved screenshot: ${saved}`);
      return;
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    onNotify?.(`Downloaded ${filename}`);
  }, [imageUrl, onNotify]);

  // Keyboard shortcuts: Cmd+C copy, Cmd+S save, Cmd+Z undo, Esc close, A/R/P/T/B tool switch
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void handleCopyPng();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSavePng();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setStrokes((prev) => prev.slice(0, -1));
      } else if (e.key === 'Escape') {
        onClose();
      } else if (!e.metaKey && !e.ctrlKey) {
        const k = e.key.toLowerCase();
        if (k === 'a') setTool('arrow');
        else if (k === 'r') setTool('box');
        else if (k === 'p') setTool('pen');
        else if (k === 'h') setTool('highlight');
        else if (k === 't') setTool('text');
        else if (k === 'b') setTool('pixelate');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleCopyPng, handleSavePng, onClose]);

  // Support pasting an image from clipboard directly into Screenshot Studio
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                loadImage(reader.result);
                setStrokes([]);
                onNotify?.('Pasted image from clipboard');
              }
            };
            reader.readAsDataURL(blob);
          }
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [loadImage, onNotify]);

  return (
    <div
      data-testid="screenshot-studio-modal"
      className="fixed inset-0 z-50 flex flex-col bg-[#090b10]/96 text-zinc-100 backdrop-blur-xl"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const r = new FileReader();
          r.onload = () => {
            if (typeof r.result === 'string') {
              loadImage(r.result);
              setStrokes([]);
            }
          };
          r.readAsDataURL(f);
        }}
        className="hidden"
      />

      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#10131c] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Camera className="h-4 w-4 text-[#ff7b54]" />
            Screenshot &amp; Markup Studio
          </span>
          <button
            onClick={() => void captureScreenFrame()}
            className="rounded-full border border-white/12 bg-white/8 px-3 py-1 text-xs font-semibold text-white hover:bg-white/14"
          >
            Capture Screen
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Open Image
          </button>
        </div>

        {/* Annotation Tool Strip */}
        <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/45 p-1">
          {(
            [
              { id: 'arrow', label: 'Arrow (A)', icon: <ArrowUpRight className="h-3.5 w-3.5" /> },
              { id: 'box', label: 'Box (R)', icon: <Square className="h-3.5 w-3.5" /> },
              { id: 'circle', label: 'Circle', icon: <Circle className="h-3.5 w-3.5" /> },
              { id: 'highlight', label: 'Highlight (H)', icon: <Highlighter className="h-3.5 w-3.5" /> },
              { id: 'pen', label: 'Pen (P)', icon: <Pencil className="h-3.5 w-3.5" /> },
              { id: 'text', label: 'Text (T)', icon: <Type className="h-3.5 w-3.5" /> },
              { id: 'pixelate', label: 'Blur (B)', icon: <EyeOff className="h-3.5 w-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              data-shot-tool={t.id}
              title={t.label}
              onClick={() => setTool(t.id)}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                tool === t.id
                  ? t.id === 'pixelate'
                    ? 'bg-[#0a84ff] text-white'
                    : 'bg-[#ff5e3a] text-white'
                  : 'text-zinc-300 hover:bg-white/10'
              }`}
            >
              {t.icon}
            </button>
          ))}

          <span className="mx-1 h-4 w-px bg-white/15" />
          {['#ff5e3a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#ffffff'].map((hex) => (
            <button
              key={hex}
              onClick={() => setColor(hex)}
              style={{ backgroundColor: hex }}
              className={`h-4 w-4 rounded-full border ${
                color === hex ? 'scale-115 border-white ring-1 ring-white' : 'border-white/25'
              }`}
            />
          ))}

          <span className="mx-1 h-4 w-px bg-white/15" />
          <button
            onClick={() => setStrokes((s) => s.slice(0, -1))}
            title="Undo (Cmd+Z)"
            className="rounded-full p-1 text-zinc-300 hover:bg-white/10"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setStrokes([])}
            title="Clear marks"
            className="rounded-full p-1 text-red-300 hover:bg-red-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Copy & Save Actions */}
        <div className="flex items-center gap-2">
          <button
            data-testid="screenshot-copy-btn"
            disabled={!imageUrl}
            onClick={() => void handleCopyPng()}
            className="flex items-center gap-1.5 rounded-full border border-[#14f195]/40 bg-[#14f195]/15 px-3.5 py-1.5 text-xs font-bold text-[#14f195] transition hover:bg-[#14f195]/25 disabled:opacity-40"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied!' : 'Copy ⌘C'}
          </button>
          <button
            data-testid="screenshot-save-btn"
            disabled={!imageUrl}
            onClick={() => void handleSavePng()}
            className="flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-4 py-1.5 text-xs font-bold text-white shadow disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Save PNG ⌘S
          </button>
          <button
            onClick={onClose}
            className="rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Canvas + Styling Bar */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-6">
        {!imageUrl ? (
          <div className="flex max-w-md flex-col items-center rounded-3xl border border-dashed border-white/15 bg-white/4 p-10 text-center">
            <Camera className="mb-3 h-10 w-10 text-[#ff7b54]" />
            <h3 className="text-base font-bold text-white">Capture or Paste a Screenshot</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Capture your screen, paste any screenshot (<kbd className="rounded bg-white/10 px-1">⌘V</kbd>),
              or open an image to mark it up with arrows, boxes, text, blur, and Studio wallpapers.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => void captureScreenFrame()}
                className="rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-5 py-2 text-xs font-bold text-white"
              >
                Capture Screen Now
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="rounded-full border border-white/15 bg-white/8 px-4 py-2 text-xs font-semibold text-white"
              >
                Browse Image…
              </button>
            </div>
          </div>
        ) : (
          <div className="relative flex max-h-full max-w-full items-center justify-center">
            <canvas
              ref={canvasRef}
              onPointerDown={(e) => {
                const pt = toNorm(e);
                const hit = hitTestTextStroke(pt);
                if (hit && hit.points[0]) {
                  e.preventDefault();
                  textDragRef.current = {
                    id: hit.id,
                    offsetX: pt.x - hit.points[0].x,
                    offsetY: pt.y - hit.points[0].y,
                  };
                  setDraggingTextId(hit.id);
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore
                  }
                  return;
                }
                if (tool === 'text') {
                  e.preventDefault();
                  setTextDraft({ x: pt.x, y: pt.y, value: '' });
                  return;
                }
                draftStrokeRef.current = {
                  id: `shot_${Date.now()}`,
                  tool,
                  color,
                  points: [pt],
                };
                renderCanvas();
              }}
              onPointerMove={(e) => {
                const pt = toNorm(e);
                if (textDragRef.current) {
                  const drag = textDragRef.current;
                  const nx = Math.max(0.02, Math.min(0.96, pt.x - drag.offsetX));
                  const ny = Math.max(0.04, Math.min(0.96, pt.y - drag.offsetY));
                  setStrokes((prev) =>
                    prev.map((s) => (s.id === drag.id ? { ...s, points: [{ x: nx, y: ny }] } : s)),
                  );
                  return;
                }
                if (!draftStrokeRef.current) {
                  const hit = hitTestTextStroke(pt);
                  setHoveredTextId(hit?.id ?? null);
                  return;
                }
                const d = draftStrokeRef.current;
                if (d.tool === 'pen' || d.tool === 'highlight') {
                  d.points.push(pt);
                } else {
                  if (d.points.length === 1) d.points.push(pt);
                  else d.points[1] = pt;
                }
                renderCanvas();
              }}
              onPointerUp={() => {
                if (textDragRef.current) {
                  textDragRef.current = null;
                  setDraggingTextId(null);
                  return;
                }
                if (!draftStrokeRef.current) return;
                const finished = draftStrokeRef.current;
                draftStrokeRef.current = null;
                setStrokes((prev) => [...prev, finished]);
              }}
              onDoubleClick={(e) => {
                const pt = toNorm(e as unknown as React.PointerEvent<HTMLCanvasElement>);
                const hit = hitTestTextStroke(pt);
                if (hit && hit.points[0]) {
                  e.preventDefault();
                  setTextDraft({
                    x: hit.points[0].x,
                    y: hit.points[0].y,
                    value: hit.text || '',
                    editId: hit.id,
                  });
                }
              }}
              className={`max-h-[68vh] max-w-[90vw] rounded-xl shadow-2xl ${
                draggingTextId
                  ? 'cursor-grabbing'
                  : hoveredTextId
                    ? 'cursor-grab'
                    : tool === 'text'
                      ? 'cursor-text'
                      : 'cursor-crosshair'
              }`}
            />

            {textDraft && (
              <div className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-xl border border-white/25 bg-[#12151f] px-3 py-2 shadow-2xl">
                <input
                  autoFocus
                  value={textDraft.value}
                  onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitShotText();
                    } else if (e.key === 'Escape') {
                      setTextDraft(null);
                    }
                  }}
                  placeholder="Label text & Enter…"
                  className="w-44 bg-transparent text-xs text-white outline-none"
                />
                <button
                  onClick={commitShotText}
                  className="rounded-full bg-[#14f195] px-2.5 py-0.5 text-[10px] font-bold text-black"
                >
                  {textDraft.editId ? 'Save' : 'Add'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Wallpaper & Frame Strip */}
      <div className="flex flex-wrap items-center justify-center gap-4 border-t border-white/10 bg-[#10131c] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-zinc-400">Wallpaper:</span>
          {BACKDROP_PRESETS.slice(0, 10).map((b) => (
            <button
              key={b.id}
              title={b.name}
              onClick={() => setBackdropId(b.id)}
              style={{
                background:
                  b.type === 'solid'
                    ? b.colors[0]
                    : `linear-gradient(${b.angle ?? 135}deg, ${b.colors.join(', ')})`,
              }}
              className={`h-6 w-6 rounded-lg border ${
                backdropId === b.id ? 'border-white ring-2 ring-[#ff5e3a]' : 'border-white/20'
              }`}
            />
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-[11px] text-zinc-300">
          Padding
          <input
            type="range"
            min={0}
            max={16}
            value={paddingPct}
            onChange={(e) => setPaddingPct(Number(e.target.value))}
            className="w-20"
          />
          <span className="font-mono text-[10px]">{paddingPct}%</span>
        </label>

        <label className="flex items-center gap-1.5 text-[11px] text-zinc-300">
          Corners
          <input
            type="range"
            min={0}
            max={32}
            value={radiusPx}
            onChange={(e) => setRadiusPx(Number(e.target.value))}
            className="w-20"
          />
        </label>

        <div className="flex items-center gap-1">
          {(['none', 'browser'] as const).map((fr) => (
            <button
              key={fr}
              onClick={() => setDeviceFrame(fr)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                deviceFrame === fr
                  ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                  : 'border-white/10 bg-white/5 text-zinc-400'
              }`}
            >
              {fr === 'none' ? 'Clean' : 'Browser Frame'}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
