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
  KeyRound,
  FileSpreadsheet,
} from 'lucide-react';
import { APP_RELEASE, APP_VERSION } from '../config/version';
import {
  apiRequest,
  getSavedTenantId,
  postJson,
  resolveApiUrl,
  safeHref,
  setSavedTenantId,
} from '../lib/api';
import {
  BENCHMARK_RECONCILED_CATEGORIES,
  BENCHMARK_RECONCILED_TOTAL,
  VERIFIED_AGENT_EVALS,
  VERIFIED_BENCHMARK,
} from '../lib/evalData';
import { I18N, Ltr, formatMoney, formatNumber, type Locale } from '../i18n/index';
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

type DevTab = 'keys' | 'webhooks' | 'openapi';

function useDocumentLocale(propLocale?: Locale): Locale {
  const [domLocale, setDomLocale] = useState<Locale>(() =>
    typeof document !== 'undefined' && (document.documentElement.lang === 'ar' || document.documentElement.dir === 'rtl')
      ? 'ar'
      : 'en'
  );
  useEffect(() => {
    if (propLocale) return;
    const root = document.documentElement;
    const sync = () => setDomLocale(root.lang === 'ar' || root.dir === 'rtl' ? 'ar' : 'en');
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ['lang', 'dir'] });
    return () => obs.disconnect();
  }, [propLocale]);
  return propLocale ?? domLocale;
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function AuditSlaDocs({
  locale: propLocale,
  onRunAudit,
  onLedgerCountChange,
}: {
  locale?: Locale;
  onRunAudit?: () => void;
  onLedgerCountChange?: (count: number) => void;
}) {
  const locale = useDocumentLocale(propLocale);
  const ar = locale === 'ar';
  const dict = I18N[locale].t;

  const [sla, setSla] = useState<Record<string, unknown> | null>(null);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);

  const [devTab, setDevTab] = useState<DevTab>('keys');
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
    onLedgerCountChange?.(Number(res.data?.pagination?.total ?? 0));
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
    if (res.error) setWhMsg(`${ar ? 'خطأ' : 'Error'}: ${res.error}`);
    else {
      setWhMsg(
        `${ar ? 'تم تسجيل نقطة النهاية' : 'Registered endpoint'} ${String((res.data?.endpoint as Record<string, unknown>)?.id ?? '')}`
      );
      void loadWebhooks();
    }
  };

  const removeHook = async (id: string) => {
    const res = await apiRequest<Record<string, unknown>>(
      `/v1/webhooks/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`,
      { method: 'DELETE' }
    );
    setWhMsg(res.error ? `${ar ? 'تعذر الحذف' : 'Delete failed'}: ${res.error}` : `${ar ? 'تم الحذف' : 'Deleted'} ${id}`);
    void loadWebhooks();
  };

  const testHook = async (id: string) => {
    const res = await postJson<Record<string, unknown>>(`/v1/webhooks/${encodeURIComponent(id)}/test`, {
      tenantId,
    });
    setWhMsg(
      res.error
        ? `${ar ? 'فشل الاختبار' : 'Test ping failed'}: ${res.error}`
        : `${ar ? 'حالة التسليم' : 'Test delivery status'}: ${String((res.data?.delivery as Record<string, unknown>)?.status ?? 'sent')}`
    );
  };

  const loadOpenApi = async () => {
    const res = await apiRequest<Record<string, unknown>>('/v1/openapi.json');
    if (res.data) setOpenApi(res.data);
  };

  const exportLedgerCsv = () => {
    if (audit.length === 0) return;
    const header = ['run_id', 'pack_id', 'verdict', 'currency', 'total_exposure'];
    const lines = [
      header.join(','),
      ...audit.map((r) => header.map((k) => escapeCsvCell(r[k])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sentinel-audit-ledger-${auditOffset}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
  const openApiHref = safeHref(resolveApiUrl('/v1/openapi.json'));

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://sentinel-gateway.acrn-vault.workers.dev';

  return (
    <div className="space-y-5">
      {/* 1. Compact SLA Countdown Strip FIRST */}
      <Card>
        <CardHeader
          title={ar ? 'ساعات الاستحقاق النظامية والتشغيلية' : 'Statutory & Operational SLA Clocks'}
          subtitle={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>{ar ? 'تاريخ التقييم:' : 'As-of date:'}</span>
              <Ltr className="font-mono tabular-nums">{String(sla?.asOfDate ?? '--')}</Ltr>
              <span>·</span>
              <span>{ar ? 'يشمل موعد المرحلة الثانية لهيئة الضرائب' : 'Includes UAE MoF Phase 2 ASP deadline'}</span>
            </span>
          }
          icon={<Clock className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <Button size="xs" variant="ghost" onClick={loadSla} aria-label={dict.refresh}>
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">{dict.refresh}</span>
            </Button>
          }
        />
        <div className="p-4 space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <StatTile
              label={dict.slaOverdue}
              value={<Ltr className="font-mono">{String(slaSum.overdue ?? 0)}</Ltr>}
              tone={Number(slaSum.overdue ?? 0) > 0 ? 'block' : 'neutral'}
            />
            <StatTile
              label={dict.slaCritical}
              value={<Ltr className="font-mono">{String(slaSum.critical48h ?? 0)}</Ltr>}
              tone={Number(slaSum.critical48h ?? 0) > 0 ? 'hold' : 'neutral'}
            />
            <StatTile
              label={dict.slaWarning}
              value={<Ltr className="font-mono">{String(slaSum.warning7d ?? 0)}</Ltr>}
              tone="info"
            />
            <StatTile
              label={dict.slaNominal}
              value={<Ltr className="font-mono">{String(slaSum.nominal ?? 0)}</Ltr>}
              tone="pass"
            />
          </div>

          {slaClocks.length === 0 ? (
            <p className="text-xs text-fg-dim text-center py-4">{dict.noSlaAlerts}</p>
          ) : (
            <div className="divide-y divide-border rounded-md border border-border overflow-x-auto">
              {slaClocks.map((clk) => (
                <div
                  key={String(clk.id)}
                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs min-w-0"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-medium text-fg break-words">
                      <Ltr>{String(clk.label)}</Ltr>
                    </div>
                    <div className="text-[11px] text-fg-dim flex flex-wrap items-center gap-1.5">
                      <Ltr>{String(clk.authority)}</Ltr>
                      <span>·</span>
                      <Ltr className="font-mono">Ref: {String(clk.reference ?? '--')}</Ltr>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Ltr className="font-mono text-[11px] text-fg-muted tabular-nums">
                      due {String(clk.dueDate)}
                    </Ltr>
                    <Badge tone={verdictTone(String(clk.urgency))} mono>
                      <Ltr>
                        {String(clk.urgency)} ({String(clk.daysRemaining)}d)
                      </Ltr>
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* 2. Audit Ledger & Export Table immediately visible above the fold */}
      <Card>
        <CardHeader
          title={dict.auditTitle}
          subtitle={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>{ar ? 'إجمالي العمليات المسجلة:' : 'Total isolate-local runs:'}</span>
              <Ltr className="font-mono tabular-nums">{formatNumber(auditTotal, locale, 0)}</Ltr>
            </span>
          }
          icon={<FileText className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                disabled={audit.length === 0}
                onClick={exportLedgerCsv}
              >
                <FileSpreadsheet className="w-3 h-3" strokeWidth={1.5} />
                CSV
              </Button>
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
                {ar ? 'السابق' : 'Prev'}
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
                {ar ? 'التالي' : 'Next'}
              </Button>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => loadAudit(auditOffset)}
                aria-label={dict.refresh}
              >
                <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
              </Button>
            </div>
          }
        />
        <div className="p-4">
          {audit.length === 0 ? (
            <div className="border border-border rounded-md px-4 py-8 text-center" role="status">
              <p className="text-xs font-medium text-fg">{dict.noLedgerRows}</p>
              <p className="text-[11px] text-fg-dim mt-1">
                {ar ? 'لم يتم تسجيل عملية مكتملة بعد لهذا الفلتر.' : 'No completed run is currently persisted for this filter.'}
              </p>
              <div className="mt-3 flex items-center justify-center gap-2">
                <Button size="xs" variant="emerald" onClick={onRunAudit}>
                  {ar ? 'تشغيل التدقيق' : 'Run Audit'}
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => {
                    setAuditOffset(0);
                    void loadAudit(0);
                  }}
                >
                  {ar ? 'إعادة تعيين الفلتر' : 'Reset Filter'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-md overflow-x-auto border border-border">
              <table className="w-full text-xs min-w-[560px]">
                <thead className="bg-elevated border-b border-border text-[11px] font-medium text-fg-dim">
                  <tr>
                    <th className="px-4 py-2.5 text-start">{ar ? 'معرّف العملية' : 'Run ID'}</th>
                    <th className="px-4 py-2.5 text-start">{dict.packCol}</th>
                    <th className="px-4 py-2.5 text-start">{dict.statusCol}</th>
                    <th className="px-4 py-2.5 text-end">{dict.studioExposure}</th>
                    <th className="px-4 py-2.5 text-end">{ar ? 'المخرجات' : 'Artifacts'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {audit.map((row) => {
                    const id = String(row.run_id);
                    const certUrl = safeHref(resolveApiUrl(`/v1/runs/${encodeURIComponent(id)}/certificate.html`));
                    const exportUrl = safeHref(resolveApiUrl(`/v1/runs/${encodeURIComponent(id)}/export`));
                    return (
                      <tr key={id} className="hover:bg-elevated/40">
                        <td className="px-4 py-2.5 font-mono text-fg">
                          <Ltr>{id.slice(0, 18)}...</Ltr>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-fg-muted">
                          <Ltr>{String(row.pack_id)}</Ltr>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge tone={verdictTone(String(row.verdict))} mono>
                            <Ltr>{String(row.verdict)}</Ltr>
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 text-end font-mono tabular-nums text-fg">
                          <Ltr>
                            {formatMoney(
                              Number(row.total_exposure ?? 0),
                              String(row.currency ?? 'USD'),
                              locale
                            )}
                          </Ltr>
                        </td>
                        <td className="px-4 py-2.5 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-3">
                            {certUrl ? (
                              <a
                                href={certUrl}
                                download={`cert-${id}.html`}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-info-ink hover:underline"
                              >
                                <Download className="w-3 h-3" strokeWidth={1.5} />
                                <Ltr>.html</Ltr>
                              </a>
                            ) : null}
                            {exportUrl ? (
                              <a
                                href={exportUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-muted hover:text-fg"
                              >
                                <Ltr>JSON</Ltr>
                              </a>
                            ) : null}
                          </div>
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

      {/* 3. Developer Access in crisp hairline underline tabs */}
      <Card>
        <div className="px-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            {(
              [
                { id: 'keys' as DevTab, label: ar ? 'مفاتيح API والحوكمة' : 'API Keys', icon: <KeyRound className="w-3.5 h-3.5" strokeWidth={1.5} /> },
                { id: 'webhooks' as DevTab, label: dict.auditTabWebhooks, icon: <Webhook className="w-3.5 h-3.5" strokeWidth={1.5} /> },
                { id: 'openapi' as DevTab, label: dict.openApiSpec, icon: <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} /> },
              ] as const
            ).map((item) => {
              const active = devTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setDevTab(item.id)}
                  className={`ease-sentinel inline-flex items-center gap-1.5 px-3 py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    active
                      ? 'border-fg text-fg'
                      : 'border-transparent text-fg-muted hover:text-fg'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </div>
          <Ltr className="text-[11px] font-mono text-fg-dim py-2">{APP_VERSION}</Ltr>
        </div>

        <div className="p-4">
          {devTab === 'keys' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="divide-y divide-border text-xs text-fg-muted">
                <div className="flex flex-wrap justify-between gap-2 py-2.5 first:pt-0">
                  <span>{ar ? 'إصدار البوابة' : 'Gateway release'}</span>
                  <Ltr className="font-mono text-fg">{APP_RELEASE}</Ltr>
                </div>
                <div className="flex flex-wrap justify-between gap-2 py-2.5">
                  <span>{ar ? 'نقاء المحرك الأساسي' : 'Core engine purity'}</span>
                  <Ltr className="font-mono text-pass-ink">0 runtime deps</Ltr>
                </div>
                <div className="flex flex-wrap justify-between gap-2 py-2.5">
                  <span>{ar ? 'مفتاح الإيقاف البشري' : 'Human kill-switch'}</span>
                  <Ltr className="font-mono text-hold-ink">C &lt; 0.88 fail-closed</Ltr>
                </div>
                <div className="flex flex-wrap justify-between gap-2 py-2.5">
                  <span>{ar ? 'عقد MCP' : 'MCP contract'}</span>
                  <Ltr className="font-mono text-fg">2026-07-28 stateless</Ltr>
                </div>
                <div className="flex flex-wrap justify-between gap-2 py-2.5">
                  <span>{ar ? 'بروتوكول A2A' : 'A2A protocol'}</span>
                  <Ltr className="font-mono text-fg">v1.0 + RFC 8785 JCS</Ltr>
                </div>
                <div className="flex flex-wrap justify-between gap-2 py-2.5 last:pb-0">
                  <span>{ar ? 'خصوصية استخراج Gemini' : 'Gemini privacy mode'}</span>
                  <Ltr className="font-mono text-pass-ink">store: false (ZDR)</Ltr>
                </div>
              </div>
              <div className="space-y-2">
                <div
                  role="note"
                  dir="ltr"
                  className="rounded-md border border-hold/30 bg-hold/10 px-3 py-2.5 text-[11px] text-hold-ink"
                >
                  <div className="font-semibold tracking-[0.04em]">NON-PRODUCTION EXAMPLE</div>
                  <div className="mt-1 text-fg-muted">
                    Headers and tenant values below are synthetic placeholders. Never use them with live data,
                    and never send sb_secret_* in Authorization: Bearer.
                  </div>
                </div>
                <CodeBlock
                  label={ar ? 'مصادقة الرؤوس والتكامل' : 'Tenant Scope & Header Contract'}
                  code={`# NON-PRODUCTION EXAMPLE - synthetic tenant only\n# Non-JWT secret keys (sb_secret_*) go in apikey header ONLY.\n# Never send sb_secret_* inside Authorization: Bearer.\n\nX-Tenant-Id: 11111111-1111-4111-8111-111111111111\nContent-Type: application/json\n\n# OpenAPI 3.1 live routes: ${openApiPaths.length || '--'}`}
                  maxHeight="200px"
                />
              </div>
            </div>
          ) : null}

          {devTab === 'webhooks' ? (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-fg-dim">
                  {ar
                    ? 'إشعارات موقّعة بخوارزمية HMAC-SHA256 ومحمية ضد SSRF ضمن نطاق معرّف المستأجر.'
                    : 'SSRF-guarded HMAC-SHA256 signed deliveries scoped by UUID tenantId.'}
                </p>
                <Button size="xs" variant="secondary" onClick={loadWebhooks}>
                  {ar ? 'تحميل الويب هوك' : 'Load Hooks'}
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  placeholder={dict.tenantIdLabel}
                  className="sm:col-span-5 ltr-pin px-3 py-1.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg"
                />
                <input
                  type="url"
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  placeholder={dict.webhookUrlLabel}
                  className="sm:col-span-5 ltr-pin px-3 py-1.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg"
                />
                <Button size="xs" variant="primary" className="sm:col-span-2" onClick={registerHook}>
                  <Plus className="w-3 h-3" strokeWidth={1.6} />
                  {ar ? 'إضافة' : 'Add'}
                </Button>
              </div>
              {whMsg ? (
                <p className="text-[11px] font-mono text-info-ink">
                  <Ltr>{whMsg}</Ltr>
                </p>
              ) : null}
              <div className="space-y-2">
                {webhooks.map((wh) => {
                  const id = String(wh.id);
                  return (
                    <div
                      key={id}
                      className="px-3.5 py-2.5 rounded-md bg-elevated border border-border flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <Ltr className="font-mono text-fg break-all min-w-0">{String(wh.url)}</Ltr>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button size="xs" variant="ghost" onClick={() => testHook(id)}>
                          <Send className="w-3 h-3" strokeWidth={1.5} />
                          {ar ? 'اختبار' : 'Test'}
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => removeHook(id)} aria-label="Delete webhook">
                          <Trash2 className="w-3 h-3 text-block-ink" strokeWidth={1.5} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {devTab === 'openapi' ? (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-fg-muted flex flex-wrap items-center gap-1.5">
                  <span>{ar ? 'المخطط المباشر:' : 'Live schema:'}</span>
                  <Ltr className="font-mono text-fg">GET /v1/openapi.json</Ltr>
                  <span>·</span>
                  <Ltr className="font-mono text-info-ink tabular-nums">
                    {openApiPaths.length || '--'} {ar ? 'مسار' : 'routes'}
                  </Ltr>
                </div>
                {openApiHref ? (
                  <a
                    href={openApiHref}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-medium text-info-ink hover:underline"
                  >
                    {ar ? 'فتح JSON الخام' : 'Open raw JSON'}
                  </a>
                ) : null}
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <CodeBlock
                  label="cURL — FMC 541 scan"
                  code={`curl -X POST ${origin}/v1/scan/fmc541 \\\n  -H "Content-Type: application/json" \\\n  -d '{"mode":"teaser","invoice":{"invoice_number":"DND-1","total_amount_due":24200}}'`}
                  maxHeight="180px"
                />
                <CodeBlock
                  label="ESM SDK — @sentinel/sdk"
                  code={`import { SentinelClient } from '@sentinel/sdk';\nconst client = new SentinelClient({ baseUrl: '${origin}' });\nconst res = await client.clearAuto({ pack_id: 'fmc541', invoice });\nconsole.log(res.verdict, res.total_exposure, res.certificate_url);`}
                  maxHeight="180px"
                />
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* 4. Secondary Collapsible Verification Suite (Golden Corpus 85/85 + All 24 Evals) */}
      <Card>
        <Disclosure
          defaultOpen={false}
          label={dict.auditTabEvals}
          summary={
            <span className="inline-flex flex-wrap items-center gap-2">
              <Badge tone="pass" mono>
                <Ltr>
                  {BENCHMARK_RECONCILED_TOTAL.passed}/{BENCHMARK_RECONCILED_TOTAL.total}
                </Ltr>
              </Badge>
              <Badge tone="info" mono>
                <Ltr>
                  {VERIFIED_AGENT_EVALS.passed}/{VERIFIED_AGENT_EVALS.total}
                </Ltr>
              </Badge>
              <Ltr className="hidden sm:inline font-mono text-fg-dim">{APP_RELEASE}</Ltr>
            </span>
          }
        >
          <div className="space-y-5 pt-2">
            {/* Benchmark Summary + Reconciled 10-Category Breakdown */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Award className="w-4 h-4 text-pass-ink shrink-0" strokeWidth={1.6} />
                  <h4 className="text-[13px] font-semibold text-fg">{dict.benchmarkTitle}</h4>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Ltr className="text-[11px] font-mono text-fg-dim">{APP_RELEASE}</Ltr>
                  <Badge tone="pass" mono>
                    <Ltr>
                      {BENCHMARK_RECONCILED_TOTAL.passed}/{BENCHMARK_RECONCILED_TOTAL.total} PASS
                    </Ltr>
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <StatTile
                  label={ar ? 'الاستدعاء' : 'Recall'}
                  value={<Ltr className="font-mono">{VERIFIED_BENCHMARK.compliance.violation_recall_pct}%</Ltr>}
                  tone="pass"
                  sub={<Ltr className="font-mono">24/24 violations</Ltr>}
                />
                <StatTile
                  label={ar ? 'الإيجابيات الكاذبة' : 'FP Rate'}
                  value={<Ltr className="font-mono">{VERIFIED_BENCHMARK.compliance.false_positive_rate_pct}%</Ltr>}
                  tone="pass"
                  sub={<Ltr className="font-mono">0/16 rejected</Ltr>}
                />
                <StatTile
                  label={ar ? 'مفتاح الإيقاف' : 'Kill-Switch'}
                  value={<Ltr className="font-mono">{VERIFIED_BENCHMARK.kill_switch.accuracy_pct}%</Ltr>}
                  tone="pass"
                  sub={<Ltr className="font-mono">9/9 boundaries</Ltr>}
                />
                <StatTile
                  label={dict.latencyCol}
                  value={<Ltr className="font-mono">{VERIFIED_BENCHMARK.latency_ms.p50_ms}ms</Ltr>}
                  sub={<Ltr className="font-mono">p95 {VERIFIED_BENCHMARK.latency_ms.p95_ms}ms</Ltr>}
                />
              </div>

              <div className="rounded-md overflow-x-auto border border-border">
                <table className="w-full text-xs min-w-[440px]">
                  <thead className="bg-elevated border-b border-border text-[11px] font-medium text-fg-dim">
                    <tr>
                      <th className="px-3.5 py-2 text-start">{dict.categoryHeader}</th>
                      <th className="px-3.5 py-2 text-end">{dict.passedHeader}</th>
                      <th className="px-3.5 py-2 text-end">{dict.rateHeader}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {BENCHMARK_RECONCILED_CATEGORIES.map((cat) => (
                      <tr key={cat.key} className="hover:bg-elevated/40">
                        <td className="px-3.5 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Ltr className="font-mono text-[11px] px-1.5 py-0.5 rounded-sm bg-elevated text-fg-dim">
                              {cat.key}
                            </Ltr>
                            <span className="text-fg">
                              <Ltr>{cat.label}</Ltr>
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-2 text-end font-mono tabular-nums text-fg">
                          <Ltr>
                            {cat.passed} / {cat.total}
                          </Ltr>
                        </td>
                        <td className="px-3.5 py-2 text-end font-mono tabular-nums text-pass-ink">
                          <Ltr>{cat.pass_rate_pct}%</Ltr>
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-elevated font-semibold">
                      <td className="px-3.5 py-2 text-fg">{ar ? 'الإجمالي المتطابق' : 'Reconciled Total'}</td>
                      <td className="px-3.5 py-2 text-end font-mono tabular-nums text-fg">
                        <Ltr>
                          {BENCHMARK_RECONCILED_TOTAL.passed} / {BENCHMARK_RECONCILED_TOTAL.total}
                        </Ltr>
                      </td>
                      <td className="px-3.5 py-2 text-end font-mono tabular-nums text-pass-ink">
                        <Ltr>
                          {((BENCHMARK_RECONCILED_TOTAL.passed / BENCHMARK_RECONCILED_TOTAL.total) * 100).toFixed(0)}%
                        </Ltr>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-fg-dim leading-relaxed">{dict.disclaimerBanner}</p>
            </div>

            {/* Deterministic Trajectory Eval Suite — ALL 24 rows (E01..E24) with strict BiDi isolation */}
            <div className="space-y-2.5 pt-3 border-t border-border">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-info-ink shrink-0" strokeWidth={1.6} />
                  <h4 className="text-[13px] font-semibold text-fg">{dict.evalsTitle}</h4>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-fg-dim">
                  <Ltr className="font-mono">LLM calls: {VERIFIED_AGENT_EVALS.llmCallsUsed}</Ltr>
                  <span>·</span>
                  <Ltr className="font-mono">{APP_RELEASE}</Ltr>
                  <Badge tone="pass" mono>
                    <Ltr>
                      {VERIFIED_AGENT_EVALS.passed}/{VERIFIED_AGENT_EVALS.total} PASS
                    </Ltr>
                  </Badge>
                </div>
              </div>

              <div className="rounded-md border border-border divide-y divide-border overflow-hidden">
                {VERIFIED_AGENT_EVALS.results.map((r) => (
                  <div
                    key={r.id}
                    className="px-3.5 py-2 flex items-center gap-3 text-xs hover:bg-elevated/40"
                  >
                    <span className="shrink-0 inline-flex items-center justify-center px-1.5 py-0.5 rounded-sm bg-elevated font-mono text-[11px] text-fg-dim">
                      <Ltr>{r.id}</Ltr>
                    </span>
                    <div className="min-w-0 flex-1 text-fg-muted leading-snug break-words">
                      <Ltr>{r.description}</Ltr>
                    </div>
                    <Ltr className="hidden sm:inline shrink-0 font-mono text-[10.5px] text-fg-dim tabular-nums">
                      {r.durationMs.toFixed(2)}ms
                    </Ltr>
                    <Badge tone={r.pass ? 'pass' : 'block'} mono className="shrink-0">
                      <Ltr>{r.pass ? 'PASS' : 'FAIL'}</Ltr>
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Disclosure>
      </Card>
    </div>
  );
}
