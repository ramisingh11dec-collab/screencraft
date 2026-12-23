# Changelog

All notable changes to **ScreenCraft** are documented in this file.
This project follows [Semantic Versioning](https://semver.org/).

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
