import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FILLERS = new Set([
  'um', 'umm', 'uh', 'uhh', 'er', 'erm', 'ah', 'ahh', 'hmm', 'hm', 'like', 'basically', 'literally',
]);

export function getDefaultProjectsDir() {
  if (process.env.SCREENCRAFT_PROJECTS_DIR) {
    return process.env.SCREENCRAFT_PROJECTS_DIR;
  }
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'screencraft', 'projects');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || home, 'screencraft', 'projects');
  }
  return path.join(home, '.config', 'screencraft', 'projects');
}

export function listSavedProjects(projectsDir = getDefaultProjectsDir()) {
  if (!fs.existsSync(projectsDir)) return [];
  const entries = fs.readdirSync(projectsDir, { withFileTypes: true });
  const list = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const metaPath = path.join(projectsDir, ent.name, 'project.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      list.push({
        id: meta.id || ent.name,
        name: meta.name || ent.name,
        createdAt: meta.createdAt || '',
        durationMs: meta.durationMs || 0,
        dirPath: path.join(projectsDir, ent.name),
      });
    } catch {
      // Skip malformed entry
    }
  }
  return list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function readBundle(bundlePath) {
  const abs = path.resolve(bundlePath);
  const data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  return { abs, data };
}

export function writeBundle(bundlePath, data) {
  const abs = path.resolve(bundlePath);
  fs.writeFileSync(abs, JSON.stringify(data, null, 2), 'utf8');
  return abs;
}

export function inspectBundle(bundlePath) {
  const { abs, data } = readBundle(bundlePath);
  const events = data.telemetry?.events ?? [];
  const clicks = events.filter((e) => e.type === 'click').length;
  const shortcuts = events.filter((e) => e.type === 'keydown' && e.isShortcut).length;
  const words = data.transcript ?? [];
  const fillers = words.filter((w) => !w.deleted && (w.isFiller || FILLERS.has(String(w.text || '').toLowerCase().replace(/[^a-z]/g, '')))).length;
  const pauses = words.filter((w) => !w.deleted && w.isPause).length;
  return {
    path: abs,
    projectName: data.projectName || 'Untitled',
    durationMs: data.telemetry?.durationMs ?? 0,
    clips: (data.clips ?? []).length,
    zoomBlocks: (data.zoomBlocks ?? []).length,
    telemetryClicks: clicks,
    telemetryShortcuts: shortcuts,
    transcriptWords: words.length,
    fillerCount: fillers,
    pauseCount: pauses,
    style: {
      aspectRatio: data.style?.aspectRatio ?? '16:9',
      backdropId: data.style?.backdropId ?? 'solar-ember',
      deviceFrame: data.style?.deviceFrame ?? 'none',
      zoomMode: data.style?.zoomMode ?? 'camera',
    },
  };
}

export function autoZoomBundle(bundlePath, opts = {}) {
  const { abs, data } = readBundle(bundlePath);
  const defaultScale = Number(opts.scale ?? 2.0);
  const mergeWindowMs = Number(opts.mergeWindowMs ?? 2200);
  const events = (data.telemetry?.events ?? [])
    .filter((e) => e.type === 'click')
    .sort((a, b) => a.t - b.t);
  const durationMs = Math.max(1000, data.telemetry?.durationMs ?? 10000);

  const clusters = [];
  for (const ev of events) {
    const cur = clusters[clusters.length - 1];
    if (!cur || ev.t - cur[cur.length - 1].t > mergeWindowMs) {
      clusters.push([ev]);
    } else {
      cur.push(ev);
    }
  }

  const blocks = clusters.map((cluster, idx) => {
    const first = cluster[0];
    const last = cluster[cluster.length - 1];
    const startMs = Math.max(0, first.t - 350);
    const endMs = Math.min(durationMs, Math.max(last.t + 1100, startMs + 1200));
    return {
      id: `zoom_${idx + 1}_${first.t}`,
      startMs,
      endMs,
      scale: defaultScale,
      x: first.x,
      y: first.y,
      waypoints: cluster.map((c) => ({ t: c.t, x: c.x, y: c.y })),
      source: 'auto-click',
      transitionMs: 450,
    };
  });

  data.zoomBlocks = blocks;
  writeBundle(abs, data);
  return { path: abs, zoomBlockCount: blocks.length, zoomBlocks: blocks };
}

function mergeIntervals(intervals) {
  const valid = intervals
    .filter((iv) => iv.endMs - iv.startMs >= 30)
    .sort((a, b) => a.startMs - b.startMs);
  if (valid.length === 0) return [];
  const out = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const prev = out[out.length - 1];
    if (valid[i].startMs <= prev.endMs + 40) {
      prev.endMs = Math.max(prev.endMs, valid[i].endMs);
    } else {
      out.push({ ...valid[i] });
    }
  }
  return out;
}

