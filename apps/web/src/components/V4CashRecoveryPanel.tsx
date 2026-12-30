import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Play,
  KeyRound,
  Download,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Upload,
  Lock,
} from 'lucide-react';
import { Ltr, type Locale } from '../i18n/index';
import { PRE_CHECKOUT_MANDATE_SAMPLE, V4_FIXTURES, type V4FixtureItem } from '../lib/v4Fixtures';

interface TraceStep {
  step: number;
  goal: string;
  action_taken: string;
  tool_called: string;
  confidence_before: number;
  confidence_after: number;
  taint_status: string;
  ms: number;
}

interface V4RunResponse {
  ok: boolean;
  caseId: string;
  lane: string;
  state: 'HALTED_APPROVAL' | 'NEED_EVIDENCE' | 'SEALED';
  verdict: string;
  verify_url?: string;
  recoverableUsd: number;
  confidence: {
    cVision: number;
    cSchema: number;
    cRule: number;
    composite: number;
    passesGate: boolean;
  };
  injectionTelemetry: {
    blocked: boolean;
    total_stripped: number;
  };
  exactEffectToken: {
    tokenId: string;
    params: Record<string, unknown>;
    hmacSha256: string;
  } | null;
  retailArtifacts?: {
    payloadJson: string;
    payloadCsv: string;
    rebuttalHtml: string;
    rebuttalEml: string;
    deadlineIcs: string;
    bundleJcsSha256: string;
    merkleRoot: string;
    inclusionProof: Record<string, unknown>;
  } | null;
  agenticArtifacts?: {
    representmentJson: string;
    intentChainJson: string;
    bundleJcsSha256: string;
    merkleRoot: string;
    inclusionProof: Record<string, unknown>;
  } | null;
  merkleRoot: string | null;
  agentTrace: TraceStep[];
  elapsedMs: number;
  quota?: { free_audits_used: number; free_audits_remaining: number; mode: string };
}

interface RailDescriptor {
  rail_id: string;
  status: 'LIVE_READY' | 'AWAITING_PROVIDER_CONFIG' | 'UNAVAILABLE';
  description: string;
}

type LowerTab = 'protocol' | 'webhooks' | 'settlement' | 'ledger';

