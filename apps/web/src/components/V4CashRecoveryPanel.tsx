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
  FileCode2,
} from 'lucide-react';
import { Ltr, type Locale } from '../i18n/index';
import { V4_FIXTURES, type V4FixtureItem } from '../lib/v4Fixtures';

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
  recoverableUsd: number;
  estimatedContingencyFeeUsd: number;
  confidence: {
    cVision: number;
    cSchema: number;
    cRule: number;
    composite: number;
    formula: string;
    passesGate: boolean;
  };
  injectionTelemetry: {
    blocked: boolean;
    total_stripped: number;
    patterns_detected: string[];
  };
  taint: { origin: string; trust_level: string; source_hash: string };
  memoryWrite: { committed: boolean; reason: string };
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
  const [engine, setEngine] = useState<'RETAIL_1P_DEDUCTION' | 'AGENTIC_COMMERCE_DISPUTE'>(
    'RETAIL_1P_DEDUCTION'
  );
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<V4RunResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gateStatus, setGateStatus] = useState<{
    state: 'IDLE' | 'HALTED_APPROVAL' | 'DRIFT_BLOCKED_403' | 'SEALED';
    message?: string;
  }>({ state: 'IDLE' });
  const [verifyStatus, setVerifyStatus] = useState<'IDLE' | 'VERIFIED' | 'TAMPER DETECTED — FAILED'>('IDLE');
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [freeUsed, setFreeUsed] = useState<number>(0);
  const [freeRemaining, setFreeRemaining] = useState<number>(3);
  const [ledgerRows, setLedgerRows] = useState<Array<Record<string, unknown>>>([]);
  const [agentCardPreview, setAgentCardPreview] = useState<Record<string, unknown> | null>(null);
  const [showCard, setShowCard] = useState(false);

  const refreshTelemetry = useCallback(async () => {
    try {
      const [uRes, lRes] = await Promise.all([
        fetch('/api/v4/usage'),
        fetch('/api/v4/ledger?limit=8'),
      ]);
      if (uRes.ok) {
        const u = (await uRes.json()) as any;
        if (u.free_audits) {
          setFreeUsed(Number(u.free_audits.used ?? 0));
          setFreeRemaining(Number(u.free_audits.remaining ?? 3));
        }
      }
      if (lRes.ok) {
        const l = (await lRes.json()) as any;
        setLedgerRows(Array.isArray(l.entries) ? l.entries : []);
      }
    } catch {
      // keep UI resilient when backend unreachable
    }
  }, []);

  useEffect(() => {
    void refreshTelemetry();
  }, [refreshTelemetry]);

  const executeRecovery = async (payload: Record<string, unknown>) => {
    setRunning(true);
    setErrorMsg(null);
    setVerifyStatus('IDLE');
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
            ? 'تم استهلاك التدقيقات المجانية الثلاثة (HTTP 402). أنشئ مفتاح وكيل بنسبة 20% دون دفعة مقدمة.'
            : data.message || 'HTTP 402: 3 free audits exhausted.'
        );
        setFreeUsed(3);
        setFreeRemaining(0);
        return;
      }
      if (!res.ok) {
        setErrorMsg(data.error || `HTTP ${res.status}`);
        return;
      }
      setRunResult(data as V4RunResponse);
      setGateStatus({
        state: data.state === 'HALTED_APPROVAL' ? 'HALTED_APPROVAL' : 'IDLE',
        message: data.exactEffectToken
          ? `Token ${data.exactEffectToken.tokenId} bound over recoverable_usd & bundle JCS hash.`
          : undefined,
      });
      if (data.quota) {
        setFreeUsed(Number(data.quota.free_audits_used ?? freeUsed));
        setFreeRemaining(Number(data.quota.free_audits_remaining ?? freeRemaining));
      }
      void refreshTelemetry();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error');
    } finally {
      setRunning(false);
    }
  };

  const runFixture = (item: V4FixtureItem) => {
    setEngine(item.engine);
    void executeRecovery(item.payload);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      void executeRecovery(parsed);
    } catch {
      setErrorMsg(isAr ? 'ملف JSON غير صالح.' : 'Invalid JSON upload.');
    }
  };

  const testOneByteDrift = async () => {
    if (!runResult?.exactEffectToken) return;
    const token = runResult.exactEffectToken;
    const res = await fetch('/api/v4/action-gate/verify', {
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
      message: `HTTP ${res.status}: ${data.error || data.reason || 'blocked'}`,
    });
  };

  const approveAndSeal = async () => {
    if (!runResult?.exactEffectToken) return;
    const token = runResult.exactEffectToken;
    const res = await fetch('/api/v4/action-gate/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, executionParams: token.params }),
    });
    const data = (await res.json()) as any;
    if (res.ok && data.state === 'SEALED') {
      setGateStatus({
        state: 'SEALED',
        message: `HTTP 200 SEALED at ${data.sealedAt}`,
      });
      setVerifyStatus('VERIFIED');
    } else {
      setGateStatus({ state: 'DRIFT_BLOCKED_403', message: data.error || `HTTP ${res.status}` });
    }
  };

  const simulateMerkleTamper = async () => {
    if (!runResult) return;
    const proof =
      runResult.retailArtifacts?.inclusionProof ?? runResult.agenticArtifacts?.inclusionProof;
    if (!proof) return;
    const leafPayload = runResult.retailArtifacts
      ? {
          kind: 'audit_summary',
          verdict: runResult.verdict,
          recoverableUsd: runResult.recoverableUsd + 1, // 1-byte tamper
          bundleJcsSha256: runResult.retailArtifacts.bundleJcsSha256,
        }
      : { step: 'INTENT_MANDATE', tampered: true };
    const res = await fetch('/api/v4/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leafPayload, proof }),
    });
    const data = (await res.json()) as any;
    setVerifyStatus(data.valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED');
  };

  const verifyCleanProof = async () => {
    if (!runResult) return;
    const proof =
      runResult.retailArtifacts?.inclusionProof ?? runResult.agenticArtifacts?.inclusionProof;
    if (!proof) return;
    const leafPayload = runResult.retailArtifacts
      ? {
          kind: 'audit_summary',
          verdict: runResult.verdict,
          recoverableUsd: runResult.recoverableUsd,
          bundleJcsSha256: runResult.retailArtifacts.bundleJcsSha256,
        }
      : JSON.parse(runResult.agenticArtifacts!.intentChainJson).leaves[0];
    const res = await fetch('/api/v4/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leafPayload, proof }),
    });
    const data = (await res.json()) as any;
    setVerifyStatus(data.valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED');
  };

  const generateAgentKey = async () => {
    const res = await fetch('/api/v4/agents/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentName: 'web-self-serve-agent',
        planTier: 'contingency_20pct',
        mode: 'live',
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as any;
      setApiKey(data.api_key);
      setErrorMsg(null);
    }
  };

  const loadAgentCard = async () => {
    const res = await fetch('/.well-known/agent.json');
    if (res.ok) {
      setAgentCardPreview((await res.json()) as Record<string, unknown>);
      setShowCard((s) => !s);
    }
  };

  return (
    <section
      aria-label="Sentinel Gateway v4.0 Autonomous Cash-Recovery Command Center"
      className="mb-6 rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-5"
    >
      {/* 1. Hero Command Center */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1.5 max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-elevated px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-pass-ink">
            <span>{isAr ? 'v4.0 وكيل استرداد نقدي ذاتي' : 'v4.0 AUTONOMOUS CASH-RECOVERY AGENT'}</span>
            <span className="text-fg-dim">|</span>
            <span>{isAr ? '$0 مقدمًا / 20% من المسترد' : '$0 Upfront / 20% Recovery Fee'}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-fg">
            {isAr
              ? 'استرداد خصومات التجزئة 1P ونزاعات التفويض الوكيل بإثبات تشفيري'
              : 'Autonomous Commercial Cash-Recovery & Cryptographic Dispute Agent'}
          </h2>
          <p className="text-xs sm:text-sm text-fg-muted">
            {isAr
              ? 'تشغيل مباشر بدون تسجيل دخول: 3 تدقيقات مجانية، ثم $15 للتدقيق أو $0 مقدمًا بنظام 20% على المبالغ المستردة.'
              : '100% ungated live sandbox: 3 free recovery audits, then $15.00 USD/audit or $49.00/dossier ($0.00 under 20% contingency). Discovery & /verify/:id free forever.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-md border border-border bg-elevated px-2.5 py-1 font-mono text-fg">
            {isAr ? 'المتبقي مجانًا:' : 'Free audits:'}{' '}
            <Ltr>
              {freeRemaining}/3 ({freeUsed} used)
            </Ltr>
          </span>
          <label className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-2.5 py-1 cursor-pointer hover:bg-subtle text-fg">
            <Upload className="w-3.5 h-3.5" />
            <span>{isAr ? 'رفع JSON' : 'Upload JSON'}</span>
            <input type="file" accept="application/json" className="sr-only" onChange={handleFileUpload} />
          </label>
        </div>
      </div>

      {/* Engine Toggle + 1-Click Fixtures */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setEngine('RETAIL_1P_DEDUCTION')}
            className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
              engine === 'RETAIL_1P_DEDUCTION'
                ? 'border-pass-ink bg-subtle text-fg'
                : 'border-border bg-elevated text-fg-muted hover:text-fg'
            }`}
          >
            {isAr
              ? 'المحرك 1: خصومات التجزئة 1P (أمازون / وولمارت / تارجت)'
              : 'Engine 1: Retail 1P Deductions (Amazon -SC / Walmart OTIF / Target)'}
          </button>
          <button
            type="button"
            onClick={() => setEngine('AGENTIC_COMMERCE_DISPUTE')}
            className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
              engine === 'AGENTIC_COMMERCE_DISPUTE'
                ? 'border-info-ink bg-subtle text-fg'
                : 'border-border bg-elevated text-fg-muted hover:text-fg'
            }`}
          >
            {isAr
              ? 'المحرك 2: VAMP وتفويضات التجارة الوكيلة (Visa 4.1.23)'
              : 'Engine 2: VAMP & Agentic Mandate Disputes (Visa 4.1.23 / AP2 / ACP)'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          {V4_FIXTURES.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={running}
              onClick={() => runFixture(item)}
              className="flex flex-col items-start gap-1 rounded-lg border border-border bg-elevated p-3 text-start hover:border-border-strong transition-colors disabled:opacity-50"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-info-ink">
                  {isAr ? item.badgeAr : item.badgeEn}
                </span>
                <Play className="w-3.5 h-3.5 text-fg-muted" />
              </div>
              <span className="text-xs font-semibold text-fg">
                {isAr ? item.labelAr : item.labelEn}
              </span>
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-block-ink bg-elevated p-3 text-xs text-block-ink flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 2. Live Autonomous Agent Trace & CaMeL Quarantine Panel */}
      {runResult && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-lg border border-border bg-elevated p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg">
                {isAr ? 'تتبع الوكيل الذاتي وحجر CaMeL' : 'Live ReAct Trace & CaMeL Quarantine'}
              </h3>
              <span className="font-mono text-[11px] text-fg-muted">
                <Ltr>{runResult.elapsedMs}ms</Ltr>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded border border-border bg-surface p-2">
                <div className="text-[10px] text-fg-muted">{isAr ? 'القرار' : 'Verdict'}</div>
                <div className="font-mono font-bold text-pass-ink">{runResult.verdict}</div>
              </div>
              <div className="rounded border border-border bg-surface p-2">
                <div className="text-[10px] text-fg-muted">{isAr ? 'القابل للاسترداد' : 'Recoverable'}</div>
                <div className="font-mono font-bold text-fg">
                  <Ltr>${runResult.recoverableUsd.toLocaleString()}</Ltr>
                </div>
              </div>
              <div className="rounded border border-border bg-surface p-2">
                <div className="text-[10px] text-fg-muted">{isAr ? 'الثقة المركبة' : 'Confidence (C >= 0.88)'}</div>
                <div className="font-mono font-bold text-fg">
                  <Ltr>{runResult.confidence.composite.toFixed(3)}</Ltr>
                </div>
              </div>
              <div className="rounded border border-border bg-surface p-2">
                <div className="text-[10px] text-fg-muted">{isAr ? 'حظر حقن التعليمات' : 'CaMeL Telemetry'}</div>
                <div className={`font-mono font-bold ${runResult.injectionTelemetry.blocked ? 'text-hold-ink' : 'text-pass-ink'}`}>
                  {runResult.injectionTelemetry.blocked
                    ? `BLOCKED (${runResult.injectionTelemetry.total_stripped})`
                    : 'CLEAN (0)'}
                </div>
              </div>
            </div>
            <ol className="space-y-1.5 text-[11px]">
              {runResult.agentTrace.map((t) => (
                <li key={t.step} className="rounded border border-border bg-surface px-2.5 py-1.5 flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono font-semibold text-info-ink">#{t.step} {t.tool_called}</span>
                    <div className="text-fg-muted">{t.action_taken}</div>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-fg-dim">
                    <Ltr>{t.taint_status} · {t.ms}ms</Ltr>
                  </span>
                </li>
              ))}
            </ol>
          </div>

          {/* 3. Exact-Effect Approvals & 1-Byte Drift Kill Switch + Verifier */}
          <div className="rounded-lg border border-border bg-elevated p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg">
                {isAr ? 'بوابة الأثر الدقيق واختبار التلاعب' : 'Exact-Effect Gate (403) & Merkle Verifier'}
              </h3>
              <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-[10px] text-hold-ink">
                {gateStatus.state === 'IDLE' ? runResult.state : gateStatus.state}
              </span>
            </div>

            {runResult.exactEffectToken && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={testOneByteDrift}
                  className="inline-flex items-center gap-1.5 rounded-md border border-block-ink bg-surface px-3 py-1.5 text-xs font-semibold text-block-ink hover:bg-subtle"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>{isAr ? 'اختبار انحراف بايت واحد (403)' : 'Test 1-Byte Parameter Drift (403)'}</span>
                </button>
                <button
                  type="button"
                  onClick={approveAndSeal}
                  className="inline-flex items-center gap-1.5 rounded-md border border-pass-ink bg-surface px-3 py-1.5 text-xs font-semibold text-pass-ink hover:bg-subtle"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isAr ? 'موافقة وختم' : 'Approve & Seal'}</span>
                </button>
              </div>
            )}

            {gateStatus.message && (
              <div className="rounded border border-border bg-surface p-2 font-mono text-[11px] text-fg-muted break-all">
                <Ltr>{gateStatus.message}</Ltr>
              </div>
            )}

            {/* Free Forever Merkle Verifier */}
            <div className="rounded border border-border bg-surface p-2.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-fg">
                  {isAr ? 'التحقق الحر /verify/:id (RFC 6962)' : 'Free Forever /verify/:id (RFC 6962)'}
                </span>
                {verifyStatus === 'VERIFIED' && (
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-pass-ink">
                    <CheckCircle2 className="w-3.5 h-3.5" /> VERIFIED
                  </span>
                )}
                {verifyStatus === 'TAMPER DETECTED — FAILED' && (
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-block-ink">
                    <XCircle className="w-3.5 h-3.5" /> TAMPER DETECTED — FAILED
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={verifyCleanProof}
                  className="rounded border border-border bg-elevated px-2.5 py-1 text-[11px] font-medium text-fg hover:bg-subtle"
                >
                  {isAr ? 'تحقق من الإثبات السليم' : 'Verify Clean Proof'}
                </button>
                <button
                  type="button"
                  onClick={simulateMerkleTamper}
                  className="rounded border border-hold-ink bg-elevated px-2.5 py-1 text-[11px] font-medium text-hold-ink hover:bg-subtle"
                >
                  {isAr ? 'محاكاة تلاعب بايت واحد' : 'Simulate 1-Byte Tamper'}
                </button>
              </div>
            </div>

            {/* Downloadable Dispute Packet */}
            {runResult.retailArtifacts && (
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => downloadText(`${runResult.caseId}.json`, runResult.retailArtifacts!.payloadJson, 'application/json')}
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-fg hover:bg-subtle"
                >
                  <Download className="w-3 h-3" /> JSON
                </button>
                <button
                  type="button"
                  onClick={() => downloadText(`${runResult.caseId}.csv`, runResult.retailArtifacts!.payloadCsv, 'text/csv')}
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-fg hover:bg-subtle"
                >
                  <Download className="w-3 h-3" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => downloadText(`${runResult.caseId}.html`, runResult.retailArtifacts!.rebuttalHtml, 'text/html')}
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-fg hover:bg-subtle"
                >
                  <Download className="w-3 h-3" /> .html
                </button>
                <button
                  type="button"
                  onClick={() => downloadText(`${runResult.caseId}.eml`, runResult.retailArtifacts!.rebuttalEml, 'message/rfc822')}
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-fg hover:bg-subtle"
                >
                  <Download className="w-3 h-3" /> .eml
                </button>
                <button
                  type="button"
                  onClick={() => downloadText(`${runResult.caseId}.ics`, runResult.retailArtifacts!.deadlineIcs, 'text/calendar')}
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-fg hover:bg-subtle"
                >
                  <Download className="w-3 h-3" /> .ics
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. Economics, Self-Serve API Key, Ledger & A2A Card Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs border-t border-border pt-4">
        <div className="rounded-lg border border-border bg-elevated p-3 space-y-1.5">
          <div className="font-bold text-fg">
            {isAr ? 'التسعير الشفاف للاسترداد الذاتي' : '$0-Upfront / 20% Contingency & Toll-Gate'}
          </div>
          <div className="text-fg-muted space-y-0.5 text-[11px]">
            <div>• Discovery &amp; /verify/:id: <strong className="text-pass-ink">$0.00 forever</strong></div>
            <div>• Unauthenticated trial: <strong>3 free recovery audits</strong></div>
            <div>• Automated MCP/A2A audit: <strong>$15.00 USD</strong></div>
            <div>• Cryptographic dossier: <strong>$49.00 USD</strong> ($0 under 20% contingency)</div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-elevated p-3 space-y-2">
          <div className="font-bold text-fg">
            {isAr ? 'مفتاح وكيل ذاتي الخدمة وبطاقة A2A' : 'Self-Serve Agent Key & A2A Card'}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={generateAgentKey}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-fg hover:bg-subtle"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{isAr ? 'إنشاء مفتاح API' : 'Generate API Key'}</span>
            </button>
            <button
              type="button"
              onClick={loadAgentCard}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-fg hover:bg-subtle"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>/.well-known/agent.json</span>
            </button>
          </div>
          {apiKey && (
            <div className="rounded border border-pass-ink bg-surface px-2 py-1 font-mono text-[10px] text-pass-ink break-all">
              <Ltr>{apiKey}</Ltr>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-elevated p-3 space-y-1.5">
          <div className="font-bold text-fg">
            {isAr ? 'دفتر الاسترداد غير القابل للتعديل' : 'Append-Only Recovery Ledger (no qa_smoke)'}
          </div>
          <div className="text-[11px] text-fg-muted font-mono">
            {ledgerRows.length === 0
              ? isAr ? 'لا توجد قيود بعد.' : 'No live entries yet.'
              : `${ledgerRows.length} recent record(s) · latest ${String(ledgerRows[0]?.verdict ?? '')} ($${String(ledgerRows[0]?.recoverable_usd ?? 0)})`}
          </div>
        </div>
      </div>

      {showCard && agentCardPreview && (
        <pre className="rounded-lg border border-border bg-elevated p-3 text-[11px] font-mono text-fg-muted overflow-auto max-h-48">
          <Ltr>{JSON.stringify(agentCardPreview, null, 2)}</Ltr>
        </pre>
      )}

      {/* 6. Honest Telemetry & Limitations Footer */}
      <footer className="border-t border-border pt-3 text-[11px] text-fg-muted flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <strong>Honest Disclosures:</strong> $0 ARR · 0 paying clients · Synthetic test fixtures ·
          Historical extraction baseline: 26s vs deterministic fast-path{' '}
          <Ltr>{runResult ? `${runResult.elapsedMs}ms` : 'UNKNOWN'}</Ltr> · External LLM cost: UNKNOWN.
        </div>
        <div className="text-fg-dim">
          Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.
        </div>
      </footer>
    </section>
  );
}
