import type { TranscriptWord } from '@shared/types';

export interface GlossaryReplacement {
  from: string;
  to: string;
}

export interface GlossaryResult {
  text: string;
  replacementsCount: number;
  matches: GlossaryReplacement[];
}

export interface VoiceFlowHistoryItem {
  id: string;
  text: string;
  createdAt: string;
  wordCount: number;
  durationMs: number;
  wpm: number;
  fillersRemoved: number;
  glossaryFixes: number;
  language: string;
}

export interface VoiceFlowStats {
  totalWords: number;
  totalDurationMs: number;
  totalSessions: number;
  totalFillersRemoved: number;
  totalGlossaryFixes: number;
  dailyWords: Record<string, number>; // YYYY-MM-DD -> word count
  history: VoiceFlowHistoryItem[];
}

export interface VoiceFlowSettings {
  language: string;
  removeFillers: boolean;
  glossary: string[];
  autoCopy: boolean;
}

const SETTINGS_KEY = 'screencraft_voiceflow_settings_v1';
const STATS_KEY = 'screencraft_voiceflow_stats_v1';

export const DEFAULT_GLOSSARY_TERMS = [
  'ScreenCraft',
  'WebCodecs',
  'Mediabunny',
  'TypeScript',
  'GitHub',
  'Tailwind',
];

export const VOICEFLOW_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'pt-BR', label: 'Portuguese' },
  { code: 'it-IT', label: 'Italian' },
  { code: 'nl-NL', label: 'Dutch' },
  { code: 'pl-PL', label: 'Polish' },
  { code: 'ja-JP', label: 'Japanese' },
];

export function loadVoiceFlowSettings(): VoiceFlowSettings {
  const defaults: VoiceFlowSettings = {
    language: 'en-US',
    removeFillers: true,
    glossary: [...DEFAULT_GLOSSARY_TERMS],
    autoCopy: true,
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<VoiceFlowSettings>;
    return {
      language: typeof parsed.language === 'string' ? parsed.language : defaults.language,
      removeFillers: parsed.removeFillers ?? defaults.removeFillers,
      glossary: Array.isArray(parsed.glossary)
        ? parsed.glossary.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
        : defaults.glossary,
      autoCopy: parsed.autoCopy ?? defaults.autoCopy,
    };
  } catch {
    return defaults;
  }
}

export function saveVoiceFlowSettings(settings: VoiceFlowSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors
  }
}

export function loadVoiceFlowStats(): VoiceFlowStats {
  const empty: VoiceFlowStats = {
    totalWords: 0,
    totalDurationMs: 0,
    totalSessions: 0,
    totalFillersRemoved: 0,
    totalGlossaryFixes: 0,
    dailyWords: {},
    history: [],
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return empty;
    const raw = window.localStorage.getItem(STATS_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<VoiceFlowStats>;
    return {
      totalWords: Number(parsed.totalWords) || 0,
      totalDurationMs: Number(parsed.totalDurationMs) || 0,
      totalSessions: Number(parsed.totalSessions) || 0,
      totalFillersRemoved: Number(parsed.totalFillersRemoved) || 0,
      totalGlossaryFixes: Number(parsed.totalGlossaryFixes) || 0,
      dailyWords: parsed.dailyWords && typeof parsed.dailyWords === 'object' ? parsed.dailyWords : {},
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 25) : [],
    };
  } catch {
    return empty;
  }
}

export function saveVoiceFlowStats(stats: VoiceFlowStats): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // Ignore quota errors
  }
}

export function clearVoiceFlowStats(): VoiceFlowStats {
  const empty: VoiceFlowStats = {
    totalWords: 0,
    totalDurationMs: 0,
    totalSessions: 0,
    totalFillersRemoved: 0,
    totalGlossaryFixes: 0,
    dailyWords: {},
    history: [],
  };
  saveVoiceFlowStats(empty);
  return empty;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function levenshtein(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  const dp = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) dp[j] = j;
  for (let i = 1; i <= la; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= lb; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[lb];
}

function phoneticKey(word: string): string {
  const clean = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (clean.length <= 2) return clean;
  return clean
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/([a-z])\1+/g, '$1');
}