export function editTranscriptCuts(bundlePath, opts = {}) {
  const { abs, data } = readBundle(bundlePath);
  const words = data.transcript ?? [];
  const deleteIds = new Set(opts.deleteWordIds ?? []);
  let cutCount = 0;

  for (const w of words) {
    const clean = String(w.text || '').toLowerCase().replace(/[^a-z]/g, '');
    const isFiller = Boolean(w.isFiller || FILLERS.has(clean));
    if (opts.removeFillers && isFiller && !w.deleted) {
      w.deleted = true;
      cutCount++;
    } else if (opts.shortenPauses && w.isPause && !w.deleted) {
      w.deleted = true;
      cutCount++;
    } else if (deleteIds.has(w.id) && !w.deleted) {
      w.deleted = true;
      cutCount++;
    }
  }

  const cuts = [];
  for (const w of words) {
    if (!w.deleted) continue;
    if (w.isPause && w.endMs - w.startMs > 280) {
      cuts.push({ startMs: w.startMs + 100, endMs: w.endMs - 100 });
    } else if (!w.isPause && w.endMs > w.startMs) {
      cuts.push({ startMs: w.startMs, endMs: w.endMs });
    }
  }

  const mergedCuts = mergeIntervals(cuts);
  const dur = Math.max(1000, data.telemetry?.durationMs ?? 10000);
  const primaryTemplate = (data.clips ?? []).find((c) => c.kind === 'video' && c.isPrimaryRecording) ?? {
    id: 'clip_primary',
    kind: 'video',
    label: data.projectName || 'Main Recording',
    videoUrl: '',
    sourceStartMs: 0,
    sourceEndMs: dur,
    sourceDurationMs: dur,
    speed: 1,
    muted: false,
    isPrimaryRecording: true,
  };

  let cursor = 0;
  const pieces = [];
  for (const cut of mergedCuts) {
    if (cut.startMs > cursor) pieces.push({ start: cursor, end: Math.min(dur, cut.startMs) });
    cursor = Math.max(cursor, Math.min(dur, cut.endMs));
  }
  if (cursor < dur) pieces.push({ start: cursor, end: dur });
  const validPieces = pieces.filter((p) => p.end - p.start >= 120);

  if (validPieces.length > 0) {
    const nonPrimary = (data.clips ?? []).filter((c) => !(c.kind === 'video' && c.isPrimaryRecording));
    const rebuilt = validPieces.map((p, idx) => ({
      ...primaryTemplate,
      id: idx === 0 && validPieces.length === 1 ? 'clip_primary' : `clip_primary_seg_${idx + 1}`,
      sourceStartMs: p.start,
      sourceEndMs: p.end,
    }));
    data.clips = [...rebuilt, ...nonPrimary];
  }

  data.transcript = words;
  writeBundle(abs, data);
  return { path: abs, wordsCut: cutCount, clipCount: (data.clips ?? []).length };
}

function mapSourceToOutputMs(sourceMs, clips) {
  let outCursor = 0;
  for (const clip of clips) {
    if (clip.kind === 'slide') {
      outCursor += Math.max(300, Math.round(clip.durationMs || 2500));
      continue;
    }
    const speed = Math.max(0.25, Math.min(8, clip.speed || 1));
    const durOut = Math.max(100, Math.round((clip.sourceEndMs - clip.sourceStartMs) / speed));
    if (clip.isPrimaryRecording && sourceMs >= clip.sourceStartMs && sourceMs <= clip.sourceEndMs) {
      return Math.round(outCursor + (sourceMs - clip.sourceStartMs) / speed);
    }
    outCursor += durOut;
  }
  return null;
}

