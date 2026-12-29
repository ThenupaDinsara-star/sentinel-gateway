import React, { useEffect, useState } from 'react';
import { ShieldCheck, Terminal, AlertTriangle } from 'lucide-react';
import { saasFetch } from '../lib/saasApi';
import { resolveApiUrl } from '../lib/api';

export const VerifyProofPage: React.FC<{ nullifier: string; navigate: (path: string) => void }> = ({
  nullifier,
  navigate,
}) => {
  const [passport, setPassport] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      setError(null);
      const res = await fetch(resolveApiUrl(`/api/v4/zk/passport/${encodeURIComponent(nullifier)}`));
      if (!res.ok) {
        setError(`Proof passport not found (HTTP ${res.status}).`);
        return;
      }
      setPassport((await res.json()) as Record<string, unknown>);
    })();
  }, [nullifier]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-500" />
          <span>Public ZK-Blind Proof Certificate</span>
        </h1>
        <button type="button" onClick={() => navigate('/')} className="text-xs text-emerald-500 hover:underline">
          Back to Command Center
        </button>
      </div>
      <img
        src={resolveApiUrl(`/api/v4/zk/badge/${encodeURIComponent(nullifier)}.svg`)}
        alt="Sentinel Gateway ZK-Blind ML-DSA-65 Verified Badge"
        className="h-9"
      />
      {error ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-500 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" />
          <span>{error}</span>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
          <pre dir="ltr" className="text-xs font-mono overflow-x-auto text-slate-700 dark:text-slate-300">
            {passport ? JSON.stringify(passport, null, 2) : 'Loading passport...'}
          </pre>
        </div>
      )}
    </div>
  );
};

export const AdminConsolePage: React.FC = () => {
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [workspaces, setWorkspaces] = useState<Array<Record<string, unknown>>>([]);
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [outbox, setOutbox] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    const [o, w, t, e] = await Promise.all([
      saasFetch<Record<string, unknown>>('/api/v4/admin/overview'),
      saasFetch<{ workspaces?: Array<Record<string, unknown>> }>('/api/v4/admin/workspaces'),
      saasFetch<{ tickets?: Array<Record<string, unknown>> }>('/api/v4/admin/tickets'),
      saasFetch<{ emails?: Array<Record<string, unknown>> }>('/api/v4/admin/outbox'),
    ]);
    if (!o.ok) {
      setError(o.data.error || 'Superadmin access required.');
      return;
    }
    setOverview(o.data);
    if (w.ok) setWorkspaces(w.data.workspaces || []);
    if (t.ok) setTickets(t.data.tickets || []);
    if (e.ok) setOutbox(e.data.emails || []);
  };

  useEffect(() => {
    void load();
  }, []);

  if (error) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center text-xs text-rose-500">
        {error}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <h1 className="text-xl font-bold flex items-center gap-2">
        <Terminal className="h-5 w-5 text-emerald-500" />
        <span>Founder Operations Console</span>
      </h1>
      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
            <div className="text-slate-500">Users</div>
            <div className="text-lg font-bold">{String(overview.users ?? 0)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
            <div className="text-slate-500">Workspaces</div>
            <div className="text-lg font-bold">{String(overview.workspaces ?? 0)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
            <div className="text-slate-500">Revenue</div>
            <div className="text-lg font-bold">${(Number(overview.totalRevenueCents ?? 0) / 100).toFixed(2)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
            <div className="text-slate-500">Open Tickets</div>
            <div className="text-lg font-bold">{String(overview.openTickets ?? 0)}</div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-2 text-xs">
        <h2 className="font-semibold text-sm">Workspaces ({workspaces.length})</h2>
        {workspaces.map((w) => (
          <div key={String(w.id)} className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800/40">
            <span>{String(w.name)} ({String(w.plan)}) · {String(w.owner_email || '')}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  await saasFetch(`/api/v4/admin/workspaces/${w.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ plan: 'pro', suspended: false }),
                  });
                  await load();
                }}
                className="text-emerald-500 hover:underline"
              >
                Set Pro
              </button>
              <button
                type="button"
                onClick={async () => {
                  await saasFetch(`/api/v4/admin/workspaces/${w.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ suspended: !Boolean(w.suspended) }),
                  });
                  await load();
                }}
                className="text-rose-500 hover:underline"
              >
                {w.suspended ? 'Unsuspend' : 'Suspend'}
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-2">
          <h2 className="font-semibold text-sm">Support Tickets ({tickets.length})</h2>
          {tickets.map((t) => (
            <div key={String(t.id)} className="border-b border-slate-100 dark:border-slate-800/40 pb-2">
              <div className="font-medium">{String(t.topic)} — {String(t.user_email)} ({String(t.status)})</div>
              <p className="text-slate-500">{String(t.message)}</p>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-2">
          <h2 className="font-semibold text-sm">Sandbox Email Outbox ({outbox.length})</h2>
          {outbox.map((m) => (
            <div key={String(m.id)} className="border-b border-slate-100 dark:border-slate-800/40 pb-2" dir="ltr">
              <div className="font-mono">{String(m.to_email)} — {String(m.subject)}</div>
              <div className="text-slate-500">{String(m.status)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
