# Changelog

All notable changes to **ScreenCraft** are documented in this file.
This project follows [Semantic Versioning](https://semver.org/).

## [0.5.3] — 2026-12-26

### Fixed
- **Auto-Navigate to Recorded Window / Screen + Bottom Bar on Target Display (Desktop):** When starting a recording of any selected Window or Display, ScreenCraft Desktop now immediately activates and raises that exact target window/app to the foreground (macOS `CoreGraphics` + `AppKit` + `AXRaise`, Windows Win32 `SetForegroundWindow`, Linux `wmctrl`/`xdotool`), positions the floating bottom recording bar (`OverlayHUD`) on the exact display hosting the recorded window/screen, and replays initial overlay state on load so the bottom bar appears immediately.
- **Auto-Navigate to Captured Tab / Window + Reliable Bottom Bar (Chrome/Edge Extension & Web Studio):** Added W3C `CaptureController.setFocusBehavior('focus-captured-surface')` + `surfaceSwitching: 'include'` on `getDisplayMedia`, explicit background-worker tab/window navigation fallback (`focusCapturedTabIfStuckOnStudio`), active `tabs.onActivated` + `windows.onFocusChanged` tracking during **both** the 3-2-1 countdown and recording phases, and `SC_OVERLAY_COUNTDOWN_DONE` -> `countdown-done` syncing so background-tab timer throttling never stalls countdown completion or hides the floating bottom bar.

---

## [0.5.2] — 2026-12-26

### Fixed & Polished
- **Pixel-Even macOS Titlebar & Toolbar Uniformity:** Aligned macOS traffic light vertical center (`y: 18`) cleanly with the 48px `WorkflowHeader` (`h-12`), standardized every topbar button, pill group, and project title input to exact uniform `32px` (`h-8`) height, consolidated Capture Target + Quick Tools onto a single even `32px` horizontal row, and standardized all bottom Capture Control Dock pills + Record button to exact uniform `36px` (`h-9`) height.
- **Extended All-Capabilities Launch Demo (`v0.5.2`):** Re-rendered the 1080p60 Launch Demo MP4 & README GIF (~40s) showcasing every major workflow: live extension Privacy Blur & draggable placed Text, clean macOS HIG Capture & Multi-Clip Split/Slide, On-Device Whisper Script Cut Editor & Burn-In Captions, Optical Focus Lens & MacBook Bezel, VoiceFlow (`Live Stream | Local Whisper`) + Custom Glossary, Screenshot Markup Studio, `-14 LUFS` Voice Mastering, and 4K MP4 / `<10 MB` GIF Export.

---

## [0.5.1] — 2026-12-26

### Added
- **On-Device Local Whisper Speech-to-Text (`whisperWorker.ts` & `localWhisper.ts`):**
  - Replaced silence-only segment stubs in **Transcribe Local** with real on-device Whisper speech recognition (`@huggingface/transformers` + self-hosted ONNX Runtime WASM in a dedicated Web Worker — 100% MV3 CSP compliant, zero cloud uploads, real word-level timestamps & live progress bar).
  - Added dual-engine **VoiceFlow Dictation (`Live Stream | Local Whisper`)** with automatic offline Whisper mode on Desktop Electron and automatic failover if browser speech services are unavailable or blocked on a website.
- **Hover-Interactive & Draggable Placed Text Callouts (All 4 Surfaces):**
  - Hovering over any placed Text callout now shows a grab cursor and subtle highlight frame; drag smoothly to reposition anywhere, double-click to edit in-place, and undo moves in 1 step (`⌘Z`) across the **Chrome/Edge Live Overlay**, **Desktop Overlay HUD**, **Studio Video Editor Canvas** (with 1:1 coordinate sync across Device Frames & Focus Lens), and **Screenshot Markup Studio**.
- **Official Store Listings Linked:**
  - Linked live **Chrome Web Store** and **Microsoft Edge Add-ons** pages across `README.md`, Web Studio, Release notes, and `privacy.html`.

### Fixed
- **Chrome/Edge Extension Multi-Tab Floating Toolbar & Stop Controller:**
  - Added `host_permissions`, `chrome.tabs.onActivated`, `chrome.tabs.onUpdated`, `SC_STUDIO_COUNTDOWN`, and `SC_STUDIO_OVERLAY_CMD` routing so selecting a tab in Chrome's Screen picker or switching tabs mid-recording immediately displays the synced floating toolbar (Draw, Highlight, Text, Privacy Blur, Pause, Mic, **Finish**) and controls Studio recording seamlessly.
- **First-Time Extension Microphone Permission Helper (`permissions.html`):**
  - Chrome MV3 offscreen documents cannot trigger browser mic prompts — ScreenCraft now opens a 1-time microphone approval window when needed so tab narration and VoiceFlow work immediately on first install.
- **Studio Live Audio Preview Parity:**
  - Studio preview now plays per-clip Volume (`0%–200%`), Punch-In Voiceovers with automatic `-75%` underlying track ducking, and looping Background Music live during playback (matching offline MP4/WebM export 1:1).
- **Platform-Standard macOS HIG / Material 3 UI Polish:**
  - Redesigned `WorkflowHeader`, `RecorderView`, `EditorView`, and `VoiceFlowStudio` headers to eliminate multi-line titlebar wrapping and button crowding, moving Capture quick tools (`VoiceFlow`, `Screenshot`, `Notes`, `HUD`) into a clean utility pill strip and making macOS permission alerts compact with a collapsible reset tip.

---

## [0.5.0] — 2026-12-24

### Added
- **VoiceFlow Dictation Studio, Custom Vocabulary Glossary & Local Insights:**
  - Dedicated **VoiceFlow** modal (`⌘⇧D` Desktop global shortcut, Recorder/Editor button, `⌘K` Command Palette) with a 9-bar reactive audio visualizer, continuous multi-language speech dictation, punctuation-safe filler word cleanup, auto-copy to clipboard, and 1-click **Send to Speaker Notes**.
  - **Custom Vocabulary & Brand Glossary** (`voiceFlowEngine.ts`): repairs split compound terms (`"screen craft"` → `ScreenCraft`, `"web codecs"` → `WebCodecs`), casing, and phonetic near-misses across **both VoiceFlow Dictation and Studio Video Captions (`Glossary` button in the `Script` tab)**.
  - **Live Narration-to-Script (`Live Captions On` toggle in Recorder):** transcribes narration live while recording video with timeline timestamps + Custom Glossary applied automatically so the **Script Cut Editor** is populated immediately upon Stop.
  - **Local-Only VoiceFlow Insights:** tracks words spoken, estimated time saved vs. 40 WPM typing, speaking pace (WPM), active daily streak, fillers cleaned, glossary fixes, 12-week contribution heatmap, and recent 25-item dictation history (100% on-device).
- **Chrome/Edge Extension In-Page VoiceFlow Pill (`content-voice-dictate.ts`):**
  - 1-click **VoiceFlow** button in the extension popup injects a non-focus-stealing Shadow-DOM floating mic pill on any webpage, cleans fillers + Custom Glossary, adapts spacing to cursor context, and inserts text directly into `<textarea>`, `<input>`, or `contenteditable` fields (with clipboard fail-safe).
- **MCP Server & CLI `apply_glossary` Tool:**
  - Added `apply_glossary` JSON-RPC tool and `node mcp/cli.mjs glossary <bundle.json> --terms ...` command for AI coding agent caption cleanup workflows.

---

## [0.4.0] — 2026-12-24

### Added
- **Script Cut Editor & On-Device Captions (`Script` Tab):**
  - Text-driven video cutting — click any word to seek, Shift+Click ranges & press `Delete` to slice video clips cleanly through a single shared source-time map (`syncPrimaryClipsWithDeletedIntervals`), double-click any word to fix spelling, and restore cuts losslessly at any time.
  - 1-click **Trim Fillers** (`um`, `uh`, `like`, etc.) and **Tighten Long Pauses** (`>650ms`) via local Web Audio PCM speech/silence detection (zero cloud uploads), plus cut-aligned **`.SRT` / `.VTT`** export & import and customizable burned-in **Word Highlight / Line Fade** captions (`Pill`, `Bold`, `Minimal`).
- **Optical Focus Lens, Device Bezels, 29 Wallpapers & Keystroke Keycaps:**
  - Floating circular **Optical Focus Lens** (`Camera | Lens | Hybrid`) with adjustable diameter so magnified text stays sharp without screen motion dizziness.
  - Vector **Device Frames** (`MacBook`, `Browser`, `iPhone`, `iPad`), 29 curated GPU-crisp wallpapers across 6 collections (`Solar`, `Aurora`, `Midnight`, `Neon`, `Pastel`, `Studio`), custom wallpaper image upload with Gaussian blur, and portable `.screencraft-preset.json` look save/load.
  - **On-Screen Keystroke Keycaps** (`⌘K`, `⌘S`, `Ctrl+C`, etc.) captured across Desktop & Extension while strictly excluding password/auth inputs.
  - **Smart Narrow-Format Cursor Auto-Pan** for `9:16`, `1:1`, and `4:5` portrait/square exports, plus **Click Liquid Swell**, **Cursor Motion Blur**, and synthesized **Tactile Click Sound FX**.
- **Voice Mastering, Punch-In Voiceover, Looping Background Music & Camera Layouts (`Media` Tab):**
  - Local Web Audio mastering chain (85 Hz HPF, soft noise gate, 6.5 kHz sibilance de-esser, broadcast compressor + `-14 LUFS` loudness normalizer & brickwall limiter), per-clip `0%–200%` audio gain, `0.25×–8×` clip speed, punch-in voiceover recording with auto-ducking, seamless looping background music, and **Webcam Layouts** (`PiP`, `Split-Screen`, `Fullscreen`, `Hidden`, timeline keyframes & edge portrait blur).
- **1-Click Screenshot & Markup Studio, `⌘K` Command Palette, Filmstrip Thumbnails & Target File-Size Export:**
  - Capture or paste (`⌘V`) screenshots across Desktop (`⌘⇧6`), Web Studio, and Chrome/Edge Extension → annotate with Arrow/Box/Circle/Highlight/Pen/Text/Blur + Studio wallpapers → **`⌘C` Copy PNG** or **`⌘S` Save PNG**.
  - Global **`⌘K` Command Palette**, keyboard-first shortcuts (`C`/`S` split, `Z` zoom, `X` ripple-delete, `⌘E` export), timeline clip filmstrip thumbnails, and **`< 10 MB (GitHub)` / `< 20 MB (Slack)`** target file-size auto-budgeting for MP4/WebM/GIF.
- **Dual-Backdrop Desktop Stage, Speaker Notes & Crash-Safe Recording Recovery:**
  - Switch Desktop HUD between **`Live (1)`** and **`Board (2)`** blank presentation board (independent undo stacks), toggle **Speaker Notes** hidden from desktop capture, and recover interrupted recordings automatically via IndexedDB chunk persistence + low-storage warning.
- **AI Agent MCP Server & CLI (`mcp/screencraft-mcp.mjs`, `mcp/cli.mjs`):**
  - Stdio JSON-RPC 2.0 MCP server & CLI exposing `list_projects`, `inspect_bundle`, `auto_zoom_bundle`, `edit_transcript_cuts`, `export_subtitles`, and `apply_studio_look`.

---

## [0.3.1] — 2026-12-23

### Changed
- **Chrome Web Store Policy Compliance (`Red Nickel`):**
  - Removed promotional badges and keywords (`100% Free`, `Free`) from `extension/manifest.json` (`ScreenCraft — Auto-Zoom Screen Recorder`), extension popup pill (`Local · MP4 & GIF`), Studio Export Modal (`Local · No Watermark`), demo project card, Recorder view, `extension/STORE_LISTING.md`, and all Chrome Web Store visual assets (`1280×800` screenshots and `440×280` promo tile, exported as 24-bit RGB PNG without alpha).

---

## [0.3.0] — 2026-12-23

### Added
- **Complete Live & Post-Edit Annotation Suite (Web Studio, Desktop App & Chrome/Edge Extension):**
  - 1-click **Highlighter**, Freehand **Pen**, Auto-Fade **Laser**, **Arrow**, **Box**, **Circle / Oval**, inline **Text Callouts** (with `✓`/`✕` controls and host-page shortcut isolation), and **Eraser** in 6 colors and 3 stroke widths (`S / M / L`) with full snapshot-based **Undo / Redo**.
  - Non-destructive canvas annotations & **Privacy Blur** rectangles directly in the Studio Editor (`EditorView` + `Draw` Inspector tab) that stay locked to Auto-Zoom camera glides and bake cleanly into MP4, WebM, and GIF exports.
- **1-Click Zero-Tab-Switch Tab Capture (Chrome / Edge MV3 Extension):**
  - Uses `chrome.tabCapture` + MV3 `offscreen` recorder + local IndexedDB handoff so tab recordings start with an on-page 3-2-1 countdown and open straight into Studio when finished.
  - Isolated Shadow-DOM frosted-glass floating dock with **1-Click Live DOM Privacy Blur** (auto-restores all elements on stop), readable **Cursor FX** (`Ripples / Halo / Spotlight / Off`), live **Webcam Bubble** controls (`Circle/Rounded`, `Mirror`, `S/M/L`), Push-to-Talk (`Alt`), and Auto-Hide.
- **Cursor Highlight Halo & Cursor Spotlight in Studio Editor:**
  - Toggleable **Highlight Cursor Halo** (6 colors) and **Cursor Spotlight** vignette in the `Cursor` Inspector, rendered live at 60 FPS and exported cleanly.
- **Live Desktop Overlay Drawing (macOS / Windows / Linux):**
  - Click **Highlight** or **Draw** on the floating Electron recording pill to annotate or spotlight directly over any desktop app (`Esc` returns to compact pill mode).
- **1-Click Client-Side Animated GIF Export (`gifenc`):**
  - Export compact `480p` / `720p` (`12` / `15 FPS`) animated GIFs alongside H.264 MP4 and VP9 WebM with zero uploads.
- **Camera-Only Capture Mode & Mic/Camera Device Pickers:**
  - Added `Camera` capture mode and microphone/camera device pickers across Extension Popup (`This Tab | Screen | Camera`) and Studio Recorder (`Display | Window | Custom Area | Camera`).

### Fixed
- **Shadow-DOM Text Tool Typing Isolation:** Prevented tool hotkeys and host-page shortcuts (e.g., Gmail/Notion) from closing or hijacking the floating text input while typing.
- **Clean Exit & Microphone Hardware Release:**
  - Closing the Desktop App window now cleanly exits ScreenCraft, removing the tray icon, shortcuts, telemetry hooks, and releasing microphone/camera immediately.
  - Studio Recorder no longer opens the OS microphone silently on initial page load and releases all media tracks on `pagehide`, `beforeunload`, and background tab hide.
  - Chrome/Edge Extension persists active recording state in `chrome.storage.session`, monitors tab lifecycle with a 10s heartbeat, re-attaches the dock on page navigation, shows a Stop Recording button in the popup while active, and forcefully closes the offscreen document & mic if the tab or browser closes.
- **Duplicate Webcam Bubble Race Condition:** Added a singleton cancellation token so overlapping countdown and recording startup never spawn duplicate webcam bubbles, and prevented clicking the popup `Camera` tab from forcing `Camera Bubble` on for tab recordings.
- **Branding Migration:** Migrated all repository, GitHub Pages, privacy policy, and store listing URLs cleanly to `toolcraft-labs/screencraft`.

---

## [0.1.0] — 2026-12-21

### Added
- Initial open-source release of **ScreenCraft** for macOS (Apple Silicon & Intel), Windows, Linux, Chrome/Edge Extension (MV3), and zero-install Web Studio.
- 60 Hz click & dwell **Auto-Zoom** (`uiohook-napi` on desktop + DOM telemetry in extension), spring cursor smoothing, and radial click ripples.
- **Magnetic Multi-Clip Timeline** with Split (`S`), drag-and-drop reorder, external MP4/WebM/MOV clip appending, trim handles, per-clip speed & mute, and **Framed Studio Slides**.
- Transparent OS **Custom Area** marquee dragger and floating recording HUD.
- Hardware-accelerated local **4K / 1080p 60 FPS H.264 MP4 & VP9 WebM** export via Mediabunny + WebCodecs.
- Bottom-up macOS ad-hoc code signing and `/Applications` install-location guard for smooth macOS Screen Recording & Accessibility TCC permissions.
