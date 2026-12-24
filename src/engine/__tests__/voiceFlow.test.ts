import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TranscriptWord } from '@shared/types';
import {
  adaptTextForCursorContext,
  applyCustomGlossary,
  applyGlossaryToTranscriptWords,
  computeVoiceFlowMetrics,
  phraseToTimedTranscriptWords,
  polishDictatedText,
  recordVoiceFlowSession,
  stripSpokenFillers,
  type VoiceFlowStats,
} from '../voiceFlowEngine';

describe('ScreenCraft VoiceFlow Engine & Custom Glossary', () => {
  it('repairs split compounds, flat brands, casing, and phonetic near-misses with Custom Glossary', () => {
    const glossary = ['ScreenCraft', 'WebCodecs', 'Mediabunny', 'TypeScript', 'GitHub', 'Tailscale', 'Cloudflare'];
    const res = applyCustomGlossary(
      'Push screen craft over tail scale and cloud flare using web codecs and mediabuny with typescript to github.',
      glossary,
    );
    expect(res.text).toBe(
      'Push ScreenCraft over Tailscale and Cloudflare using WebCodecs and Mediabunny with TypeScript to GitHub.',
    );
    expect(res.replacementsCount).toBe(7);
  });

  it('strips spoken filler words while keeping sentence capitalization and punctuation clean', () => {
    const res = stripSpokenFillers('Um, ship the release, uh, before Friday. Erm, check tests too.');
    expect(res.text).toBe('Ship the release before Friday. Check tests too.');
    expect(res.fillersRemoved).toBe(3);

    const polished = polishDictatedText('Uh, deploy screen craft to github now.', {
      removeFillers: true,
      glossary: ['ScreenCraft', 'GitHub'],
    });
    expect(polished.text).toBe('Deploy ScreenCraft to GitHub now.');
    expect(polished.fillersRemoved).toBe(1);
    expect(polished.glossaryFixes).toBe(2);
  });

  it('adapts inserted dictation cleanly to text before cursor', () => {
    expect(adaptTextForCursorContext('Deploy now', 'Please', ['ScreenCraft'])).toBe(' deploy now');
    expect(adaptTextForCursorContext('ScreenCraft works', 'Using', ['ScreenCraft'])).toBe(
      ' ScreenCraft works',
    );
    expect(adaptTextForCursorContext('Hello world', '(', [])).toBe('hello world');
    expect(adaptTextForCursorContext('Next step.', 'Done. ', [])).toBe('Next step.');
  });

  it('merges split brand words inside Studio TranscriptWord arrays and times live phrases', () => {
    const rawWords: TranscriptWord[] = [
      { id: 'w1', text: 'Try', startMs: 0, endMs: 250 },
      { id: 'w2', text: 'screen', startMs: 260, endMs: 500 },
      { id: 'w3', text: 'craft.', startMs: 510, endMs: 800 },
      { id: 'w4', text: 'github', startMs: 850, endMs: 1100 },
    ];
    const { words, fixCount } = applyGlossaryToTranscriptWords(rawWords, ['ScreenCraft', 'GitHub']);
    expect(fixCount).toBe(2);
    expect(words.map((w) => w.text)).toEqual(['Try', 'ScreenCraft.', 'GitHub']);
    expect(words[1].startMs).toBe(260);
    expect(words[1].endMs).toBe(800);

    const timed = phraseToTimedTranscriptWords('Um, screen craft rocks', 1000, 2500, ['ScreenCraft']);
    expect(timed.length).toBe(3);
    expect(timed[0].isFiller).toBe(true);
    expect(timed[1].text).toBe('ScreenCraft');
    expect(timed[0].startMs).toBe(1000);
    expect(timed[2].endMs).toBe(2500);
  });

  it('tracks local speaking pace, time saved vs typing, and daily streaks', () => {
    const day1 = new Date('2026-12-23T10:00:00Z');
    const day2 = new Date('2026-12-24T10:00:00Z');

    let stats: VoiceFlowStats = {
      totalWords: 0,
      totalDurationMs: 0,
      totalSessions: 0,
      totalFillersRemoved: 0,
      totalGlossaryFixes: 0,
      dailyWords: {},
      history: [],
    };

    const sample120Words = Array.from({ length: 120 }, () => 'code').join(' ');
    stats = recordVoiceFlowSession(
      stats,
      { text: sample120Words, durationMs: 45_000, fillersRemoved: 2, glossaryFixes: 1, language: 'en-US' },
      day1,
    );
    stats = recordVoiceFlowSession(
      stats,
      { text: sample120Words, durationMs: 45_000, fillersRemoved: 1, glossaryFixes: 2, language: 'en-US' },
      day2,
    );

    const metrics = computeVoiceFlowMetrics(stats, day2);
    expect(stats.totalWords).toBe(240);
    expect(stats.totalFillersRemoved).toBe(3);
    expect(stats.totalGlossaryFixes).toBe(3);
    expect(metrics.avgWpm).toBe(160);
    // 240 words @ 40 wpm typing = 6m; speaking took 1.5m -> ~5m saved
    expect(metrics.timeSavedMinutes).toBeGreaterThanOrEqual(4);
    expect(metrics.currentStreakDays).toBe(2);
  });

  it('exposes apply_glossary over ScreenCraft MCP stdio JSON-RPC', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screencraft-vf-mcp-'));
    const bundlePath = path.join(tmpDir, 'bundle.json');
    fs.writeFileSync(
      bundlePath,
      JSON.stringify({
        projectName: 'Voice Test',
        telemetry: { fps: 60, durationMs: 3000, display: { width: 1920, height: 1080, scaleFactor: 1 }, events: [] },
        clips: [],
        zoomBlocks: [],
        transcript: [
          { id: 'w1', text: 'screen', startMs: 100, endMs: 300 },
          { id: 'w2', text: 'craft', startMs: 310, endMs: 600 },
          { id: 'w3', text: 'github', startMs: 650, endMs: 900 },
        ],
      }),
      'utf8',
    );

    const req = {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'apply_glossary',
        arguments: { bundlePath, terms: ['ScreenCraft', 'GitHub'] },
      },
    };

    const mcpScript = path.resolve(process.cwd(), 'mcp', 'screencraft-mcp.mjs');
    const out = execFileSync(process.execPath, [mcpScript], {
      input: `${JSON.stringify(req)}\n`,
      encoding: 'utf8',
    });
    const resp = JSON.parse(out.trim());
    const payload = JSON.parse(resp.result.content[0].text);
    expect(payload.fixCount).toBe(2);
    expect(payload.wordCount).toBe(2);

    const saved = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    expect(saved.transcript.map((w: TranscriptWord) => w.text)).toEqual(['ScreenCraft', 'GitHub']);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
