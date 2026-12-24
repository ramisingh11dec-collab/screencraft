# Contributing to ScreenCraft

Thank you for helping make **ScreenCraft** better!

## Local Development Setup

```bash
git clone https://github.com/toolcraft-labs/screencraft.git
cd screencraft
npm install
npm run dev
```

To work purely on the browser Studio without Electron:

```bash
npx vite
```

To test the Chrome / Edge MV3 Extension locally:

```bash
npm run build:extension
# Then load dist-extension/ unpacked at chrome://extensions
```

## Verification Before Opening a Pull Request

Please ensure all checks pass locally before submitting a PR:

```bash
npm run typecheck
npm test
npm run test:e2e
npm run build:extension
```

## Core Architecture Invariants

- **Local-First & Zero Telemetry:** Recordings, transcripts, voice dictation, and exports must never upload user data to external servers.
- **Single Shared Time Map:** Timed items (zooms, transcript words, captions, keycaps) live in primary source time and map to output time via `src/engine/timelineMapper.ts`.
- **Unified Compositor:** Live 60 FPS preview (`EditorView.tsx`) and offline WebCodecs/GIF export (`exporter.ts`, `gifExporter.ts`) share `src/engine/compositor.ts` so exports match previews pixel-for-pixel.
- **Clean Hardware Release:** Microphones, cameras, and overlays must release immediately when a recording or dictation ends or when the app closes.
