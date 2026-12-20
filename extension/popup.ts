/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

interface PopupPrefs {
  micEnabled: boolean;
  systemAudioEnabled: boolean;
  countdownEnabled: boolean;
}

const PREFS_KEY = 'screencraft_ext_prefs_v1';

function isTrackableUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

async function loadPrefs(): Promise<PopupPrefs> {
  const defaults: PopupPrefs = {
    micEnabled: true,
    systemAudioEnabled: false,
    countdownEnabled: true,
  };
  try {
    const res = await chrome.storage.local.get(PREFS_KEY);
    return { ...defaults, ...(res?.[PREFS_KEY] || {}) };
  } catch {
    return defaults;
  }
}

async function savePrefs(prefs: PopupPrefs): Promise<void> {
  try {
    await chrome.storage.local.set({ [PREFS_KEY]: prefs });
  } catch {
    // Ignore storage failures
  }
}

async function initPopup(): Promise<void> {
  const prefs = await loadPrefs();
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

  const statusEl = document.getElementById('tab-status')!;
  const statusTextEl = document.getElementById('tab-status-text')!;
  const titleEl = document.getElementById('tab-title')!;
  const btnRecordTab = document.getElementById('btn-record-tab') as HTMLButtonElement;
  const btnRecordScreen = document.getElementById('btn-record-screen') as HTMLButtonElement;
  const btnOpenStudio = document.getElementById('btn-open-studio') as HTMLButtonElement;
  const toggleMic = document.getElementById('toggle-mic') as HTMLButtonElement;
  const toggleAudio = document.getElementById('toggle-audio') as HTMLButtonElement;
  const toggleCountdown = document.getElementById('toggle-countdown') as HTMLButtonElement;

  const canTrack = Boolean(activeTab?.id && isTrackableUrl(activeTab?.url));
  if (canTrack) {
    statusEl.classList.remove('warn');
    let host = 'active tab';
    try {
      host = new URL(activeTab.url).hostname;
    } catch {
      // Keep default label
    }
    statusTextEl.textContent = `Auto-Zoom click tracking ready on ${host}`;
    titleEl.textContent = activeTab.title || activeTab.url;
  } else {
    statusEl.classList.add('warn');
    statusTextEl.textContent = 'Browser system page (manual zoom available)';
    titleEl.textContent = 'Switch to any website tab for automatic click zooms';
    btnRecordTab.textContent = '● Start Screen / Tab Recording';
  }

  const syncToggleUi = () => {
    toggleMic.classList.toggle('on', prefs.micEnabled);
    toggleMic.textContent = prefs.micEnabled ? 'Mic On' : 'Mic Off';
    toggleAudio.classList.toggle('on', prefs.systemAudioEnabled);
    toggleAudio.textContent = prefs.systemAudioEnabled ? 'Audio On' : 'Tab Audio';
    toggleCountdown.classList.toggle('on', prefs.countdownEnabled);
    toggleCountdown.textContent = prefs.countdownEnabled ? '3s Timer' : 'Instant';
  };
  syncToggleUi();

  toggleMic.addEventListener('click', () => {
    prefs.micEnabled = !prefs.micEnabled;
    syncToggleUi();
    void savePrefs(prefs);
  });
  toggleAudio.addEventListener('click', () => {
    prefs.systemAudioEnabled = !prefs.systemAudioEnabled;
    syncToggleUi();
    void savePrefs(prefs);
  });
  toggleCountdown.addEventListener('click', () => {
    prefs.countdownEnabled = !prefs.countdownEnabled;
    syncToggleUi();
    void savePrefs(prefs);
  });

  const launch = async (mode: 'tab' | 'screen' | 'studio') => {
    let trackClicks = false;
    if (mode === 'tab' && canTrack && typeof activeTab?.id === 'number') {
      try {
        // Inject while activeTab permission from this popup gesture is active!
        await chrome.scripting.executeScript({
          target: { tabId: activeTab.id },
          files: ['content-telemetry.js'],
        });
        trackClicks = true;
      } catch {
        trackClicks = false;
      }
    }

    await new Promise<void>((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'SC_OPEN_STUDIO',
          mode: mode === 'studio' ? undefined : mode,
          targetTabId: mode === 'tab' ? activeTab?.id : undefined,
          targetTabTitle: mode === 'tab' ? activeTab?.title : undefined,
          targetTabUrl: mode === 'tab' ? activeTab?.url : undefined,
          trackClicks,
          ...prefs,
        },
        () => resolve(),
      );
    });
    window.close();
  };

  btnRecordTab.addEventListener('click', () => void launch('tab'));
  btnRecordScreen.addEventListener('click', () => void launch('screen'));
  btnOpenStudio.addEventListener('click', () => void launch('studio'));
}

void initPopup();
