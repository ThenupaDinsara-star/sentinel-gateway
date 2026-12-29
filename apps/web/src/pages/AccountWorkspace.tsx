import React, { useEffect, useState } from 'react';
import {
  Key,
  Shield,
  BarChart3,
  Users,
  CreditCard,
  Settings,
  CheckCircle2,
  Copy,
  RefreshCw,
  Trash2,
  Download,
  Lock,
} from 'lucide-react';
import { saasFetch, type SaasMeResponse } from '../lib/saasApi';
import { resolveApiUrl } from '../lib/api';

type Tab = 'overview' | 'keys' | 'policies' | 'usage' | 'team' | 'billing' | 'settings';

interface Props {
  me: SaasMeResponse;
  initialTab?: Tab;
  navigate: (path: string) => void;
  refreshMe: () => Promise<void>;
}

export const AccountWorkspace: React.FC<Props> = ({ me, initialTab = 'overview', navigate, refreshMe }) => {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keys
  const [keys, setKeys] = useState<Array<Record<string, unknown>>>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdSecretKey, setCreatedSecretKey] = useState<string | null>(null);

  // Policies & webhooks
  const [policies, setPolicies] = useState<Array<Record<string, unknown>>>([]);
  const [deliveries, setDeliveries] = useState<Array<Record<string, unknown>>>([]);
  const [policyForm, setPolicyForm] = useState({ name: '', maxOrderCents: '50000', dailyCapCents: '200000', webhookUrl: '' });
  const [newWebhookSecret, setNewWebhookSecret] = useState<string | null>(null);

  // Usage & audit
  const [usageEvents, setUsageEvents] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);

  // Team
  const [members, setMembers] = useState<Array<Record<string, unknown>>>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'developer' | 'viewer' | 'admin'>('developer');

  // Billing
  const [plansData, setPlansData] = useState<{ billingMode?: string; plans?: Array<Record<string, unknown>> }>({});
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);

  // Settings
  const [displayName, setDisplayName] = useState(me.user?.displayName || '');
  const [workspaceName, setWorkspaceName] = useState(me.workspace?.name || '');
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [totpSetup, setTotpSetup] = useState<{ secret?: string; otpauthUri?: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [deleteEmail, setDeleteEmail] = useState('');
  const [deletePassword, setDeletePassword] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadTab = async (target: Tab) => {
    setError(null);
    if (target === 'keys') {
      const res = await saasFetch<{ keys?: Array<Record<string, unknown>> }>('/api/v4/keys');
      if (res.ok) setKeys(res.data.keys || []);
    } else if (target === 'policies') {
      const [pRes, dRes] = await Promise.all([
        saasFetch<{ policies?: Array<Record<string, unknown>> }>('/api/v4/policies'),
        saasFetch<{ deliveries?: Array<Record<string, unknown>> }>('/api/v4/webhooks/deliveries'),
      ]);
      if (pRes.ok) setPolicies(pRes.data.policies || []);
      if (dRes.ok) setDeliveries(dRes.data.deliveries || []);
    } else if (target === 'usage') {
      const [uRes, aRes] = await Promise.all([
        saasFetch<{ events?: Array<Record<string, unknown>> }>('/api/v4/saas/usage'),
        saasFetch<{ logs?: Array<Record<string, unknown>> }>('/api/v4/audit'),
      ]);
      if (uRes.ok) setUsageEvents(uRes.data.events || []);
      if (aRes.ok) setAuditLogs(aRes.data.logs || []);
    } else if (target === 'team') {
      const res = await saasFetch<{ members?: Array<Record<string, unknown>> }>('/api/v4/team');
      if (res.ok) setMembers(res.data.members || []);
    } else if (target === 'billing') {
      const [plRes, oRes] = await Promise.all([
        saasFetch<{ billingMode?: string; plans?: Array<Record<string, unknown>> }>('/api/v4/billing/plans'),
        saasFetch<{ orders?: Array<Record<string, unknown>> }>('/api/v4/billing/orders'),
      ]);
      if (plRes.ok) setPlansData(plRes.data);
      if (oRes.ok) setOrders(oRes.data.orders || []);
    } else if (target === 'settings') {
      const sRes = await saasFetch<{ sessions?: Array<Record<string, unknown>> }>('/api/v4/auth/sessions');
      if (sRes.ok) setSessions(sRes.data.sessions || []);
    }
  };

  useEffect(() => {
    void loadTab(tab);
  }, [tab, me.workspace?.id]);

  if (!me.authenticated || !me.user || !me.workspace) {
    return (
      <div className="mx-auto max-w-md px-4 py-12 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">Sign in to access your workspace dashboard.</p>
        <button
          type="button"
          onClick={() => navigate('/login')}
          className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-sm font-medium"
        >
          Sign In
        </button>
      </div>
    );
  }

  const quotaPct = Math.min(
    100,
    Math.round(((me.usage?.monthCount || 0) / Math.max(1, me.usage?.monthlyQuota || 1000)) * 100)
  );

  const tabs: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <CheckCircle2 className="h-4 w-4" /> },
    { id: 'keys', label: 'API Keys', icon: <Key className="h-4 w-4" /> },
    { id: 'policies', label: 'Policies & Webhooks', icon: <Shield className="h-4 w-4" /> },
    { id: 'usage', label: 'Usage & Audit', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'team', label: 'Team', icon: <Users className="h-4 w-4" /> },
    { id: 'billing', label: 'Billing', icon: <CreditCard className="h-4 w-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await saasFetch<{ apiKey?: string }>('/api/v4/keys', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ name: newKeyName || 'Production Agent Key' }),
    });
    if (!res.ok) {
      setError(res.data.error || 'Failed to create API key.');
      return;
    }
    setCreatedSecretKey(res.data.apiKey || null);
    setNewKeyName('');
    await loadTab('keys');
    await refreshMe();
  };

  const rotateKey = async (id: string) => {
    const res = await saasFetch<{ apiKey?: string }>(`/api/v4/keys/${id}/rotate`, { method: 'POST' });
    if (res.ok && res.data.apiKey) {
      setCreatedSecretKey(res.data.apiKey);
      await loadTab('keys');
    } else {
      setError(res.data.error || 'Rotate failed.');
    }
  };

  const revokeKey = async (id: string) => {
    const res = await saasFetch(`/api/v4/keys/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadTab('keys');
      await refreshMe();
    }
  };

  const createPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await saasFetch<{ webhookSecret?: string }>('/api/v4/policies', {
      method: 'POST',
      body: JSON.stringify({
        name: policyForm.name || 'Spend Guardrail',
        maxOrderCents: Number(policyForm.maxOrderCents) || null,
        dailyCapCents: Number(policyForm.dailyCapCents) || null,
        webhookUrl: policyForm.webhookUrl || null,
      }),
    });
    if (!res.ok) {
      setError(res.data.error || 'Failed to create policy.');
      return;
    }
    setNewWebhookSecret(res.data.webhookSecret || null);
    setPolicyForm({ name: '', maxOrderCents: '50000', dailyCapCents: '200000', webhookUrl: '' });
    await loadTab('policies');
    await refreshMe();
  };

  const testWebhook = async (id: string) => {
    const res = await saasFetch<{ ok?: boolean; status?: number }>(`/api/v4/policies/${id}/test-webhook`, {
      method: 'POST',
    });
    setNotice(res.ok ? `Webhook test HTTP ${res.data.status}` : res.data.error || 'Webhook test failed.');
    await loadTab('policies');
  };

  const inviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await saasFetch('/api/v4/team/invite', {
      method: 'POST',
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });
    if (!res.ok) {
      setError(res.data.error || 'Invite failed.');
      return;
    }
    setNotice(`Invite queued for ${inviteEmail}.`);
    setInviteEmail('');
    await loadTab('team');
  };

  const startCheckout = async (plan: 'pro' | 'scale') => {
    setError(null);
    const res = await saasFetch<{ url?: string }>('/api/v4/billing/checkout', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ plan }),
    });
    if (!res.ok || !res.data.url) {
      setError(res.data.error || 'Billing checkout unavailable.');
      return;
    }
    window.location.href = res.data.url;
  };

  const openPortal = async () => {
    const res = await saasFetch<{ url?: string }>('/api/v4/billing/portal', { method: 'POST' });
    if (res.ok && res.data.url) {
      window.location.href = res.data.url;
    } else {
      setError(res.data.error || 'Portal unavailable.');
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">{me.workspace.name}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Plan: <span className="uppercase font-semibold text-emerald-500">{me.workspace.plan}</span> · Role:{' '}
            <span className="uppercase">{me.role}</span> · {me.user.email}
          </p>
        </div>
        {me.workspaces && me.workspaces.length > 1 && (
          <select
            value={me.workspace.id}
            onChange={async (e) => {
              await saasFetch('/api/v4/account', {
                method: 'PATCH',
                body: JSON.stringify({ activeWorkspaceId: e.target.value }),
              });
              await refreshMe();
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-1.5 text-xs"
          >
            {me.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.plan})
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
              tab === t.id
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {error && <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-500">{error}</div>}
      {notice && <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-500">{notice}</div>}

      {tab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-3">
            <h2 className="text-sm font-semibold">Monthly Verification Quota</h2>
            <div className="flex items-baseline justify-between text-xs">
              <span>{me.usage?.monthCount ?? 0} used</span>
              <span>{me.usage?.monthlyQuota ?? 1000} limit</span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-emerald-500" style={{ width: `${quotaPct}%` }} />
            </div>
            <p className="text-xs text-slate-500">
              Today&apos;s tracked order volume: ${((me.usage?.daySpendCents || 0) / 100).toFixed(2)}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-2.5">
            <h2 className="text-sm font-semibold">3-Step Production Onboarding</h2>
            {[
              { done: me.onboarding?.hasApiKey, label: '1. Create an sg_live_ API key', action: () => setTab('keys') },
              { done: me.onboarding?.hasCustomPolicy, label: '2. Configure spend cap or webhook policy', action: () => setTab('policies') },
              { done: me.onboarding?.hasVerifiedCall, label: '3. Run your first authenticated clearing call', action: () => navigate('/') },
            ].map((step) => (
              <button
                key={step.label}
                type="button"
                onClick={step.action}
                className="w-full text-left flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs hover:border-emerald-500/40"
              >
                <span className={step.done ? 'line-through text-slate-400' : ''}>{step.label}</span>
                <span className={step.done ? 'text-emerald-500 font-semibold' : 'text-slate-400'}>
                  {step.done ? 'Done' : 'Open'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === 'keys' && (
        <div className="space-y-4">
          {createdSecretKey && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-300">
                Copy your API key now — it will never be shown again:
              </p>
              <div className="flex items-center gap-2">
                <code dir="ltr" className="flex-1 text-xs font-mono bg-slate-950 text-emerald-300 p-2 rounded">
                  {createdSecretKey}
                </code>
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(createdSecretKey)}
                  className="px-3 py-2 rounded bg-emerald-600 text-white text-xs flex items-center gap-1"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy
                </button>
              </div>
            </div>
          )}

          <form onSubmit={createKey} className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Key name (e.g. Checkout Agent Prod)"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
            />
            <button type="submit" className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-medium">
              Create API Key
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="p-3">Name</th>
                  <th className="p-3">Prefix</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={String(k.id)} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-3 font-medium">{String(k.name)}</td>
                    <td className="p-3 font-mono" dir="ltr">{String(k.key_prefix)}...</td>
                    <td className="p-3">{String(k.status)}</td>
                    <td className="p-3 flex gap-2">
                      {k.status === 'active' && (
                        <>
                          <button type="button" onClick={() => rotateKey(String(k.id))} className="text-emerald-500 hover:underline flex items-center gap-1">
                            <RefreshCw className="h-3 w-3" /> Rotate
                          </button>
                          <button type="button" onClick={() => revokeKey(String(k.id))} className="text-rose-500 hover:underline flex items-center gap-1">
                            <Trash2 className="h-3 w-3" /> Revoke
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'policies' && (
        <div className="space-y-5">
          {newWebhookSecret && (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs">
              Webhook signing secret (shown once): <code dir="ltr" className="font-mono">{newWebhookSecret}</code>
            </div>
          )}
          <form onSubmit={createPolicy} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              placeholder="Policy Name"
              value={policyForm.name}
              onChange={(e) => setPolicyForm({ ...policyForm, name: e.target.value })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
            />
            <input
              type="number"
              placeholder="Max Order (cents)"
              value={policyForm.maxOrderCents}
              onChange={(e) => setPolicyForm({ ...policyForm, maxOrderCents: e.target.value })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
            />
            <input
              type="url"
              dir="ltr"
              placeholder="https://hooks.example.com/sentinel"
              value={policyForm.webhookUrl}
              onChange={(e) => setPolicyForm({ ...policyForm, webhookUrl: e.target.value })}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
            />
            <button type="submit" className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs font-medium">
              Add Policy
            </button>
          </form>

          <div className="space-y-2">
            {policies.map((p) => (
              <div key={String(p.id)} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold">{String(p.name)}</span>
                  <span className="ml-2 text-slate-500" dir="ltr">
                    maxOrder={String(p.max_order_cents ?? 'unlimited')}c · dailyCap={String(p.daily_cap_cents ?? 'unlimited')}c
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {Boolean(p.webhook_url) && (
                    <button type="button" onClick={() => testWebhook(String(p.id))} className="text-emerald-500 hover:underline">
                      Test Webhook
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await saasFetch(`/api/v4/policies/${p.id}`, { method: 'DELETE' });
                      await loadTab('policies');
                    }}
                    className="text-rose-500 hover:underline"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>

          {deliveries.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-2">
              <h3 className="text-xs font-semibold">Recent Webhook Deliveries</h3>
              {deliveries.slice(0, 10).map((d) => (
                <div key={String(d.id)} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800/50 py-1.5">
                  <span dir="ltr" className="font-mono">{String(d.event_type)} -&gt; HTTP {String(d.status_code)}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await saasFetch(`/api/v4/webhooks/deliveries/${d.id}/retry`, { method: 'POST' });
                      await loadTab('policies');
                    }}
                    className="text-emerald-500 hover:underline"
                  >
                    Retry
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'usage' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <a
              href={resolveApiUrl('/api/v4/saas/usage/export.csv')}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" /> Export Usage CSV
            </a>
            <a
              href={resolveApiUrl('/api/v4/audit/export.csv')}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" /> Export Audit CSV
            </a>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
              <h3 className="text-xs font-semibold mb-2">Recent API Calls ({usageEvents.length})</h3>
              <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs font-mono" dir="ltr">
                {usageEvents.map((e) => (
                  <div key={String(e.id)} className="flex justify-between border-b border-slate-100 dark:border-slate-800/40 py-1">
                    <span>{String(e.endpoint)}</span>
                    <span>{String(e.status_code)} ({String(e.verdict)})</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
              <h3 className="text-xs font-semibold mb-2">Security Audit Log ({auditLogs.length})</h3>
              <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs font-mono" dir="ltr">
                {auditLogs.map((a) => (
                  <div key={String(a.id)} className="flex justify-between border-b border-slate-100 dark:border-slate-800/40 py-1">
                    <span>{String(a.action)}</span>
                    <span className="text-slate-400">{String(a.actor_email || '')}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'team' && (
        <div className="space-y-4">
          <form onSubmit={inviteMember} className="flex flex-wrap gap-2">
            <input
              type="email"
              required
              dir="ltr"
              placeholder="teammate@company.com"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as 'developer' | 'viewer' | 'admin')}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
            >
              <option value="developer">Developer</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
            <button type="submit" className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs font-medium">
              Invite Member
            </button>
          </form>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] divide-y divide-slate-100 dark:divide-slate-800">
            {members.map((m) => (
              <div key={String(m.id)} className="p-3 flex items-center justify-between text-xs">
                <div>
                  <span className="font-medium">{String(m.display_name || m.email)}</span>
                  <span className="ml-2 text-slate-500" dir="ltr">{String(m.email)}</span>
                </div>
                <span className="uppercase font-semibold text-emerald-500">{String(m.role)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'billing' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 text-xs">
            <span>
              Billing Mode:{' '}
              <strong className="uppercase text-emerald-500">{plansData.billingMode || me.billing?.mode || 'unconfigured'}</strong>
              {' '}· Status: <strong className="uppercase">{me.workspace.subscriptionStatus}</strong>
            </span>
            <button type="button" onClick={openPortal} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 hover:border-emerald-500">
              Manage Subscription (Polar Portal)
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-2">
              <h3 className="font-semibold text-sm">Shadow Sandbox ($0 Upfront)</h3>
              <p className="text-xs text-slate-500">14-day read-only shadow sandbox · 50-row replay · zero PAN/PII</p>
            </div>
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-3">
              <h3 className="font-semibold text-sm">Rail 1A / 1B (PSP &amp; PayFac)</h3>
              <p className="text-xs text-slate-500">15 bps ($0.075–$0.35 cap) or $0.12/tx + 15% won dispute. Polar (&lt;$2.5K/mo) or Wire/ACH (~$25 flat &gt;=$2.5K/mo).</p>
              <button type="button" onClick={() => startCheckout('pro')} className="w-full rounded-lg bg-emerald-600 text-white py-2 text-xs font-medium">
                Activate Outcome Rail
              </button>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-3">
              <h3 className="font-semibold text-sm">Rail 2 OEM / Rail 3 Amazon 1P</h3>
              <p className="text-xs text-slate-500">$0 OEM license ($0.08/seal) · Amazon 1P 80/15/5 split ($49 flat strictly &lt; $500 claims).</p>
              <button type="button" onClick={() => startCheckout('scale')} className="w-full rounded-lg bg-slate-800 text-white py-2 text-xs font-medium">
                Activate Partner / Agency
              </button>
            </div>
          </div>
          {orders.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 text-xs">
              <h3 className="font-semibold mb-2">Invoices &amp; Orders</h3>
              {orders.map((o) => (
                <div key={String(o.id)} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800/50">
                  <span>{String(o.plan).toUpperCase()} — ${(Number(o.amount_cents) / 100).toFixed(2)} {String(o.currency)}</span>
                  <span className="text-emerald-500">{String(o.status)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <div className="space-y-5 max-w-2xl">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await saasFetch('/api/v4/account', {
                method: 'PATCH',
                body: JSON.stringify({ displayName, workspaceName }),
              });
              await refreshMe();
              setNotice('Profile saved.');
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-3 text-xs"
          >
            <h3 className="font-semibold text-sm">Profile &amp; Workspace</h3>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Display Name"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2"
            />
            <input
              type="text"
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              placeholder="Workspace Name"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2"
            />
            <button type="submit" className="rounded-lg bg-emerald-600 text-white px-4 py-2 font-medium">
              Save Changes
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-3 text-xs">
            <h3 className="font-semibold text-sm flex items-center gap-1.5">
              <Lock className="h-4 w-4 text-emerald-500" />
              <span>Two-Factor Authentication (TOTP) — {me.user.totpEnabled ? 'Enabled' : 'Disabled'}</span>
            </h3>
            {!me.user.totpEnabled && !totpSetup && (
              <button
                type="button"
                onClick={async () => {
                  const res = await saasFetch<{ secret?: string; otpauthUri?: string }>('/api/v4/auth/2fa/setup', { method: 'POST' });
                  if (res.ok) setTotpSetup(res.data);
                  else setError(res.data.error || '2FA setup failed.');
                }}
                className="rounded-lg bg-emerald-600 text-white px-3 py-1.5"
              >
                Enable 2FA
              </button>
            )}
            {totpSetup && (
              <div className="space-y-2">
                <p>Add this secret to your authenticator app:</p>
                <code dir="ltr" className="block p-2 rounded bg-slate-950 text-emerald-300 font-mono">{totpSetup.secret}</code>
                <div className="flex gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    placeholder="6-digit code"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-1.5 font-mono"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await saasFetch<{ recoveryCodes?: string[] }>('/api/v4/auth/2fa/enable', {
                        method: 'POST',
                        body: JSON.stringify({ code: totpCode }),
                      });
                      if (res.ok) {
                        setRecoveryCodes(res.data.recoveryCodes || []);
                        setTotpSetup(null);
                        await refreshMe();
                      } else {
                        setError(res.data.error || 'Invalid TOTP code.');
                      }
                    }}
                    className="rounded-lg bg-emerald-600 text-white px-3 py-1.5"
                  >
                    Confirm &amp; Activate
                  </button>
                </div>
              </div>
            )}
            {recoveryCodes && (
              <div className="p-3 rounded bg-amber-500/10 border border-amber-500/30">
                <p className="font-semibold mb-1">Save these single-use recovery codes:</p>
                <pre dir="ltr" className="font-mono">{recoveryCodes.join('  ')}</pre>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm">Active Sessions ({sessions.length})</h3>
              <button
                type="button"
                onClick={async () => {
                  await saasFetch('/api/v4/auth/sessions/revoke-others', { method: 'POST' });
                  await loadTab('settings');
                }}
                className="text-emerald-500 hover:underline"
              >
                Revoke other sessions
              </button>
            </div>
            {sessions.map((s) => (
              <div key={String(s.prefix)} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800/40" dir="ltr">
                <span>{String(s.prefix)}... ({String(s.ipHint || 'edge')})</span>
                <span>{s.current ? 'Current' : String(s.lastSeenAt || '')}</span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-3 text-xs">
            <h3 className="font-semibold text-sm">GDPR Data Export &amp; Account Deletion</h3>
            <a
              href={resolveApiUrl('/api/v4/account/export.json')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5"
            >
              <Download className="h-3.5 w-3.5" /> Export Full Workspace JSON
            </a>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-rose-500 font-medium">Danger Zone: Permanently Delete Account</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="email"
                  dir="ltr"
                  placeholder="Confirm your email"
                  value={deleteEmail}
                  onChange={(e) => setDeleteEmail(e.target.value)}
                  className="rounded-lg border border-rose-500/30 bg-slate-50 dark:bg-[#090D16] px-3 py-1.5"
                />
                <input
                  type="password"
                  placeholder="Current password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  className="rounded-lg border border-rose-500/30 bg-slate-50 dark:bg-[#090D16] px-3 py-1.5"
                />
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await saasFetch('/api/v4/account', {
                    method: 'DELETE',
                    body: JSON.stringify({ confirmEmail: deleteEmail, password: deletePassword }),
                  });
                  if (res.ok) {
                    await refreshMe();
                    navigate('/');
                  } else {
                    setError(res.data.error || 'Account deletion failed.');
                  }
                }}
                className="rounded-lg bg-rose-600 text-white px-3 py-1.5"
              >
                Delete My Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
