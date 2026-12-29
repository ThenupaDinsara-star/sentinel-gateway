import React, { useState, useRef, useReducer, useMemo, useCallback, useEffect, Suspense, lazy } from 'react';
import {
  Play,
  Square,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Download,
  ExternalLink,
  ChevronDown,
  Plus,
  CornerDownRight,
  Clock,
  BookmarkPlus,
  Check,
  FileWarning,
  Zap,
} from 'lucide-react';
import {
  apiRequest,
  postJson,
  resolveApiUrl,
  safeHref,
  streamAgentRun,
  type AgentSseEvent,
} from '../lib/api';
import {
  AGENT_PRESETS,
  SYNTHETIC_UCP600_DISCREPANT,
  type AgentPreset,
} from '../lib/presets';
import {
  DICTIONARY,
  Ltr,
  Money,
  formatDate,
  formatNumber,
  type Locale,
  type TranslationKey,
  type WorkspaceId,
} from '../i18n/index';
import { agentReducer, INITIAL_AGENT_STATE } from '../state/agentMachine';
import { EvidenceGraphPanel } from '../components/EvidenceGraphPanel';
export { EvidenceGraphPanel };

export function formatGateTiming(ms: number, locale: Locale): string {
  const elapsed = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  return elapsed < 1 ? '<1ms' : `${formatNumber(elapsed, locale, 0)}ms`;
}
import {
  Badge,
  Button,
  CodeBlock,
  Disclosure,
  HashChip,
  verdictTone,
} from '../components/ui';

const BundleAuditModal = lazy(() =>
  import('../components/BundleAuditModal').then((m) => ({ default: m.BundleAuditModal }))
);
const DisputePacketDrawer = lazy(() =>
  import('../components/DisputePacketDrawer').then((m) => ({ default: m.DisputePacketDrawer }))
);
import { V4CashRecoveryPanel } from '../components/V4CashRecoveryPanel';
const ZkBlindPanel = React.lazy(() =>
  import('../components/ZkBlindPanel').then((m) => ({ default: m.ZkBlindPanel }))
);

type ViewTab = 'overview' | 'document' | 'rules' | 'proof';
type DocSubMode = 'formatted' | 'edit' | 'json';
type CaseListMode = 'sample' | 'live';
type GateId = 'sanitize' | 'extract' | 'law' | 'verify' | 'seal';

interface LiveCaseItem {
  case_id: string;
  run_id: string;
  invoice_number: string;
  pack_id: string;
  corridor: string;
  verdict: string;
  currency: string;
  exposure_amount: number;
  workflow_status: string;
  counterparty?: string | null;
  created_at?: string;
  share_url?: string;
  certificate_url?: string;
}

const GATE_STAGES: ReadonlyArray<{
  id: GateId;
  index: number;
  labelKey: 'gateSanitize' | 'gateExtract' | 'gateRules' | 'gateVerify' | 'gateSeal';
}> = [
  { id: 'sanitize', index: 1, labelKey: 'gateSanitize' },
  { id: 'extract', index: 2, labelKey: 'gateExtract' },
  { id: 'law', index: 3, labelKey: 'gateRules' },
  { id: 'verify', index: 4, labelKey: 'gateVerify' },
  { id: 'seal', index: 5, labelKey: 'gateSeal' },
];

function presetNumericAmount(p: AgentPreset): { amount: number; currency: string } {
  const inv = p.body.invoice as Record<string, unknown> | undefined;
  if (inv && typeof inv.total_amount_due === 'number') {
    return { amount: inv.total_amount_due, currency: String(inv.currency ?? 'USD') };
  }
  const pkt = p.body.packet as Record<string, Record<string, unknown>> | undefined;
  if (pkt?.commercial_invoice && typeof pkt.commercial_invoice.amount === 'number') {
    return {
      amount: pkt.commercial_invoice.amount,
      currency: String(pkt.commercial_invoice.currency ?? 'USD'),
    };
  }
  const doc = p.body.document as Record<string, unknown> | undefined;
  if (doc && typeof doc.grossTotal === 'number') {
    return { amount: doc.grossTotal, currency: String(doc.currency ?? 'AED') };
  }
  return { amount: 0, currency: 'USD' };
}

function classifyEventStage(ev: AgentSseEvent): GateId {
  const tool = String(ev.data?.tool ?? '').toLowerCase();
  const rationale = String(ev.data?.rationale ?? '').toLowerCase();
  if (
    ev.type === 'agent.guardrail' ||
    tool.includes('firewall') ||
    tool.includes('sanitize') ||
    rationale.includes('sanitiz')
  ) {
    return 'sanitize';
  }
  if (tool.includes('extract') || tool.includes('confidence') || ev.type === 'agent.plan') {
    return 'extract';
  }
  if (ev.type === 'agent.self_correction' || tool.includes('counter') || tool.includes('rebuttal')) {
    return 'verify';
  }
  if (
    ev.type === 'agent.complete' ||
    tool.includes('merkle') ||
    tool.includes('proof') ||
    tool.includes('certificate')
  ) {
    return 'seal';
  }
  return 'law';
}

