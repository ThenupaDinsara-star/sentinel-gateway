import React, { useState, useEffect } from 'react';
import {
  Layers,
  Play,
  RefreshCw,
  Mail,
  Code2,
  GitCompare,
  BarChart3,
  ShieldAlert,
  CheckCircle2,
} from 'lucide-react';
import { apiRequest, postJson } from '../lib/api';
import { buildBatchFleetPreset, type PackId } from '../lib/presets';
import { I18N, Ltr, formatMoney, formatNumber, type Locale } from '../i18n/index';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Disclosure,
  Drawer,
  HashChip,
  StatTile,
  verdictTone,
} from '../components/ui';

const PAGE_SIZE = 10;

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

export function BatchAndPolicyStudio({
  locale: propLocale,
  latestRunId,
}: {
  locale?: Locale;
  latestRunId?: string | null;
}) {
  const locale = useDocumentLocale(propLocale);
  const ar = locale === 'ar';
  const dict = I18N[locale].t;

  const [batchJson, setBatchJson] = useState<string>(JSON.stringify(buildBatchFleetPreset(10), null, 2));
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<Record<string, unknown> | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchPage, setBatchPage] = useState(0);

  const [patterns, setPatterns] = useState<Record<string, unknown> | null>(null);
  const [patternsLoading, setPatternsLoading] = useState(false);

  const [packs, setPacks] = useState<Array<{ id: string; name: string; version: string; ruleCount: number; authority: string }>>([]);
  const [selectedPackIds, setSelectedPackIds] = useState<string[]>(['fmc541', 'ucp600', 'pint-ae', 'three-way-match']);
  const [compileResult, setCompileResult] = useState<Record<string, unknown> | null>(null);

  const [replayOpen, setReplayOpen] = useState(false);
  const [replayRunId, setReplayRunId] = useState(latestRunId || '');
  const [replayTargetPack, setReplayTargetPack] = useState<PackId>('fmc541');
  const [replayAsOf, setReplayAsOf] = useState('2026-12-21');
  const [replayResult, setReplayResult] = useState<Record<string, unknown> | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  useEffect(() => {
    if (latestRunId) setReplayRunId(latestRunId);
  }, [latestRunId]);

  const loadPatterns = async () => {
    setPatternsLoading(true);
    const res = await apiRequest<Record<string, unknown>>('/v1/patterns');
    setPatternsLoading(false);
    if (res.data) setPatterns(res.data);
  };

  const loadPacks = async () => {
    const res = await apiRequest<{ packs?: Array<{ id: string; name: string; version: string; ruleCount: number; authority: string }> }>('/v1/packs');
    if (Array.isArray(res.data?.packs)) {
      setPacks(res.data.packs);
    }
  };

  useEffect(() => {
    void loadPatterns();
    void loadPacks();
  }, []);

  const parseCsvOrJson = (raw: string): Array<Record<string, unknown>> => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    }
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error(ar ? 'يجب أن يتضمن ملف CSV صف عناوين وصف بيانات.' : 'CSV must include a header row and at least one data row.');
    const headers = lines[0].split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const vals = line.split(',').map((v) => v.trim());
      const obj: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        const num = Number(vals[i]);
        obj[h] = vals[i] !== '' && Number.isFinite(num) && /^-?\d+(\.\d+)?$/.test(vals[i]) ? num : vals[i];
      });
      return obj;
    });
  };

  const runBatch = async () => {
    setBatchError(null);
    let docs: Array<Record<string, unknown>>;
    try {
      docs = parseCsvOrJson(batchJson);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : ar ? 'مدخلات JSON/CSV غير صالحة.' : 'Invalid JSON/CSV input.');
      return;
    }
    if (docs.length > 50) {
      setBatchError(
        ar
          ? `الحد الأقصى للدفعة 50 مستنداً (تم استلام ${docs.length}).`
          : `Maximum batch size is 50 documents (received ${docs.length}).`
      );
      return;
    }
    setBatchLoading(true);
    setBatchPage(0);
    const res = await postJson<Record<string, unknown>>('/v1/batch', {
      pack_id: 'fmc541',
      as_of_date: '2026-12-21',
      documents: docs,
    });
    setBatchLoading(false);
    if (res.error) setBatchError(res.error);
    setBatchResult(res.data);
  };

  const compileIr = async () => {
    const res = await postJson<Record<string, unknown>>('/v1/packs/compile', {
      packIds: selectedPackIds,
    });
    setCompileResult(res.data);
  };

  const togglePack = (id: string) => {
    setSelectedPackIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const runReplay = async () => {
    setReplayError(null);
    setReplayResult(null);
    if (!replayRunId.trim()) {
      setReplayError(ar ? 'أدخل معرّف عملية من مكتب المقاصة أولاً.' : 'Enter a run ID from Clearing Desk first.');
      return;
    }
    const res = await postJson<Record<string, unknown>>(
      `/v1/runs/${encodeURIComponent(replayRunId.trim())}/replay`,
      {
        target_pack_id: replayTargetPack,
        as_of_date: replayAsOf,
      }
    );
    if (res.error) setReplayError(res.error);
    else setReplayResult(res.data);
  };

  const summary = (batchResult?.summary ?? null) as Record<string, unknown> | null;
  const results = Array.isArray(batchResult?.results) ? (batchResult.results as Array<Record<string, unknown>>) : [];
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const safePage = Math.min(batchPage, totalPages - 1);
  const pageRows = results.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const patternEntries = Array.isArray(patterns?.carriers)
    ? (patterns.carriers as Array<Record<string, unknown>>)
    : Array.isArray(patterns?.matrix)
      ? (patterns.matrix as Array<Record<string, unknown>>)
      : [];

  return (
    <div className="space-y-5">
      {/* Top Batch Fleet Runner (Paginated 10 rows/page) */}
      <Card className="overflow-hidden">
        {batchLoading ? <div className="progress-beam" /> : null}
        <CardHeader
          title={dict.studioTitle}
          subtitle={
            ar
              ? 'ألصق مصفوفة JSON أو CSV لفحص حتى 50 مستنداً بشكل حتمي دون تكلفة نموذج لغوي'
              : 'Paste JSON array or CSV for deterministic 50-document evaluation with zero LLM cost'
          }
          icon={<Layers className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => setBatchJson(JSON.stringify(buildBatchFleetPreset(10), null, 2))}>
                <Ltr>10 docs</Ltr>
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setBatchJson(JSON.stringify(buildBatchFleetPreset(50), null, 2))}>
                <Ltr>50 docs</Ltr>
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setReplayOpen(true)}>
                <GitCompare className="w-3.5 h-3.5" strokeWidth={1.5} />
                {dict.studioTabReplay}
              </Button>
              <Button size="xs" variant="emerald" onClick={runBatch} disabled={batchLoading}>
                <Play className="w-3 h-3" strokeWidth={1.75} />
                {batchLoading ? dict.scanning : dict.studioRunBatch}
              </Button>
            </div>
          }
        />
        <div className="p-4 space-y-3.5">
          {batchError ? (
            <div className="px-4 py-2.5 rounded-md bg-block/10 border border-block/25 text-block-ink text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              <span>{batchError}</span>
            </div>
          ) : null}

          {summary ? (
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                <StatTile label={dict.studioDocsCount} value={<Ltr className="font-mono">{String(summary.total ?? 0)}</Ltr>} />
                <StatTile label={dict.verdictPass} value={<Ltr className="font-mono">{String(summary.passed ?? 0)}</Ltr>} tone="pass" />
                <StatTile label={dict.verdictFail} value={<Ltr className="font-mono">{String(summary.failed ?? 0)}</Ltr>} tone="block" />
                <StatTile label={dict.verdictVoidable} value={<Ltr className="font-mono">{String(summary.voidable_count ?? 0)}</Ltr>} tone="hold" />
                <StatTile
                  label={dict.latencyCol}
                  value={<Ltr className="font-mono">{formatNumber(Number(summary.cpu_ms ?? 0), locale, 2)}ms</Ltr>}
                  tone="info"
                />
              </div>

              <div className="rounded-md overflow-x-auto border border-border">
                <table className="w-full text-xs min-w-[540px]">
                  <thead className="bg-elevated border-b border-border text-[11px] font-medium text-fg-dim">
                    <tr>
                      <th className="px-4 py-2 text-start">#</th>
                      <th className="px-4 py-2 text-start">{dict.packCol}</th>
                      <th className="px-4 py-2 text-start">{dict.statusCol}</th>
                      <th className="px-4 py-2 text-end">{dict.studioExposure}</th>
                      <th className="px-4 py-2 text-end">{ar ? 'النتائج' : 'Findings'}</th>
                      <th className="px-4 py-2 text-end">{dict.latencyCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pageRows.map((r, i) => (
                      <tr key={`${safePage}-${i}`} className="hover:bg-elevated/40">
                        <td className="px-4 py-2 font-mono tabular-nums text-fg-dim">
                          <Ltr>{String(r.index ?? safePage * PAGE_SIZE + i)}</Ltr>
                        </td>
                        <td className="px-4 py-2 font-mono text-fg">
                          <Ltr>{String(r.pack_id ?? '--')}</Ltr>
                        </td>
                        <td className="px-4 py-2">
                          <Badge tone={verdictTone(String(r.verdict ?? ''))} mono>
                            <Ltr>{String(r.verdict ?? 'ERR')}</Ltr>
                          </Badge>
                        </td>
                        <td className="px-4 py-2 text-end font-mono tabular-nums text-fg">
                          <Ltr>{formatMoney(Number(r.total_exposure ?? 0), String(r.currency ?? 'USD'), locale)}</Ltr>
                        </td>
                        <td className="px-4 py-2 text-end font-mono tabular-nums text-fg-muted">
                          <Ltr>{String(r.findings_count ?? 0)}</Ltr>
                        </td>
                        <td className="px-4 py-2 text-end font-mono tabular-nums text-fg-dim">
                          <Ltr>{Number(r.cpu_ms ?? 0).toFixed(2)}ms</Ltr>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {results.length > PAGE_SIZE ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-dim">
                  <Ltr className="font-mono tabular-nums">
                    {safePage * PAGE_SIZE + 1}-{Math.min(results.length, (safePage + 1) * PAGE_SIZE)} / {results.length}
                  </Ltr>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={safePage === 0}
                      onClick={() => setBatchPage((p) => Math.max(0, p - 1))}
                    >
                      {ar ? 'السابق' : 'Prev'}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={safePage + 1 >= totalPages}
                      onClick={() => setBatchPage((p) => Math.min(totalPages - 1, p + 1))}
                    >
                      {ar ? 'التالي' : 'Next'}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-fg-dim">
              {ar
                ? 'دفعة العينات الاصطناعية جاهزة. اضغط تشغيل فحص الدفعة أو استعرض JSON/CSV أدناه.'
                : 'Synthetic batch queue ready. Run the fleet batch audit or inspect the raw JSON / CSV input below.'}
            </p>
          )}
        </div>

        <Disclosure label={ar ? 'معاينة حمولة الدفعة JSON / CSV' : 'Inspect Raw Batch JSON / CSV Input'}>
          <textarea
            value={batchJson}
            onChange={(e) => setBatchJson(e.target.value)}
            rows={8}
            spellCheck={false}
            className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
          />
        </Disclosure>
      </Card>

      {/* Carrier Defect Matrix + Policy IR Compiler */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card className="xl:col-span-6">
          <CardHeader
            title={dict.studioTabPatterns}
            subtitle={
              ar
                ? 'تجميع بصمات مخالفات الناقلين دون أي بيانات شخصية (Zero-PII)'
                : 'Zero-PII carrier defect history scoped between session runs and synthetic corpus'
            }
            icon={<BarChart3 className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <div className="flex items-center gap-2">
                {patterns?.scope ? (
                  <Badge tone={patterns.scope === 'current-session' ? 'pass' : 'hold'} mono>
                    <Ltr>{String(patterns.scope)}</Ltr>
                  </Badge>
                ) : null}
                <Button size="xs" variant="ghost" onClick={loadPatterns} disabled={patternsLoading} aria-label={dict.refresh}>
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                </Button>
              </div>
            }
          />
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-fg-muted">{ar ? 'إجمالي البصمات المرصودة' : 'Total tracked fingerprints'}</span>
              <Ltr className="font-mono font-semibold text-fg tabular-nums">
                {patterns ? String(patterns.totalFingerprints ?? patternEntries.length) : '--'}
              </Ltr>
            </div>
            {patternEntries.length > 0 ? (
              <div className="divide-y divide-border rounded-md border border-border overflow-x-auto">
                {patternEntries.slice(0, 6).map((item, idx) => (
                  <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-fg font-medium truncate">
                      <Ltr>{String(item.carrier ?? item.name ?? item.pack ?? `Carrier ${idx + 1}`)}</Ltr>
                    </span>
                    <Ltr className="font-mono text-fg-muted tabular-nums shrink-0">
                      {String(item.count ?? item.defects ?? item.total ?? '--')} hit(s)
                    </Ltr>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-fg-dim">{dict.studioNoPatterns}</p>
            )}
          </div>
          {patterns ? (
            <Disclosure label={ar ? 'معاينة مصفوفة الأنماط JSON' : 'Inspect Raw Pattern Matrix JSON'}>
              <CodeBlock code={JSON.stringify(patterns, null, 2)} maxHeight="220px" />
            </Disclosure>
          ) : null}
        </Card>

        <Card className="xl:col-span-6">
          <CardHeader
            title={dict.studioTabPolicy}
            subtitle={
              ar
                ? 'ترجمة الحزم النظامية المختارة إلى تجزئة RFC 8785 JCS قياسية'
                : 'Compiles selected policy packs into a canonical RFC 8785 JCS bundle hash'
            }
            icon={<Code2 className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <Button size="xs" variant="primary" onClick={compileIr}>
                {dict.studioCompilePolicy}
              </Button>
            }
          />
          <div className="p-4 space-y-3.5">
            <div className="flex flex-wrap gap-2">
              {(packs.length > 0
                ? packs.map((p) => p.id)
                : ['fmc541', 'ucp600', 'pint-ae', 'three-way-match', 'naic-mpci']
              ).map((id) => {
                const active = selectedPackIds.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => togglePack(id)}
                    className={`ltr-pin ease-sentinel px-3 py-1.5 rounded-md text-[11px] font-mono border transition-colors ${
                      active
                        ? 'bg-info/15 text-info-ink border-info/30'
                        : 'bg-elevated text-fg-muted hover:text-fg border-border'
                    }`}
                  >
                    {id}
                  </button>
                );
              })}
            </div>
            {compileResult ? (
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-pass-ink shrink-0" strokeWidth={1.6} />
                <HashChip label="bundleHash" value={String(compileResult.bundleHash ?? '')} />
              </div>
            ) : (
              <p className="text-xs text-fg-dim">
                {ar
                  ? 'اختر الحزم ثم اضغط ترجمة السياسة IR لحساب تجزئة الحزمة القياسية.'
                  : 'Select packs above and click Compile Policy IR to compute the canonical snapshot hash.'}
              </p>
            )}
          </div>
          {compileResult ? (
            <Disclosure label={ar ? 'معاينة السياسة المترجمة JSON' : 'Inspect Compiled Policy IR JSON'}>
              <CodeBlock code={JSON.stringify(compileResult, null, 2)} maxHeight="220px" />
            </Disclosure>
          ) : null}
        </Card>
      </div>

      {/* Inbound Email-Forward Setup Card */}
      <Card>
        <CardHeader
          title={ar ? 'استقبال البريد الإلكتروني الوارد' : 'Inbound Email-Forward Ingestion'}
          subtitle={
            ar
              ? 'موجّه Cloudflare Email Routing يوقّع الحمولات بخوارزمية HMAC-SHA256'
              : 'Cloudflare Email Routing forwarder signs payloads with Web Crypto HMAC-SHA256'
          }
          icon={<Mail className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <Badge tone="info" mono>
              <Ltr>POST /v1/ingest/email</Ltr>
            </Badge>
          }
        />
        <Disclosure label={ar ? 'معاينة عقد الحمولة وترويسة HMAC' : 'Inspect Webhook Payload & HMAC Header Contract'}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <CodeBlock
              label="Expected webhook request"
              code={JSON.stringify(
                {
                  message_id: '<msg-20261221-001@shipper.example>',
                  from: 'ap@shipper.example',
                  subject: 'Carrier Detention Bill DND-2026-88412',
                  as_of_date: '2026-12-21',
                  invoice: { invoice_number: 'DND-2026-88412', total_amount_due: 24200 },
                },
                null,
                2
              )}
              maxHeight="190px"
            />
            <CodeBlock
              label="HMAC verification headers"
              code={`POST /v1/ingest/email HTTP/1.1\nContent-Type: application/json\nx-ingest-signature: sha256=<HMAC_SHA256_HEX_OF_RAW_BODY>\n\n# Returns HTTP 503 if INGEST_WEBHOOK_SECRET is not bound.\n# Deduplicates repeated message_id with { deduplicated: true }.`}
              maxHeight="190px"
            />
          </div>
        </Disclosure>
      </Card>

      {/* Time-Travel Replay & Shadow Policy Diff Drawer */}
      <Drawer
        open={replayOpen}
        onClose={() => setReplayOpen(false)}
        title={ar ? 'إعادة التشغيل الزمنية ومقارنة السياسات' : 'Time-Travel Replay & Shadow Policy Diff'}
        subtitle={ar ? 'إعادة تشغيل حتمية دون نموذج لغوي على سلسلة الأحداث' : 'Zero-LLM replay against stored hash-chained run events'}
      >
        <div className="space-y-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-fg-muted mb-1">
                {ar ? 'معرّف العملية' : 'Run ID'}
              </label>
              <input
                type="text"
                value={replayRunId}
                onChange={(e) => setReplayRunId(e.target.value)}
                placeholder="run_xxxxxxxx-..."
                className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-fg-muted mb-1">{dict.packSelector}</label>
                <select
                  value={replayTargetPack}
                  onChange={(e) => setReplayTargetPack(e.target.value as PackId)}
                  className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
                >
                  <option value="fmc541">fmc541</option>
                  <option value="ucp600">ucp600</option>
                  <option value="pint-ae">pint-ae</option>
                  <option value="three-way-match">three-way-match</option>
                  <option value="naic-mpci">naic-mpci</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-fg-muted mb-1">{dict.asOfDate}</label>
                <input
                  type="text"
                  value={replayAsOf}
                  onChange={(e) => setReplayAsOf(e.target.value)}
                  className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
                />
              </div>
            </div>
            <Button variant="emerald" size="sm" onClick={runReplay}>
              <GitCompare className="w-3.5 h-3.5" strokeWidth={1.6} />
              {dict.studioReplayRun}
            </Button>
          </div>
          {replayError ? (
            <div className="px-3.5 py-2.5 rounded-md bg-block/10 border border-block/25 text-block-ink text-xs">
              {replayError}
            </div>
          ) : null}
          {replayResult ? (
            <CodeBlock
              label={ar ? 'نتيجة مقارنة السياسة' : 'Shadow policy diff output'}
              code={JSON.stringify(replayResult, null, 2)}
              maxHeight="420px"
            />
          ) : null}
        </div>
      </Drawer>
    </div>
  );
}
