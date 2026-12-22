import type { AspectRatioPreset, BackdropPreset, StudioStyle } from '@shared/types';

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  { id: '16:9', label: '16:9 Landscape', width: 1920, height: 1080 },
  { id: '9:16', label: '9:16 Vertical', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1 Square', width: 1080, height: 1080 },
  { id: '4:3', label: '4:3 Classic', width: 1440, height: 1080 },
];

export const BACKDROP_PRESETS: BackdropPreset[] = [
  {
    id: 'solar-ember',
    name: 'Solar Ember',
    type: 'gradient',
    colors: ['#16111a', '#b91c1c', '#f97316', '#facc15'],
    angle: 132,
  },
  {
    id: 'ocean-glass',
    name: 'Studio Cyan',
    type: 'gradient',
    colors: ['#07131e', '#0369a1', '#14b8a6', '#5eead4'],
    angle: 135,
  },
  {
    id: 'violet-dusk',
    name: 'Violet Dusk',
    type: 'gradient',
    colors: ['#1e1b4b', '#6d28d9', '#ec4899'],
    angle: 135,
  },
  {
    id: 'emerald-aurora',
    name: 'Emerald Mint',
    type: 'gradient',
    colors: ['#03221d', '#047857', '#34d399'],
    angle: 145,
  },
  {
    id: 'rose-quartz',
    name: 'Coral Velvet',
    type: 'gradient',
    colors: ['#2b0a22', '#be185d', '#fb7185', '#fdba74'],
    angle: 128,
  },
  {
    id: 'nordic-slate',
    name: 'Brushed Carbon',
    type: 'gradient',
    colors: ['#0b0c10', '#1f2330', '#3b4257'],
    angle: 145,
  },
  {
    id: 'cotton-candy',
    name: 'Soft Mesh',
    type: 'gradient',
    colors: ['#c084fc', '#60a5fa', '#f472b6'],
    angle: 135,
  },
  {
    id: 'pure-obsidian',
    name: 'Obsidian',
    type: 'solid',
    colors: ['#0b0c10'],
  },
  {
    id: 'none',
    name: 'No Backdrop (Full Video)',
    type: 'solid',
    colors: ['#000000'],
  },
];

export const DEFAULT_STUDIO_STYLE: StudioStyle = {
  aspectRatio: '16:9',
  backdropId: 'solar-ember',
  paddingPct: 7,
  borderRadius: 18,
  shadowIntensity: 0.78,
  insetBorder: true,
  cursor: {
    enabled: true,
    size: 1.35,
    smoothing: 0.65,
    clickRipple: true,
    rippleColor: '#ff7b54',
    highlightHalo: false,
    haloColor: '#ffd60a',
    spotlight: false,
    style: 'mac-dark',
  },
  webcam: {
    enabled: true,
    corner: 'bottom-right',
    sizePct: 19,
    shape: 'circle',
    mirror: true,
  },
};

export function getOutputDimensions(
  aspectRatio: StudioStyle['aspectRatio'],
  resolution: '480p' | '720p' | '1080p' | '4k',
): { width: number; height: number } {
  const base =
    ASPECT_RATIO_PRESETS.find((p) => p.id === aspectRatio) ?? ASPECT_RATIO_PRESETS[0];
  const scale =
    resolution === '4k'
      ? 2
      : resolution === '720p'
        ? 2 / 3
        : resolution === '480p'
          ? 4 / 9
          : 1;
  // Ensure even dimensions for H.264/AVC WebCodecs encoder compatibility
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return {
    width: even(base.width * scale),
    height: even(base.height * scale),
  };
}
