import React, { useState, useRef, useReducer, useMemo, useCallback, useEffect } from 'react';
import {
  Play,
  Square,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Download,
  Share2,
  Check,
  Upload,
  Clock,
  Lock,
  CornerDownRight,
  History,
  Plus,
} from 'lucide-react';
import {
  apiRequest,
  postJson,
  resolveApiUrl,
  safeHref,
  streamAgentRun,
  type AgentSseEvent,
} from '../lib/api';
import { AGENT_PRESETS, SYNTHETIC_UCP600_DISCREPANT, type AgentPreset } from '../lib/presets';
import {
  DICTIONARY,
  I18N,
  Ltr,
  formatDate,
  formatMoney,
  formatNumber,
  type Locale,
  type TranslationKey,
  type WorkspaceId,
} from '../i18n/index';
import { agentReducer, INITIAL_AGENT_STATE } from '../state/agentMachine';
import {
  Badge,
  Button,
  CodeBlock,
  Disclosure,
  HashChip,
  Modal,
  verdictTone,
} from '../components/ui';

type FilterCategory = 'all' | 'dnd' | 'lc' | 'einv';
type DocViewMode = 'document' | 'edit' | 'json';
type GateId = 'sanitize' | 'extract' | 'law' | 'verify' | 'seal';

interface GateStage {
  id: GateId;
  index: number;
  labelKey: 'gateSanitize' | 'gateExtract' | 'gateRules' | 'gateVerify' | 'gateSeal';
}

const GATE_STAGES: readonly GateStage[] = [
  { id: 'sanitize', index: 1, labelKey: 'gateSanitize' },
  { id: 'extract', index: 2, labelKey: 'gateExtract' },
  { id: 'law', index: 3, labelKey: 'gateRules' },
  { id: 'verify', index: 4, labelKey: 'gateVerify' },
  { id: 'seal', index: 5, labelKey: 'gateSeal' },
];

const EVENT_LABELS: Record<string, { label: string; tone: 'info' | 'pass' | 'hold' | 'block' | 'neutral' }> = {
  'agent.plan': { label: 'Plan', tone: 'info' },
  'agent.tool_call': { label: 'Rule Gate', tone: 'neutral' },
  'agent.tool_result': { label: 'Observation', tone: 'pass' },
  'agent.self_correction': { label: 'Counter-Verify', tone: 'hold' },
  'agent.guardrail': { label: 'Guardrail', tone: 'block' },
  'agent.input_required': { label: 'Input Required', tone: 'hold' },
  'agent.complete': { label: 'Merkle Seal', tone: 'pass' },
};

function presetCategory(p: AgentPreset): FilterCategory {
  const pack = String(p.body.packId ?? '').toLowerCase();
  if (pack === 'fmc541') return 'dnd';
  if (pack === 'ucp600') return 'lc';
  return 'einv';
}

function presetShortTitle(p: AgentPreset): string {
  switch (p.id) {
    case 'dnd-24k':
      return 'Ocean D&D Detention';
    case 'missing-bol':
      return 'Missing MT700 LC';
    case 'dual-corridor':
      return 'US-UAE E-Invoice';
    case 'prompt-injection':
      return 'Injection Defense';
    case 'blurry-scan':
      return 'Low-Confidence Scan';
    default:
      return p.label;
  }
}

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

function buildChecklistForPreset(p: AgentPreset): Array<{ code: string; title: string; note?: string }> {
  const pack = String(p.body.packId ?? '');
  if (pack === 'fmc541') {
    return [
      { code: '§ 541.7', title: '30-day VOCC invoice issuance deadline' },
      { code: '§ 541.6(e)', title: 'Mandatory compliance certification text' },
      { code: '§ 541.6(c)', title: 'Daily rate & container arithmetic match' },
      { code: 'RFC 6962', title: 'JCS canonical leaf & Merkle proof' },
    ];
  }
  if (pack === 'ucp600') {
    return [
      { code: 'MT700', title: 'Credit terms & tolerance present' },
      { code: 'Art. 14(c)', title: '21-day presentation window' },
      { code: 'Art. 28', title: 'CIF insurance >= 110% coverage' },
      { code: 'Art. 20', title: 'BoL port & on-board date match' },
      { code: 'RFC 6962', title: 'JCS canonical leaf & Merkle proof' },
    ];
  }
  return [
    { code: 'MOD_04', title: '15-digit UAE TRN validation' },
    { code: 'MOD_07', title: 'UAE +04:00 issueTime (ibr-190-ae)' },
    { code: 'MD 197', title: 'VAT tax-group & line arithmetic' },
    { code: 'C >= 0.88', title: 'Fail-closed extraction confidence gate' },
    { code: 'UBL 2.1', title: 'XML compilation & Merkle seal' },
  ];
}

function MoneyDisplay({
  amount,
  currency,
  locale,
  className = '',
}: {
  amount: number;
  currency: string;
  locale: Locale;
  className?: string;
}) {
  const formatted = formatMoney(amount, currency, locale, 0);
  // Soften leading currency symbol/code slightly for institutional hierarchy
  const match = formatted.match(/^([^\d-]+)(.*)$/);
  if (!match) {
    return (
      <Ltr className={`tabular-nums font-mono ${className}`}>{formatted}</Ltr>
    );
  }
  return (
    <Ltr className={`tabular-nums font-mono whitespace-nowrap ${className}`}>
      <span className="opacity-65">{match[1]}</span>
      <span>{match[2]}</span>
    </Ltr>
  );
}

