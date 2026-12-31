import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  User,
  Shield,
  Lock,
  Laptop,
  Bell,
  Trash2,
  Camera,
  Check,
  KeyRound,
  Download,
  Upload,
  LogOut,
  ArrowLeft,
  History,
  AlertTriangle,
} from 'lucide-react';
import { Avatar } from '../components/Brand';
import { MadeWithLove } from '../components/MadeWithLove';
import { disableAppLock, isAppLockEnabled, setAppLockPin, triggerManualAppLock } from '../components/AppLockGate';
import {
  getCustomSound,
  getSelectedCallTone,
  getSelectedMessageTone,
  playMessageSound,
  removeCustomSound,
  saveCustomSound,
  setSelectedCallTone,
  setSelectedMessageTone,
  startIncomingRingtone,
  stopRingtone,
  type CallTonePreset,
  type MessageTonePreset,
} from '../lib/sounds';
import { apiFetch, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  exportEncryptedKeyBackup,
  restoreEncryptedKeyBackup,
  type EncryptedBackupBlob,
} from '../crypto/e2ee';

type Tab = 'profile' | 'privacy' | 'security' | 'devices' | 'notifications';

export function SettingsPage({ initialTab = 'profile' }: { initialTab?: Tab }) {
  const { user, updateUserLocal, signalStore, logout } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [toast, setToast] = useState<string | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  // Profile state
  const [profile, setProfile] = useState({
    displayName: user?.displayName || '',
    username: user?.username || '',
    bio: user?.bio || '',
  });
  const [deletePw, setDeletePw] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Privacy state
  const [privacy, setPrivacy] = useState(
    user?.privacy || {
      showLastSeen: 'EVERYONE' as const,
      showOnlineStatus: 'EVERYONE' as const,
      showProfilePhoto: 'EVERYONE' as const,
      readReceiptsEnabled: true,
      typingIndicatorsEnabled: true,
      allowDirectMessagesFrom: 'EVERYONE' as const,
      allowGroupInvitesFrom: 'EVERYONE' as const,
    }
  );

  // Notifications state
  const [notif, setNotif] = useState(
    user?.notifications || {
      pushEnabled: true,
      soundEnabled: true,
      showMessagePreview: false,
      callNotifications: true,
      groupMentionsOnly: false,
      desktopNotifications: true,
    }
  );

  // 2FA & Backup state
  const [twoFaSetup, setTwoFaSetup] = useState<{ qrDataUrl: string; secretBase32: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [disable2faPw, setDisable2faPw] = useState('');
  const [backupPass, setBackupPass] = useState('');
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [appLockOn, setAppLockOn] = useState(() => isAppLockEnabled());
  const [newLockPin, setNewLockPin] = useState('');
  const [callTone, setCallTone] = useState<CallTonePreset>(() => getSelectedCallTone());
  const [msgTone, setMsgTone] = useState<MessageTonePreset>(() => getSelectedMessageTone());
  const [customCallName, setCustomCallName] = useState<string | null>(null);
  const [customMsgName, setCustomMsgName] = useState<string | null>(null);

  // Devices & login history
  const [devices, setDevices] = useState<
    {
      id: string;
      deviceName: string;
      platform: string;
      isCurrent: boolean;
      isRevoked: boolean;
      hasSignalKeys: boolean;
      availableOneTimePreKeys: number;
      lastActiveAt: string;
    }[]
  >([]);
  const [history, setHistory] = useState<
    { id: string; ipAddress: string | null; userAgent: string | null; success: boolean; reason: string | null; createdAt: string }[]
  >([]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab === 'devices') {
      apiFetch<{ devices: typeof devices }>('/api/users/me/devices').then((r) => setDevices(r.devices)).catch(() => {});
    }
    if (tab === 'security') {
      apiFetch<{ history: typeof history }>('/api/users/me/login-history').then((r) => setHistory(r.history)).catch(() => {});
      apiFetch<{ backup: { updatedAt: string } | null }>('/api/keys/backup')
        .then((r) => setBackupStatus(r.backup ? `Last backup: ${new Date(r.backup.updatedAt).toLocaleString()}` : 'No encrypted backup saved yet'))
        .catch(() => {});
    }
    if (tab === 'notifications') {
      getCustomSound('call').then((s) => setCustomCallName(s?.name ?? null));
      getCustomSound('message').then((s) => setCustomMsgName(s?.name ?? null));
    }
    return () => stopRingtone();
  }, [tab]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: typeof profile }>('/api/users/me/profile', {
        method: 'PATCH',
        body: JSON.stringify(profile),
      });
      updateUserLocal(res.user);
      flash('Profile updated.');
    } catch (err) {
      flash(err instanceof ApiError ? err.message : 'Update failed.');
    }
  };

  const uploadAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('avatar', file);
    const res = await apiFetch<{ avatarUrl: string }>('/api/users/me/avatar', { method: 'POST', body: fd });
    updateUserLocal({ avatarUrl: res.avatarUrl });
    flash('Avatar updated.');
  };

  const savePrivacy = async (next: typeof privacy) => {
    setPrivacy(next);
    await apiFetch('/api/users/me/privacy', { method: 'PATCH', body: JSON.stringify(next) });
    updateUserLocal({ privacy: next });
    flash('Privacy preference saved.');
  };

  const saveNotif = async (next: typeof notif) => {
    setNotif(next);
    await apiFetch('/api/users/me/notifications', { method: 'PATCH', body: JSON.stringify(next) });
    updateUserLocal({ notifications: next });
    flash('Notification preference saved.');
  };

  const enableBrowserPush = async () => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      flash('Browser push notifications are not supported here.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      flash('Notification permission denied.');
      return;
    }
    const { publicKey } = await apiFetch<{ publicKey: string | null }>('/api/notifications/vapid-public-key');
    if (!publicKey) {
      flash('Desktop alerts enabled. Configure VAPID keys on server for background Web Push.');
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
    await apiFetch('/api/notifications/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub.toJSON()),
    });
    flash('Background push notifications enabled.');
  };

  const start2FA = async () => {
    const res = await apiFetch<{ qrDataUrl: string; secretBase32: string }>('/api/auth/2fa/setup', { method: 'POST' });
    setTwoFaSetup(res);
  };

  const confirm2FA = async () => {
    try {
      const res = await apiFetch<{ recoveryCodes: string[] }>('/api/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode }),
      });
      setRecoveryCodes(res.recoveryCodes);
      setTwoFaSetup(null);
      setTotpCode('');
      updateUserLocal({ twoFactorEnabled: true });
      flash('Two-factor authentication enabled.');
    } catch (err) {
      flash(err instanceof ApiError ? err.message : 'Invalid TOTP code.');
    }
  };

  const disable2FA = async () => {
    try {
      await apiFetch('/api/auth/2fa/disable', { method: 'POST', body: JSON.stringify({ password: disable2faPw }) });
      setDisable2faPw('');
      updateUserLocal({ twoFactorEnabled: false });
      flash('2FA disabled.');
    } catch (err) {
      flash(err instanceof ApiError ? err.message : 'Incorrect password.');
    }
  };

  const createKeyBackup = async () => {
    if (!signalStore) return;
    try {
      const blob = await exportEncryptedKeyBackup(signalStore, backupPass);
      const res = await apiFetch<{ updatedAt: string }>('/api/keys/backup', {
        method: 'PUT',
        body: JSON.stringify(blob),
      });
      setBackupStatus(`Last backup: ${new Date(res.updatedAt).toLocaleString()}`);
      setBackupPass('');
      flash('Encrypted key backup uploaded safely.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Backup failed.');
    }
  };

  const restoreKeyBackup = async () => {
    if (!signalStore) return;
    try {
      const { backup } = await apiFetch<{ backup: EncryptedBackupBlob | null }>('/api/keys/backup');
      if (!backup) {
        flash('No backup found for your account.');
        return;
      }
      await restoreEncryptedKeyBackup(signalStore, backup, backupPass);
      setBackupPass('');
      flash('Keys restored locally from encrypted backup!');
    } catch {
      flash('Decryption failed — check your recovery passphrase.');
    }
  };

  const revokeDevice = async (deviceId: string) => {
    await apiFetch(`/api/users/me/devices/${deviceId}`, { method: 'DELETE' });
    setDevices((prev) => prev.map((d) => (d.id === deviceId ? { ...d, isRevoked: true } : d)));
    flash('Device session revoked.');
  };

  const deleteAccount = async () => {
    setDeleteError(null);
    if (!deletePw.trim()) {
      setDeleteError('Please enter your current password first.');
      return;
    }
    if (!confirm('Permanently delete your Bairiya account and all associated data? This cannot be undone.')) return;
    setDeleting(true);
    try {
      await apiFetch('/api/auth/account/delete', {
        method: 'POST',
        body: JSON.stringify({ password: deletePw }),
      });
      await logout();
      navigate('/');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not delete account.';
      setDeleteError(msg);
      flash(msg);
    } finally {
      setDeleting(false);
    }
  };

  const navItems: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'profile', label: 'Profile', icon: User },
    { id: 'privacy', label: 'Privacy', icon: Lock },
    { id: 'security', label: 'Security & E2EE', icon: Shield },
    { id: 'devices', label: 'Linked Devices', icon: Laptop },
    { id: 'notifications', label: 'Notifications', icon: Bell },
  ];

  const inputCls =
    'w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-sm outline-none focus:ring-2 focus:ring-brand-500/40';

  return (
    <div className="min-h-screen bg-[#f4f8f6] dark:bg-[#091014] text-slate-900 dark:text-slate-100">
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <Link
              to="/app"
              className="p-2 rounded-xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">Settings</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">Account, encryption, privacy & linked devices</p>
            </div>
          </div>
          <button
            onClick={async () => {
              await logout();
              navigate('/');
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium text-rose-500 border border-rose-500/20 hover:bg-rose-500/10 transition"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>

        {toast && (
          <div className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-brand-600 text-white text-sm shadow-xl flex items-center gap-2">
            <Check className="w-4 h-4" /> {toast}
          </div>
        )}

        <div className="grid md:grid-cols-12 gap-6">
          <aside className="md:col-span-3 space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setTab(item.id);
                  navigate(`/app/settings/${item.id}`, { replace: true });
                }}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                  tab === item.id
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/5'
                }`}
              >
                <item.icon className="w-4 h-4" /> {item.label}
              </button>
            ))}
          </aside>

          <main className="md:col-span-9 rounded-3xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-6 shadow-sm space-y-6">
            {tab === 'profile' && (
              <>
                <div className="flex items-center gap-4">
                  <label className="relative cursor-pointer group">
                    <Avatar name={user?.displayName || 'B'} src={user?.avatarUrl} size="xl" />
                    <div className="absolute inset-0 rounded-full bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
                      <Camera className="w-5 h-5" />
                    </div>
                    <input type="file" accept="image/*" className="hidden" onChange={uploadAvatar} />
                  </label>
                  <div>
                    <div className="font-semibold text-lg">{user?.displayName}</div>
                    <div className="text-xs text-slate-500 font-mono">@{user?.username} · {user?.uniqueCode}</div>
                    <div className="text-xs text-emerald-500 mt-1">{user?.email}</div>
                  </div>
                </div>

                <form onSubmit={saveProfile} className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-medium text-slate-500">Display Name</label>
                      <input
                        className={`${inputCls} mt-1`}
                        value={profile.displayName}
                        onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-500">Username</label>
                      <input
                        className={`${inputCls} mt-1`}
                        value={profile.username}
                        onChange={(e) => setProfile({ ...profile, username: e.target.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-500">Bio</label>
                    <textarea
                      rows={3}
                      className={`${inputCls} mt-1 resize-none`}
                      value={profile.bio}
                      onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
                    />
                  </div>
                  <button className="px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-sm font-semibold">
                    Save Changes
                  </button>
                </form>

                <div className="pt-6 border-t border-slate-200 dark:border-white/10 space-y-3">
                  <h3 className="text-sm font-semibold text-rose-500 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" /> Danger Zone: Delete Account
                  </h3>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="password"
                      placeholder="Confirm password to delete account"
                      className={inputCls}
                      value={deletePw}
                      onChange={(e) => {
                        setDeletePw(e.target.value);
                        setDeleteError(null);
                      }}
                    />
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={deleteAccount}
                      className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-sm font-medium shrink-0 inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-4 h-4" /> {deleting ? 'Deleting...' : 'Delete Forever'}
                    </button>
                  </div>
                  {deleteError && (
                    <p className="text-xs text-rose-500 font-medium">{deleteError}</p>
                  )}
                </div>
              </>
            )}

            {tab === 'privacy' && (
              <div className="space-y-5">
                <h2 className="text-lg font-semibold">Privacy Controls</h2>
                {(
                  [
                    ['showLastSeen', 'Last Seen visibility'],
                    ['showOnlineStatus', 'Online status visibility'],
                    ['showProfilePhoto', 'Profile photo visibility'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="flex items-center justify-between gap-4">
                    <span className="text-sm">{label}</span>
                    <select
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs"
                      value={privacy[key]}
                      onChange={(e) => savePrivacy({ ...privacy, [key]: e.target.value as 'EVERYONE' | 'CONTACTS' | 'NOBODY' })}
                    >
                      <option value="EVERYONE">Everyone</option>
                      <option value="CONTACTS">My Contacts</option>
                      <option value="NOBODY">Nobody</option>
                    </select>
                  </div>
                ))}

                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm">Who can send me direct messages</span>
                  <select
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs"
                    value={privacy.allowDirectMessagesFrom}
                    onChange={(e) => savePrivacy({ ...privacy, allowDirectMessagesFrom: e.target.value as 'EVERYONE' | 'CONTACTS' })}
                  >
                    <option value="EVERYONE">Everyone</option>
                    <option value="CONTACTS">Contacts only</option>
                  </select>
                </div>

                {(
                  [
                    ['readReceiptsEnabled', 'Read receipts (blue checkmarks)'],
                    ['typingIndicatorsEnabled', 'Typing indicators'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between cursor-pointer">
                    <span className="text-sm">{label}</span>
                    <input
                      type="checkbox"
                      checked={privacy[key]}
                      onChange={(e) => savePrivacy({ ...privacy, [key]: e.target.checked })}
                      className="w-4 h-4 accent-brand-600"
                    />
                  </label>
                ))}
              </div>
            )}

            {tab === 'security' && (
              <div className="space-y-6">
                <div className="space-y-3">
                  <h2 className="text-lg font-semibold flex items-center gap-2">
                    <KeyRound className="w-5 h-5 text-brand-500" /> Two-Factor Authentication (TOTP)
                  </h2>
                  {user?.twoFactorEnabled ? (
                    <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 space-y-3">
                      <div className="text-sm text-emerald-500 font-medium">2FA is active and protecting your account.</div>
                      <div className="flex gap-2">
                        <input
                          type="password"
                          placeholder="Password to disable 2FA"
                          className={inputCls}
                          value={disable2faPw}
                          onChange={(e) => setDisable2faPw(e.target.value)}
                        />
                        <button onClick={disable2FA} className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium shrink-0">
                          Disable 2FA
                        </button>
                      </div>
                    </div>
                  ) : twoFaSetup ? (
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 space-y-3">
                      <img src={twoFaSetup.qrDataUrl} alt="2FA QR" className="w-44 h-44 rounded-xl bg-white p-2" />
                      <div className="text-xs font-mono text-slate-500">Manual key: {twoFaSetup.secretBase32}</div>
                      <div className="flex gap-2">
                        <input
                          className={inputCls}
                          placeholder="6-digit code from app"
                          value={totpCode}
                          onChange={(e) => setTotpCode(e.target.value)}
                        />
                        <button onClick={confirm2FA} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold shrink-0">
                          Enable
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={start2FA} className="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium">
                      Set up Authenticator App (2FA)
                    </button>
                  )}

                  {recoveryCodes.length > 0 && (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20">
                      <p className="text-xs font-semibold text-amber-500 mb-2">Save these single-use recovery codes securely:</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                        {recoveryCodes.map((c) => (
                          <span key={c} className="px-2 py-1 rounded bg-black/20 text-center">{c}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-5 border-t border-slate-200 dark:border-white/10 space-y-3">
                  <h3 className="text-base font-semibold">Encrypted E2EE Key Backup</h3>
                  <p className="text-xs text-slate-500">
                    Your Signal identity keys are encrypted locally using PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM before being stored on Bairiya. Only your passphrase can decrypt them.
                  </p>
                  {backupStatus && <p className="text-xs text-brand-500 font-mono">{backupStatus}</p>}
                  <input
                    type="password"
                    className={inputCls}
                    placeholder="Enter backup passphrase (min 8 chars)"
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button onClick={createKeyBackup} className="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold inline-flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" /> Upload Encrypted Backup
                    </button>
                    <button onClick={restoreKeyBackup} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-white/15 text-xs font-semibold inline-flex items-center gap-1.5">
                      <Download className="w-3.5 h-3.5" /> Restore From Backup
                    </button>
                  </div>
                </div>

                <div className="pt-5 border-t border-slate-200 dark:border-white/10 space-y-3">
                  <h3 className="text-base font-semibold flex items-center gap-2">
                    <Lock className="w-4 h-4 text-brand-500" /> Device Screen Lock (PIN)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Protects your open Bairiya tab with a salted SHA-256 PIN stored strictly on this device. Auto-locks after 5 minutes of inactivity.
                  </p>
                  {appLockOn ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={triggerManualAppLock}
                        className="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold"
                      >
                        Lock Screen Now
                      </button>
                      <button
                        onClick={() => {
                          disableAppLock();
                          setAppLockOn(false);
                          flash('Screen lock disabled.');
                        }}
                        className="px-4 py-2 rounded-xl border border-rose-500/30 text-rose-500 text-xs font-semibold"
                      >
                        Remove Lock PIN
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="password"
                        inputMode="numeric"
                        placeholder="Set 4+ digit lock PIN"
                        className={inputCls}
                        value={newLockPin}
                        onChange={(e) => setNewLockPin(e.target.value)}
                      />
                      <button
                        onClick={async () => {
                          if (newLockPin.length < 4) {
                            flash('PIN must be at least 4 digits.');
                            return;
                          }
                          await setAppLockPin(newLockPin, 5);
                          setNewLockPin('');
                          setAppLockOn(true);
                          flash('Device screen lock enabled!');
                        }}
                        className="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold shrink-0"
                      >
                        Enable Lock
                      </button>
                    </div>
                  )}
                </div>

                <div className="pt-5 border-t border-slate-200 dark:border-white/10 space-y-2">
                  <h3 className="text-base font-semibold flex items-center gap-2">
                    <History className="w-4 h-4 text-brand-500" /> Recent Login History
                  </h3>
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {history.map((h) => (
                      <div key={h.id} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-black/25">
                        <div>
                          <span className={h.success ? 'text-emerald-500 font-medium' : 'text-rose-500 font-medium'}>
                            {h.success ? 'Success' : 'Blocked'} · {h.reason || 'Login'}
                          </span>
                          <div className="text-slate-500">{h.ipAddress || 'local'} · {(h.userAgent || '').slice(0, 40)}</div>
                        </div>
                        <span className="text-slate-400">{new Date(h.createdAt).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'devices' && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold">Linked Devices & Active Sessions</h2>
                <div className="space-y-3">
                  {devices.map((d) => (
                    <div
                      key={d.id}
                      className="p-4 rounded-2xl border border-slate-200 dark:border-white/10 flex items-center justify-between gap-4"
                    >
                      <div>
                        <div className="text-sm font-semibold flex items-center gap-2">
                          {d.deviceName}
                          {d.isCurrent && <span className="text-[10px] px-2 py-0.5 rounded-full bg-brand-500/15 text-brand-500">This Device</span>}
                          {d.isRevoked && <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500">Revoked</span>}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {d.platform} · Pre-keys: {d.availableOneTimePreKeys} · {d.hasSignalKeys ? 'E2EE Ready' : 'No keys yet'}
                        </div>
                        <div className="text-[11px] text-slate-400">Last active: {new Date(d.lastActiveAt).toLocaleString()}</div>
                      </div>
                      {!d.isRevoked && (
                        <button
                          onClick={() => revokeDevice(d.id)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-500 border border-rose-500/20 hover:bg-rose-500/10"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'notifications' && (
              <div className="space-y-5">
                <h2 className="text-lg font-semibold">Notification Preferences</h2>
                <p className="text-xs text-slate-500">
                  For your privacy, Bairiya never includes decrypted message previews in push notifications by default.
                </p>
                {(
                  [
                    ['pushEnabled', 'Enable push notifications'],
                    ['soundEnabled', 'Notification sounds'],
                    ['callNotifications', 'Incoming call alerts'],
                    ['desktopNotifications', 'Desktop notifications'],
                    ['groupMentionsOnly', 'Group chats: notify on @mentions only'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between cursor-pointer">
                    <span className="text-sm">{label}</span>
                    <input
                      type="checkbox"
                      checked={notif[key]}
                      onChange={(e) => saveNotif({ ...notif, [key]: e.target.checked })}
                      className="w-4 h-4 accent-brand-600"
                    />
                  </label>
                ))}
                <button
                  onClick={enableBrowserPush}
                  className="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium"
                >
                  Enable Browser / PWA Push Alerts
                </button>

                <div className="pt-5 border-t border-slate-200 dark:border-white/10 space-y-4">
                  <div>
                    <h3 className="text-base font-semibold">Ringtones & Alert Sounds</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Choose a built-in tone or upload your own MP3/WAV/M4A file (stored privately on this device).
                    </p>
                  </div>

                  {/* Call Ringtone */}
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-black/25 border border-slate-200 dark:border-white/10 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">Incoming Call Ringtone</span>
                      <div className="flex items-center gap-2">
                        <select
                          className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 text-xs"
                          value={callTone}
                          onChange={(e) => {
                            const val = e.target.value as CallTonePreset;
                            setCallTone(val);
                            setSelectedCallTone(val);
                          }}
                        >
                          <option value="calm">Calm Pulse (Default)</option>
                          <option value="classic">Classic Bell</option>
                          <option value="soft">Soft Chimes</option>
                          {customCallName && <option value="custom">Custom: {customCallName}</option>}
                        </select>
                        <button
                          type="button"
                          onClick={() => void startIncomingRingtone(callTone)}
                          className="px-3 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-medium"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={stopRingtone}
                          className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 text-xs"
                        >
                          Stop
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="px-3 py-1.5 rounded-xl border border-dashed border-brand-500/50 text-brand-600 dark:text-brand-400 cursor-pointer hover:bg-brand-500/10">
                        Upload Custom Call Ringtone
                        <input
                          type="file"
                          accept="audio/*"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const info = await saveCustomSound('call', file);
                              setCustomCallName(info.name);
                              setCallTone('custom');
                              flash(`Saved call ringtone: ${info.name}`);
                            } catch (err) {
                              flash(err instanceof Error ? err.message : 'Upload failed.');
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {customCallName && (
                        <button
                          type="button"
                          onClick={async () => {
                            await removeCustomSound('call');
                            setCustomCallName(null);
                            setCallTone('calm');
                            flash('Reset call ringtone to default.');
                          }}
                          className="text-rose-500 hover:underline"
                        >
                          Remove custom
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Message Alert Sound */}
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-black/25 border border-slate-200 dark:border-white/10 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">New Message Alert Sound</span>
                      <div className="flex items-center gap-2">
                        <select
                          className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 text-xs"
                          value={msgTone}
                          onChange={(e) => {
                            const val = e.target.value as MessageTonePreset;
                            setMsgTone(val);
                            setSelectedMessageTone(val);
                          }}
                        >
                          <option value="pop">Crystal Pop (Default)</option>
                          <option value="ding">Soft Ding</option>
                          <option value="note">Dual Note</option>
                          <option value="silent">Silent</option>
                          {customMsgName && <option value="custom">Custom: {customMsgName}</option>}
                        </select>
                        <button
                          type="button"
                          onClick={() => void playMessageSound(msgTone)}
                          className="px-3 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-medium"
                        >
                          Preview
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="px-3 py-1.5 rounded-xl border border-dashed border-brand-500/50 text-brand-600 dark:text-brand-400 cursor-pointer hover:bg-brand-500/10">
                        Upload Custom Message Sound
                        <input
                          type="file"
                          accept="audio/*"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const info = await saveCustomSound('message', file);
                              setCustomMsgName(info.name);
                              setMsgTone('custom');
                              flash(`Saved message sound: ${info.name}`);
                            } catch (err) {
                              flash(err instanceof Error ? err.message : 'Upload failed.');
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {customMsgName && (
                        <button
                          type="button"
                          onClick={async () => {
                            await removeCustomSound('message');
                            setCustomMsgName(null);
                            setMsgTone('pop');
                            flash('Reset message sound to default.');
                          }}
                          className="text-rose-500 hover:underline"
                        >
                          Remove custom
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>
        <div className="mt-8 text-center">
          <MadeWithLove />
        </div>
      </div>
    </div>
  );
}
