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
    setRecordingBadge(false);
    sendTabMessageSafe(session.targetTabId, {
      type: 'SC_OVERLAY_TEARDOWN',
      toast: res.error || 'Could not start tab capture',
    });
    session.mode = null;
    await closeOffscreenDocument();
    return;
  }

  setRecordingBadge(true, false);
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
    session.mode = null;
    session.streamId = undefined;
    setRecordingBadge(false);
    void closeOffscreenDocument();
    sendResponse({ ok: true });
    return false;
  }

  // Toolbar controls from the in-page Shadow DOM floating dock
  if (msg.type === 'SC_OVERLAY_CMD') {
    const cmd = msg.command as string;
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
        setRecordingBadge(false);
        sendTabMessageSafe(session.targetTabId, { type: 'SC_OVERLAY_TEARDOWN' });
        chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_DISCARD' }, () => {
          void closeOffscreenDocument();
        });
        session.mode = null;
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  // Offscreen recorder saved finished video + telemetry to IndexedDB -> open Studio Editor!
  if (msg.type === 'SC_RECORDING_READY') {
    const tabToClean = msg.tabId ?? session.targetTabId;
    setRecordingBadge(false);
    sendTabMessageSafe(tabToClean, { type: 'SC_OVERLAY_TEARDOWN' });
    session.mode = null;
    session.streamId = undefined;
    void closeOffscreenDocument();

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
    setRecordingBadge(false);
    sendTabMessageSafe(session.targetTabId, {
      type: 'SC_OVERLAY_TEARDOWN',
      toast: msg.error || 'Recording error',
    });
    session.mode = null;
    void closeOffscreenDocument();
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

  return false;
});

chrome.tabs.onRemoved.addListener((tabId: number) => {
  if (session.mode === 'offscreen-tab' && tabId === session.targetTabId) {
    setRecordingBadge(false);
    chrome.runtime.sendMessage({ type: 'SC_OFFSCREEN_STOP' });
  } else if (tabId === session.studioTabId) {
    setRecordingBadge(false);
    sendTabMessageSafe(session.targetTabId, { type: 'SC_TELEMETRY_END' });
    session.studioTabId = undefined;
    session.targetTabId = undefined;
    session.mode = null;
  }
});
