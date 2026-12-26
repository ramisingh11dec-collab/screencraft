# ScreenCraft — Chrome Web Store & Microsoft Edge Add-ons Submission Kit

Use the exact copy, URLs, and assets below to publish & update **ScreenCraft** on BOTH live stores:
- **Chrome Web Store (Live):** https://chromewebstore.google.com/detail/screencraft-%E2%80%94-auto-zoom-s/oaiailmbikpgncjjciikhebnmobbogbc
- **Microsoft Edge Add-ons (Live):** https://microsoftedge.microsoft.com/addons/detail/screencraft-%E2%80%94-free-autoz/ciincajpoacbahhonjgmejdjdodalkmb
- **Chrome Developer Console:** https://chrome.google.com/webstore/devconsole
- **Edge Partner Center:** https://partner.microsoft.com/en-us/dashboard/microsoftedge/overview

---

## 1. Upload Package & Visual Assets

- **Extension ZIP (same file for Chrome & Edge):**
  `release/ScreenCraft-Chrome-Edge-Extension-v0.5.1.zip`
- **Screenshots (`1280×800`, upload all 4):**
  - `release/store-assets/screenshot-1-autozoom.png`
  - `release/store-assets/screenshot-4-overlay.png`
  - `release/store-assets/screenshot-2-timeline.png`
  - `release/store-assets/screenshot-3-export.png`
- **Small Promo Tile (`440×280`):**
  - `release/store-assets/promo-tile-440x280.png`
- **Store Icon (`128×128` for Chrome / `300×300` for Edge):**
  - `release/store-assets/store-icon-128x128.png` (or `extension/icons/icon-128.png`)
  - `release/store-assets/edge-logo-300x300.png`

---

## 2. Store Listing Copy (SEO / ASO Optimized)

**Name (39 chars, ≤ 45 / 75 limit — Chrome Web Store Red Nickel compliant):**
`ScreenCraft — Auto-Zoom Screen Recorder`

**Summary / Short Description (124 chars, ≤ 132 limit):**
`Auto-zoom screen recorder & video editor with live highlight, draw, text, privacy blur, spotlight & local 4K MP4/GIF export.`

**Category:**
`Workflow & Planning` (or `Productivity`)

**Language:**
`English`

**Detailed Description (copy-paste — Chrome Web Store policy compliant):**
```text
Record crisp product demos, tutorials, and bug walkthroughs with 1-click tab recording, live highlighting & annotations, 1-click privacy blur, and automatic smooth zoom — no watermarks, no time limits, and fully local processing.

ScreenCraft combines an in-page floating recording toolkit with an auto-zoom & magnetic multi-clip video editor straight inside Chrome and Edge. Everything runs locally on your machine using hardware-accelerated WebCodecs — no uploads and no accounts required.

KEY FEATURES
• 1-Click Tab, Screen, Camera & Instant Screenshot Markup: Record your current tab in 1 click with an on-page 3-2-1 countdown and a draggable frosted-glass control dock (Pause, Resume, Restart, Discard, Finish, Mic Mute, Push-to-Talk via Alt, and Auto-Hide), or capture a styled screenshot with arrows, blur, and Studio wallpapers straight to clipboard.
• VoiceFlow In-Page Dictation & Custom Vocabulary Glossary: Speak prompts, replies, and scripts straight into any webpage text field via a floating non-intrusive mic pill — automatically strips spoken fillers ("um", "uh"), repairs technical & brand jargon from your Custom Glossary, and keeps a clipboard safety copy.
• Script Cut Editor & Synchronized Captions: Record with Live Captions or transcribe locally, trim filler words and pauses directly from your script, fix brand names in 1 click with your Glossary, burn in animated word-highlight captions, and export cut-aligned SRT/VTT subtitles locally.
• Live Highlighting, Drawing & Text Callouts: Annotate live webpages while recording using Highlighter, Pen, Auto-Fade Laser Pointer, Arrow, Box, Circle/Oval, Text Callouts, and Eraser in 6 colors & 3 stroke sizes with Undo, Redo & Clear — plus non-destructive canvas annotations right inside the Studio Editor.
• 1-Click Live Privacy Blur: Hover and click any sensitive element on a webpage (emails, API keys, billing numbers, names) to blur it live while scrolling — automatically restored when recording stops. Also add permanent blur boxes in the Studio Editor.
• Auto-Zoom, Optical Focus Lens, Keystroke Keycaps & Cursor FX: Captures clicks & shortcuts at 60 Hz (strictly ignoring password fields) to generate smooth 2.0× zoom glides or floating Focus Lens magnification, floating keycap badges, Click Ripples, Liquid Swell, Highlight Halo, and Focus Spotlight.
• Studio Wallpapers, Device Bezels & Magnetic Multi-Clip Timeline: Choose from 29 procedural wallpapers or upload your own, wrap clips in MacBook/Browser/iPhone/iPad bezels, export 16:9/9:16/1:1/4:5 with smart cursor auto-pan, split clips (S/C), reorder, append MP4/WebM clips, and insert framed Title/Chapter slides.
• Local 4K MP4, WebM & Animated GIF Export + Voice Mastering: Powered by WebCodecs + Mediabunny — export 60 FPS H.264 MP4, VP9 WebM, or compact Animated GIFs with optional <10 MB / <20 MB file-size budgeting and local broadcast voice cleanup.

LOCAL PRIVACY & OPEN SOURCE (MIT)
• No account or login required
• Zero cloud uploads — video never leaves your device
• Zero analytics or tracking scripts
• Open-source repository: https://github.com/toolcraft-labs/screencraft

Need OS-wide auto-zoom & live desktop drawing across apps like VS Code, Figma, and Terminal? Download the companion Desktop App (macOS, Windows, Linux) from GitHub Releases.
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
  - **`tabs`**: `Used to read the active tab's title/URL for display in the popup, track tab switches during Screen recording so the floating toolbar follows the user to the tab they are recording, and open the local ScreenCraft Studio editor tab (index.html) when a recording completes.`
  - **`host_permissions` (`http://*/*`, `https://*/*`)**: `Required so that when a user selects a specific webpage tab in Chrome's Screen/Tab picker or navigates/switches between tabs during an active recording, ScreenCraft can inject and keep the floating recording controls (Pause, Finish, Highlight, Draw, Draggable Text, Privacy Blur) and click auto-zoom telemetry visible on the active webpage tab. Zero scripts run when not actively recording or dictating.`
  - **Remote code (`Are you using remote code?`)**: Select **No, I am not using remote code.** (All JS and ONNX Runtime WASM binaries are bundled locally inside the extension package.)
  - **Data Usage disclosures**: Check **None — this extension does not collect or transmit any user data.**
