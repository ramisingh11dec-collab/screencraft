import type {
  AspectRatioPreset,
  BackdropPreset,
  StudioPresetFile,
  StudioStyle,
} from '@shared/types';

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  { id: '16:9', label: '16:9 Landscape', width: 1920, height: 1080 },
  { id: '9:16', label: '9:16 Vertical', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1 Square', width: 1080, height: 1080 },
  { id: '4:5', label: '4:5 Portrait', width: 1080, height: 1350 },
  { id: '4:3', label: '4:3 Classic', width: 1440, height: 1080 },
];

export const BACKDROP_PRESETS: BackdropPreset[] = [
  // Solar & Sunset
  {
    id: 'solar-ember',
    name: 'Solar Ember',
    collection: 'solar',
    type: 'gradient',
    colors: ['#16111a', '#b91c1c', '#f97316', '#facc15'],
    angle: 132,
  },
  {
    id: 'rose-quartz',
    name: 'Coral Velvet',
    collection: 'solar',
    type: 'gradient',
    colors: ['#2b0a22', '#be185d', '#fb7185', '#fdba74'],
    angle: 128,
  },
  {
    id: 'desert-glow',
    name: 'Desert Glow',
    collection: 'solar',
    type: 'mesh',
    colors: ['#1c0f1d', '#9a3412', '#f97316', '#fde047'],
    angle: 142,
  },
  {
    id: 'copper-dusk',
    name: 'Copper Dusk',
    collection: 'solar',
    type: 'mesh',
    colors: ['#18100d', '#7c2d12', '#ea580c', '#fbbf24'],
    angle: 120,
  },
  {
    id: 'crimson-horizon',
    name: 'Crimson Horizon',
    collection: 'solar',
    type: 'gradient',
    colors: ['#0f0714', '#881337', '#e11d48', '#fb923c'],
    angle: 140,
  },

  // Aurora & Ocean
  {
    id: 'ocean-glass',
    name: 'Studio Cyan',
    collection: 'aurora',
    type: 'gradient',
    colors: ['#07131e', '#0369a1', '#14b8a6', '#5eead4'],
    angle: 135,
  },
  {
    id: 'emerald-aurora',
    name: 'Emerald Mint',
    collection: 'aurora',
    type: 'gradient',
    colors: ['#03221d', '#047857', '#34d399'],
    angle: 145,
  },
  {
    id: 'arctic-lagoon',
    name: 'Arctic Lagoon',
    collection: 'aurora',
    type: 'mesh',
    colors: ['#041322', '#0284c7', '#22d3ee', '#a7f3d0'],
    angle: 130,
  },
  {
    id: 'borealis-wave',
    name: 'Borealis Wave',
    collection: 'aurora',
    type: 'mesh',
    colors: ['#07161e', '#0f766e', '#10b981', '#38bdf8'],
    angle: 150,
  },
  {
    id: 'deep-fjord',
    name: 'Deep Fjord',
    collection: 'aurora',
    type: 'gradient',
    colors: ['#020617', '#1e3a8a', '#0ea5e9', '#67e8f9'],
    angle: 138,
  },

  // Midnight & Dark Silk
  {
    id: 'nordic-slate',
    name: 'Brushed Carbon',
    collection: 'midnight',
    type: 'gradient',
    colors: ['#0b0c10', '#1f2330', '#3b4257'],
    angle: 145,
  },
  {
    id: 'midnight-ember',
    name: 'Midnight Ember',
    collection: 'midnight',
    type: 'mesh',
    colors: ['#070911', '#1e293b', '#0a84ff', '#f97316'],
    angle: 135,
  },
  {
    id: 'obsidian-indigo',
    name: 'Obsidian Indigo',
    collection: 'midnight',
    type: 'mesh',
    colors: ['#05050a', '#1e1b4b', '#312e81', '#4f46e5'],
    angle: 125,
  },
  {
    id: 'titanium-mist',
    name: 'Titanium Mist',
    collection: 'midnight',
    type: 'gradient',
    colors: ['#09090b', '#27272a', '#52525b', '#a1a1aa'],
    angle: 145,
  },
  {
    id: 'midnight-sapphire',
    name: 'Midnight Sapphire',
    collection: 'midnight',
    type: 'mesh',
    colors: ['#040712', '#0f172a', '#1d4ed8', '#38bdf8'],
    angle: 140,
  },

  // Neon & Radiant
  {
    id: 'violet-dusk',
    name: 'Violet Dusk',
    collection: 'neon',
    type: 'gradient',
    colors: ['#1e1b4b', '#6d28d9', '#ec4899'],
    angle: 135,
  },
  {
    id: 'cyber-pulse',
    name: 'Cyber Pulse',
    collection: 'neon',
    type: 'mesh',
    colors: ['#090418', '#7c3aed', '#ec4899', '#06b6d4'],
    angle: 132,
  },
  {
    id: 'laser-lime',
    name: 'Laser Mint',
    collection: 'neon',
    type: 'mesh',
    colors: ['#061311', '#047857', '#14f195', '#38bdf8'],
    angle: 128,
  },
  {
    id: 'ultraviolet-glow',
    name: 'Ultraviolet Glow',
    collection: 'neon',
    type: 'mesh',
    colors: ['#110722', '#4c1d95', '#a855f7', '#f472b6'],
    angle: 145,
  },
  {
    id: 'electric-coral',
    name: 'Electric Coral',
    collection: 'neon',
    type: 'mesh',
    colors: ['#1a0814', '#db2777', '#ff5e3a', '#facc15'],
    angle: 122,
  },

  // Pastel & Iridescent
  {
    id: 'cotton-candy',
    name: 'Soft Mesh',
    collection: 'pastel',
    type: 'gradient',
    colors: ['#c084fc', '#60a5fa', '#f472b6'],
    angle: 135,
  },
  {
    id: 'porcelain-mist',
    name: 'Porcelain Mist',
    collection: 'pastel',
    type: 'mesh',
    colors: ['#f8fafc', '#e0e7ff', '#fce7f3', '#dbeafe'],
    angle: 135,
  },
  {
    id: 'mint-breeze',
    name: 'Mint Breeze',
    collection: 'pastel',
    type: 'mesh',
    colors: ['#ecfdf5', '#a7f3d0', '#bae6fd', '#ddd6fe'],
    angle: 130,
  },
  {
    id: 'peach-cloud',
    name: 'Peach Cloud',
    collection: 'pastel',
    type: 'mesh',
    colors: ['#fff7ed', '#fed7aa', '#fecdd3', '#e9d5ff'],
    angle: 138,
  },
  {
    id: 'iridescent-sky',
    name: 'Iridescent Sky',
    collection: 'pastel',
    type: 'gradient',
    colors: ['#e0f2fe', '#c4b5fd', '#fbcfe8', '#fde68a'],
    angle: 140,
  },

  // Studio Minimal Solids
  {
    id: 'pure-obsidian',
    name: 'Obsidian',
    collection: 'studio',
    type: 'solid',
    colors: ['#0b0c10'],
  },
  {
    id: 'studio-graphite',
    name: 'Graphite',
    collection: 'studio',
    type: 'solid',
    colors: ['#1c1f29'],
  },
  {
    id: 'studio-ivory',
    name: 'Studio Ivory',
    collection: 'studio',
    type: 'solid',
    colors: ['#f4f4f6'],
  },
  {
    id: 'none',
    name: 'No Backdrop (Full Video)',
    collection: 'studio',
    type: 'solid',
    colors: ['#000000'],
  },
];

