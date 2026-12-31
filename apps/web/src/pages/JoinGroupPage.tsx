import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Loader2, Users } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { MadeWithLove } from '../components/MadeWithLove';

export function JoinGroupPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'error'>('loading');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!code) return;
    apiFetch<{ conversationId: string }>(`/api/conversations/join/${code}`, { method: 'POST' })
      .then((res) => navigate(`/app/c/${res.conversationId}`, { replace: true }))
      .catch((err) => {
        setStatus('error');
        setMsg(err instanceof ApiError ? err.message : 'Invalid or revoked invite link.');
      });
  }, [code, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#091014] text-white p-6">
      <div className="max-w-sm w-full rounded-3xl bg-[#0f181d] border border-white/10 p-8 text-center space-y-4">
        <Users className="w-10 h-10 text-brand-400 mx-auto" />
        {status === 'loading' ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-brand-400" />
            <p className="text-sm text-slate-300">Joining encrypted group...</p>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold">Cannot Join Group</h2>
            <p className="text-xs text-rose-400">{msg}</p>
            <Link to="/app" className="inline-block px-5 py-2.5 rounded-xl bg-brand-600 text-sm font-semibold">
              Back to Chats
            </Link>
          </>
        )}
        <div className="pt-2">
          <MadeWithLove />
        </div>
      </div>
    </div>
  );
}
