/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

interface PopupPrefs {
  mode: 'tab' | 'screen' | 'camera';
  micEnabled: boolean;
  micDeviceId: string;
  camDeviceId: string;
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
    camDeviceId: '',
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

async function populateDevices(
  micSelect: HTMLSelectElement,
  camSelect: HTMLSelectElement,
  prefs: PopupPrefs,
): Promise<void> {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
    const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);

    if (mics.length > 0) {
      micSelect.innerHTML = '';
      const def = document.createElement('option');
      def.value = '';
      def.textContent = 'System Default Microphone';
      micSelect.appendChild(def);
      mics.forEach((m, idx) => {
        const opt = document.createElement('option');
        opt.value = m.deviceId;
        opt.textContent = m.label || `Microphone ${idx + 1}`;
        if (m.deviceId === prefs.micDeviceId) opt.selected = true;
        micSelect.appendChild(opt);
      });
      micSelect.style.display = prefs.micEnabled ? 'block' : 'none';
    }

    if (cams.length > 0) {
      camSelect.innerHTML = '';
      const def = document.createElement('option');
      def.value = '';
      def.textContent = 'System Default Camera';
      camSelect.appendChild(def);
      cams.forEach((c, idx) => {
        const opt = document.createElement('option');
        opt.value = c.deviceId;
        opt.textContent = c.label || `Camera ${idx + 1}`;
        if (c.deviceId === prefs.camDeviceId) opt.selected = true;
        camSelect.appendChild(opt);
      });
      camSelect.style.display = prefs.webcamEnabled || prefs.mode === 'camera' ? 'block' : 'none';
    }
  } catch {
    // Silent fallback to default devices
  }
}

