import React, { useEffect, useRef, useState } from 'react';
import { apiFetch, ApiError } from '../lib/api';
import { useTheme } from '../context/ThemeContext';
import type { AuthUser } from '../types';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              width?: number;
              text?: 'signin_with' | 'signup_with' | 'continue_with';
              shape?: 'rectangular' | 'pill';
            }
          ) => void;
        };
      };
    };
  }
}

function loadGoogleScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }
    const existing = document.querySelector('script[data-bairiya-gsi="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.bairiyaGsi = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In script'));
    document.head.appendChild(script);
  });
}

export function GoogleSignInButton({
  text = 'continue_with',
  onSuccess,
  onError,
}: {
  text?: 'signin_with' | 'signup_with' | 'continue_with';
  onSuccess: (data: {
    accessToken: string;
    csrfToken: string;
    deviceId: string;
    user: AuthUser;
  }) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [clientId, setClientId] = useState<string | null>(
    ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '').trim() || null
  );
  const [checked, setChecked] = useState(Boolean(clientId));
  const [busy, setBusy] = useState(false);

  // Fallback: fetch configured GOOGLE_CLIENT_ID directly from backend /api/auth/providers
  useEffect(() => {
    if (clientId) return;
    apiFetch<{ googleEnabled: boolean; googleClientId: string | null }>('/api/auth/providers')
      .then((res) => {
        if (res.googleEnabled && res.googleClientId) setClientId(res.googleClientId);
      })
      .catch(() => {})
      .finally(() => setChecked(true));
  }, [clientId]);

  useEffect(() => {
    if (!clientId || !containerRef.current) return;
    let cancelled = false;

    loadGoogleScript()
      .then(() => {
        if (cancelled || !window.google?.accounts?.id || !containerRef.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response.credential) {
              onError('Google Sign-In did not return a credential.');
              return;
            }
            setBusy(true);
            try {
              const auth = await apiFetch<{
                accessToken: string;
                csrfToken: string;
                deviceId: string;
                user: AuthUser;
              }>('/api/auth/google', {
                method: 'POST',
                body: JSON.stringify({
                  idToken: response.credential,
                  deviceName: navigator.userAgent.includes('Mobile') ? 'Mobile Browser (Google)' : 'Web Browser (Google)',
                  platform: navigator.platform || 'web',
                }),
              });
              await onSuccess(auth);
            } catch (err) {
              onError(err instanceof ApiError ? err.message : 'Google Sign-In failed.');
            } finally {
              setBusy(false);
            }
          },
        });
        containerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: theme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          width: Math.min(containerRef.current.offsetWidth || 340, 380),
          text,
          shape: 'pill',
        });
      })
      .catch(() => {
        if (!cancelled) onError('Could not load Google Sign-In. Check your connection or ad blocker.');
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, theme, text, onSuccess, onError]);

  if (!checked) return null;

  if (!clientId) {
    return (
      <button
        type="button"
        disabled
        className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-500 dark:text-slate-400 opacity-70 cursor-not-allowed"
      >
        Google Sign-In (set GOOGLE_CLIENT_ID in Render to enable)
      </button>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-center w-full overflow-hidden">
        <div ref={containerRef} className="w-full flex justify-center min-h-[40px]" />
      </div>
      {busy && <p className="text-[11px] text-center text-brand-500">Signing in with Google...</p>}
    </div>
  );
}