function splitCamelOrPascal(term: string): string[] {
  return term
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Applies the user's Custom Vocabulary / Brand Glossary to dictated text or captions:
 * 1. Matches spaced/hyphenated compound pronunciations ("screen craft" -> "ScreenCraft", "web codecs" -> "WebCodecs").
 * 2. Matches exact case-insensitive words ("github" -> "GitHub").
 * 3. Matches close phonetic/edit-distance near-misses for multi-syllable technical terms ("mediabuny" -> "Mediabunny").
 */
export function applyCustomGlossary(
  inputText: string,
  glossaryTerms: string[],
): GlossaryResult {
  if (!inputText || glossaryTerms.length === 0) {
    return { text: inputText, replacementsCount: 0, matches: [] };
  }

  let output = inputText;
  const matches: GlossaryReplacement[] = [];
  const cleanedTerms = Array.from(
    new Set(glossaryTerms.map((t) => t.trim()).filter((t) => t.length >= 2)),
  ).sort((a, b) => b.length - a.length);

  // Pass 1: Spaced/hyphenated compounds & case-insensitive exact matches
  for (const term of cleanedTerms) {
    const parts = splitCamelOrPascal(term);
    if (parts.length >= 2) {
      const spacedPattern = new RegExp(
        `\\b${parts.map(escapeRegExp).join('[\\s-]+')}\\b`,
        'gi',
      );
      output = output.replace(spacedPattern, (matched) => {
        if (matched === term) return matched;
        matches.push({ from: matched, to: term });
        return term;
      });
    }

    const exactPattern = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'gi');
    output = output.replace(exactPattern, (matched) => {
      if (matched === term) return matched;
      matches.push({ from: matched, to: term });
      return term;
    });
  }

  // Pass 1b: Overlapping adjacent 2-word flat compound match ("over tail scale" -> "over Tailscale")
  const flatTargets = cleanedTerms
    .filter((t) => !t.includes(' ') && t.length >= 6)
    .map((term) => ({
      term,
      lower: term.toLowerCase(),
      pKey: phoneticKey(term),
    }));

  if (flatTargets.length > 0) {
    const tokens = output.split(/([A-Za-z]+)/);
    const rebuilt: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const a = tokens[i];
      const sep = tokens[i + 1];
      const b = tokens[i + 2];
      if (
        a &&
        /^[A-Za-z]{2,}$/.test(a) &&
        sep !== undefined &&
        /^[\s-]+$/.test(sep) &&
        b &&
        /^[A-Za-z]{2,}$/.test(b)
      ) {
        const joined = `${a}${b}`.toLowerCase();
        const joinedKey = phoneticKey(joined);
        const hit = flatTargets.find(
          (target) =>
            joined === target.lower ||
            (target.lower.length >= 7 &&
              joinedKey === target.pKey &&
              levenshtein(joined, target.lower) <= 2),
        );
        if (hit && `${a}${sep}${b}` !== hit.term) {
          matches.push({ from: `${a}${sep}${b}`, to: hit.term });
          rebuilt.push(hit.term);
          i += 2;
          continue;
        }
      }
      rebuilt.push(a);
    }
    output = rebuilt.join('');
  }

  // Pass 2: Close phonetic / 1-char near-miss repair on single-token technical jargon (>= 6 chars)
  const phoneticTargets = cleanedTerms
    .filter((t) => !t.includes(' ') && t.length >= 6)
    .map((term) => ({
      term,
      lower: term.toLowerCase(),
      pKey: phoneticKey(term),
    }));

  if (phoneticTargets.length > 0) {
    output = output.replace(/\b[A-Za-z][A-Za-z0-9'-]{4,}\b/g, (token) => {
      const lower = token.toLowerCase();
      // Skip if already matched exact term
      if (phoneticTargets.some((t) => t.term === token)) return token;
      const tokKey = phoneticKey(token);
      for (const target of phoneticTargets) {
        if (Math.abs(target.lower.length - lower.length) > 2) continue;
        const dist = levenshtein(lower, target.lower);
        const keyDist = levenshtein(tokKey, target.pKey);
        if (
          dist === 1 ||
          (target.lower.length >= 8 && dist <= 2 && keyDist <= 1) ||
          (tokKey === target.pKey && tokKey.length >= 5)
        ) {
          if (token !== target.term) {
            matches.push({ from: token, to: target.term });
            return target.term;
          }
        }
      }
      return token;
    });
  }

  return {
    text: output,
    replacementsCount: matches.length,
    matches,
  };
}

/**
 * Strips spoken filler hesitations (um, uh, erm, hmm, "you know,") while preserving
 * capitalization, sentence flow, and punctuation.
 */