async function initPopup(): Promise<void> {
  const prefs = await loadPrefs();
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeStatus = await new Promise<{ recording: boolean; targetTabTitle?: string }>((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'SC_GET_STATUS' }, (r: any) =>
        resolve(r || { recording: false }),
      );
    } catch {
      resolve({ recording: false });
    }
  });

  const modeTabBtn = document.getElementById('mode-tab') as HTMLButtonElement;
  const modeScreenBtn = document.getElementById('mode-screen') as HTMLButtonElement;
  const modeCameraBtn = document.getElementById('mode-camera') as HTMLButtonElement;
  const statusDot = document.getElementById('status-dot')!;
  const headingEl = document.getElementById('context-heading')!;
  const subEl = document.getElementById('context-sub')!;
  const swMic = document.getElementById('sw-mic') as HTMLButtonElement;
  const swAudio = document.getElementById('sw-audio') as HTMLButtonElement;
  const swCam = document.getElementById('sw-cam') as HTMLButtonElement;
  const swCountdown = document.getElementById('sw-countdown') as HTMLButtonElement;
  const swPtt = document.getElementById('sw-ptt') as HTMLButtonElement;
  const micSelect = document.getElementById('mic-select') as HTMLSelectElement;
  const camSelect = document.getElementById('cam-select') as HTMLSelectElement;
  const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
  const btnVoice = document.getElementById('btn-voice') as HTMLButtonElement | null;
  const btnScreenshot = document.getElementById('btn-screenshot') as HTMLButtonElement | null;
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

  const checkMicPermissionState = async (): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> => {
    try {
      if (!navigator.permissions?.query) return 'unknown';
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      return status.state;
    } catch {
      return 'unknown';
    }
  };

  const openMicPermissionSetup = () => {
    const permUrl = chrome.runtime.getURL('permissions.html');
    if (chrome.windows?.create) {
      chrome.windows.create({ url: permUrl, type: 'popup', width: 440, height: 340, focused: true });
    } else {
      chrome.tabs.create({ url: permUrl, active: true });
    }
  };

  const syncUi = () => {
    modeTabBtn.classList.toggle('active', prefs.mode === 'tab');
    modeScreenBtn.classList.toggle('active', prefs.mode === 'screen');
    modeCameraBtn.classList.toggle('active', prefs.mode === 'camera');

    swMic.setAttribute('aria-checked', String(prefs.micEnabled));
    swAudio.setAttribute('aria-checked', String(prefs.systemAudioEnabled));
    swCam.setAttribute('aria-checked', String(prefs.mode === 'camera' ? true : prefs.webcamEnabled));
    swCountdown.setAttribute('aria-checked', String(prefs.countdownEnabled));
    swPtt.setAttribute('aria-checked', String(prefs.pushToTalk));

    if (micSelect.options.length > 1) {
      micSelect.style.display = prefs.micEnabled ? 'block' : 'none';
    }
    if (camSelect.options.length > 1) {
      camSelect.style.display = prefs.webcamEnabled || prefs.mode === 'camera' ? 'block' : 'none';
    }

    if (activeStatus.recording) {
      statusDot.classList.remove('warn');
      headingEl.textContent = `Recording: ${(activeStatus.targetTabTitle || 'Active Tab').slice(0, 32)}`;
      subEl.textContent = 'Recording in progress — stop anytime to open Studio Editor';
      btnStart.textContent = '■ Stop Recording & Open Studio';
      return;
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
        subEl.textContent = 'Highlight, Draw, Text, Privacy Blur, Spotlight & Auto-Zoom';
        btnStart.textContent = '● Record This Tab Now';
      } else {
        statusDot.classList.add('warn');
        headingEl.textContent = 'Browser system page';
        subEl.textContent = 'Switch to a website tab or choose Screen / Camera mode';
        btnStart.textContent = '● Record Screen / Window';
      }
    } else if (prefs.mode === 'camera') {
      statusDot.classList.remove('warn');
      headingEl.textContent = 'Camera-Only Studio Capture';
      subEl.textContent = 'Record facecam with Studio backdrops, slides & MP4/GIF export';
      btnStart.textContent = '● Record Camera Only';
    } else {
      statusDot.classList.remove('warn');
      headingEl.textContent = 'Capture Any Window or Display';
      subEl.textContent = 'Full screen, window, or custom area — with live toolbar & editor';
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
  modeCameraBtn.addEventListener('click', () => {
    prefs.mode = 'camera';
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
  camSelect.addEventListener('change', () => {
    prefs.camDeviceId = camSelect.value;
    void savePrefs(prefs);
  });

  syncUi();
  void populateDevices(micSelect, camSelect, prefs);

  const openStudioTab = async (mode?: 'screen' | 'camera') => {
    await new Promise<void>((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'SC_OPEN_STUDIO',
          mode,
          targetTabId: canCaptureTab ? activeTab?.id : undefined,
          targetTabTitle: activeTab?.title,
          targetTabUrl: activeTab?.url,
          trackClicks: canCaptureTab && mode === 'screen',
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
    if (activeStatus.recording) {
      btnStart.disabled = true;
      btnStart.textContent = 'Finishing…';
      await new Promise<void>((resolve) => {
        chrome.runtime.sendMessage({ type: 'SC_STOP_ACTIVE_RECORDING' }, () => resolve());
      });
      window.close();
      return;
    }
    if (prefs.mode === 'camera') {
      await openStudioTab('camera');
      return;
    }
    if (prefs.mode === 'screen' || !canCaptureTab || typeof activeTab?.id !== 'number') {
      if (canCaptureTab && typeof activeTab?.id === 'number') {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: activeTab.id },
            files: ['content-studio-overlay.js'],
          });
        } catch {
          // Non-fatal if tab not scriptable
        }
      }
      await openStudioTab('screen');
      return;
    }

    btnStart.disabled = true;
    btnStart.textContent = 'Starting…';

    try {
      // Chrome MV3 Offscreen Documents cannot display Chrome's native mic permission prompt.
      // If mic is enabled and not yet approved, open ScreenCraft's 1-time mic permission dialog first!
      if (prefs.micEnabled) {
        const micState = await checkMicPermissionState();
        if (micState === 'prompt' || micState === 'denied') {
          openMicPermissionSetup();
          btnStart.disabled = false;
          syncUi();
          showError(
            micState === 'denied'
              ? 'Microphone is blocked for ScreenCraft. Allow Microphone in the setup window, then click Record again.'
              : 'Approve Microphone once in the popup window, then click Record This Tab Now.',
          );
          return;
        }
      }

      const streamId: string = await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id }, (id: string) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message || 'Could not capture active tab'));
            return;
          }
          resolve(id);
        });
      });

      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ['content-studio-overlay.js'],
      });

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

  btnVoice?.addEventListener('click', () => {
    chrome.runtime.sendMessage(
      {
        type: 'SC_START_VOICEFLOW',
        targetTabId: canCaptureTab ? activeTab?.id : undefined,
      },
      () => window.close(),
    );
  });

  btnScreenshot?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SC_CAPTURE_SCREENSHOT' }, () => {
      window.close();
    });
  });

  btnStudio.addEventListener('click', () => void openStudioTab(undefined));
}

void initPopup();
