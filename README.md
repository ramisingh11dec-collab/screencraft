# ScreenCraft

[![ScreenCraft — 100% Free Auto-Zoom Screen Recorder & Multi-Clip Studio](./docs/demo.gif)](https://toolcraft-labs.github.io/screencraft/)

> **[▶ Try Free in Browser (Zero Install)](https://toolcraft-labs.github.io/screencraft/)** · **[⬇ Download Desktop App (Mac / Win / Linux)](https://github.com/toolcraft-labs/screencraft/releases/latest)** · **[🧩 Chrome / Edge Extension (v0.2.0)](https://github.com/toolcraft-labs/screencraft/releases/download/v0.2.0/ScreenCraft-Chrome-Edge-Extension-v0.2.0.zip)** · **[🎬 Watch Full 1080p60 Demo MP4](https://github.com/toolcraft-labs/screencraft/releases/download/v0.2.0/ScreenCraft-Launch-Demo-1080p60.mp4)**

**100% Free, Open-Source Auto-Zoom Screen Recorder, Live Annotation Suite & Multi-Clip Studio for macOS, Windows, Linux & Chrome/Edge.**

No watermarks. No time limits. No subscriptions. Everything records, edits, and exports locally at up to **4K 60 FPS MP4, WebM & Animated GIF** via **Mediabunny + WebCodecs**.

---

## Why ScreenCraft?

| Feature | ScreenCraft (Free) | Paid Alternatives ($18/mo – $229) |
| --- | --- | --- |
| **Price & Watermark** | **$0 forever · No watermark · Commercial use OK** | Watermarked free tier or $18/mo–$229 |
| **Platforms** | **macOS, Windows, Linux + Zero-Install Web Studio** | Often macOS-only or cloud-locked |
| **Non-Destructive Auto-Zoom** | 60 Hz click & dwell clustering, glide camera, live Focus X/Y & canvas aiming | Paid |
| **Magnetic Multi-Clip Timeline** | Split (`S`), drag-and-drop reorder, append MP4/WebM/MOV clips, trim edges, per-clip speed & mute | Paid / Separate editor |
| **Framed Studio Slides** | Rounded Studio cards matching your backdrop (`Title`, `Chapter`, `Clean`, `Framed` / `Full Bleed`) | Paid / Not included |
| **Custom Area Dragger** | Transparent OS marquee with live Retina/logical px readout & 16:9 / 9:16 / 1:1 locks | Paid |
| **Export Engine** | Hardware-accelerated local **H.264 MP4, VP9 WebM & Animated GIF** via WebCodecs (`$0` server cost) | Slow cloud queue or FFmpeg bloat |
| **In-Page Extension Suite** | 1-click tab capture, frosted-glass floating toolbar, **Live Draw & Auto-Fade Laser**, **1-Click Privacy Blur**, **Cursor Spotlight**, Push-to-Talk (`Alt`), & Webcam Bubble | Paid or separate recorder |

---

## Try It Free (Browser, Chrome/Edge Extension, or Native Desktop)

1. **Instant Browser Studio (0-Install):** Open **[toolcraft-labs.github.io/screencraft](https://toolcraft-labs.github.io/screencraft/)**, drop any MP4/WebM/MOV or record your screen right in Chrome/Edge, add Studio Backdrops, Zooms, Slides & Splits, and export MP4, WebM, or Animated GIF locally.
2. **Chrome / Edge / Brave Extension (MV3 — v0.2.0 In-Page Studio Suite):** Download **[ScreenCraft-Chrome-Edge-Extension-v0.2.0.zip](https://github.com/toolcraft-labs/screencraft/releases/download/v0.2.0/ScreenCraft-Chrome-Edge-Extension-v0.2.0.zip)** (unzip → `chrome://extensions` or `edge://extensions` → enable **Developer mode** → **Load unpacked**). Features 1-click zero-tab-switch tab capture, frosted-glass floating dock, live drawing & laser pointer, 1-click DOM Privacy Blur, Cursor Spotlight, Push-to-Talk, and 60 Hz click auto-zoom with zero OS permissions! *(See [Privacy Policy](https://toolcraft-labs.github.io/screencraft/privacy.html).)*
3. **Native Desktop App (Mac / Windows / Linux):** Download the latest installer from **[GitHub Releases](https://github.com/toolcraft-labs/screencraft/releases/latest)** for global 60 Hz mouse auto-zoom across every OS app, floating recording overlay HUD, custom area marquee dragger, Mic & Camera device pickers, menu bar tray (`⌘⇧2` / `Ctrl+Shift+2`), and local 4K disk streaming.

### Opening Free Community Builds (Ad-Hoc Signed)
Because ScreenCraft is 100% free and open-source (MIT) without paid OS developer certificates yet:
- **macOS:** Open the `.dmg` and drag **ScreenCraft.app** into **/Applications** (do not run directly from the mounted DMG), then **Right-click → Open** on first launch. Grant **Screen Recording** & **Accessibility** in *System Settings → Privacy & Security* and click **Quit & Relaunch** inside ScreenCraft. (If updating an older build and permissions still appear stuck, select ScreenCraft in System Settings, click **`−`** to remove the stale entry, click **`+`** to re-add `/Applications/ScreenCraft.app`, then relaunch.)
- **Windows:** Run the `.exe` installer. If Windows SmartScreen prompts, click **More info → Run anyway**.
- **Linux (X11):** Run `chmod +x ScreenCraft-*.AppImage && ./ScreenCraft-*.AppImage`.

---

## Keyboard Shortcuts
- **`⌘⇧2` / `Ctrl+Shift+2`** — Bring ScreenCraft Studio to front from any app (Desktop)
- **`Alt+Shift+P` / `Alt+Shift+S`** — Pause/Resume or Finish recording from the in-page toolbar (Extension)
- **Hold `Alt`** — Push-to-Talk microphone unmute while recording (Extension)
- **`D` / `H` / `L` / `A` / `R` / `V`** — Switch live Pen, Highlighter, Laser, Arrow, Box, or Pointer while drawing (Extension)
- **`Space`** — Play / Pause live 60 FPS canvas preview (Studio Editor)
- **`S`** — Split video clip at playhead (Studio Editor)
- **`⌘Z` / `⌘⇧Z`** (or `Ctrl+Z` / `Ctrl+Shift+Z`) — 80-step Undo / Redo
- **Double-click canvas** — Drop a 2.0× zoom block right on that spot

---

## Developer Quick Start

```bash
npm install

# Run full Electron + Vite desktop studio
npm run dev

# Or run the zero-install Web Studio directly in Chrome/Edge
npx vite

# Verify TypeScript, unit tests (13/13), and Electron end-to-end suite (8/8)
npm run typecheck
npm test
npm run test:e2e

# Package local desktop installer (.dmg / .exe / .AppImage)
npm run package

# Package Chrome / Edge MV3 browser extension ZIP
npm run build:extension
```

## License
[MIT](./LICENSE) — free for personal and commercial use.