export function stripSpokenFillers(rawText: string): {
  text: string;
  fillersRemoved: number;
} {
  if (!rawText.trim()) return { text: '', fillersRemoved: 0 };

  let fillersRemoved = 0;
  let cleaned = rawText;

  // Parenthetical hesitation fillers bounded by commas on both sides: ", uh," -> " "
  cleaned = cleaned.replace(
    /,\s*(?:um+|uh+|er+m?|ah+|hm+|you know|i mean)\s*,/gi,
    () => {
      fillersRemoved++;
      return ' ';
    },
  );

  // Multi-word discourse fillers (when bounded by punctuation or start of sentence)
  cleaned = cleaned.replace(
    /(^|[\s,;.!?])(?:you know|i mean)(?:,)?(?=\s|[.!?]|$)/gi,
    (_m, lead: string) => {
      fillersRemoved++;
      return lead;
    },
  );

  // Single-word hesitation fillers
  cleaned = cleaned.replace(
    /(^|[\s,;.!?])(?:um+|uh+|er+m?|ah+|hm+)(?:,)?(?=\s|[.!?]|$)/gi,
    (_m, lead: string) => {
      fillersRemoved++;
      return lead;
    },
  );

  // Clean orphaned punctuation & redundant whitespace
  cleaned = cleaned
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/([.!?]\s*),+\s*/g, '$1')
    .replace(/^\s*[,;]+\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Restore sentence-initial capitalization after removing leading filler
  cleaned = cleaned.replace(/(^|[.!?]\s+)([a-z])/g, (_m, prefix: string, ch: string) => {
    return `${prefix}${ch.toUpperCase()}`;
  });

  return { text: cleaned, fillersRemoved };
}

/**
 * Adapts dictated text cleanly to the surrounding character before the cursor:
 * - Inserts a leading space after alphanumeric/closing punctuation
 * - Avoids leading space after whitespace, start of line, or opening brackets `([{"'`
 * - Lowercases an auto-capitalized first word when continuing mid-sentence (unless glossary proper noun or "I")
 */
