import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { X, Copy, Check } from 'lucide-react';

export function QrModal({
  open,
  title,
  subtitle,
  value,
  onClose,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  value: string;
  onClose: () => void;
}) {
  const [dataUrl, setDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !value) return;
    QRCode.toDataURL(value, { width: 260, margin: 2, color: { dark: '#052624', light: '#ffffff' } })
      .then(setDataUrl)
      .catch(() => {});
  }, [open, value]);

  if (!open) return null;

  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#121d24] border border-slate-200 dark:border-white/10 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex justify-center p-4 bg-white rounded-2xl border border-slate-100">
          {dataUrl ? <img src={dataUrl} alt="QR Code" className="w-56 h-56" /> : <div className="w-56 h-56 animate-pulse bg-slate-100 rounded-xl" />}
        </div>
        <div className="mt-4 flex items-center gap-2 p-2.5 rounded-xl bg-slate-100 dark:bg-black/30">
          <code className="flex-1 text-xs font-mono truncate text-slate-700 dark:text-slate-300">{value}</code>
          <button
            onClick={copy}
            className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-brand-600 text-white hover:bg-brand-500 transition"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  );
}
