<div align="center">

# ScreenCraft

**Local-first auto-zoom screen recorder, script-cut video editor, VoiceFlow dictation & live annotation studio — for every OS and browser.**

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/screencraft-%E2%80%94-auto-zoom-s/oaiailmbikpgncjjciikhebnmobbogbc)
[![Microsoft Edge Add-ons](https://img.shields.io/badge/Edge_Add--ons-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/screencraft-%E2%80%94-free-autoz/ciincajpoacbahhonjgmejdjdodalkmb)
[![Launch Web Studio](https://img.shields.io/badge/Web_Studio-ff5e3a?style=for-the-badge&logo=vercel&logoColor=white)](https://toolcraft-labs.github.io/screencraft/)
[![Download Desktop](https://img.shields.io/badge/Desktop_App-111319?style=for-the-badge&logo=github&logoColor=white)](https://github.com/toolcraft-labs/screencraft/releases/latest)

[![Latest Release](https://img.shields.io/github/v/release/toolcraft-labs/screencraft?style=flat-square&color=ff5e3a&label=release)](https://github.com/toolcraft-labs/screencraft/releases/latest)
[![CI Status](https://img.shields.io/github/actions/workflow/status/toolcraft-labs/screencraft/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/toolcraft-labs/screencraft/actions/workflows/ci.yml)
[![GitHub Stars](https://img.shields.io/github/stars/toolcraft-labs/screencraft?style=flat-square&color=fbbf24)](https://github.com/toolcraft-labs/screencraft/stargazers)
[![MIT License](https://img.shields.io/badge/license-MIT-14f195?style=flat-square)](./LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-macOS_%7C_Windows_%7C_Linux_%7C_Chrome_%7C_Edge_%7C_Web-1c1f29?style=flat-square)](#where-screencraft-runs)

<br/>

[![ScreenCraft Auto-Zoom, Script Cut Editor, Focus Lens & VoiceFlow Studio](./docs/demo.gif)](https://toolcraft-labs.github.io/screencraft/)

**[Install on Chrome Web Store](https://chromewebstore.google.com/detail/screencraft-%E2%80%94-auto-zoom-s/oaiailmbikpgncjjciikhebnmobbogbc)** · **[Install on Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/screencraft-%E2%80%94-free-autoz/ciincajpoacbahhonjgmejdjdodalkmb)** · **[Launch Browser Studio](https://toolcraft-labs.github.io/screencraft/)** · **[Desktop Releases (macOS · Windows · Linux)](https://github.com/toolcraft-labs/screencraft/releases/latest)** · **[1080p60 Demo MP4](https://github.com/toolcraft-labs/screencraft/releases/download/v0.5.1/ScreenCraft-Launch-Demo-1080p60.mp4)** · **[Changelog](./CHANGELOG.md)**

</div>

---

## At a Glance

| Pillar | What ScreenCraft Delivers |
| --- | --- |
| **Zero Lock-In** | **MIT open source** across **macOS (Apple Silicon & Intel)**, **Windows**, **Linux**, **zero-install Browser Studio**, and **Chrome/Edge MV3 Extension** |
| **VoiceFlow & Script Cut** | Speak prompts/scripts anywhere (`⌘⇧D` / extension pill), repair brand jargon via **Custom Glossary**, and cut video clips directly from your transcript |
| **Cinema Motion** | 60 Hz click & dwell **Auto-Zoom**, floating **Optical Focus Lens**, password-safe **Keystroke Keycaps**, **29 GPU wallpapers**, and **MacBook / App / iPhone / iPad** bezels |
| **Live Stage & Privacy** | Live Highlighter, Pen, Laser, Arrow, Box, Circle, Text, **scroll-tracking DOM Privacy Blur**, **Live / Board** desktop stage, and **`⌘⇧6` Screenshot Markup** |
| **Hardware Export & MCP** | Local **4K 60 FPS H.264 MP4**, **VP9 WebM**, and **Animated GIF** via WebCodecs + Mediabunny, **`<10 MB` / `<20 MB`** size budgeting, **-14 LUFS Voice Mastering**, and a **stdio MCP Server & CLI** |

---

## Built for Makers, Educators, and Engineering Teams

ScreenCraft is an open-source, local-first video and screenshot production studio that turns raw captures into studio-lit stories in minutes — with **zero watermarks, zero accounts, zero cloud rendering queues, and zero paywalls**.

Unlike OS-locked tools that restrict you to one machine, the exact same ScreenCraft engine runs across **macOS (Apple Silicon & Intel)**, **Windows**, **Linux**, a **zero-install Browser Studio**, a **Manifest V3 Chrome/Edge Extension**, and an **AI Agent MCP Server & CLI**.

---

## Studio Capabilities (`v0.5.1`)

### 1. VoiceFlow Dictation, Custom Vocabulary Glossary & Live Narration Captions
- **Speak prompts, scripts & notes anywhere (`⌘⇧D` Desktop / 1-click Extension pill):** Open VoiceFlow to dictate long AI prompts, PR descriptions, emails, or speaker notes using a reactive 9-bar audio pill with multi-language support — text is cleaned and copied/inserted right into your active input field (ChatGPT, Claude, GitHub, Gmail, Slack, VS Code) while keeping the mic closed whenever idle.
- **Custom Vocabulary & Brand Glossary:** Save product names, APIs, frameworks, and teammate names once (`ScreenCraft`, `WebCodecs`, `Mediabunny`, `TypeScript`, etc.) — ScreenCraft's phonetic and compound rewriter automatically repairs split/misheard jargon across **both VoiceFlow Dictation and Studio Video Captions**.
- **Live Captions during screen recording:** Flip **Live Captions On** in the Recorder dock to transcribe your narration in real time with timestamps and glossary repair — the moment you hit Stop, the **Script Cut Editor** is already populated with zero wait.
- **Local-only productivity insights:** Track words spoken, time saved vs. 40 WPM typing, speaking pace (WPM), active streak, fillers stripped, glossary fixes, a 12-week heatmap, and recent dictation history — stored strictly on-device.

### 2. Text-Driven Script Cut Editor & Burn-In Captions
- **Trim video straight from your script:** Click any spoken word to jump the playhead, Shift+Click phrases and hit `Delete` to slice out unwanted takes, double-click any word to fix spelling, and restore edits losslessly at any time.
- **Instant cadence cleanup:** Strip filler words (`um`, `uh`, `like`) and tighten dead air (`>650 ms` pauses) in a single click via on-device Web Audio analysis.
- **Single-clock subtitle sync:** Every zoom, keycap, and caption tracks original source time through one unified timeline map — exported **`.SRT`** and **`.VTT`** files remain frame-accurate even after cuts, clip reordering, speed ramps, and inserted title slides.
- **Animated burn-in typography:** Choose **Word Highlight** or **Line Fade** captions across `Pill`, `Bold`, and `Minimal` styles with customizable accent colors and placement.

### 3. Motion Choreography: 60 Hz Auto-Zoom, Focus Lens & Keycaps
- **Click & dwell camera glides:** Records pointer coordinates at 60 Hz (`uiohook-napi` on desktop, DOM telemetry in Chrome/Edge) and automatically builds smooth cubic-eased zoom sequences with edge clamping so black borders never appear.
- **Optical Focus Lens:** Switch between full-canvas **Camera Zoom**, a floating circular **Focus Lens** magnifier (keeps the full layout calm while enlarging dense UI text), or **Hybrid** mode.
- **On-screen shortcut keycaps:** Renders crisp floating key badges (`⌘K`, `⌘↵`, `Ctrl+C`) captured from live shortcuts while automatically ignoring password and auth fields.
- **Tactile cursor polish:** Spring-smoothed pointer motion, **Click Liquid Swell**, **Radial Click Ripples**, **Cursor Highlight Halo**, **Focus Spotlight**, **Motion Blur**, and optional synthesized mechanical **Click Sound FX**.

### 4. Live Canvas Annotations, 1-Click Privacy Blur & Chalkboard Stage
- **Annotate while you record (Extension & Desktop) or non-destructively in Studio:** Highlighter, Freehand Pen, Auto-Fade Laser, Arrow, Box, Circle, inline Text Callouts, and Eraser across 6 colors and 3 stroke weights with full Undo/Redo.
- **Scroll-locked DOM Privacy Blur:** In Chrome/Edge, click any sensitive webpage element (API keys, billing details, customer emails) to mask it live as you scroll — restored automatically when capture ends. Add permanent zoom-locked blur regions in Studio too.
- **Dual-backdrop Desktop Stage:** Flip the floating Desktop HUD between **`Live (1)`** (draw over active apps) and **`Board (2)`** (clean dark chalkboard with its own independent undo history) during calls or walkthroughs, alongside a capture-hidden **Speaker Notes** prompter.

### 5. Visual Staging: 29 Wallpapers, Device Bezels & Magnetic Multi-Clip Timeline
- **29 procedural GPU-crisp wallpapers** organized into 6 collections (`Solar`, `Aurora`, `Midnight`, `Neon`, `Pastel`, `Studio`), plus **custom image uploads** with Gaussian blur and portable **`.screencraft-preset.json`** look sharing.
- **Vector hardware frames:** Snap any recording into clean **MacBook**, **App/Browser**, **iPhone**, or **iPad** bezels with dynamic shadows and specular glass borders.
- **Smart vertical/square framing:** Export **`16:9`**, **`9:16`**, **`1:1`**, **`4:5`**, or **`4:3`** from one recording — narrow layouts automatically pan to keep your cursor centered.
- **Magnetic multi-clip timeline:** Visual clip filmstrip thumbnails, Split (`S`/`C`), Duplicate, drag-and-drop reorder, trim handles, per-clip speed (`0.25×`–`8×`) & gain (`0%`–`200%`), external MP4/WebM/MOV clip appending, Framed Studio Slides, and **`⌘K` Command Palette**.

### 6. Local Voice Mastering, Screenshot Markup & Size-Budget Exports
- **Studio audio mastering:** Local Web Audio cleanup chain (85 Hz rumble filter, soft noise gate, sibilance de-esser, `-14 LUFS` leveler + brickwall limiter), **Punch-In Voiceover** recording with automatic audio ducking, **Looping Background Music**, and animated **Webcam Layouts** (`PiP`, `Split`, `Full`, `Hidden`).
- **Instant Screenshot & Markup Studio (`⌘⇧6` Desktop / 1-click Extension):** Capture, open, or paste (`⌘V`) any screenshot, add arrows/boxes/highlights/text/blur over a Studio wallpaper, then **`⌘C` Copy PNG** or **`⌘S` Save PNG**.
- **Hardware-accelerated local export:** WebCodecs + Mediabunny pipeline outputting up to **4K 60 FPS H.264 MP4**, **VP9 WebM**, or client-side **Animated GIF** (`gifenc`) — with **File Size Target** budgeting (`< 10 MB` for GitHub/Discord, `< 20 MB` for Slack) and crash-safe IndexedDB chunk recovery.

### 7. Built for AI Coding Agents (MCP Server & CLI)
Automate demo inspection, click auto-zoom, filler/pause script cutting, Custom Glossary spelling repair, subtitle export, and studio styling straight from Claude Code, Cursor, Codex, Antigravity, or CI scripts:

```bash
# Inspect any exported ScreenCraft project bundle
node mcp/cli.mjs inspect demo-bundle.json

# Strip fillers & pauses, repair technical brand names, and emit cut-aligned subtitles
node mcp/cli.mjs cut-doc demo-bundle.json --fillers --pauses
node mcp/cli.mjs glossary demo-bundle.json --terms ScreenCraft,WebCodecs,Mediabunny
node mcp/cli.mjs subtitles demo-bundle.json --format srt --out demo.srt

# Apply MacBook bezel + Focus Lens + vertical framing
node mcp/cli.mjs look demo-bundle.json --frame macbook --zoom loupe --aspect 9:16

# Start the stdio JSON-RPC 2.0 MCP Server
npm run mcp
```

---

## Where ScreenCraft Runs

| Surface | Best For | Access |
| --- | --- | --- |
| **Browser Studio** | Zero-install recording, editing, captions & MP4/GIF export | [toolcraft-labs.github.io/screencraft](https://toolcraft-labs.github.io/screencraft/) |
| **Chrome / Edge Extension (MV3)** | 1-click tab/screen capture, multi-tab floating toolbar, draggable text, live DOM Privacy Blur & VoiceFlow pill | [Chrome Web Store](https://chromewebstore.google.com/detail/screencraft-%E2%80%94-auto-zoom-s/oaiailmbikpgncjjciikhebnmobbogbc) · [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/screencraft-%E2%80%94-free-autoz/ciincajpoacbahhonjgmejdjdodalkmb) · [Privacy Policy](https://toolcraft-labs.github.io/screencraft/privacy.html) |
| **Native Desktop App** | OS-wide 60 Hz click & shortcut capture, live desktop annotation/whiteboard, custom area marquee, `⌘⇧6` screenshot studio | [Latest GitHub Releases](https://github.com/toolcraft-labs/screencraft/releases/latest) (macOS arm64/x64, Windows, Linux) |
| **MCP Server & CLI** | Headless project automation & AI coding agent workflows | `npm run mcp` / `node mcp/cli.mjs` |

### First-Launch Note for Community Desktop Builds
Community desktop binaries are open-source and ad-hoc signed:
- **macOS:** Drag **ScreenCraft.app** from the `.dmg` into **/Applications**, then **Right-click → Open** once. Enable **Screen Recording** and **Accessibility** under *System Settings → Privacy & Security* and relaunch. *(When upgrading a local build, remove the old entry with `−` and re-add `/Applications/ScreenCraft.app` with `+` if macOS caches an older signature.)*
- **Windows:** Run the installer; if SmartScreen prompts, choose **More info → Run anyway**.
- **Linux:** `chmod +x ScreenCraft-*.AppImage && ./ScreenCraft-*.AppImage`.

---

## Keyboard Shortcuts

| Context | Shortcut | Action |
| --- | --- | --- |
| **Global (Desktop)** | `⌘⇧2` / `Ctrl+Shift+2` | Focus ScreenCraft Studio |
| **Global (Desktop)** | `⌘⇧6` / `Ctrl+Shift+6` | Capture Desktop Screenshot & Markup |
| **Global (Desktop)** | `⌘⇧D` / `Ctrl+Shift+D` | Open VoiceFlow Dictation & Glossary |
| **Studio Editor** | `⌘K` / `Ctrl+K` | Open Command Palette |
| **Studio Editor** | `Space` | Play / Pause 60 FPS Preview |
| **Studio Editor** | `S` or `C` | Split Clip at Playhead |
| **Studio Editor** | `Z` / Double-Click Canvas | Drop 2.0× Zoom Block |
| **Studio Editor** | `X` | Ripple-Delete Selected Clip / Zoom |
| **Studio Editor** | `⌘E` / `Ctrl+E` | Open Export Modal |
| **Studio Editor** | `⌘Z` / `⌘⇧Z` | 80-Step Undo / Redo |
| **Screenshot Studio** | `A` `R` `H` `P` `T` `B` / `⌘C` / `⌘S` | Switch Tools / Copy PNG / Save PNG |
| **Overlay / Extension** | `1` / `2` / `Esc` | Live Screen / Blank Board / Exit Draw |
| **Extension Recording** | `Alt` (Hold) / `Alt+Shift+P` / `Alt+Shift+S` | Push-to-Talk / Pause / Finish |

---

## Build & Verify From Source

```bash
npm install

# Launch Desktop Electron + Vite Studio with hot reload
npm run dev

# Or run Web Studio alone in your browser
npx vite

# Run TypeScript check, 26 Vitest unit/MCP tests, and 12 Electron E2E tests
npm run typecheck
npm test
npm run test:e2e

# Build Desktop installers and Chrome/Edge MV3 Extension ZIP
npm run package
npm run build:extension
```

---

## License

Released under the **[MIT License](./LICENSE)** by **Toolcraft Labs** — free for personal, open-source, and commercial projects.