export function adaptTextForCursorContext(
  text: string,
  textBeforeCursor: string,
  glossaryTerms: string[] = [],
): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (!textBeforeCursor) return trimmed;

  const lastChar = textBeforeCursor[textBeforeCursor.length - 1];
  const needsSpace = !/[\s([{'"`/\\-]/.test(lastChar);

  // Check whether we're continuing mid-sentence (preceded by non-terminal character)
  const trimmedBefore = textBeforeCursor.trimEnd();
  const prevNonSpace = trimmedBefore[trimmedBefore.length - 1] ?? '';
  const isMidSentence = Boolean(prevNonSpace && !/[.!?\n:]/.test(prevNonSpace));

  let result = trimmed;
  if (isMidSentence) {
    const firstWordMatch = /^([A-Za-z]+)/.exec(result);
    if (firstWordMatch) {
      const firstWord = firstWordMatch[1];
      const isGlossaryProper = glossaryTerms.some((g) => g === firstWord);
      const isAcronym = firstWord.length >= 2 && firstWord === firstWord.toUpperCase();
      if (firstWord !== 'I' && !isGlossaryProper && !isAcronym) {
        result = firstWord[0].toLowerCase() + result.slice(1);
      }
    }
  }

  return needsSpace ? ` ${result}` : result;
}

/**
 * Full VoiceFlow text polish pipeline: filler stripping + Custom Glossary brand repair.
 */
export function polishDictatedText(
  rawText: string,
  options: { removeFillers: boolean; glossary: string[] },
): {
  text: string;
  fillersRemoved: number;
  glossaryFixes: number;
  matches: GlossaryReplacement[];
} {
  let working = rawText.trim();
  let fillersRemoved = 0;

  if (options.removeFillers) {
    const stripped = stripSpokenFillers(working);
    working = stripped.text;
    fillersRemoved = stripped.fillersRemoved;
  }

  const gloss = applyCustomGlossary(working, options.glossary);
  return {
    text: gloss.text,
    fillersRemoved,
    glossaryFixes: gloss.replacementsCount,
    matches: gloss.matches,
  };
}

/**
 * Applies Custom Glossary spelling fixes across every spoken word in a Studio TranscriptWord[].
 * Also repairs two-word split compounds (e.g. ["screen", "craft"] -> merged "ScreenCraft").
 */
export function applyGlossaryToTranscriptWords(
  words: TranscriptWord[],
  glossaryTerms: string[],
): { words: TranscriptWord[]; fixCount: number } {
  if (words.length === 0 || glossaryTerms.length === 0) {
    return { words, fixCount: 0 };
  }

  const compoundMap = new Map<string, string>();
  const flatJoinedMap = new Map<string, string>();
  for (const term of glossaryTerms) {
    const parts = splitCamelOrPascal(term);
    if (parts.length === 2) {
      compoundMap.set(`${parts[0].toLowerCase()} ${parts[1].toLowerCase()}`, term);
    }
    if (!term.includes(' ') && term.length >= 6) {
      flatJoinedMap.set(term.toLowerCase(), term);
    }
  }

  const next: TranscriptWord[] = [];
  let fixCount = 0;

  for (let i = 0; i < words.length; i++) {
    const curr = words[i];
    if (curr.isPause || curr.deleted) {
      next.push(curr);
      continue;
    }

    // Check 2-word split compound ("screen" + "craft" -> "ScreenCraft", "tail" + "scale" -> "Tailscale")
    const peek = words[i + 1];
    if (peek && !peek.isPause && !peek.deleted) {
      const aClean = curr.text.toLowerCase().replace(/[^a-z0-9]/g, '');
      const bClean = peek.text.toLowerCase().replace(/[^a-z0-9]/g, '');
      const trailPunct = peek.text.match(/[.,!?;:]+$/)?.[0] ?? '';
      const matchedCompound =
        compoundMap.get(`${aClean} ${bClean}`) ?? flatJoinedMap.get(`${aClean}${bClean}`);
      if (matchedCompound) {
        next.push({
          ...curr,
          text: `${matchedCompound}${trailPunct}`,
          endMs: peek.endMs,
        });
        fixCount++;
        i++;
        continue;
      }
    }

    const res = applyCustomGlossary(curr.text, glossaryTerms);
    if (res.replacementsCount > 0) {
      fixCount += res.replacementsCount;
      next.push({ ...curr, text: res.text });
    } else {
      next.push(curr);
    }
  }

  return { words: next, fixCount };
}

/**
 * Converts a live spoken phrase with start/end ms into word-level TranscriptWord items
 * synchronized with ScreenCraft's video timeline.
 */
export function phraseToTimedTranscriptWords(
  phrase: string,
  startMs: number,
  endMs: number,
  glossary: string[] = [],
): TranscriptWord[] {
  const glossed = applyCustomGlossary(phrase.trim(), glossary).text;
  const tokens = glossed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const safeStart = Math.max(0, Math.round(startMs));
  const safeEnd = Math.max(safeStart + tokens.length * 140, Math.round(endMs));
  const span = safeEnd - safeStart;
  const totalChars = Math.max(1, tokens.reduce((s, t) => s + t.length, 0));

  const words: TranscriptWord[] = [];
  let cursor = safeStart;
  const fillerSet = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'erm', 'ah', 'hmm', 'like']);

  tokens.forEach((tok, idx) => {
    const share = Math.max(80, Math.round((tok.length / totalChars) * span));
    const wEnd = idx === tokens.length - 1 ? safeEnd : Math.min(safeEnd, cursor + share);
    const norm = tok.toLowerCase().replace(/[^a-z]/g, '');
    words.push({
      id: `live_${safeStart}_${idx}`,
      text: tok,
      startMs: cursor,
      endMs: Math.max(cursor + 80, wEnd),
      isFiller: fillerSet.has(norm),
    });
    cursor = wEnd;
  });

  return words;
}

/**
 * Records a completed dictation session into local VoiceFlow stats & returns updated metrics.
 */
export function recordVoiceFlowSession(
  current: VoiceFlowStats,
  entry: {
    text: string;
    durationMs: number;
    fillersRemoved: number;
    glossaryFixes: number;
    language: string;
  },
  nowDate = new Date(),
): VoiceFlowStats {
  const wordCount = entry.text.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount === 0) return current;

  const safeDurMs = Math.max(500, Math.round(entry.durationMs));
  const wpm = Math.max(1, Math.round((wordCount / (safeDurMs / 1000)) * 60));
  const dayKey = nowDate.toISOString().slice(0, 10);

  const item: VoiceFlowHistoryItem = {
    id: `vf_${nowDate.getTime()}_${Math.random().toString(36).slice(2, 6)}`,
    text: entry.text.trim(),
    createdAt: nowDate.toISOString(),
    wordCount,
    durationMs: safeDurMs,
    wpm,
    fillersRemoved: entry.fillersRemoved,
    glossaryFixes: entry.glossaryFixes,
    language: entry.language,
  };

  const next: VoiceFlowStats = {
    totalWords: current.totalWords + wordCount,
    totalDurationMs: current.totalDurationMs + safeDurMs,
    totalSessions: current.totalSessions + 1,
    totalFillersRemoved: current.totalFillersRemoved + entry.fillersRemoved,
    totalGlossaryFixes: current.totalGlossaryFixes + entry.glossaryFixes,
    dailyWords: {
      ...current.dailyWords,
      [dayKey]: (current.dailyWords[dayKey] ?? 0) + wordCount,
    },
    history: [item, ...current.history].slice(0, 25),
  };

  saveVoiceFlowStats(next);
  return next;
}

