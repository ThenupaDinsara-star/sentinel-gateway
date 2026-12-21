import React, { useState, useRef } from 'react';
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
  FileSearch,
} from 'lucide-react';
import { apiRequest, postJson, resolveApiUrl, streamAgentRun, type AgentSseEvent } from '../lib/api';
import { AGENT_PRESETS, SYNTHETIC_UCP600_DISCREPANT, type AgentPreset } from '../lib/presets';
import { I18N, type Locale, type WorkspaceId } from '../lib/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Disclosure,
  HashChip,
  verdictTone,
} from '../components/ui';

interface ResumeState {
  taskId: string;
  missingFields: string[];
  reason?: string;
}

type IntakeMode = 'brief' | 'upload' | 'json';

interface GateStage {
  id: 'sanitize' | 'extract' | 'law' | 'verify' | 'seal';
  label: string;
  hint: string;
}

const GATE_STAGES: GateStage[] = [
  { id: 'sanitize', label: 'Sanitize', hint: 'Normalize obfuscation, block prompt overrides, redact PII.' },
  { id: 'extract', label: 'Extract', hint: 'Ground fields and enforce C ≥ 0.88 fail-closed guardrail.' },
  { id: 'law', label: 'Deterministic Law', hint: 'Execute pure statutory rule packs with zero LLM guessing.' },
  { id: 'verify', label: 'Counter-Verify', hint: 'Cross-check contradictions and vacated regulatory clauses.' },
  { id: 'seal', label: 'Merkle Seal', hint: 'Anchor RFC 8785 JCS leaf inside RFC 6962 transparency log.' },
];

const EVENT_LABELS: Record<string, { label: string; tone: 'info' | 'pass' | 'hold' | 'block' | 'neutral' }> = {
  'agent.plan': { label: 'Plan', tone: 'info' },
  'agent.tool_call': { label: 'Gate Call', tone: 'neutral' },
  'agent.tool_result': { label: 'Observation', tone: 'pass' },
  'agent.self_correction': { label: 'Counter-Verify', tone: 'hold' },
  'agent.guardrail': { label: 'Guardrail', tone: 'block' },
  'agent.input_required': { label: 'Evidence Required', tone: 'hold' },
  'agent.complete': { label: 'Merkle Seal', tone: 'pass' },
};

