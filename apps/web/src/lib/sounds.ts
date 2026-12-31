export type CallTonePreset = 'calm' | 'classic' | 'soft' | 'custom';
export type MessageTonePreset = 'pop' | 'ding' | 'note' | 'silent' | 'custom';

export const CALL_TONE_KEY = 'bairiya_call_tone';
export const MSG_TONE_KEY = 'bairiya_msg_tone';

const DB_NAME = 'bairiya_sounds_db';
const STORE = 'audio';

function openSoundDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCustomSound(kind: 'call' | 'message', file: File): Promise<{ name: string; size: number }> {
  if (!file.type.startsWith('audio/')) {
    throw new Error('Please choose a valid audio file (MP3, WAV, M4A, OGG, or WebM).');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Custom ringtone must be under 5 MB.');
  }
  const db = await openSoundDb();
  const buf = await file.arrayBuffer();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ name: file.name, type: file.type, data: buf, size: file.size }, kind);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  localStorage.setItem(kind === 'call' ? CALL_TONE_KEY : MSG_TONE_KEY, 'custom');
  return { name: file.name, size: file.size };
}

export async function getCustomSound(
  kind: 'call' | 'message'
): Promise<{ name: string; type: string; data: ArrayBuffer; size: number } | null> {
  try {
    const db = await openSoundDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(kind);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function removeCustomSound(kind: 'call' | 'message'): Promise<void> {
  try {
    const db = await openSoundDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(kind);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
  localStorage.setItem(kind === 'call' ? CALL_TONE_KEY : MSG_TONE_KEY, kind === 'call' ? 'calm' : 'pop');
}

export function getSelectedCallTone(): CallTonePreset {
  const v = localStorage.getItem(CALL_TONE_KEY);
  return v === 'classic' || v === 'soft' || v === 'custom' ? v : 'calm';
}

export function setSelectedCallTone(preset: CallTonePreset) {
  localStorage.setItem(CALL_TONE_KEY, preset);
}

export function getSelectedMessageTone(): MessageTonePreset {
  const v = localStorage.getItem(MSG_TONE_KEY);
  return v === 'ding' || v === 'note' || v === 'silent' || v === 'custom' ? v : 'pop';
}

export function setSelectedMessageTone(preset: MessageTonePreset) {
  localStorage.setItem(MSG_TONE_KEY, preset);
}

// =======================================
// Web Audio Synthesizer (works offline!)
// =======================================

let sharedCtx: AudioContext | null = null;
let audioUnlocked = false;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new AudioCtx();
    if (sharedCtx.state === 'suspended') sharedCtx.resume().catch(() => {});
    return sharedCtx;
  } catch {
    return null;
  }
}

/**
 * Unlocks Web Audio on the user's first click/tap so incoming call ringtones
 * and message sounds play reliably even when the user is idle on another tab.
 */
export function initAudioAutoUnlock() {
  if (typeof window === 'undefined' || audioUnlocked) return;
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'running') {
      audioUnlocked = true;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    } else if (ctx) {
      // Play a 1-sample silent buffer to satisfy strict iOS Safari autoplay gate
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      audioUnlocked = true;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function playNote(ctx: AudioContext, freq: number, startOffset: number, duration: number, type: OscillatorType = 'sine', peak = 0.16) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);

  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(peak, ctx.currentTime + startOffset + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.03);
}

function playCallPresetBurst(preset: Exclude<CallTonePreset, 'custom'>) {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (preset === 'classic') {
    playNote(ctx, 440, 0, 0.45, 'sine', 0.12);
    playNote(ctx, 480, 0, 0.45, 'sine', 0.12);
    playNote(ctx, 440, 0.6, 0.45, 'sine', 0.12);
    playNote(ctx, 480, 0.6, 0.45, 'sine', 0.12);
  } else if (preset === 'soft') {
    playNote(ctx, 523.25, 0, 0.5, 'triangle', 0.11); // C5
    playNote(ctx, 659.25, 0.2, 0.55, 'triangle', 0.11); // E5
    playNote(ctx, 783.99, 0.4, 0.7, 'triangle', 0.1); // G5
  } else {
    // 'calm' default marimba-like Bairiya ringtone
    playNote(ctx, 587.33, 0, 0.26, 'sine', 0.15); // D5
    playNote(ctx, 739.99, 0.16, 0.26, 'sine', 0.15); // F#5
    playNote(ctx, 880.0, 0.32, 0.32, 'sine', 0.16); // A5
    playNote(ctx, 1174.66, 0.5, 0.45, 'sine', 0.12); // D6
  }
}

