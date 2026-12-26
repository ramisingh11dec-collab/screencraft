import React, { useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Captions,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { TranscriptWord } from '@shared/types';
import {
  mapPrimarySourceToOutputMs,
  resolveTimelineAt,
} from '@/engine/timelineMapper';
import {
  exportTranscriptAsSrt,
  exportTranscriptAsVtt,
  parseSrtOrVttToWords,
  transcribeMediaLocally,
} from '@/engine/transcriptEngine';
import {
  applyGlossaryToTranscriptWords,
  loadVoiceFlowSettings,
} from '@/engine/voiceFlowEngine';
import { useEditorStore } from '@/store/useEditorStore';

interface TranscriptPanelProps {
  onNotify?: (msg: string) => void;
}

export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({ onNotify }) => {
  const project = useEditorStore((s) => s.project);
  const projectName = useEditorStore((s) => s.projectName);
  const clips = useEditorStore((s) => s.clips);
  const transcript = useEditorStore((s) => s.transcript);
  const style = useEditorStore((s) => s.style);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);

  const setTranscript = useEditorStore((s) => s.setTranscript);
  const toggleTranscriptWordDeleted = useEditorStore((s) => s.toggleTranscriptWordDeleted);
  const deleteTranscriptWordRange = useEditorStore((s) => s.deleteTranscriptWordRange);
  const updateTranscriptWordText = useEditorStore((s) => s.updateTranscriptWordText);
  const removeAllFillerWords = useEditorStore((s) => s.removeAllFillerWords);
  const shortenAllLongPauses = useEditorStore((s) => s.shortenAllLongPauses);
  const restoreAllTranscriptWords = useEditorStore((s) => s.restoreAllTranscriptWords);
  const updateStyle = useEditorStore((s) => s.updateStyle);
  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [selectedWordIds, setSelectedWordIds] = useState<string[]>([]);
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const anchorIdxRef = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const captionsCfg = style.captions ?? {
    enabled: false,
    mode: 'word' as const,
    position: 'bottom' as const,
    style: 'pill' as const,
    highlightColor: '#ff7b54',
    fontSize: 'md' as const,
  };

  const activeSourceMs = useMemo(() => {
    const resolved = resolveTimelineAt(currentTimeMs, clips);
    if (resolved?.kind === 'video' && resolved.clip.isPrimaryRecording) {
      return resolved.sourceTimeMs;
    }
    return -1;
  }, [currentTimeMs, clips]);

  const fillerCount = useMemo(
    () => transcript.filter((w) => w.isFiller && !w.deleted).length,
    [transcript],
  );
  const pauseCount = useMemo(
    () => transcript.filter((w) => w.isPause && !w.deleted).length,
    [transcript],
  );
  const deletedCount = useMemo(
    () => transcript.filter((w) => w.deleted).length,
    [transcript],
  );

  const handleTranscribe = async () => {
    if (!project) return;
    if (project.isSyntheticDemo && project.transcript?.length) {
      setTranscript(structuredClone(project.transcript));
      updateStyle((d) => {
        if (d.captions) d.captions.enabled = true;
      });
      onNotify?.('Loaded interactive demo transcript — click or delete words to cut video');
      return;
    }

    setIsTranscribing(true);
    setTranscribeProgress(4);
    setStatusMsg('Starting on-device Whisper transcription…');
    try {
      const res = await transcribeMediaLocally(project.screenVideoUrl, setStatusMsg, {
        onProgress: (pct) => setTranscribeProgress(pct),
      });
      setTranscript(res.words);
      if (res.words.length > 0) {
        updateStyle((d) => {
          if (d.captions) d.captions.enabled = true;
        });
      }
      setStatusMsg(res.note ?? null);
      onNotify?.(
        res.words.length > 0
          ? res.engine === 'whisper-local'
            ? `Transcribed ${res.words.filter((w) => !w.isPause).length} words locally with Whisper`
            : `Detected ${res.words.length} tokens locally`
          : res.note ?? 'No speech detected',
      );
    } finally {
      setIsTranscribing(false);
      setTranscribeProgress(null);
    }
  };

  const handleImportSubtitles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const raw = await file.text();
    const parsed = parseSrtOrVttToWords(raw);
    if (parsed.length === 0) {
      onNotify?.('Could not parse subtitles from file');
      return;
    }
    setTranscript(parsed);
    updateStyle((d) => {
      if (d.captions) d.captions.enabled = true;
    });
    onNotify?.(`Imported ${parsed.length} words from ${file.name}`);
  };

  const downloadSubtitle = (format: 'srt' | 'vtt') => {
    const content =
      format === 'srt'
        ? exportTranscriptAsSrt(transcript, clips)
        : exportTranscriptAsVtt(transcript, clips);
    if (!content.trim() || content.trim() === 'WEBVTT') {
      onNotify?.('No spoken words to export');
      return;
    }
    const slug = (projectName || 'screencraft')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || 'screencraft'}.${format}`;
    a.click();
    onNotify?.(`Exported cut-aligned ${format.toUpperCase()} subtitles`);
  };

  const handleWordClick = (word: TranscriptWord, index: number, e: React.MouseEvent) => {
    if (editingWordId === word.id) return;

    // Shift+Click selects a continuous doc range for batch deletion!
    if (e.shiftKey && anchorIdxRef.current !== null) {
      const lo = Math.min(anchorIdxRef.current, index);
      const hi = Math.max(anchorIdxRef.current, index);
      setSelectedWordIds(transcript.slice(lo, hi + 1).map((w) => w.id));
      return;
    }

    anchorIdxRef.current = index;
    setSelectedWordIds([word.id]);

    // Jump playhead straight to this word if not deleted
    if (!word.deleted) {
      const outMs = mapPrimarySourceToOutputMs(word.startMs + 20, clips);
      if (outMs !== null) {
        setIsPlaying(false);
        setCurrentTimeMs(outMs);
      }
    }
  };

  const handleDocKeyDown = (e: React.KeyboardEvent) => {
    if (editingWordId) return;
    if ((e.key === 'Backspace' || e.key === 'Delete') && selectedWordIds.length > 0) {
      e.preventDefault();
      if (selectedWordIds.length === 1) {
        toggleTranscriptWordDeleted(selectedWordIds[0]);
      } else {
        deleteTranscriptWordRange(selectedWordIds);
      }
      setSelectedWordIds([]);
      onNotify?.('Cut selected words from video timeline');
    }
  };

  return (
    <div
      data-testid="transcript-doc-panel"
      tabIndex={0}
      onKeyDown={handleDocKeyDown}
      className="space-y-3.5 outline-none"
    >
      <input
        ref={importInputRef}
        type="file"
        accept=".srt,.vtt,text/plain"
        onChange={(e) => void handleImportSubtitles(e)}
        className="hidden"
      />

      {/* Top Actions: Transcribe Locally & Import SRT/VTT */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          data-testid="transcribe-local-btn"
          disabled={isTranscribing}
          onClick={() => void handleTranscribe()}
          className="flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] px-2.5 py-2 text-[11px] font-bold text-white shadow transition active:scale-95 hover:brightness-110 disabled:opacity-50"
        >
          {isTranscribing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {transcript.length > 0 ? 'Re-Transcribe' : 'Transcribe Local'}
        </button>

        <button
          onClick={() => importInputRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 text-[11px] font-semibold text-zinc-200 transition active:scale-95 hover:bg-white/10"
        >
          <Upload className="h-3.5 w-3.5 text-sky-400" />
          Import SRT/VTT
        </button>
      </div>

      {/* 1-Click Script Cleanup Bar (Trim Fillers, Tighten Pauses & Apply Custom Glossary) */}
      {transcript.length > 0 && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1">
            <button
              data-testid="remove-fillers-btn"
              disabled={fillerCount === 0}
              onClick={() => {
                const n = removeAllFillerWords();
                if (n > 0) onNotify?.(`Trimmed ${n} filler word${n === 1 ? '' : 's'} & cut video`);
              }}
              className="flex items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-amber-400/12 px-1.5 py-1.5 text-[10px] font-bold text-amber-200 transition active:scale-95 hover:bg-amber-400/20 disabled:opacity-35"
            >
              <Scissors className="h-3 w-3" />
              Fillers ({fillerCount})
            </button>

            <button
              data-testid="shorten-pauses-btn"
              disabled={pauseCount === 0}
              onClick={() => {
                const n = shortenAllLongPauses();
                if (n > 0) onNotify?.(`Tightened ${n} long pause${n === 1 ? '' : 's'}`);
              }}
              className="flex items-center justify-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/12 px-1.5 py-1.5 text-[10px] font-bold text-sky-200 transition active:scale-95 hover:bg-sky-500/20 disabled:opacity-35"
            >
              <Scissors className="h-3 w-3" />
              Pauses ({pauseCount})
            </button>

            <button
              data-testid="apply-glossary-btn"
              onClick={() => {
                const glossary = loadVoiceFlowSettings().glossary;
                const { words, fixCount } = applyGlossaryToTranscriptWords(transcript, glossary);
                if (fixCount > 0) {
                  setTranscript(words);
                  onNotify?.(`Applied Custom Glossary (${fixCount} spelling fix${fixCount === 1 ? '' : 'es'})`);
                } else {
                  onNotify?.('All glossary terms already spelled cleanly');
                }
              }}
              title="Repair brand, framework & technical names across captions using your Custom Glossary"
              className="flex items-center justify-center gap-1 rounded-xl border border-[#14f195]/35 bg-[#14f195]/12 px-1.5 py-1.5 text-[10px] font-bold text-[#a7f3d0] transition active:scale-95 hover:bg-[#14f195]/22"
            >
              <BookMarked className="h-3 w-3" />
              Glossary
            </button>
          </div>

          {selectedWordIds.length > 0 && (
            <button
              data-testid="cut-selected-words-btn"
              onClick={() => {
                if (selectedWordIds.length === 1) {
                  toggleTranscriptWordDeleted(selectedWordIds[0]);
                } else {
                  deleteTranscriptWordRange(selectedWordIds);
                }
                setSelectedWordIds([]);
                onNotify?.('Toggled cut on selected transcript words');
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-400/35 bg-red-500/15 py-1.5 text-[11px] font-bold text-red-200 transition active:scale-95 hover:bg-red-500/25"
            >
              <Trash2 className="h-3 w-3" />
              Cut / Restore Selected ({selectedWordIds.length})
            </button>
          )}
        </div>
      )}

      {/* Interactive Document Transcript Surface */}
      <div className="rounded-2xl border border-white/10 bg-black/40 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            <FileText className="h-3 w-3 text-[#14f195]" />
            Script Cut Editor
          </span>
          {deletedCount > 0 && (
            <button
              data-testid="restore-transcript-btn"
              onClick={() => {
                restoreAllTranscriptWords();
                onNotify?.('Restored all cut words');
              }}
              className="flex items-center gap-1 text-[10px] font-semibold text-zinc-300 hover:text-white"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Restore ({deletedCount})
            </button>
          )}
        </div>

        {transcript.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-zinc-400">
            Click <strong className="text-zinc-200">Transcribe Local</strong> to analyze audio
            on-device (zero uploads), or import an <code className="text-zinc-300">.srt/.vtt</code>{' '}
            file. Select words &amp; press <strong className="text-zinc-200">Delete</strong> to trim
            the matching video frames directly from the script.
          </p>
        ) : (
          <>
            <div
              data-testid="transcript-words-container"
              className="flex max-h-48 flex-wrap gap-x-1 gap-y-1.5 overflow-y-auto pr-1 leading-relaxed"
            >
              {transcript.map((word, idx) => {
                const isActive =
                  !word.deleted &&
                  activeSourceMs >= word.startMs &&
                  activeSourceMs <= word.endMs;
                const isSelected = selectedWordIds.includes(word.id);

                if (editingWordId === word.id) {
                  return (
                    <input
                      key={word.id}
                      autoFocus
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      onBlur={() => {
                        updateTranscriptWordText(word.id, editingText);
                        setEditingWordId(null);
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          updateTranscriptWordText(word.id, editingText);
                          setEditingWordId(null);
                        } else if (e.key === 'Escape') {
                          setEditingWordId(null);
                        }
                      }}
                      className="w-24 rounded-md border border-[#14f195] bg-black px-1.5 py-0.5 text-xs font-semibold text-white outline-none"
                    />
                  );
                }

                return (
                  <button
                    key={word.id}
                    type="button"
                    data-word-id={word.id}
                    data-word-deleted={word.deleted ? 'true' : 'false'}
                    onClick={(e) => handleWordClick(word, idx, e)}
                    onDoubleClick={() => {
                      if (word.isPause) return;
                      setEditingWordId(word.id);
                      setEditingText(word.text);
                    }}
                    title={
                      word.deleted
                        ? 'Cut from video — click + Delete/Cut to restore'
                        : word.isPause
                          ? 'Long pause — press Delete to shorten'
                          : 'Click to seek · Shift+Click range · Delete to cut · Double-click to fix typo'
                    }
                    className={`rounded-md px-1.5 py-0.5 text-xs transition ${
                      word.deleted
                        ? 'bg-red-500/12 text-zinc-500 line-through decoration-red-400/80 hover:bg-red-500/20'
                        : isActive
                          ? 'bg-[#ff5e3a] font-bold text-white shadow-[0_0_10px_rgba(255,94,58,0.5)]'
                          : isSelected
                            ? 'bg-sky-500/35 text-white ring-1 ring-sky-400'
                            : word.isFiller
                              ? 'bg-amber-400/18 text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-400/28'
                              : word.isPause
                                ? 'bg-sky-500/15 font-mono text-[10px] text-sky-300 ring-1 ring-sky-400/30 hover:bg-sky-500/25'
                                : 'text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    {word.text}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[10px] text-zinc-500">
              Click to seek · Shift+Click range · Delete to cut video · Double-click to edit text
            </p>
          </>
        )}

        {isTranscribing && transcribeProgress !== null && (
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              style={{ width: `${Math.max(5, Math.min(100, transcribeProgress))}%` }}
              className="h-full rounded-full bg-gradient-to-r from-[#ff5e3a] to-[#14f195] transition-all duration-200"
            />
          </div>
        )}

        {statusMsg && (
          <p className="mt-2 rounded-lg bg-white/5 px-2 py-1.5 text-[10px] leading-snug text-zinc-300">
            {statusMsg}
          </p>
        )}
      </div>

      {/* Burned-In Captions Styling */}
      <div className="space-y-2.5 border-t border-white/8 pt-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Captions className="h-3.5 w-3.5 text-[#ff8c1a]" />
            Burn-In Captions
          </span>
          <button
            type="button"
            data-testid="toggle-captions-switch"
            role="switch"
            aria-checked={captionsCfg.enabled}
            onClick={() =>
              updateStyle((d) => {
                if (!d.captions) {
                  d.captions = { ...captionsCfg, enabled: true };
                } else {
                  d.captions.enabled = !d.captions.enabled;
                }
              })
            }
            className={`relative h-5 w-9 rounded-full transition ${
              captionsCfg.enabled
                ? 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a]'
                : 'bg-white/15'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition ${
                captionsCfg.enabled ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {captionsCfg.enabled && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              {(['word', 'line'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() =>
                    updateStyle((d) => {
                      if (d.captions) d.captions.mode = m;
                    })
                  }
                  className={`rounded-xl border py-1 text-[11px] font-semibold capitalize ${
                    captionsCfg.mode === m
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400'
                  }`}
                >
                  {m === 'word' ? 'Word Highlight' : 'Line Fade'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(['pill', 'bold', 'minimal'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() =>
                    updateStyle((d) => {
                      if (d.captions) d.captions.style = st;
                    })
                  }
                  className={`rounded-lg border py-1 text-[10px] font-semibold capitalize ${
                    captionsCfg.style === st
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(['top', 'center', 'bottom'] as const).map((pos) => (
                <button
                  key={pos}
                  onClick={() =>
                    updateStyle((d) => {
                      if (d.captions) d.captions.position = pos;
                    })
                  }
                  className={`rounded-lg border py-1 text-[10px] font-semibold capitalize ${
                    captionsCfg.position === pos
                      ? 'border-[#ff5e3a] bg-[#ff5e3a]/20 text-white'
                      : 'border-white/8 bg-black/40 text-zinc-400'
                  }`}
                >
                  {pos}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[11px] text-zinc-400">Highlight Accent</span>
              <div className="flex items-center gap-1.5">
                {['#ff7b54', '#ffd60a', '#14f195', '#38bdf8', '#f472b6'].map((hex) => (
                  <button
                    key={hex}
                    onClick={() =>
                      updateStyle((d) => {
                        if (d.captions) d.captions.highlightColor = hex;
                      })
                    }
                    style={{ backgroundColor: hex }}
                    className={`h-5 w-5 rounded-full border ${
                      captionsCfg.highlightColor === hex
                        ? 'scale-110 border-white ring-2 ring-[#ff5e3a]'
                        : 'border-white/20'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Export Cut-Aligned SRT / VTT Subtitles */}
        {transcript.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              data-testid="export-srt-btn"
              onClick={() => downloadSubtitle('srt')}
              className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/5 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/10"
            >
              <Download className="h-3 w-3 text-[#14f195]" />
              Export .SRT
            </button>
            <button
              data-testid="export-vtt-btn"
              onClick={() => downloadSubtitle('vtt')}
              className="flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/5 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/10"
            >
              <Download className="h-3 w-3 text-sky-400" />
              Export .VTT
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
