/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

interface ActiveSession {
  mode: 'offscreen-tab' | 'studio-tab' | null;
  recording: boolean;
  studioTabId?: number;
  targetTabId?: number;
  overlayTabId?: number;
  streamId?: string;
  targetTabTitle?: string;
  startedWallMs?: number;
  paused: boolean;
  pausedAccumMs: number;
  pauseStartWallMs?: number;
  micEnabled: boolean;
  micDeviceId?: string;
  camDeviceId?: string;
  systemAudioEnabled: boolean;
  countdownEnabled: boolean;
  pushToTalk: boolean;
  webcamEnabled: boolean;
}

const session: ActiveSession = {
  mode: null,
  recording: false,
  paused: false,
  pausedAccumMs: 0,
  micEnabled: true,
  systemAudioEnabled: false,
  countdownEnabled: true,
  pushToTalk: false,
  webcamEnabled: false,
};

const SESSION_STORAGE_KEY = 'sc_active_session_v4';

function isScriptableUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

function getSessionElapsedMs(): number {
  if (!session.startedWallMs) return 0;
  const extraPause =
    session.paused && session.pauseStartWallMs ? Date.now() - session.pauseStartWallMs : 0;
  return Math.max(0, Date.now() - session.startedWallMs - session.pausedAccumMs - extraPause);
}

async function persistSession(): Promise<void> {
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({
        [SESSION_STORAGE_KEY]: {
          mode: session.mode,
          recording: session.recording,
          studioTabId: session.studioTabId,
          targetTabId: session.targetTabId,
          overlayTabId: session.overlayTabId,
          targetTabTitle: session.targetTabTitle,
          startedWallMs: session.startedWallMs,
          paused: session.paused,
          pausedAccumMs: session.pausedAccumMs,
          pauseStartWallMs: session.pauseStartWallMs,
          micEnabled: session.micEnabled,
          pushToTalk: session.pushToTalk,
          webcamEnabled: session.webcamEnabled,
          camDeviceId: session.camDeviceId,
        },
      });
    }
  } catch {
    // Ignore storage.session errors
  }
}

async function restoreSessionIfNeeded(): Promise<void> {
  if (session.mode !== null) return;
  try {
    if (chrome.storage?.session) {
      const data = await chrome.storage.session.get(SESSION_STORAGE_KEY);
      const saved = data?.[SESSION_STORAGE_KEY];
      if (saved && saved.mode) {
        Object.assign(session, saved);
      }
    }
  } catch {
    // Ignore restore errors
  }
}

async function clearPersistedSession(): Promise<void> {
  session.mode = null;
  session.recording = false;
  session.paused = false;
  session.pausedAccumMs = 0;
  session.pauseStartWallMs = undefined;
  session.startedWallMs = undefined;
  session.streamId = undefined;
  session.targetTabId = undefined;
  session.overlayTabId = undefined;
  session.studioTabId = undefined;
  setRecordingBadge(false);
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.remove(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

async function mountOverlayOnTab(
  tabId: number,
  options?: { countdownSeconds?: number; warning?: string },
): Promise<boolean> {
  if (typeof tabId !== 'number' || tabId === session.studioTabId) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !isScriptableUrl(tab.url)) return false;

    if (session.overlayTabId && session.overlayTabId !== tabId) {
      sendTabMessageSafe(session.overlayTabId, { type: 'SC_OVERLAY_TEARDOWN' });
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content-studio-overlay.js'],
    });

    session.overlayTabId = tabId;
    if (session.mode === 'studio-tab' && tab.title) {
      session.targetTabTitle = tab.title;
    }
    await persistSession();

    if (options?.countdownSeconds && options.countdownSeconds > 0) {
      sendTabMessageSafe(tabId, {
        type: 'SC_OVERLAY_START_COUNTDOWN',
        seconds: options.countdownSeconds,
        micEnabled: session.micEnabled,
        pushToTalk: session.pushToTalk,
        webcamEnabled: session.webcamEnabled,
        camDeviceId: session.camDeviceId,
      });
    } else {
      sendTabMessageSafe(tabId, {
        type: 'SC_OVERLAY_RECORDING_STARTED',
        micEnabled: session.micEnabled,
        pushToTalk: session.pushToTalk,
        webcamEnabled: session.webcamEnabled,
        camDeviceId: session.camDeviceId,
        elapsedMs: getSessionElapsedMs(),
        paused: session.paused,
        warning: options?.warning,
      });
    }
    return true;
  } catch {
    return false;
  }
}

