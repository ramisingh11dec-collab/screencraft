# ScreenCraft — Chrome Web Store & Microsoft Edge Add-ons Submission Kit

Use the exact copy, URLs, and assets below to publish **ScreenCraft** to BOTH stores:
- **Chrome Web Store:** https://chrome.google.com/webstore/devconsole ($5 one-time fee ≈ ₹430–₹450)
- **Microsoft Edge Add-ons:** https://partner.microsoft.com/en-us/dashboard/microsoftedge/overview (**$0 FREE**)

---

## 1. Upload Package & Visual Assets

- **Extension ZIP (same file for Chrome & Edge):**
  `release/ScreenCraft-Chrome-Edge-Extension-v0.3.0.zip`
- **Screenshots (`1280×800`, upload all 4):**
  - `release/store-assets/screenshot-1-autozoom.png`
  - `release/store-assets/screenshot-4-overlay.png`
  - `release/store-assets/screenshot-2-timeline.png`
  - `release/store-assets/screenshot-3-export.png`
- **Small Promo Tile (`440×280`):**
  - `release/store-assets/promo-tile-440x280.png`
- **Store Icon (`128×128` for Chrome / `300×300` for Edge):**
  - `extension/icons/icon-128.png`
  - `release/store-assets/edge-logo-300x300.png`

---

## 2. Store Listing Copy (SEO / ASO Optimized)

**Name (44 chars, ≤ 45 / 75 limit):**
`ScreenCraft — Free Auto-Zoom Screen Recorder`

**Summary / Short Description (125 chars, ≤ 132 limit):**
`Free auto-zoom screen recorder & editor with live highlight, draw, text, privacy blur, spotlight & local 4K MP4/GIF export.`

**Category:**
`Productivity` (or `Workflow & Planning`)

**Language:**
`English`

**Detailed Description (copy-paste):**
```text
Record crisp product demos, tutorials, and bug walkthroughs with 1-click tab recording, live annotations, 1-click privacy blur, and automatic smooth zoom — 100% free, zero watermarks, zero time limits, and 100% offline.

ScreenCraft combines Screenity-grade in-page recording controls with a Screen Studio-style auto-zoom & magnetic multi-clip video editor straight inside Chrome and Edge. Everything runs locally on your machine using hardware-accelerated WebCodecs — zero uploads and zero accounts required.

KEY FEATURES
• 1-Click Zero-Tab-Switch Tab Capture: Start recording directly on your current page with an on-page 3-2-1 countdown and a sleek draggable frosted-glass control dock (Pause, Resume, Restart, Discard, Finish, Mic Mute, Push-to-Talk via Alt, and Auto-Hide).
• Live In-Page Highlighting, Drawing & Text Callouts: Annotate live webpages while recording using Highlighter, Pen, Auto-Fade Laser Pointer, Arrow, Box, Circle/Oval, Text Callouts, and Eraser in 6 colors & 3 stroke sizes with Undo, Redo & Clear — plus non-destructive canvas annotations & Privacy Blur right inside the post-recording Studio Editor.
• 1-Click Live Privacy Blur: Hover and click any sensitive element on a webpage (emails, API keys, billing numbers, names) to blur it live while scrolling — automatically restored when recording stops.
• Live Cursor FX & Interactive Webcam Bubble: Cycle between Click Ripples, Highlight Halo, and Focus Spotlight vignette (both live and in Studio Editor!), plus Camera-Only mode and a draggable Webcam Bubble with Circle/Rounded shape, Mirror flip & Size controls.
• Automatic Click Auto-Zoom: Captures your DOM clicks at 60 Hz during recording and automatically generates smooth 2.0× zoom glides — fully editable after recording.
• Studio Backdrops, Magnetic Multi-Clip Timeline & Slides: Wrap recordings in polished gradients with rounded frames, split clips (S), drag-and-drop reorder, append MP4/WebM clips, and insert framed Title/Chapter slides.
• Local 4K MP4, WebM & Animated GIF Export: Powered by WebCodecs + Mediabunny — export crisp 60 FPS H.264 MP4, VP9 WebM, or compact Animated GIFs for GitHub PRs, Slack, and Notion with zero watermarks.

100% PRIVATE & OPEN SOURCE (MIT)
• No account or login required
• Zero cloud uploads — video never leaves your device
• Zero analytics or tracking scripts
• Full open-source code: https://github.com/toolcraft-labs/screencraft

Want OS-wide auto-zoom across desktop apps like VS Code, Figma, and Terminal? Download the free companion Desktop App (macOS, Windows, Linux) directly from GitHub Releases.
```

---

## 3. Required Privacy & Permission Justifications (Chrome Web Store & Edge Partner Center Forms)

- **Homepage URL:**
  `https://toolcraft-labs.github.io/screencraft/`
- **Support URL:**
  `https://github.com/toolcraft-labs/screencraft/issues`
- **Privacy Policy URL (Live):**
  `https://toolcraft-labs.github.io/screencraft/privacy.html`

- **Single Purpose Description:**
  `ScreenCraft records browser tabs or screens locally with an in-page floating toolbar (live drawing, 1-click privacy blur, cursor spotlight, and automatic click zoom), edits recordings in a local Studio, and exports MP4, WebM, or Animated GIF files directly on the user's device.`

- **Permission Justifications:**
  - **`activeTab`**: `Used only when the user explicitly clicks the ScreenCraft toolbar button to start recording the current tab, granting temporary access to capture that tab and display the in-page floating recording toolbar.`
  - **`tabCapture`**: `Used solely when the user clicks Start Recording in the popup to obtain a local MediaStream of the active browser tab (with optional tab audio), enabling smooth 1-click tab recording without switching tabs.`
  - **`offscreen`**: `Used to host a temporary local MV3 offscreen document (offscreen.html) that runs MediaRecorder and mixes optional microphone + tab audio locally while the popup is closed during an active tab recording. Closed immediately when recording stops.`
  - **`scripting`**: `Used to inject the isolated Shadow-DOM in-page recording toolbar (content-studio-overlay.js) and click-coordinate auto-zoom tracker solely into the active tab during recording so users can draw, blur sensitive elements, use cursor spotlight, and capture auto-zoom clicks. Everything is removed immediately when recording stops.`
  - **`storage`**: `Used exclusively to persist the user's local recorder preferences (microphone device, tab audio, camera bubble, countdown, and Push-to-Talk toggles) in chrome.storage.local.`
  - **`tabs`**: `Used to read the active tab's title/URL for display in the popup and to open the local ScreenCraft Studio editor tab (index.html) when a recording completes.`
  - **Remote code (`Are you using remote code?`)**: Select **No, I am not using remote code.**
  - **Data Usage disclosures**: Check **None — this extension does not collect or transmit any user data.**
