import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldAlert,
  Users,
  Activity,
  Database,
  HardDrive,
  PhoneCall,
  ArrowLeft,
  Ban,
  CheckCircle2,
  EyeOff,
  Search,
} from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip } from 'recharts';
import { apiFetch } from '../lib/api';
import { MadeWithLove } from '../components/MadeWithLove';

interface OverviewResponse {
  stats: {
    totalUsers: number;
    onlineNow: number;
    suspendedUsers: number;
    newUsers7d: number;
    totalGroups: number;
    totalDirectChats: number;
    totalMessagesMetadata: number;
    openReports: number;
    totalCalls: number;
    missedCalls: number;
    encryptedAttachmentCount: number;
    encryptedAttachmentBytes: number;
  };
  activityTrend: { date: string; messages: number; signups: number }[];
  health: {
    database: { status: string; engine: string };
    cache: { status: string; mode: string };
    storage: { driver: string; status: string; totalBytes: number; objectCount: number };
    calls: { sfuProvider: string; turnConfigured: boolean; stunCount: number };
    process: { uptimeSec: number; memoryRssMb: number; nodeVersion: string };
  };
}

export function AdminDashboard() {
  const [tab, setTab] = useState<'overview' | 'users' | 'reports' | 'logs'>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [users, setUsers] = useState<
    {
      id: string;
      uniqueCode: string;
      email: string;
      username: string;
      displayName: string;
      role: string;
      isSuspended: boolean;
      twoFactorEnabled: boolean;
      _count: { reportsAgainst: number; devices: number; sentMessages: number };
    }[]
  >([]);
  const [reports, setReports] = useState<
    {
      id: string;
      reason: string;
      details: string | null;
      status: string;
      createdAt: string;
      reporter: { username: string };
      reportedUser: { username: string } | null;
      reportedConversation: { title: string | null } | null;
    }[]
  >([]);
  const [logs, setLogs] = useState<{
    securityEvents: { id: string; severity: string; eventType: string; ipAddress: string | null; createdAt: string; user: { username: string } | null }[];
    auditLogs: { id: string; action: string; targetType: string; createdAt: string; actor: { username: string } | null }[];
  } | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadOverview = () =>
    apiFetch<OverviewResponse>('/api/admin/overview')
      .then(setOverview)
      .catch((e) => setError(e.message));

  const loadUsers = (q = '') =>
    apiFetch<{ users: typeof users }>(`/api/admin/users?q=${encodeURIComponent(q)}`).then((r) => setUsers(r.users));

  const loadReports = () =>
    apiFetch<{ reports: typeof reports }>('/api/admin/reports').then((r) => setReports(r.reports));

  const loadLogs = () =>
    apiFetch<NonNullable<typeof logs>>('/api/admin/security-logs').then(setLogs);

  useEffect(() => {
    loadOverview();
  }, []);

  useEffect(() => {
    if (tab === 'users') loadUsers(userSearch);
    if (tab === 'reports') loadReports();
    if (tab === 'logs') loadLogs();
  }, [tab]);

  const toggleSuspend = async (id: string, currentlySuspended: boolean) => {
    const reason = currentlySuspended ? undefined : prompt('Reason for suspension:') || 'Trust & safety violation';
    await apiFetch(`/api/admin/users/${id}/suspend`, {
      method: 'PATCH',
      body: JSON.stringify({ suspend: !currentlySuspended, reason }),
    });
    loadUsers(userSearch);
    loadOverview();
  };

  const resolveReport = async (id: string, status: 'RESOLVED' | 'DISMISSED') => {
    await apiFetch(`/api/admin/reports/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, resolutionNote: `Marked ${status} by admin` }),
    });
    loadReports();
    loadOverview();
  };

  const formatBytes = (b: number) => {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="min-h-screen bg-[#f4f8f6] dark:bg-[#091014] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link to="/app" className="p-2 rounded-xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10">
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-brand-500" /> Bairiya Admin Operations
              </h1>
              <p className="text-xs text-slate-500 inline-flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5" /> Zero-access enforced: admins can never read E2EE private message contents
              </p>
            </div>
          </div>

          <div className="flex gap-2 bg-white dark:bg-[#0f181d] p-1 rounded-xl border border-slate-200 dark:border-white/10">
            {(['overview', 'users', 'reports', 'logs'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                  tab === t ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-500 text-sm">{error}</div>}

        {tab === 'overview' && overview && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Total Users', value: overview.stats.totalUsers, sub: `${overview.stats.onlineNow} online now`, icon: Users },
                { label: 'Encrypted Envelopes', value: overview.stats.totalMessagesMetadata, sub: `${overview.stats.totalGroups} groups · ${overview.stats.totalDirectChats} DMs`, icon: Activity },
                { label: 'Open Reports', value: overview.stats.openReports, sub: `${overview.stats.suspendedUsers} suspended accounts`, icon: ShieldAlert },
                { label: 'Calls & Storage', value: overview.stats.totalCalls, sub: `${formatBytes(overview.stats.encryptedAttachmentBytes)} encrypted blobs`, icon: HardDrive },
              ].map((card) => (
                <div key={card.label} className="rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                    <span>{card.label}</span>
                    <card.icon className="w-4 h-4 text-brand-500" />
                  </div>
                  <div className="text-2xl font-bold">{card.value}</div>
                  <div className="text-xs text-slate-400 mt-1">{card.sub}</div>
                </div>
              ))}
            </div>

            <div className="grid lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5">
                <h3 className="font-semibold text-sm mb-4">7-Day Metadata Activity (No Message Content)</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={overview.activityTrend}>
                      <XAxis dataKey="date" stroke="#64748b" fontSize={12} />
                      <YAxis stroke="#64748b" fontSize={12} />
                      <Tooltip />
                      <Area type="monotone" dataKey="messages" stroke="#14b8a6" fill="#14b8a6" fillOpacity={0.18} />
                      <Area type="monotone" dataKey="signups" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.12} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5 space-y-3 text-sm">
                <h3 className="font-semibold">System Health</h3>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-black/25">
                  <span className="inline-flex items-center gap-2"><Database className="w-4 h-4 text-brand-500" /> Database</span>
                  <span className="text-xs font-mono text-emerald-500">{overview.health.database.engine} · {overview.health.database.status}</span>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-black/25">
                  <span className="inline-flex items-center gap-2"><Activity className="w-4 h-4 text-brand-500" /> Presence Cache</span>
                  <span className="text-xs font-mono text-emerald-500">{overview.health.cache.mode}</span>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-black/25">
                  <span className="inline-flex items-center gap-2"><HardDrive className="w-4 h-4 text-brand-500" /> Storage</span>
                  <span className="text-xs font-mono">{overview.health.storage.driver} · {overview.health.storage.objectCount} objs</span>
                </div>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-black/25">
                  <span className="inline-flex items-center gap-2"><PhoneCall className="w-4 h-4 text-brand-500" /> WebRTC SFU</span>
                  <span className="text-xs font-mono">{overview.health.calls.sfuProvider} · TURN {overview.health.calls.turnConfigured ? 'ON' : 'OFF'}</span>
                </div>
                <div className="text-xs text-slate-500 pt-2">
                  Node {overview.health.process.nodeVersion} · RSS {overview.health.process.memoryRssMb} MB · Uptime {overview.health.process.uptimeSec}s
                </div>
              </div>
            </div>
          </>
        )}

        {tab === 'users' && (
          <div className="rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  placeholder="Search by username, email, or unique ID..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-sm outline-none"
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    loadUsers(e.target.value);
                  }}
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500 border-b border-slate-200 dark:border-white/10 text-left">
                  <tr>
                    <th className="py-2.5 pr-4">User</th>
                    <th className="py-2.5 pr-4">ID</th>
                    <th className="py-2.5 pr-4">Role</th>
                    <th className="py-2.5 pr-4">2FA</th>
                    <th className="py-2.5 pr-4">Devices</th>
                    <th className="py-2.5 pr-4">Reports</th>
                    <th className="py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium">{u.displayName}</div>
                        <div className="text-xs text-slate-500">@{u.username} · {u.email}</div>
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs">{u.uniqueCode}</td>
                      <td className="py-3 pr-4 text-xs">{u.role}</td>
                      <td className="py-3 pr-4 text-xs">{u.twoFactorEnabled ? 'On' : 'Off'}</td>
                      <td className="py-3 pr-4 text-xs">{u._count.devices}</td>
                      <td className="py-3 pr-4 text-xs">{u._count.reportsAgainst}</td>
                      <td className="py-3">
                        {u.role !== 'ADMIN' && (
                          <button
                            onClick={() => toggleSuspend(u.id, u.isSuspended)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium ${
                              u.isSuspended
                                ? 'bg-emerald-500/10 text-emerald-500'
                                : 'bg-rose-500/10 text-rose-500'
                            }`}
                          >
                            {u.isSuspended ? <><CheckCircle2 className="w-3.5 h-3.5" /> Restore</> : <><Ban className="w-3.5 h-3.5" /> Suspend</>}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'reports' && (
          <div className="rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5 space-y-3">
            {reports.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-8">No abuse reports submitted.</p>
            ) : (
              reports.map((r) => (
                <div key={r.id} className="p-4 rounded-xl border border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold">
                      {r.reason} · <span className="text-xs font-mono text-brand-500">{r.status}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Reported by @{r.reporter.username} · Target: {r.reportedUser ? `@${r.reportedUser.username}` : r.reportedConversation?.title || 'Group'}
                    </div>
                    {r.details && <p className="text-xs text-slate-400 mt-1">{r.details}</p>}
                  </div>
                  {r.status === 'OPEN' && (
                    <div className="flex gap-2">
                      <button onClick={() => resolveReport(r.id, 'RESOLVED')} className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-xs font-medium">
                        Resolve
                      </button>
                      <button onClick={() => resolveReport(r.id, 'DISMISSED')} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/15 text-xs font-medium">
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'logs' && logs && (
          <div className="grid lg:grid-cols-2 gap-5">
            <div className="rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5 space-y-2.5">
              <h3 className="font-semibold text-sm">Security Events</h3>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {logs.securityEvents.map((e) => (
                  <div key={e.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-black/25 flex items-center justify-between">
                    <div>
                      <span className={`font-mono font-semibold ${e.severity === 'CRITICAL' ? 'text-rose-500' : e.severity === 'WARN' ? 'text-amber-500' : 'text-brand-500'}`}>
                        [{e.severity}]
                      </span>{' '}
                      {e.eventType} {e.user ? `(@${e.user.username})` : ''}
                    </div>
                    <span className="text-slate-400">{new Date(e.createdAt).toLocaleTimeString()}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-2xl bg-white dark:bg-[#0f181d] border border-slate-200 dark:border-white/10 p-5 space-y-2.5">
              <h3 className="font-semibold text-sm">Privileged Audit Log</h3>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {logs.auditLogs.map((a) => (
                  <div key={a.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-black/25 flex items-center justify-between">
                    <div>
                      <strong>{a.action}</strong> · {a.targetType} {a.actor ? `by @${a.actor.username}` : ''}
                    </div>
                    <span className="text-slate-400">{new Date(a.createdAt).toLocaleTimeString()}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        <div className="pt-4 text-center">
          <MadeWithLove />
        </div>
      </div>
    </div>
  );
}
