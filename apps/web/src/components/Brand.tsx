import React from 'react';
import { resolveAssetUrl } from '../lib/api';

export function BairiyaLogo({ size = 36, showText = true }: { size?: number; showText?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        fill="none"
        className="shrink-0 rounded-xl shadow-sm"
      >
        <defs>
          <linearGradient id="bairiyaGrad" x1="16" y1="8" x2="112" y2="120" gradientUnits="userSpaceOnUse">
            <stop stopColor="#14b8a6" />
            <stop offset="1" stopColor="#0d5b54" />
          </linearGradient>
        </defs>
        <rect width="128" height="128" rx="30" fill="url(#bairiyaGrad)" />
        <path
          d="M44 40C44 36.6863 46.6863 34 50 34H70C79.3888 34 87 41.6112 87 51C87 56.9 84 62.1 79.4 65.2C85.7 68.1 90 74.5 90 82C90 92.4934 81.4934 101 71 101H50C46.6863 101 44 98.3137 44 95V40Z"
          stroke="white"
          strokeWidth="7"
          strokeLinejoin="round"
        />
        <circle cx="67" cy="52" r="6" fill="white" />
        <path d="M67 58V67M58 80H77" stroke="white" strokeWidth="6.5" strokeLinecap="round" />
        <path d="M34 94L24 108L43 100" fill="white" />
      </svg>
      {showText && (
        <span className="font-bold tracking-tight text-lg text-slate-900 dark:text-white">
          Bairiya
        </span>
      )}
    </div>
  );
}

const AVATAR_GRADIENTS = [
  'from-teal-500 to-emerald-700',
  'from-cyan-500 to-blue-700',
  'from-indigo-500 to-violet-700',
  'from-amber-500 to-orange-700',
  'from-rose-500 to-pink-700',
  'from-sky-500 to-teal-700',
];

export function Avatar({
  name,
  src,
  size = 'md',
  online,
}: {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
}) {
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const dims =
    size === 'xs'
      ? 'w-7 h-7 text-xs'
      : size === 'sm'
        ? 'w-9 h-9 text-xs'
        : size === 'lg'
          ? 'w-14 h-14 text-lg'
          : size === 'xl'
            ? 'w-20 h-20 text-2xl'
            : 'w-11 h-11 text-sm';

  const initials = (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const idx = Math.abs(
    (name || '').split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
  ) % AVATAR_GRADIENTS.length;

  return (
    <div className={`relative shrink-0 ${dims}`}>
      {src && !imgFailed ? (
        <img
          src={resolveAssetUrl(src) || src}
          alt={name}
          onError={() => setImgFailed(true)}
          className={`${dims} rounded-full object-cover ring-1 ring-black/5 dark:ring-white/10`}
        />
      ) : (
        <div
          className={`${dims} rounded-full bg-gradient-to-br ${AVATAR_GRADIENTS[idx]} text-white font-semibold flex items-center justify-center shadow-inner`}
        >
          {initials}
        </div>
      )}
      {online !== undefined && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white dark:border-[#0f181d] ${
            online ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
          }`}
        />
      )}
    </div>
  );
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return 'now';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`;
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
