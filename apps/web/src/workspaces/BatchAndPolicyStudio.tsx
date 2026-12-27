import React, { useState, useEffect, useCallback, Suspense, lazy } from 'react';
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
  Briefcase,
  ExternalLink,
  Calendar,
  Search,
} from 'lucide-react';
import { apiRequest, postJson, resolveApiUrl, safeHref } from '../lib/api';
import { buildBatchFleetPreset, type PackId } from '../lib/presets';
import { DICTIONARY, Ltr, Money, formatNumber, type Locale } from '../i18n/index';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Disclosure,
  Drawer,
  EmptyState,
  HashChip,
  StatTile,
  verdictTone,
} from '../components/ui';

const DisputePacketDrawer = lazy(() =>
  import('../components/DisputePacketDrawer').then((m) => ({ default: m.DisputePacketDrawer }))
);

const PAGE_SIZE = 10;

interface CaseSummary {
  case_id: string;
  run_id: string;
  invoice_number: string;
  pack_id: string;
  corridor: string;
  case_source: string;
  workflow_status: string;
  verdict: string;
  voidable: boolean;
  currency: string;
  exposure_amount: number;
  recovered_amount: number;
  counterparty: string | null;
  bol_number: string | null;
  due_date: string | null;
  share_url: string;
  certificate_url: string;
  deadline_ics_url: string;
  persisted: boolean;
}

interface CaseRollups {
  total_cases: number;
  total_audited_exposure_usd: number;
  total_audited_exposure_aed: number;
  active_disputes: number;
  confirmed_recovered_usd: number;
  confirmed_recovered_aed: number;
  overdue_deadlines: number;
  empty: boolean;
}

const NEXT_TRANSITIONS: Record<string, string[]> = {
  audited: ['packet_ready', 'disputed', 'waived', 'settled'],
  packet_ready: ['disputed', 'waived', 'rejected', 'settled'],
  disputed: ['waived', 'rejected', 'settled'],
  waived: [],
  rejected: [],
  settled: [],
};

