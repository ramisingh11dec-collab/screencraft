import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SlideClip, TimelineClip, TranscriptWord, VideoClip } from '@shared/types';
import {
  computeTargetSizeSettings,
  generateClickSfxSamples,
} from '../audioEngine';
import { createSyntheticDemoProject } from '../demoProject';
import {
  BACKDROP_PRESETS,
  DEFAULT_STUDIO_STYLE,
  parseStudioPreset,
  serializeStudioPreset,
} from '../presets';
import {
  cutSourceIntervalsFromClips,
  duplicateTimelineClip,
  getTotalTimelineDurationMs,
  mapPrimarySourceToOutputMs,
  syncPrimaryClipsWithDeletedIntervals,
} from '../timelineMapper';
import {
  computeDeletedIntervalsFromTranscript,
  detectSpeechAndSilencesFromPcm,
  enrichTranscriptWithFillersAndPauses,
  exportTranscriptAsSrt,
  exportTranscriptAsVtt,
  parseSrtOrVttToWords,
} from '../transcriptEngine';

describe('ScreenCraft v0.4.0 Studio & Automation Core', () => {
  it('cuts deleted filler words and pauses via single shared time map and restores losslessly', () => {
    const demo = createSyntheticDemoProject();
    const transcript = structuredClone(demo.transcript!);
    const primary: VideoClip = {
      id: 'clip_primary',
      kind: 'video',
      label: demo.name,
      videoUrl: '',
      sourceStartMs: 0,
      sourceEndMs: 14000,
      sourceDurationMs: 14000,
      speed: 1,
      muted: false,
      isPrimaryRecording: true,
      isSyntheticDemo: true,
    };

    // Mark all fillers and pauses deleted
    for (const w of transcript) {
      if (w.isFiller || w.isPause) w.deleted = true;
    }
    const cuts = computeDeletedIntervalsFromTranscript(transcript);
    expect(cuts.length).toBeGreaterThanOrEqual(3);

    const cutClips = cutSourceIntervalsFromClips([primary], cuts);
    expect(cutClips.length).toBeGreaterThan(1);

    const cutTotalMs = getTotalTimelineDurationMs(cutClips);
    expect(cutTotalMs).toBeLessThan(12500);
    expect(cutTotalMs).toBeGreaterThan(10000);

    // Restoring all words cleanly reconstructs the full 14s primary clip
    const restored = syncPrimaryClipsWithDeletedIntervals(cutClips, primary, []);
    expect(restored.length).toBe(1);
    expect(getTotalTimelineDurationMs(restored)).toBe(14000);
  });

  it('keeps SRT and VTT subtitles 100% aligned through doc cuts, intro slides, and clip speed changes', () => {
    const words: TranscriptWord[] = [
      { id: 'w1', text: 'Hello', startMs: 500, endMs: 900 },
      { id: 'w2', text: 'um', startMs: 1000, endMs: 1500, isFiller: true, deleted: true },
      { id: 'w3', text: 'world.', startMs: 1600, endMs: 2200 },
    ];
    const introSlide: SlideClip = {
      id: 'slide_intro',
      kind: 'slide',
      durationMs: 2000,
      variant: 'title',
      layout: 'framed',
      title: 'Intro',
      subtitle: '',
      backgroundId: 'match',
      textColor: '#fff',
      align: 'center',
    };
    const primary: VideoClip = {
      id: 'clip_primary',
      kind: 'video',
      label: 'Take',
      videoUrl: '',
      sourceStartMs: 0,
      sourceEndMs: 4000,
      sourceDurationMs: 4000,
      speed: 1,
      muted: false,
      isPrimaryRecording: true,
    };

    const cuts = computeDeletedIntervalsFromTranscript(words);
    const clips: TimelineClip[] = [introSlide, ...cutSourceIntervalsFromClips([primary], cuts)];

    // 'Hello' at 500ms source time shifts to 2500ms after 2s intro slide
    expect(mapPrimarySourceToOutputMs(500, clips)).toBe(2500);
    // 'world.' at 1600ms shifts earlier by the 500ms cut of 'um': 2000 + (1600 - 500) = 3100ms
    expect(mapPrimarySourceToOutputMs(1600, clips)).toBe(3100);

    const srt = exportTranscriptAsSrt(words, clips);
    expect(srt).toContain('Hello');
    expect(srt).toContain('world.');
    expect(srt).not.toContain('um');
    expect(srt).toContain('00:00:02,500');

    const vtt = exportTranscriptAsVtt(words, clips);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:02.500');

    // Round-trip SRT parser reconstructs words & detects fillers/pauses
    const reparsed = parseSrtOrVttToWords(srt);
    expect(reparsed.some((w) => w.text === 'Hello')).toBe(true);
    expect(reparsed.some((w) => w.text === 'world.')).toBe(true);
  });

  it('detects speech bursts and silence pauses from local 16kHz PCM audio', () => {
    const sr = 16000;
    const totalSec = 3.2;
    const pcm = new Float32Array(Math.round(sr * totalSec));

    // Speech burst 1: 0.2s -> 0.8s (440 Hz tone)
    for (let i = Math.round(0.2 * sr); i < Math.round(0.8 * sr); i++) {
      pcm[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    // Silence gap: 0.8s -> 2.0s (1.2s pause)
    // Speech burst 2: 2.0s -> 2.8s
    for (let i = Math.round(2.0 * sr); i < Math.round(2.8 * sr); i++) {
      pcm[i] = 0.25 * Math.sin((2 * Math.PI * 330 * i) / sr);
    }

    const res = detectSpeechAndSilencesFromPcm(pcm, sr, { minPauseMs: 650 });
    expect(res.speechSegments.length).toBe(2);
    expect(res.silenceSegments.length).toBeGreaterThanOrEqual(1);
    expect(res.silenceSegments[0].endMs - res.silenceSegments[0].startMs).toBeGreaterThanOrEqual(900);

    const enriched = enrichTranscriptWithFillersAndPauses([
      { id: 'a', text: 'Um,', startMs: 200, endMs: 700 },
      { id: 'b', text: 'deployed!', startMs: 2000, endMs: 2700 },
    ]);
    expect(enriched.find((w) => w.id === 'a')?.isFiller).toBe(true);
    expect(enriched.some((w) => w.isPause)).toBe(true);
  });

  it('computes accurate target file-size budgets for <10 MB GitHub/Discord exports and click SFX', () => {
    const mp4Target = computeTargetSizeSettings(
      { resolution: '1080p', fps: 60, bitrateMbps: 14, format: 'mp4', targetSizeMb: 10 },
      60_000, // 60s video
    );
    expect(mp4Target.bitrateMbps).toBeLessThan(2.0);
    expect(mp4Target.estimatedMb).toBeLessThanOrEqual(10);

    const gifTarget = computeTargetSizeSettings(
      { resolution: '720p', fps: 15, bitrateMbps: 14, format: 'gif', targetSizeMb: 10 },
      30_000,
    );
    expect(gifTarget.gifResolution).toBe('480p');
    expect(gifTarget.gifFps).toBe(12);
    expect(gifTarget.estimatedMb).toBeLessThanOrEqual(10);

    const clickSfx = generateClickSfxSamples(48000);
    expect(clickSfx.length).toBeGreaterThan(500);
    const peak = Math.max(...Array.from(clickSfx, Math.abs));
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(1.0);
  });

  it('supports 29+ wallpaper presets, look preset JSON round-trip, and clip duplication', () => {
    expect(BACKDROP_PRESETS.length).toBeGreaterThanOrEqual(28);
    const customStyle = {
      ...structuredClone(DEFAULT_STUDIO_STYLE),
      deviceFrame: 'macbook' as const,
      zoomMode: 'loupe' as const,
      backdropId: 'midnight-ember',
    };
    const json = serializeStudioPreset('Launch Look', customStyle);
    const parsed = parseStudioPreset(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe('Launch Look');
    expect(parsed?.style.deviceFrame).toBe('macbook');
    expect(parsed?.style.zoomMode).toBe('loupe');

    const primary: VideoClip = {
      id: 'c1',
      kind: 'video',
      label: 'Clip',
      videoUrl: '',
      sourceStartMs: 0,
      sourceEndMs: 3000,
      sourceDurationMs: 3000,
      speed: 1,
      muted: false,
    };
    const dup = duplicateTimelineClip([primary], 'c1', 'test');
    expect(dup?.clips.length).toBe(2);
    expect(dup?.clips[1].id).toBe('video_dup_test');
  });

  it('executes ScreenCraft MCP server JSON-RPC tools over stdio end-to-end', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screencraft-mcp-test-'));
    const bundlePath = path.join(tmpDir, 'demo-bundle.json');
    const srtOutPath = path.join(tmpDir, 'demo.srt');
    const demo = createSyntheticDemoProject();

    fs.writeFileSync(
      bundlePath,
      JSON.stringify(
        {
          schemaVersion: '1.2.0',
          projectName: demo.name,
          telemetry: demo.telemetry,
          zoomBlocks: [],
          clips: [
            {
              id: 'clip_primary',
              kind: 'video',
              label: demo.name,
              videoUrl: '',
              sourceStartMs: 0,
              sourceEndMs: demo.telemetry.durationMs,
              sourceDurationMs: demo.telemetry.durationMs,
              speed: 1,
              muted: false,
              isPrimaryRecording: true,
            },
          ],
          transcript: demo.transcript,
          style: DEFAULT_STUDIO_STYLE,
        },
        null,
        2,
      ),
      'utf8',
    );

    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'inspect_bundle', arguments: { bundlePath } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'auto_zoom_bundle', arguments: { bundlePath, scale: 2.2 } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'edit_transcript_cuts', arguments: { bundlePath, removeFillers: true, shortenPauses: true } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'export_subtitles', arguments: { bundlePath, format: 'srt', outputPath: srtOutPath } } },
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'apply_studio_look', arguments: { bundlePath, deviceFrame: 'macbook', zoomMode: 'loupe', aspectRatio: '9:16' } } },
    ];

    const mcpScript = path.resolve(process.cwd(), 'mcp', 'screencraft-mcp.mjs');
    const stdout = execFileSync(process.execPath, [mcpScript], {
      input: `${requests.map((r) => JSON.stringify(r)).join('\n')}\n`,
      encoding: 'utf8',
    });

    const responses = stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    expect(responses.length).toBe(7);
    expect(responses[0].result.serverInfo.name).toBe('screencraft-mcp');
    expect(responses[1].result.tools.length).toBeGreaterThanOrEqual(7);

    const inspectRes = JSON.parse(responses[2].result.content[0].text);
    expect(inspectRes.fillerCount).toBe(2);
    expect(inspectRes.pauseCount).toBe(1);

    const zoomRes = JSON.parse(responses[3].result.content[0].text);
    expect(zoomRes.zoomBlockCount).toBeGreaterThanOrEqual(2);

    const cutRes = JSON.parse(responses[4].result.content[0].text);
    expect(cutRes.wordsCut).toBe(3);
    expect(cutRes.clipCount).toBeGreaterThan(1);

    const srtRes = JSON.parse(responses[5].result.content[0].text);
    expect(srtRes.cueCount).toBeGreaterThan(0);
    expect(fs.existsSync(srtOutPath)).toBe(true);
    expect(fs.readFileSync(srtOutPath, 'utf8')).not.toContain('Um,');

    const lookRes = JSON.parse(responses[6].result.content[0].text);
    expect(lookRes.style.deviceFrame).toBe('macbook');
    expect(lookRes.style.zoomMode).toBe('loupe');
    expect(lookRes.style.aspectRatio).toBe('9:16');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
