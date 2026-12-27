import React, { useState, Suspense, lazy } from 'react';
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
  Plus,
  BookmarkPlus,
  FileWarning,
} from 'lucide-react';
import { APP_VERSION } from '../config/version';
import { postJson, resolveApiUrl, safeHref } from '../lib/api';
import {
  PACK_PRESETS,
  SYNTHETIC_FMC541_PASS,
  SYNTHETIC_FMC541_VOIDABLE,
  SYNTHETIC_PINT_AE_INVALID,
  SYNTHETIC_PINT_AE_VALID,
  type PackId,
} from '../lib/presets';
import { I18N, Ltr, Money, formatAed, formatNumber, formatUsd, type Locale } from '../i18n/index';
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

const BundleAuditModal = lazy(() =>
  import('../components/BundleAuditModal').then((m) => ({ default: m.BundleAuditModal }))
);
const DisputePacketDrawer = lazy(() =>
  import('../components/DisputePacketDrawer').then((m) => ({ default: m.DisputePacketDrawer }))
);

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
  const ar = locale === 'ar';
  const t = I18N[locale];
  const dict = t.t;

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
  const [bundleOpen, setBundleOpen] = useState(false);
  const [disputeCaseId, setDisputeCaseId] = useState<string | null>(null);
  const [savingCase, setSavingCase] = useState(false);
  const [savedCaseId, setSavedCaseId] = useState<string | null>(null);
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
    setSavedCaseId(null);
  };

  const handleSaveToCases = async () => {
    if (!result) return;
    setSavingCase(true);
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(payloadText) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    const invNum = String(parsed.invoice_number ?? parsed.invoiceNumber ?? result.run_id ?? packId);
    const res = await postJson<{ case?: { case_id?: string } }>('/v1/cases', {
      run_id: typeof result.run_id === 'string' ? result.run_id : undefined,
      invoice_number: invNum,
      pack_id: String(result.pack_id ?? packId),
      verdict: String(result.verdict ?? result.status ?? 'FAIL'),
      currency: String(result.currency ?? PACK_PRESETS[packId].currency),
      exposure_amount: Number(result.total_unenforceable_usd ?? result.total_exposure ?? 0),
      counterparty: String(parsed.issuer_name ?? parsed.sellerName ?? '') || undefined,
      bol_number: typeof parsed.bol_number === 'string' ? parsed.bol_number : undefined,
      container_number: typeof parsed.container_number === 'string' ? parsed.container_number : undefined,
      case_source: 'live',
      findings: findings.map((f) => ({
        ruleId: f.ruleId || 'RULE',
        clause: f.clause || '',
        severity: f.severity || 'HIGH',
        message: f.message || '',
        remediation: f.remediation,
      })),
    });
    setSavingCase(false);
    if (res.data?.case?.case_id) {
      setSavedCaseId(res.data.case.case_id);
    }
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
      setError(ar ? 'حمولة JSON غير صالحة. الصق JSON صحيحاً أو أسقط ملف .json.' : 'Invalid JSON payload. Paste valid JSON or drop a .json file.');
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
    const valid = safeHref(sharePath);
    if (!valid) return;
    const abs = resolveApiUrl(valid);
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
  const currency = String(result?.currency ?? PACK_PRESETS[packId].currency);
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
  const ublXml =
    typeof result?.ubl_xml === 'string'
      ? result.ubl_xml
      : typeof validateExtra?.ubl_xml === 'string'
        ? validateExtra.ubl_xml
        : null;

  const certHref = result?.run_id
    ? safeHref(resolveApiUrl(`/v1/runs/${encodeURIComponent(String(result.run_id))}/certificate.html`))
    : null;
  const checkoutHref =
    typeof checkoutInfo?.checkout_url === 'string' ? safeHref(checkoutInfo.checkout_url) : null;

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
    <div className="space-y-5">
      {/* Pack Switcher & Clearing Mode */}
      <Card className="no-print">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Scale className="w-4 h-4 text-fg-dim me-1 shrink-0" strokeWidth={1.5} />
            {(Object.keys(PACK_PRESETS) as PackId[]).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => switchPack(id)}
                className={`ease-sentinel px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                  packId === id
                    ? 'bg-elevated text-fg border-border-strong'
                    : 'bg-transparent text-fg-muted hover:text-fg hover:bg-elevated/50 border-transparent'
                }`}
              >
                <Ltr>{PACK_PRESETS[id].label}</Ltr>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="secondary" onClick={() => setBundleOpen(true)}>
              <Plus className="w-3.5 h-3.5" strokeWidth={1.7} />
              {dict.auditRealBundle}
            </Button>
            <button
              type="button"
              onClick={() => setAutoCorridor((v) => !v)}
              className={`ease-sentinel px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                autoCorridor
                  ? 'bg-info/15 border-info/30 text-info-ink'
                  : 'bg-elevated border-border text-fg-muted hover:text-fg'
              }`}
            >
              {ar ? 'الكشف التلقائي' : 'Auto-Detect'}: {autoCorridor ? (ar ? 'مفعّل' : 'On') : ar ? 'متوقف' : 'Off'}
            </button>

            <div className="inline-flex p-0.5 rounded-md bg-elevated border border-border" role="group" aria-label="Report mode">
              <button
                type="button"
                onClick={() => setMode('teaser')}
                className={`ease-sentinel px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'teaser' ? 'bg-surface text-fg' : 'text-fg-dim hover:text-fg'
                }`}
              >
                {ar ? 'مختصر' : 'Teaser'}
              </button>
              <button
                type="button"
                onClick={() => setMode('full')}
                className={`ease-sentinel px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  mode === 'full' ? 'bg-surface text-fg' : 'text-fg-dim hover:text-fg'
                }`}
              >
                {ar ? 'تقرير كامل' : 'Full Report'}
              </button>
            </div>
          </div>
        </div>

        {packId === 'fmc541' || packId === 'pint-ae' ? (
          <div className="px-4 py-2 border-t border-border flex flex-wrap items-center gap-2 text-[11px] text-fg-dim">
            <span>{dict.sampleTag}:</span>
            {packId === 'fmc541' ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_FMC541_VOIDABLE, null, 2))}>
                  {dict.presetDefect} (<Ltr>{formatUsd(24200, locale)}</Ltr>)
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_FMC541_PASS, null, 2))}>
                  {dict.presetValid}
                </Button>
              </>
            ) : null}
            {packId === 'pint-ae' ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_PINT_AE_VALID, null, 2))}>
                  {dict.presetValid}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPayloadText(JSON.stringify(SYNTHETIC_PINT_AE_INVALID, null, 2))}>
                  {dict.presetDefect} (<Ltr>TRN / TZ</Ltr>)
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* High-Gravity Verdict & Exposure Header */}
      <Card hero className="overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verdict ? verdictTone(verdict) : 'neutral'} mono>
                  <Ltr>{verdict || dict.readyForAudit}</Ltr>
                </Badge>
                {roiMultiple > 0 && result ? (
                  <Badge tone="pass" mono>
                    <Ltr>ROI {formatNumber(roiMultiple, locale, 1)}x</Ltr>
                  </Badge>
                ) : null}
                {counterVerify?.ran ? (
                  <Badge tone="pass">
                    <ShieldCheck className="w-3 h-3" strokeWidth={1.75} />
                    {dict.counterVerified}
                  </Badge>
                ) : null}
                <Ltr className="text-[11px] text-fg-dim">{PACK_PRESETS[packId].authority}</Ltr>
                <Ltr className="text-[10.5px] font-mono text-fg-dim">{APP_VERSION}</Ltr>
              </div>

              <div className="flex flex-wrap items-baseline gap-2.5">
                <div className="text-[28px] sm:text-[32px] font-semibold tracking-[-0.03em] text-fg leading-none">
                  {result ? (
                    <Money amount={totalUnenforceable} currency={currency} />
                  ) : (
                    <Ltr className="font-mono text-fg-dim">{currency} --</Ltr>
                  )}
                </div>
                <span className="text-[13px] text-fg-dim">{dict.unenforceableUsd}</span>
              </div>

              <p className="text-[13.5px] text-fg-muted max-w-2xl leading-relaxed">
                {!result
                  ? ar
                    ? 'افحص الفاتورة المحمّلة أو أسقط ملف JSON لحساب التعرض والمواعيد النظامية ومسودة النزاع.'
                    : 'Evaluate the loaded invoice or drop a JSON file below to compute unenforceable exposure, statutory clocks, and a factual dispute draft.'
                  : killSwitchTriggered
                    ? dict.killSwitchDesc
                    : result.voidable
                      ? ar
                        ? `تم توثيق ${findings.length} مخالفة تجعل الرسوم قابلة للإبطال المحتمل بموجب 46 CFR § 541.5.`
                        : `Identified ${findings.length} finding(s) rendering charges potentially voidable under 46 CFR § 541.5.`
                      : dict.disclaimerBanner}
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
              {result?.run_id ? (
                <>
                  {certHref ? (
                    <a
                      href={certHref}
                      download={`sentinel-cert-${String(result.run_id)}.html`}
                      className="ease-sentinel inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium rounded-md bg-fg text-bg hover:opacity-90 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                      {dict.offlineCertBtn}
                    </a>
                  ) : null}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleSaveToCases()}
                    disabled={savingCase || Boolean(savedCaseId)}
                  >
                    {savedCaseId ? <Check className="w-3.5 h-3.5 text-pass-ink" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                    {savedCaseId ? dict.savedToCases : dict.saveToCasesBtn}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setDisputeCaseId(savedCaseId || String(result.run_id))}
                  >
                    <FileWarning className="w-3.5 h-3.5" strokeWidth={1.6} />
                    {dict.disputePacketBtn}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => window.print()}>
                    <Printer className="w-3.5 h-3.5" strokeWidth={1.6} />
                    {dict.printPacket}
                  </Button>
                  {typeof result.share_url === 'string' && safeHref(result.share_url) ? (
                    <Button size="sm" variant="ghost" onClick={copyShareLink}>
                      {copiedShare ? (
                        <Check className="w-3.5 h-3.5 text-pass-ink" strokeWidth={1.75} />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                      {copiedShare ? dict.linkCopied : dict.shareLinkBtn}
                    </Button>
                  ) : null}
                </>
              ) : (
                <Button variant="emerald" size="sm" onClick={runScan} disabled={loading}>
                  <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {loading ? dict.scanning : dict.runScan}
                </Button>
              )}
            </div>
          </div>

          {/* § 541.6(a)-(e) Dot Strip + § 541.7 / § 541.8 Visual Clock Bar */}
          {packId === 'fmc541' ? (
            <div className="pt-4 border-t border-border grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-6 space-y-2">
                <div className="text-[11px] font-medium text-fg-dim">
                  {ar ? 'العناصر الإلزامية · 46 CFR § 541.6(a)–(e)' : 'Mandatory elements · 46 CFR § 541.6(a)–(e)'}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {fmcSections.map((sec) => {
                    const st = getSectionStatus(sec);
                    return (
                      <div
                        key={sec}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono ${
                          st === 'pass'
                            ? 'bg-pass/10 text-pass-ink'
                            : st === 'fail'
                              ? 'bg-block/10 text-block-ink'
                              : 'bg-elevated text-fg-dim'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            st === 'pass' ? 'bg-pass' : st === 'fail' ? 'bg-block' : 'bg-fg-dim/50'
                          }`}
                        />
                        <Ltr>{sec}</Ltr>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-6 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-fg-dim">
                    <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                    <Ltr>§ 541.7</Ltr> · {dict.docClockLabel}
                  </span>
                  <Ltr
                    className={`font-mono tabular-nums font-medium ${
                      clocks ? (issuanceOverdue ? 'text-block-ink' : 'text-pass-ink') : 'text-fg-dim'
                    }`}
                  >
                    {clocks ? `${elapsedDays} / 30d${issuanceOverdue ? ' · Overdue' : ''}` : '-- / 30d'}
                  </Ltr>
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
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-fg-dim">
                    <Ltr>§ 541.8 request: {String(clocks.request_deadline ?? '--')}</Ltr>
                    <Ltr>response: {String(clocks.response_deadline ?? '--')}</Ltr>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* Main Split: Intake <-> Findings & Rebuttal */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Input & Confidence Override */}
        <div className="xl:col-span-5 space-y-4 no-print">
          <Card>
            <CardHeader
              title={ar ? 'إدخال الفاتورة أو الحزمة' : 'Invoice or Bundle Intake'}
              subtitle={dict.intakeDropTitle}
              icon={<FileUp className="w-4 h-4" strokeWidth={1.5} />}
              action={
                <Button variant="emerald" size="xs" onClick={runScan} disabled={loading}>
                  <Play className="w-3 h-3" strokeWidth={1.75} />
                  {loading ? dict.scanning : dict.runScan}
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
              className={`p-4 space-y-3.5 transition-colors ${dragOver ? 'bg-pass/5' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
                <span>{ar ? 'اسحب وأفلت ملف JSON' : 'Drag-and-drop JSON payload'}</span>
                <label className="cursor-pointer text-info-ink hover:underline font-medium">
                  {dict.browseFile}
                  <input type="file" accept=".json,.txt" onChange={handleFileInput} className="hidden" />
                </label>
              </div>

              <textarea
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
                rows={11}
                spellCheck={false}
                className="ltr-pin w-full px-3 py-2.5 text-[11px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
              />

              {/* Confidence Override Slider */}
              <div className="p-3.5 rounded-md bg-elevated border border-border space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-fg">{dict.minConfidence}</span>
                  <Ltr
                    className={`font-mono font-semibold tabular-nums ${
                      confidenceOverride < 0.88 ? 'text-hold-ink' : 'text-pass-ink'
                    }`}
                  >
                    C = {confidenceOverride.toFixed(2)}
                  </Ltr>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={1.0}
                  step={0.01}
                  value={confidenceOverride}
                  onChange={(e) => setConfidenceOverride(Number(e.target.value))}
                  aria-label={dict.minConfidence}
                  className="w-full accent-pass"
                />
                <div className="flex justify-between text-[10.5px] font-mono text-fg-dim">
                  <Ltr>0.50 (Hold)</Ltr>
                  <Ltr className="text-hold-ink">0.88</Ltr>
                  <Ltr>1.00 (Pass)</Ltr>
                </div>
              </div>

              {error ? (
                <div className="px-3.5 py-2.5 rounded-md bg-block/10 border border-block/25 text-block-ink text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  <span className="break-words">{error}</span>
                </div>
              ) : null}
            </div>
          </Card>

          {hoverField ? (
            <Card>
              <CardHeader
                title={
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span>{ar ? 'أساس الحقل المتزامن:' : 'Synchronized field basis:'}</span>
                    <Ltr className="font-mono text-info-ink">{hoverField}</Ltr>
                  </span>
                }
              />
              <div className="p-4">{renderHighlightedJson()}</div>
            </Card>
          ) : null}
        </div>

        {/* Right: Findings, Penalty Risk, Draft, Rebuttal, XML Disclosure */}
        <div className="xl:col-span-7 space-y-4">
          {killSwitchTriggered ? (
            <div className="print-card px-4 py-3.5 rounded-lg border border-hold/35 bg-hold/10 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-hold-ink shrink-0 mt-0.5" strokeWidth={1.6} />
              <div className="space-y-2 min-w-0">
                <div className="text-xs font-semibold text-hold-ink">{dict.killSwitchTitle}</div>
                <p className="text-xs text-fg-muted leading-relaxed">{dict.killSwitchDesc}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge tone="hold" mono><Ltr>HUMAN_REVIEW_REQUIRED</Ltr></Badge>
                  <Badge tone="neutral" mono><Ltr>ubl_xml: null</Ltr></Badge>
                  <HashChip label="sha256" value={String(result?.sha256_manifest ?? '')} />
                </div>
              </div>
            </div>
          ) : null}

          {penaltyRisk || mandateScope ? (
            <Card>
              <CardHeader
                title={dict.penaltyExposureTitle}
                subtitle={dict.penaltyDisclaimer}
                action={
                  mandateScope ? (
                    <Badge tone="info" mono>
                      <Ltr>MD 197/2026 · {String(mandateScope.phase ?? 'IN_SCOPE')}</Ltr>
                    </Badge>
                  ) : null
                }
              />
              <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-elevated border border-border rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">{ar ? 'الإجمالي التقديري' : 'Est. Total'}</div>
                  <div className="text-sm font-semibold font-mono tabular-nums text-block-ink mt-1">
                    <Ltr>{formatAed(Number(penaltyRisk?.estimate_total_aed ?? 0), locale)}</Ltr>
                  </div>
                </div>
                <div className="bg-elevated border border-border rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">{ar ? 'غياب مزود ASP' : 'Missing ASP'}</div>
                  <div className="font-mono tabular-nums text-fg mt-1.5">
                    <Ltr>{formatAed(Number(penaltyRisk?.missing_asp_exposure_aed ?? 0), locale)}</Ltr>
                  </div>
                </div>
                <div className="bg-elevated border border-border rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">{ar ? 'مستندات مرفوضة' : 'Rejected Docs'}</div>
                  <div className="font-mono tabular-nums text-fg mt-1.5">
                    <Ltr>{formatAed(Number(penaltyRisk?.rejected_documents_exposure_aed ?? 0), locale)}</Ltr>
                  </div>
                </div>
                <div className="bg-elevated border border-border rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">{ar ? 'تاريخ الإلزام' : 'Go-Live Date'}</div>
                  <div className="font-mono text-fg mt-1.5">
                    <Ltr>{String(mandateScope?.go_live_date ?? '--')}</Ltr>
                  </div>
                </div>
              </div>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title={ar ? 'النتائج النظامية المرصودة' : 'Detected Statutory Defects'}
              subtitle={
                ar
                  ? 'مرّر المؤشر فوق أي نتيجة لمزامنة الحقل وقائمة الرد الواقعي'
                  : 'Hover any finding to synchronize field basis and matching rebuttal checklist'
              }
              action={
                rebuttals && Array.isArray(rebuttals.entries) && rebuttals.entries.length > 0 ? (
                  <Button size="xs" variant="secondary" onClick={() => setRebuttalOpen(true)}>
                    {dict.rebuttalMatrix} (<Ltr>{rebuttals.entries.length}</Ltr>)
                  </Button>
                ) : null
              }
            />
            <div className="p-4 space-y-2.5">
              {!result ? (
                <p className="text-xs text-fg-dim text-center py-8">{dict.noFindingsYet}</p>
              ) : findings.length === 0 ? (
                <div className="px-4 py-3 rounded-md bg-pass/10 border border-pass/25 text-pass-ink text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                  <span>{dict.verdictZeroDefects}</span>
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
                      className={`ease-sentinel p-3.5 rounded-md border transition-colors space-y-1.5 ${
                        active
                          ? 'bg-subtle border-border-strong'
                          : 'bg-elevated border-border hover:bg-subtle/70'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={verdictTone(f.severity || f.verdict)} mono>
                            <Ltr>{f.severity || 'DEFECT'}</Ltr>
                          </Badge>
                          <Ltr className="text-xs font-mono font-semibold text-fg">{f.ruleId}</Ltr>
                          <Ltr className="text-[11px] font-mono text-fg-dim">{f.clause}</Ltr>
                        </div>
                        {f.fieldPath ? (
                          <Ltr className="text-[11px] font-mono text-info-ink">{f.fieldPath}</Ltr>
                        ) : null}
                      </div>
                      <p className="text-xs text-fg leading-relaxed">
                        <Ltr>{f.message}</Ltr>
                      </p>
                      {f.remediation ? (
                        <p className="text-[11px] text-fg-muted">
                          <Ltr>{f.remediation}</Ltr>
                        </p>
                      ) : null}
                    </div>
                  );
                })
              )}

              {matchedRebuttal ? (
                <div className="p-3.5 rounded-md bg-info/10 border border-info/25 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-info-ink">
                      {dict.rebuttalMatrix} · <Ltr className="font-mono">{matchedRebuttal.clause}</Ltr>
                    </span>
                    <span className="text-[10px] text-fg-dim">{dict.notLegalAdvice}</span>
                  </div>
                  <ul className="list-disc ps-4 space-y-0.5 text-[11px] text-fg-muted">
                    {matchedRebuttal.counterEvidenceChecklist.slice(0, 3).map((item, i) => (
                      <li key={i}><Ltr>{item}</Ltr></li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {Number(result?.locked_defects_count ?? 0) > 0 ? (
                <div className="p-3.5 rounded-md bg-elevated border border-border flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Lock className="w-4 h-4 text-hold-ink shrink-0" strokeWidth={1.6} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-fg">
                        {ar
                          ? `${String(result?.locked_defects_count)} مخالفة إضافية في العرض المختصر`
                          : `${String(result?.locked_defects_count)} additional defect(s) in teaser view`}
                      </div>
                      <div className="text-[11px] text-fg-muted">
                        {dict.unlockCheckout} (<Ltr className="font-mono">{formatUsd(unlockPrice, locale)}</Ltr>)
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button size="xs" variant="secondary" onClick={triggerCheckoutPreview}>
                      <CreditCard className="w-3 h-3" strokeWidth={1.5} />
                      <Ltr>{formatUsd(unlockPrice, locale)}</Ltr>
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setContingencyOpen(true)}>
                      <Mail className="w-3 h-3" strokeWidth={1.5} />
                      {ar ? 'استفسار الاسترداد' : 'Contingency Inquiry'}
                    </Button>
                  </div>
                </div>
              ) : null}

              {checkoutInfo ? (
                <div className="p-3.5 rounded-md bg-info/10 border border-info/25 text-xs space-y-1">
                  <div className="font-semibold text-info-ink flex items-center gap-1.5">
                    <Unlock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                    <span>Stripe Checkout</span> (<Ltr className="font-mono">{String(checkoutInfo.mode ?? 'sandbox-preview')}</Ltr>)
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    <Ltr>{String(checkoutInfo.disclaimer ?? 'Sandbox preview — no real charge processed.')}</Ltr>
                  </p>
                  {checkoutHref ? (
                    <a
                      href={checkoutHref}
                      target="_blank"
                      rel="noreferrer"
                      className="text-info-ink underline font-mono text-[11px]"
                    >
                      {ar ? 'الانتقال إلى جلسة الدفع' : 'Proceed to Checkout Session'}
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>

            {result?.run_id ? (
              <Disclosure label={ar ? 'التتبع الجنائي وتجزئات الإثبات' : 'Forensic Trace & Proof Hashes'}>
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
                      {ar ? 'المستبعد:' : 'Disproved:'}{' '}
                      <Ltr className="font-mono">
                        {Array.isArray(counterVerify.disproved_defects) ? counterVerify.disproved_defects.length : 0}
                      </Ltr>
                    </span>
                  ) : null}
                </div>
              </Disclosure>
            ) : null}

            {/* Collapsible Raw JSON / UBL 2.1 XML Preview */}
            {result ? (
              <Disclosure label={`${dict.ublXmlPreview} / ${dict.tabRawJson}`}>
                <div className="space-y-3">
                  {ublXml ? (
                    <CodeBlock label="UBL 2.1 XML" code={ublXml} maxHeight="220px" />
                  ) : (
                    <p className="text-[11px] text-fg-dim">{dict.blockedXmlNotice}</p>
                  )}
                  <CodeBlock label="Raw Response JSON" code={JSON.stringify(result, null, 2)} maxHeight="240px" />
                </div>
              </Disclosure>
            ) : null}
          </Card>

          {disputeDraft ? (
            <Card>
              <CardHeader
                title={dict.disputeDraft}
                subtitle={dict.notLegalAdvice}
                action={<Badge tone="hold">{ar ? 'قالب واقعي' : 'Factual Template'}</Badge>}
              />
              <div className="p-4">
                <CodeBlock
                  label={String(disputeDraft.subject ?? dict.disputeDraft)}
                  code={String(disputeDraft.body ?? JSON.stringify(disputeDraft, null, 2))}
                  maxHeight="260px"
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
        title={dict.rebuttalMatrix}
        subtitle={rebuttals?.disclaimer || dict.notLegalAdvice}
      >
        <div className="space-y-4">
          {(rebuttals?.entries ?? []).map((entry) => (
            <div key={entry.ruleId} className="rounded-lg p-4 bg-elevated border border-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-fg"><Ltr>{entry.title}</Ltr></span>
                <Badge tone="info" mono><Ltr>{entry.clause}</Ltr></Badge>
              </div>
              <div>
                <div className="text-[11px] font-medium text-fg-dim mb-1.5">
                  {ar ? 'الدفوع المضادة المحتملة' : 'Likely counter-arguments'}
                </div>
                <ul className="list-disc ps-4 space-y-1 text-xs text-fg-muted">
                  {entry.likelyCounterArguments.map((arg, i) => (
                    <li key={i}><Ltr>{arg}</Ltr></li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-[11px] font-medium text-fg-dim mb-1.5">
                  {ar ? 'قائمة الأدلة المضادة' : 'Counter-evidence checklist'}
                </div>
                <ul className="list-disc ps-4 space-y-1 text-xs text-fg-muted">
                  {entry.counterEvidenceChecklist.map((item, i) => (
                    <li key={i}><Ltr>{item}</Ltr></li>
                  ))}
                </ul>
              </div>
              <div className="text-[11px] text-hold-ink border-t border-border pt-2.5">
                <Ltr>{entry.escalationNote}</Ltr>
              </div>
            </div>
          ))}
        </div>
      </Drawer>

      {/* Contingency Recovery Lead Modal */}
      <Modal
        open={contingencyOpen}
        onClose={() => setContingencyOpen(false)}
        title={ar ? 'طلب استرداد بالنتيجة' : 'Contingency Recovery Intake'}
        subtitle={dict.disclaimerShort}
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-fg-muted mb-1">
              {ar ? 'البريد الإلكتروني للعمل' : 'Work email'}
            </label>
            <input
              type="email"
              value={leadForm.email}
              onChange={(e) => setLeadForm((s) => ({ ...s, email: e.target.value }))}
              placeholder="ops@company.example"
              className="ltr-pin w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-fg-muted mb-1">
                {ar ? 'الشركة' : 'Company'}
              </label>
              <input
                type="text"
                value={leadForm.company}
                onChange={(e) => setLeadForm((s) => ({ ...s, company: e.target.value }))}
                placeholder="Acme Logistics LLC"
                className="w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-fg-muted mb-1">
                {dict.unenforceableUsd}
              </label>
              <input
                type="number"
                value={leadForm.exposure_usd}
                onChange={(e) => setLeadForm((s) => ({ ...s, exposure_usd: e.target.value }))}
                className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-fg-muted mb-1">
              {ar ? 'ملاحظات' : 'Notes'}
            </label>
            <textarea
              rows={3}
              value={leadForm.notes}
              onChange={(e) => setLeadForm((s) => ({ ...s, notes: e.target.value }))}
              placeholder="Carrier, B/L reference, and approximate invoice volume..."
              className="w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
            />
          </div>
          {leadErr ? <p className="text-xs text-block-ink">{leadErr}</p> : null}
          {leadResult ? (
            <div className="p-3 rounded-md bg-pass/10 border border-pass/25 text-pass-ink text-xs">
              {ar ? 'تم تسجيل الطلب:' : 'Intake recorded:'}{' '}
              <Ltr className="font-mono">{String(leadResult.lead_id ?? '')}</Ltr> (persisted: {String(leadResult.persisted)})
            </div>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setContingencyOpen(false)}>
              {dict.cancel}
            </Button>
            <Button variant="primary" size="sm" onClick={submitContingencyLead}>
              {dict.submit}
            </Button>
          </div>
        </div>
      </Modal>

      {bundleOpen ? (
        <Suspense fallback={null}>
          <BundleAuditModal
            open={bundleOpen}
            onClose={() => setBundleOpen(false)}
            locale={locale}
            defaultPack={packId}
            onOpenDispute={(cid) => {
              setBundleOpen(false);
              setDisputeCaseId(cid);
            }}
          />
        </Suspense>
      ) : null}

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
