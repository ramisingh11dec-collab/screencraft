/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  adaptTextForCursorContext,
  DEFAULT_GLOSSARY_TERMS,
  polishDictatedText,
} from '../src/engine/voiceFlowEngine';

declare const chrome: any;

/**
 * ScreenCraft VoiceFlow In-Page Dictation Pill (Shadow-DOM isolated).
 * Injected on-demand into the active tab when the user clicks "Voice" in the popup.
 * Never steals focus from the active input/chat box; cleans fillers & Custom Glossary;
 * inserts directly at the cursor and copies to clipboard as a safety net.
 */
(() => {
  const HOST_ID = 'screencraft-voiceflow-pill-host';
  const existing = document.getElementById(HOST_ID);
  if (existing) {
    existing.remove();
    return;
  }

  // Remember the element that had focus before the user opened the popup/pill
  let rememberedTarget: HTMLElement | null =
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null;

  const trackFocus = (ev: FocusEvent) => {
    const t = ev.target;
    if (
      t instanceof HTMLElement &&
      t.id !== HOST_ID &&
      (t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t.isContentEditable)
    ) {
      rememberedTarget = t;
    }
  };
  document.addEventListener('focusin', trackFocus, true);

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      .vf-wrap {
        position: fixed;
        bottom: 24px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        pointer-events: none;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, system-ui, sans-serif;
      }
      .vf-bubble {
        max-width: 520px;
        min-width: 240px;
        padding: 10px 16px;
        border-radius: 16px;
        background: rgba(16, 18, 26, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f4f4f5;
        font-size: 13px;
        line-height: 1.45;
        box-shadow: 0 20px 55px rgba(0, 0, 0, 0.55);
        backdrop-filter: blur(20px);
        pointer-events: auto;
        display: none;
      }
      .vf-bubble.show { display: block; }
      .vf-interim { color: #ffbb99; opacity: 0.9; }
      .vf-pill {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 8px 14px;
        border-radius: 999px;
        background: rgba(16, 18, 26, 0.95);
        border: 1px solid rgba(255, 123, 84, 0.45);
        box-shadow: 0 18px 50px rgba(0, 0, 0, 0.65);
        backdrop-filter: blur(20px);
        color: #fff;
        pointer-events: auto;
      }
      .vf-dot {
        width: 9px;
        height: 9px;
        border-radius: 999px;
        background: #ff5e3a;
        box-shadow: 0 0 12px #ff5e3a;
        animation: pulse 1.1s ease-in-out infinite;
      }
      @keyframes pulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.45; transform: scale(0.82); }
      }
      .vf-status { font-size: 12px; font-weight: 700; letter-spacing: -0.01em; }
      .vf-btn {
        border: none;
        border-radius: 999px;
        padding: 5px 12px;
        font-size: 11.5px;
        font-weight: 700;
        cursor: pointer;
        transition: filter 0.12s ease;
      }
      .vf-btn:hover { filter: brightness(1.12); }
      .vf-insert { background: linear-gradient(95deg, #ff5e3a, #ff8c1a); color: #fff; }
      .vf-studio { background: rgba(20, 241, 149, 0.2); color: #a7f3d0; border: 1px solid rgba(20, 241, 149, 0.45); display: none; }
      .vf-cancel { background: rgba(255, 255, 255, 0.1); color: #d4d4d8; }
    </style>
    <div class="vf-wrap">
      <div id="vf-bubble" class="vf-bubble"></div>
      <div class="vf-pill">
        <span id="vf-dot" class="vf-dot"></span>
        <span id="vf-status" class="vf-status">VoiceFlow Listening…</span>
        <button id="vf-studio" class="vf-btn vf-studio" type="button">Open VoiceFlow</button>
        <button id="vf-insert" class="vf-btn vf-insert" type="button">Insert &amp; Copy</button>
        <button id="vf-cancel" class="vf-btn vf-cancel" type="button">Esc</button>
      </div>
    </div>
  `;

  const bubbleEl = shadow.getElementById('vf-bubble')!;
  const dotEl = shadow.getElementById('vf-dot')!;
  const statusEl = shadow.getElementById('vf-status')!;
  const studioBtn = shadow.getElementById('vf-studio') as HTMLButtonElement;
  const insertBtn = shadow.getElementById('vf-insert') as HTMLButtonElement;
  const cancelBtn = shadow.getElementById('vf-cancel') as HTMLButtonElement;

  // Prevent clicking buttons on the pill from stealing focus away from the webpage input
  studioBtn.addEventListener('mousedown', (e) => e.preventDefault());
  insertBtn.addEventListener('mousedown', (e) => e.preventDefault());
  cancelBtn.addEventListener('mousedown', (e) => e.preventDefault());

  let glossary = [...DEFAULT_GLOSSARY_TERMS];
  let language = 'en-US';
  let finalText = '';
  let interimText = '';
  let active = true;
  let rec: any = null;

  const renderBubble = () => {
    const hasContent = Boolean(finalText.trim() || interimText.trim());
    bubbleEl.classList.toggle('show', hasContent);
    bubbleEl.innerHTML = '';
    if (finalText.trim()) {
      const span = document.createElement('span');
      span.textContent = `${finalText.trim()} `;
      bubbleEl.appendChild(span);
    }
    if (interimText.trim()) {
      const span = document.createElement('span');
      span.className = 'vf-interim';
      span.textContent = `${interimText.trim()}…`;
      bubbleEl.appendChild(span);
    }
  };

  const cleanup = () => {
    active = false;
    try {
      rec?.stop();
    } catch {
      // Ignore
    }
    rec = null;
    document.removeEventListener('focusin', trackFocus, true);
    window.removeEventListener('keydown', onEsc, true);
    host.remove();
  };

  const insertIntoActiveField = async (raw: string) => {
    const polished = polishDictatedText(raw, { removeFillers: true, glossary }).text;
    if (!polished) return;

    try {
      await navigator.clipboard?.writeText(polished);
    } catch {
      // Clipboard fallback ignored if blocked
    }

    const target =
      (document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      document.activeElement.id !== HOST_ID
        ? document.activeElement
        : rememberedTarget);

    if (!target) return;

    try {
      target.focus();
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        const start = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        const before = target.value.slice(0, start);
        const after = target.value.slice(end);
        const adapted = adaptTextForCursorContext(polished, before, glossary);
        const proto =
          target instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(target, `${before}${adapted}${after}`);
        else target.value = `${before}${adapted}${after}`;
        const caret = before.length + adapted.length;
        target.setSelectionRange(caret, caret);
        target.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (target.isContentEditable) {
        const sel = window.getSelection();
        const before = sel?.anchorNode?.textContent?.slice(0, sel.anchorOffset) ?? '';
        const adapted = adaptTextForCursorContext(polished, before, glossary);
        document.execCommand('insertText', false, adapted);
      }
    } catch {
      // Text is already safely on clipboard
    }
  };

  const finishAndInsert = async () => {
    const combined = `${finalText} ${interimText}`.trim();
    cleanup();
    if (combined) {
      await insertIntoActiveField(combined);
    }
  };

  const onEsc = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      cleanup();
    }
  };
  window.addEventListener('keydown', onEsc, true);

  insertBtn.addEventListener('click', () => void finishAndInsert());
  cancelBtn.addEventListener('click', cleanup);
  studioBtn.addEventListener('click', () => {
    cleanup();
    try {
      chrome.runtime?.sendMessage({ type: 'SC_OPEN_VOICEFLOW_FALLBACK' });
    } catch {
      // Ignore
    }
  });

  const showFallbackError = (message: string) => {
    active = false;
    dotEl.style.animation = 'none';
    dotEl.style.background = '#f59e0b';
    dotEl.style.boxShadow = 'none';
    statusEl.textContent = message;
    studioBtn.style.display = 'inline-block';
  };

  const startRecognition = () => {
    const w = window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      showFallbackError('Speech unavailable on this site');
      return;
    }
    rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = language;
    let fatalError = false;
    rec.onresult = (ev: any) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        const txt = r[0]?.transcript ?? '';
        if (r.isFinal && txt.trim()) {
          const clean = polishDictatedText(txt, { removeFillers: true, glossary }).text;
          if (clean) finalText = finalText ? `${finalText} ${clean}` : clean;
        } else {
          interim += txt;
        }
      }
      interimText = interim.trim();
      renderBubble();
    };
    rec.onerror = (ev: any) => {
      const code = String(ev?.error || '');
      if (code === 'no-speech' || code === 'aborted') return;
      fatalError = true;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        showFallbackError('Site blocked mic — use VoiceFlow Studio');
      } else if (code === 'network') {
        showFallbackError('Browser speech offline — open Local Whisper');
      } else if (code === 'audio-capture') {
        showFallbackError('No microphone detected');
      } else {
        showFallbackError(`Speech error (${code || 'unknown'})`);
      }
    };
    rec.onend = () => {
      if (active && !fatalError) {
        try {
          rec.start();
        } catch {
          showFallbackError('Dictation paused — open VoiceFlow');
        }
      }
    };
    try {
      rec.start();
    } catch {
      showFallbackError('Could not start mic on this page');
    }
  };

  // Load saved glossary & language if available, then listen immediately
  try {
    chrome.storage?.local?.get('sc_voiceflow_glossary', (res: any) => {
      if (Array.isArray(res?.sc_voiceflow_glossary) && res.sc_voiceflow_glossary.length > 0) {
        glossary = res.sc_voiceflow_glossary;
      }
      startRecognition();
    });
  } catch {
    startRecognition();
  }
})();