export const DEFAULT_STUDIO_STYLE: StudioStyle = {
  aspectRatio: '16:9',
  backdropId: 'solar-ember',
  backdropBlurPx: 0,
  deviceFrame: 'none',
  narrowAutoPan: true,
  zoomMode: 'camera',
  loupeSizePct: 28,
  paddingPct: 7,
  borderRadius: 18,
  shadowIntensity: 0.78,
  insetBorder: true,
  insetBorderColor: 'rgba(255, 255, 255, 0.16)',
  cursor: {
    enabled: true,
    size: 1.35,
    smoothing: 0.65,
    clickRipple: true,
    rippleColor: '#ff7b54',
    clickSwell: false,
    motionBlur: false,
    clickSound: false,
    highlightHalo: false,
    haloColor: '#ffd60a',
    spotlight: false,
    style: 'mac-dark',
  },
  keycaps: {
    enabled: true,
    position: 'bottom-center',
    size: 'md',
    shortcutsOnly: true,
  },
  captions: {
    enabled: false,
    mode: 'word',
    position: 'bottom',
    style: 'pill',
    highlightColor: '#ff7b54',
    fontSize: 'md',
  },
  webcam: {
    enabled: true,
    corner: 'bottom-right',
    sizePct: 19,
    shape: 'circle',
    mirror: true,
    layout: 'pip',
    backgroundBlur: 0,
  },
  audio: {
    voicePolish: false,
    noiseReduction: true,
    deEsser: true,
    loudnessNormalize: true,
    clickSoundVolume: 0.45,
    bgMusicVolume: 0.18,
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

export function serializeStudioPreset(name: string, style: StudioStyle): string {
  const payload: StudioPresetFile = {
    schemaVersion: '1.0.0',
    name: name.trim() || 'Custom Studio Look',
    createdAt: new Date().toISOString(),
    style,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseStudioPreset(raw: string): StudioPresetFile | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StudioPresetFile>;
    if (!parsed || typeof parsed !== 'object' || !parsed.style) return null;
    const base = structuredClone(DEFAULT_STUDIO_STYLE);
    const merged: StudioStyle = {
      ...base,
      ...parsed.style,
      cursor: { ...base.cursor, ...(parsed.style.cursor ?? {}) },
      webcam: { ...base.webcam, ...(parsed.style.webcam ?? {}) },
      keycaps: { ...base.keycaps!, ...(parsed.style.keycaps ?? {}) },
      captions: { ...base.captions!, ...(parsed.style.captions ?? {}) },
      audio: { ...base.audio!, ...(parsed.style.audio ?? {}) },
    };
    return {
      schemaVersion: '1.0.0',
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : 'Imported Look',
      createdAt: parsed.createdAt ?? new Date().toISOString(),
      style: merged,
    };
  } catch {
    return null;
  }
}