export function BatchAndPolicyStudio({
  locale,
  latestRunId,
}: {
  locale: Locale;
  latestRunId?: string | null;
}) {
  const ar = locale === 'ar';
  const dict = DICTIONARY[locale];

  // Saved Cases Recovery Board (real Supabase + L1)
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [rollups, setRollups] = useState<CaseRollups>({
    total_cases: 0,
    total_audited_exposure_usd: 0,
    total_audited_exposure_aed: 0,
    active_disputes: 0,
    confirmed_recovered_usd: 0,
    confirmed_recovered_aed: 0,
    overdue_deadlines: 0,
    empty: true,
  });
  const [casesLoading, setCasesLoading] = useState(false);
  const [caseStatusFilter, setCaseStatusFilter] = useState('all');
  const [caseSourceFilter, setCaseSourceFilter] = useState('live');
  const [caseQuery, setCaseQuery] = useState('');
  const [disputeCaseId, setDisputeCaseId] = useState<string | null>(null);
  const [caseNotice, setCaseNotice] = useState<string | null>(null);

  // Batch Runner state
  const [batchJson, setBatchJson] = useState<string>(JSON.stringify(buildBatchFleetPreset(10), null, 2));
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<Record<string, unknown> | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchPage, setBatchPage] = useState(0);

  const [patterns, setPatterns] = useState<Record<string, unknown> | null>(null);
  const [patternsLoading, setPatternsLoading] = useState(false);

  const [packs, setPacks] = useState<Array<{ id: string }>>([]);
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

  const loadCases = useCallback(async () => {
    setCasesLoading(true);
    setCaseNotice(null);
    const params = new URLSearchParams({
      source: caseSourceFilter,
      status: caseStatusFilter,
      limit: '50',
    });
    if (caseQuery.trim()) params.set('q', caseQuery.trim());
    const res = await apiRequest<{ items?: CaseSummary[]; rollups?: CaseRollups }>(`/v1/cases?${params.toString()}`);
    setCasesLoading(false);
    setCases(Array.isArray(res.data?.items) ? res.data.items : []);
    if (res.data?.rollups) setRollups(res.data.rollups);
  }, [caseSourceFilter, caseStatusFilter, caseQuery]);

  const transitionCase = async (caseId: string, nextStatus: string) => {
    setCaseNotice(null);
    const res = await apiRequest<{ ok?: boolean; error?: string; persisted?: boolean }>(
      `/v1/cases/${encodeURIComponent(caseId)}/status`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      }
    );
    if (res.error) {
      setCaseNotice(res.error);
      return;
    }
    setCaseNotice(
      ar
        ? `تم تحديث حالة ${caseId} إلى ${nextStatus}`
        : `Updated ${caseId} → ${nextStatus}`
    );
    void loadCases();
  };

  const loadPatterns = async () => {
    setPatternsLoading(true);
    const res = await apiRequest<Record<string, unknown>>('/v1/patterns');
    setPatternsLoading(false);
    if (res.data) setPatterns(res.data);
  };

  const loadPacks = async () => {
    const res = await apiRequest<{ packs?: Array<{ id: string }> }>('/v1/packs');
    if (Array.isArray(res.data?.packs)) setPacks(res.data.packs);
  };

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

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
    if (lines.length < 2) {
      throw new Error(ar ? 'يجب أن يتضمن ملف CSV صف عناوين وصف بيانات.' : 'CSV must include a header row and at least one data row.');
    }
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
        ar ? `الحد الأقصى للدفعة 50 مستنداً (${docs.length}).` : `Maximum batch size is 50 documents (${docs.length}).`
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
    const res = await postJson<Record<string, unknown>>('/v1/packs/compile', { packIds: selectedPackIds });
    setCompileResult(res.data);
  };

  const togglePack = (id: string) => {
    setSelectedPackIds((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const runReplay = async () => {
    setReplayError(null);
    setReplayResult(null);
    if (!replayRunId.trim()) {
      setReplayError(ar ? 'أدخل معرّف عملية أولاً.' : 'Enter a run ID first.');
      return;
    }
    const res = await postJson<Record<string, unknown>>(
      `/v1/runs/${encodeURIComponent(replayRunId.trim())}/replay`,
      { target_pack_id: replayTargetPack, as_of_date: replayAsOf }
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
    <div className="space-y-6">
      {/* 1. Real Supabase Cases Recovery Board */}
      <Card>
        <CardHeader
          title={dict.casesBoardTitle}
          subtitle={
            ar
              ? 'إجماليات منفصلة بالدولار والدرهم دون خلط العملات — تتبع حالة النزاعات والاسترداد الفعلي'
              : 'Separate honest USD and AED totals — live dispute lifecycle synced with Supabase'
          }
          icon={<Briefcase className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <Button size="xs" variant="secondary" onClick={loadCases} disabled={casesLoading}>
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
              {dict.refresh}
            </Button>
          }
        />
        <div className="p-5 space-y-5">
          {/* Separate Honest Currency Rollups */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatTile
              label={dict.casesAuditedExposure}
              value={<Money amount={rollups.total_audited_exposure_usd} currency="USD" />}
              sub={<Money amount={rollups.total_audited_exposure_aed} currency="AED" className="text-fg-muted" />}
            />
            <StatTile
              label={dict.casesConfirmedRecovered}
              value={<Money amount={rollups.confirmed_recovered_usd} currency="USD" />}
              sub={<Money amount={rollups.confirmed_recovered_aed} currency="AED" className="text-fg-muted" />}
              tone="pass"
            />
            <StatTile
              label={dict.casesActiveDisputes}
              value={<Ltr className="font-mono">{rollups.active_disputes}</Ltr>}
              sub={<Ltr className="font-mono">{rollups.total_cases} {ar ? 'حالة' : 'cases'}</Ltr>}
              tone="hold"
            />
            <StatTile
              label={dict.casesOverdue}
              value={<Ltr className="font-mono">{rollups.overdue_deadlines}</Ltr>}
              tone={rollups.overdue_deadlines > 0 ? 'block' : 'neutral'}
            />
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-fg-dim absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={caseQuery}
                onChange={(e) => setCaseQuery(e.target.value)}
                placeholder={dict.casesSearchPlaceholder}
                className="w-full ps-9 pe-3 py-2 text-[13.5px] rounded-md bg-bg border border-border-strong text-fg placeholder:text-fg-dim focus:border-info"
              />
            </div>
            <select
              value={caseSourceFilter}
              onChange={(e) => setCaseSourceFilter(e.target.value)}
              aria-label={dict.casesSourceFilter}
              className="px-3 py-2 text-[13px] rounded-md bg-bg border border-border-strong text-fg"
            >
              <option value="live">{dict.liveTag}</option>
              <option value="sample">{dict.sampleTag}</option>
              <option value="all">{dict.filterAll}</option>
            </select>
            <select
              value={caseStatusFilter}
              onChange={(e) => setCaseStatusFilter(e.target.value)}
              aria-label={dict.statusCol}
              className="px-3 py-2 text-[13px] rounded-md bg-bg border border-border-strong text-fg"
            >
              <option value="all">{dict.casesFilterAll}</option>
              <option value="audited">audited</option>
              <option value="packet_ready">packet_ready</option>
              <option value="disputed">disputed</option>
              <option value="waived">waived</option>
              <option value="rejected">rejected</option>
              <option value="settled">settled</option>
            </select>
          </div>

          {caseNotice ? (
            <div className="px-3.5 py-2 rounded-md bg-info/12 text-info-ink text-[13px]">
              {caseNotice}
            </div>
          ) : null}

          {cases.length === 0 ? (
            <EmptyState
              icon={<Briefcase className="w-7 h-7" strokeWidth={1.4} />}
              title={dict.casesEmptyTitle}
              description={dict.casesEmptyDesc}
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-[13.5px] min-w-[740px]">
                <thead className="bg-elevated border-b border-border text-[12px] font-medium text-fg-dim">
                  <tr>
                    <th className="px-4 py-2.5 text-start">{dict.docInvoiceRef}</th>
                    <th className="px-4 py-2.5 text-start">{dict.studioCarrier}</th>
                    <th className="px-4 py-2.5 text-start">{dict.statusCol}</th>
                    <th className="px-4 py-2.5 text-end">{dict.studioExposure}</th>
                    <th className="px-4 py-2.5 text-start">{dict.casesTransitionTo}</th>
                    <th className="px-4 py-2.5 text-end">{ar ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cases.map((c) => {
                    const nextOpts = NEXT_TRANSITIONS[c.workflow_status] ?? [];
                    const shareHref = safeHref(resolveApiUrl(c.share_url));
                    const icsHref = safeHref(resolveApiUrl(c.deadline_ics_url));
                    return (
                      <tr key={c.case_id} className="hover:bg-elevated/40">
                        <td className="px-4 py-3">
                          <Ltr className="font-mono text-[13px] text-fg block">{c.invoice_number}</Ltr>
                          <Ltr className="font-mono text-[11.5px] text-fg-dim">{c.pack_id}</Ltr>
                        </td>
                        <td className="px-4 py-3 text-fg-muted">{c.counterparty || '—'}</td>
                        <td className="px-4 py-3">
                          <Badge tone={verdictTone(c.workflow_status)} mono>
                            <Ltr>{c.workflow_status}</Ltr>
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <Money amount={c.exposure_amount} currency={c.currency} className="text-[13.5px] text-fg" />
                        </td>
                        <td className="px-4 py-3">
                          {nextOpts.length > 0 ? (
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) {
                                  void transitionCase(c.case_id, e.target.value);
                                  e.target.value = '';
                                }
                              }}
                              aria-label={`Transition ${c.invoice_number}`}
                              className="ltr-pin px-2.5 py-1 text-[12px] font-mono rounded bg-bg border border-border-strong text-fg"
                            >
                              <option value="">{ar ? 'تحديث…' : 'Set…'}</option>
                              {nextOpts.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[12px] text-fg-dim">{ar ? 'نهائي' : 'Terminal'}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => setDisputeCaseId(c.case_id)}
                              className="text-[12.5px] font-medium text-info-ink hover:underline"
                            >
                              {dict.disputePacketBtn}
                            </button>
                            {icsHref ? (
                              <a
                                href={icsHref}
                                download={`deadline-${c.case_id}.ics`}
                                title=".ics"
                                className="text-fg-muted hover:text-fg"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                              </a>
                            ) : null}
                            {shareHref ? (
                              <a
                                href={shareHref}
                                target="_blank"
                                rel="noreferrer"
                                title="/r/"
                                className="text-fg-muted hover:text-fg"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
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

      {/* 2. Fleet Batch Runner (Paginated 10 rows/page) */}
      <Card className="overflow-hidden">
        {batchLoading ? <div className="progress-beam" /> : null}
        <CardHeader
          title={dict.studioTabBatch}
          subtitle={
            ar
              ? 'ألصق مصفوفة JSON أو CSV لفحص حتى 50 مستنداً بشكل حتمي دون تكلفة نموذج لغوي'
              : 'Paste JSON array or CSV for deterministic 50-document evaluation with zero LLM cost'
          }
          icon={<Layers className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap gap-2">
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
                <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                {batchLoading ? dict.scanning : dict.studioRunBatch}
              </Button>
            </div>
          }
        />
        <div className="p-5 space-y-4">
          {batchError ? (
            <div className="px-4 py-2.5 rounded-md bg-block/12 text-block-ink text-[13px] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              <span>{batchError}</span>
            </div>
          ) : null}

          {summary ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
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

              <div className="rounded-lg overflow-x-auto border border-border">
                <table className="w-full text-[13.5px] min-w-[560px]">
                  <thead className="bg-elevated border-b border-border text-[12px] font-medium text-fg-dim">
                    <tr>
                      <th className="px-4 py-2.5 text-start">#</th>
                      <th className="px-4 py-2.5 text-start">{dict.packCol}</th>
                      <th className="px-4 py-2.5 text-start">{dict.statusCol}</th>
                      <th className="px-4 py-2.5 text-end">{dict.studioExposure}</th>
                      <th className="px-4 py-2.5 text-end">{ar ? 'النتائج' : 'Findings'}</th>
                      <th className="px-4 py-2.5 text-end">{dict.latencyCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pageRows.map((r, i) => (
                      <tr key={`${safePage}-${i}`} className="hover:bg-elevated/40">
                        <td className="px-4 py-2.5 font-mono text-fg-dim">
                          <Ltr>{String(r.index ?? safePage * PAGE_SIZE + i)}</Ltr>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-fg">
                          <Ltr>{String(r.pack_id ?? '--')}</Ltr>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge tone={verdictTone(String(r.verdict ?? ''))} mono>
                            <Ltr>{String(r.verdict ?? 'ERR')}</Ltr>
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 text-end">
                          <Money amount={Number(r.total_exposure ?? 0)} currency={String(r.currency ?? 'USD')} />
                        </td>
                        <td className="px-4 py-2.5 text-end font-mono text-fg-muted">
                          <Ltr>{String(r.findings_count ?? 0)}</Ltr>
                        </td>
                        <td className="px-4 py-2.5 text-end font-mono text-fg-dim">
                          <Ltr>{Number(r.cpu_ms ?? 0).toFixed(2)}ms</Ltr>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {results.length > PAGE_SIZE ? (
                <div className="flex items-center justify-between gap-2 text-[13px] text-fg-dim">
                  <Ltr className="font-mono">
                    {safePage * PAGE_SIZE + 1}-{Math.min(results.length, (safePage + 1) * PAGE_SIZE)} / {results.length}
                  </Ltr>
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" variant="ghost" disabled={safePage === 0} onClick={() => setBatchPage((p) => Math.max(0, p - 1))}>
                      {ar ? 'السابق' : 'Prev'}
                    </Button>
                    <Button size="xs" variant="ghost" disabled={safePage + 1 >= totalPages} onClick={() => setBatchPage((p) => Math.min(totalPages - 1, p + 1))}>
                      {ar ? 'التالي' : 'Next'}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-[13.5px] text-fg-dim">
              {ar
                ? 'دفعة العينات جاهزة. اضغط تشغيل فحص الدفعة أو استعرض JSON/CSV أدناه.'
                : 'Sample batch queue ready. Run the fleet batch audit or inspect the raw JSON / CSV input below.'}
            </p>
          )}
        </div>
        <Disclosure label={ar ? 'معاينة حمولة الدفعة JSON / CSV' : 'Inspect Raw Batch JSON / CSV Input'}>
          <textarea
            value={batchJson}
            onChange={(e) => setBatchJson(e.target.value)}
            rows={8}
            spellCheck={false}
            className="ltr-pin w-full px-3.5 py-2.5 text-[12.5px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
          />
        </Disclosure>
      </Card>

      {/* 3. Carrier Defect Matrix + Policy IR Compiler */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card className="xl:col-span-6">
          <CardHeader
            title={dict.studioTabPatterns}
            subtitle={
              ar
                ? 'تجميع بصمات مخالفات الناقلين دون أي بيانات شخصية (Zero-PII)'
                : 'Zero-PII carrier defect history scoped between session runs and corpus'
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
          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-[13.5px]">
              <span className="text-fg-muted">{ar ? 'إجمالي البصمات المرصودة' : 'Total tracked fingerprints'}</span>
              <Ltr className="font-mono font-semibold text-fg">
                {patterns ? String(patterns.totalFingerprints ?? patternEntries.length) : '--'}
              </Ltr>
            </div>
            {patternEntries.length > 0 ? (
              <div className="divide-y divide-border rounded-lg border border-border overflow-x-auto">
                {patternEntries.slice(0, 6).map((item, idx) => (
                  <div key={idx} className="px-4 py-2.5 flex items-center justify-between gap-2 text-[13px]">
                    <span className="text-fg font-medium truncate">
                      <Ltr>{String(item.carrier ?? item.name ?? item.pack ?? `Carrier ${idx + 1}`)}</Ltr>
                    </span>
                    <Ltr className="font-mono text-fg-muted shrink-0">
                      {String(item.count ?? item.defects ?? item.total ?? '--')} hit(s)
                    </Ltr>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-fg-dim">{dict.studioNoPatterns}</p>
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
          <div className="p-5 space-y-4">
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
                    className={`ltr-pin ease-sentinel px-3 py-1.5 rounded-md text-[12.5px] font-mono border transition-colors ${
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
              <p className="text-[13px] text-fg-dim">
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

      {/* 4. Inbound Auto-Audit Setup Card (POST /v1/ingest/inbound) */}
      <Card>
        <CardHeader
          title={dict.inboundAutoAuditTitle}
          subtitle={dict.inboundAutoAuditDesc}
          icon={<Mail className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <Badge tone="info" mono>
              <Ltr>POST /v1/ingest/inbound</Ltr>
            </Badge>
          }
        />
        <Disclosure label={ar ? 'معاينة أمر cURL الموقّع بخوارزمية HMAC-SHA256' : 'Inspect Signed Inbound cURL & Forwarder Template'}>
          <CodeBlock
            label="templates/email-forwarder/ · HMAC-SHA256"
            code={`curl -X POST https://sentinel-gateway.acrn-vault.workers.dev/v1/ingest/inbound \\\n  -H "Content-Type: application/json" \\\n  -H "X-Ingest-Signature: sha256=<HMAC_SHA256_HEX_OF_RAW_BODY>" \\\n  -d '{"pack_id":"fmc541","message_id":"<msg-001>","text":"Invoice DND-2026-88412 USD 24200"}'\n\n# Also accepts valid tenant x-api-key. Returns 401 fail-closed when unsigned.`}
            maxHeight="200px"
          />
        </Disclosure>
      </Card>

      {/* Time-Travel Replay Drawer */}
      <Drawer
        open={replayOpen}
        onClose={() => setReplayOpen(false)}
        title={ar ? 'إعادة التشغيل الزمنية ومقارنة السياسات' : 'Time-Travel Replay & Shadow Policy Diff'}
        subtitle={ar ? 'إعادة تشغيل حتمية دون نموذج لغوي على سلسلة الأحداث' : 'Zero-LLM replay against stored hash-chained run events'}
      >
        <div className="space-y-4">
          <div className="space-y-3">
            <div>
              <label className="block text-[13px] font-medium text-fg-muted mb-1">
                {ar ? 'معرّف العملية' : 'Run ID'}
              </label>
              <input
                type="text"
                value={replayRunId}
                onChange={(e) => setReplayRunId(e.target.value)}
                placeholder="run_xxxxxxxx-..."
                className="ltr-pin w-full px-3 py-2 text-[13px] font-mono rounded-md bg-bg border border-border-strong text-fg focus:border-info"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[13px] font-medium text-fg-muted mb-1">{dict.packSelector}</label>
                <select
                  value={replayTargetPack}
                  onChange={(e) => setReplayTargetPack(e.target.value as PackId)}
                  className="ltr-pin w-full px-3 py-2 text-[13px] font-mono rounded-md bg-bg border border-border-strong text-fg"
                >
                  <option value="fmc541">fmc541</option>
                  <option value="ucp600">ucp600</option>
                  <option value="pint-ae">pint-ae</option>
                  <option value="three-way-match">three-way-match</option>
                  <option value="naic-mpci">naic-mpci</option>
                </select>
              </div>
              <div>
                <label className="block text-[13px] font-medium text-fg-muted mb-1">{dict.asOfDate}</label>
                <input
                  type="text"
                  value={replayAsOf}
                  onChange={(e) => setReplayAsOf(e.target.value)}
                  className="ltr-pin w-full px-3 py-2 text-[13px] font-mono rounded-md bg-bg border border-border-strong text-fg"
                />
              </div>
            </div>
            <Button variant="emerald" size="sm" onClick={runReplay}>
              <GitCompare className="w-3.5 h-3.5" strokeWidth={1.6} />
              {dict.studioReplayRun}
            </Button>
          </div>
          {replayError ? (
            <div className="px-3.5 py-2.5 rounded-md bg-block/12 text-block-ink text-[13px]">{replayError}</div>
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

      {disputeCaseId ? (
        <Suspense fallback={null}>
          <DisputePacketDrawer
            open={Boolean(disputeCaseId)}
            caseId={disputeCaseId}
            onClose={() => setDisputeCaseId(null)}
            locale={locale}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
