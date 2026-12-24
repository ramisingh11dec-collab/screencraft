/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

interface ActiveSession {
  mode: 'offscreen-tab' | 'studio-tab' | null;
  studioTabId?: number;
  targetTabId?: number;
  streamId?: string;
  targetTabTitle?: string;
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
  micEnabled: true,
  systemAudioEnabled: false,
  countdownEnabled: true,
  pushToTalk: false,
  webcamEnabled: false,
};

const SESSION_STORAGE_KEY = 'sc_active_session_v3';

async function persistSession(): Promise<void> {
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({
        [SESSION_STORAGE_KEY]: {
          mode: session.mode,
          studioTabId: session.studioTabId,
          targetTabId: session.targetTabId,
          targetTabTitle: session.targetTabTitle,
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
  session.streamId = undefined;
  session.targetTabId = undefined;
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
  await persistSession();
  sendTabMessageSafe(session.targetTabId, {
    type: 'SC_OVERLAY_RECORDING_STARTED',
    micEnabled: session.micEnabled && !res.warning,
    pushToTalk: session.pushToTalk,
    webcamEnabled: session.webcamEnabled,
    camDeviceId: session.camDeviceId,
    warning: res.warning,
  });
}

chrome.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: (res?: any) => void) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'SC_GET_STATUS') {
    void (async () => {
      await restoreSessionIfNeeded();
      sendResponse({
        recording: session.mode === 'offscreen-tab',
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
    void forceStopOffscreenAndCleanup();
    sendResponse({ ok: true });
    return false;
  }

  // Toolbar controls from the in-page Shadow DOM floating dock
  if (msg.type === 'SC_OVERLAY_CMD') {
    const cmd = msg.command as string;
    void (async () => {
      await restoreSessionIfNeeded();
      if (session.mode === 'offscreen-tab') {
        if (cmd === 'pause') {
          setRecordingBadge(true, true);
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_PAUSE' });
        } else if (cmd === 'resume') {
          setRecordingBadge(true, false);
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_RESUME' });
        } else if (cmd === 'set-mic') {
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_SET_MIC', enabled: Boolean(msg.enabled) });
        } else if (cmd === 'restart') {
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_RESET_CHUNKS' });
        } else if (cmd === 'stop') {
          setRecordingBadge(false);
          sendTabMessageSafe(session.targetTabId, { type: 'SC_OVERLAY_TEARDOWN' });
          chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_STOP' });
        } else if (cmd === 'discard') {
          await forceStopOffscreenAndCleanup();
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

  if (msg.type === 'SC_TELEMETRY_START') {
    const studioTabId = sender?.tab?.id ?? session.studioTabId;
    const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : session.targetTabId;
    session.mode = 'studio-tab';
    session.studioTabId = studioTabId;
    session.targetTabId = targetTabId;
    setRecordingBadge(true);

    if (typeof targetTabId === 'number') {
      sendTabMessageSafe(targetTabId, { type: 'SC_TELEMETRY_BEGIN' });
      if (msg.focusTargetTab) {
        chrome.tabs.update(targetTabId, { active: true }, () => {
          void chrome.runtime.lastError;
        });
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'SC_TELEMETRY_STOP') {
    const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : session.targetTabId;
    setRecordingBadge(false);
    sendTabMessageSafe(targetTabId, { type: 'SC_TELEMETRY_END' });
    if (msg.focusStudioTab && typeof session.studioTabId === 'number') {
      chrome.tabs.update(session.studioTabId, { active: true }, () => {
        void chrome.runtime.lastError;
      });
    }
    sendResponse({ ok: true });
    return false;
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
      await clearPersistedSession();
    }
  })();
});

// If the recorded tab navigates to a new page during recording, re-attach the floating dock
// cleanly (or stop cleanly if navigated to a non-scriptable chrome:// page) so the mic is NEVER orphaned!
chrome.tabs.onUpdated.addListener((tabId: number, changeInfo: any, tab: any) => {
  if (changeInfo.status !== 'complete') return;
  void (async () => {
    await restoreSessionIfNeeded();
    if (session.mode !== 'offscreen-tab' || tabId !== session.targetTabId) return;
    const url = tab?.url || '';
    if (url.startsWith('http://') || url.startsWith('https://')) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content-studio-overlay.js'],
        });
        sendTabMessageSafe(tabId, {
          type: 'SC_OVERLAY_RECORDING_STARTED',
          micEnabled: session.micEnabled,
          pushToTalk: session.pushToTalk,
          webcamEnabled: session.webcamEnabled,
          camDeviceId: session.camDeviceId,
        });
      } catch {
        // Non-fatal
      }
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
