import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ShieldCheck,
  Lock,
  Video,
  Users,
  Smartphone,
  FileLock2,
  Sun,
  Moon,
  ArrowRight,
  CheckCircle2,
  Download,
  KeyRound,
  EyeOff,
} from 'lucide-react';
import { BairiyaLogo } from '../components/Brand';
import { MadeWithLove } from '../components/MadeWithLove';
import { useTheme } from '../context/ThemeContext';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

export function LandingPage() {
  const { theme, toggleTheme } = useTheme();
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const features = [
    {
      icon: Lock,
      title: 'Signal Protocol E2EE',
      desc: 'Genuine X3DH key agreement and Double Ratchet forward secrecy. Private keys never leave your device.',
    },
    {
      icon: Users,
      title: 'Encrypted Group Chats',
      desc: 'Ratcheted Sender Keys, admin & moderator roles, announcements, @mentions, and revocable invite links.',
    },
    {
      icon: Video,
      title: 'Voice & Video Calling',
      desc: 'HD WebRTC 1:1 & group calls with screen sharing, camera switching, speaker selection, and ICE recovery.',
    },
    {
      icon: FileLock2,
      title: 'Encrypted Attachments',
      desc: 'Images, videos, PDFs, Office docs, and voice notes encrypted with AES-256-GCM before upload.',
    },
    {
      icon: KeyRound,
      title: '2FA & Zero-Knowledge Backup',
      desc: 'Argon2id auth, TOTP 2FA with recovery codes, device revocation, and passphrase-encrypted key backup.',
    },
    {
      icon: Smartphone,
      title: 'Installable Everywhere',
      desc: 'Responsive PWA engineered for macOS, Windows, Linux, iPhone, Android, and tablets.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#f6faf8] dark:bg-[#091014] text-slate-900 dark:text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 dark:border-white/5 bg-white/80 dark:bg-[#091014]/80 glass-panel">
        <div className="max-w-7xl mx-auto px-5 h-16 flex items-center justify-between">
          <BairiyaLogo size={34} />
          <nav className="hidden md:flex items-center gap-7 text-sm text-slate-600 dark:text-slate-300">
            <a href="#features" className="hover:text-brand-600 dark:hover:text-brand-400 transition">Features</a>
            <a href="#security" className="hover:text-brand-600 dark:hover:text-brand-400 transition">Security</a>
            <a href="#platforms" className="hover:text-brand-600 dark:hover:text-brand-400 transition">Platforms</a>
          </nav>
          <div className="flex items-center gap-2.5">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5 transition"
              title="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <Link
              to="/login"
              className="px-3.5 py-2 text-sm font-medium rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 transition"
            >
              Sign in
            </Link>
            <Link
              to="/register"
              className="px-4 py-2 text-sm font-semibold rounded-xl bg-brand-600 hover:bg-brand-500 text-white shadow-sm transition inline-flex items-center gap-1.5"
            >
              Get Started <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="max-w-7xl mx-auto px-5 pt-16 pb-20 lg:pt-24 lg:pb-28 grid lg:grid-cols-12 gap-12 items-center">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="lg:col-span-6 space-y-6"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-brand-500/10 border border-brand-500/20 text-brand-700 dark:text-brand-300 text-xs font-medium">
            <ShieldCheck className="w-4 h-4" />
            Signal Protocol · Argon2id · Zero Plaintext Storage
          </div>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.08]">
            Private messaging,{' '}
            <span className="bg-gradient-to-r from-brand-500 to-cyan-400 bg-clip-text text-transparent">
              built for real life.
            </span>
          </h1>
          <p className="text-lg text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
            Bairiya combines the speed and convenience of WhatsApp and Telegram with mathematically verified end-to-end encryption inspired by Signal. Every message, voice note, and attachment is encrypted on your device before it ever touches the network.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              to="/register"
              className="px-6 py-3.5 rounded-2xl bg-brand-600 hover:bg-brand-500 text-white font-semibold shadow-glow transition inline-flex items-center gap-2"
            >
              Create Secure Account <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              to="/login"
              className="px-6 py-3.5 rounded-2xl border border-slate-300 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/5 font-semibold transition"
            >
              Open Web App
            </Link>
            {installEvent && (
              <button
                onClick={() => installEvent.prompt()}
                className="px-5 py-3.5 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold inline-flex items-center gap-2"
              >
                <Download className="w-4 h-4" /> Install App
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-3 text-sm text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-brand-500" /> No ads or trackers</span>
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-brand-500" /> Multi-device sync</span>
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-brand-500" /> Open security design</span>
          </div>
        </motion.div>

        {/* Interactive App Preview Mock */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.55, delay: 0.1 }}
          className="lg:col-span-6"
        >
          <div className="rounded-[28px] border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0f181d] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#132027]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-brand-500 to-emerald-700 text-white font-semibold flex items-center justify-center text-xs">
                  MS
                </div>
                <div>
                  <div className="text-sm font-semibold">Maya Sen</div>
                  <div className="text-[11px] text-emerald-500 inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" /> End-to-end encrypted · Verified
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-300">
                X3DH + Double Ratchet
              </span>
            </div>
            <div className="p-5 space-y-3.5 chat-canvas-light dark:chat-canvas-dark min-h-[280px]">
              <div className="max-w-[78%] rounded-2xl rounded-tl-md bg-white dark:bg-[#192830] px-4 py-2.5 shadow-sm text-sm">
                Uploaded the encrypted architecture brief. SHA-256 verified before upload!
                <div className="text-[10px] text-slate-400 mt-1 text-right">14:18</div>
              </div>
              <div className="max-w-[78%] ml-auto rounded-2xl rounded-tr-md bg-brand-600 text-white px-4 py-2.5 shadow-sm text-sm">
                Got it and decrypted locally. Starting a WebRTC review call in 2 mins.
                <div className="text-[10px] text-brand-100 mt-1 text-right">14:19 · Read</div>
              </div>
              <div className="max-w-[78%] rounded-2xl rounded-tl-md bg-white dark:bg-[#192830] px-4 py-2.5 shadow-sm text-sm">
                Perfect. Our safety numbers match — zero server visibility.
                <div className="flex items-center gap-1 mt-1.5">
                  <span className="px-1.5 py-0.5 text-xs rounded-full bg-slate-100 dark:bg-white/10">👍 1</span>
                  <span className="px-1.5 py-0.5 text-xs rounded-full bg-slate-100 dark:bg-white/10">🔒 1</span>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Features */}
      <section id="features" className="max-w-7xl mx-auto px-5 py-16">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <h2 className="text-3xl font-bold tracking-tight">Everything you expect. Security you can prove.</h2>
          <p className="text-slate-600 dark:text-slate-400 mt-3">
            Designed like a modern startup product from the database schema to the Web Crypto key store.
          </p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {features.map((f) => (
            <div
              key={f.title}
              className="rounded-2xl p-6 bg-white dark:bg-[#0f181d] border border-slate-200/80 dark:border-white/5 hover:border-brand-500/40 transition shadow-sm"
            >
              <div className="w-11 h-11 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center mb-4">
                <f.icon className="w-5 h-5" />
              </div>
              <h3 className="font-semibold text-lg mb-1.5">{f.title}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Security Guarantee */}
      <section id="security" className="max-w-7xl mx-auto px-5 py-16">
        <div className="rounded-3xl bg-gradient-to-br from-[#0b2e2b] via-[#0d2226] to-[#091216] text-white p-8 sm:p-12 border border-brand-500/20 grid lg:grid-cols-2 gap-8 items-center">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 text-brand-300 text-xs uppercase tracking-widest font-semibold">
              <EyeOff className="w-4 h-4" /> Zero-Access Architecture
            </div>
            <h2 className="text-3xl font-bold">Even our admins cannot read your messages.</h2>
            <p className="text-slate-300 leading-relaxed">
              The Bairiya server only stores opaque encrypted envelopes and delivery metadata. Admin moderation dashboards operate strictly on abuse reports, spam counters, and system health telemetry—never plaintext content or private keys.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4 text-sm">
            {[
              ['Argon2id', '64 MiB password hashing'],
              ['Signal X3DH', 'Per-device key agreement'],
              ['AES-256-GCM', 'Pre-upload file encryption'],
              ['60-Digit', 'Safety number verification'],
            ].map(([title, sub]) => (
              <div key={title} className="rounded-2xl bg-white/5 border border-white/10 p-4">
                <div className="text-brand-300 font-mono font-semibold">{title}</div>
                <div className="text-xs text-slate-300 mt-1">{sub}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Platforms footer */}
      <footer id="platforms" className="border-t border-slate-200 dark:border-white/5 py-10">
        <div className="max-w-7xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-slate-500 dark:text-slate-400">
          <BairiyaLogo size={26} />
          <MadeWithLove />
          <div>Windows · macOS · Linux · Android · iPhone · Tablet</div>
        </div>
      </footer>
    </div>
  );
}