/**
 * Computes time saved vs typing at 40 WPM, average speaking pace, and active daily streak.
 */
export function computeVoiceFlowMetrics(
  stats: VoiceFlowStats,
  today = new Date(),
): {
  timeSavedMinutes: number;
  avgWpm: number;
  currentStreakDays: number;
} {
  const typingSec = (stats.totalWords / 40) * 60;
  const speakingSec = stats.totalDurationMs / 1000;
  const timeSavedMinutes = Math.max(0, Math.round((typingSec - speakingSec) / 60));
  const avgWpm =
    speakingSec > 0 ? Math.round((stats.totalWords / speakingSec) * 60) : 0;

  let streak = 0;
  const cursor = new Date(today);
  for (let i = 0; i < 365; i++) {
    const key = cursor.toISOString().slice(0, 10);
    if ((stats.dailyWords[key] ?? 0) > 0) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else if (i === 0) {
      // Allow streak to continue if user hasn't dictated yet today
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  return { timeSavedMinutes, avgWpm, currentStreakDays: streak };
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function isLiveSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/**
 * Lightweight live browser/Chromium speech recognition controller with automatic
 * restart across pauses and strict cleanup (zero lingering mic hardware when stopped).
 */
export function createLiveSpeechController(opts: {
  language: string;
  onInterim: (text: string) => void;
  onFinalPhrase: (phrase: string, startedPerfMs: number, endedPerfMs: number) => void;
  onError?: (err: string) => void;
  onStateChange?: (listening: boolean) => void;
}): { start: () => boolean; stop: () => void } {
  let active = false;
  let rec: SpeechRecognitionLike | null = null;
  let phraseStartPerf = performance.now();

  const spawn = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return false;

    const inst = new Ctor();
    inst.continuous = true;
    inst.interimResults = true;
    inst.lang = opts.language || 'en-US';
    phraseStartPerf = performance.now();

    inst.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = res[0]?.transcript ?? '';
        if (res.isFinal) {
          const endPerf = performance.now();
          if (txt.trim()) {
            opts.onFinalPhrase(txt.trim(), phraseStartPerf, endPerf);
          }
          phraseStartPerf = endPerf;
        } else {
          interim += txt;
        }
      }
      opts.onInterim(interim.trim());
    };

    inst.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        active = false;
        opts.onStateChange?.(false);
        opts.onError?.('Microphone permission denied for live speech recognition.');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        opts.onError?.(`Speech engine notice: ${ev.error}`);
      }
    };

    inst.onend = () => {
      if (active) {
        // Seamlessly continue listening across natural speech pauses
        try {
          inst.start();
        } catch {
          active = false;
          opts.onStateChange?.(false);
        }
      } else {
        opts.onStateChange?.(false);
      }
    };

    rec = inst;
    try {
      inst.start();
      return true;
    } catch {
      return false;
    }
  };

  return {
    start: () => {
      if (active) return true;
      active = true;
      const ok = spawn();
      if (!ok) {
        active = false;
        opts.onError?.('Live speech recognition is unavailable in this browser runtime — you can still type or paste text below to run Glossary & Filler cleanup.');
        return false;
      }
      opts.onStateChange?.(true);
      return true;
    },
    stop: () => {
      active = false;
      try {
        rec?.stop();
      } catch {
        // Ignore stop errors
      }
      rec = null;
      opts.onInterim('');
      opts.onStateChange?.(false);
    },
  };
}
