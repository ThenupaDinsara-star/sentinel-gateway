import React, { useState } from 'react';
import {
  FileUp,
  Play,
  Printer,
  Download,
  Lock,
  Unlock,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Share2,
  Check,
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
  Disclosure,
  Drawer,
  HashChip,
  Modal,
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
  const [hoverRuleId, setHoverRuleId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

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
    setCopiedShare(false);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payloadText) as Record<string, unknown>;
    } catch {
      setError('Invalid JSON payload. Paste valid JSON or drop a .json file.');
      return;
    }

    setLoading(true);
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

    const endpoint = autoCorridor
      ? '/v1/clear/auto'
      : mode === 'teaser' && packId === 'fmc541'
        ? '/v1/scan/fmc541'
        : '/v1/clear';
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

  const copyShareLink = () => {
    const sharePath = typeof result?.share_url === 'string' ? result.share_url : null;
    if (!sharePath) return;
    const abs = resolveApiUrl(sharePath);
    const finalUrl = abs.startsWith('http') ? abs : `${window.location.origin}${abs}`;
    navigator.clipboard?.writeText(finalUrl).catch(() => {});
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 1800);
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
  const elapsedDays = Number(clocks?.issuance_days_elapsed ?? 0);
  const clockPct = Math.min(100, Math.max(0, (elapsedDays / 30) * 100));
  const issuanceOverdue = clocks?.issuance_overdue === true || elapsedDays > 30;
  const counterVerify = (result?.counter_verify ?? null) as Record<string, unknown> | null;
  const rebuttals = (result?.rebuttals ?? null) as { disclaimer?: string; entries?: RebuttalEntry[] } | null;
  const disputeDraft = (result?.dispute_draft ?? null) as Record<string, unknown> | null;
  const penaltyRisk = (validateExtra?.penalty_risk ?? null) as Record<string, unknown> | null;
  const mandateScope = (validateExtra?.mandate_scope ?? null) as Record<string, unknown> | null;

  const matchedRebuttal =
    hoverRuleId && rebuttals?.entries
      ? rebuttals.entries.find((e) => e.ruleId === hoverRuleId) ?? null
      : null;

  const fmcSections = ['541.6(a)', '541.6(b)', '541.6(c)', '541.6(d)', '541.6(e)'];
  const getSectionStatus = (sec: string) => {
    if (!result || result.pack_id !== 'fmc541') return 'pending';
    const hit = findings.some((f) => (f.clause || f.ruleId || '').toLowerCase().includes(sec.toLowerCase()));
    return hit ? 'fail' : 'pass';
  };

  const renderHighlightedJson = () => {
    const lines = payloadText.split('\n');
    return (
      <div className="ltr-pin font-mono text-[11px] leading-relaxed bg-bg border border-border rounded-md p-3 max-h-[260px] overflow-auto">
        {lines.map((line, i) => {
          const isMatched =
            hoverField &&
            line.toLowerCase().includes(`"${hoverField.toLowerCase().split('.').pop()}"`);
          return (
            <div
              key={i}
              className={`px-1.5 rounded-sm ${isMatched ? 'bg-block/15 text-fg border-s-2 border-block' : 'text-fg-muted'}`}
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
    <div className="space-y-6">
      {/* Pack Switcher & Clearing Mode */}
      <Card className="no-print">
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Scale className="w-4 h-4 text-fg-dim me-1" strokeWidth={1.5} />
            {(Object.keys(PACK_PRESETS) as PackId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => switchPack(id)}
                className={`ease-sentinel px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  packId === id
                    ? 'bg-elevated text-fg shadow-card border border-border-strong'
                    : 'bg-transparent text-fg-muted hover:text-fg hover:bg-elevated/50 border border-transparent'
                }`}
              >
                {PACK_PRESETS[id].label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoCorridor((v) => !v)}
              className={`ease-sentinel px-2.5 py-1.5 text-[11px] font-medium rounded-full transition-colors ${
                autoCorridor
                  ? 'bg-info/15 text-info'
                  : 'bg-elevated text-fg-muted hover:text-fg'
              }`}
            >
              Auto-Detect Corridor: {autoCorridor ? 'On' : 'Off'}
            </button>

            <div className="inline-flex p-0.5 rounded-md bg-elevated" role="group" aria-label="Report mode">
              <button
                type="button"
                onClick={() => setMode('teaser')}
                className={`ease-sentinel px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                  mode === 'teaser' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                }`}
              >
                Teaser
              </button>
              <button
                type="button"
                onClick={() => setMode('full')}
                className={`ease-sentinel px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                  mode === 'full' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                }`}
              >
                Full Report
              </button>
            </div>
          </div>
        </div>

        {packId === 'fmc541' || packId === 'pint-ae' ? (
          <div className="px-5 py-2.5 border-t border-border flex flex-wrap items-center gap-2 text-[11px] text-fg-dim">
            <span>Synthetic fixtures:</span>
            {packId === 'fmc541' ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_FMC541_VOIDABLE, null, 2))}>
                  Voidable $24,200
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_FMC541_PASS, null, 2))}>
                  Compliant sample
                </Button>
              </>
            ) : null}
            {packId === 'pint-ae' ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_PINT_AE_VALID, null, 2))}>
                  Valid PINT AE
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_PINT_AE_INVALID, null, 2))}>
                  Invalid TRN + timezone
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* High-Gravity Verdict & Exposure Summary Header */}
      <Card hero className="overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <div className="p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verdict ? verdictTone(verdict) : 'neutral'} mono>
                  {verdict || 'Ready for Scan'}
                </Badge>
                {roiMultiple > 0 && result ? (
                  <Badge tone="pass">ROI {roiMultiple.toFixed(1)}x</Badge>
                ) : null}
                {counterVerify?.ran ? (
                  <Badge tone="pass">
                    <ShieldCheck className="w-3 h-3" strokeWidth={1.75} />
                    Counter-Verified
                  </Badge>
                ) : null}
                <span className="text-[11px] text-fg-dim">{PACK_PRESETS[packId].authority}</span>
              </div>

              <div className="flex flex-wrap items-baseline gap-3">
                <div className="text-3xl md:text-[34px] font-semibold tracking-[-0.03em] tabular-nums text-fg leading-none">
                  {result
                    ? `${String(result.currency ?? PACK_PRESETS[packId].currency)} ${totalUnenforceable.toLocaleString()}`
                    : `${PACK_PRESETS[packId].currency} --`}
                </div>
                <span className="text-xs text-fg-dim">{t.unenforceableUsd}</span>
              </div>

              <p className="text-xs text-fg-muted max-w-2xl leading-relaxed">
                {!result
                  ? 'Evaluate the loaded synthetic invoice or drop a JSON file below to compute unenforceable exposure, statutory deadlines, and a factual dispute draft.'
                  : killSwitchTriggered
                    ? t.killSwitchDesc
                    : result.voidable
                      ? `Identified ${findings.length} finding(s) rendering charges potentially voidable under 46 CFR § 541.5. Unlock tier reference: $${unlockPrice} USD.`
                      : `Evaluated ${findings.length} finding(s) under ${PACK_PRESETS[packId].label}. Factual draft only — not legal advice.`}
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              {result?.run_id ? (
                <>
                  <a
                    href={resolveApiUrl(`/v1/runs/${String(result.run_id)}/certificate.html`)}
                    download={`sentinel-cert-${String(result.run_id)}.html`}
                    className="ease-sentinel inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-fg text-bg hover:opacity-90 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                    {t.downloadCert}
                  </a>
                  <Button size="sm" variant="secondary" onClick={() => window.print()}>
                    <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                    {t.printPacket}
                  </Button>
                  {typeof result.share_url === 'string' ? (
                    <Button size="sm" variant="secondary" onClick={copyShareLink}>
                      {copiedShare ? (
                        <Check className="w-3.5 h-3.5 text-pass" strokeWidth={1.75} />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                      {copiedShare ? 'Link Copied' : 'Copy Counterparty Link'}
                    </Button>
                  ) : null}
                </>
              ) : (
                <Button variant="emerald" size="sm" onClick={runScan} disabled={loading}>
                  <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {loading ? 'Auditing...' : t.runScan}
                </Button>
              )}
            </div>
          </div>

          {/* § 541.6(a)-(e) Dot Strip + § 541.7 / § 541.8 Visual Clock Bar */}
          {packId === 'fmc541' ? (
            <div className="pt-4 border-t border-border grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-6 space-y-2">
                <div className="text-[11px] font-medium text-fg-dim">
                  Mandatory elements · 46 CFR § 541.6(a)–(e)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {fmcSections.map((sec) => {
                    const st = getSectionStatus(sec);
                    return (
                      <div
                        key={sec}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono ${
                          st === 'pass'
                            ? 'bg-pass/10 text-pass'
                            : st === 'fail'
                              ? 'bg-block/10 text-block'
                              : 'bg-elevated text-fg-dim'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            st === 'pass' ? 'bg-pass' : st === 'fail' ? 'bg-block' : 'bg-fg-dim/50'
                          }`}
                        />
                        <span className="ltr-pin">{sec}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-6 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-fg-dim">
                    <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                    § 541.7 statutory 30-day issuance window
                  </span>
                  <span className={`ltr-pin font-mono tabular-nums font-medium ${clocks ? (issuanceOverdue ? 'text-block' : 'text-pass') : 'text-fg-dim'}`}>
                    {clocks ? `${elapsedDays} / 30 days${issuanceOverdue ? ' · Overdue' : ''}` : 'Pending scan'}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-elevated overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      !clocks ? 'bg-fg-dim/25' : issuanceOverdue ? 'bg-block' : 'bg-pass'
                    }`}
                    style={{ width: clocks ? `${clockPct}%` : '0%' }}
                  />
                </div>
                {clocks ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-fg-dim">
                    <span className="ltr-pin">§ 541.8 request deadline: {String(clocks.request_deadline ?? '--')}</span>
                    <span className="ltr-pin">response: {String(clocks.response_deadline ?? '--')}</span>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* Main Split: Intake <-> Findings & Rebuttal */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Input & Confidence Override */}
        <div className="xl:col-span-5 space-y-5 no-print">
          <Card>
            <CardHeader
              title="Invoice or bundle intake"
              subtitle="Drop a JSON file or edit payload directly"
              icon={<FileUp className="w-4 h-4" strokeWidth={1.5} />}
              action={
                <Button variant="emerald" size="xs" onClick={runScan} disabled={loading}>
                  <Play className="w-3 h-3" strokeWidth={1.75} />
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
              className={`p-5 space-y-4 transition-colors ${dragOver ? 'bg-pass/5' : ''}`}
            >
              <div className="flex items-center justify-between text-xs text-fg-muted">
                <span>Drag-and-drop JSON payload</span>
                <label className="cursor-pointer text-info hover:underline font-medium">
                  Browse
                  <input type="file" accept=".json,.txt" onChange={handleFileInput} className="hidden" />
                </label>
              </div>

              <textarea
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
                rows={11}
                spellCheck={false}
                className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
              />

              {/* Confidence Override Slider */}
              <div className="p-3.5 rounded-md bg-elevated/70 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fg">
                    Extraction confidence simulation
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
                  aria-label="Extraction confidence override"
                  className="w-full accent-pass"
                />
                <div className="flex justify-between text-[10px] font-mono text-fg-dim">
                  <span>0.50 (Hold)</span>
                  <span className="text-hold">0.88 Guardrail</span>
                  <span>1.00 (Pass)</span>
                </div>
              </div>

              {error ? (
                <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  <span>{error}</span>
                </div>
              ) : null}
            </div>
          </Card>

          {hoverField ? (
            <Card>
              <CardHeader title={`Synchronized field basis · ${hoverField}`} />
              <div className="p-4">{renderHighlightedJson()}</div>
            </Card>
          ) : null}
        </div>

        {/* Right: Findings, Penalty Risk, Draft, Rebuttal */}
        <div className="xl:col-span-7 space-y-5">
          {killSwitchTriggered ? (
            <div className="print-card px-5 py-4 rounded-lg border border-hold/35 bg-hold/10 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-hold shrink-0 mt-0.5" strokeWidth={1.6} />
              <div className="space-y-2">
                <div className="text-xs font-semibold text-hold">{t.killSwitchTitle}</div>
                <p className="text-xs text-fg-muted leading-relaxed">{t.killSwitchDesc}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge tone="hold" mono>HUMAN_REVIEW_REQUIRED</Badge>
                  <Badge tone="neutral" mono>ubl_xml: null</Badge>
                  <HashChip label="sha256" value={String(result?.sha256_manifest ?? '')} />
                </div>
              </div>
            </div>
          ) : null}

          {penaltyRisk || mandateScope ? (
            <Card>
              <CardHeader
                title={t.penaltyExposureTitle}
                subtitle={t.penaltyDisclaimer}
                action={
                  mandateScope ? (
                    <Badge tone="info" mono>MD 197/2026 · {String(mandateScope.phase ?? 'IN_SCOPE')}</Badge>
                  ) : null
                }
              />
              <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Est. total AED</div>
                  <div className="text-base font-semibold tabular-nums text-block mt-1">
                    AED {Number(penaltyRisk?.estimate_total_aed ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Missing ASP</div>
                  <div className="font-mono tabular-nums text-fg mt-1.5">
                    AED {Number(penaltyRisk?.missing_asp_exposure_aed ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Rejected docs</div>
                  <div className="font-mono tabular-nums text-fg mt-1.5">
                    AED {Number(penaltyRisk?.rejected_documents_exposure_aed ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Go-live date</div>
                  <div className="ltr-pin font-mono text-fg mt-1.5">
                    {String(mandateScope?.go_live_date ?? '--')}
                  </div>
                </div>
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Detected statutory defects"
              subtitle="Hover any finding to synchronize field basis and matching rebuttal checklist"
              action={
                rebuttals && Array.isArray(rebuttals.entries) && rebuttals.entries.length > 0 ? (
                  <Button size="xs" variant="secondary" onClick={() => setRebuttalOpen(true)}>
                    Rebuttal Matrix ({rebuttals.entries.length})
                  </Button>
                ) : null
              }
            />
            <div className="p-5 space-y-3">
              {!result ? (
                <p className="text-xs text-fg-dim text-center py-8">
                  Click <strong className="text-fg">{t.runScan}</strong> to evaluate against live edge rules.
                </p>
              ) : findings.length === 0 ? (
                <div className="px-4 py-3.5 rounded-md bg-pass/10 text-pass text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                  <span>No deterministic defects flagged under this policy pack.</span>
                </div>
              ) : (
                findings.map((f, idx) => {
                  const active = hoverRuleId === f.ruleId;
                  return (
                    <div
                      key={idx}
                      onMouseEnter={() => {
                        setHoverField(f.fieldPath ?? null);
                        setHoverRuleId(f.ruleId ?? null);
                      }}
                      onMouseLeave={() => {
                        setHoverField(null);
                        setHoverRuleId(null);
                      }}
                      className={`ease-sentinel p-4 rounded-md transition-colors space-y-1.5 ${
                        active ? 'bg-subtle' : 'bg-elevated/60 hover:bg-elevated'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={verdictTone(f.severity || f.verdict)} mono>
                            {f.severity || 'DEFECT'}
                          </Badge>
                          <span className="ltr-pin text-xs font-mono font-semibold text-fg">{f.ruleId}</span>
                          <span className="ltr-pin text-[11px] font-mono text-fg-dim">{f.clause}</span>
                        </div>
                        {f.fieldPath ? (
                          <span className="ltr-pin text-[11px] font-mono text-info">{f.fieldPath}</span>
                        ) : null}
                      </div>
                      <p className="text-xs text-fg leading-relaxed">{f.message}</p>
                      {f.remediation ? (
                        <p className="text-[11px] text-fg-muted">Remediation: {f.remediation}</p>
                      ) : null}
                    </div>
                  );
                })
              )}

              {matchedRebuttal ? (
                <div className="p-3.5 rounded-md bg-info/10 border border-info/25 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-info">
                      Synchronized rebuttal checklist · {matchedRebuttal.clause}
                    </span>
                    <span className="text-[10px] text-fg-dim">Not legal advice</span>
                  </div>
                  <ul className="list-disc ps-4 space-y-0.5 text-[11px] text-fg-muted">
                    {matchedRebuttal.counterEvidenceChecklist.slice(0, 3).map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {Number(result?.locked_defects_count ?? 0) > 0 ? (
                <div className="p-4 rounded-md bg-elevated flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Lock className="w-4 h-4 text-hold shrink-0" strokeWidth={1.6} />
                    <div>
                      <div className="text-xs font-semibold text-fg">
                        {String(result?.locked_defects_count)} additional defect(s) in teaser view
                      </div>
                      <div className="text-[11px] text-fg-muted">
                        Defect #1 shown free. Unlock full report, rebuttal matrix, and dispute draft.
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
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
                <div className="p-3.5 rounded-md bg-info/10 text-xs space-y-1">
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
            </div>

            {result?.run_id ? (
              <Disclosure label="Forensic Trace & Proof Hashes">
                <div className="flex flex-wrap items-center gap-2">
                  <HashChip label="run_id" value={String(result.run_id)} />
                  {typeof result.policy_ir_hash === 'string' ? (
                    <HashChip label="ir" value={result.policy_ir_hash} />
                  ) : null}
                  {typeof result.leaf_hash === 'string' ? (
                    <HashChip label="leaf" value={result.leaf_hash} />
                  ) : null}
                  {counterVerify ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-fg-muted ms-auto">
                      <XCircle className="w-3 h-3 text-fg-dim" strokeWidth={1.5} />
                      Disproved: {Array.isArray(counterVerify.disproved_defects) ? counterVerify.disproved_defects.length : 0}
                    </span>
                  ) : null}
                </div>
              </Disclosure>
            ) : null}
          </Card>

          {disputeDraft ? (
            <Card>
              <CardHeader
                title="Generated factual dispute draft"
                subtitle={t.notLegalAdvice}
                action={<Badge tone="hold">Factual Template</Badge>}
              />
              <div className="p-5">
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
            <div key={entry.ruleId} className="rounded-lg p-4 bg-elevated/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-fg">{entry.title}</span>
                <Badge tone="info" mono>{entry.clause}</Badge>
              </div>
              <div>
                <div className="text-[11px] font-medium text-fg-dim mb-1.5">Likely counter-arguments</div>
                <ul className="list-disc ps-4 space-y-1 text-xs text-fg-muted">
                  {entry.likelyCounterArguments.map((arg, i) => (
                    <li key={i}>{arg}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-[11px] font-medium text-fg-dim mb-1.5">Counter-evidence checklist</div>
                <ul className="list-disc ps-4 space-y-1 text-xs text-fg-muted">
                  {entry.counterEvidenceChecklist.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
              <div className="text-[11px] text-hold border-t border-border pt-2.5">{entry.escalationNote}</div>
            </div>
          ))}
        </div>
      </Drawer>

      {/* Contingency Recovery Lead Modal */}
      <Modal
        open={contingencyOpen}
        onClose={() => setContingencyOpen(false)}
        title="Contingency Recovery Intake"
        subtitle="Verification and factual drafting intake — not legal representation"
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-fg-muted mb-1">Work email</label>
            <input
              type="email"
              value={leadForm.email}
              onChange={(e) => setLeadForm((s) => ({ ...s, email: e.target.value }))}
              placeholder="ops@company.example"
              className="w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-fg-muted mb-1">Company</label>
              <input
                type="text"
                value={leadForm.company}
                onChange={(e) => setLeadForm((s) => ({ ...s, company: e.target.value }))}
                placeholder="Acme Logistics LLC"
                className="w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-fg-muted mb-1">Estimated exposure (USD)</label>
              <input
                type="number"
                value={leadForm.exposure_usd}
                onChange={(e) => setLeadForm((s) => ({ ...s, exposure_usd: e.target.value }))}
                className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-fg-muted mb-1">Notes</label>
            <textarea
              rows={3}
              value={leadForm.notes}
              onChange={(e) => setLeadForm((s) => ({ ...s, notes: e.target.value }))}
              placeholder="Carrier, B/L reference, and approximate invoice volume..."
              className="w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
            />
          </div>
          {leadErr ? <p className="text-xs text-block">{leadErr}</p> : null}
          {leadResult ? (
            <div className="p-3 rounded-md bg-pass/10 text-pass text-xs">
              Intake recorded: <span className="ltr-pin font-mono">{String(leadResult.lead_id ?? '')}</span> (persisted: {String(leadResult.persisted)})
            </div>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setContingencyOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={submitContingencyLead}>
              Submit Intake
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
