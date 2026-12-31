import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck, Eye, EyeOff, ArrowRight, Loader2, KeyRound, MailCheck, Camera } from 'lucide-react';
import { BairiyaLogo, Avatar } from '../components/Brand';
import { MadeWithLove } from '../components/MadeWithLove';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { apiFetch, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { AuthUser } from '../types';

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#f4f8f6] dark:bg-[#091014]">
      <div className="hidden lg:flex lg:w-[44%] flex-col justify-between p-12 bg-gradient-to-br from-[#0d4d47] via-[#0b2a2d] to-[#081317] text-white">
        <Link to="/">
          <BairiyaLogo size={36} />
        </Link>
        <div className="space-y-4 max-w-md">
          <div className="inline-flex items-center gap-2 text-xs font-medium px-3 py-1 rounded-full bg-white/10 text-brand-200">
            <ShieldCheck className="w-4 h-4" /> Genuine End-to-End Encryption
          </div>
          <h2 className="text-3xl font-bold leading-tight">
            Your conversations belong exclusively to you and the people you trust.
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Private identity keys are generated on your device inside IndexedDB and never transmitted to Bairiya servers.
          </p>
        </div>
        <div className="space-y-2 text-xs text-slate-400">
          <div>Signal Protocol · Argon2id · TOTP 2FA · WebRTC Calling</div>
          <MadeWithLove className="!text-slate-300" />
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-8">
            <Link to="/">
              <BairiyaLogo size={34} />
            </Link>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{title}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 mb-6">{subtitle}</p>
          <div className="rounded-3xl bg-white dark:bg-[#0f181d] border border-slate-200/80 dark:border-white/10 p-6 sm:p-7 shadow-soft">
            {children}
          </div>
          <div className="mt-5 text-center">
            <MadeWithLove />
          </div>
        </div>
      </div>
    </div>
  );
}

const inputCls =
  'w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-sm outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition';