async function mountOverlayOnActiveWebTab(options?: { countdownSeconds?: number }): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const activeTab = tabs?.[0];
    if (
      activeTab &&
      typeof activeTab.id === 'number' &&
      activeTab.id !== session.studioTabId &&
      isScriptableUrl(activeTab.url)
    ) {
      await mountOverlayOnTab(activeTab.id, options);
      return;
    }
    // Fallback: if Studio tab is still focused, check if original targetTabId is valid
    if (typeof session.targetTabId === 'number' && session.targetTabId !== session.studioTabId) {
      await mountOverlayOnTab(session.targetTabId, options);
    }
  } catch {
    // Non-fatal
  }
}

async function forceStopOffscreenAndCleanup(): Promise<void> {
  const tabToClean = session.targetTabId;
  sendTabMessageSafe(tabToClean, { type: 'SC_OVERLAY_TEARDOWN' });
  await new Promise<void>((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_DISCARD' }, () => {
        void chrome.runtime?.lastError;
        resolve();
      });
    } catch {
      resolve();
    }
    setTimeout(resolve, 600);
  });
  await closeOffscreenDocument();
  await clearPersistedSession();
}

function setRecordingBadge(active: boolean, paused = false): void {
  if (!chrome.action) return;
  if (active) {
    chrome.action.setBadgeText({ text: paused ? 'II' : 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: paused ? '#f59e0b' : '#ff453a' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  if (typeof chrome.runtime.getContexts === 'function') {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA'],
      justification: 'Record active browser tab video and microphone locally with MediaRecorder',
    });
  } catch (err) {
    // Ignore "Only a single offscreen document may be created" race
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('single offscreen')) throw err;
  }
}

async function closeOffscreenDocument(): Promise<void> {
  try {
    await chrome.offscreen.closeDocument();
  } catch {
    // Already closed
  }
}

function sendTabMessageSafe(tabId: number | undefined, payload: unknown): void {
  if (typeof tabId !== 'number') return;
  chrome.tabs.sendMessage(tabId, payload, () => {
    void chrome.runtime.lastError;
  });
}

async function beginOffscreenMediaCapture(): Promise<void> {
  if (session.mode !== 'offscreen-tab' || !session.streamId || typeof session.targetTabId !== 'number') {
    return;
  }
  await ensureOffscreenDocument();
  const res = await new Promise<{ ok: boolean; warning?: string; error?: string }>((resolve) => {
    chrome.runtime.sendMessage(
      {
        type: 'SC_OFFSCREEN_START',
        streamId: session.streamId,
        tabId: session.targetTabId,
        title: session.targetTabTitle,
        micEnabled: session.micEnabled,
        micDeviceId: session.micDeviceId,
        systemAudioEnabled: session.systemAudioEnabled,
        pushToTalk: session.pushToTalk,
      },
      (response: any) => resolve(response || { ok: false, error: 'Offscreen recorder did not respond' }),
    );
  });

  if (!res.ok) {
    sendTabMessageSafe(session.targetTabId, {
      type: 'SC_OVERLAY_TEARDOWN',
      toast: res.error || 'Could not start tab capture',
    });
    await closeOffscreenDocument();
    await clearPersistedSession();
    return;
  }

  setRecordingBadge(true, false);
  session.recording = true;
  session.startedWallMs = Date.now();
  session.paused = false;
  session.pausedAccumMs = 0;
  session.pauseStartWallMs = undefined;
  session.overlayTabId = session.targetTabId;
  await persistSession();
  sendTabMessageSafe(session.targetTabId, {
    type: 'SC_OVERLAY_RECORDING_STARTED',
    micEnabled: session.micEnabled && !res.warning,
    pushToTalk: session.pushToTalk,
    webcamEnabled: session.webcamEnabled,
    camDeviceId: session.camDeviceId,
    elapsedMs: 0,
    paused: false,
    warning: res.warning,
  });
}