function daysBetween(startIso?: string, endIso?: string): number | null {
  if (!startIso || !endIso) return null;
  const a = Date.parse(startIso);
  const b = Date.parse(endIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function buildChecklistForPreset(
  p: AgentPreset
): Array<{ code: string; descKey: TranslationKey; advisory?: boolean }> {
  const pack = String(p.body.packId ?? '');
  if (pack === 'fmc541') {
    return [
      { code: '§ 541.7', descKey: 'ruleFmc5417' },
      { code: '§ 541.6(e)', descKey: 'ruleFmc5416e' },
      { code: '§ 541.6(c)', descKey: 'ruleFmc5416c' },
      { code: '§ 541.4', descKey: 'ruleFmc5414', advisory: true },
      { code: 'RFC 6962', descKey: 'ruleMerkle' },
    ];
  }
  if (pack === 'ucp600') {
    return [
      { code: 'MT700', descKey: 'ruleUcpMt700' },
      { code: 'Art. 14(c)', descKey: 'ruleUcp14c' },
      { code: 'Art. 28', descKey: 'ruleUcp28' },
      { code: 'Art. 20', descKey: 'ruleUcp20' },
      { code: 'RFC 6962', descKey: 'ruleMerkle' },
    ];
  }
  return [
    { code: 'MOD_04', descKey: 'rulePintMod04' },
    { code: 'MOD_07', descKey: 'rulePintMod07' },
    { code: 'MD 197', descKey: 'rulePintMd197' },
    { code: 'C >= 0.88', descKey: 'rulePintGate' },
    { code: 'UBL 2.1', descKey: 'rulePintXml' },
  ];
}

export function AgentMissionControl({
  locale,
  onNavigate,
  onRunCreated,
}: {
  locale: Locale;
  onNavigate?: (id: WorkspaceId) => void;
  onRunCreated?: (run: {
    runId: string;
    leafPayload?: unknown;
    proof?: unknown;
    checkpoint?: unknown;
    packId?: string;
  }) => void;
}) {
  const dict = DICTIONARY[locale];
  const ar = locale === 'ar';

  const [selectedPreset, setSelectedPreset] = useState<string>(AGENT_PRESETS[0].id);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [caseMode, setCaseMode] = useState<CaseListMode>('sample');
  const [liveCases, setLiveCases] = useState<LiveCaseItem[]>([]);
  const [liveLoaded, setLiveLoaded] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  const [viewTab, setViewTab] = useState<ViewTab>('overview');
  const [docSubMode, setDocSubMode] = useState<DocSubMode>('formatted');
  const [goalText, setGoalText] = useState<string>(String(AGENT_PRESETS[0].body.goal ?? ''));
  const [intakeText, setIntakeText] = useState<string>(JSON.stringify(AGENT_PRESETS[0].body, null, 2));

  const [bundleOpen, setBundleOpen] = useState(false);
  const [disputeCaseId, setDisputeCaseId] = useState<string | null>(null);
  const [savingCase, setSavingCase] = useState(false);
  const [savedCaseId, setSavedCaseId] = useState<string | null>(null);

  const [fsm, dispatch] = useReducer(agentReducer, INITIAL_AGENT_STATE);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const [resumeJson, setResumeJson] = useState<string>(
    JSON.stringify({ packet: { mt700: SYNTHETIC_UCP600_DISCREPANT.mt700 } }, null, 2)
  );
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [fallbackRunning, setFallbackRunning] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);

  const currentPreset: AgentPreset =
    AGENT_PRESETS.find((p) => p.id === selectedPreset) ?? AGENT_PRESETS[0];

  const selectedAmount = useMemo(() => presetNumericAmount(currentPreset), [currentPreset]);

  // Separate honest USD and AED totals (never silently blend currencies!)
  const sampleTotals = useMemo(() => {
    let usd = 0;
    let aed = 0;
    for (const p of AGENT_PRESETS) {
      const { amount, currency } = presetNumericAmount(p);
      if (currency.toUpperCase() === 'AED') aed += amount;
      else usd += amount;
    }
    return { usd, aed };
  }, []);

  const loadLiveCases = useCallback(async () => {
    const res = await apiRequest<{ items?: LiveCaseItem[] }>('/v1/cases?source=live&limit=20');
    setLiveCases(Array.isArray(res.data?.items) ? res.data.items : []);
    setLiveLoaded(true);
  }, []);

  useEffect(() => {
    if (switcherOpen && caseMode === 'live' && !liveLoaded) {
      void loadLiveCases();
    }
  }, [switcherOpen, caseMode, liveLoaded, loadLiveCases]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const loadPreset = useCallback(
    (preset: AgentPreset) => {
      abortRef.current?.abort();
      abortRef.current = null;
      const nextReq = Math.max(requestIdRef.current, fsm.requestId) + 1;
      requestIdRef.current = nextReq;
      setSelectedPreset(preset.id);
      setGoalText(String(preset.body.goal ?? ''));
      setIntakeText(JSON.stringify(preset.body, null, 2));
      setResumeError(null);
      setSavedCaseId(null);
      setViewTab('overview');
      setDocSubMode('formatted');
      setSwitcherOpen(false);
      dispatch({ type: 'RESET', requestId: nextReq });
    },
    [fsm.requestId]
  );

  const handleLaunch = useCallback(
    async (overrideBody?: Record<string, unknown>) => {
      setResumeError(null);
      setSavedCaseId(null);

      let body: Record<string, unknown>;
      if (overrideBody) {
        body = { ...overrideBody };
      } else {
        try {
          const parsed = JSON.parse(intakeText);
          body =
            parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? { ...(parsed as Record<string, unknown>) }
              : { rawText: intakeText, packId: 'auto' };
        } catch {
          body = { rawText: intakeText, goal: goalText || intakeText.slice(0, 240), packId: 'auto' };
        }
        if (goalText.trim()) body.goal = goalText.trim();
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      const reqId = Math.max(requestIdRef.current, fsm.requestId) + 1;
      requestIdRef.current = reqId;
      dispatch({ type: 'START', requestId: reqId });

      let lastTaskId = '';
      const streamRes = await streamAgentRun(
        body,
        (ev) => {
          if (reqId !== requestIdRef.current) return;
          if (ev.taskId) lastTaskId = ev.taskId;
          dispatch({ type: 'SSE_EVENT', requestId: reqId, event: ev });
        },
        ctrl.signal
      );

      if (reqId !== requestIdRef.current) return;

      if (!streamRes.ok) {
        if (streamRes.aborted) {
          dispatch({ type: 'CANCEL', requestId: reqId });
        } else {
          dispatch({ type: 'FAIL', requestId: reqId, error: streamRes.error || 'Audit failed.' });
        }
        return;
      }

      if (lastTaskId) {
        const detail = await apiRequest<Record<string, unknown>>(
          `/v1/agent/runs/${encodeURIComponent(lastTaskId)}`
        );
        if (reqId !== requestIdRef.current) return;
        if (detail.meta.ok && detail.data && typeof detail.data === 'object') {
          const full = detail.data;
          dispatch({ type: 'RESOLVE', requestId: reqId, record: full });
          if (typeof full.taskId === 'string' && onRunCreated && full.merkleRoot) {
            onRunCreated({
              runId: full.taskId,
              leafPayload: full.leafPayload ?? full.leaf_payload,
              proof: full.merkleProof ?? full.merkle_proof,
              checkpoint: full.checkpoint,
              packId: typeof full.packId === 'string' ? full.packId : undefined,
            });
          }
        }
      }
    },
    [fsm.requestId, goalText, intakeText, onRunCreated]
  );

  // 1-click deterministic fallback when LLM orchestrator is unavailable/times out
  const runDeterministicFallback = useCallback(async () => {
    setFallbackRunning(true);
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(intakeText) as Record<string, unknown>;
    } catch {
      parsed = currentPreset.body;
    }
    const doc = (parsed.document ?? parsed.invoice ?? parsed.packet ?? currentPreset.body.document ?? currentPreset.body.invoice ?? {}) as Record<string, unknown>;
    const minConfidence = typeof parsed.minConfidence === 'number' ? parsed.minConfidence : 0.96;

    const reqId = Math.max(requestIdRef.current, fsm.requestId) + 1;
    requestIdRef.current = reqId;
    dispatch({ type: 'START', requestId: reqId });

    const res = await postJson<Record<string, unknown>>('/v1/validate', {
      document: doc,
      minConfidence,
    });
    setFallbackRunning(false);
    if (reqId !== requestIdRef.current) return;

    if (res.error) {
      dispatch({ type: 'FAIL', requestId: reqId, error: res.error });
      return;
    }

    const d = res.data;
    const breaches = Array.isArray(d.breaches) ? d.breaches : [];
    const status = String(d.status ?? 'PASS');
    dispatch({
      type: 'RESOLVE',
      requestId: reqId,
      record: {
        taskId: String(d.sha256_manifest ?? 'validate-fallback').slice(0, 24),
        status: status === 'HUMAN_REVIEW_REQUIRED' ? 'HUMAN_REVIEW_REQUIRED' : 'COMPLETED',
        verdict: status,
        killSwitchTriggered: d.kill_switch_triggered === true,
        totalExposure: Number(d.penalty_exposure_aed ?? 0),
        currency: String(doc.currency ?? selectedAmount.currency),
        findings: breaches,
        merkleRoot: typeof d.sha256_manifest === 'string' ? d.sha256_manifest : null,
        persisted: (d.ledger as Record<string, unknown> | undefined)?.persisted,
        deterministicFallback: true,
      },
    });
  }, [currentPreset.body, fsm.requestId, intakeText, selectedAmount.currency]);

  const handleStop = useCallback(() => {
    const activeReq = requestIdRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: 'CANCEL', requestId: activeReq });
  }, []);

  const handleResume = useCallback(async () => {
    if (fsm.status !== 'input_required') return;
    setResumeError(null);
    let patch: Record<string, unknown>;
    try {
      patch = JSON.parse(resumeJson);
    } catch {
      setResumeError(dict.invalidJsonError);
      return;
    }
    const reqId = fsm.requestId;
    const taskId = fsm.inputRequired.taskId;
    setResuming(true);
    dispatch({ type: 'RESUME_START', requestId: reqId });
    const res = await postJson<Record<string, unknown>>(
      `/v1/agent/runs/${encodeURIComponent(taskId)}/resume`,
      patch
    );
    setResuming(false);
    if (reqId !== requestIdRef.current) return;
    if (res.error) {
      setResumeError(res.error);
      dispatch({
        type: 'INPUT_REQUIRED',
        requestId: reqId,
        info: fsm.inputRequired,
        record: fsm.record,
      });
      return;
    }
    dispatch({
      type: 'RESUME_SUCCESS',
      requestId: reqId,
      record: res.data,
      event: {
        type: 'agent.complete',
        taskId,
        step: Number(res.data.stepsExecuted ?? fsm.events.length),
        timestamp: new Date().toISOString(),
        data: {
          status: res.data.status,
          verdict: res.data.verdict,
          resumed: true,
          merkleRoot: res.data.merkleRoot,
        },
        receivedAtMs: res.meta.elapsedMs,
      },
    });
  }, [dict.invalidJsonError, fsm, resumeJson]);

  const running = fsm.status === 'streaming';
  const events = fsm.status === 'idle' ? [] : fsm.events;
  const taskRecord = fsm.status === 'idle' ? null : fsm.record;
  const resumeState = fsm.status === 'input_required' ? fsm.inputRequired : null;
  const errorMsg = fsm.status === 'failed' ? fsm.error : null;

  const statusVal = String(taskRecord?.status ?? '');
  const verdictVal = String(taskRecord?.verdict ?? '');
  const merkleRoot = typeof taskRecord?.merkleRoot === 'string' ? taskRecord.merkleRoot : null;
  const elapsedMs = typeof taskRecord?.elapsedMs === 'number' ? taskRecord.elapsedMs : null;
  const totalExposure = Number(taskRecord?.totalExposure ?? 0);
  const currency = String(taskRecord?.currency ?? selectedAmount.currency);
  const killSwitch = fsm.status === 'held' || taskRecord?.killSwitchTriggered === true;
  const dbDegraded = taskRecord?.persisted === false;
  const taskIdStr = typeof taskRecord?.taskId === 'string' ? taskRecord.taskId : null;
  const shareTokenStr = typeof taskRecord?.shareToken === 'string' ? taskRecord.shareToken : null;

  const findingsList = Array.isArray(taskRecord?.findings)
    ? (taskRecord.findings as Array<Record<string, unknown>>)
    : [];
  const dismissedFindings = Array.isArray(taskRecord?.dismissedFindings)
    ? (taskRecord.dismissedFindings as Array<Record<string, unknown>>)
    : [];

  const certHref = taskIdStr
    ? safeHref(resolveApiUrl(`/v1/runs/${encodeURIComponent(taskIdStr)}/certificate.html`))
    : null;
  const proofHref = shareTokenStr
    ? safeHref(resolveApiUrl(`/r/${encodeURIComponent(shareTokenStr)}`))
    : taskIdStr
      ? safeHref(resolveApiUrl(`/verify/${encodeURIComponent(taskIdStr)}`))
      : null;

  // Determine whether error warrants deterministic fallback banner
  const isLlmUnavailable =
    Boolean(errorMsg) &&
    /unavailable|timeout|503|502|429|network|gemini|rate/i.test(errorMsg || '');

  // Save current run into live cases board via POST /v1/cases
  const handleSaveToCases = async () => {
    if (!taskRecord) return;
    setSavingCase(true);
    const invObj = (currentPreset.body.invoice ?? currentPreset.body.document ?? null) as Record<string, unknown> | null;
    const invNum = String(invObj?.invoice_number ?? invObj?.invoiceNumber ?? taskIdStr ?? currentPreset.id);
    const res = await postJson<{ case?: { case_id?: string } }>('/v1/cases', {
      run_id: taskIdStr || undefined,
      share_token: shareTokenStr || undefined,
      invoice_number: invNum,
      pack_id: String(currentPreset.body.packId ?? 'fmc541'),
      verdict: verdictVal || statusVal || 'FAIL',
      currency,
      exposure_amount: totalExposure || selectedAmount.amount,
      counterparty: String(invObj?.issuer_name ?? invObj?.sellerName ?? '') || undefined,
      bol_number: typeof invObj?.bol_number === 'string' ? invObj.bol_number : undefined,
      container_number: typeof invObj?.container_number === 'string' ? invObj.container_number : undefined,
      case_source: 'live',
      findings: findingsList.map((f) => ({
        ruleId: String(f.ruleId ?? f.code ?? 'RULE'),
        clause: String(f.clause ?? ''),
        severity: String(f.severity ?? 'HIGH'),
        message: String(f.message ?? f.description ?? ''),
      })),
    });
    setSavingCase(false);
    if (res.data?.case?.case_id) {
      setSavedCaseId(res.data.case.case_id);
      setLiveLoaded(false);
    }
  };

  // Per-gate progress & timings
  const gateTimings: Partial<Record<GateId, number>> = {};
  const gateSeen = new Set<GateId>();
  events.forEach((ev, idx) => {
    const stage = classifyEventStage(ev);
    gateSeen.add(stage);
    const prevMs = idx > 0 ? events[idx - 1].receivedAtMs : 0;
    gateTimings[stage] = (gateTimings[stage] ?? 0) + Math.max(0, ev.receivedAtMs - prevMs);
  });
  if (taskRecord) {
    gateSeen.add('sanitize');
    gateSeen.add('extract');
    if (!killSwitch && !resumeState) {
      gateSeen.add('law');
      gateSeen.add('verify');
    }
    if (merkleRoot) gateSeen.add('seal');
  }
  const activeStage: GateId | null =
    running && events.length > 0 ? classifyEventStage(events[events.length - 1]) : null;

  // Document summary fields (clean 6 rows, zero truncation on Billed Party or Scope)
  const invObj = (currentPreset.body.invoice ?? null) as Record<string, unknown> | null;
  const pktObj = (currentPreset.body.packet ?? null) as Record<string, Record<string, unknown>> | null;
  const docObj = (currentPreset.body.document ?? null) as Record<string, unknown> | null;

  const docIssuer = String(invObj?.issuer_name ?? docObj?.sellerName ?? pktObj?.commercial_invoice?.issuer ?? 'Shenzhen Optics Co');
  const docBilled = String(invObj?.billed_party_name ?? docObj?.buyerName ?? 'Gulf Horizon Trading LLC');
  const docRef = String(
    invObj?.bol_number ??
      invObj?.invoice_number ??
      docObj?.invoiceNumber ??
      pktObj?.bill_of_lading?.bl_number ??
      pktObj?.commercial_invoice?.invoice_number ??
      currentPreset.id
  );
  const docPort = String(invObj?.port_of_discharge ?? pktObj?.bill_of_lading?.port_of_discharge ?? 'AEJEA');
  const docInvDate = String(invObj?.invoice_date ?? docObj?.issueDate ?? pktObj?.commercial_invoice?.issue_date ?? '');
  const docLastCharge = String(invObj?.last_charge_date ?? '');
  const elapsedDays = daysBetween(docLastCharge, docInvDate);
  const rateRows = Array.isArray(invObj?.daily_rates)
    ? (invObj.daily_rates as Array<Record<string, unknown>>)
    : Array.isArray(docObj?.lines)
      ? (docObj.lines as Array<Record<string, unknown>>)
      : [];

  const checklist = useMemo(() => buildChecklistForPreset(currentPreset), [currentPreset]);

  const statusDotClass =
    currentPreset.tone === 'block'
      ? 'bg-block'
      : currentPreset.tone === 'hold'
        ? 'bg-hold'
        : currentPreset.tone === 'pass'
          ? 'bg-pass'
          : 'bg-info';

  return (
    <div className="max-w-[1040px] w-full mx-auto px-5 md:px-8 py-6 space-y-6">
      <V4CashRecoveryPanel locale={locale} />
      <React.Suspense fallback={null}>
        <ZkBlindPanel locale={locale} />
      </React.Suspense>
      {/* 1. Top Action Bar (40px, flex-wrap safe) */}
      <div className="min-h-[40px] flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative" ref={switcherRef}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSwitcherOpen((o) => !o)}
            aria-expanded={switcherOpen}
          >
            <span>{dict.switchCase}</span>
            <ChevronDown className="w-3.5 h-3.5 text-fg-dim" strokeWidth={1.7} />
          </Button>

          {switcherOpen ? (
            <div className="absolute start-0 mt-2 w-[360px] max-w-[calc(100vw-2.5rem)] z-40 rounded-xl bg-surface border border-border-strong shadow-popover overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between gap-2">
                <div className="inline-flex p-0.5 rounded-md bg-elevated" role="group">
                  <button
                    type="button"
                    onClick={() => setCaseMode('live')}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium transition-colors ${
                      caseMode === 'live' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                    }`}
                  >
                    {dict.liveTag}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCaseMode('sample')}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium transition-colors ${
                      caseMode === 'sample' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                    }`}
                  >
                    {dict.sampleTag}
                  </button>
                </div>
                {caseMode === 'sample' ? (
                  <div className="text-[11.5px] font-mono text-fg-dim flex items-center gap-1.5">
                    <Ltr>USD {sampleTotals.usd.toLocaleString('en-US')}</Ltr>
                    <span>·</span>
                    <Ltr>AED {sampleTotals.aed.toLocaleString('en-US')}</Ltr>
                  </div>
                ) : null}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-border">
                {caseMode === 'sample' ? (
                  AGENT_PRESETS.map((p) => {
                    const active = p.id === selectedPreset;
                    const amt = presetNumericAmount(p);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => loadPreset(p)}
                        className={`w-full text-start px-4 py-3 transition-colors flex items-center justify-between gap-3 ${
                          active ? 'bg-elevated' : 'hover:bg-elevated/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-medium text-fg truncate">
                            {dict[p.titleKey]}
                          </div>
                          <div className="text-[12px] text-fg-dim mt-0.5 flex items-center gap-2">
                            <span className="truncate">{dict[p.corridorKey]}</span>
                          </div>
                        </div>
                        <Money
                          amount={amt.amount}
                          currency={amt.currency}
                          className="text-[13px] text-fg shrink-0"
                        />
                      </button>
                    );
                  })
                ) : liveCases.length === 0 ? (
                  <div className="p-6 text-center space-y-2">
                    <p className="text-[13.5px] font-medium text-fg">{dict.noLiveCasesYet}</p>
                    <p className="text-[12.5px] text-fg-dim leading-relaxed">{dict.noLiveCasesHint}</p>
                  </div>
                ) : (
                  liveCases.map((c) => (
                    <button
                      key={c.case_id}
                      type="button"
                      onClick={() => {
                        setSwitcherOpen(false);
                        setDisputeCaseId(c.case_id);
                      }}
                      className="w-full text-start px-4 py-3 hover:bg-elevated/60 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <Ltr className="text-[13px] font-mono text-fg block truncate">
                          {c.invoice_number}
                        </Ltr>
                        <span className="text-[12px] text-fg-dim">{c.corridor}</span>
                      </div>
                      <Money amount={c.exposure_amount} currency={c.currency} className="text-[13px] text-fg shrink-0" />
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>

        <Button variant="secondary" size="sm" onClick={() => setBundleOpen(true)}>
          <Plus className="w-4 h-4" strokeWidth={1.7} />
          {dict.auditRealBundle}
        </Button>
      </div>

      {/* 2. Open-Canvas Executive Hero (NO bordered wrapper box!) */}
      <section className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center gap-2.5 text-[13px] text-fg-dim">
          <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
          <span>{dict[currentPreset.corridorKey]}</span>
          <Badge tone="neutral">{dict.sampleTag}</Badge>
          <Badge tone="neutral" mono>
            <Ltr>{currentPreset.statutoryPack}</Ltr>
          </Badge>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div className="space-y-1.5 min-w-0 max-w-xl">
            <h2 className="text-[24px] font-semibold tracking-[-0.02em] text-fg leading-snug">
              {dict[currentPreset.titleKey]}
            </h2>
            <p className="text-[14px] text-fg-muted leading-relaxed">
              {dict[currentPreset.summaryKey]}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <Money
              amount={selectedAmount.amount}
              currency={selectedAmount.currency}
              className="text-[32px] md:text-[36px] font-semibold tracking-[-0.03em] text-fg leading-none"
            />
            {running ? (
              <Button variant="danger" size="md" onClick={handleStop}>
                <Square className="w-3.5 h-3.5" strokeWidth={1.8} />
                {dict.stopAudit}
              </Button>
            ) : (
              <Button variant="emerald" size="md" onClick={() => void handleLaunch()}>
                <Play className="w-4 h-4" strokeWidth={1.9} />
                {dict.runAudit}
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* 3. Slim 5-Stage Progress Track (28px) */}
      <div
        role="status"
        aria-live="polite"
        className="space-y-1.5"
      >
        {running ? <div className="progress-beam rounded-full" aria-hidden="true" /> : null}
        <div className="min-h-[28px] flex flex-wrap items-center gap-2">
          {GATE_STAGES.map((stage, idx) => {
            const done = gateSeen.has(stage.id);
            const active = activeStage === stage.id;
            const held = killSwitch && stage.id === 'extract';
            const ms = gateTimings[stage.id];
            return (
              <React.Fragment key={stage.id}>
                <div
                  className={`ease-sentinel inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] whitespace-nowrap transition-colors ${
                    held
                      ? 'bg-hold/15 text-hold-ink font-medium'
                      : active
                        ? 'bg-info/15 text-info-ink font-medium'
                        : done
                          ? 'bg-pass/12 text-pass-ink font-medium'
                          : 'text-fg-dim'
                  }`}
                >
                  <Ltr className="font-mono text-[11px] opacity-75">{stage.index}.</Ltr>
                  <span>{dict[stage.labelKey]}</span>
                  {ms !== undefined ? (
                    <Ltr className="font-mono text-[11px] opacity-80">
                      {formatNumber(ms, locale, 0)}ms
                    </Ltr>
                  ) : null}
                </div>
                {idx < GATE_STAGES.length - 1 ? (
                  <span className="text-border-strong text-[12px] select-none" aria-hidden="true">
                    ·
                  </span>
                ) : null}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* 4. Focused Segmented View Tabs (ONLY 1 view visible at a time!) */}
      <div className="space-y-4">
        <div
          className="print:hidden inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-surface border border-border"
          role="tablist"
          aria-label="Audit views"
        >
          {(
            [
              { id: 'overview', label: dict.viewOverview },
              { id: 'document', label: dict.viewDocument },
              { id: 'rules', label: dict.viewRuleChecks },
              { id: 'proof', label: dict.viewProofTrace },
            ] as Array<{ id: ViewTab; label: string }>
          ).map((t) => {
            const active = viewTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setViewTab(t.id)}
                className={`ease-sentinel px-3.5 py-1.5 rounded-md text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-elevated text-fg shadow-card'
                    : 'text-fg-muted hover:text-fg'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* VIEW 1: Overview — ONE spacious 60/40 elevated card */}
        {viewTab === 'overview' ? (
          <div className="print-card card-elevated rounded-xl p-6 md:p-7">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* 60% — Clean Stripe-Style Invoice Summary */}
              <div className="lg:col-span-7 space-y-2 lg:pe-8 lg:border-e border-border">
                <h3 className="text-[14px] font-semibold text-fg pb-2">{dict.invoiceSummary}</h3>

                <dl className="divide-y divide-border text-[14px]">
                  <div className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                    <dt className="text-[13px] text-fg-dim shrink-0">{dict.docPartyPair}</dt>
                    <dd className="text-fg sm:text-end break-words">
                      <Ltr className="inline-flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{docIssuer}</span>
                        <span className="text-fg-dim" aria-hidden="true">→</span>
                        <span>{docBilled}</span>
                      </Ltr>
                    </dd>
                  </div>

                  <div className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                    <dt className="text-[13px] text-fg-dim shrink-0">{dict.docInvoiceRef}</dt>
                    <dd className="sm:text-end">
                      <Ltr className="font-mono text-[13.5px] text-fg">{docRef}</Ltr>
                    </dd>
                  </div>

                  <div className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                    <dt className="text-[13px] text-fg-dim shrink-0">{dict.docCorridorPort}</dt>
                    <dd className="text-fg sm:text-end flex flex-wrap sm:justify-end items-center gap-2">
                      <span>{dict[currentPreset.corridorKey]}</span>
                      <Ltr className="font-mono text-[12.5px] text-fg-dim">{docPort}</Ltr>
                    </dd>
                  </div>

                  <div className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                    <dt className="text-[13px] text-fg-dim shrink-0">{dict.docGrossTotal}</dt>
                    <dd className="sm:text-end">
                      <Money amount={selectedAmount.amount} currency={selectedAmount.currency} className="text-[14.5px] font-semibold text-fg" />
                    </dd>
                  </div>

                  <div className="py-3 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                      <dt className="text-[13px] text-fg-dim shrink-0">
                        {elapsedDays !== null ? dict.docClockLabel : dict.docKeyDate}
                      </dt>
                      <dd className="sm:text-end">
                        {elapsedDays !== null ? (
                          <Ltr className={`font-mono text-[13.5px] font-semibold ${elapsedDays > 30 ? 'text-block-ink' : 'text-pass-ink'}`}>
                            {elapsedDays} / 30d
                          </Ltr>
                        ) : (
                          <Ltr className="font-mono text-[13.5px] text-fg">
                            {docInvDate ? formatDate(docInvDate, locale) : '--'}
                          </Ltr>
                        )}
                      </dd>
                    </div>
                    {elapsedDays !== null ? (
                      <div className="h-1.5 rounded-full bg-elevated overflow-hidden">
                        <div
                          className={`h-full rounded-full ${elapsedDays > 30 ? 'bg-block' : 'bg-pass'}`}
                          style={{ width: `${Math.min(100, Math.round((elapsedDays / 30) * 100))}%` }}
                        />
                      </div>
                    ) : null}
                  </div>

                  <div className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                    <dt className="text-[13px] text-fg-dim shrink-0">{dict.docScope}</dt>
                    <dd className="text-fg sm:text-end break-words">
                      {currentPreset.briefFacts[currentPreset.briefFacts.length - 1]?.valueKey
                        ? dict[currentPreset.briefFacts[currentPreset.briefFacts.length - 1].valueKey!]
                        : currentPreset.statutoryPack}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* 40% — Readiness & Verdict Panel */}
              <div className="lg:col-span-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[14px] font-semibold text-fg">
                    {fsm.status === 'idle' ? dict.checkReadiness : dict.auditVerdict}
                  </h3>
                  {fsm.status === 'idle' ? (
                    <Badge tone="neutral">{dict.readyForAudit}</Badge>
                  ) : verdictVal ? (
                    <Badge tone={verdictTone(verdictVal || statusVal)} mono>
                      <Ltr>{verdictVal || statusVal}</Ltr>
                    </Badge>
                  ) : null}
                </div>

                {/* Error + 1-Click Deterministic Fallback Banner */}
                {errorMsg ? (
                  <div className="p-4 rounded-lg bg-block/12 space-y-3">
                    <div className="flex items-start gap-2.5 text-[13.5px] text-block-ink">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.7} />
                      <span className="break-words">
                        {isLlmUnavailable ? dict.fallbackBannerTitle : errorMsg}
                      </span>
                    </div>
                    <p className="text-[13px] text-fg-muted leading-relaxed">
                      {dict.fallbackBannerDesc}
                    </p>
                    <Button
                      variant="emerald"
                      size="sm"
                      onClick={() => void runDeterministicFallback()}
                      disabled={fallbackRunning}
                      className="w-full"
                    >
                      <Zap className="w-3.5 h-3.5" strokeWidth={1.75} />
                      {fallbackRunning ? dict.scanning : dict.runDeterministicOnly}
                    </Button>
                  </div>
                ) : null}

                {/* Honest DB degraded notice */}
                {dbDegraded ? (
                  <div className="px-3.5 py-2.5 rounded-lg bg-hold/12 text-hold-ink text-[12.5px] flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                    <span>{dict.dbDegradedNotice}</span>
                  </div>
                ) : null}

                {/* Idle: Crisp 5-row Readiness Checklist */}
                {fsm.status === 'idle' ? (
                  <ul className="divide-y divide-border">
                    {checklist.map((item) => (
                      <li key={item.code} className="min-h-[44px] py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex items-start gap-2.5">
                          <span className="w-2 h-2 rounded-full bg-fg-dim/55 shrink-0 mt-2" />
                          <div className="min-w-0">
                            <Ltr className="text-[12px] font-mono text-fg-dim block">{item.code}</Ltr>
                            <span className="text-[13.5px] text-fg leading-snug block">
                              {dict[item.descKey]}
                            </span>
                          </div>
                        </div>
                        <Badge tone={item.advisory ? 'hold' : 'neutral'}>
                          {item.advisory ? dict.checklistAdvisory : dict.checklistPending}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {/* Streaming skeleton */}
                {running && !taskRecord ? (
                  <div className="space-y-3 py-2">
                    <div className="text-[13px] font-medium text-info-ink">{dict.auditingLive}</div>
                    <div className="h-9 w-40 rounded-md skeleton-shimmer" />
                    <div className="h-4 w-full rounded-md skeleton-shimmer" />
                  </div>
                ) : null}

                {/* Kill-Switch Notice */}
                {killSwitch ? (
                  <div className="p-3.5 rounded-lg bg-hold/12 space-y-1.5">
                    <div className="text-[13.5px] font-semibold text-hold-ink flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.7} />
                      {dict.killSwitchTitle}
                    </div>
                    <p className="text-[13px] text-fg-muted leading-relaxed">{dict.killSwitchDesc}</p>
                  </div>
                ) : null}

                {/* Inline MRTR Resume Box */}
                {resumeState ? (
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-hold-ink">
                        <CornerDownRight className="w-4 h-4" strokeWidth={1.7} />
                        {dict.resumeTitle}
                      </span>
                      <Badge tone="hold">{dict.verdictInputRequired}</Badge>
                    </div>
                    <p className="text-[13px] text-fg-muted leading-relaxed">
                      {dict.resumeHint}{' '}
                      <Ltr className="font-mono text-hold-ink">{resumeState.missingFields.join(', ')}</Ltr>
                    </p>
                    <textarea
                      value={resumeJson}
                      onChange={(e) => setResumeJson(e.target.value)}
                      rows={5}
                      spellCheck={false}
                      aria-label="Evidence patch JSON"
                      className="ltr-pin w-full px-3 py-2 text-[12.5px] font-mono rounded-md bg-bg border border-border-strong text-fg focus:border-hold"
                    />
                    {resumeError ? <p className="text-[12.5px] text-block-ink">{resumeError}</p> : null}
                    <Button
                      variant="emerald"
                      size="sm"
                      onClick={() => void handleResume()}
                      disabled={resuming}
                      className="w-full"
                    >
                      <ArrowRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.7} />
                      {resuming ? dict.resumingBtn : dict.resumeBtn}
                    </Button>
                  </div>
                ) : null}

                {/* Completed Verdict Summary + REAL <a href> Links */}
                {taskRecord ? (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="text-[28px] font-semibold tracking-[-0.025em] text-fg leading-none">
                        {killSwitch ? (
                          dict.humanReviewHold
                        ) : totalExposure > 0 ? (
                          <Money amount={totalExposure} currency={currency} />
                        ) : verdictVal === 'PASS' ? (
                          dict.compliantLabel
                        ) : resumeState ? (
                          dict.awaitingEvidence
                        ) : (
                          <Money amount={0} currency={currency} />
                        )}
                      </div>
                      <p className="text-[13.5px] text-fg-muted leading-relaxed">
                        {killSwitch
                          ? dict.killSwitchDesc
                          : findingsList.length > 0
                            ? `${findingsList.length} ${dict.verdictFindingsPrefix}${
                                dismissedFindings.length > 0
                                  ? ` · ${dismissedFindings.length} ${dict.verdictDismissedPrefix}`
                                  : ''
                              }.`
                            : dict.verdictZeroDefects}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                      {certHref ? (
                        <a
                          href={certHref}
                          download={`sentinel-certificate-${taskIdStr ?? 'report'}.html`}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium rounded-md bg-fg text-bg hover:opacity-90 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                          {dict.downloadCertBtn}
                        </a>
                      ) : null}
                      {proofHref ? (
                        <a
                          href={proofHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium rounded-md bg-elevated border border-border-strong text-fg hover:bg-subtle whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                          {dict.openProofLinkBtn}
                        </a>
                      ) : null}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleSaveToCases()}
                        disabled={savingCase || Boolean(savedCaseId)}
                      >
                        {savedCaseId ? <Check className="w-3.5 h-3.5 text-pass-ink" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                        {savedCaseId ? dict.savedToCases : dict.saveToCasesBtn}
                      </Button>
                      {(savedCaseId || taskIdStr) ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDisputeCaseId(savedCaseId || taskIdStr)}
                        >
                          <FileWarning className="w-3.5 h-3.5" />
                          {dict.disputePacketBtn}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {/* VIEW 2: Full-width Document Sheet + Edit Input / Raw JSON toggle */}
        {viewTab === 'document' ? (
          <div className="card-elevated rounded-xl p-6 md:p-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[14px] font-semibold text-fg flex items-center gap-2">
                <span>{dict.viewDocument}</span>
                <Ltr className="font-mono text-[13px] text-fg-dim font-normal">{docRef}</Ltr>
              </div>
              <div className="inline-flex p-0.5 rounded-md bg-elevated" role="group">
                {(
                  [
                    { id: 'formatted', label: dict.viewDocument },
                    { id: 'edit', label: dict.tabEdit },
                    { id: 'json', label: dict.tabRawJson },
                  ] as Array<{ id: DocSubMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setDocSubMode(m.id)}
                    className={`px-3 py-1 rounded text-[12.5px] font-medium transition-colors ${
                      docSubMode === m.id ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {docSubMode === 'formatted' ? (
              <div className="space-y-5">
                <dl className="divide-y divide-border text-[14px]">
                  {currentPreset.briefFacts.map((fact) => (
                    <div key={fact.labelKey} className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                      <dt className="text-[13px] text-fg-dim shrink-0">{dict[fact.labelKey]}</dt>
                      <dd className={`sm:text-end break-words ${fact.flagged ? 'text-block-ink font-semibold' : 'text-fg'}`}>
                        {fact.valueKey ? (
                          dict[fact.valueKey]
                        ) : fact.isCode ? (
                          <Ltr className="font-mono text-[13.5px]">{fact.value}</Ltr>
                        ) : (
                          fact.value
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>

                {rateRows.length > 0 ? (
                  <div className="space-y-2.5 pt-2">
                    <h4 className="text-[13.5px] font-semibold text-fg">{dict.docLineItems}</h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-[13.5px] min-w-[440px]">
                        <thead className="border-b border-border text-[12.5px] text-fg-dim">
                          <tr>
                            <th className="py-2.5 text-start font-medium">{ar ? 'الوصف' : 'Description'}</th>
                            <th className="py-2.5 text-start font-medium">{ar ? 'الفترة / الكمية' : 'Period / Qty'}</th>
                            <th className="py-2.5 text-end font-medium">{dict.docGrossTotal}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {rateRows.map((row, idx) => (
                            <tr key={idx}>
                              <td className="py-3 text-fg">{String(row.tier ?? row.description ?? `Line ${idx + 1}`)}</td>
                              <td className="py-3 text-fg-muted">
                                <Ltr className="font-mono text-[12.5px]">
                                  {row.start_date
                                    ? `${String(row.start_date)}..${String(row.end_date ?? '')}`
                                    : `Qty ${String(row.quantity ?? 1)}`}
                                </Ltr>
                              </td>
                              <td className="py-3 text-end">
                                <Money amount={Number(row.line_total ?? row.lineTotal ?? 0)} currency={selectedAmount.currency} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : docSubMode === 'edit' ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="audit-goal-input" className="text-[13px] font-medium text-fg-muted block">
                    {dict.investigationGoal}
                  </label>
                  <textarea
                    id="audit-goal-input"
                    value={goalText}
                    onChange={(e) => setGoalText(e.target.value)}
                    rows={3}
                    className="w-full px-3.5 py-2.5 text-[14px] rounded-md bg-bg border border-border-strong text-fg focus:border-info"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="audit-json-input" className="text-[13px] font-medium text-fg-muted block">
                    {dict.tabRawJson}
                  </label>
                  <textarea
                    id="audit-json-input"
                    value={intakeText}
                    onChange={(e) => setIntakeText(e.target.value)}
                    rows={12}
                    spellCheck={false}
                    className="ltr-pin w-full px-3.5 py-2.5 text-[12.5px] font-mono rounded-md bg-bg border border-border-strong text-fg focus:border-info"
                  />
                </div>
              </div>
            ) : (
              <CodeBlock code={intakeText} label="payload.json" maxHeight="440px" />
            )}
          </div>
        ) : null}

        {/* VIEW 3: Full-width Rule Checks Table */}
        {viewTab === 'rules' ? (
          <div className="card-elevated rounded-xl p-6 md:p-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-fg">{dict.viewRuleChecks}</h3>
              <Badge tone="neutral" mono>
                <Ltr>{currentPreset.statutoryPack}</Ltr>
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[14px] min-w-[520px]">
                <thead className="border-b border-border text-[12.5px] text-fg-dim">
                  <tr>
                    <th className="py-2.5 pe-4 text-start font-medium">{ar ? 'الرمز' : 'Code'}</th>
                    <th className="py-2.5 pe-4 text-start font-medium">{ar ? 'المعيار النظامي' : 'Statutory Check'}</th>
                    <th className="py-2.5 text-end font-medium">{dict.statusCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {checklist.map((item) => {
                    const matched = findingsList.find((f) =>
                      String(f.clause ?? f.ruleId ?? '').toLowerCase().includes(item.code.replace(/[^a-z0-9.]/gi, '').toLowerCase())
                    );
                    const state = !taskRecord ? 'pending' : matched ? 'fail' : item.advisory ? 'advisory' : 'pass';
                    return (
                      <tr key={item.code}>
                        <td className="py-3.5 pe-4 whitespace-nowrap">
                          <Ltr className="font-mono text-[13px] text-fg">{item.code}</Ltr>
                        </td>
                        <td className="py-3.5 pe-4 text-fg-muted">
                          <div>{dict[item.descKey]}</div>
                          {matched?.message ? (
                            <p className="text-[12.5px] text-block-ink mt-1">
                              <Ltr>{String(matched.message)}</Ltr>
                            </p>
                          ) : null}
                        </td>
                        <td className="py-3.5 text-end whitespace-nowrap">
                          <Badge
                            tone={state === 'pass' ? 'pass' : state === 'fail' ? 'block' : state === 'advisory' ? 'hold' : 'neutral'}
                          >
                            {state === 'pass'
                              ? dict.checklistPassed
                              : state === 'fail'
                                ? dict.checklistFailed
                                : state === 'advisory'
                                  ? dict.checklistAdvisory
                                  : dict.checklistPending}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {onNavigate ? (
              <div className="pt-2 flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => onNavigate('clearing')}>
                  {ar ? 'فتح مكتب المقاصة الكامل' : 'Open Full Clearing Desk'}
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* VIEW 4: Proof & Trace */}
        {viewTab === 'proof' ? (
          <div className="card-elevated rounded-xl p-6 md:p-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-[15px] font-semibold text-fg">{dict.viewProofTrace}</h3>
              {merkleRoot ? <HashChip label="merkle" value={merkleRoot} /> : null}
            </div>

            <EvidenceGraphPanel graph={taskRecord?.evidenceGraph} locale={locale} />

            {!taskRecord && events.length === 0 ? (
              <p className="text-[14px] text-fg-dim py-6">
                {ar
                  ? 'شغّل التدقيق لإنشاء ختم RFC 6962 وإصدار رابط الإثبات.'
                  : 'Run an audit to generate an RFC 6962 Merkle seal and shareable proof link.'}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {certHref ? (
                    <a
                      href={certHref}
                      download={`sentinel-certificate-${taskIdStr ?? 'report'}.html`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium rounded-md bg-fg text-bg hover:opacity-90"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {dict.downloadCertBtn}
                    </a>
                  ) : null}
                  {proofHref ? (
                    <a
                      href={proofHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium rounded-md bg-elevated border border-border-strong text-fg hover:bg-subtle"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {dict.openProofLinkBtn}
                    </a>
                  ) : null}
                </div>

                {events.length > 0 ? (
                  <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
                    <div className="px-4 py-2.5 bg-elevated/60 flex items-center justify-between text-[12.5px] text-fg-dim">
                      <span>{dict.sseFrames} (<Ltr>{events.length}</Ltr>)</span>
                      {elapsedMs !== null ? (
                        <Ltr className="font-mono">{formatNumber(elapsedMs, locale, 1)} ms</Ltr>
                      ) : null}
                    </div>
                    {events.map((ev, i) => {
                      const prevMs = i > 0 ? events[i - 1].receivedAtMs : 0;
                      const deltaMs = Math.max(0, ev.receivedAtMs - prevMs);
                      return (
                        <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]">
                          <div className="min-w-0">
                            <Ltr className="font-mono text-[12.5px] text-fg">
                              step {ev.step} · {ev.type}
                              {typeof ev.data.tool === 'string' ? ` · ${ev.data.tool}` : ''}
                            </Ltr>
                            {typeof ev.data.rationale === 'string' && ev.data.rationale ? (
                              <p className="text-[12.5px] text-fg-muted mt-0.5">{ev.data.rationale}</p>
                            ) : null}
                          </div>
                          <Ltr className="inline-flex items-center gap-1 font-mono text-[12px] text-fg-dim shrink-0">
                            <Clock className="w-3 h-3" />+{deltaMs.toFixed(1)}ms
                          </Ltr>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {taskRecord ? (
                  <Disclosure
                    label={dict.inspectRawTrace}
                    open={traceOpen}
                    onToggle={setTraceOpen}
                    summary={<Ltr className="font-mono text-[12px]">{taskIdStr ?? ''}</Ltr>}
                  >
                    <CodeBlock code={JSON.stringify(taskRecord, null, 2)} maxHeight="280px" />
                  </Disclosure>
                ) : null}
              </div>
            )}

            {fsm.status === 'completed' && verdictVal === 'PASS' ? (
              <div className="flex items-center gap-2 text-[13.5px] text-pass-ink pt-1">
                <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.7} />
                <span>{dict.verdictZeroDefects}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Lazy Modals / Drawers */}
      {bundleOpen ? (
        <Suspense fallback={null}>
          <BundleAuditModal
            open={bundleOpen}
            onClose={() => setBundleOpen(false)}
            locale={locale}
            onCompleted={(res) => {
              setLiveLoaded(false);
              if (res.run_id && onRunCreated && res.merkle_root) {
                onRunCreated({ runId: res.run_id, packId: res.pack_id });
              }
            }}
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
