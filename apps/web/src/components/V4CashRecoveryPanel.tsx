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
  storage_mode?: string;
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
  const [engine, setEngine] = useState<'AGENTIC_COMMERCE_DISPUTE' | 'RETAIL_1P_DEDUCTION'>(
    'AGENTIC_COMMERCE_DISPUTE'
  );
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
  const [verifyStatus, setVerifyStatus] = useState<'IDLE' | 'VERIFIED' | 'TAMPER DETECTED — FAILED'>('IDLE');
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [freeUsed, setFreeUsed] = useState<number>(0);
  const [freeRemaining, setFreeRemaining] = useState<number>(3);
  const [storageMode, setStorageMode] = useState<string>('memory_fallback');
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
        if (u.storage_mode) setStorageMode(String(u.storage_mode));
      }
      if (lRes.ok) {
        const l = (await lRes.json()) as any;
        setLedgerRows(Array.isArray(l.entries) ? l.entries : []);
        if (l.storage_mode) setStorageMode(String(l.storage_mode));
      }
    } catch {
      // keep UI resilient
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
      if (data.storage_mode) setStorageMode(String(data.storage_mode));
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

  const sealPreCheckoutMandate = async () => {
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
        if (data.storage_mode) setStorageMode(String(data.storage_mode));
        void refreshTelemetry();
      } else {
        setErrorMsg(data.error || `HTTP ${res.status}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Seal failed');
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
      void executeRecovery(JSON.parse(text) as Record<string, unknown>);
    } catch {
      setErrorMsg(isAr ? 'ملف JSON غير صالح.' : 'Invalid JSON upload.');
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
      message: `HTTP ${res.status}: ${data.error || data.reason || 'blocked'}`,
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
      setGateStatus({ state: 'SEALED', message: `HTTP 200 SEALED at ${data.sealedAt}` });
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
      aria-label="Sentinel Gateway v4.0.0-final Agentic-Commerce Liability Clearinghouse"
      className="mb-6 rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1.5 max-w-3xl">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-border bg-elevated px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-pass-ink">
            <span>{isAr ? 'v4.0.0-final غرفة مقاصة التزامات التجارة الوكيلة' : 'v4.0.0-final AGENTIC-COMMERCE LIABILITY CLEARINGHOUSE'}</span>
            <span className="text-fg-dim">|</span>
            <span>{isAr ? '$0.05 ختم · $0 مقدمًا / 20%' : '$0.05 Mandate Seal · $0 Upfront / 20% Fee'}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-fg">
            {isAr
              ? 'إثبات التفويض قبل الدفع واسترداد النزاعات التجارية بإثبات تشفيري'
              : 'Autonomous Agentic-Commerce Liability Clearinghouse & Cash-Recovery Agent'}
          </h2>
          <p className="text-xs sm:text-sm text-fg-muted">
            {isAr
              ? 'ختم تفويض ما قبل الدفع ($0.05) + 3 تدقيقات مجانية، ثم $15 للتدقيق و$49 للملف ($0 ضمن نظام 20%).'
              : 'Pre-checkout Visa 4.1.23 / AP2 / ACP / EMVCo seal ($0.05), 3 free recovery audits, then $15/audit & $49/dossier ($0 under 20% contingency).'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={sealPreCheckoutMandate}
            className="inline-flex items-center gap-1.5 rounded-md border border-pass-ink bg-elevated px-3 py-1.5 font-semibold text-pass-ink hover:bg-subtle"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{isAr ? 'ختم تفويض ($0.05)' : 'Seal Pre-Checkout Mandate ($0.05)'}</span>
          </button>
          <span className="rounded-md border border-border bg-elevated px-2.5 py-1 font-mono text-fg">
            {isAr ? 'مجاني:' : 'Free:'}{' '}
            <Ltr>
              {freeRemaining}/3 ({freeUsed})
            </Ltr>
          </span>
          <label className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-2.5 py-1 cursor-pointer hover:bg-subtle text-fg">
            <Upload className="w-3.5 h-3.5" />
            <span>{isAr ? 'رفع' : 'Upload'}</span>
            <input type="file" accept="application/json" className="sr-only" onChange={handleFileUpload} />
          </label>
        </div>
      </div>

      {sealResult && (
        <div className="rounded-lg border border-pass-ink bg-elevated p-3 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="space-y-0.5">
            <div className="font-semibold text-pass-ink">
              {isAr ? 'تم ختم التفويض بنجاح ($0.05)' : 'Pre-Checkout Mandate Sealed ($0.05 Toll Recorded)'}
              {' · '}
              <Ltr>{sealResult.ms}ms</Ltr>
            </div>
            <div className="font-mono text-[11px] text-fg-muted break-all">
              <Ltr>{sealResult.token} · Merkle {sealResult.merkleRoot.slice(0, 20)}...</Ltr>
            </div>
          </div>
          <a
            href={sealResult.verifyUrl}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 rounded border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-info-ink hover:bg-subtle"
          >
            <Ltr>/verify/...</Ltr>
          </a>
        </div>
      )}

      {/* Engine Tabs + 4 Fixtures */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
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
              ? 'البطل 1: تفويضات التجارة الوكيلة (Visa 4.1.23 / AP2 / ACP / VAMP)'
              : 'Hero #1: Agentic Commerce Mandate & VAMP Clearinghouse (Default)'}
          </button>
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
              ? 'البطل 2: استرداد خصومات التجزئة 1P (أمازون / وولمارت / تارجت)'
              : 'Hero #2: Retail 1P Deductions (Amazon -SC / Walmart OTIF / Target)'}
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
        <div role="alert" className="rounded-lg border border-block-ink bg-elevated p-3 text-xs text-block-ink flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Trace + Gate */}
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
                <div className="font-mono font-bold text-pass-ink break-all">{runResult.verdict}</div>
              </div>
              <div className="rounded border border-border bg-surface p-2">
                <div className="text-[10px] text-fg-muted">{isAr ? 'المبلغ المسترد' : 'Recoverable / Defensible'}</div>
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
                <div className="text-[10px] text-fg-muted">{isAr ? 'حجر CaMeL' : 'CaMeL Telemetry'}</div>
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

          <div className="rounded-lg border border-border bg-elevated p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-fg">
                {isAr ? 'بوابة الأثر الدقيق (403) والتحقق' : 'Exact-Effect Gate (403) & Merkle Verifier'}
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
                  <span>{isAr ? 'اختبار انحراف بايت واحد (403)' : 'Test 1-Byte Parameter Drift (HTTP 403)'}</span>
                </button>
                <button
                  type="button"
                  onClick={approveAndSeal}
                  className="inline-flex items-center gap-1.5 rounded-md border border-pass-ink bg-surface px-3 py-1.5 text-xs font-semibold text-pass-ink hover:bg-subtle"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isAr ? 'موافقة وختم Merkle' : 'Approve & Merkle Seal'}</span>
                </button>
              </div>
            )}

            {gateStatus.message && (
              <div className="rounded border border-border bg-surface p-2 font-mono text-[11px] text-fg-muted break-all">
                <Ltr>{gateStatus.message}</Ltr>
              </div>
            )}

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
                  onClick={() => verifyProof(false)}
                  className="rounded border border-border bg-elevated px-2.5 py-1 text-[11px] font-medium text-fg hover:bg-subtle"
                >
                  {isAr ? 'تحقق سليم' : 'Verify Clean Proof'}
                </button>
                <button
                  type="button"
                  onClick={() => verifyProof(true)}
                  className="rounded border border-hold-ink bg-elevated px-2.5 py-1 text-[11px] font-medium text-hold-ink hover:bg-subtle"
                >
                  {isAr ? 'محاكاة تلاعب بايت واحد' : 'Simulate 1-Byte Tamper (FAIL)'}
                </button>
                {runResult.verify_url && (
                  <a
                    href={runResult.verify_url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded border border-border bg-elevated px-2.5 py-1 font-mono text-[11px] text-info-ink hover:bg-subtle"
                  >
                    <Ltr>Open /verify/:id</Ltr>
                  </a>
                )}
              </div>
            </div>

            {runResult.retailArtifacts && (
              <div className="flex flex-wrap gap-1.5 text-[11px]">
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
                    className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-fg hover:bg-subtle"
                  >
                    <Download className="w-3 h-3" /> .{ext}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Protocol & Toll-Gate Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs border-t border-border pt-4">
        <div className="rounded-lg border border-border bg-elevated p-3 space-y-1">
          <div className="font-bold text-fg">
            {isAr ? 'نموذج التسعير (6 أدوات MCP)' : '6 Priced MCP Tools & Toll-Gate'}
          </div>
          <div className="text-fg-muted text-[11px] space-y-0.5">
            <div>• list_policy_packs / verify_proof / get_usage: <strong className="text-pass-ink">$0.00</strong></div>
            <div>• seal_agentic_mandate: <strong>$0.05 USD</strong></div>
            <div>• audit_recovery_case: <strong>$15.00 USD</strong> (3 free)</div>
            <div>• generate_dispute_dossier: <strong>$49.00</strong> ($0 @ 20%)</div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-elevated p-3 space-y-2">
          <div className="font-bold text-fg">
            {isAr ? 'مفتاح الوكيل وبطاقة A2A' : 'Self-Serve Key, Webhook & A2A Card'}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={generateAgentKey}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-fg hover:bg-subtle"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{isAr ? 'مفتاح API' : 'Generate API Key'}</span>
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
          <div className="font-mono text-[10px] text-fg-dim">
            <Ltr>POST /api/v4/webhooks/ingest (X-Sentinel-Signature HMAC-SHA256)</Ltr>
          </div>
          {apiKey && (
            <div className="rounded border border-pass-ink bg-surface px-2 py-1 font-mono text-[10px] text-pass-ink break-all">
              <Ltr>{apiKey}</Ltr>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-elevated p-3 space-y-1.5">
          <div className="font-bold text-fg">
            {isAr ? 'دفتر الاسترداد (بدون qa_smoke)' : 'Append-Only Ledger (no qa_smoke)'}
          </div>
          <div className="text-[11px] text-fg-muted font-mono">
            storage_mode: <Ltr>{storageMode}</Ltr> ·{' '}
            {ledgerRows.length === 0
              ? isAr ? 'لا قيود بعد' : '0 live entries'
              : `${ledgerRows.length} entries`}
          </div>
        </div>
      </div>

      {showCard && agentCardPreview && (
        <pre className="rounded-lg border border-border bg-elevated p-3 text-[11px] font-mono text-fg-muted overflow-auto max-h-48">
          <Ltr>{JSON.stringify(agentCardPreview, null, 2)}</Ltr>
        </pre>
      )}

      <footer className="border-t border-border pt-3 text-[11px] text-fg-muted flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <strong>Honest Disclosures:</strong> $0 ARR · 0 paying clients · Synthetic test fixtures ·
          storage_mode=<Ltr>{storageMode}</Ltr> · Latency{' '}
          <Ltr>{runResult ? `${runResult.elapsedMs}ms` : 'UNKNOWN'}</Ltr> · External LLM cost: UNKNOWN.
        </div>
        <div className="text-fg-dim">
          Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.
        </div>
      </footer>
    </section>
  );
}
