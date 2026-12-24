#!/usr/bin/env node
/**
 * ScreenCraft CLI (`node mcp/cli.mjs <command> ...`)
 */
import {
  applyGlossaryToBundle,
  applyStudioLook,
  autoZoomBundle,
  editTranscriptCuts,
  exportSubtitlesFromBundle,
  inspectBundle,
  listSavedProjects,
} from './core.mjs';

const [, , cmd, target, ...rest] = process.argv;

function parseFlag(name, fallback = undefined) {
  const idx = rest.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < rest.length) return rest[idx + 1];
  return fallback;
}

function hasFlag(name) {
  return rest.includes(`--${name}`);
}

try {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`ScreenCraft CLI v0.5.0

Usage:
  node mcp/cli.mjs list [--dir <path>]
  node mcp/cli.mjs inspect <bundle.json>
  node mcp/cli.mjs auto-zoom <bundle.json> [--scale 2.0]
  node mcp/cli.mjs cut-doc <bundle.json> [--fillers] [--pauses]
  node mcp/cli.mjs glossary <bundle.json> --terms ScreenCraft,WebCodecs,TypeScript
  node mcp/cli.mjs subtitles <bundle.json> [--format srt|vtt] [--out <file>]
  node mcp/cli.mjs look <bundle.json> [--backdrop solar-ember] [--frame macbook] [--aspect 9:16] [--zoom loupe]`);
    process.exit(0);
  }

  if (cmd === 'list') {
    const dir = target === '--dir' ? rest[0] : parseFlag('dir');
    console.log(JSON.stringify(listSavedProjects(dir), null, 2));
  } else if (cmd === 'inspect') {
    console.log(JSON.stringify(inspectBundle(target), null, 2));
  } else if (cmd === 'auto-zoom') {
    console.log(JSON.stringify(autoZoomBundle(target, { scale: Number(parseFlag('scale', '2.0')) }), null, 2));
  } else if (cmd === 'cut-doc') {
    console.log(
      JSON.stringify(
        editTranscriptCuts(target, {
          removeFillers: hasFlag('fillers') || (!hasFlag('pauses')),
          shortenPauses: hasFlag('pauses'),
        }),
        null,
        2,
      ),
    );
  } else if (cmd === 'glossary') {
    const terms = (parseFlag('terms', '') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    console.log(JSON.stringify(applyGlossaryToBundle(target, terms), null, 2));
  } else if (cmd === 'subtitles') {
    const res = exportSubtitlesFromBundle(target, parseFlag('format', 'srt'), parseFlag('out', null));
    console.log(res.outputPath ? JSON.stringify(res, null, 2) : res.content);
  } else if (cmd === 'look') {
    console.log(
      JSON.stringify(
        applyStudioLook(target, {
          backdropId: parseFlag('backdrop'),
          deviceFrame: parseFlag('frame'),
          aspectRatio: parseFlag('aspect'),
          zoomMode: parseFlag('zoom'),
        }),
        null,
        2,
      ),
    );
  } else {
    console.error(`Unknown command: ${cmd}`);
    process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