chrome.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: (res?: any) => void) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'SC_GET_STATUS') {
    void (async () => {
      await restoreSessionIfNeeded();
      sendResponse({
        recording:
          session.mode === 'offscreen-tab' ||
          (session.mode === 'studio-tab' && session.recording),
        mode: session.mode,
        targetTabTitle: session.targetTabTitle,
      });
    })();
    return true;
  }

  if (msg.type === 'SC_STOP_ACTIVE_RECORDING') {
    void (async () => {
      await restoreSessionIfNeeded();
      if (session.mode === 'offscreen-tab') {
        setRecordingBadge(false);
        sendTabMessageSafe(session.targetTabId, { type: 'SC_OVERLAY_TEARDOWN' });
        chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_STOP' }, () => {
          void chrome.runtime?.lastError;
        });
        // Safety net: ensure offscreen document & mic ALWAYS close even if MediaRecorder hangs
        setTimeout(() => {
          if (session.mode === 'offscreen-tab') {
            void forceStopOffscreenAndCleanup();
          }
        }, 3500);
      } else if (session.mode === 'studio-tab' && session.recording) {
        const studioTabId = session.studioTabId;
        const overlayTabId = session.overlayTabId ?? session.targetTabId;
        setRecordingBadge(false);
        sendTabMessageSafe(overlayTabId, { type: 'SC_OVERLAY_TEARDOWN' });
        sendTabMessageSafe(studioTabId, { type: 'SC_STUDIO_OVERLAY_CMD', command: 'stop' });
        if (typeof studioTabId === 'number') {
          chrome.tabs.update(studioTabId, { active: true }, () => {
            void chrome.runtime.lastError;
          });
        }
        session.recording = false;
        session.overlayTabId = undefined;
        await persistSession();
      } else {
        await forceStopOffscreenAndCleanup();
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  // Heartbeat from offscreen recorder: verify target tab is still open, else release mic immediately!
  if (msg.type === 'SC_OFFSCREEN_HEARTBEAT') {
    const tabId = msg.tabId;
    if (typeof tabId === 'number') {
      chrome.tabs.get(tabId, (tab: any) => {
        if (chrome.runtime.lastError || !tab) {
          void forceStopOffscreenAndCleanup();
        }
      });
    }
    return false;
  }

  // 1-Click Zero-Tab-Switch Recording launched from Popup!
  if (msg.type === 'SC_START_TAB_CAPTURE') {
    void (async () => {
      try {
        session.mode = 'offscreen-tab';
        session.targetTabId = msg.targetTabId;
        session.streamId = msg.streamId;
        session.targetTabTitle = msg.targetTabTitle || 'Tab Recording';
        session.micEnabled = Boolean(msg.micEnabled);
        session.micDeviceId = msg.micDeviceId || undefined;
        session.camDeviceId = msg.camDeviceId || undefined;
        session.systemAudioEnabled = Boolean(msg.systemAudioEnabled);
        session.countdownEnabled = Boolean(msg.countdownEnabled);
        session.pushToTalk = Boolean(msg.pushToTalk);
        session.webcamEnabled = Boolean(msg.webcamEnabled);
        await persistSession();

        if (session.countdownEnabled) {
          sendTabMessageSafe(session.targetTabId, {
            type: 'SC_OVERLAY_START_COUNTDOWN',
            seconds: 3,
            micEnabled: session.micEnabled,
            pushToTalk: session.pushToTalk,
            webcamEnabled: session.webcamEnabled,
            camDeviceId: session.camDeviceId,
          });
        } else {
          await beginOffscreenMediaCapture();
        }
        sendResponse({ ok: true });
      } catch (err) {
        session.mode = null;
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  // Countdown finished on the recorded tab -> start actual MediaRecorder in offscreen doc
  if (msg.type === 'SC_OVERLAY_COUNTDOWN_DONE') {
    void beginOffscreenMediaCapture();
    sendResponse({ ok: true });
    return false;
  }

  // Countdown canceled before recording began
  if (msg.type === 'SC_OVERLAY_COUNTDOWN_CANCELED') {
    if (session.mode === 'studio-tab') {
      sendTabMessageSafe(session.studioTabId, { type: 'SC_STUDIO_OVERLAY_CMD', command: 'discard' });
      sendTabMessageSafe(session.overlayTabId ?? session.targetTabId, { type: 'SC_OVERLAY_TEARDOWN' });
      session.recording = false;
      session.overlayTabId = undefined;
      void persistSession();
    } else {
      void forceStopOffscreenAndCleanup();
    }
    sendResponse({ ok: true });
    return false;
  }

  // Toolbar controls from the in-page Shadow DOM floating dock (works in BOTH Tab & Screen modes!)
  if (msg.type === 'SC_OVERLAY_CMD') {
    const cmd = msg.command as string;
    void (async () => {
      await restoreSessionIfNeeded();
      if (session.mode === 'offscreen-tab') {
        if (cmd === 'pause') {
          session.paused = true;
          session.pauseStartWallMs = Date.now();
          setRecordingBadge(true, true);
          await persistSession();
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_PAUSE' });
        } else if (cmd === 'resume') {
          if (session.pauseStartWallMs) {
            session.pausedAccumMs += Date.now() - session.pauseStartWallMs;
            session.pauseStartWallMs = undefined;
          }
          session.paused = false;
          setRecordingBadge(true, false);
          await persistSession();
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_RESUME' });
        } else if (cmd === 'set-mic') {
          session.micEnabled = Boolean(msg.enabled);
          await persistSession();
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_SET_MIC', enabled: Boolean(msg.enabled) });
        } else if (cmd === 'restart') {
          session.startedWallMs = Date.now();
          session.paused = false;
          session.pausedAccumMs = 0;
          session.pauseStartWallMs = undefined;
          await persistSession();
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_RESET_CHUNKS' });
        } else if (cmd === 'stop') {
          setRecordingBadge(false);
          sendTabMessageSafe(session.targetTabId, { type: 'SC_OVERLAY_TEARDOWN' });
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_STOP' });
        } else if (cmd === 'discard') {
          await forceStopOffscreenAndCleanup();
        }
      } else if (session.mode === 'studio-tab') {
        if (cmd === 'pause') {
          session.paused = true;
          session.pauseStartWallMs = Date.now();
          setRecordingBadge(true, true);
          await persistSession();
          sendTabMessageSafe(session.studioTabId, { type: 'SC_STUDIO_OVERLAY_CMD', command: 'pause' });
        } else if (cmd === 'resume') {
          if (session.pauseStartWallMs) {
            session.pausedAccumMs += Date.now() - session.pauseStartWallMs;
            session.pauseStartWallMs = undefined;
          }
          session.paused = false;
          setRecordingBadge(true, false);
          await persistSession();
          sendTabMessageSafe(session.studioTabId, { type: 'SC_STUDIO_OVERLAY_CMD', command: 'resume' });
        } else if (cmd === 'set-mic') {
          session.micEnabled = Boolean(msg.enabled);
          await persistSession();
          sendTabMessageSafe(session.studioTabId, {
            type: 'SC_STUDIO_OVERLAY_CMD',
            command: 'set-mic',
            enabled: Boolean(msg.enabled),
          });
        } else if (cmd === 'restart') {
          session.startedWallMs = Date.now();
          session.paused = false;
          session.pausedAccumMs = 0;
          session.pauseStartWallMs = undefined;
          await persistSession();
          sendTabMessageSafe(session.studioTabId, { type: 'SC_STUDIO_OVERLAY_CMD', command: 'restart' });
        } else if (cmd === 'stop' || cmd === 'discard') {
          const studioTabId = session.studioTabId;
          const overlayTabId = session.overlayTabId ?? session.targetTabId;
          setRecordingBadge(false);
          sendTabMessageSafe(overlayTabId, { type: 'SC_OVERLAY_TEARDOWN' });
          sendTabMessageSafe(studioTabId, { type: 'SC_STUDIO_OVERLAY_CMD', command: cmd });
          session.recording = false;
          session.overlayTabId = undefined;
          await persistSession();
          if (typeof studioTabId === 'number') {
            chrome.tabs.update(studioTabId, { active: true }, () => {
              void chrome.runtime.lastError;
            });
          }
        }
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  // Offscreen recorder saved finished video + telemetry to IndexedDB -> open Studio Editor!
  if (msg.type === 'SC_RECORDING_READY') {
    const tabToClean = msg.tabId ?? session.targetTabId;
    sendTabMessageSafe(tabToClean, { type: 'SC_OVERLAY_TEARDOWN' });
    void closeOffscreenDocument();
    void clearPersistedSession();

    const params = new URLSearchParams();
    params.set('ext', '1');
    params.set('recordingId', String(msg.recordingId));
    const studioUrl = `${chrome.runtime.getURL('index.html')}?${params.toString()}`;
    chrome.tabs.create({ url: studioUrl, active: true }, (createdTab: any) => {
      session.studioTabId = createdTab?.id;
    });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'SC_OFFSCREEN_ERROR') {
    sendTabMessageSafe(session.targetTabId, {
      type: 'SC_OVERLAY_TEARDOWN',
      toast: msg.error || 'Recording error',
    });
    void closeOffscreenDocument();
    void clearPersistedSession();
    return false;
  }

  // Studio-tab capture mode (Screen / Window capture or Open Studio / Drop MP4)
  if (msg.type === 'SC_OPEN_STUDIO') {
    const params = new URLSearchParams();
    params.set('ext', '1');
    if (msg.mode) params.set('mode', String(msg.mode));
    if (typeof msg.targetTabId === 'number') params.set('targetTabId', String(msg.targetTabId));
    if (msg.targetTabTitle) params.set('tabTitle', String(msg.targetTabTitle));
    if (msg.targetTabUrl) params.set('tabUrl', String(msg.targetTabUrl));
    if (msg.trackClicks) params.set('trackClicks', '1');
    params.set('mic', msg.micEnabled ? '1' : '0');
    params.set('sysAudio', msg.systemAudioEnabled ? '1' : '0');
    params.set('countdown', msg.countdownEnabled ? '1' : '0');

    const studioUrl = `${chrome.runtime.getURL('index.html')}?${params.toString()}`;
    chrome.tabs.create({ url: studioUrl }, (createdTab: any) => {
      session.mode = 'studio-tab';
      session.studioTabId = createdTab?.id;
      session.targetTabId = typeof msg.targetTabId === 'number' ? msg.targetTabId : undefined;
      sendResponse({ ok: true, studioTabId: createdTab?.id });
    });
    return true;
  }

  if (msg.type === 'SC_STUDIO_COUNTDOWN') {
    void (async () => {
      session.mode = 'studio-tab';
      session.studioTabId = sender?.tab?.id ?? session.studioTabId;
      session.micEnabled = msg.micEnabled ?? session.micEnabled;
      session.webcamEnabled = Boolean(msg.webcamEnabled);
      await persistSession();
      await mountOverlayOnActiveWebTab({ countdownSeconds: Number(msg.seconds) || 3 });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'SC_TELEMETRY_START') {
    void (async () => {
      const studioTabId = sender?.tab?.id ?? session.studioTabId;
      const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : session.targetTabId;
      session.mode = 'studio-tab';
      session.recording = true;
      session.studioTabId = studioTabId;
      session.targetTabId = targetTabId;
      session.startedWallMs = Date.now();
      session.paused = false;
      session.pausedAccumMs = 0;
      session.pauseStartWallMs = undefined;
      if (typeof msg.micEnabled === 'boolean') session.micEnabled = msg.micEnabled;
      if (typeof msg.webcamEnabled === 'boolean') session.webcamEnabled = msg.webcamEnabled;
      setRecordingBadge(true);
      await persistSession();

      if (msg.focusTargetTab && typeof targetTabId === 'number') {
        chrome.tabs.update(targetTabId, { active: true }, () => {
          void chrome.runtime.lastError;
        });
      }

      // Immediately mount floating tools & Stop controller on whichever webpage tab is active
      // (including the exact tab Chrome just switched the user to after getDisplayMedia picker!)
      await mountOverlayOnActiveWebTab();
      // Re-verify shortly after in case Chrome's native picker finishes tab activation asynchronously
      setTimeout(() => {
        if (session.mode === 'studio-tab' && session.recording) {
          void mountOverlayOnActiveWebTab();
        }
      }, 400);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'SC_TELEMETRY_STOP') {
    void (async () => {
      const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : session.targetTabId;
      const overlayTabId = session.overlayTabId;
      session.recording = false;
      session.overlayTabId = undefined;
      setRecordingBadge(false);
      sendTabMessageSafe(targetTabId, { type: 'SC_TELEMETRY_END' });
      if (overlayTabId && overlayTabId !== targetTabId) {
        sendTabMessageSafe(overlayTabId, { type: 'SC_OVERLAY_TEARDOWN' });
      }
      await persistSession();
      if (msg.focusStudioTab && typeof session.studioTabId === 'number') {
        chrome.tabs.update(session.studioTabId, { active: true }, () => {
          void chrome.runtime.lastError;
        });
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  // Route 60 Hz DOM telemetry events to either Offscreen Recorder or Studio Tab
  if (msg.type === 'SC_TELEMETRY_EVENT') {
    const senderTabId = sender?.tab?.id;
    if (session.mode === 'offscreen-tab') {
      chrome.runtime.sendMessage(
        {
          type: 'SC_OFFSCREEN_TELEMETRY',
          tabId: senderTabId,
          event: msg.event,
          viewport: msg.viewport,
        },
        () => {
          void chrome.runtime.lastError;
        },
      );
    } else if (typeof session.studioTabId === 'number') {
      sendTabMessageSafe(session.studioTabId, {
        type: 'SC_TELEMETRY_EVENT',
        tabId: senderTabId,
        event: msg.event,
        viewport: msg.viewport,
      });
    }
    return false;
  }

  if (msg.type === 'SC_START_VOICEFLOW') {
    void (async () => {
      if (typeof msg.targetTabId === 'number') {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: msg.targetTabId },
            files: ['content-voice-dictate.js'],
          });
          sendResponse({ ok: true });
          return;
        } catch {
          // Fall through to opening VoiceFlow Studio tab
        }
      }
      const studioUrl = chrome.runtime.getURL('index.html?mode=voiceflow&source=extension');
      await chrome.tabs.create({ url: studioUrl, active: true });
      sendResponse({ ok: true });
    })();
    return true;
  }

  // Fallback when a host webpage blocks mic via Permissions-Policy: open ScreenCraft's VoiceFlow Studio
  if (msg.type === 'SC_OPEN_VOICEFLOW_FALLBACK') {
    const studioUrl = chrome.runtime.getURL('index.html?mode=voiceflow&source=extension&autostart=1');
    chrome.tabs.create({ url: studioUrl, active: true });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'SC_CAPTURE_SCREENSHOT') {
    void (async () => {
      try {
        const dataUrl: string = await new Promise((resolve, reject) => {
          chrome.tabs.captureVisibleTab(undefined, { format: 'png' }, (img: string) => {
            if (chrome.runtime.lastError || !img) {
              reject(new Error(chrome.runtime.lastError?.message || 'Capture failed'));
              return;
            }
            resolve(img);
          });
        });
        await chrome.storage.local.set({ sc_pending_screenshot: dataUrl });
        const studioUrl = chrome.runtime.getURL('index.html?mode=screenshot&source=extension');
        await chrome.tabs.create({ url: studioUrl, active: true });
        sendResponse({ ok: true });
      } catch {
        const studioUrl = chrome.runtime.getURL('index.html?mode=screenshot');
        await chrome.tabs.create({ url: studioUrl, active: true });
        sendResponse({ ok: false });
      }
    })();
    return true;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId: number) => {
  void (async () => {
    await restoreSessionIfNeeded();
    if (session.mode === 'offscreen-tab' && tabId === session.targetTabId) {
      setRecordingBadge(false);
      chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_STOP' }, () => {
        void chrome.runtime?.lastError;
      });
      // Fallback: guarantee mic/offscreen closes cleanly even if stop hangs
      setTimeout(() => {
        if (session.mode === 'offscreen-tab') {
          void forceStopOffscreenAndCleanup();
        }
      }, 3000);
    } else if (tabId === session.studioTabId) {
      sendTabMessageSafe(session.targetTabId, { type: 'SC_TELEMETRY_END' });
      if (session.overlayTabId && session.overlayTabId !== session.targetTabId) {
        sendTabMessageSafe(session.overlayTabId, { type: 'SC_OVERLAY_TEARDOWN' });
      }
      await clearPersistedSession();
    }
  })();
});

// When user picks a tab in getDisplayMedia OR switches tabs during Screen/Window recording,
// seamlessly move the floating tools & Stop controller onto whichever webpage tab is now active!
chrome.tabs.onActivated.addListener((activeInfo: { tabId: number }) => {
  void (async () => {
    await restoreSessionIfNeeded();
    if (session.mode !== 'studio-tab' || !session.recording) return;
    if (activeInfo.tabId === session.studioTabId) return;
    await mountOverlayOnTab(activeInfo.tabId);
  })();
});

// If the recorded or active tab navigates to a new page during recording, re-attach the floating dock
// with synced elapsed time & pause state so controls NEVER disappear!
chrome.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
  if (changeInfo.status !== 'complete') return;
  void (async () => {
    await restoreSessionIfNeeded();
    const url = tab?.url || '';
    if (!isScriptableUrl(url)) return;

    if (session.mode === 'offscreen-tab' && tabId === session.targetTabId) {
      await mountOverlayOnTab(tabId);
    } else if (
      session.mode === 'studio-tab' &&
      session.recording &&
      tabId !== session.studioTabId &&
      (tabId === session.overlayTabId || tab?.active)
    ) {
      await mountOverlayOnTab(tabId);
    }
  })();
});

if (chrome.windows?.onRemoved) {
  chrome.windows.onRemoved.addListener(() => {
    chrome.windows.getAll({}, (wins: any[]) => {
      if (!wins || wins.length === 0) {
        void forceStopOffscreenAndCleanup();
      }
    });
  });
}