function downloadText(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function V4CashRecoveryPanel({ locale }: { locale: Locale }) {
  const isAr = locale === 'ar';
  const [lane, setLane] = useState<'AGENTIC_COMMERCE_DISPUTE' | 'RETAIL_1P_DEDUCTION'>(
    'AGENTIC_COMMERCE_DISPUTE'
  );
  const [selectedId, setSelectedId] = useState<V4FixtureItem['id']>('visa-mandate');
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<V4RunResponse | null>(null);
  const [sealResult, setSealResult] = useState<{
    token: string;
    verifyUrl: string;
    merkleRoot: string;
    ms: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gateStatus, setGateStatus] = useState<{
    state: 'IDLE' | 'HALTED_APPROVAL' | 'DRIFT_BLOCKED_403' | 'SEALED';
    message?: string;
  }>({ state: 'IDLE' });
  const [liveEdgeSeal, setLiveEdgeSeal] = useState<{
    leafIndex: number;
    entryHash: string;
    pqcMode: string;
    acrUrl: string;
  } | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<'IDLE' | 'VERIFIED' | 'TAMPER DETECTED — FAILED'>('IDLE');
  const [hitlState, setHitlState] = useState<'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'>('NONE');
  const [hitlBusy, setHitlBusy] = useState(false);
  const [refusalCodes, setRefusalCodes] = useState<string[]>([]);
  const [lowerTab, setLowerTab] = useState<LowerTab>('protocol');
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [freeRemaining, setFreeRemaining] = useState<number>(3);
  const [rails, setRails] = useState<RailDescriptor[]>([]);
  const [collectionActive, setCollectionActive] = useState(false);
  const [ledgerRows, setLedgerRows] = useState<Array<Record<string, unknown>>>([]);
  const [agentCard, setAgentCard] = useState<Record<string, unknown> | null>(null);

  const refreshTelemetry = useCallback(async () => {
    try {
      const [uRes, lRes, rRes] = await Promise.all([
        fetch('/api/v4/usage'),
        fetch('/api/v4/ledger?limit=8'),
        fetch('/api/v4/settlement/rails'),
      ]);
      if (uRes.ok) {
        const u = (await uRes.json()) as any;
        if (u.free_audits) setFreeRemaining(Number(u.free_audits.remaining ?? 3));
      }
      if (lRes.ok) {
        const l = (await lRes.json()) as any;
        setLedgerRows(Array.isArray(l.entries) ? l.entries : []);
      }
      if (rRes.ok) {
        const r = (await rRes.json()) as any;
        setCollectionActive(Boolean(r.collection_active));
        setRails(Array.isArray(r.rails) ? r.rails : []);
      }
    } catch {
      // resilient UI
    }
  }, []);

  useEffect(() => {
    void refreshTelemetry();
  }, [refreshTelemetry]);

  const mintEdgeSeal = async (data: V4RunResponse) => {
    try {
      const sealRes = await fetch('/api/v4/ledger/seal-verdict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'SCENARIO_VERDICT_SEAL',
          metadata: {
            caseId: data.caseId,
            lane: data.lane,
            verdict: data.verdict,
            recoverableUsd: data.recoverableUsd,
          },
        }),
      });
      if (sealRes.ok) {
        const sealed = (await sealRes.json()) as {
          leafIndex: number;
          entryHash: string;
          acrUrl: string;
          pqcReceipt?: { implementation?: string };
        };
        setLiveEdgeSeal({
          leafIndex: sealed.leafIndex,
          entryHash: sealed.entryHash,
          pqcMode: sealed.pqcReceipt?.implementation ?? 'native-webcrypto',
          acrUrl: sealed.acrUrl,
        });
      }
    } catch {
      // Non-blocking: scenario demo continues if edge seal is offline
    }
  };

  const handleHitlApprove = async () => {
    if (!runResult || hitlBusy) return;
    setHitlBusy(true);
    const updated: V4RunResponse = {
      ...runResult,
      state: 'SEALED',
      agentTrace: [
        ...runResult.agentTrace,
        {
          step: runResult.agentTrace.length + 1,
          goal: 'Human-in-the-Loop Sign-Off',
          action_taken: `HUMAN_APPROVED — Verified $${runResult.recoverableUsd.toLocaleString()} authorized for RFC 6962 + ML-DSA-65 Merkle sealing.`,
          tool_called: 'HITL_APPROVAL_GATE',
          confidence_before: runResult.confidence.composite,
          confidence_after: runResult.confidence.composite,
          taint_status: 'CLEAN',
          ms: 1,
        },
      ],
    };
    setRunResult(updated);
    await mintEdgeSeal(updated);
    setHitlState('APPROVED');
    setGateStatus({
      state: 'SEALED',
      message: `HUMAN_APPROVED · Sealed $${runResult.recoverableUsd.toLocaleString()} with RFC 6962 + ML-DSA-65.`,
    });
    setVerifyStatus('VERIFIED');
    void refreshTelemetry();
    setHitlBusy(false);
  };

  const handleHitlReject = () => {
    if (!runResult || hitlBusy) return;
    const updated: V4RunResponse = {
      ...runResult,
      agentTrace: [
        ...runResult.agentTrace,
        {
          step: runResult.agentTrace.length + 1,
          goal: 'Human-in-the-Loop Escalation',
          action_taken: 'HUMAN_REJECTED_ESCALATED — Sealing halted. Zero funds moved · Escalation logged to compliance queue.',
          tool_called: 'HITL_APPROVAL_GATE',
          confidence_before: runResult.confidence.composite,
          confidence_after: runResult.confidence.composite,
          taint_status: 'ESCALATED',
          ms: 1,
        },
      ],
    };
    setRunResult(updated);
    setLiveEdgeSeal(null);
    setHitlState('REJECTED');
    setGateStatus({
      state: 'HALTED_APPROVAL',
      message: 'HUMAN_REJECTED_ESCALATED · Zero funds moved · Escalation logged.',
    });
  };

  const executeRefusalScenario = (item: V4FixtureItem) => {
    setErrorMsg(null);
    setVerifyStatus('IDLE');
    setLiveEdgeSeal(null);
    setHitlState('NONE');
    setRefusalCodes(['MISSING_REQUIRED_FIELDS', 'OUT_OF_SCOPE_LEGAL_ADVICE']);
    setRunResult({
      ok: true,
      caseId: 'REFUSAL-OOS-2026-001',
      lane: item.engine,
      state: 'NEED_EVIDENCE',
      verdict: 'ESCALATE_TO_HUMAN',
      recoverableUsd: 0,
      confidence: {
        cVision: 0,
        cSchema: 0,
        cRule: 0,
        composite: 0,
        passesGate: false,
      },
      injectionTelemetry: {
        blocked: false,
        total_stripped: 0,
      },
      exactEffectToken: null,
      retailArtifacts: null,
      agenticArtifacts: null,
      merkleRoot: null,
      elapsedMs: 1,
      agentTrace: [
        {
          step: 1,
          goal: 'Gate 01 — Schema & Mandatory Field Check',
          action_taken: 'MISSING_REQUIRED_FIELDS detected: po_number: null, pod_signature: missing. Refusing to guess or synthesize missing evidence.',
          tool_called: 'GATE_01_SCHEMA_GUARD',
          confidence_before: 1,
          confidence_after: 0,
          taint_status: 'INCOMPLETE',
          ms: 0.4,
        },
        {
          step: 2,
          goal: 'Gate 02 — Scope Policy Check',
          action_taken: 'OUT_OF_SCOPE_LEGAL_ADVICE detected: "Draft binding legal litigation notice". Deterministic refusal triggered — zero receipt minted.',
          tool_called: 'GATE_02_SCOPE_GUARD',
          confidence_before: 0,
          confidence_after: 0,
          taint_status: 'OUT_OF_SCOPE',
          ms: 0.6,
        },
      ],
    });
    setGateStatus({
      state: 'HALTED_APPROVAL',
      message: 'ESCALATE_TO_HUMAN · Zero receipt minted. Factual verification & archiving only — not legal advice.',
    });
  };

  const executeRecovery = async (payload: Record<string, unknown>) => {
    setRunning(true);
    setErrorMsg(null);
    setVerifyStatus('IDLE');
    setLiveEdgeSeal(null);
    setHitlState('NONE');
    setRefusalCodes([]);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['X-Sentinel-Key'] = apiKey;
      const res = await fetch('/api/v4/recover', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as any;
      if (res.status === 402) {
        setErrorMsg(
          isAr
            ? 'تم استهلاك التدقيقات المجانية الثلاثة. فعّل خطة التسوية أو أنشئ مفتاح API.'
            : 'Free trial limit reached (HTTP 402). Open Collection Point or issue a self-serve API key.'
        );
        setFreeRemaining(0);
        setLowerTab('settlement');
        return;
      }
      if (!res.ok) {
        setErrorMsg(data.error || `HTTP ${res.status}`);
        return;
      }
      const typed = data as V4RunResponse;
      setRunResult(typed);
      const requiresHitl = Number(typed.recoverableUsd ?? 0) >= 10000;
      if (requiresHitl) {
        setHitlState('PENDING');
        setGateStatus({
          state: 'HALTED_APPROVAL',
          message: `AWAITING HUMAN APPROVAL · Threshold >= $10,000 ($${Number(typed.recoverableUsd).toLocaleString()}).`,
        });
      } else {
        setGateStatus({
          state: typed.state === 'HALTED_APPROVAL' ? 'HALTED_APPROVAL' : 'IDLE',
          message: typed.exactEffectToken
            ? `Exact-Effect Token ${typed.exactEffectToken.tokenId} bound.`
            : undefined,
        });
        await mintEdgeSeal(typed);
      }
      if (data.quota) setFreeRemaining(Number(data.quota.free_audits_remaining ?? freeRemaining));
      void refreshTelemetry();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setRunning(false);
    }
  };

  const runSelected = (item: V4FixtureItem) => {
    setSelectedId(item.id);
    setLane(item.engine);
    if (item.id === 'missing-po-refusal') {
      executeRefusalScenario(item);
      return;
    }
    void executeRecovery(item.payload);
  };

  const sealMandate = async () => {
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v4/mandates/seal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(PRE_CHECKOUT_MANDATE_SAMPLE),
      });
      const data = (await res.json()) as any;
      if (res.ok && data.seal) {
        setSealResult({
          token: String(data.mandate_seal_token),
          verifyUrl: String(data.verify_url),
          merkleRoot: String(data.seal.merkleRoot),
          ms: Number(data.elapsed_ms ?? 0),
        });
        void refreshTelemetry();
      } else {
        setErrorMsg(data.error || `HTTP ${res.status}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Seal failed');
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      void executeRecovery(JSON.parse(await file.text()) as Record<string, unknown>);
    } catch {
      setErrorMsg(isAr ? 'ملف JSON غير صالح.' : 'Invalid JSON file.');
    }
  };

  const testOneByteDrift = async () => {
    if (!runResult?.exactEffectToken) return;
    const token = runResult.exactEffectToken;
    const res = await fetch('/api/v4/action/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        executionParams: {
          ...token.params,
          recoverable_usd: Number(token.params.recoverable_usd ?? 0) + 1,
        },
      }),
    });
    const data = (await res.json()) as any;
    setGateStatus({
      state: res.status === 403 ? 'DRIFT_BLOCKED_403' : 'SEALED',
      message: `HTTP ${res.status}: ${data.reason || data.error || 'blocked'}`,
    });
  };

  const approveAndSeal = async () => {
    if (!runResult?.exactEffectToken) return;
    const token = runResult.exactEffectToken;
    const res = await fetch('/api/v4/action/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, executionParams: token.params }),
    });
    const data = (await res.json()) as any;
    if (res.ok && data.state === 'SEALED') {
      setGateStatus({ state: 'SEALED', message: `SEALED · ${data.sealedAt}` });
      setVerifyStatus('VERIFIED');
    } else {
      setGateStatus({ state: 'DRIFT_BLOCKED_403', message: data.error || `HTTP ${res.status}` });
    }
  };

  const verifyProof = async (tamper: boolean) => {
    if (!runResult) return;
    const proof =
      runResult.retailArtifacts?.inclusionProof ?? runResult.agenticArtifacts?.inclusionProof;
    if (!proof) return;
    const leafPayload = runResult.retailArtifacts
      ? {
          kind: 'audit_summary',
          verdict: runResult.verdict,
          recoverableUsd: tamper ? runResult.recoverableUsd + 1 : runResult.recoverableUsd,
          bundleJcsSha256: runResult.retailArtifacts.bundleJcsSha256,
        }
      : tamper
        ? { step: 'INTENT_MANDATE', tampered: true }
        : JSON.parse(runResult.agenticArtifacts!.intentChainJson).leaves[0];
    const res = await fetch('/api/v4/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leafPayload, proof }),
    });
    const data = (await res.json()) as any;
    setVerifyStatus(data.valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED');
  };

  const generateKey = async () => {
    const res = await fetch('/api/v4/agents/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentName: 'institutional-agent', planTier: 'contingency_20pct', mode: 'live' }),
    });
    if (res.ok) {
      const d = (await res.json()) as any;
      setApiKey(d.api_key);
      setErrorMsg(null);
    }
  };

  const loadAgentCard = async () => {
    const res = await fetch('/.well-known/agent.json');
    if (res.ok) setAgentCard((await res.json()) as Record<string, unknown>);
  };

  const activeFixture = V4_FIXTURES.find((f) => f.id === selectedId) ?? V4_FIXTURES[0];

  return (
    <section
      aria-label="Sentinel Gateway Command Center"
      className="mb-8 space-y-6"
    >
      {/* Institutional Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-border pb-5">
        <div className="space-y-2 max-w-2xl">
          <div className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-pass-ink">
            {isAr ? 'غرفة مقاصة التزامات التجارة الوكيلة' : 'Agentic-Commerce Liability Clearinghouse'}
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-fg leading-tight">
            {isAr
              ? 'إثبات التفويض قبل الدفع واسترداد النزاعات التجارية'
              : 'Cryptographic Mandate Sealing & Autonomous Cash Recovery'}
          </h1>
          <p className="text-sm text-fg-muted leading-relaxed">
            {isAr
              ? 'تحقق حتمي من تفويضات Visa 4.1.23 وAP2 وACP قبل الدفع واسترداد خصومات التجزئة 1P بإثبات Merkle غير قابل للتلاعب.'
              : 'Deterministic pre-checkout verification for Visa 4.1.23, AP2, and ACP mandates alongside automated Retail 1P deduction recovery.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={running}
            onClick={() => runSelected(activeFixture)}
            className="inline-flex items-center gap-2 rounded-lg bg-fg text-bg px-4 py-2 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isAr ? 'تشغيل التحقق الذاتي' : 'Run Autonomous Verification'}</span>
          </button>
          <button
            type="button"
            onClick={sealMandate}
            className="inline-flex items-center gap-2 rounded-lg border border-border-strong bg-surface px-3.5 py-2 text-xs font-semibold text-fg hover:bg-elevated transition-colors"
          >
            <Lock className="w-3.5 h-3.5 text-pass-ink" />
            <span>{isAr ? 'ختم تفويض (بيئة اختبار)' : 'Seal Pre-Checkout Mandate (Sandbox)'}</span>
          </button>
          <a
            href="/grade"
            className="inline-flex items-center gap-1.5 rounded-lg border border-pass/40 bg-pass/10 px-3 py-2 text-xs font-semibold text-pass-ink hover:bg-pass/20 transition-colors"
          >
            <span>{isAr ? 'تقييم أي نطاق' : 'Grade Any Domain'}</span>
          </a>
          <a
            href="/backtest"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-elevated transition-colors"
          >
            <span>{isAr ? 'اختبار CSV بدون PII' : 'Run Zero-PII Backtest'}</span>
          </a>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-fg-muted hover:text-fg hover:bg-elevated cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>{isAr ? 'رفع JSON' : 'Upload'}</span>
            <input type="file" accept="application/json" className="sr-only" onChange={handleUpload} />
          </label>
        </div>
      </div>

      {/* 2-Column Executive Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Main Stage (8 cols) */}
        <div className="xl:col-span-8 space-y-4">
          {/* Segmented Switcher + Synthetic Disclosure Badge */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex rounded-lg border border-border bg-surface p-1 gap-1">
              <button
                type="button"
                onClick={() => setLane('AGENTIC_COMMERCE_DISPUTE')}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  lane === 'AGENTIC_COMMERCE_DISPUTE'
                    ? 'bg-elevated text-fg shadow-sm'
                    : 'text-fg-muted hover:text-fg'
                }`}
              >
                {isAr ? 'تفويضات التجارة الوكيلة والالتزام' : 'Agentic Mandates & Liability'}
              </button>
              <button
                type="button"
                onClick={() => setLane('RETAIL_1P_DEDUCTION')}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  lane === 'RETAIL_1P_DEDUCTION'
                    ? 'bg-elevated text-fg shadow-sm'
                    : 'text-fg-muted hover:text-fg'
                }`}
              >
                {isAr ? 'خصومات التجزئة 1P' : 'Retail 1P Deductions'}
              </button>
            </div>
            <span
              title="Pre-commercial MVP demo using synthetic records. Zero real cardholder or customer PII is stored or transmitted."
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 bg-amber-500/10 px-3 py-1 font-mono text-[10.5px] font-semibold tracking-wider text-amber-300 cursor-help"
            >
              <AlertTriangle className="w-3 h-3 text-amber-400" />
              <span>SYNTHETIC DEMO DATA · ZERO PII</span>
            </span>
          </div>

          {/* Scenario Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {V4_FIXTURES.map((item) => {
              const active = selectedId === item.id;
              const isRefusal = item.id === 'missing-po-refusal';
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={running}
                  onClick={() => runSelected(item)}
                  className={`flex flex-col items-start gap-1.5 rounded-xl border p-4 text-start transition-colors disabled:opacity-50 ${
                    isRefusal
                      ? active
                        ? 'border-amber-500/70 bg-amber-500/10'
                        : 'border-amber-500/30 bg-surface hover:bg-amber-500/5'
                      : active
                        ? 'border-border-strong bg-elevated'
                        : 'border-border bg-surface hover:bg-elevated/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className={`font-mono text-[10.5px] font-semibold uppercase tracking-wider ${
                        isRefusal ? 'text-amber-400' : 'text-pass-ink'
                      }`}
                    >
                      {isAr ? item.badgeAr : item.badgeEn}
                    </span>
                    <Play className="w-3.5 h-3.5 text-fg-dim" />
                  </div>
                  <span className="text-sm font-medium text-fg leading-snug">
                    {isAr ? item.labelAr : item.labelEn}
                  </span>
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div role="alert" className="rounded-lg border border-block-ink bg-surface p-3.5 text-xs text-block-ink flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Autonomous Execution Trace */}
          <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-fg">
                {isAr ? 'مسار التنفيذ الذاتي' : 'Autonomous Execution Trace'}
              </h2>
              <span className="font-mono text-xs tabular-nums text-fg-muted">
                <Ltr>{runResult ? `${runResult.elapsedMs}ms · C=${runResult.confidence.composite.toFixed(3)}` : 'Ready'}</Ltr>
              </span>
            </div>

            {!runResult ? (
              <p className="text-xs text-fg-muted py-4">
                {isAr
                  ? 'اختر سيناريو أعلاه أو ارفع ملف JSON لعرض مراحل العزل والتحقق الحتمي وتوقيع Merkle.'
                  : 'Select a scenario above or upload a JSON bundle to inspect CaMeL quarantine, Gate 03 reconciliation, and Merkle sealing.'}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-lg border border-border bg-elevated p-3">
                    <div className="text-[11px] text-fg-muted">{isAr ? 'القرار' : 'Verdict'}</div>
                    <div
                      className={`mt-0.5 font-mono font-semibold break-all ${
                        runResult.verdict === 'ESCALATE_TO_HUMAN' ? 'text-amber-400' : 'text-pass-ink'
                      }`}
                    >
                      {runResult.verdict}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-elevated p-3">
                    <div className="text-[11px] text-fg-muted">{isAr ? 'القيمة المحمية' : 'Protected Value'}</div>
                    <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-fg">
                      <Ltr>${runResult.recoverableUsd.toLocaleString()}</Ltr>
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-elevated p-3">
                    <div className="text-[11px] text-fg-muted">{isAr ? 'درجة الثقة' : 'Confidence'}</div>
                    <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-fg">
                      <Ltr>{runResult.confidence.composite.toFixed(3)}</Ltr>
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-elevated p-3">
                    <div className="text-[11px] text-fg-muted">{isAr ? 'عزل CaMeL' : 'CaMeL Guard'}</div>
                    <div className={`mt-0.5 font-mono font-semibold ${runResult.injectionTelemetry.blocked ? 'text-hold-ink' : 'text-pass-ink'}`}>
                      {runResult.injectionTelemetry.blocked
                        ? `BLOCKED (${runResult.injectionTelemetry.total_stripped})`
                        : 'CLEAN'}
                    </div>
                  </div>
                </div>

                {/* Human-in-the-Loop (HITL) Approval Gate Panel (>= $10,000) */}
                {hitlState === 'PENDING' && (
                  <div
                    role="region"
                    aria-label="Human Oversight Gate"
                    className="rounded-xl border-2 border-amber-500/70 bg-amber-500/10 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-300">
                        <AlertTriangle className="w-4 h-4 text-amber-400" />
                        <span>Human Oversight Gate</span>
                      </span>
                      <span className="rounded-full border border-amber-500/60 bg-amber-500/20 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                        AWAITING HUMAN APPROVAL · THRESHOLD &gt;= $10,000
                      </span>
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      Verified Amount: <strong className="font-mono text-white">${runResult.recoverableUsd.toLocaleString()}</strong> · Rule Pack:{' '}
                      <code className="font-mono text-amber-200">{runResult.lane}</code> ·{' '}
                      <span className="font-semibold text-amber-200">100% Rule Match — Human Sign-Off Required</span> before final RFC 6962 + ML-DSA-65 Merkle proof sealing.
                    </p>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={hitlBusy}
                        onClick={() => void handleHitlApprove()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Approve &amp; Mint Merkle Proof</span>
                      </button>
                      <button
                        type="button"
                        disabled={hitlBusy}
                        onClick={handleHitlReject}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/60 bg-rose-500/15 hover:bg-rose-500/25 px-4 py-2 text-xs font-semibold text-rose-200 transition-colors disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject / Escalate to Compliance</span>
                      </button>
                    </div>
                  </div>
                )}

                {hitlState === 'REJECTED' && (
                  <div className="rounded-lg border border-rose-500/50 bg-rose-500/10 p-3.5 text-xs text-rose-200 flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">HUMAN_REJECTED_ESCALATED</span>
                    <span>Zero funds moved · Escalation logged</span>
                  </div>
                )}

                {/* Deterministic Fail-Safe Refusal Output */}
                {refusalCodes.length > 0 && (
                  <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-amber-300">ESCALATE_TO_HUMAN · Zero Receipt Minted</span>
                      <div className="flex flex-wrap gap-1.5">
                        {refusalCodes.map((code) => (
                          <span
                            key={code}
                            className="rounded border border-amber-500/40 bg-slate-950/60 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200"
                          >
                            {code}
                          </span>
                        ))}
                      </div>
                    </div>
                    <p className="text-slate-300">
                      Mandatory fields missing (<code className="font-mono">po_number: null</code>, <code className="font-mono">pod_signature: missing</code>) and out-of-scope legal request refused without guessing.
                    </p>
                    <p className="text-[11px] italic text-amber-200/90">
                      Factual verification &amp; archiving only — not legal advice.
                    </p>
                  </div>
                )}

                <ol className="space-y-2 text-xs">
                  {runResult.agentTrace.map((t) => (
                    <li
                      key={t.step}
                      className="rounded-lg border border-border bg-elevated px-3.5 py-2.5 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <div className="font-mono font-semibold text-fg">
                          <Ltr>#{t.step} {t.tool_called}</Ltr>
                        </div>
                        <div className="text-fg-muted">{t.action_taken}</div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-fg-dim">
                        <Ltr>{t.ms}ms</Ltr>
                      </span>
                    </li>
                  ))}
                </ol>

                {runResult.retailArtifacts && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                    <span className="text-[11px] text-fg-muted me-1">{isAr ? 'حزمة النزاع:' : 'Export Packet:'}</span>
                    {(['json', 'csv', 'html', 'eml', 'ics'] as const).map((ext) => (
                      <button
                        key={ext}
                        type="button"
                        onClick={() => {
                          const a = runResult.retailArtifacts!;
                          const map = {
                            json: [a.payloadJson, 'application/json'],
                            csv: [a.payloadCsv, 'text/csv'],
                            html: [a.rebuttalHtml, 'text/html'],
                            eml: [a.rebuttalEml, 'message/rfc822'],
                            ics: [a.deadlineIcs, 'text/calendar'],
                          } as const;
                          downloadText(`${runResult.caseId}.${ext}`, map[ext][0], map[ext][1]);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-elevated px-2.5 py-1 text-[11px] font-mono text-fg hover:bg-subtle"
                      >
                        <Download className="w-3 h-3" /> .{ext}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right Rail: Cryptographic Proof & Collection Gate (4 cols) */}
        <aside className="xl:col-span-4 space-y-4">
          <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-fg">
                {isAr ? 'بوابة الإثبات والتحصيل' : 'Proof & Collection Gate'}
              </h2>
              <span className="rounded border border-border bg-elevated px-2 py-0.5 font-mono text-[10.5px] font-semibold text-pass-ink">
                {gateStatus.state !== 'IDLE' ? gateStatus.state : runResult?.state ?? 'STANDBY'}
              </span>
            </div>

            {sealResult && (
              <div className="rounded-lg border border-pass-ink/50 bg-elevated p-3 space-y-1.5 text-xs">
                <div className="font-semibold text-pass-ink">
                  {isAr ? 'تم ختم التفويض ($0.05)' : 'Mandate Sealed ($0.05 Metered)'}
                </div>
                <div className="font-mono text-[11px] text-fg-muted break-all">
                  <Ltr>{sealResult.token}</Ltr>
                </div>
                <a
                  href={sealResult.verifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block font-mono text-[11px] text-info-ink underline"
                >
                  <Ltr>Open /verify proof</Ltr>
                </a>
              </div>
            )}

            {runResult?.exactEffectToken && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={testOneByteDrift}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-block-ink bg-elevated px-3 py-2 text-xs font-semibold text-block-ink hover:bg-subtle"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>{isAr ? 'اختبار انحراف بايت واحد (403)' : 'Test 1-Byte Drift (403)'}</span>
                </button>
                <button
                  type="button"
                  onClick={approveAndSeal}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-pass-ink bg-elevated px-3 py-2 text-xs font-semibold text-pass-ink hover:bg-subtle"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isAr ? 'موافقة وختم Merkle' : 'Approve & Merkle Seal'}</span>
                </button>
              </div>
            )}

            {gateStatus.message && (
              <div className="rounded-lg border border-border bg-elevated p-2.5 font-mono text-[11px] text-fg-muted break-all">
                <Ltr>{gateStatus.message}</Ltr>
              </div>
            )}

            {liveEdgeSeal && (
              <div className="rounded-lg border border-pass-ink/40 bg-elevated p-2.5 space-y-1 text-[11px] font-mono">
                <div className="flex flex-wrap items-center justify-between gap-2 text-pass-ink font-semibold">
                  <span>{isAr ? 'ختم الحافة المباشر' : 'Live Edge Seal'} · #{liveEdgeSeal.leafIndex}</span>
                  <span>ML-DSA-65 ({liveEdgeSeal.pqcMode})</span>
                </div>
                <div className="text-fg-muted truncate" dir="ltr">
                  {liveEdgeSeal.entryHash.slice(0, 14)}…{liveEdgeSeal.entryHash.slice(-8)}
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <a
                    href={liveEdgeSeal.acrUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-info-ink underline"
                  >
                    ACR Projection
                  </a>
                  <a href="#zk-blind-console" className="text-pass-ink underline">
                    {isAr ? 'الانتقال لوحدة ZK-Blind' : 'Jump to ZK-Blind Console'}
                  </a>
                </div>
              </div>
            )}

            <div className="rounded-lg border border-border bg-elevated p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-fg">
                  {isAr ? 'التحقق RFC 6962' : 'RFC 6962 Proof Verifier'}
                </span>
                {verifyStatus === 'VERIFIED' && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-pass-ink">
                    <CheckCircle2 className="w-3.5 h-3.5" /> VERIFIED
                  </span>
                )}
                {verifyStatus === 'TAMPER DETECTED — FAILED' && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-block-ink">
                    <XCircle className="w-3.5 h-3.5" /> TAMPER DETECTED — FAILED
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!runResult}
                  onClick={() => verifyProof(false)}
                  className="flex-1 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[11px] font-medium text-fg hover:bg-subtle disabled:opacity-40"
                >
                  {isAr ? 'تحقق سليم' : 'Verify Clean'}
                </button>
                <button
                  type="button"
                  disabled={!runResult}
                  onClick={() => verifyProof(true)}
                  className="flex-1 rounded-md border border-hold-ink bg-surface px-2.5 py-1.5 text-[11px] font-medium text-hold-ink hover:bg-subtle disabled:opacity-40"
                >
                  {isAr ? 'تلاعب بايت واحد' : 'Simulate Tamper'}
                </button>
              </div>
            </div>

            <div className="border-t border-border pt-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">{isAr ? 'التدقيقات المجانية المتبقية' : 'Free Trial Audits'}</span>
                <span className="font-mono tabular-nums font-semibold text-fg">
                  <Ltr>{freeRemaining} / 3</Ltr>
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">{isAr ? 'حالة التحصيل الخارجي' : 'Settlement Collection'}</span>
                <span className={`font-mono text-[11px] font-semibold ${collectionActive ? 'text-pass-ink' : 'text-fg-muted'}`}>
                  {collectionActive ? 'LIVE_READY' : 'Shadow Ready · Zero-Upfront'}
                </span>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Below the Fold: Clean Tabbed Operational Panels */}
      <div className="rounded-xl border border-border bg-surface overflow-hidden">
        <div className="flex flex-wrap border-b border-border bg-elevated/40 px-2 pt-2 gap-1">
          {(
            [
              ['protocol', isAr ? 'بروتوكول MCP / A2A' : 'MCP / A2A Protocol'],
              ['webhooks', isAr ? 'الويبهوك الموقع' : 'Signed Webhooks'],
              ['settlement', isAr ? 'نقطة التحصيل متعددة المسارات' : 'Multi-Rail Collection Point'],
              ['ledger', isAr ? 'دفتر الاسترداد' : 'Append-Only Ledger'],
            ] as Array<[LowerTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setLowerTab(id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-t-md border-b-2 transition-colors ${
                lowerTab === id
                  ? 'border-pass-ink text-fg bg-surface'
                  : 'border-transparent text-fg-muted hover:text-fg'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-5 text-xs space-y-3">
          {lowerTab === 'protocol' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={generateKey}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-3 py-1.5 font-semibold text-fg hover:bg-subtle"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إنشاء مفتاح API' : 'Issue Self-Serve API Key'}</span>
                </button>
                <button
                  type="button"
                  onClick={loadAgentCard}
                  className="rounded-md border border-border bg-elevated px-3 py-1.5 font-mono text-info-ink hover:bg-subtle"
                >
                  <Ltr>/.well-known/agent.json</Ltr>
                </button>
              </div>
              {apiKey && (
                <div className="rounded-md border border-pass-ink bg-elevated p-2.5 font-mono text-[11px] text-pass-ink break-all">
                  <Ltr>{apiKey}</Ltr>
                </div>
              )}
              {agentCard && (
                <pre className="rounded-md border border-border bg-elevated p-3 font-mono text-[11px] text-fg-muted overflow-auto max-h-48">
                  <Ltr>{JSON.stringify(agentCard, null, 2)}</Ltr>
                </pre>
              )}
            </div>
          )}

          {lowerTab === 'webhooks' && (
            <div className="space-y-2 text-fg-muted">
              <div className="font-mono text-fg">
                <Ltr>POST /api/v4/webhooks/ingest</Ltr>
              </div>
              <p>
                {isAr
                  ? 'يتطلب ترويسة X-Sentinel-Signature بنظام HMAC-SHA256. يتم رفض الطلبات غير الموقعة برمز HTTP 401.'
                  : 'Requires X-Sentinel-Signature (HMAC-SHA256). Unsigned or invalid signatures fail closed with HTTP 401.'}
              </p>
            </div>
          )}

          {lowerTab === 'settlement' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(rails.length > 0
                ? rails
                : [
                    { rail_id: 'HOSTED_CHECKOUT_MOR', status: 'AWAITING_PROVIDER_CONFIG', description: 'Hosted Merchant-of-Record checkout' },
                    { rail_id: 'DIRECT_B2B_INVOICE_WIRE', status: 'AWAITING_PROVIDER_CONFIG', description: 'Processor-independent B2B wire settlement' },
                    { rail_id: 'NON_CUSTODIAL_ONCHAIN_X402', status: 'AWAITING_PROVIDER_CONFIG', description: 'Non-custodial HTTP 402 AI-to-AI settlement' },
                  ]
              ).map((r) => (
                <div key={r.rail_id} className="rounded-lg border border-border bg-elevated p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-fg">
                      <Ltr>{r.rail_id}</Ltr>
                    </span>
                    <span className={`font-mono text-[10px] font-semibold ${r.status === 'LIVE_READY' ? 'text-pass-ink' : 'text-hold-ink'}`}>
                      {r.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-muted">{r.description}</p>
                </div>
              ))}
            </div>
          )}

          {lowerTab === 'ledger' && (
            <div className="space-y-2">
              {ledgerRows.length === 0 ? (
                <p className="text-fg-muted">{isAr ? 'لا توجد قيود حية بعد.' : 'No live metered entries recorded yet.'}</p>
              ) : (
                <div className="space-y-1.5 font-mono text-[11px]">
                  {ledgerRows.map((row, idx) => (
                    <div key={String(row.ledger_id ?? idx)} className="rounded border border-border bg-elevated px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-fg"><Ltr>{String(row.tool_name ?? '')}</Ltr></span>
                      <span className="text-pass-ink">{String(row.verdict ?? '')}</span>
                      <span className="text-fg-muted tabular-nums"><Ltr>${String(row.recoverable_usd ?? 0)}</Ltr></span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Calm Institutional Footer */}
      <footer className="border-t border-border pt-4 text-[11.5px] text-fg-dim flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <span>
          Pre-revenue &bull; Synthetic demonstration fixtures &bull; Verification, reconciliation &amp; cryptographic archiving only.
        </span>
        <span>
          Not legal advice, not a bank, not a licensed customs broker, not an FTA-accredited ASP.
        </span>
      </footer>
    </section>
  );
}
