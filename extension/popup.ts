/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

interface PopupPrefs {
  mode: 'tab' | 'screen';
  micEnabled: boolean;
  micDeviceId: string;
  systemAudioEnabled: boolean;
  webcamEnabled: boolean;
  countdownEnabled: boolean;
  pushToTalk: boolean;
}

const PREFS_KEY = 'screencraft_ext_prefs_v2';

function isScriptableUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

async function loadPrefs(): Promise<PopupPrefs> {
  const defaults: PopupPrefs = {
    mode: 'tab',
    micEnabled: true,
    micDeviceId: '',
    systemAudioEnabled: false,
    webcamEnabled: false,
    countdownEnabled: true,
    pushToTalk: false,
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
    // Ignore storage errors
  }
}

async function populateMicDevices(selectEl: HTMLSelectElement, prefs: PopupPrefs): Promise<void> {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
    if (mics.length === 0) return;

    selectEl.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'System Default Microphone';
    selectEl.appendChild(defaultOpt);

    mics.forEach((m, idx) => {
      const opt = document.createElement('option');
      opt.value = m.deviceId;
      opt.textContent = m.label || `Microphone ${idx + 1}`;
      if (m.deviceId === prefs.micDeviceId) opt.selected = true;
      selectEl.appendChild(opt);
    });

    selectEl.style.display = prefs.micEnabled ? 'block' : 'none';
  } catch {
    // Silent fallback to default mic
  }
}

async function initPopup(): Promise<void> {
  const prefs = await loadPrefs();
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

  const modeTabBtn = document.getElementById('mode-tab') as HTMLButtonElement;
  const modeScreenBtn = document.getElementById('mode-screen') as HTMLButtonElement;
  const statusDot = document.getElementById('status-dot')!;
  const headingEl = document.getElementById('context-heading')!;
  const subEl = document.getElementById('context-sub')!;
  const swMic = document.getElementById('sw-mic') as HTMLButtonElement;
  const swAudio = document.getElementById('sw-audio') as HTMLButtonElement;
  const swCam = document.getElementById('sw-cam') as HTMLButtonElement;
  const swCountdown = document.getElementById('sw-countdown') as HTMLButtonElement;
  const swPtt = document.getElementById('sw-ptt') as HTMLButtonElement;
  const micSelect = document.getElementById('mic-select') as HTMLSelectElement;
  const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
  const btnStudio = document.getElementById('btn-studio') as HTMLButtonElement;
  const errorBox = document.getElementById('error-box')!;

  const canCaptureTab = Boolean(activeTab?.id && isScriptableUrl(activeTab?.url));
  if (!canCaptureTab && prefs.mode === 'tab') {
    prefs.mode = 'screen';
  }

  const showError = (msg: string) => {
    errorBox.textContent = msg;
    errorBox.style.display = 'block';
  };

  const syncUi = () => {
    modeTabBtn.classList.toggle('active', prefs.mode === 'tab');
    modeScreenBtn.classList.toggle('active', prefs.mode === 'screen');

    swMic.setAttribute('aria-checked', String(prefs.micEnabled));
    swAudio.setAttribute('aria-checked', String(prefs.systemAudioEnabled));
    swCam.setAttribute('aria-checked', String(prefs.webcamEnabled));
    swCountdown.setAttribute('aria-checked', String(prefs.countdownEnabled));
    swPtt.setAttribute('aria-checked', String(prefs.pushToTalk));

    if (micSelect.options.length > 1) {
      micSelect.style.display = prefs.micEnabled ? 'block' : 'none';
    }

    if (prefs.mode === 'tab') {
      if (canCaptureTab) {
        statusDot.classList.remove('warn');
        let host = 'this tab';
        try {
          host = new URL(activeTab.url).hostname;
        } catch {
          // Keep default
        }
        headingEl.textContent = `1-Click Record on ${host}`;
        subEl.textContent = 'Includes floating toolbar, live draw, privacy blur & auto-zoom';
        btnStart.textContent = '● Record This Tab Now';
      } else {
        statusDot.classList.add('warn');
        headingEl.textContent = 'Browser system page';
        subEl.textContent = 'Switch to a website tab or use Screen / Window mode';
        btnStart.textContent = '● Record Screen / Window';
      }
    } else {
      statusDot.classList.remove('warn');
      headingEl.textContent = 'Capture Any Window or Display';
      subEl.textContent = 'Pick any monitor or app window, then edit in ScreenCraft Studio';
      btnStart.textContent = '● Choose Screen / Window';
    }
  };

  modeTabBtn.addEventListener('click', () => {
    prefs.mode = 'tab';
    syncUi();
    void savePrefs(prefs);
  });
  modeScreenBtn.addEventListener('click', () => {
    prefs.mode = 'screen';
    syncUi();
    void savePrefs(prefs);
  });

  const bindSwitch = (el: HTMLButtonElement, key: keyof PopupPrefs) => {
    el.addEventListener('click', () => {
      (prefs as any)[key] = !(prefs as any)[key];
      syncUi();
      void savePrefs(prefs);
    });
  };
  bindSwitch(swMic, 'micEnabled');
  bindSwitch(swAudio, 'systemAudioEnabled');
  bindSwitch(swCam, 'webcamEnabled');
  bindSwitch(swCountdown, 'countdownEnabled');
  bindSwitch(swPtt, 'pushToTalk');

  micSelect.addEventListener('change', () => {
    prefs.micDeviceId = micSelect.value;
    void savePrefs(prefs);
  });

  syncUi();
  void populateMicDevices(micSelect, prefs);

  const openStudioTab = async (mode?: 'screen') => {
    await new Promise<void>((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'SC_OPEN_STUDIO',
          mode,
          micEnabled: prefs.micEnabled,
          systemAudioEnabled: prefs.systemAudioEnabled,
          countdownEnabled: prefs.countdownEnabled,
        },
        () => resolve(),
      );
    });
    window.close();
  };

  btnStart.addEventListener('click', async () => {
    errorBox.style.display = 'none';
    if (prefs.mode === 'screen' || !canCaptureTab || typeof activeTab?.id !== 'number') {
      await openStudioTab('screen');
      return;
    }

    btnStart.disabled = true;
    btnStart.textContent = 'Starting…';

    try {
      // 1. Obtain tabCapture streamId while activeTab user gesture is active!
      const streamId: string = await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id }, (id: string) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message || 'Could not capture active tab'));
            return;
          }
          resolve(id);
        });
      });

      // 2. Inject Shadow-DOM Floating Studio Overlay (toolbar + draw + blur + cursor FX + 60Hz click telemetry)
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ['content-studio-overlay.js'],
      });

      // 3. Hand off to background service worker -> on-page countdown -> offscreen MediaRecorder!
      const res = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: 'SC_START_TAB_CAPTURE',
            streamId,
            targetTabId: activeTab.id,
            targetTabTitle: activeTab.title,
            ...prefs,
          },
          (r: any) => resolve(r || { ok: false, error: 'Background worker unavailable' }),
        );
      });

      if (!res.ok) {
        throw new Error(res.error || 'Failed to start tab recording');
      }

      window.close();
    } catch (err) {
      btnStart.disabled = false;
      syncUi();
      showError(err instanceof Error ? err.message : 'Unable to start tab recording.');
    }
  });

  btnStudio.addEventListener('click', () => void openStudioTab(undefined));
}

void initPopup();