export function AgentMissionControl({
  locale,
  onNavigate,
  onRunCreated,
  runActionRef,
  onRunningChange,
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
  runActionRef?: React.MutableRefObject<(() => void) | null>;
  onRunningChange?: (running: boolean) => void;
}) {
  const dict = DICTIONARY[locale];
  const t = I18N[locale];

  const [filter, setFilter] = useState<FilterCategory>('all');
  const [selectedPreset, setSelectedPreset] = useState<string>(AGENT_PRESETS[0].id);
  const [docMode, setDocMode] = useState<DocViewMode>('document');
  const [goalText, setGoalText] = useState<string>(String(AGENT_PRESETS[0].body.goal ?? ''));
  const [intakeText, setIntakeText] = useState<string>(JSON.stringify(AGENT_PRESETS[0].body, null, 2));
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customFileMeta, setCustomFileMeta] = useState<{ name: string; bytes: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [fsm, dispatch] = useReducer(agentReducer, INITIAL_AGENT_STATE);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const [resumeJson, setResumeJson] = useState<string>(
    JSON.stringify({ packet: { mt700: SYNTHETIC_UCP600_DISCREPANT.mt700 } }, null, 2)
  );
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const filteredPresets = useMemo(
    () => (filter === 'all' ? AGENT_PRESETS : AGENT_PRESETS.filter((p) => presetCategory(p) === filter)),
    [filter]
  );

  const currentPreset: AgentPreset =
    AGENT_PRESETS.find((p) => p.id === selectedPreset) ?? AGENT_PRESETS[0];

  const queueTotalUsdApprox = useMemo(
    () =>
      AGENT_PRESETS.reduce((sum, p) => {
        const { amount, currency } = presetNumericAmount(p);
        // Convert AED at fixed statutory peg 3.6725 strictly for queue summary roll-up
        return sum + (currency === 'AED' ? Math.round(amount / 3.6725) : amount);
      }, 0),
    []
  );

  const selectedAmount = useMemo(() => presetNumericAmount(currentPreset), [currentPreset]);

  const loadPreset = useCallback((preset: AgentPreset) => {
    abortRef.current?.abort();
    abortRef.current = null;
    const nextReq = Math.max(requestIdRef.current, fsm.requestId) + 1;
    requestIdRef.current = nextReq;
    setSelectedPreset(preset.id);
    setGoalText(String(preset.body.goal ?? ''));
    setIntakeText(JSON.stringify(preset.body, null, 2));
    setResumeError(null);
    setCopiedLink(false);
    setDocMode('document');
    dispatch({ type: 'RESET', requestId: nextReq });
  }, [fsm.requestId]);

  const handleLaunch = useCallback(
    async (overrideBody?: Record<string, unknown>) => {
      setResumeError(null);
      setCopiedLink(false);

      let body: Record<string, unknown>;
      if (overrideBody) {
        body = { ...overrideBody };
      } else {
        try {
          const parsed = JSON.parse(intakeText);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            body = { rawText: intakeText, packId: 'auto' };
          } else {
            body = { ...(parsed as Record<string, unknown>) };
          }
        } catch {
          body = { rawText: intakeText, goal: goalText || intakeText.slice(0, 240), packId: 'auto' };
        }
        if (goalText.trim()) {
          body.goal = goalText.trim();
        }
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

  const handleQueueKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filteredPresets.length === 0) return;
    const idx = filteredPresets.findIndex((p) => p.id === selectedPreset);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = filteredPresets[(idx + 1) % filteredPresets.length];
      loadPreset(next);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = filteredPresets[(idx - 1 + filteredPresets.length) % filteredPresets.length];
      loadPreset(prev);
    } else if (e.key === 'Enter' && fsm.status !== 'streaming') {
      e.preventDefault();
      void handleLaunch();
    }
  };

  const ingestFile = async (file: File) => {
    const text = await file.text();
    setCustomFileMeta({ name: file.name, bytes: file.size });
    setIntakeText(text);
  };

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
  const persistedFlag = taskRecord?.persisted;
  const dbDegraded = persistedFlag === false;

  const findingsList = Array.isArray(taskRecord?.findings)
    ? (taskRecord.findings as Array<Record<string, unknown>>)
    : [];
  const dismissedFindings = Array.isArray(taskRecord?.dismissedFindings)
    ? (taskRecord.dismissedFindings as Array<Record<string, unknown>>)
    : [];
  const guardrailEvents = Array.isArray(taskRecord?.guardrailEvents)
    ? (taskRecord.guardrailEvents as Array<unknown>)
    : [];

  // Per-gate progress and latency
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

  const handleDownloadCertificate = () => {
    const embeddedHtml = typeof taskRecord?.certificateHtml === 'string' ? taskRecord.certificateHtml : null;
    const id = String(taskRecord?.taskId ?? 'audit-dossier');
    if (embeddedHtml) {
      const blob = new Blob([embeddedHtml], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sentinel-certificate-${id}.html`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (taskRecord?.taskId) {
      const target = safeHref(resolveApiUrl(`/v1/runs/${encodeURIComponent(String(taskRecord.taskId))}/certificate.html`));
      if (target) window.open(target, '_blank', 'noopener,noreferrer');
    }
  };

  const handleShareProof = () => {
    const shareToken = typeof taskRecord?.shareToken === 'string' ? taskRecord.shareToken : null;
    const id = typeof taskRecord?.taskId === 'string' ? taskRecord.taskId : null;
    const rawDest = shareToken
      ? `/r/${encodeURIComponent(shareToken)}`
      : id
        ? `/verify/${encodeURIComponent(id)}`
        : '/';
    const safePath = safeHref(rawDest) ?? '/';
    const fullUrl = `${window.location.origin}${safePath}`;
    navigator.clipboard?.writeText(fullUrl).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  // Structured Financial Document Sheet fields
  const invObj = (currentPreset.body.invoice ?? null) as Record<string, unknown> | null;
  const pktObj = (currentPreset.body.packet ?? null) as Record<string, Record<string, unknown>> | null;
  const docObj = (currentPreset.body.document ?? null) as Record<string, unknown> | null;

  const docIssuer = String(
    invObj?.issuer_name ?? docObj?.sellerName ?? pktObj?.commercial_invoice?.issuer ?? 'Synthetic Trade Counterparty'
  );
  const docBilled = String(
    invObj?.billed_party_name ?? docObj?.buyerName ?? 'Consignee / Applicant'
  );
  const docRef = String(
    invObj?.bol_number ??
      invObj?.invoice_number ??
      docObj?.invoiceNumber ??
      pktObj?.bill_of_lading?.bl_number ??
      pktObj?.commercial_invoice?.invoice_number ??
      currentPreset.id
  );
  const docInvoiceNumber = String(
    invObj?.invoice_number ??
      docObj?.invoiceNumber ??
      pktObj?.commercial_invoice?.invoice_number ??
      docRef
  );
  const docPort = String(
    invObj?.port_of_discharge ?? pktObj?.bill_of_lading?.port_of_discharge ?? 'UAE / US'
  );
  const docInvDate = String(
    invObj?.invoice_date ?? docObj?.issueDate ?? pktObj?.commercial_invoice?.issue_date ?? ''
  );
  const docLastCharge = String(invObj?.last_charge_date ?? '');
  const elapsedDays = daysBetween(docLastCharge, docInvDate);
  const rateRows = Array.isArray(invObj?.daily_rates)
    ? (invObj.daily_rates as Array<Record<string, unknown>>)
    : Array.isArray(docObj?.lines)
      ? (docObj.lines as Array<Record<string, unknown>>)
      : [];

  const checklist = useMemo(() => buildChecklistForPreset(currentPreset), [currentPreset]);
  const statutoryRegime = useMemo(() => {
    const pack = String(currentPreset.body.packId ?? '');
    if (pack === 'fmc541') return '46 CFR Part 541';
    if (pack === 'pint-ae') return 'PINT AE v1.0.5';
    if (pack === 'ucp600') return 'UCP 600';
    return currentPreset.statutoryPack;
  }, [currentPreset]);

  useEffect(() => {
    if (runActionRef) {
      const action = () => {
        if (running) handleStop();
        else void handleLaunch();
      };
      runActionRef.current = action;
      return () => {
        if (runActionRef.current === action) runActionRef.current = null;
      };
    }
    return undefined;
  }, [handleLaunch, handleStop, runActionRef, running]);

  useEffect(() => {
    onRunningChange?.(running);
  }, [onRunningChange, running]);

  const ruleTitleKeys: Partial<Record<string, TranslationKey>> = {
    '§ 541.7': 'rule5417',
    '§ 541.6(e)': 'rule5416e',
    '§ 541.6(c)': 'rule5416c',
    'RFC 6962': 'ruleRfc6962',
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden bg-bg">
      {/* Executive verdict strip */}
      <div className="min-h-[52px] lg:h-[52px] bg-surface border-b border-border grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-border shrink-0">
        <div className="px-4 py-2 flex flex-col justify-center min-w-0">
          <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-fg-dim">
            <span className="truncate">{dict.exposureAtRisk}</span>
          </div>
          <div className="mt-0.5">
            <MoneyDisplay
              amount={selectedAmount.amount}
              currency={selectedAmount.currency}
              locale={locale}
              className="text-[13.5px] font-semibold text-fg"
            />
          </div>
        </div>

        <div className="px-4 py-2 flex flex-col justify-center min-w-0">
          <div className="text-[10.5px] font-medium text-fg-dim truncate">{dict.statutoryRegime}</div>
          <div className="mt-0.5 text-[12px] font-semibold text-fg truncate">
            <Ltr>{statutoryRegime}</Ltr>
          </div>
        </div>

        <div className="px-4 py-2 flex flex-col justify-center min-w-0">
          <div className="text-[10.5px] font-medium text-fg-dim truncate">
            {dict.guardrailLabel}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[12.5px] font-medium text-pass-ink">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            <Ltr className="font-mono text-[12px] truncate">{dict.guardrailValue}</Ltr>
          </div>
        </div>

        <div className="px-4 py-2 flex flex-col justify-center min-w-0">
          <div className="text-[10.5px] font-medium text-fg-dim truncate">
            {dict.privacyLabel}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[12px] text-fg-muted">
            <Lock className="w-3.5 h-3.5 shrink-0 text-fg-dim" strokeWidth={1.5} />
            <Ltr className="font-mono text-[11.5px] truncate">{dict.privacyValue}</Ltr>
          </div>
        </div>
      </div>

      {/* 2. Full-Height 2-Column Split Workbench */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:divide-x rtl:lg:divide-x-reverse divide-border">
        {/* Inline-Start: Ramp-Style Work Queue (308px desktop) */}
        <section
          aria-label={dict.activeQueue}
          className="no-print w-full lg:w-[308px] shrink-0 bg-surface flex flex-col lg:min-h-0 border-b lg:border-b-0 border-border contain-pane"
        >
          <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-medium text-fg-muted">{dict.activeQueue}</span>
            <span className="text-[10px] text-fg-dim">
              {dict.queueTotalExposure}:{' '}
              <MoneyDisplay
                amount={queueTotalUsdApprox}
                currency="USD"
                locale={locale}
                className="text-[10px] font-semibold text-fg-muted"
              />
            </span>
          </div>
          {/* Compact Filter Pills */}
          <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1" role="tablist" aria-label={dict.activeQueue}>
              {(
                [
                  { id: 'all', label: dict.filterAll },
                  { id: 'dnd', label: dict.filterDnd },
                  { id: 'lc', label: dict.filterLc },
                  { id: 'einv', label: dict.filterEinv },
                ] as Array<{ id: FilterCategory; label: string }>
              ).map((pill) => {
                const active = filter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(pill.id)}
                    className={`ease-sentinel px-2 py-1 rounded-sm text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-elevated text-fg'
                        : 'text-fg-dim hover:text-fg hover:bg-elevated/50'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
            {onNavigate ? (
              <button
                type="button"
                onClick={() => onNavigate('studio')}
                title={dict.viewDefectHistory}
                className="ease-sentinel p-1 rounded-sm text-fg-dim hover:text-fg hover:bg-elevated transition-colors"
                aria-label={dict.viewDefectHistory}
              >
                <History className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            ) : null}
          </div>

          {/* 2-Line Ledger Queue Rows with roving ArrowUp / ArrowDown */}
          <div
            tabIndex={0}
            onKeyDown={handleQueueKeyDown}
            role="listbox"
            aria-label={dict.activeQueue}
            className="flex-1 min-h-0 overflow-y-auto divide-y divide-border focus-visible:outline-none"
          >
            {filteredPresets.length === 0 ? (
              <div className="p-5 text-center space-y-2">
                <p className="text-xs text-fg-dim">{dict.emptyQueue}</p>
                <Button size="xs" variant="secondary" onClick={() => setFilter('all')}>
                  {dict.clearFilter}
                </Button>
              </div>
            ) : (
              filteredPresets.map((p) => {
                const active = p.id === selectedPreset;
                const amt = presetNumericAmount(p);
                const dotClass =
                  p.tone === 'block'
                    ? 'bg-block'
                    : p.tone === 'hold'
                      ? 'bg-hold'
                      : p.tone === 'pass'
                        ? 'bg-pass'
                        : 'bg-info';
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => loadPreset(p)}
                    className={`ease-sentinel relative w-full text-start px-3.5 py-3 transition-colors block ${
                      active
                        ? 'bg-subtle border-s-2 border-pass'
                        : 'bg-surface border-s-2 border-transparent hover:bg-subtle'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-fg truncate">
                        {presetShortTitle(p)}
                      </span>
                      <MoneyDisplay
                        amount={amt.amount}
                        currency={amt.currency}
                        locale={locale}
                        className="text-[12px] font-semibold text-fg shrink-0"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <Ltr className="text-[10.5px] text-fg-dim truncate">
                        {p.corridor}
                      </Ltr>
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono text-fg-muted shrink-0">
                        <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
                        <Ltr>{p.tag}</Ltr>
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Sticky Bottom CTA + Defect History Link */}
          <div className="p-2.5 border-t border-border bg-surface space-y-1.5 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCustomModalOpen(true)}
              className="w-full"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.7} />
              {dict.auditOwnInvoice.replace(/^\+\s*/, '')}
            </Button>
            {onNavigate ? (
              <button
                type="button"
                onClick={() => onNavigate('studio')}
                className="ease-sentinel w-full py-1 text-[11px] text-fg-dim hover:text-fg inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <History className="w-3 h-3" strokeWidth={1.5} />
                {dict.viewDefectHistory}
              </button>
            ) : null}
          </div>
        </section>

        {/* Inline-End: Glass-Box Neuro-Symbolic Dossier */}
        <section className="flex-1 min-w-0 flex flex-col lg:min-h-0 contain-pane">
          {/* Case Header (56px) */}
          <div className="min-h-[56px] lg:h-[56px] px-4 py-2 lg:py-0 border-b border-border bg-bg flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0 flex items-center gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14px] font-semibold tracking-[-0.02em] text-fg truncate">
                    {presetShortTitle(currentPreset)}
                  </h2>
                  <Badge tone="neutral" mono>
                    <Ltr>{currentPreset.statutoryPack}</Ltr>
                  </Badge>
                </div>
                <Ltr className="text-[11px] text-fg-dim truncate block mt-0.5">
                  {currentPreset.corridor}
                </Ltr>
              </div>
            </div>

          </div>

          {/* 5-Gate Live Rail (36px, aria-live polite) */}
          <div
            role="status"
            aria-live="polite"
            className="min-h-[36px] lg:h-[36px] border-b border-border bg-surface flex flex-col shrink-0"
          >
            {running ? <div className="progress-beam" aria-hidden="true" /> : null}
            <div className="flex-1 px-3 flex items-center gap-1.5 overflow-x-auto">
              {GATE_STAGES.map((stage, idx) => {
                const done = gateSeen.has(stage.id);
                const active = activeStage === stage.id;
                const held = killSwitch && stage.id === 'extract';
                const ms = gateTimings[stage.id];
                const stageStatus = held
                  ? dict.gateEscalated
                  : active
                    ? dict.gateRunning
                    : done
                      ? dict.gatePassed
                      : dict.gateIdle;
                return (
                  <React.Fragment key={stage.id}>
                    <div
                      className={`ease-sentinel inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm text-[11px] whitespace-nowrap shrink-0 transition-colors ${
                        held
                          ? 'bg-hold/15 text-hold-ink font-medium'
                          : active
                            ? 'bg-info/15 text-info-ink font-medium'
                            : done
                              ? 'bg-pass/10 text-pass-ink font-medium'
                              : 'text-fg-dim'
                      }`}
                    >
                      <Ltr className="font-mono text-[10px] opacity-75">{stage.index}.</Ltr>
                      <span>{dict[stage.labelKey]}</span>
                      <span className="text-[9px] opacity-75">{stageStatus}</span>
                      {ms !== undefined ? (
                        <Ltr className="font-mono text-[10px] opacity-80 tabular-nums">
                          {formatNumber(ms, locale, 0)}ms
                        </Ltr>
                      ) : held ? (
                        <Ltr className="font-mono text-[10px]">HOLD</Ltr>
                      ) : null}
                    </div>
                    {idx < GATE_STAGES.length - 1 ? (
                      <ArrowRight
                        aria-hidden="true"
                        className="w-3 h-3 text-fg-dim shrink-0 rtl:rotate-180"
                        strokeWidth={1.5}
                      />
                    ) : null}
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Lower Split (6 / 6 grid, internal scroll only) */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:divide-x rtl:lg:divide-x-reverse divide-border lg:overflow-hidden">
            {/* Left 6 Cols: Tangible Financial Document Sheet */}
            <div className="lg:col-span-6 flex flex-col min-h-0 lg:overflow-y-auto p-4 space-y-3 border-b lg:border-b-0 border-border">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-dim">
                  {dict.tabDocument} · <Ltr>{docRef}</Ltr>
                </span>
                <div
                  className="inline-flex items-center p-0.5 rounded-sm bg-elevated"
                  role="tablist"
                  aria-label={dict.tabDocument}
                >
                  {(
                    [
                      { id: 'document', label: dict.tabDocument },
                      { id: 'edit', label: dict.tabEdit },
                      { id: 'json', label: dict.tabRawJson },
                    ] as Array<{ id: DocViewMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={docMode === m.id}
                      onClick={() => setDocMode(m.id)}
                      className={`ease-sentinel px-2 py-0.5 rounded-sm text-[10.5px] font-medium transition-colors ${
                        docMode === m.id ? 'bg-surface text-fg' : 'text-fg-dim hover:text-fg'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {docMode === 'document' ? (
                <div className="print-card hero-specular rounded-md bg-elevated border border-border overflow-hidden">
                  {/* Document Sheet Header */}
                  <div className="px-4 py-3 border-b border-border flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-fg truncate">
                        <span className="text-[10px] font-normal text-fg-dim">{dict.docCarrier}: </span>
                        <Ltr>{docIssuer}</Ltr>
                      </div>
                      <div className="text-[11px] text-fg-dim mt-0.5 truncate">
                        {dict.docBilledParty}: <Ltr className="text-fg-muted">{docBilled}</Ltr>
                      </div>
                    </div>
                    <Badge tone={currentPreset.tone === 'block' ? 'block' : currentPreset.tone === 'hold' ? 'hold' : 'info'} mono>
                      <Ltr>{currentPreset.tag}</Ltr>
                    </Badge>
                  </div>

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-2 divide-x rtl:divide-x-reverse divide-border border-b border-border text-[11px]">
                    <div className="px-4 py-2 space-y-0.5">
                      <div className="text-fg-dim">{dict.docInvoiceNumber}</div>
                      <Ltr className="font-mono text-fg font-medium block truncate">{docInvoiceNumber}</Ltr>
                    </div>
                    <div className="px-4 py-2 space-y-0.5">
                      <div className="text-fg-dim">{dict.docPort}</div>
                      <Ltr className="font-mono text-fg font-medium block truncate">{docPort}</Ltr>
                    </div>
                    <div className="px-4 py-2 space-y-0.5">
                      <div className="text-fg-dim">{dict.docReference}</div>
                      <Ltr className="font-mono text-fg font-medium block truncate">{docRef}</Ltr>
                    </div>
                  </div>
                  <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-3">
                    <span className="text-[11px] text-fg-dim">{dict.docAmountDue}</span>
                    <MoneyDisplay
                      amount={selectedAmount.amount}
                      currency={selectedAmount.currency}
                      locale={locale}
                      className="text-[13px] font-semibold text-fg"
                    />
                  </div>

                  {/* Statutory 30-day Clock Bar (§ 541.7) */}
                  {elapsedDays !== null ? (
                    <div className="px-4 py-2.5 border-b border-border bg-elevated/40 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-fg-muted font-medium">
                          <Ltr>§ 541.7</Ltr> · {dict.docClockLabel}
                        </span>
                        <Ltr
                          className={`font-mono font-semibold tabular-nums ${
                            elapsedDays > 30 ? 'text-block-ink' : 'text-pass-ink'
                          }`}
                        >
                          {elapsedDays} / 30d
                        </Ltr>
                      </div>
                      <div className="h-1.5 rounded-full bg-bg overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            elapsedDays > 30 ? 'bg-block' : 'bg-pass'
                          }`}
                          style={{ width: `${Math.min(100, Math.round((elapsedDays / 30) * 100))}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[10px] font-mono text-fg-dim">
                        <Ltr>{formatDate(docLastCharge, locale)}</Ltr>
                        <Ltr>{formatDate(docInvDate, locale)}</Ltr>
                      </div>
                    </div>
                  ) : null}

                  {/* Brief Facts Table */}
                  <div className="divide-y divide-border text-[11.5px]">
                    {currentPreset.briefFacts.map((fact) => {
                      const flagged =
                        fact.value.toLowerCase().includes('absent') ||
                        fact.value.toLowerCase().includes('0.72') ||
                        fact.value.toLowerCase().includes('override');
                      return (
                        <div
                          key={fact.label}
                          className={`px-4 py-2 flex items-baseline justify-between gap-3 ${
                            flagged ? 'bg-block/5' : ''
                          }`}
                        >
                          <span className="text-fg-dim shrink-0">{fact.label}</span>
                          <Ltr
                            className={`text-end font-mono text-[11px] ${
                              flagged ? 'text-block-ink font-semibold' : 'text-fg'
                            }`}
                          >
                            {fact.value.replace(/\((\d+)\s+days\)/i, '($1d)')}
                          </Ltr>
                        </div>
                      );
                    })}
                  </div>

                  {/* Line Items Table (when present) */}
                  {rateRows.length > 0 ? (
                    <div className="border-t border-border">
                      <div className="px-4 py-1.5 bg-elevated/50 text-[10.5px] font-medium text-fg-dim">
                        {dict.docLineItems}
                      </div>
                      <div className="divide-y divide-border text-[11px]">
                        {rateRows.map((row, idx) => {
                          const label = String(row.tier ?? row.description ?? `Line ${idx + 1}`);
                          const sub = row.start_date
                            ? `${String(row.start_date)}..${String(row.end_date ?? '')}`
                            : `Qty ${String(row.quantity ?? 1)}`;
                          const total = Number(row.line_total ?? row.lineTotal ?? 0);
                          return (
                            <div key={idx} className="px-4 py-2 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-fg truncate">{label}</div>
                                <Ltr className="text-[10px] font-mono text-fg-dim">{sub}</Ltr>
                              </div>
                              <MoneyDisplay
                                amount={total}
                                currency={selectedAmount.currency}
                                locale={locale}
                                className="text-[11px] font-medium text-fg shrink-0"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : docMode === 'edit' ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor="audit-goal-input" className="text-[11px] font-medium text-fg-muted">
                      {dict.investigationGoal}
                    </label>
                    <textarea
                      id="audit-goal-input"
                      value={goalText}
                      onChange={(e) => setGoalText(e.target.value)}
                      rows={3}
                      className="w-full px-3 py-2 text-xs rounded-md bg-surface border border-border text-fg focus:border-info resize-y"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="audit-json-input" className="text-[11px] font-medium text-fg-muted">
                      {dict.tabRawJson}
                    </label>
                    <textarea
                      id="audit-json-input"
                      value={intakeText}
                      onChange={(e) => setIntakeText(e.target.value)}
                      rows={12}
                      spellCheck={false}
                      className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-surface border border-border text-fg focus:border-info resize-y"
                    />
                  </div>
                </div>
              ) : (
                <CodeBlock code={intakeText} label="payload.json" maxHeight="420px" />
              )}
            </div>

            {/* Right 6 Cols: Pre-Run Statutory Checklist / Live Verdict Banner & SSE Trace */}
            <div className="lg:col-span-6 flex flex-col min-h-0 lg:overflow-y-auto p-4 space-y-3">
              {/* Error banner */}
              {errorMsg ? (
                <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block-ink text-xs flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
                  <span>{errorMsg}</span>
                </div>
              ) : null}

              {/* Honest DB degraded notice */}
              {dbDegraded ? (
                <div className="px-3.5 py-2 rounded-md bg-hold/10 text-hold-ink text-[11px] flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.6} />
                  <span>{dict.dbDegradedNotice}</span>
                </div>
              ) : null}

              {/* Active statutory rule checklist */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[12.5px] font-semibold tracking-[-0.015em] text-fg">
                  {dict.statutoryChecklist}
                  </h3>
                  <Badge tone={running ? 'info' : 'neutral'}>
                  {running ? dict.auditingLive : taskRecord ? dict.auditComplete : dict.readyForAudit}
                  </Badge>
                </div>
                <div className="rounded-md bg-surface border border-border divide-y divide-border">
                  {checklist.map((item) => {
                  const matchingFinding = findingsList.find((finding) =>
                    JSON.stringify(finding).includes(item.code)
                  );
                  const statusLabel = running
                    ? dict.checklistRunning
                    : taskRecord
                      ? killSwitch || resumeState
                        ? dict.checklistPending
                        : matchingFinding
                          ? dict.checklistViolation
                          : dict.checklistPassed
                      : dict.checklistPending;
                  const statusTone: 'info' | 'block' | 'pass' | 'neutral' = running
                    ? 'info'
                    : taskRecord
                      ? !killSwitch && !resumeState && matchingFinding
                        ? 'block'
                        : !killSwitch && !resumeState
                          ? 'pass'
                          : 'neutral'
                      : 'neutral';
                  const titleKey = ruleTitleKeys[item.code];
                  const title = locale === 'ar' && titleKey ? dict[titleKey] : item.title;
                  return (
                    <div
                      key={item.code}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-fg-dim/60 shrink-0" />
                        <div className="min-w-0">
                          <Ltr className="text-[11px] font-mono text-fg-muted">{item.code}</Ltr>
                          <div className="text-[12px] text-fg truncate">{title}</div>
                        </div>
                      </div>
                      <Badge tone={statusTone}>{statusLabel}</Badge>
                    </div>
                  );
                  })}
                </div>
                {String(currentPreset.body.packId ?? '') === 'fmc541' ? (
                  <div className="rounded-md border border-border bg-elevated/40 px-3.5 py-2.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-medium text-fg-muted">
                      {dict.historicalVacatedTitle}
                    </div>
                    <p className="text-[11px] text-fg-dim mt-1">
                      <Ltr>§ 541.4</Ltr> · {dict.historicalVacatedDescription}
                    </p>
                  </div>
                  <Badge tone="neutral">ADVISORY</Badge>
                  </div>
                ) : null}
                {fsm.status === 'idle' ? (
                  <p className="text-[11px] text-fg-dim leading-relaxed">
                  {currentPreset.description}
                  </p>
                ) : null}
              </div>

              {/* Kill-Switch Callout */}
              {killSwitch ? (
                <div className="px-3.5 py-3 rounded-md bg-hold/10 border border-hold/30 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-hold-ink shrink-0 mt-0.5" strokeWidth={1.6} />
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-hold-ink">{dict.killSwitchTitle}</div>
                    <p className="text-[11.5px] text-fg-muted leading-snug">{dict.killSwitchDesc}</p>
                  </div>
                </div>
              ) : null}

              {/* Inline MRTR Evidence Resume Bar */}
              {resumeState ? (
                <div className="rounded-md bg-surface border border-hold/35 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-hold-ink">
                      <CornerDownRight className="w-3.5 h-3.5" strokeWidth={1.7} />
                      {dict.resumeTitle}
                    </div>
                    <Badge tone="hold">{dict.verdictInputRequired}</Badge>
                  </div>
                  <p className="text-[11.5px] text-fg-muted leading-snug">
                    {dict.resumeHint}{' '}
                    <Ltr className="font-mono text-hold-ink">
                      {resumeState.missingFields.join(', ')}
                    </Ltr>
                  </p>
                  <textarea
                    value={resumeJson}
                    onChange={(e) => setResumeJson(e.target.value)}
                    rows={5}
                    spellCheck={false}
                    aria-label="Evidence patch JSON"
                    className="ltr-pin w-full px-2.5 py-2 text-[11px] font-mono rounded-sm bg-bg border border-border-strong text-fg focus:border-hold"
                  />
                  {resumeError ? (
                    <p className="text-[11px] text-block-ink">{resumeError}</p>
                  ) : null}
                  <Button
                    variant="emerald"
                    size="sm"
                    onClick={() => void handleResume()}
                    disabled={resuming}
                    className="w-full"
                  >
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" strokeWidth={1.7} />
                    {resuming ? dict.resumingBtn : dict.resumeBtn}
                  </Button>
                </div>
              ) : null}

              {/* High-Gravity Verdict Banner */}
              {running && !taskRecord ? (
                <div className="rounded-md bg-surface border border-border p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-info-ink">
                    <span>{dict.auditingLive}</span>
                  </div>
                  <div className="h-8 w-44 rounded-sm skeleton-shimmer" />
                  <div className="h-3.5 w-3/4 rounded-sm skeleton-shimmer" />
                </div>
              ) : taskRecord ? (
                <div className="print-card rounded-md bg-surface border border-border overflow-hidden">
                  <div className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={verdictTone(verdictVal || statusVal)} mono>
                            <Ltr>{verdictVal || statusVal || dict.auditComplete}</Ltr>
                          </Badge>
                          {dismissedFindings.length > 0 || taskRecord.counterVerifyRan ? (
                            <Badge tone="pass">{dict.counterVerified}</Badge>
                          ) : null}
                          {guardrailEvents.length > 0 ? (
                            <Badge tone="hold">
                              <Ltr>{guardrailEvents.length}</Ltr> {dict.guardrailTriggered}
                            </Badge>
                          ) : null}
                        </div>

                        <div className="pt-1 text-[26px] font-semibold tracking-[-0.03em] leading-none text-fg">
                          {killSwitch ? (
                            dict.humanReviewHold
                          ) : totalExposure > 0 ? (
                            <MoneyDisplay
                              amount={totalExposure}
                              currency={currency}
                              locale={locale}
                            />
                          ) : verdictVal === 'PASS' ? (
                            dict.compliantLabel
                          ) : resumeState ? (
                            dict.awaitingEvidence
                          ) : (
                            <MoneyDisplay amount={0} currency={currency} locale={locale} />
                          )}
                        </div>

                        <p className="text-[11.5px] text-fg-muted leading-snug">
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

                      {merkleRoot ? <HashChip label="merkle" value={merkleRoot} /> : null}
                    </div>

                    {/* Sleek Action Strip */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-border">
                      <Button
                        variant="primary"
                        size="xs"
                        onClick={handleDownloadCertificate}
                        disabled={!taskRecord.certificateHtml && !taskRecord.taskId}
                      >
                        <Download className="w-3 h-3" strokeWidth={1.6} />
                        {dict.offlineCertBtn}
                      </Button>
                      <Button variant="secondary" size="xs" onClick={handleShareProof}>
                        {copiedLink ? (
                          <Check className="w-3 h-3 text-pass-ink" strokeWidth={1.8} />
                        ) : (
                          <Share2 className="w-3 h-3" strokeWidth={1.6} />
                        )}
                        {copiedLink ? dict.linkCopied : dict.shareLinkBtn}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Expandable SSE Step Rows with ms pills */}
              {events.length > 0 ? (
                <div className="rounded-md bg-surface border border-border overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-border bg-elevated/40 flex items-center justify-between text-[11px]">
                    <span className="font-medium text-fg-muted">
                      {dict.sseFrames} (<Ltr>{events.length}</Ltr>)
                    </span>
                    {elapsedMs !== null ? (
                      <Ltr className="font-mono text-fg-dim tabular-nums">
                        {formatNumber(elapsedMs, locale, 1)} ms
                      </Ltr>
                    ) : null}
                  </div>
                  <div className="divide-y divide-border max-h-[220px] overflow-y-auto">
                    {events.map((ev, i) => {
                      const meta = EVENT_LABELS[ev.type] ?? {
                        label: ev.type,
                        tone: 'neutral' as const,
                      };
                      const prevMs = i > 0 ? events[i - 1].receivedAtMs : 0;
                      const deltaMs = Math.max(0, ev.receivedAtMs - prevMs);
                      return (
                        <div key={i} className="px-3.5 py-2 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                              <Ltr className="text-[11px] font-mono text-fg truncate">
                                step {ev.step}
                                {typeof ev.data.tool === 'string' ? ` · ${ev.data.tool}` : ''}
                              </Ltr>
                            </div>
                            <Ltr className="inline-flex items-center gap-1 text-[10px] font-mono text-fg-dim tabular-nums shrink-0">
                              <Clock className="w-3 h-3" strokeWidth={1.5} />
                              +{deltaMs.toFixed(1)}ms
                            </Ltr>
                          </div>
                          {typeof ev.data.rationale === 'string' && ev.data.rationale ? (
                            <p className="text-[11px] text-fg-muted leading-snug">
                              {ev.data.rationale}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Raw Trace Disclosure */}
              {taskRecord ? (
                <div className="rounded-md bg-surface border border-border overflow-hidden">
                  <Disclosure
                    label={dict.inspectRawTrace}
                    open={traceOpen}
                    onToggle={setTraceOpen}
                    className="border-t-0"
                    summary={<Ltr className="font-mono text-[10.5px]">{String(taskRecord.taskId ?? '')}</Ltr>}
                  >
                    <CodeBlock
                      label="task-record.json"
                      code={JSON.stringify(
                        {
                          taskId: taskRecord.taskId,
                          status: taskRecord.status,
                          verdict: taskRecord.verdict,
                          voidable: taskRecord.voidable,
                          persisted: taskRecord.persisted,
                          killSwitchTriggered: taskRecord.killSwitchTriggered,
                          minConfidence: taskRecord.minConfidence,
                          merkleRoot: taskRecord.merkleRoot,
                          eventChainValid: taskRecord.eventChainValid,
                          modelUsed: taskRecord.modelUsed,
                          guardrailEvents: taskRecord.guardrailEvents,
                          dismissedFindings: taskRecord.dismissedFindings,
                        },
                        null,
                        2
                      )}
                      maxHeight="200px"
                    />
                  </Disclosure>
                </div>
              ) : null}

              {/* Subtle status confirmation on passed run */}
              {fsm.status === 'completed' && verdictVal === 'PASS' ? (
                <div className="flex items-center gap-2 text-[11px] text-pass-ink px-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                  <span>{dict.verdictZeroDefects}</span>
                </div>
              ) : null}
            </div>
          </div>
        </section>
      </div>

      {/* Custom Invoice Intake Modal */}
      <Modal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        title={dict.intakeModalTitle}
        subtitle={dict.intakeModalSubtitle}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void ingestFile(file);
            }}
            className={`ease-sentinel rounded-md border border-dashed p-5 text-center transition-colors ${
              dragOver ? 'border-pass bg-pass/5' : 'border-border-strong bg-elevated/50'
            }`}
          >
            <Upload className="w-5 h-5 text-fg-dim mx-auto mb-2" strokeWidth={1.5} />
            <p className="text-xs font-medium text-fg">{dict.intakeDropTitle}</p>
            <p className="text-[11px] text-fg-dim mt-0.5">{dict.intakeDropHint}</p>
            <label className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface hover:bg-subtle border border-border-strong text-xs font-medium text-fg cursor-pointer">
              {dict.browseFile}
              <input
                type="file"
                accept=".json,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void ingestFile(file);
                }}
              />
            </label>
            {customFileMeta ? (
              <div className="mt-2.5 text-[11px] font-mono text-pass-ink">
                <Ltr>
                  {customFileMeta.name} ({formatNumber(customFileMeta.bytes, locale, 0)} B)
                </Ltr>
              </div>
            ) : null}
          </div>

          <textarea
            value={intakeText}
            onChange={(e) => setIntakeText(e.target.value)}
            rows={8}
            spellCheck={false}
            aria-label={dict.tabRawJson}
            className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
          />

          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCustomModalOpen(false)}>
              {dict.cancel}
            </Button>
            <Button
              variant="emerald"
              size="sm"
              onClick={() => {
                setCustomModalOpen(false);
                void handleLaunch();
              }}
            >
              <Play className="w-3.5 h-3.5" strokeWidth={1.8} />
              {dict.runAgent}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