function classifyEventStage(ev: AgentSseEvent): GateStage['id'] {
  const tool = String(ev.data?.tool ?? '').toLowerCase();
  const rationale = String(ev.data?.rationale ?? '').toLowerCase();
  if (ev.type === 'agent.guardrail' || tool.includes('firewall') || tool.includes('sanitize') || rationale.includes('sanitiz')) {
    return 'sanitize';
  }
  if (tool.includes('extract') || tool.includes('confidence') || ev.type === 'agent.plan') {
    return 'extract';
  }
  if (ev.type === 'agent.self_correction' || tool.includes('counter') || tool.includes('rebuttal')) {
    return 'verify';
  }
  if (ev.type === 'agent.complete' || tool.includes('merkle') || tool.includes('proof') || tool.includes('certificate')) {
    return 'seal';
  }
  return 'law';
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
  const t = I18N[locale];
  const [selectedPreset, setSelectedPreset] = useState<string>(AGENT_PRESETS[0].id);
  const [intakeMode, setIntakeMode] = useState<IntakeMode>('brief');
  const [goalText, setGoalText] = useState<string>(String(AGENT_PRESETS[0].body.goal ?? ''));
  const [intakeText, setIntakeText] = useState<string>(JSON.stringify(AGENT_PRESETS[0].body, null, 2));
  const [uploadedFileMeta, setUploadedFileMeta] = useState<{ name: string; bytes: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState<AgentSseEvent[]>([]);
  const [taskRecord, setTaskRecord] = useState<Record<string, unknown> | null>(null);
  const [resumeState, setResumeState] = useState<ResumeState | null>(null);
  const [resumeJson, setResumeJson] = useState<string>(
    JSON.stringify({ packet: { mt700: SYNTHETIC_UCP600_DISCREPANT.mt700 } }, null, 2)
  );
  const [resuming, setResuming] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const currentPreset: AgentPreset =
    AGENT_PRESETS.find((p) => p.id === selectedPreset) ?? AGENT_PRESETS[0];

  const loadPreset = (preset: AgentPreset) => {
    setSelectedPreset(preset.id);
    setGoalText(String(preset.body.goal ?? ''));
    setIntakeText(JSON.stringify(preset.body, null, 2));
    setUploadedFileMeta(null);
    setError(null);
    setResumeState(null);
  };

  const ingestFile = async (file: File) => {
    const text = await file.text();
    setUploadedFileMeta({ name: file.name, bytes: file.size });
    setIntakeText(text);
    setError(null);
  };

  const handleLaunch = async () => {
    setError(null);
    setEvents([]);
    setTaskRecord(null);
    setResumeState(null);
    setCopiedLink(false);

    let body: Record<string, unknown>;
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

    if (intakeMode === 'brief' && goalText.trim()) {
      body.goal = goalText.trim();
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);

    let lastTaskId = '';
    const streamRes = await streamAgentRun(
      body,
      (ev) => {
        if (ev.taskId) lastTaskId = ev.taskId;
        setEvents((prev) => [...prev, ev]);
        if (ev.type === 'agent.input_required') {
          const ir = (ev.data.inputRequired ?? ev.data) as Record<string, unknown>;
          const missing = Array.isArray(ir.missing_fields)
            ? ir.missing_fields.map(String)
            : Array.isArray(ir.missingFields)
              ? ir.missingFields.map(String)
              : ['evidence'];
          setResumeState({
            taskId: ev.taskId || lastTaskId,
            missingFields: missing,
            reason: typeof ir.reason === 'string' ? ir.reason : undefined,
          });
        }
        if (ev.type === 'agent.complete') {
          setTaskRecord(ev.data);
          if (ev.data.status === 'INPUT_REQUIRED') {
            setResumeState((prev) =>
              prev ?? {
                taskId: ev.taskId || lastTaskId,
                missingFields: ['packet.mt700'],
              }
            );
          }
        }
      },
      ctrl.signal
    );

    setRunning(false);
    if (!streamRes.ok) {
      setError(streamRes.error || 'Audit run failed.');
      return;
    }

    if (lastTaskId) {
      const detail = await apiRequest<Record<string, unknown>>(
        `/v1/agent/runs/${encodeURIComponent(lastTaskId)}`
      );
      if (detail.meta.ok && detail.data && typeof detail.data === 'object') {
        const full = detail.data;
        setTaskRecord(full);
        if (typeof full.taskId === 'string' && onRunCreated && full.merkleRoot) {
          onRunCreated({
            runId: full.taskId,
            leafPayload: full.leafPayload ?? full.leaf_payload,
            proof: full.merkleProof ?? full.merkle_proof,
            checkpoint: full.checkpoint,
            packId: typeof full.packId === 'string' ? full.packId : undefined,
          });
        }
        if (full.status === 'INPUT_REQUIRED' && full.inputRequired && typeof full.inputRequired === 'object') {
          const ir = full.inputRequired as Record<string, unknown>;
          const mf = Array.isArray(ir.missing_fields)
            ? ir.missing_fields.map(String)
            : Array.isArray(ir.missingFields)
              ? ir.missingFields.map(String)
              : ['packet.mt700'];
          setResumeState({
            taskId: lastTaskId,
            missingFields: mf,
            reason: typeof ir.reason === 'string' ? ir.reason : undefined,
          });
        }
      }
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const handleResume = async () => {
    if (!resumeState) return;
    setError(null);
    let patch: Record<string, unknown>;
    try {
      patch = JSON.parse(resumeJson);
    } catch {
      setError('Evidence patch must be valid JSON.');
      return;
    }
    setResuming(true);
    const res = await postJson<Record<string, unknown>>(
      `/v1/agent/runs/${encodeURIComponent(resumeState.taskId)}/resume`,
      patch
    );
    setResuming(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setTaskRecord(res.data);
    setEvents((prev) => [
      ...prev,
      {
        type: 'agent.complete',
        taskId: resumeState.taskId,
        step: Number(res.data.stepsExecuted ?? prev.length),
        timestamp: new Date().toISOString(),
        data: {
          status: res.data.status,
          verdict: res.data.verdict,
          resumed: true,
          merkleRoot: res.data.merkleRoot,
        },
        receivedAtMs: res.meta.elapsedMs,
      },
    ]);
    if (res.data.status !== 'INPUT_REQUIRED') {
      setResumeState(null);
    }
  };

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
      window.open(resolveApiUrl(`/v1/runs/${encodeURIComponent(String(taskRecord.taskId))}/certificate.html`), '_blank', 'noopener,noreferrer');
    }
  };

  const handleShareProof = () => {
    const id = typeof taskRecord?.taskId === 'string' ? taskRecord.taskId : null;
    const url = id
      ? `${window.location.origin}/verify/${encodeURIComponent(id)}`
      : window.location.href;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const statusVal = String(taskRecord?.status ?? '');
  const verdictVal = String(taskRecord?.verdict ?? '');
  const merkleRoot = typeof taskRecord?.merkleRoot === 'string' ? taskRecord.merkleRoot : null;
  const elapsedMs = typeof taskRecord?.elapsedMs === 'number' ? taskRecord.elapsedMs : null;
  const totalExposure = Number(taskRecord?.totalExposure ?? 0);
  const currency = String(taskRecord?.currency ?? 'USD');
  const killSwitch = taskRecord?.killSwitchTriggered === true;
  const findingsList = Array.isArray(taskRecord?.findings)
    ? (taskRecord.findings as Array<Record<string, unknown>>)
    : [];
  const dismissedFindings = Array.isArray(taskRecord?.dismissedFindings)
    ? (taskRecord.dismissedFindings as Array<Record<string, unknown>>)
    : [];
  const guardrailEvents = Array.isArray(taskRecord?.guardrailEvents)
    ? (taskRecord.guardrailEvents as Array<unknown>)
    : [];

  // Derive per-gate status & latency from live SSE events + final record
  const gateTimings: Partial<Record<GateStage['id'], number>> = {};
  const gateSeen = new Set<GateStage['id']>();
  events.forEach((ev, idx) => {
    const stage = classifyEventStage(ev);
    gateSeen.add(stage);
    const prevMs = idx > 0 ? events[idx - 1].receivedAtMs : 0;
    const delta = Math.max(0, ev.receivedAtMs - prevMs);
    gateTimings[stage] = (gateTimings[stage] ?? 0) + delta;
  });
  if (taskRecord) {
    gateSeen.add('sanitize');
    gateSeen.add('extract');
    if (!killSwitch && statusVal !== 'INPUT_REQUIRED') {
      gateSeen.add('law');
      gateSeen.add('verify');
    }
    if (merkleRoot) gateSeen.add('seal');
  }

  const postureStatus = running
    ? 'Auditing Live'
    : statusVal === 'INPUT_REQUIRED'
      ? 'Evidence Required'
      : killSwitch
        ? 'Human Review Hold'
        : taskRecord
          ? `Audit Complete${verdictVal ? ` · ${verdictVal}` : ''}`
          : 'Ready for Audit';

  const postureTone = running
    ? 'info'
    : statusVal === 'INPUT_REQUIRED' || killSwitch
      ? 'hold'
      : taskRecord
        ? verdictTone(verdictVal || statusVal)
        : 'neutral';

  const citations = Array.from(
    new Set(
      findingsList
        .map((f) => String(f.clause ?? f.ruleId ?? '').trim())
        .filter(Boolean)
    )
  ).slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Calm 4-Pill Executive Posture Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border border-border text-xs">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                postureTone === 'pass'
                  ? 'bg-pass'
                  : postureTone === 'block'
                    ? 'bg-block'
                    : postureTone === 'hold'
                      ? 'bg-hold'
                      : postureTone === 'info'
                        ? 'bg-info'
                        : 'bg-fg-dim'
              }`}
            />
            <span className="text-fg-dim">Status:</span>
            <span className="font-medium text-fg">{postureStatus}</span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface border border-border text-xs">
            <ShieldCheck className="w-3.5 h-3.5 text-pass" strokeWidth={1.6} />
            <span className="text-fg-dim">Guardrail:</span>
            <span className="font-medium text-fg">C ≥ 0.88 Enforced</span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface border border-border text-xs">
            <Lock className="w-3.5 h-3.5 text-fg-muted" strokeWidth={1.5} />
            <span className="text-fg-dim">Privacy:</span>
            <span className="ltr-pin font-mono text-[11px] text-fg">ZDR (store: false)</span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface border border-border text-xs">
            <span className="text-fg-dim">Integrity:</span>
            <span className="ltr-pin font-mono text-[11px] text-fg">RFC 8785 + Merkle</span>
          </div>
        </div>

        <span className="text-[11px] text-fg-dim">
          Synthetic Golden Corpus · Factual Draft · Not Legal Advice
        </span>
      </div>

      {/* Zero-Truncation Scenario Selector */}
      <section aria-label="Synthetic case scenarios" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold tracking-[-0.02em] text-fg">
              Select a synthetic audit scenario
            </h2>
            <p className="text-xs text-fg-dim mt-0.5">
              Each scenario runs live deterministic statutory rules over the Synthetic Golden Corpus.
            </p>
          </div>
          {onNavigate ? (
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="ease-sentinel inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
            >
              <History className="w-3.5 h-3.5" strokeWidth={1.5} />
              View Defect History
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {AGENT_PRESETS.map((p) => {
            const active = selectedPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => loadPreset(p)}
                aria-pressed={active}
                className={`ease-sentinel text-start rounded-lg p-4 transition-colors flex flex-col justify-between gap-3 ${
                  active
                    ? 'bg-elevated border border-border-strong hero-specular'
                    : 'bg-surface border border-border hover:bg-elevated/60 hover:border-border-strong'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-fg-dim">{p.corridor}</span>
                    <Badge tone={active ? p.tone : 'neutral'}>{p.tag}</Badge>
                  </div>
                  <div className="text-[14px] font-semibold tracking-[-0.015em] text-fg leading-snug">
                    {p.label}
                  </div>
                  <p className="text-xs text-fg-muted leading-relaxed">{p.description}</p>
                </div>

                <div className="pt-2.5 border-t border-border flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-fg-dim">{p.statutoryPack}</span>
                  <span className="ltr-pin font-mono font-medium text-fg tabular-nums">
                    {p.exposureLabel}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Asymmetric 5 / 7 Split Desktop Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column — Executive Case Intake */}
        <div className="xl:col-span-5 space-y-5">
          <Card>
            <CardHeader
              title="Executive case intake"
              subtitle={currentPreset.corridor}
              icon={<FileSearch className="w-4 h-4" strokeWidth={1.5} />}
              action={
                <div
                  className="inline-flex items-center p-0.5 rounded-md bg-elevated"
                  role="tablist"
                  aria-label="Intake mode"
                >
                  {(
                    [
                      { id: 'brief', label: 'Case Brief' },
                      { id: 'upload', label: 'Upload' },
                      { id: 'json', label: 'Raw JSON' },
                    ] as Array<{ id: IntakeMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={intakeMode === m.id}
                      onClick={() => setIntakeMode(m.id)}
                      className={`ease-sentinel px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                        intakeMode === m.id
                          ? 'bg-surface text-fg shadow-card'
                          : 'text-fg-dim hover:text-fg'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              }
            />

            <div className="p-5 space-y-5">
              {intakeMode === 'brief' ? (
                <div className="space-y-4">
                  <div className="rounded-md bg-elevated/60 divide-y divide-border">
                    {currentPreset.briefFacts.map((fact) => (
                      <div
                        key={fact.label}
                        className="px-3.5 py-2.5 flex items-baseline justify-between gap-4 text-xs"
                      >
                        <span className="text-fg-dim shrink-0">{fact.label}</span>
                        <span className="text-fg font-medium text-end">{fact.value}</span>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="sentinel-goal-input"
                      className="block text-xs font-medium text-fg-muted"
                    >
                      Investigation instruction
                    </label>
                    <textarea
                      id="sentinel-goal-input"
                      value={goalText}
                      onChange={(e) => setGoalText(e.target.value)}
                      rows={3}
                      className="w-full px-3.5 py-2.5 text-xs leading-relaxed rounded-md bg-bg border border-border text-fg placeholder:text-fg-dim focus:border-info resize-y"
                    />
                  </div>
                </div>
              ) : intakeMode === 'upload' ? (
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
                  className={`ease-sentinel rounded-lg border border-dashed p-8 text-center transition-colors ${
                    dragOver
                      ? 'border-pass bg-pass/5'
                      : 'border-border-strong bg-elevated/40'
                  }`}
                >
                  <Upload className="w-6 h-6 text-fg-dim mx-auto mb-3" strokeWidth={1.5} />
                  <p className="text-xs font-medium text-fg">
                    Drop an invoice JSON or plain-text notice
                  </p>
                  <p className="text-[11px] text-fg-dim mt-1">
                    Processed statelessly under Zero Data Retention (store: false).
                  </p>
                  <label className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-elevated hover:bg-subtle border border-border-strong text-xs font-medium text-fg cursor-pointer">
                    Browse file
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
                  {uploadedFileMeta ? (
                    <div className="mt-4 text-[11px] font-mono text-pass">
                      Loaded {uploadedFileMeta.name} ({uploadedFileMeta.bytes.toLocaleString()} B)
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-fg-dim">
                    <span>Editable payload (JSON or plain text)</span>
                    <span className="ltr-pin font-mono">UTF-8</span>
                  </div>
                  <textarea
                    value={intakeText}
                    onChange={(e) => setIntakeText(e.target.value)}
                    rows={12}
                    spellCheck={false}
                    className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
                  />
                </div>
              )}

              {error ? (
                <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block text-xs flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="space-y-2.5 pt-1">
                {running ? (
                  <Button
                    variant="danger"
                    size="md"
                    onClick={handleStop}
                    className="w-full"
                  >
                    <Square className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Stop Audit
                  </Button>
                ) : (
                  <Button
                    variant="emerald"
                    size="md"
                    onClick={handleLaunch}
                    className="w-full"
                  >
                    <Play className="w-3.5 h-3.5" strokeWidth={1.85} />
                    {t.runAgent}
                  </Button>
                )}
                <p className="text-[11px] text-fg-dim text-center">
                  Deterministic rule execution · Zero Data Retention · Not legal advice
                </p>
              </div>
            </div>
          </Card>

          {/* Inline Evidence Required Callout (MRTR Pause & Resume) */}
          {resumeState ? (
            <Card className="border-hold/35">
              <CardHeader
                title="Evidence required to complete audit"
                subtitle={
                  resumeState.reason ||
                  `Missing documentary evidence: ${resumeState.missingFields.join(', ')}`
                }
                icon={<CornerDownRight className="w-4 h-4 text-hold" strokeWidth={1.6} />}
                action={<Badge tone="hold">Action Required</Badge>}
              />
              <div className="p-5 space-y-4">
                <p className="text-xs text-fg-muted leading-relaxed">
                  Audit paused rather than guessing absent Letter of Credit terms. Missing fields:{' '}
                  <span className="ltr-pin font-mono text-hold">
                    {resumeState.missingFields.join(', ')}
                  </span>
                  . Attach the missing MT700 evidence below to resume verification and seal the proof.
                </p>
                <textarea
                  value={resumeJson}
                  onChange={(e) => setResumeJson(e.target.value)}
                  rows={7}
                  spellCheck={false}
                  aria-label="Evidence patch JSON"
                  className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border-strong text-fg focus:border-hold"
                />
                <Button
                  variant="emerald"
                  size="sm"
                  onClick={handleResume}
                  disabled={resuming}
                  className="w-full"
                >
                  <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {resuming ? 'Resuming Audit...' : 'Submit Evidence & Resume Audit'}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>

        {/* Right Column — Glass-Box Investigation Dossier */}
        <div className="xl:col-span-7 space-y-5 min-h-[460px]">
          {/* 5-Stage Neuro-Symbolic Gate Rail */}
          <Card className="overflow-hidden">
            {running ? <div className="progress-beam" aria-label="Audit executing" /> : null}
            <div className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-[13px] font-semibold tracking-[-0.015em] text-fg">
                  5-stage neuro-symbolic gate rail
                </h2>
                <span className="text-[11px] text-fg-dim">
                  {running
                    ? 'Streaming live execution...'
                    : elapsedMs !== null
                      ? `Completed in ${elapsedMs} ms`
                      : 'Sequential fail-closed verification'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {GATE_STAGES.map((stage, idx) => {
                  const completed = gateSeen.has(stage.id);
                  const isActive =
                    running &&
                    events.length > 0 &&
                    classifyEventStage(events[events.length - 1]) === stage.id;
                  const heldStage = killSwitch && stage.id === 'extract';
                  const latency = gateTimings[stage.id];
                  return (
                    <div
                      key={stage.id}
                      className={`ease-sentinel rounded-md p-3 transition-colors ${
                        heldStage
                          ? 'bg-hold/15 text-hold'
                          : isActive
                            ? 'bg-info/15 text-info'
                            : completed
                              ? 'bg-pass/10 text-fg'
                              : 'bg-elevated/60 text-fg-dim'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1.5">
                        <span className="ltr-pin font-mono text-[10px] opacity-80">
                          0{idx + 1}
                        </span>
                        {heldStage ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-hold" strokeWidth={1.6} />
                        ) : completed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-pass" strokeWidth={1.6} />
                        ) : (
                          <span className="w-1.5 h-1.5 rounded-full bg-fg-dim/40" />
                        )}
                      </div>
                      <div className="text-xs font-medium leading-tight">{stage.label}</div>
                      <div className="ltr-pin font-mono text-[10px] text-fg-dim mt-1 tabular-nums">
                        {latency !== undefined ? `${latency.toFixed(1)} ms` : heldStage ? 'HOLD' : 'Standby'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* Kill-Switch Callout */}
          {killSwitch ? (
            <div className="px-5 py-4 rounded-lg bg-hold/10 border border-hold/30 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-hold mt-0.5 shrink-0" strokeWidth={1.6} />
              <div className="space-y-1">
                <div className="text-xs font-semibold text-hold">{t.killSwitchTitle}</div>
                <p className="text-xs text-fg-muted leading-relaxed">{t.killSwitchDesc}</p>
              </div>
            </div>
          ) : null}

          {/* Executive Verdict Anchor */}
          <Card hero className="overflow-hidden min-h-[280px] flex flex-col">
            <div className="p-6 flex-1 space-y-5">
              {!taskRecord && !running ? (
                <div className="space-y-5">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-fg-dim">
                      Pre-audit blueprint
                    </div>
                    <h3 className="text-lg font-semibold tracking-[-0.025em] text-fg leading-tight">
                      How five deterministic gates prevent AI hallucination
                    </h3>
                    <p className="text-xs text-fg-muted leading-relaxed max-w-2xl">
                      No language model is allowed to invent a verdict, waive a guardrail, or forge a cryptographic root. Select any case on the left and run the statutory audit to inspect live evidence and generate a verifiable offline certificate.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pt-1">
                    {GATE_STAGES.map((stage, idx) => (
                      <div key={stage.id} className="flex items-start gap-2.5 text-xs">
                        <span className="ltr-pin font-mono text-[10px] text-pass mt-0.5 shrink-0">
                          0{idx + 1}
                        </span>
                        <div>
                          <div className="font-medium text-fg">{stage.label}</div>
                          <div className="text-[11px] text-fg-dim leading-snug">{stage.hint}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : running && !taskRecord ? (
                <div className="space-y-4">
                  <div className="text-xs font-medium text-info">
                    Evaluating statutory rules and anchoring evidence...
                  </div>
                  <div className="h-9 w-56 rounded-md skeleton-shimmer" />
                  <div className="h-4 w-full max-w-md rounded skeleton-shimmer" />
                  <div className="h-4 w-72 rounded skeleton-shimmer" />
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={verdictTone(verdictVal || statusVal)} mono>
                          {verdictVal || statusVal || 'COMPLETE'}
                        </Badge>
                        {taskRecord?.packId ? (
                          <Badge tone="neutral" mono>
                            {String(taskRecord.packId)}
                          </Badge>
                        ) : null}
                        {dismissedFindings.length > 0 || taskRecord?.counterVerifyRan ? (
                          <Badge tone="pass">Counter-Verified</Badge>
                        ) : null}
                        {guardrailEvents.length > 0 ? (
                          <Badge tone="hold">{guardrailEvents.length} Guardrail Trigger(s)</Badge>
                        ) : null}
                      </div>

                      <div className="text-3xl font-semibold tracking-[-0.03em] tabular-nums text-fg leading-none pt-1">
                        {killSwitch
                          ? 'Human Review Hold'
                          : totalExposure > 0
                            ? `${currency} ${totalExposure.toLocaleString()}`
                            : verdictVal === 'PASS'
                              ? 'Compliant'
                              : statusVal === 'INPUT_REQUIRED'
                                ? 'Awaiting Evidence'
                                : `${currency} 0`}
                      </div>
                      <p className="text-xs text-fg-muted leading-relaxed">
                        {killSwitch
                          ? 'Confidence fell below 0.88. Disputed amounts and XML compilation are suppressed until human sign-off.'
                          : statusVal === 'INPUT_REQUIRED'
                            ? 'Audit paused before verdict. Provide missing documentary evidence on the left to complete verification.'
                            : findingsList.length > 0
                              ? `${findingsList.length} factual finding(s) documented${dismissedFindings.length > 0 ? ` · ${dismissedFindings.length} vacated/invalid claim(s) dismissed` : ''}. Factual draft ready for operator review.`
                              : 'All evaluated statutory rules passed with zero deterministic defects.'}
                      </p>
                    </div>

                    {merkleRoot ? <HashChip label="merkle" value={merkleRoot} /> : null}
                  </div>

                  {citations.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {citations.map((c) => (
                        <span
                          key={c}
                          className="ltr-pin px-2 py-0.5 rounded-sm bg-elevated text-[11px] font-mono text-fg-muted"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {/* Sleek 1-Row Action Bar */}
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleDownloadCertificate}
                      disabled={!taskRecord?.certificateHtml && !taskRecord?.taskId}
                    >
                      <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                      {t.downloadCert}
                    </Button>

                    <Button variant="secondary" size="sm" onClick={handleShareProof}>
                      {copiedLink ? (
                        <Check className="w-3.5 h-3.5 text-pass" strokeWidth={1.75} />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                      )}
                      {copiedLink ? 'Proof Link Copied' : 'Share Proof Link'}
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setTraceOpen((o) => !o)}
                    >
                      {traceOpen ? 'Hide Forensic Trace' : 'Inspect Forensic Trace'}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Single-Click Collapsible Forensic Trace */}
            <Disclosure
              label="Forensic Trace"
              summary={
                events.length > 0
                  ? `${events.length} timeline frame(s)${elapsedMs !== null ? ` · ${elapsedMs} ms` : ''}`
                  : 'Inspect execution events & raw JSON'
              }
              open={traceOpen}
              onToggle={setTraceOpen}
            >
              <div className="space-y-4">
                {events.length === 0 ? (
                  <p className="text-xs text-fg-dim">
                    Run a statutory audit to record real-time execution frames and cryptographic receipts.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[340px] overflow-auto pe-1">
                    {events.map((ev, i) => {
                      const meta = EVENT_LABELS[ev.type] ?? {
                        label: ev.type,
                        tone: 'neutral' as const,
                      };
                      const prevMs = i > 0 ? events[i - 1].receivedAtMs : 0;
                      const deltaMs = Math.max(0, ev.receivedAtMs - prevMs);
                      return (
                        <div key={i} className="rounded-md bg-bg p-3 border border-border space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                              <span className="ltr-pin text-[11px] font-mono text-fg">
                                step {ev.step}
                                {typeof ev.data.tool === 'string' ? ` · ${ev.data.tool}` : ''}
                              </span>
                            </div>
                            <span className="ltr-pin inline-flex items-center gap-1 text-[10px] font-mono text-fg-dim tabular-nums">
                              <Clock className="w-3 h-3" strokeWidth={1.5} />
                              +{deltaMs.toFixed(1)} ms
                            </span>
                          </div>
                          {typeof ev.data.rationale === 'string' && ev.data.rationale ? (
                            <p className="text-[11px] text-fg-muted leading-snug">{ev.data.rationale}</p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}

                {taskRecord ? (
                  <CodeBlock
                    label="Task Record JSON (Inspect Raw)"
                    code={JSON.stringify(
                      {
                        taskId: taskRecord.taskId,
                        status: taskRecord.status,
                        verdict: taskRecord.verdict,
                        voidable: taskRecord.voidable,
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
                    maxHeight="240px"
                  />
                ) : null}
              </div>
            </Disclosure>
          </Card>
        </div>
      </div>
    </div>
  );
}
