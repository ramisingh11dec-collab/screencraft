/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

interface ActiveSession {
  studioTabId?: number;
  targetTabId?: number;
}

const sessionState: ActiveSession = {};

function setRecordingBadge(active: boolean): void {
  if (!chrome.action) return;
  if (active) {
    chrome.action.setBadgeText({ text: 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: '#ff5e3a' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

chrome.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: (res?: any) => void) => {
  if (!msg || typeof msg !== 'object') return false;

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
      sessionState.studioTabId = createdTab?.id;
      sessionState.targetTabId = typeof msg.targetTabId === 'number' ? msg.targetTabId : undefined;
      sendResponse({ ok: true, studioTabId: createdTab?.id });
    });
    return true;
  }

  if (msg.type === 'SC_TELEMETRY_START') {
    const studioTabId = sender?.tab?.id ?? sessionState.studioTabId;
    const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : sessionState.targetTabId;
    sessionState.studioTabId = studioTabId;
    sessionState.targetTabId = targetTabId;
    setRecordingBadge(true);

    if (typeof targetTabId === 'number') {
      chrome.tabs.sendMessage(targetTabId, { type: 'SC_TELEMETRY_BEGIN' }, () => {
        void chrome.runtime.lastError;
      });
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
    const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : sessionState.targetTabId;
    setRecordingBadge(false);

    if (typeof targetTabId === 'number') {
      chrome.tabs.sendMessage(targetTabId, { type: 'SC_TELEMETRY_END' }, () => {
        void chrome.runtime.lastError;
      });
    }
    if (msg.focusStudioTab && typeof sessionState.studioTabId === 'number') {
      chrome.tabs.update(sessionState.studioTabId, { active: true }, () => {
        void chrome.runtime.lastError;
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'SC_TELEMETRY_EVENT') {
    const senderTabId = sender?.tab?.id;
    if (typeof sessionState.studioTabId === 'number') {
      chrome.tabs.sendMessage(
        sessionState.studioTabId,
        {
          type: 'SC_TELEMETRY_EVENT',
          tabId: senderTabId,
          event: msg.event,
          viewport: msg.viewport,
        },
        () => {
          void chrome.runtime.lastError;
        },
      );
    }
    return false;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId: number) => {
  if (tabId === sessionState.studioTabId) {
    setRecordingBadge(false);
    if (typeof sessionState.targetTabId === 'number') {
      chrome.tabs.sendMessage(sessionState.targetTabId, { type: 'SC_TELEMETRY_END' }, () => {
        void chrome.runtime.lastError;
      });
    }
    sessionState.studioTabId = undefined;
    sessionState.targetTabId = undefined;
  }
});
