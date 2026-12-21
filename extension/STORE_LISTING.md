# ScreenCraft — Chrome Web Store & Microsoft Edge Add-ons Submission Kit

Use the exact copy, URLs, and assets below to publish **ScreenCraft** to BOTH stores:
- **Chrome Web Store:** https://chrome.google.com/webstore/devconsole ($5 one-time fee ≈ ₹430–₹450)
- **Microsoft Edge Add-ons:** https://partner.microsoft.com/en-us/dashboard/microsoftedge/overview (**$0 FREE**)

---

## 1. Upload Package & Visual Assets

- **Extension ZIP (same file for Chrome & Edge):**
  `release/ScreenCraft-Chrome-Edge-Extension-v0.1.0.zip`
- **Screenshots (`1280×800`, upload all 3):**
  - `release/store-assets/screenshot-1-autozoom.png`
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

**Summary / Short Description (128 chars, ≤ 132 limit):**
`Free auto-zoom screen recorder & multi-clip editor with studio backdrops, framed slides, and local 4K MP4 export — no watermark.`

**Category:**
`Productivity` (or `Workflow & Planning`)

**Language:**
`English`

**Detailed Description (copy-paste):**
```text
Record crisp product demos, tutorials, and bug walkthroughs with automatic smooth zoom — 100% free, zero watermarks, zero time limits, and 100% offline.

ScreenCraft brings Screen Studio-style auto-zoom and a magnetic multi-clip video editor straight into Chrome and Edge. Everything runs locally on your machine using hardware-accelerated WebCodecs, with zero uploads and zero accounts required.

KEY FEATURES
• Automatic Click Auto-Zoom: Captures your DOM clicks at 60 Hz inside the recorded tab and automatically generates smooth 2.0× zoom glides and cursor ripples — fully editable after recording.
• Studio Backdrops & Framing: Instantly wrap your recording in polished gradients (Solar Ember, Studio Cyan, Violet Dusk, Brushed Carbon) with rounded window frames and shadows.
• Magnetic Multi-Clip Timeline: Split clips (S), drag-and-drop reorder, append external MP4/WebM clips, trim edges, and adjust per-clip playback speed or mute.
• Framed Studio Slides: Insert Title, Chapter, or Clean slides that automatically match your recording's backdrop and rounded card aesthetic.
• Fast Local 1080p & 4K MP4 Export: Powered by WebCodecs + Mediabunny — exports crisp 60 FPS H.264 MP4 or VP9 WebM directly to disk with zero watermarks and zero server wait times.
• Built-in Interactive Demo & MP4 Drop-In: Drop any existing MP4/WebM video into ScreenCraft to add backdrops, zooms, splits, and slides instantly.

100% PRIVATE & OPEN SOURCE (MIT)
• No account or login required
• Zero cloud uploads — video never leaves your device
• Zero analytics or tracking scripts
• Full open-source code: https://github.com/ramisingh11dec-collab/screencraft

Want OS-wide auto-zoom across desktop apps like VS Code, Figma, and Terminal? Download the free companion Desktop App (macOS, Windows, Linux) directly from GitHub Releases.
```

---

## 3. Required Privacy & Permission Justifications (Chrome Web Store Review Form)

- **Homepage URL:**
  `https://ramisingh11dec-collab.github.io/screencraft/`
- **Support URL:**
  `https://github.com/ramisingh11dec-collab/screencraft/issues`
- **Privacy Policy URL (Live):**
  `https://ramisingh11dec-collab.github.io/screencraft/privacy.html`

- **Single Purpose Description:**
  `ScreenCraft records browser tabs or screens locally, tracks user click coordinates on the active tab during recording to generate automatic smooth zoom effects, and exports edited MP4/WebM videos locally on the user's device.`

- **Permission Justifications:**
  - **`activeTab`**: `Used only when the user explicitly clicks the ScreenCraft toolbar button to start recording the current tab, granting temporary access to inject the click-coordinate tracker for automatic zoom.`
  - **`scripting`**: `Used to inject a lightweight read-only pointer/click listener (content-telemetry.js) into the active tab solely during an active recording session so ScreenCraft can cluster clicks into editable auto-zoom blocks.`
  - **`storage`**: `Used exclusively to persist the user's local recorder preferences (microphone, tab audio, and countdown toggles) in chrome.storage.local.`
  - **`tabs`**: `Used to open the local ScreenCraft Studio editor page (index.html), read the active tab's title/URL to display in the popup, and switch focus cleanly when recording starts and stops.`
  - **Remote code (`Are you using remote code?`)**: Select **No, I am not using remote code.**
  - **Data Usage disclosures**: Check **None — this extension does not collect or transmit any user data.**