export function RegisterPage() {
  const { loginSuccess } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    displayName: '',
    username: '',
    email: '',
    phone: '',
    password: '',
  });
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        accessToken: string;
        csrfToken: string;
        deviceId: string;
        user: AuthUser;
        devOtpCode?: string;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          deviceName: navigator.userAgent.includes('Mobile') ? 'Mobile Browser' : 'Web Browser',
          platform: navigator.platform || 'web',
        }),
      });
      await loginSuccess(res);
      navigate(`/verify-otp?email=${encodeURIComponent(form.email)}${res.devOtpCode ? `&devCode=${res.devOtpCode}` : ''}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Create your Bairiya account" subtitle="Set up your encrypted identity in under a minute.">
      <form onSubmit={submit} className="space-y-4">
        {error && <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs">{error}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Display Name</label>
            <input
              required
              className={`${inputCls} mt-1`}
              placeholder="Aarav Mehta"
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Username</label>
            <input
              required
              className={`${inputCls} mt-1`}
              placeholder="aarav_m"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })}
            />
          </div>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Email</label>
          <input
            required
            type="email"
            className={`${inputCls} mt-1`}
            placeholder="you@domain.com"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Phone number (optional, E.164)</label>
          <input
            type="tel"
            className={`${inputCls} mt-1`}
            placeholder="+919876543210"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Password</label>
          <div className="relative mt-1">
            <input
              required
              type={showPw ? 'text' : 'password'}
              className={`${inputCls} pr-10`}
              placeholder="Min 10 chars, upper, lower & number"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <button
              type="button"
              onClick={() => setShowPw((s) => !s)}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
            >
              {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>
        <button
          disabled={loading}
          className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <>Create Account <ArrowRight className="w-4 h-4" /></>}
        </button>
        <div className="relative py-1">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200 dark:border-white/10" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
            <span className="bg-white dark:bg-[#0f181d] px-2 text-slate-400">or</span>
          </div>
        </div>
        <GoogleSignInButton
          text="signup_with"
          onSuccess={async (auth) => {
            await loginSuccess(auth);
            navigate(auth.user.onboardingComplete ? '/app' : '/onboarding');
          }}
          onError={(msg) => setError(msg)}
        />
        <p className="text-xs text-center text-slate-500 dark:text-slate-400 pt-2">
          Already have an account?{' '}
          <Link to="/login" className="text-brand-600 dark:text-brand-400 font-medium hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function LoginPage() {
  const { loginSuccess } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [requires2FA, setRequires2FA] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [forgotState, setForgotState] = useState({ email: '', code: '', newPassword: '', step: 1, msg: '', devCode: '' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        requires2FA?: boolean;
        accessToken?: string;
        csrfToken?: string;
        deviceId?: string;
        user?: AuthUser;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          password,
          ...(requires2FA ? (useRecovery ? { recoveryCode } : { totpCode }) : {}),
          deviceName: navigator.userAgent.includes('Mobile') ? 'Mobile Browser' : 'Web Browser',
          platform: navigator.platform || 'web',
        }),
      });
      if (res.requires2FA) {
        setRequires2FA(true);
        setLoading(false);
        return;
      }
      if (res.accessToken && res.user && res.deviceId) {
        await loginSuccess({
          accessToken: res.accessToken,
          csrfToken: res.csrfToken || '',
          deviceId: res.deviceId,
          user: res.user,
        });
        navigate(res.user.onboardingComplete ? '/app' : '/onboarding');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const requestReset = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ devOtpCode?: string }>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ target: forgotState.email, channel: 'EMAIL', purpose: 'RESET_PASSWORD' }),
      });
      setForgotState((s) => ({
        ...s,
        step: 2,
        devCode: res.devOtpCode || '',
        msg: 'Reset code dispatched to your email.',
      }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send reset code.');
    }
  };

  const confirmReset = async () => {
    setError(null);
    try {
      await apiFetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify({
          target: forgotState.email,
          channel: 'EMAIL',
          code: forgotState.code,
          newPassword: forgotState.newPassword,
        }),
      });
      setShowForgot(false);
      setForgotState({ email: '', code: '', newPassword: '', step: 1, msg: '', devCode: '' });
      setError(null);
      alert('Password reset successfully. Sign in with your new password.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Reset failed.');
    }
  };

  if (showForgot) {
    return (
      <AuthShell title="Recover your account" subtitle="Verify via one-time code to set a new password.">
        <div className="space-y-4">
          {error && <div className="p-3 rounded-xl bg-rose-500/10 text-rose-500 text-xs">{error}</div>}
          {forgotState.msg && <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500 text-xs">{forgotState.msg}</div>}
          {forgotState.devCode && (
            <div className="p-3 rounded-xl bg-amber-500/10 text-amber-500 text-xs font-mono">
              Dev OTP Preview: {forgotState.devCode}
            </div>
          )}
          <input
            className={inputCls}
            type="email"
            placeholder="Account email"
            value={forgotState.email}
            onChange={(e) => setForgotState({ ...forgotState, email: e.target.value })}
          />
          {forgotState.step === 2 && (
            <>
              <input
                className={inputCls}
                placeholder="6-digit OTP code"
                value={forgotState.code}
                onChange={(e) => setForgotState({ ...forgotState, code: e.target.value })}
              />
              <input
                className={inputCls}
                type="password"
                placeholder="New strong password"
                value={forgotState.newPassword}
                onChange={(e) => setForgotState({ ...forgotState, newPassword: e.target.value })}
              />
            </>
          )}
          <button
            onClick={forgotState.step === 1 ? requestReset : confirmReset}
            className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-sm"
          >
            {forgotState.step === 1 ? 'Send Recovery Code' : 'Reset Password'}
          </button>
          <button
            onClick={() => setShowForgot(false)}
            className="w-full text-xs text-slate-500 hover:underline"
          >
            Back to login
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to access your encrypted chats and calls.">
      <form onSubmit={submit} className="space-y-4">
        {error && <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs">{error}</div>}
        <div>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Email, username, or phone</label>
          <input
            required
            className={`${inputCls} mt-1`}
            placeholder="aarav@bairiya.app"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Password</label>
            <button
              type="button"
              onClick={() => setShowForgot(true)}
              className="text-xs text-brand-600 dark:text-brand-400 hover:underline"
            >
              Forgot password?
            </button>
          </div>
          <input
            required
            type="password"
            className={`${inputCls} mt-1`}
            placeholder="••••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        {requires2FA && (
          <div className="p-3.5 rounded-2xl bg-brand-500/10 border border-brand-500/20 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-brand-600 dark:text-brand-300 inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" /> Two-Factor Verification
              </span>
              <button
                type="button"
                onClick={() => setUseRecovery((r) => !r)}
                className="text-[11px] text-brand-500 underline"
              >
                {useRecovery ? 'Use authenticator' : 'Use recovery code'}
              </button>
            </div>
            {useRecovery ? (
              <input
                className={inputCls}
                placeholder="XXXX-XXXX"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
              />
            ) : (
              <input
                className={`${inputCls} font-mono tracking-[0.4em] text-center`}
                maxLength={6}
                placeholder="000000"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
              />
            )}
          </div>
        )}

        <button
          disabled={loading}
          className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <>Sign In <ArrowRight className="w-4 h-4" /></>}
        </button>

        <div className="relative py-1">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200 dark:border-white/10" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
            <span className="bg-white dark:bg-[#0f181d] px-2 text-slate-400">or</span>
          </div>
        </div>
        <GoogleSignInButton
          text="continue_with"
          onSuccess={async (auth) => {
            await loginSuccess(auth);
            navigate(auth.user.onboardingComplete ? '/app' : '/onboarding');
          }}
          onError={(msg) => setError(msg)}
        />

        <p className="text-xs text-center text-slate-500 dark:text-slate-400 pt-2">
          New to Bairiya?{' '}
          <Link to="/register" className="text-brand-600 dark:text-brand-400 font-medium hover:underline">
            Create an account
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function VerifyOtpPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refreshMe } = useAuth();
  const email = params.get('email') || '';
  const initialDevCode = params.get('devCode') || '';
  const [code, setCode] = useState(initialDevCode);
  const [devCode, setDevCode] = useState(initialDevCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ target: email, channel: 'EMAIL', purpose: 'VERIFY_EMAIL', code }),
      });
      await refreshMe().catch(() => {});
      navigate('/onboarding');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid code.');
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ devOtpCode?: string }>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ target: email, channel: 'EMAIL', purpose: 'VERIFY_EMAIL' }),
      });
      if (res.devOtpCode) setDevCode(res.devOtpCode);
      setInfo('A new verification code has been sent.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to resend code.');
    }
  };

  return (
    <AuthShell title="Verify your email" subtitle={`Enter the 6-digit code sent to ${email || 'your inbox'}.`}>
      <form onSubmit={verify} className="space-y-4">
        <div className="flex justify-center">
          <div className="w-12 h-12 rounded-2xl bg-brand-500/10 text-brand-500 flex items-center justify-center">
            <MailCheck className="w-6 h-6" />
          </div>
        </div>
        {devCode && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-300 text-xs font-mono text-center">
            Local Dev OTP: <strong>{devCode}</strong>
          </div>
        )}
        {error && <div className="p-3 rounded-xl bg-rose-500/10 text-rose-500 text-xs">{error}</div>}
        {info && <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500 text-xs">{info}</div>}
        <input
          required
          maxLength={6}
          className={`${inputCls} text-center font-mono text-xl tracking-[0.5em]`}
          placeholder="000000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
        <button
          disabled={loading || code.length !== 6}
          className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-sm disabled:opacity-60"
        >
          {loading ? 'Verifying...' : 'Verify & Continue'}
        </button>
        <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
          <button type="button" onClick={resend} className="text-brand-500 hover:underline">
            Resend code
          </button>
          <button type="button" onClick={() => navigate('/onboarding')} className="hover:underline">
            Skip for now
          </button>
        </div>
      </form>
    </AuthShell>
  );
}

export function OnboardingPage() {
  const { user, updateUserLocal } = useAuth();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || null);
  const [saving, setSaving] = useState(false);

  const handleAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('avatar', file);
    const res = await apiFetch<{ avatarUrl: string }>('/api/users/me/avatar', { method: 'POST', body: fd });
    setAvatarUrl(res.avatarUrl);
    updateUserLocal({ avatarUrl: res.avatarUrl });
  };

  const finish = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ user: Partial<AuthUser> }>('/api/users/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({ displayName, bio }),
      });
      updateUserLocal({ ...res.user, onboardingComplete: true });
      navigate('/app');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AuthShell title="Complete your profile" subtitle="Your E2EE identity keys are generated and active on this device.">
      <form onSubmit={finish} className="space-y-5">
        <div className="flex flex-col items-center gap-3">
          <label className="relative cursor-pointer group">
            <Avatar name={displayName || user?.username || 'B'} src={avatarUrl} size="xl" />
            <div className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
              <Camera className="w-5 h-5" />
            </div>
            <input type="file" accept="image/*" className="hidden" onChange={handleAvatar} />
          </label>
          <span className="text-xs font-mono text-brand-600 dark:text-brand-400">
            ID: {user?.uniqueCode} · @{user?.username}
          </span>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Display Name</label>
          <input required className={`${inputCls} mt-1`} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Bio / Status</label>
          <textarea
            rows={3}
            maxLength={240}
            className={`${inputCls} mt-1 resize-none`}
            placeholder="Available on Bairiya — encrypted by default."
            value={bio}
            onChange={(e) => setBio(e.target.value)}
          />
        </div>
        <button
          disabled={saving}
          className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <>Enter Bairiya <ArrowRight className="w-4 h-4" /></>}
        </button>
      </form>
    </AuthShell>
  );
}
