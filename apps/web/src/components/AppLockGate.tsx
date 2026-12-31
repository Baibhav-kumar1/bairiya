import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { BairiyaLogo } from './Brand';
import { MadeWithLove } from './MadeWithLove';

const LOCK_HASH_KEY = 'bairiya_app_lock_hash';
const LOCK_SALT_KEY = 'bairiya_app_lock_salt';
const LOCK_IDLE_KEY = 'bairiya_app_lock_idle_min';

async function hashPin(pin: string, saltHex: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${saltHex}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isAppLockEnabled(): boolean {
  return Boolean(localStorage.getItem(LOCK_HASH_KEY));
}

export async function setAppLockPin(pin: string, idleMinutes = 5): Promise<void> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const hash = await hashPin(pin, saltHex);
  localStorage.setItem(LOCK_SALT_KEY, saltHex);
  localStorage.setItem(LOCK_HASH_KEY, hash);
  localStorage.setItem(LOCK_IDLE_KEY, String(idleMinutes));
}

export function disableAppLock(): void {
  localStorage.removeItem(LOCK_HASH_KEY);
  localStorage.removeItem(LOCK_SALT_KEY);
  localStorage.removeItem(LOCK_IDLE_KEY);
}

export function triggerManualAppLock(): void {
  window.dispatchEvent(new Event('bairiya:lock-now'));
}

export function AppLockGate({ children }: { children: React.ReactNode }) {
  const [locked, setLocked] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (isAppLockEnabled()) {
      setLocked(true);
    }
    const onLockNow = () => {
      if (isAppLockEnabled()) setLocked(true);
    };
    window.addEventListener('bairiya:lock-now', onLockNow);

    // Idle auto-lock timer
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };
    const events = ['mousemove', 'keydown', 'pointerdown', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));

    const checker = window.setInterval(() => {
      if (!isAppLockEnabled()) return;
      const mins = Math.max(1, Number(localStorage.getItem(LOCK_IDLE_KEY) || 5));
      if (Date.now() - lastActivity > mins * 60 * 1000) {
        setLocked(true);
      }
    }, 15_000);

    return () => {
      window.removeEventListener('bairiya:lock-now', onLockNow);
      events.forEach((e) => window.removeEventListener(e, bump));
      window.clearInterval(checker);
    };
  }, []);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const salt = localStorage.getItem(LOCK_SALT_KEY) || '';
    const stored = localStorage.getItem(LOCK_HASH_KEY) || '';
    const computed = await hashPin(pin, salt);
    if (computed === stored) {
      setLocked(false);
      setPin('');
      setError('');
    } else {
      setError('Incorrect screen lock PIN.');
      setPin('');
    }
  };

  if (!locked) return <>{children}</>;

  return (
    <div className="fixed inset-0 z-[100] bg-[#091014] flex flex-col items-center justify-center p-6 text-white">
      <div className="w-full max-w-sm rounded-3xl bg-[#0f181d] border border-white/10 p-8 text-center space-y-5 shadow-2xl">
        <div className="flex justify-center">
          <BairiyaLogo size={42} />
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs text-brand-300 bg-brand-500/10 px-3 py-1 rounded-full">
          <ShieldCheck className="w-3.5 h-3.5" /> Privacy Screen Lock Active
        </div>
        <form onSubmit={unlock} className="space-y-3">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            placeholder="Enter lock PIN"
            className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/15 text-center tracking-[0.4em] font-mono text-lg outline-none focus:ring-2 focus:ring-brand-500/50"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
          {error && <p className="text-xs text-rose-400">{error}</p>}
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2"
          >
            <Lock className="w-4 h-4" /> Unlock Bairiya
          </button>
        </form>
        <div className="pt-2">
          <MadeWithLove />
        </div>
      </div>
    </div>
  );
}
