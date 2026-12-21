import React, { useState, useEffect } from 'react';
import {
  Clock,
  Award,
  FileText,
  Webhook,
  BookOpen,
  RefreshCw,
  Download,
  Trash2,
  Send,
  Plus,
  Server,
} from 'lucide-react';
import { apiRequest, getSavedTenantId, postJson, resolveApiUrl, setSavedTenantId } from '../lib/api';
import { VERIFIED_AGENT_EVALS, VERIFIED_BENCHMARK } from '../lib/evalData';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Disclosure,
  StatTile,
  verdictTone,
} from '../components/ui';

export function AuditSlaDocs() {
  const [sla, setSla] = useState<Record<string, unknown> | null>(null);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);

  const [tenantId, setTenantId] = useState(getSavedTenantId() || '11111111-1111-4111-8111-111111111111');
  const [webhooks, setWebhooks] = useState<Array<Record<string, unknown>>>([]);
  const [whUrl, setWhUrl] = useState('https://example.com/sentinel-webhook');
  const [whMsg, setWhMsg] = useState<string | null>(null);

  const [openApi, setOpenApi] = useState<Record<string, unknown> | null>(null);

  const loadSla = async () => {
    const res = await apiRequest<Record<string, unknown>>('/v1/sla/alerts');
    if (res.data) setSla(res.data);
  };

  const loadAudit = async (offset = auditOffset) => {
    const res = await apiRequest<{ items?: Array<Record<string, unknown>>; pagination?: { total?: number } }>(
      `/v1/audit?limit=10&offset=${offset}`
    );
    setAudit(Array.isArray(res.data?.items) ? res.data.items : []);
    setAuditTotal(Number(res.data?.pagination?.total ?? 0));
  };

  const loadWebhooks = async () => {
    setSavedTenantId(tenantId);
    const res = await apiRequest<{ items?: Array<Record<string, unknown>>; error?: string }>(
      `/v1/webhooks?tenantId=${encodeURIComponent(tenantId)}`
    );
    setWebhooks(Array.isArray(res.data?.items) ? res.data.items : []);
    if (res.error) setWhMsg(res.error);
  };

  const registerHook = async () => {
    setWhMsg(null);
    const res = await postJson<Record<string, unknown>>('/v1/webhooks', {
      tenantId,
      url: whUrl,
      events: ['webhook.test', 'compliance.evaluated', 'approval.created'],
      description: 'Sentinel Workbench Webhook',
    });
    if (res.error) setWhMsg(`Error: ${res.error}`);
    else {
      setWhMsg(`Registered endpoint ${String((res.data?.endpoint as Record<string, unknown>)?.id ?? '')}`);
      void loadWebhooks();
    }
  };

  const removeHook = async (id: string) => {
    const res = await apiRequest<Record<string, unknown>>(
      `/v1/webhooks/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`,
      { method: 'DELETE' }
    );
    setWhMsg(res.error ? `Delete failed: ${res.error}` : `Deleted ${id}`);
    void loadWebhooks();
  };

  const testHook = async (id: string) => {
    const res = await postJson<Record<string, unknown>>(`/v1/webhooks/${encodeURIComponent(id)}/test`, {
      tenantId,
    });
    setWhMsg(
      res.error
        ? `Test ping failed: ${res.error}`
        : `Test delivery status: ${String((res.data?.delivery as Record<string, unknown>)?.status ?? 'sent')}`
    );
  };

  const loadOpenApi = async () => {
    const res = await apiRequest<Record<string, unknown>>('/v1/openapi.json');
    if (res.data) setOpenApi(res.data);
  };

  useEffect(() => {
    void loadSla();
    void loadAudit(0);
    void loadOpenApi();
  }, []);

  const slaClocks = Array.isArray(sla?.clocks) ? (sla.clocks as Array<Record<string, unknown>>) : [];
  const slaSum = (sla?.summary ?? {}) as Record<string, unknown>;
  const openApiPaths =
    openApi?.paths && typeof openApi.paths === 'object' ? Object.keys(openApi.paths as Record<string, unknown>) : [];

  return (
    <div className="space-y-6">
      {/* Live SLA Urgency Countdown Board */}
      <Card>
        <CardHeader
          title="Statutory & operational SLA countdown board"
          subtitle={`As-of date: ${String(sla?.asOfDate ?? '--')} · Includes UAE MoF Phase 2 ASP deadline`}
          icon={<Clock className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <Button size="xs" variant="ghost" onClick={loadSla} aria-label="Refresh SLA clocks">
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Button>
          }
        />
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatTile label="Overdue" value={String(slaSum.overdue ?? 0)} tone={Number(slaSum.overdue ?? 0) > 0 ? 'block' : 'neutral'} />
            <StatTile label="Critical ≤ 48h" value={String(slaSum.critical48h ?? 0)} tone={Number(slaSum.critical48h ?? 0) > 0 ? 'hold' : 'neutral'} />
            <StatTile label="Warning ≤ 7d" value={String(slaSum.warning7d ?? 0)} tone="info" />
            <StatTile label="Nominal" value={String(slaSum.nominal ?? 0)} tone="pass" />
          </div>
          <div className="divide-y divide-border rounded-lg bg-elevated/45 overflow-hidden">
            {slaClocks.map((clk) => (
              <div key={String(clk.id)} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-medium text-fg">{String(clk.label)}</div>
                  <div className="text-[11px] text-fg-dim mt-0.5">
                    {String(clk.authority)} · Ref <span className="ltr-pin font-mono">{String(clk.reference ?? '--')}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="ltr-pin font-mono text-[11px] text-fg-muted">due {String(clk.dueDate)}</span>
                  <Badge tone={verdictTone(String(clk.urgency))} mono>
                    {String(clk.urgency)} ({String(clk.daysRemaining)}d)
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Synthetic Golden Corpus & Deterministic Trajectory Eval Scorecards */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Synthetic Golden Corpus benchmark"
            subtitle={`Verified artifact · Node ${VERIFIED_BENCHMARK.node_version}`}
            icon={<Award className="w-4 h-4 text-pass" strokeWidth={1.6} />}
            action={<Badge tone="pass" mono>{VERIFIED_BENCHMARK.passed_fixtures}/{VERIFIED_BENCHMARK.total_fixtures} PASS</Badge>}
          />
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <StatTile label="Recall" value={`${VERIFIED_BENCHMARK.compliance.violation_recall_pct}%`} tone="pass" sub="24/24 violations" />
              <StatTile label="FP rate" value={`${VERIFIED_BENCHMARK.compliance.false_positive_rate_pct}%`} tone="pass" sub="0/16 rejected" />
              <StatTile label="Kill-switch" value={`${VERIFIED_BENCHMARK.kill_switch.accuracy_pct}%`} tone="pass" sub="9/9 boundaries" />
              <StatTile label="p50 latency" value={`${VERIFIED_BENCHMARK.latency_ms.p50_ms}ms`} sub={`p95 ${VERIFIED_BENCHMARK.latency_ms.p95_ms}ms`} />
            </div>
            <p className="text-[11px] text-fg-dim leading-relaxed">{VERIFIED_BENCHMARK.disclaimer}</p>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Deterministic Trajectory Eval Suite"
            subtitle={`Zero LLM calls used (${VERIFIED_AGENT_EVALS.llmCallsUsed}) · v${VERIFIED_AGENT_EVALS.version}`}
            icon={<Award className="w-4 h-4 text-info" strokeWidth={1.6} />}
            action={<Badge tone="pass" mono>{VERIFIED_AGENT_EVALS.passed}/{VERIFIED_AGENT_EVALS.total} PASS</Badge>}
          />
          <div className="p-5 space-y-3">
            <div className="max-h-48 overflow-auto rounded-lg bg-elevated/45 divide-y divide-border">
              {VERIFIED_AGENT_EVALS.results.slice(0, 12).map((r) => (
                <div key={r.id} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="ltr-pin font-mono text-fg-dim me-2">{r.id}</span>
                    <span className="text-fg-muted">{r.description}</span>
                  </div>
                  <Badge tone={r.pass ? 'pass' : 'block'} mono>{r.pass ? 'PASS' : 'FAIL'}</Badge>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-fg-dim">
              Showing 12 of {VERIFIED_AGENT_EVALS.total} checks from the Deterministic Trajectory Eval Suite.
            </p>
          </div>
        </Card>
      </div>

      {/* Paginated Audit Ledger */}
      <Card>
        <CardHeader
          title="Paginated zero-PII audit ledger"
          subtitle={`Total isolate-local runs: ${auditTotal}`}
          icon={<FileText className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="ghost"
                disabled={auditOffset === 0}
                onClick={() => {
                  const next = Math.max(0, auditOffset - 10);
                  setAuditOffset(next);
                  void loadAudit(next);
                }}
              >
                Prev
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={auditOffset + 10 >= auditTotal}
                onClick={() => {
                  const next = auditOffset + 10;
                  setAuditOffset(next);
                  void loadAudit(next);
                }}
              >
                Next
              </Button>
              <Button size="xs" variant="secondary" onClick={() => loadAudit(auditOffset)} aria-label="Refresh audit ledger">
                <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
              </Button>
            </div>
          }
        />
        <div className="p-5">
          {audit.length === 0 ? (
            <p className="text-xs text-fg-dim text-center py-8">
              No clearing runs recorded yet in this isolate. Run an audit in <strong className="text-fg">Autonomous Agent</strong> or <strong className="text-fg">Clearing Desk</strong>.
            </p>
          ) : (
            <div className="rounded-lg overflow-x-auto border border-border">
              <table className="w-full text-xs min-w-[540px]">
                <thead className="bg-elevated border-b border-border text-[11px] font-medium text-fg-dim">
                  <tr>
                    <th className="px-4 py-2.5 text-start">Run ID</th>
                    <th className="px-4 py-2.5 text-start">Pack</th>
                    <th className="px-4 py-2.5 text-start">Verdict</th>
                    <th className="px-4 py-2.5 text-end">Exposure</th>
                    <th className="px-4 py-2.5 text-end">Artifacts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {audit.map((row) => {
                    const id = String(row.run_id);
                    return (
                      <tr key={id} className="hover:bg-elevated/40">
                        <td className="px-4 py-2.5 ltr-pin font-mono text-fg">{id.slice(0, 18)}...</td>
                        <td className="px-4 py-2.5 ltr-pin font-mono text-fg-muted">{String(row.pack_id)}</td>
                        <td className="px-4 py-2.5">
                          <Badge tone={verdictTone(String(row.verdict))} mono>{String(row.verdict)}</Badge>
                        </td>
                        <td className="px-4 py-2.5 ltr-pin text-end font-mono tabular-nums text-fg">
                          {String(row.currency)} {Number(row.total_exposure ?? 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-end whitespace-nowrap space-x-3">
                          <a
                            href={resolveApiUrl(`/v1/runs/${encodeURIComponent(id)}/certificate.html`)}
                            download={`cert-${id}.html`}
                            className="inline-flex items-center gap-1 text-[11px] text-info hover:underline"
                          >
                            <Download className="w-3 h-3" strokeWidth={1.5} /> .html
                          </a>
                          <a
                            href={resolveApiUrl(`/v1/runs/${encodeURIComponent(id)}/export`)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-fg-muted hover:text-fg"
                          >
                            JSON
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      {/* Webhooks Manager + Governance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-7">
          <CardHeader
            title="Outbound developer webhooks"
            subtitle="SSRF-guarded HMAC-SHA256 signed deliveries scoped by UUID tenantId"
            icon={<Webhook className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <Button size="xs" variant="secondary" onClick={loadWebhooks}>
                Load Hooks
              </Button>
            }
          />
          <div className="p-5 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                placeholder="UUID tenantId"
                className="sm:col-span-5 ltr-pin px-3 py-1.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg"
              />
              <input
                type="url"
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://your-server.example/hook"
                className="sm:col-span-5 ltr-pin px-3 py-1.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg"
              />
              <Button size="xs" variant="primary" className="sm:col-span-2" onClick={registerHook}>
                <Plus className="w-3 h-3" strokeWidth={1.6} /> Add
              </Button>
            </div>
            {whMsg ? <p className="text-[11px] font-mono text-info">{whMsg}</p> : null}
            <div className="space-y-2">
              {webhooks.map((wh) => {
                const id = String(wh.id);
                return (
                  <div key={id} className="px-3.5 py-2.5 rounded-md bg-elevated/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 truncate">
                      <span className="ltr-pin font-mono text-fg">{String(wh.url)}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button size="xs" variant="ghost" onClick={() => testHook(id)}>
                        <Send className="w-3 h-3" strokeWidth={1.5} /> Test
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => removeHook(id)} aria-label="Delete webhook">
                        <Trash2 className="w-3 h-3 text-block" strokeWidth={1.5} />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader
            title="Architecture & governance"
            subtitle="Verified deterministic runtime guarantees"
            icon={<Server className="w-4 h-4" strokeWidth={1.5} />}
          />
          <div className="p-5 divide-y divide-border text-xs text-fg-muted">
            <div className="flex justify-between py-2.5 first:pt-0">
              <span>Core engine purity</span>
              <span className="font-mono text-pass">0 runtime deps</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>Human kill-switch</span>
              <span className="font-mono text-hold">C &lt; 0.88 fail-closed</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>MCP contract</span>
              <span className="ltr-pin font-mono text-fg">2026-07-28 stateless</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>A2A protocol</span>
              <span className="ltr-pin font-mono text-fg">v1.0 + RFC 8785 JCS</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>Gemini extraction</span>
              <span className="ltr-pin font-mono text-fg">store: false (ZDR)</span>
            </div>
            <div className="flex justify-between py-2.5 last:pb-0">
              <span>OpenAPI 3.1 routes</span>
              <span className="font-mono text-info tabular-nums">{openApiPaths.length || '--'}</span>
            </div>
          </div>
        </Card>
      </div>

      {/* OpenAPI 3.1 Docs & SDK Snippets */}
      <Card>
        <CardHeader
          title="OpenAPI 3.1 specification & developer quickstart"
          subtitle="Live schema exposed at GET /v1/openapi.json"
          icon={<BookOpen className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <a
              href={resolveApiUrl('/v1/openapi.json')}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-medium text-info hover:underline"
            >
              Open raw JSON
            </a>
          }
        />
        <Disclosure label="Inspect cURL & @sentinel/sdk Snippets" defaultOpen={false}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <CodeBlock
              label="cURL — FMC 541 scan"
              code={`curl -X POST ${window.location.origin}/v1/scan/fmc541 \\\n  -H "Content-Type: application/json" \\\n  -d '{"mode":"teaser","invoice":{"invoice_number":"DND-1","total_amount_due":24200}}'`}
              maxHeight="180px"
            />
            <CodeBlock
              label="ESM SDK — @sentinel/sdk"
              code={`import { SentinelClient } from '@sentinel/sdk';\nconst client = new SentinelClient({ baseUrl: '${window.location.origin}' });\nconst res = await client.clearAuto({ pack_id: 'fmc541', invoice });\nconsole.log(res.verdict, res.total_exposure, res.certificate_url);`}
              maxHeight="180px"
            />
          </div>
        </Disclosure>
      </Card>
    </div>
  );
}
