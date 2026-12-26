export type MouseButton = 'left' | 'right' | 'middle';

export interface KeyModifiers {
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export interface TelemetryEvent {
  /** Timestamp in milliseconds relative to recording start */
  t: number;
  /** Normalized X coordinate in [0, 1] relative to captured display */
  x: number;
  /** Normalized Y coordinate in [0, 1] relative to captured display */
  y: number;
  type: 'move' | 'click' | 'mousedown' | 'mouseup' | 'keydown';
  button?: MouseButton;
  key?: string;
  /** Human-readable keycap label (e.g. '⌘S', 'Ctrl+K', 'Enter') */
  keyLabel?: string;
  modifiers?: KeyModifiers;
  /** True when key event is a modifier shortcut or action key (Enter/Esc/Tab) */
  isShortcut?: boolean;
}

export interface DisplayMetrics {
  id: number;
  width: number;
  height: number;
  scaleFactor: number;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface CropRegion {
  /** Normalized [0, 1] origin and size within the captured display */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureRegion extends CropRegion {
  displayId: string;
  /** Logical pixel coordinates relative to that display */
  pxX: number;
  pxY: number;
  pxWidth: number;
  pxHeight: number;
  displayWidth: number;
  displayHeight: number;
  scaleFactor: number;
}

export interface TelemetryData {
  fps: number;
  durationMs: number;
  display: {
    width: number;
    height: number;
    scaleFactor: number;
  };
  /** Optional custom screen crop region normalized to [0, 1] of display */
  cropRegion?: CropRegion;
  events: TelemetryEvent[];
}

export interface CaptureSource {
  id: string;
  name: string;
  displayId: string;
  kind: 'screen' | 'window';
  thumbnailDataUrl: string;
  displayMetrics?: DisplayMetrics;
}

export type ScreenPermissionStatus =
  | 'granted'
  | 'denied'
  | 'restricted'
  | 'not-determined'
  | 'unknown';

export interface SystemPermissionsStatus {
  platform: string;
  screenPermission: ScreenPermissionStatus;
  accessibilityGranted: boolean;
  appIsPackaged: boolean;
  /** Resolved .app bundle path on macOS (or executable path in dev/other OS) */
  appBundlePath: string;
  /** True if macOS packaged app is running from a mounted DMG (/Volumes/) or AppTranslocation */
  isRunningFromDmg: boolean;
  /** True if macOS packaged app is installed in /Applications (always true in dev or non-macOS) */
  isInApplicationsFolder: boolean;
}

export interface CaptureSourcesResult {
  sources: CaptureSource[];
  /** Effective permission (verified against live desktopCapturer results on macOS) */
  screenPermission: ScreenPermissionStatus;
  /** Raw value reported by systemPreferences.getMediaAccessStatus('screen') */
  systemScreenPermission?: ScreenPermissionStatus;
  /** True when running as an installed .app (permissions belong to ScreenCraft, not Terminal) */
  appIsPackaged?: boolean;
  nativePickerAvailable: boolean;
  error?: string;
}

export interface ZoomWaypoint {
  /** Timestamp in ms relative to recording start */
  t: number;
  /** Normalized target focal point [0, 1] */
  x: number;
  y: number;
}

export interface ZoomBlock {
  id: string;
  startMs: number;
  endMs: number;
  /** Target magnification, e.g. 2.0 */
  scale: number;
  /** Initial focal center [0, 1] */
  x: number;
  y: number;
  /** Additional waypoints within merged glide blocks so camera pans smoothly */
  waypoints: ZoomWaypoint[];
  source: 'auto-click' | 'auto-dwell' | 'manual';
  transitionMs: number;
}

export type AspectRatioId = '16:9' | '9:16' | '1:1' | '4:5' | '4:3';

export type DeviceFrameId = 'none' | 'macbook' | 'browser' | 'iphone' | 'ipad';

export type ZoomMode = 'camera' | 'loupe' | 'both';

export type BackdropCollection =
  | 'solar'
  | 'aurora'
  | 'midnight'
  | 'pastel'
  | 'neon'
  | 'studio';

export interface AspectRatioPreset {
  id: AspectRatioId;
  label: string;
  width: number;
  height: number;
}

export interface BackdropPreset {
  id: string;
  name: string;
  collection?: BackdropCollection;
  type: 'gradient' | 'solid' | 'mesh';
  colors: string[];
  angle?: number;
}

export type WebcamCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type CameraLayoutMode = 'pip' | 'split' | 'fullscreen' | 'hidden';

export interface CameraLayoutSegment {
  id: string;
  startOutMs: number;
  endOutMs: number;
  layout: CameraLayoutMode;
}

export interface WebcamConfig {
  enabled: boolean;
  corner: WebcamCorner;
  sizePct: number; // percentage of canvas min dimension (e.g. 18)
  shape: 'circle' | 'rounded' | 'square';
  mirror: boolean;
  /** Layout mode: floating PiP, 50/50 Split Screen, Fullscreen Camera, or Hidden */
  layout?: CameraLayoutMode;
  /** Soft virtual background blur / vignette around camera frame (0-20px) */
  backgroundBlur?: number;
}

export interface CursorConfig {
  enabled: boolean;
  size: number; // multiplier, e.g. 1.0 - 2.5
  smoothing: number; // 0 (raw) to 1 (buttery smooth spring)
  clickRipple: boolean;
  rippleColor: string;
  /** Tactile liquid swell wave emanating from clicks */
  clickSwell?: boolean;
  /** Subtle velocity-aware cursor motion trail */
  motionBlur?: boolean;
  /** Synthesized subtle mechanical click audio in preview & export */
  clickSound?: boolean;
  /** Glowing highlight halo following the cursor */
  highlightHalo?: boolean;
  haloColor?: string;
  /** Dim everything outside a bright circular spotlight around the cursor */
  spotlight?: boolean;
  style: 'mac-dark' | 'mac-light' | 'minimal-ring';
}

export interface KeycapConfig {
  enabled: boolean;
  position: 'bottom-center' | 'bottom-left' | 'bottom-right';
  size: 'sm' | 'md' | 'lg';
  shortcutsOnly: boolean;
}

export interface CaptionConfig {
  enabled: boolean;
  mode: 'word' | 'line';
  position: 'bottom' | 'center' | 'top';
  style: 'pill' | 'bold' | 'minimal';
  highlightColor: string;
  fontSize: 'sm' | 'md' | 'lg';
}

export interface AudioPolishConfig {
  /** Master voice cleanup chain (HPF + Noise Reduction + De-Esser + -14 LUFS Leveler/Limiter) */
  voicePolish: boolean;
  noiseReduction: boolean;
  deEsser: boolean;
  loudnessNormalize: boolean;
  /** Click SFX volume (0 to 1) */
  clickSoundVolume: number;
  /** Optional looping background music track (data/blob URL) */
  bgMusicUrl?: string;
  bgMusicName?: string;
  bgMusicVolume: number; // 0 to 1
}

export interface TranscriptWord {
  id: string;
  text: string;
  /** Source timestamp in ms relative to the primary recording (single time-map invariant!) */
  startMs: number;
  endMs: number;
  /** True when the user deleted this word in Doc-Editor mode (cuts video & captions cleanly) */
  deleted?: boolean;
  /** True when auto-detected as a spoken filler word (um, uh, like, you know...) */
  isFiller?: boolean;
  /** True for detected long pause gaps (>650ms) so users can shorten pauses in 1 click */
  isPause?: boolean;
  confidence?: number;
}

export interface VoiceoverClip {
  id: string;
  label: string;
  startOutMs: number;
  durationMs: number;
  audioUrl: string;
  volume: number; // 0 to 2.0
}

export interface StudioPresetFile {
  schemaVersion: '1.0.0';
  name: string;
  createdAt: string;
  style: StudioStyle;
}

export type EditorAnnotationKind =
  | 'highlight'
  | 'pen'
  | 'arrow'
  | 'box'
  | 'circle'
  | 'text'
  | 'blur';

export interface EditorAnnotationPoint {
  /** Normalized [0, 1] relative to the video source frame (tracks Auto-Zoom cleanly) */
  x: number;
  y: number;
}

export interface EditorAnnotation {
  id: string;
  kind: EditorAnnotationKind;
  /** Timeline output start/end in milliseconds */
  startMs: number;
  endMs: number;
  color: string;
  thickness: 'sm' | 'md' | 'lg';
  points: EditorAnnotationPoint[];
  text?: string;
  blurRadius?: number;
}

export interface StudioStyle {
  aspectRatio: AspectRatioId;
  backdropId: string;
  customGradient?: [string, string];
  /** Optional user-uploaded wallpaper image data URL */
  customBackdropDataUrl?: string;
  /** Optional Gaussian blur radius (px) applied to custom wallpaper */
  backdropBlurPx?: number;
  /** Vector hardware/window bezel frame around the recording */
  deviceFrame?: DeviceFrameId;
  /** Auto-pan narrow aspect ratios (9:16, 1:1, 4:5) to follow the cursor smoothly */
  narrowAutoPan?: boolean;
  /** Zoom presentation: full camera zoom, floating glass loupe, or both */
  zoomMode?: ZoomMode;
  /** Glass magnifying loupe diameter as percentage of canvas min dimension (18-42) */
  loupeSizePct?: number;
  paddingPct: number; // 0 to 16%
  borderRadius: number; // px at 1080p scale
  shadowIntensity: number; // 0 to 1
  insetBorder: boolean;
  insetBorderColor?: string;
  cursor: CursorConfig;
  keycaps?: KeycapConfig;
  captions?: CaptionConfig;
  webcam: WebcamConfig;
  audio?: AudioPolishConfig;
}

export interface TrimRange {
  startMs: number;
  endMs: number;
}

export type SlideVariant = 'title' | 'chapter' | 'clean';
export type SlideCardLayout = 'framed' | 'full';

export interface VideoClip {
  id: string;
  kind: 'video';
  label: string;
  videoUrl: string;
  webcamUrl?: string;
  sourceStartMs: number;
  sourceEndMs: number;
  sourceDurationMs: number;
  speed: number;
  muted: boolean;
  /** Per-clip audio gain multiplier (0 to 2.0 = 0% to 200%, default 1.0) */
  volume?: number;
  isPrimaryRecording?: boolean;
  isSyntheticDemo?: boolean;
}

export interface SlideClip {
  id: string;
  kind: 'slide';
  durationMs: number;
  variant: SlideVariant;
  /** 'framed' matches the exact rounded Studio Card + Backdrop aesthetic of recorded video */
  layout: SlideCardLayout;
  title: string;
  subtitle: string;
  /** Backdrop preset id or 'match' to match active studio backdrop */
  backgroundId: string;
  textColor: string;
  align: 'center' | 'left';
}

export type TimelineClip = VideoClip | SlideClip;

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: string;
  durationMs: number;
  hasWebcam: boolean;
  telemetryEventCount: number;
  dirPath: string;
}

export interface LoadedProject {
  id: string;
  name: string;
  createdAt: string;
  dirPath: string;
  screenVideoUrl: string;
  webcamVideoUrl?: string;
  telemetry: TelemetryData;
  /** Optional pre-loaded word-level transcript (in primary source time) */
  transcript?: TranscriptWord[];
  /** Automatically run on-device Whisper transcription when Studio opens */
  autoTranscribe?: boolean;
  /** Synthetic demo projects render a crisp animated mock app if no video file exists */
  isSyntheticDemo?: boolean;
}

export interface ExportConfig {
  resolution: '480p' | '720p' | '1080p' | '4k';
  fps: 12 | 15 | 30 | 60;
  bitrateMbps: number;
  format: 'mp4' | 'webm' | 'gif';
  /** Optional max target file size in MB (e.g., 10 for GitHub/Discord, 20 for Slack) */
  targetSizeMb?: number | null;
}

export interface ExportProgress {
  phase: 'preparing' | 'encoding' | 'muxing' | 'writing' | 'done' | 'error';
  currentFrame: number;
  totalFrames: number;
  percent: number;
  fpsEstimate?: number;
  outputPath?: string;
  error?: string;
}

export interface TelemetryStartResult {
  started: boolean;
  hookActive: boolean;
  warning?: string;
  startPerfMs: number;
}

export interface TelemetryTick {
  totalPoints: number;
  clickCount: number;
  lastClickMs?: number;
}

export type OverlayPhase = 'countdown' | 'recording' | 'paused';

export interface OverlayState {
  phase: OverlayPhase;
  countdownValue?: number;
  elapsedMs: number;
  clickCount: number;
  telemetryPoints: number;
  micLevel: number;
  micEnabled: boolean;
  lastClickMs?: number;
}

export type OverlayCommand =
  | 'stop'
  | 'pause'
  | 'resume'
  | 'restart'
  | 'discard'
  | 'toggle-mic';

export interface ElectronAPI {
  platform: string;
  getCaptureSources: () => Promise<CaptureSourcesResult>;
  getPermissionsStatus: () => Promise<SystemPermissionsStatus>;
  getAccessibilityStatus: () => Promise<{ granted: boolean; platform: string }>;
  openPrivacySettings: (pane: 'screen' | 'accessibility') => Promise<void>;
  relaunchApp: () => Promise<void>;
  moveToApplications: () => Promise<{ moved: boolean; error?: string }>;
  startTelemetry: (displayId?: string, cropRegion?: CropRegion) => Promise<TelemetryStartResult>;
  stopTelemetry: () => Promise<TelemetryData>;
  onTelemetryTick: (cb: (tick: TelemetryTick) => void) => () => void;
  selectCaptureRegion: (displayId?: string) => Promise<CaptureRegion | null>;
  submitRegionSelection: (region: CaptureRegion | null) => void;
  onRegionSelectorInit: (cb: (metrics: DisplayMetrics) => void) => () => void;
  showOverlay: (options?: {
    hideMainWindow?: boolean;
    targetSourceId?: string;
    targetSourceName?: string;
    targetSourceKind?: 'screen' | 'window';
    targetDisplayId?: string;
  }) => Promise<void>;
  hideOverlay: (options?: { restoreMainWindow?: boolean }) => Promise<void>;
  setOverlayDrawMode?: (enabled: boolean) => Promise<void>;
  updateOverlayState: (state: OverlayState) => void;
  sendOverlayCommand: (command: OverlayCommand) => void;
  onOverlayState: (cb: (state: OverlayState) => void) => () => void;
  onOverlayCommand: (cb: (command: OverlayCommand) => void) => () => void;
  saveRecording: (payload: {
    name: string;
    screenBuffer: ArrayBuffer;
    webcamBuffer?: ArrayBuffer;
    telemetry: TelemetryData;
  }) => Promise<LoadedProject>;
  listProjects: () => Promise<ProjectSummary[]>;
  loadProject: (projectId: string) => Promise<LoadedProject>;
  deleteProject: (projectId: string) => Promise<void>;
  exportSaveDialog: (defaultFilename: string) => Promise<string | null>;
  beginFileStream: (filePath: string) => Promise<string>;
  writeFileChunk: (streamId: string, chunk: ArrayBuffer, position?: number) => Promise<void>;
  endFileStream: (streamId: string) => Promise<void>;
  exportBundle: (payload: {
    projectName: string;
    telemetry: TelemetryData;
    zoomBlocks: ZoomBlock[];
    clips?: TimelineClip[];
    transcript?: TranscriptWord[];
    style: StudioStyle;
  }) => Promise<string | null>;
  captureDesktopScreenshot?: (displayId?: string) => Promise<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>;
  copyImageToClipboard?: (pngDataUrl: string) => Promise<boolean>;
  copyTextToClipboard?: (text: string) => Promise<boolean>;
  savePngDataUrl?: (defaultFilename: string, pngDataUrl: string) => Promise<string | null>;
  onGlobalAction?: (cb: (action: 'screenshot' | 'record' | 'present' | 'voiceflow') => void) => () => void;
  revealInFolder: (filePath: string) => Promise<void>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
