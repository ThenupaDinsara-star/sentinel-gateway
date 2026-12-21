import React, { useState } from 'react';
import {
  FileUp,
  Play,
  Printer,
  Download,
  Lock,
  Unlock,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Share2,
  Scale,
  CreditCard,
  Mail,
} from 'lucide-react';
import { postJson, resolveApiUrl } from '../lib/api';
import {
  PACK_PRESETS,
  SYNTHETIC_FMC541_PASS,
  SYNTHETIC_FMC541_VOIDABLE,
  SYNTHETIC_PINT_AE_INVALID,
  SYNTHETIC_PINT_AE_VALID,
  type PackId,
} from '../lib/presets';
import { I18N, type Locale } from '../lib/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Drawer,
  HashChip,
  Modal,
  StatTile,
  verdictTone,
} from '../components/ui';

interface Finding {
  packId?: string;
  ruleId?: string;
  clause?: string;
  severity?: string;
  verdict?: string;
  message?: string;
  fieldPath?: string;
  remediation?: string;
  exposureAmount?: number;
}

interface RebuttalEntry {
  ruleId: string;
  clause: string;
  title: string;
  likelyCounterArguments: string[];
  counterEvidenceChecklist: string[];
  escalationNote: string;
  disclaimer: string;
}

export function ClearingDesk({
  locale,
  onRunCreated,
}: {
  locale: Locale;
  onRunCreated?: (run: { runId: string; leafPayload?: unknown; proof?: unknown; checkpoint?: unknown; packId?: string }) => void;
}) {
  const t = I18N[locale];
  const [packId, setPackId] = useState<PackId>('fmc541');
  const [autoCorridor, setAutoCorridor] = useState(false);
  const [mode, setMode] = useState<'teaser' | 'full'>('full');
  const [confidenceOverride, setConfidenceOverride] = useState<number>(0.96);
  const [payloadText, setPayloadText] = useState<string>(JSON.stringify(SYNTHETIC_FMC541_VOIDABLE, null, 2));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [validateExtra, setValidateExtra] = useState<Record<string, unknown> | null>(null);
  const [hoverField, setHoverField] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [rebuttalOpen, setRebuttalOpen] = useState(false);
  const [checkoutInfo, setCheckoutInfo] = useState<Record<string, unknown> | null>(null);
  const [contingencyOpen, setContingencyOpen] = useState(false);
  const [leadForm, setLeadForm] = useState({ email: '', company: '', exposure_usd: '24200', notes: '' });
  const [leadResult, setLeadResult] = useState<Record<string, unknown> | null>(null);
  const [leadErr, setLeadErr] = useState<string | null>(null);

  const switchPack = (id: PackId) => {
    setPackId(id);
    setPayloadText(JSON.stringify(PACK_PRESETS[id].payload, null, 2));
    setResult(null);
    setValidateExtra(null);
    setError(null);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPayloadText(text);
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPayloadText(text);
  };

  const runScan = async () => {
    setError(null);
    setCheckoutInfo(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payloadText) as Record<string, unknown>;
    } catch {
      setError('Invalid JSON payload. Paste valid JSON or drag a .json file.');
      return;
    }

    setLoading(true);
    // Kill-switch check via /v1/validate when C < 0.88 OR PINT AE CD 173/2026 & MD 197/2026 context
    if (confidenceOverride < 0.88 || packId === 'pint-ae') {
      const valRes = await postJson<Record<string, unknown>>('/v1/validate', {
        document: parsed,
        minConfidence: confidenceOverride,
      });
      setValidateExtra(valRes.data);
      if (confidenceOverride < 0.88) {
        setResult(valRes.data);
        setLoading(false);
        if (valRes.error) setError(valRes.error);
        return;
      }
    } else {
      setValidateExtra(null);
    }

    const endpoint = autoCorridor ? '/v1/clear/auto' : mode === 'teaser' && packId === 'fmc541' ? '/v1/scan/fmc541' : '/v1/clear';
    const res = await postJson<Record<string, unknown>>(endpoint, {
      pack_id: packId,
      mode,
      document: parsed,
      invoice: parsed,
      packet: parsed,
      as_of_date: '2026-12-21',
    });
    setLoading(false);
    if (res.error) setError(res.error);
    setResult(res.data);

    if (typeof res.data.run_id === 'string' && onRunCreated) {
      onRunCreated({
        runId: res.data.run_id,
        leafPayload: res.data.leaf_payload,
        proof: res.data.merkle_proof,
        checkpoint: res.data.checkpoint,
        packId: String(res.data.pack_id ?? packId),
      });
    }
  };

  const triggerCheckoutPreview = async () => {
    const res = await postJson<Record<string, unknown>>('/v1/unlock/checkout', {
      run_id: result?.run_id ?? null,
      tier: 'standard',
    });
    setCheckoutInfo(res.data);
  };

  const submitContingencyLead = async () => {
    setLeadErr(null);
    setLeadResult(null);
    const res = await postJson<Record<string, unknown>>('/v1/leads/contingency', {
      email: leadForm.email,
      company: leadForm.company,
      exposure_usd: Number(leadForm.exposure_usd),
      notes: leadForm.notes,
    });
    if (res.error) setLeadErr(res.error);
    else setLeadResult(res.data);
  };

  const findings: Finding[] = Array.isArray(result?.findings)
    ? (result.findings as Finding[])
    : Array.isArray(result?.visible_defects)
      ? (result.visible_defects as Finding[])
      : [];

  const killSwitchTriggered = result?.kill_switch_triggered === true;
  const verdict = String(result?.verdict ?? result?.status ?? '');
  const totalUnenforceable = Number(result?.total_unenforceable_usd ?? result?.total_exposure ?? 0);
  const unlockPrice = Number(result?.unlock_price_usd ?? 149);
  const roiMultiple =
    typeof result?.roi_multiple === 'number'
      ? result.roi_multiple
      : unlockPrice > 0
        ? totalUnenforceable / unlockPrice
        : 0;
  const clocks = ((result?.artifacts as Record<string, unknown> | undefined)?.clocks ?? null) as Record<string, unknown> | null;
  const counterVerify = (result?.counter_verify ?? null) as Record<string, unknown> | null;
  const rebuttals = (result?.rebuttals ?? null) as { disclaimer?: string; entries?: RebuttalEntry[] } | null;
  const disputeDraft = (result?.dispute_draft ?? null) as Record<string, unknown> | null;
  const penaltyRisk = (validateExtra?.penalty_risk ?? null) as Record<string, unknown> | null;
  const mandateScope = (validateExtra?.mandate_scope ?? null) as Record<string, unknown> | null;

  const fmcSections = ['541.6(a)', '541.6(b)', '541.6(c)', '541.6(d)', '541.6(e)'];
  const getSectionStatus = (sec: string) => {
    if (!result || result.pack_id !== 'fmc541') return 'pending';
    const hit = findings.some((f) => (f.clause || f.ruleId || '').toLowerCase().includes(sec.toLowerCase()));
    return hit ? 'fail' : 'pass';
  };

  const renderHighlightedJson = () => {
    const lines = payloadText.split('\n');
    return (
      <div className="ltr-pin font-mono text-[11px] leading-relaxed bg-bg border border-border rounded-md p-2.5 max-h-[290px] overflow-auto">
        {lines.map((line, i) => {
          const isMatched =
            hoverField &&
            line.toLowerCase().includes(`"${hoverField.toLowerCase().split('.').pop()}"`);
          return (
            <div
              key={i}
              className={`px-1.5 rounded-sm ${isMatched ? 'bg-block/20 text-fg border-s-2 border-block' : 'text-fg-muted'}`}
            >
              <span className="inline-block w-7 text-fg-dim select-none tabular-nums">{i + 1}</span>
              <span className="whitespace-pre">{line}</span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Pack Switcher + Controls */}
      <Card className="no-print">
        <CardHeader
          title="Policy Pack & Clearing Mode"
          subtitle="Select a deterministic pack or toggle Auto-Detect Corridor (/v1/clear/auto)"
          icon={<Scale className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAutoCorridor((v) => !v)}
                className={`px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                  autoCorridor
                    ? 'bg-info/15 border-info/50 text-info'
                    : 'bg-elevated border-border text-fg-muted'
                }`}
              >
                Auto-Detect Corridor: {autoCorridor ? 'ON' : 'OFF'}
              </button>
              <div className="inline-flex rounded-md border border-border overflow-hidden">
                <button
                  type="button"
                  onClick={() => setMode('teaser')}
                  className={`px-2.5 py-1 text-[11px] font-medium ${mode === 'teaser' ? 'bg-fg text-bg' : 'bg-elevated text-fg-muted'}`}
                >
                  Teaser
                </button>
                <button
                  type="button"
                  onClick={() => setMode('full')}
                  className={`px-2.5 py-1 text-[11px] font-medium ${mode === 'full' ? 'bg-fg text-bg' : 'bg-elevated text-fg-muted'}`}
                >
                  Full Report
                </button>
              </div>
            </div>
          }
        />
        <div className="p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(PACK_PRESETS) as PackId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => switchPack(id)}
                className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                  packId === id
                    ? 'bg-elevated border-info/60 text-fg'
                    : 'bg-bg border-border text-fg-muted hover:text-fg hover:border-border-strong'
                }`}
              >
                {PACK_PRESETS[id].label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {packId === 'fmc541' ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_FMC541_VOIDABLE, null, 2))}>
                  Load Voidable $24.2K
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_FMC541_PASS, null, 2))}>
                  Load Compliant
                </Button>
              </>
            ) : null}
            {packId === 'pint-ae' ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_PINT_AE_VALID, null, 2))}>
                  Valid PINT AE
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_PINT_AE_INVALID, null, 2))}>
                  Invalid TRN + TZ
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </Card>

      {/* Main Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Input & Confidence Override */}
        <div className="xl:col-span-5 space-y-4 no-print">
          <Card>
            <CardHeader
              title="Zero-Signup Invoice / Bundle Scanner"
              subtitle="Drop a JSON file or edit directly; hover defects to highlight fields"
              icon={<FileUp className="w-4 h-4" strokeWidth={1.5} />}
              action={
                <Button variant="primary" size="xs" onClick={runScan} disabled={loading}>
                  <Play className="w-3 h-3" strokeWidth={1.5} />
                  {loading ? 'Scanning...' : t.runScan}
                </Button>
              }
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`p-3 space-y-3 transition-colors ${dragOver ? 'bg-info/10' : ''}`}
            >
              <div className="flex items-center justify-between text-[11px] text-fg-muted">
                <span>Drag-and-drop JSON here, or select file</span>
                <label className="cursor-pointer text-info hover:underline">
                  Browse
                  <input type="file" accept=".json,.txt" onChange={handleFileInput} className="hidden" />
                </label>
              </div>

              <textarea
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
                rows={11}
                spellCheck={false}
                className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info resize-y"
              />

              {/* Confidence Override Slider */}
              <div className="p-3 rounded-md bg-elevated/60 border border-border space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-fg">
                    Extraction Confidence Override (Kill-Switch Test)
                  </span>
                  <span
                    className={`ltr-pin font-mono font-semibold tabular-nums ${
                      confidenceOverride < 0.88 ? 'text-hold' : 'text-pass'
                    }`}
                  >
                    C = {confidenceOverride.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.0}
                  step={0.01}
                  value={confidenceOverride}
                  onChange={(e) => setConfidenceOverride(Number(e.target.value))}
                  className="w-full accent-info"
                />
                <div className="flex justify-between text-[10px] font-mono text-fg-dim">
                  <span>0.50 (Hold)</span>
                  <span className="text-hold">0.88 Boundary</span>
                  <span>1.00 (Pass)</span>
                </div>
              </div>

              {error ? (
                <div className="px-3 py-2 rounded-md border border-block/30 bg-block/10 text-block text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  <span>{error}</span>
                </div>
              ) : null}
            </div>
          </Card>

          {hoverField ? (
            <Card>
              <CardHeader title={`Synchronized Field Inspector: ${hoverField}`} />
              <div className="p-3">{renderHighlightedJson()}</div>
            </Card>
          ) : null}
        </div>

        {/* Right: Results, ROI, Matrix, Clocks, Draft */}
        <div className="xl:col-span-7 space-y-4">
          {killSwitchTriggered ? (
            <div className="print-card px-4 py-3.5 rounded-lg border border-hold/50 bg-hold/10 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-hold shrink-0 mt-0.5" strokeWidth={1.5} />
              <div>
                <div className="text-xs font-semibold text-hold">{t.killSwitchTitle}</div>
                <p className="text-[11px] text-fg-muted mt-1">{t.killSwitchDesc}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Badge tone="hold">status: HUMAN_REVIEW_REQUIRED</Badge>
                  <Badge tone="neutral">ubl_xml: null</Badge>
                  <HashChip label="sha256" value={String(result?.sha256_manifest ?? '')} />
                </div>
              </div>
            </div>
          ) : null}

          {/* KPI Headline Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatTile
              label="Verdict"
              value={verdict || 'READY'}
              tone={verdict ? verdictTone(verdict) : 'neutral'}
              sub={result?.voidable ? 'Potentially voidable under 46 CFR § 541.5' : PACK_PRESETS[packId].authority}
            />
            <StatTile
              label={t.unenforceableUsd}
              value={result ? `${String(result.currency ?? 'USD')} ${totalUnenforceable.toLocaleString()}` : '--'}
              tone={totalUnenforceable > 0 ? 'block' : 'neutral'}
              sub={result?.access_mode ? `Access: ${String(result.access_mode)}` : 'Run scan to evaluate'}
            />
            <StatTile
              label={t.roiMultiple}
              value={result && roiMultiple > 0 ? `${roiMultiple.toFixed(1)}x` : '--'}
              tone={roiMultiple >= 5 ? 'pass' : 'neutral'}
              sub={`Unlock tier: $${unlockPrice} USD`}
            />
            <StatTile
              label="Counter-Verify"
              value={counterVerify ? (counterVerify.ran ? String(counterVerify.mode ?? 'VERIFIED') : 'SKIPPED') : '--'}
              tone={counterVerify?.ran ? 'pass' : 'neutral'}
              sub={
                counterVerify
                  ? `Confirmed: ${Array.isArray(counterVerify.verified_defects) ? counterVerify.verified_defects.length : 0} · Disproved: ${Array.isArray(counterVerify.disproved_defects) ? counterVerify.disproved_defects.length : 0}`
                  : 'Second-pass verification'
              }
            />
          </div>

          {/* CD 173/2026 & MD 197/2026 Cards on PINT AE */}
          {penaltyRisk || mandateScope ? (
            <Card>
              <CardHeader
                title={t.penaltyExposureTitle}
                subtitle={t.penaltyDisclaimer}
                action={
                  mandateScope ? (
                    <Badge tone="info">MD 197/2026: {String(mandateScope.phase ?? 'IN_SCOPE')}</Badge>
                  ) : null
                }
              />
              <div className="p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-elevated border border-border rounded p-2.5">
                  <div className="text-[10px] font-mono uppercase text-fg-dim">Est. Total AED</div>
                  <div className="text-base font-semibold tabular-nums text-block mt-0.5">
                    AED {Number(penaltyRisk?.estimate_total_aed ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated border border-border rounded p-2.5">
                  <div className="text-[10px] font-mono uppercase text-fg-dim">Missing ASP</div>
                  <div className="font-mono tabular-nums text-fg mt-1">
                    AED {Number(penaltyRisk?.missing_asp_exposure_aed ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated border border-border rounded p-2.5">
                  <div className="text-[10px] font-mono uppercase text-fg-dim">Rejected Docs</div>
                  <div className="font-mono tabular-nums text-fg mt-1">
                    AED {Number(penaltyRisk?.rejected_documents_exposure_aed ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated border border-border rounded p-2.5">
                  <div className="text-[10px] font-mono uppercase text-fg-dim">Go-Live Date</div>
                  <div className="ltr-pin font-mono text-fg mt-1">
                    {String(mandateScope?.go_live_date ?? '--')}
                  </div>
                </div>
              </div>
            </Card>
          ) : null}

          {/* FMC 541 § 541.6(a)-(e) Matrix + § 541.7/541.8 Clock Bar */}
          {packId === 'fmc541' ? (
            <Card>
              <CardHeader
                title="46 CFR § 541.6(a)–(e) Element Matrix & § 541.7 / § 541.8 Clocks"
                subtitle="Evaluates mandatory invoice content elements and statutory 30-day windows"
                icon={<Clock className="w-4 h-4" strokeWidth={1.5} />}
              />
              <div className="p-3.5 space-y-3">
                <div className="grid grid-cols-5 gap-2">
                  {fmcSections.map((sec) => {
                    const st = getSectionStatus(sec);
                    return (
                      <div
                        key={sec}
                        className={`rounded-md border px-2 py-2 text-center ${
                          st === 'pass'
                            ? 'bg-pass/10 border-pass/30 text-pass'
                            : st === 'fail'
                              ? 'bg-block/10 border-block/30 text-block'
                              : 'bg-bg border-border text-fg-dim'
                        }`}
                      >
                        <div className="ltr-pin text-[10px] font-mono font-semibold">{sec}</div>
                        <div className="text-[10px] mt-0.5 flex items-center justify-center gap-1">
                          {st === 'pass' ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" strokeWidth={1.5} /> OK
                            </>
                          ) : st === 'fail' ? (
                            <>
                              <XCircle className="w-3 h-3" strokeWidth={1.5} /> DEFECT
                            </>
                          ) : (
                            '—'
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {clocks ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="bg-elevated border border-border rounded p-2">
                      <div className="text-[10px] font-mono uppercase text-fg-dim">§ 541.7 Issuance</div>
                      <div className="font-mono tabular-nums mt-0.5 text-fg">
                        {String(clocks.issuance_days_elapsed ?? '--')} / 30 days
                        {clocks.issuance_overdue ? (
                          <span className="ms-1.5 text-block font-semibold">OVERDUE</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="bg-elevated border border-border rounded p-2">
                      <div className="text-[10px] font-mono uppercase text-fg-dim">§ 541.8 Request Deadline</div>
                      <div className="ltr-pin font-mono mt-0.5 text-fg">
                        {String(clocks.request_deadline ?? '--')}
                      </div>
                    </div>
                    <div className="bg-elevated border border-border rounded p-2">
                      <div className="text-[10px] font-mono uppercase text-fg-dim">§ 541.8 Response Deadline</div>
                      <div className="ltr-pin font-mono mt-0.5 text-fg">
                        {String(clocks.response_deadline ?? '--')}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </Card>
          ) : null}

          {/* Findings + Teaser Unlock Controls */}
          <Card>
            <CardHeader
              title="Detected Compliance Defects"
              subtitle="Hover a finding to highlight its corresponding JSON field in the left inspector"
              action={
                <div className="no-print flex flex-wrap items-center gap-1.5">
                  {rebuttals && Array.isArray(rebuttals.entries) && rebuttals.entries.length > 0 ? (
                    <Button size="xs" variant="secondary" onClick={() => setRebuttalOpen(true)}>
                      Rebuttal Matrix ({rebuttals.entries.length})
                    </Button>
                  ) : null}
                  {result?.run_id ? (
                    <>
                      <a
                        href={resolveApiUrl(`/v1/runs/${String(result.run_id)}/certificate.html`)}
                        download={`sentinel-cert-${String(result.run_id)}.html`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-border-strong bg-elevated hover:bg-subtle text-fg"
                      >
                        <Download className="w-3 h-3" strokeWidth={1.5} />
                        {t.downloadCert}
                      </a>
                      <Button size="xs" variant="secondary" onClick={() => window.print()}>
                        <Printer className="w-3 h-3" strokeWidth={1.5} />
                        {t.printPacket}
                      </Button>
                    </>
                  ) : null}
                </div>
              }
            />
            <div className="p-4 space-y-2.5">
              {!result ? (
                <p className="text-xs text-fg-dim text-center py-6">
                  Click <strong className="text-fg">{t.runScan}</strong> to evaluate against live edge rules.
                </p>
              ) : findings.length === 0 ? (
                <div className="px-3 py-3 rounded-md border border-pass/30 bg-pass/10 text-pass text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  <span>No deterministic defects flagged under this pack.</span>
                </div>
              ) : (
                findings.map((f, idx) => (
                  <div
                    key={idx}
                    onMouseEnter={() => setHoverField(f.fieldPath ?? null)}
                    onMouseLeave={() => setHoverField(null)}
                    className="p-3 rounded-md border border-border hover:border-border-strong bg-bg transition-colors space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={verdictTone(f.severity || f.verdict)}>{f.severity || 'DEFECT'}</Badge>
                        <span className="ltr-pin text-xs font-mono font-semibold text-fg">{f.ruleId}</span>
                        <span className="ltr-pin text-[11px] font-mono text-fg-dim">{f.clause}</span>
                      </div>
                      {f.fieldPath ? (
                        <span className="ltr-pin text-[10px] font-mono text-info">field: {f.fieldPath}</span>
                      ) : null}
                    </div>
                    <p className="text-xs text-fg-muted leading-relaxed">{f.message}</p>
                    {f.remediation ? (
                      <p className="text-[11px] text-fg-dim">Remediation: {f.remediation}</p>
                    ) : null}
                  </div>
                ))
              )}

              {/* Locked Teaser Defects Banner */}
              {Number(result?.locked_defects_count ?? 0) > 0 ? (
                <div className="p-3.5 rounded-md border border-border-strong bg-elevated/60 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Lock className="w-4 h-4 text-hold shrink-0" strokeWidth={1.5} />
                    <div>
                      <div className="text-xs font-semibold text-fg">
                        {String(result?.locked_defects_count)} Additional Defect(s) Locked in Teaser View
                      </div>
                      <div className="text-[11px] text-fg-muted">
                        Defect #1 shown free. Unlock full report, rebuttal matrix, and dispute draft.
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="xs" variant="secondary" onClick={triggerCheckoutPreview}>
                      <CreditCard className="w-3 h-3" strokeWidth={1.5} />
                      Unlock Preview (${unlockPrice})
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setContingencyOpen(true)}>
                      <Mail className="w-3 h-3" strokeWidth={1.5} />
                      Contingency Inquiry
                    </Button>
                  </div>
                </div>
              ) : null}

              {checkoutInfo ? (
                <div className="p-3 rounded-md border border-info/30 bg-info/10 text-xs space-y-1">
                  <div className="font-semibold text-info flex items-center gap-1.5">
                    <Unlock className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Stripe Checkout Response ({String(checkoutInfo.mode ?? 'sandbox-preview')})
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    {String(checkoutInfo.disclaimer ?? 'Sandbox preview — no real charge processed.')}
                  </p>
                  {typeof checkoutInfo.checkout_url === 'string' ? (
                    <a
                      href={checkoutInfo.checkout_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-info underline font-mono text-[11px]"
                    >
                      Proceed to Checkout Session
                    </a>
                  ) : null}
                </div>
              ) : null}

              {/* Shareable / Proof Links */}
              {result?.run_id ? (
                <div className="pt-2 border-t border-border flex flex-wrap items-center gap-2 text-[11px]">
                  <HashChip label="run_id" value={String(result.run_id)} />
                  {typeof result.policy_ir_hash === 'string' ? (
                    <HashChip label="ir" value={result.policy_ir_hash} />
                  ) : null}
                  {typeof result.leaf_hash === 'string' ? (
                    <HashChip label="leaf" value={result.leaf_hash} />
                  ) : null}
                  {typeof result.share_url === 'string' ? (
                    <a
                      href={resolveApiUrl(result.share_url)}
                      target="_blank"
                      rel="noreferrer"
                      className="ltr-pin inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border border-border bg-elevated text-info hover:underline font-mono text-[10px]"
                    >
                      <Share2 className="w-3 h-3" strokeWidth={1.5} />
                      {result.share_url}
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Card>

          {/* Dispute Draft Preview */}
          {disputeDraft ? (
            <Card>
              <CardHeader
                title="Generated Dispute Packet Draft"
                subtitle={t.notLegalAdvice}
                action={<Badge tone="hold">Factual Template</Badge>}
              />
              <div className="p-4">
                <CodeBlock
                  label={String(disputeDraft.subject ?? 'Dispute Draft')}
                  code={String(disputeDraft.body ?? JSON.stringify(disputeDraft, null, 2))}
                  maxHeight="280px"
                />
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      {/* Counterparty Rebuttal Matrix Drawer */}
      <Drawer
        open={rebuttalOpen}
        onClose={() => setRebuttalOpen(false)}
        title="Counterparty Rebuttal Matrix"
        subtitle={rebuttals?.disclaimer || 'Operational Checklist — Not Legal Advice'}
      >
        <div className="space-y-4">
          {(rebuttals?.entries ?? []).map((entry) => (
            <div key={entry.ruleId} className="border border-border rounded-md p-3.5 bg-bg space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">{entry.title}</span>
                <Badge tone="info">{entry.clause}</Badge>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase text-fg-dim mb-1">Likely Counter-Arguments</div>
                <ul className="list-disc ps-4 space-y-1 text-xs text-fg-muted">
                  {entry.likelyCounterArguments.map((arg, i) => (
                    <li key={i}>{arg}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase text-fg-dim mb-1">Counter-Evidence Checklist</div>
                <ul className="list-disc ps-4 space-y-1 text-xs text-fg-muted">
                  {entry.counterEvidenceChecklist.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
              <div className="text-[11px] text-hold border-t border-border pt-2">{entry.escalationNote}</div>
            </div>
          ))}
        </div>
      </Drawer>

      {/* Contingency Recovery Lead Modal */}
      <Modal
        open={contingencyOpen}
        onClose={() => setContingencyOpen(false)}
        title="Contingency Recovery Intake"
        subtitle="Submits to POST /v1/leads/contingency (verification & drafting intake — not legal representation)"
      >
        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-fg-muted mb-1">Work Email</label>
            <input
              type="email"
              value={leadForm.email}
              onChange={(e) => setLeadForm((s) => ({ ...s, email: e.target.value }))}
              placeholder="ops@company.example"
              className="w-full px-3 py-1.5 text-xs rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-fg-muted mb-1">Company</label>
              <input
                type="text"
                value={leadForm.company}
                onChange={(e) => setLeadForm((s) => ({ ...s, company: e.target.value }))}
                placeholder="Acme Logistics LLC"
                className="w-full px-3 py-1.5 text-xs rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-fg-muted mb-1">Estimated Exposure (USD)</label>
              <input
                type="number"
                value={leadForm.exposure_usd}
                onChange={(e) => setLeadForm((s) => ({ ...s, exposure_usd: e.target.value }))}
                className="ltr-pin w-full px-3 py-1.5 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-fg-muted mb-1">Notes</label>
            <textarea
              rows={3}
              value={leadForm.notes}
              onChange={(e) => setLeadForm((s) => ({ ...s, notes: e.target.value }))}
              placeholder="Carrier, B/L reference, and approximate invoice volume..."
              className="w-full px-3 py-1.5 text-xs rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
            />
          </div>
          {leadErr ? <p className="text-xs text-block">{leadErr}</p> : null}
          {leadResult ? (
            <div className="p-2.5 rounded border border-pass/30 bg-pass/10 text-pass text-xs">
              Intake recorded: <span className="ltr-pin font-mono">{String(leadResult.lead_id ?? '')}</span> (persisted: {String(leadResult.persisted)})
            </div>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="xs" onClick={() => setContingencyOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="xs" onClick={submitContingencyLead}>
              Submit Intake
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
