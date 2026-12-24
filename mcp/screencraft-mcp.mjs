#!/usr/bin/env node
/**
 * ScreenCraft MCP Server (Model Context Protocol over stdio JSON-RPC 2.0)
 *
 * Allows AI coding agents (Claude Code, Cursor, Antigravity, Codex) to inspect
 * ScreenCraft recordings, apply auto-zoom, cut filler words & pauses via the
 * doc-editor time map, export cut-aligned SRT/VTT subtitles, and style demos.
 */
import readline from 'node:readline';
import {
  applyGlossaryToBundle,
  applyStudioLook,
  autoZoomBundle,
  editTranscriptCuts,
  exportSubtitlesFromBundle,
  inspectBundle,
  listSavedProjects,
} from './core.mjs';

const SERVER_INFO = {
  name: 'screencraft-mcp',
  version: '0.5.0',
};

const TOOLS = [
  {
    name: 'list_projects',
    description: 'List saved ScreenCraft desktop recording projects on this machine.',
    inputSchema: {
      type: 'object',
      properties: {
        projectsDir: { type: 'string', description: 'Optional override projects directory' },
      },
    },
  },
  {
    name: 'inspect_bundle',
    description: 'Inspect a ScreenCraft JSON project bundle (clips, zooms, clicks, transcript, fillers, pauses, style).',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string', description: 'Path to ScreenCraft project JSON bundle' },
      },
    },
  },
  {
    name: 'auto_zoom_bundle',
    description: 'Re-run deterministic click auto-zoom clustering on a ScreenCraft bundle JSON.',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string' },
        scale: { type: 'number', description: 'Zoom scale multiplier (default 2.0)' },
        mergeWindowMs: { type: 'number', description: 'Cluster window in ms (default 2200)' },
      },
    },
  },
  {
    name: 'edit_transcript_cuts',
    description: 'Text-driven video editing: trim filler words, tighten long pauses, or cut specified word IDs while keeping zooms & subtitles synchronized.',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string' },
        removeFillers: { type: 'boolean' },
        shortenPauses: { type: 'boolean' },
        deleteWordIds: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'export_subtitles',
    description: 'Export cut-aligned SRT or WebVTT subtitles from a ScreenCraft bundle JSON.',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string' },
        format: { type: 'string', enum: ['srt', 'vtt'] },
        outputPath: { type: 'string', description: 'Optional file path to write subtitles' },
      },
    },
  },
  {
    name: 'apply_studio_look',
    description: 'Update Studio styling (wallpaper, MacBook/Browser/iPhone/iPad bezel, aspect ratio, Focus Lens mode, keycaps, captions, voice polish).',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string' },
        backdropId: { type: 'string' },
        deviceFrame: { type: 'string', enum: ['none', 'macbook', 'browser', 'iphone', 'ipad'] },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:5', '4:3'] },
        zoomMode: { type: 'string', enum: ['camera', 'loupe', 'both'] },
        captionsEnabled: { type: 'boolean' },
        keycapsEnabled: { type: 'boolean' },
        voicePolish: { type: 'boolean' },
      },
    },
  },
  {
    name: 'apply_glossary',
    description: 'Repair brand, framework, and technical vocabulary spelling across a ScreenCraft bundle transcript.',
    inputSchema: {
      type: 'object',
      required: ['bundlePath', 'terms'],
      properties: {
        bundlePath: { type: 'string' },
        terms: { type: 'array', items: { type: 'string' } },
      },
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleRequest(req) {
  if (!req || typeof req !== 'object') return;
  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
    return;
  }

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments ?? {};
    try {
      let result;
      if (toolName === 'list_projects') {
        result = listSavedProjects(args.projectsDir);
      } else if (toolName === 'inspect_bundle') {
        result = inspectBundle(args.bundlePath);
      } else if (toolName === 'auto_zoom_bundle') {
        result = autoZoomBundle(args.bundlePath, args);
      } else if (toolName === 'edit_transcript_cuts') {
        result = editTranscriptCuts(args.bundlePath, args);
      } else if (toolName === 'export_subtitles') {
        result = exportSubtitlesFromBundle(args.bundlePath, args.format || 'srt', args.outputPath || null);
      } else if (toolName === 'apply_studio_look') {
        result = applyStudioLook(args.bundlePath, args);
      } else if (toolName === 'apply_glossary') {
        result = applyGlossaryToBundle(args.bundlePath, args.terms || []);
      } else {
        throw new Error(`Unknown tool: ${toolName}`);
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('Content-Length:')) return;
  try {
    handleRequest(JSON.parse(trimmed));
  } catch {
    // Ignore partial/malformed lines
  }
});