let activeLoopTimer: number | null = null;
let activeVibrateTimer: number | null = null;
let activeAudioEl: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;

function stopVibration() {
  if (activeVibrateTimer !== null) {
    window.clearInterval(activeVibrateTimer);
    activeVibrateTimer = null;
  }
  try {
    navigator.vibrate?.(0);
  } catch {
    // unsupported
  }
}

export function stopRingtone() {
  stopVibration();
  if (activeLoopTimer !== null) {
    window.clearInterval(activeLoopTimer);
    activeLoopTimer = null;
  }
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

export async function startIncomingRingtone(overridePreset?: CallTonePreset) {
  stopRingtone();
  // WhatsApp-style repeating vibration on mobile browsers
  const buzz = () => {
    try {
      navigator.vibrate?.([450, 250, 450, 800]);
    } catch {
      // unsupported
    }
  };
  buzz();
  activeVibrateTimer = window.setInterval(buzz, 2000);

  const preset = overridePreset ?? getSelectedCallTone();

  if (preset === 'custom') {
    const custom = await getCustomSound('call');
    if (custom) {
      const url = URL.createObjectURL(new Blob([custom.data], { type: custom.type }));
      const audio = new Audio(url);
      audio.loop = true;
      audio.volume = 0.85;
      activeObjectUrl = url;
      activeAudioEl = audio;
      audio.play().catch(() => {});
      return;
    }
  }

  const synthPreset = preset === 'custom' ? 'calm' : preset;
  playCallPresetBurst(synthPreset);
  activeLoopTimer = window.setInterval(() => playCallPresetBurst(synthPreset), 2200);
}

// Gentle outgoing ringback tone while waiting for callee to answer
export function startRingbackTone() {
  stopRingtone();
  const burst = () => {
    const ctx = getAudioContext();
    if (!ctx) return;
    playNote(ctx, 440, 0, 0.85, 'sine', 0.055);
    playNote(ctx, 480, 0, 0.85, 'sine', 0.055);
  };
  burst();
  activeLoopTimer = window.setInterval(burst, 3200);
}

export async function playMessageSound(overridePreset?: MessageTonePreset, soft = false) {
  const preset = overridePreset ?? getSelectedMessageTone();
  if (preset === 'silent') return;

  if (!soft) {
    try {
      navigator.vibrate?.(80);
    } catch {
      // unsupported
    }
  }

  const vol = soft ? 0.3 : 0.75;

  if (preset === 'custom') {
    const custom = await getCustomSound('message');
    if (custom) {
      const url = URL.createObjectURL(new Blob([custom.data], { type: custom.type }));
      const audio = new Audio(url);
      audio.volume = vol;
      audio.onended = () => URL.revokeObjectURL(url);
      audio.play().catch(() => URL.revokeObjectURL(url));
      return;
    }
  }

  const ctx = getAudioContext();
  if (!ctx) return;
  const scale = soft ? 0.45 : 1;
  if (preset === 'ding') {
    playNote(ctx, 1046.5, 0, 0.35, 'sine', 0.12 * scale); // C6
  } else if (preset === 'note') {
    playNote(ctx, 659.25, 0, 0.15, 'sine', 0.11 * scale); // E5
    playNote(ctx, 880.0, 0.1, 0.25, 'sine', 0.12 * scale); // A5
  } else {
    // 'pop' default crisp Bairiya message chime
    playNote(ctx, 783.99, 0, 0.09, 'sine', 0.12 * scale); // G5
    playNote(ctx, 1046.5, 0.06, 0.18, 'sine', 0.12 * scale); // C6
  }
}