function fmtTime(ms, sep) {
  const c = Math.max(0, Math.round(ms));
  const h = Math.floor(c / 3600000);
  const m = Math.floor((c % 3600000) / 60000);
  const s = Math.floor((c % 60000) / 1000);
  const r = c % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(r).padStart(3, '0')}`;
}

export function exportSubtitlesFromBundle(bundlePath, format = 'srt', outputPath = null) {
  const { data } = readBundle(bundlePath);
  const words = data.transcript ?? [];
  const clips = data.clips ?? [];
  const mapped = [];

  for (const w of words) {
    if (w.deleted || w.isPause || !String(w.text || '').trim()) continue;
    const s = mapSourceToOutputMs(w.startMs, clips);
    const e = mapSourceToOutputMs(Math.max(w.startMs + 40, w.endMs), clips);
    if (s !== null && e !== null && e > s) {
      mapped.push({ startOutMs: s, endOutMs: e, text: String(w.text).trim() });
    }
  }
  mapped.sort((a, b) => a.startOutMs - b.startOutMs);

  const cues = [];
  let batch = [];
  const flush = () => {
    if (!batch.length) return;
    cues.push({
      startOutMs: batch[0].startOutMs,
      endOutMs: batch[batch.length - 1].endOutMs,
      text: batch.map((b) => b.text).join(' '),
    });
    batch = [];
  };
  for (const mw of mapped) {
    const prev = batch[batch.length - 1];
    if (batch.length >= 6 || (prev && mw.startOutMs - prev.endOutMs > 850) || (prev && /[.!?]$/.test(prev.text))) {
      flush();
    }
    batch.push(mw);
  }
  flush();

  const isVtt = format === 'vtt';
  const sep = isVtt ? '.' : ',';
  const content = isVtt
    ? `WEBVTT\n\n${cues.map((c) => `${fmtTime(c.startOutMs, sep)} --> ${fmtTime(c.endOutMs, sep)}\n${c.text}`).join('\n\n')}`
    : cues.map((c, idx) => `${idx + 1}\n${fmtTime(c.startOutMs, sep)} --> ${fmtTime(c.endOutMs, sep)}\n${c.text}`).join('\n\n');

  if (outputPath) {
    fs.writeFileSync(path.resolve(outputPath), content, 'utf8');
  }
  return { format: isVtt ? 'vtt' : 'srt', cueCount: cues.length, content, outputPath: outputPath ? path.resolve(outputPath) : undefined };
}

export function applyStudioLook(bundlePath, patch = {}) {
  const { abs, data } = readBundle(bundlePath);
  data.style = data.style || {};
  if (patch.backdropId) data.style.backdropId = patch.backdropId;
  if (patch.deviceFrame) data.style.deviceFrame = patch.deviceFrame;
  if (patch.aspectRatio) data.style.aspectRatio = patch.aspectRatio;
  if (patch.zoomMode) data.style.zoomMode = patch.zoomMode;
  if (typeof patch.captionsEnabled === 'boolean') {
    data.style.captions = { ...(data.style.captions || {}), enabled: patch.captionsEnabled };
  }
  if (typeof patch.keycapsEnabled === 'boolean') {
    data.style.keycaps = { ...(data.style.keycaps || {}), enabled: patch.keycapsEnabled };
  }
  if (typeof patch.voicePolish === 'boolean') {
    data.style.audio = { ...(data.style.audio || {}), voicePolish: patch.voicePolish };
  }
  writeBundle(abs, data);
  return { path: abs, style: data.style };
}

export function applyGlossaryToBundle(bundlePath, glossaryTerms = []) {
  const { abs, data } = readBundle(bundlePath);
  const terms = Array.from(
    new Set(
      (glossaryTerms || [])
        .map((t) => String(t).trim())
        .filter((t) => t.length >= 2),
    ),
  );
  const words = data.transcript ?? [];
  let fixCount = 0;

  if (terms.length > 0 && words.length > 0) {
    const compoundMap = new Map();
    const flatJoinedMap = new Map();
    for (const term of terms) {
      const parts = term
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
      if (parts.length === 2) {
        compoundMap.set(`${parts[0].toLowerCase()} ${parts[1].toLowerCase()}`, term);
      }
      if (!term.includes(' ') && term.length >= 6) {
        flatJoinedMap.set(term.toLowerCase(), term);
      }
    }

    const next = [];
    for (let i = 0; i < words.length; i++) {
      const curr = words[i];
      if (curr.isPause || curr.deleted) {
        next.push(curr);
        continue;
      }
      const peek = words[i + 1];
      if (peek && !peek.isPause && !peek.deleted) {
        const a = String(curr.text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const b = String(peek.text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const punct = String(peek.text || '').match(/[.,!?;:]+$/)?.[0] ?? '';
        const matched = compoundMap.get(`${a} ${b}`) ?? flatJoinedMap.get(`${a}${b}`);
        if (matched) {
          next.push({ ...curr, text: `${matched}${punct}`, endMs: peek.endMs });
          fixCount++;
          i++;
          continue;
        }
      }
      let txt = String(curr.text || '');
      for (const term of terms) {
        const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`\\b${esc}\\b`, 'gi');
        const replaced = txt.replace(re, (m) => {
          if (m === term) return m;
          fixCount++;
          return term;
        });
        txt = replaced;
      }
      next.push({ ...curr, text: txt });
    }
    data.transcript = next;
    writeBundle(abs, data);
  }

  return { path: abs, fixCount, wordCount: (data.transcript ?? []).length };
}
