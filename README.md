# ScreenCraft

[![ScreenCraft — 100% Free Auto-Zoom Screen Recorder & Multi-Clip Studio](./docs/demo.gif)](https://toolcraft-labs.github.io/screencraft/)

> **[▶ Try Free in Browser (Zero Install)](https://toolcraft-labs.github.io/screencraft/)** · **[⬇ Download Desktop App (Mac / Win / Linux)](https://github.com/toolcraft-labs/screencraft/releases/latest)** · **[🧩 Chrome / Edge Extension (v0.3.0)](https://github.com/toolcraft-labs/screencraft/releases/download/v0.3.0/ScreenCraft-Chrome-Edge-Extension-v0.3.0.zip)** · **[🎬 Watch Full 1080p60 Demo MP4](https://github.com/toolcraft-labs/screencraft/releases/download/v0.3.0/ScreenCraft-Launch-Demo-1080p60.mp4)** · **[📋 Changelog](./CHANGELOG.md)**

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
| **Live & Post-Edit Annotations** | **Highlighter, Pen, Auto-Fade Laser, Arrow, Box, Circle, Text Callouts, Eraser & Privacy Blur** — live while recording (Tab & Desktop) AND non-destructive in Studio Editor | Paid or limited to live-only |
| **Cursor Effects & Camera** | **Click Ripples, Highlight Cursor Halo & Cursor Spotlight**, Camera-Only mode, plus draggable Webcam Bubble (`Circle/Rect`, `Mirror`, `S/M/L`) & Push-to-Talk (`Alt`) | Paid |

---

## Try It Free (Browser, Chrome/Edge Extension, or Native Desktop)

1. **Instant Browser Studio (0-Install):** Open **[toolcraft-labs.github.io/screencraft](https://toolcraft-labs.github.io/screencraft/)**, record your screen or camera (or drop any MP4/WebM/MOV), add **Highlights, Arrows, Boxes, Circles, Text Callouts, Privacy Blur**, Cursor Spotlight/Halo, Studio Backdrops, Zooms, Slides & Splits, and export MP4, WebM, or Animated GIF locally.
2. **Chrome / Edge / Brave Extension (MV3 — v0.3.0 Full In-Page Studio Suite):** Download **[ScreenCraft-Chrome-Edge-Extension-v0.3.0.zip](https://github.com/toolcraft-labs/screencraft/releases/download/v0.3.0/ScreenCraft-Chrome-Edge-Extension-v0.3.0.zip)** (unzip → `chrome://extensions` or `edge://extensions` → enable **Developer mode** → **Load unpacked**). Features 1-click Tab / Screen / Camera capture, frosted-glass floating dock, **Highlight, Pen, Laser, Arrow, Box, Circle, Text, Eraser, Undo/Redo**, 1-click live DOM Privacy Blur, Cursor Ripples / Halo / Spotlight, live Webcam Bubble controls, Push-to-Talk, and 60 Hz click auto-zoom! *(See [Privacy Policy](https://toolcraft-labs.github.io/screencraft/privacy.html).)*
3. **Native Desktop App (Mac / Windows / Linux):** Download the latest installer from **[GitHub Releases](https://github.com/toolcraft-labs/screencraft/releases/latest)** for global 60 Hz mouse auto-zoom across every OS app, **live desktop Highlight / Draw / Laser / Text / Spotlight overlay over any app**, custom area marquee dragger, Camera-Only mode, Mic & Camera device pickers, menu bar tray (`⌘⇧2` / `Ctrl+Shift+2`), and local 4K disk streaming.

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
- **`H` / `D` / `L` / `A` / `R` / `O` / `T` / `E` / `V`** — Switch Highlight, Pen, Laser, Arrow, Box, Circle, Text, Eraser, or Pointer while drawing (Extension)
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

# Verify TypeScript, unit tests (14/14), and Electron end-to-end suite (9/9)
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
