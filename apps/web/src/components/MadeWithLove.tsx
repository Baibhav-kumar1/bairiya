import React from 'react';
import { Heart } from 'lucide-react';

export function MadeWithLove({ className = '' }: { className?: string }) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 select-none ${className}`}
    >
      <span>Made with</span>
      <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500 shrink-0" />
      <span>by</span>
      <span className="font-semibold text-slate-700 dark:text-slate-200">Baibhav Kumar</span>
    </div>
  );
}
