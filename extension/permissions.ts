const statusEl = document.getElementById('status')!;
const retryBtn = document.getElementById('retry-btn') as HTMLButtonElement;

async function requestMicAccess(): Promise<void> {
  statusEl.className = 'status';
  statusEl.textContent = 'Click "Allow" in Chrome’s microphone prompt…';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach((t) => t.stop());
    statusEl.className = 'status ok';
    statusEl.textContent = 'Microphone enabled! Closing…';
    retryBtn.style.display = 'none';
    setTimeout(() => window.close(), 650);
  } catch (err) {
    statusEl.className = 'status err';
    const msg = err instanceof Error ? err.message : 'Permission blocked';
    statusEl.textContent = `Blocked (${msg}). Click the padlock icon in the address bar to allow Microphone.`;
  }
}

retryBtn.addEventListener('click', () => void requestMicAccess());
void requestMicAccess();
