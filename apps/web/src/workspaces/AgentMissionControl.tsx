import React, { useState, useRef } from 'react';
import {
  Play,
  Square,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  GitCommitHorizontal,
  ArrowRight,
  Cpu,
  Clock,
  Lock,
  Sparkles,
  CornerDownRight,
} from 'lucide-react';
import { apiRequest, postJson, streamAgentRun, type AgentSseEvent } from '../lib/api';
import { AGENT_PRESETS, SYNTHETIC_UCP600_DISCREPANT, type AgentPreset } from '../lib/presets';
import { I18N, type Locale } from '../lib/i18n';
import { Badge, Button, Card, CardHeader, CodeBlock, HashChip, StatTile, verdictTone } from '../components/ui';

interface ResumeState {
  taskId: string;
  missingFields: string[];
  reason?: string;
}

const EVENT_META: Record<string, { label: string; color: string }> = {
  'agent.plan': { label: 'PLAN', color: 'text-info border-info/30 bg-info/10' },
  'agent.tool_call': { label: 'TOOL CALL', color: 'text-fg border-border-strong bg-elevated' },
  'agent.tool_result': { label: 'OBSERVATION', color: 'text-pass border-pass/30 bg-pass/10' },
  'agent.self_correction': { label: 'COUNTER-VERIFY', color: 'text-hold border-hold/30 bg-hold/10' },
  'agent.guardrail': { label: 'GUARDRAIL', color: 'text-block border-block/30 bg-block/10' },
  'agent.input_required': { label: 'INPUT REQUIRED', color: 'text-hold border-hold/30 bg-hold/10' },
  'agent.complete': { label: 'PROOF / COMPLETE', color: 'text-pass border-pass/30 bg-pass/10' },
};

export function AgentMissionControl({ locale }: { locale: Locale }) {
  const t = I18N[locale];
  const [selectedPreset, setSelectedPreset] = useState<string>(AGENT_PRESETS[0].id);
  const [intakeText, setIntakeText] = useState<string>(JSON.stringify(AGENT_PRESETS[0].body, null, 2));
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState<AgentSseEvent[]>([]);
  const [taskRecord, setTaskRecord] = useState<Record<string, unknown> | null>(null);
  const [resumeState, setResumeState] = useState<ResumeState | null>(null);
  const [resumeJson, setResumeJson] = useState<string>(
    JSON.stringify({ packet: { mt700: SYNTHETIC_UCP600_DISCREPANT.mt700 } }, null, 2)
  );
  const [resuming, setResuming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadPreset = (preset: AgentPreset) => {
    setSelectedPreset(preset.id);
    setIntakeText(JSON.stringify(preset.body, null, 2));
    setError(null);
    setResumeState(null);
  };

  const handleLaunch = async () => {
    setError(null);
    setEvents([]);
    setTaskRecord(null);
    setResumeState(null);

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(intakeText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        body = { rawText: intakeText, packId: 'auto' };
      } else {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // Allow plain unstructured text intake directly
      body = { rawText: intakeText, goal: intakeText.slice(0, 240), packId: 'auto' };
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
      setError(streamRes.error || 'Agent run failed.');
      return;
    }

    if (lastTaskId) {
      const detail = await apiRequest<Record<string, unknown>>(
        `/v1/agent/runs/${encodeURIComponent(lastTaskId)}`
      );
      if (detail.meta.ok && detail.data && typeof detail.data === 'object') {
        const full = detail.data;
        setTaskRecord(full);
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
      setError('Resume patch must be valid JSON.');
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

  const statusVal = String(taskRecord?.status ?? '');
  const verdictVal = String(taskRecord?.verdict ?? '');
  const merkleRoot = typeof taskRecord?.merkleRoot === 'string' ? taskRecord.merkleRoot : null;
  const elapsedMs = typeof taskRecord?.elapsedMs === 'number' ? taskRecord.elapsedMs : null;
  const stepsExecuted = typeof taskRecord?.stepsExecuted === 'number' ? taskRecord.stepsExecuted : events.filter((e) => e.type === 'agent.tool_call').length;
  const killSwitch = taskRecord?.killSwitchTriggered === true;

  return (
    <div className="space-y-4">
      {/* Top KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile
          label="Agent Status"
          value={statusVal || (running ? 'STREAMING' : 'IDLE')}
          tone={statusVal ? verdictTone(statusVal) : running ? 'info' : 'neutral'}
          sub={verdictVal ? `Authoritative verdict: ${verdictVal}` : 'Bounded max 6 steps · 28s wall-clock'}
        />
        <StatTile
          label="Tool Steps Executed"
          value={`${stepsExecuted} / 6`}
          sub="Constitutional loop guardrails active"
          tone={stepsExecuted > 0 ? 'info' : 'neutral'}
        />
        <StatTile
          label="End-to-End Elapsed"
          value={elapsedMs !== null ? `${elapsedMs} ms` : '--'}
          sub={taskRecord?.plannerUsed ? String(taskRecord.plannerUsed) : 'POST /v1/agent/run (SSE)'}
        />
        <StatTile
          label="Event Chain Integrity"
          value={taskRecord ? (taskRecord.eventChainValid === false ? 'BROKEN' : 'VERIFIED') : '--'}
          tone={taskRecord ? (taskRecord.eventChainValid === false ? 'block' : 'pass') : 'neutral'}
          sub={merkleRoot ? `Root ${merkleRoot.slice(0, 12)}...` : 'RFC 6962 log anchor'}
        />
      </div>

      {/* Presets */}
      <Card>
        <CardHeader
          title="1-Click Autonomous Investigation Presets"
          subtitle="Synthetic fixtures mapped directly to POST /v1/agent/run with real text/event-stream SSE"
          icon={<Sparkles className="w-4 h-4" strokeWidth={1.5} />}
        />
        <div className="p-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2">
          {AGENT_PRESETS.map((p) => {
            const active = selectedPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => loadPreset(p)}
                className={`text-start p-3 rounded-md border transition-colors ${
                  active
                    ? 'bg-elevated border-info/60'
                    : 'bg-bg border-border hover:border-border-strong hover:bg-elevated/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span className="text-[11px] font-semibold text-fg truncate">{p.label}</span>
                  <Badge tone={p.id === 'blurry-scan' ? 'hold' : p.id === 'prompt-injection' ? 'block' : 'info'}>
                    {p.tag}
                  </Badge>
                </div>
                <p className="text-[10px] text-fg-muted leading-snug line-clamp-2">{p.description}</p>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Main Split: Intake + Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 space-y-4">
          <Card>
            <CardHeader
              title="Unstructured / Structured Intake"
              subtitle="Paste JSON payload or plain free-text invoice/dispute instructions"
              icon={<Cpu className="w-4 h-4" strokeWidth={1.5} />}
              action={
                running ? (
                  <Button variant="danger" size="xs" onClick={handleStop}>
                    <Square className="w-3 h-3" strokeWidth={1.5} />
                    Stop
                  </Button>
                ) : (
                  <Button variant="primary" size="xs" onClick={handleLaunch}>
                    <Play className="w-3 h-3" strokeWidth={1.5} />
                    {t.runAgent}
                  </Button>
                )
              }
            />
            <div className="p-3 space-y-3">
              <textarea
                value={intakeText}
                onChange={(e) => setIntakeText(e.target.value)}
                rows={14}
                spellCheck={false}
                className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info resize-y"
              />
              {error ? (
                <div className="px-3 py-2 rounded-md border border-block/30 bg-block/10 text-block text-xs flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-fg-dim">
                <span className="inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" strokeWidth={1.5} />
                  Guardrails: C &lt; 0.88 Kill-Switch
                </span>
                <span>·</span>
                <span>Loop Detector</span>
                <span>·</span>
                <span>Verdict Tamper Lock</span>
              </div>
            </div>
          </Card>

          {/* Inline MRTR Resume Bar */}
          {resumeState ? (
            <Card className="border-hold/50">
              <CardHeader
                title="MRTR Input-Required Pause — Inline Resume"
                subtitle={resumeState.reason || `Missing fields: ${resumeState.missingFields.join(', ')}`}
                icon={<CornerDownRight className="w-4 h-4 text-hold" strokeWidth={1.5} />}
                action={<Badge tone="hold">input-required</Badge>}
              />
              <div className="p-3 space-y-2.5">
                <div className="text-[11px] text-fg-muted">
                  Task <span className="ltr-pin font-mono text-fg">{resumeState.taskId}</span> paused waiting for:{' '}
                  <span className="ltr-pin font-mono text-hold">{resumeState.missingFields.join(', ')}</span>
                </div>
                <textarea
                  value={resumeJson}
                  onChange={(e) => setResumeJson(e.target.value)}
                  rows={8}
                  spellCheck={false}
                  className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-hold/40 text-fg focus:outline-none focus:border-hold"
                />
                <div className="flex items-center justify-end gap-2">
                  <Button variant="primary" size="xs" onClick={handleResume} disabled={resuming}>
                    <ArrowRight className="w-3 h-3" strokeWidth={1.5} />
                    {resuming ? 'Resuming...' : 'Resume via /v1/agent/runs/:id/resume'}
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}
        </div>

        {/* Right: SSE Reasoning Timeline + Decision Artifacts */}
        <div className="xl:col-span-7 space-y-4">
          {killSwitch ? (
            <div className="px-4 py-3 rounded-lg border border-hold/40 bg-hold/10 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-hold mt-0.5 shrink-0" strokeWidth={1.5} />
              <div>
                <div className="text-xs font-semibold text-hold">{t.killSwitchTitle}</div>
                <p className="text-[11px] text-fg-muted mt-0.5">{t.killSwitchDesc}</p>
              </div>
            </div>
          ) : null}

          <Card>
            <CardHeader
              title="Live SSE Reasoning Timeline"
              subtitle="PLAN -> TOOL CALL -> OBSERVATION -> COUNTER-VERIFY -> GUARDRAIL -> PROOF"
              icon={<GitCommitHorizontal className="w-4 h-4" strokeWidth={1.5} />}
              action={
                running ? (
                  <Badge tone="info">Streaming SSE</Badge>
                ) : events.length > 0 ? (
                  <Badge tone="pass">{events.length} events</Badge>
                ) : null
              }
            />
            <div className="p-4">
              {events.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-border-strong rounded-md text-xs text-fg-dim">
                  Select a preset above and click <strong className="text-fg">{t.runAgent}</strong> to stream real SSE reasoning frames from <span className="ltr-pin font-mono">/v1/agent/run</span>.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[460px] overflow-auto pe-1">
                  {events.map((ev, i) => {
                    const meta = EVENT_META[ev.type] ?? {
                      label: ev.type.toUpperCase(),
                      color: 'text-fg-muted border-border bg-elevated',
                    };
                    const prevMs = i > 0 ? events[i - 1].receivedAtMs : 0;
                    const deltaMs = Math.max(0, ev.receivedAtMs - prevMs);
                    return (
                      <div key={i} className="rounded-md border border-border bg-bg p-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded-sm border ${meta.color}`}>
                              {meta.label}
                            </span>
                            <span className="ltr-pin text-[11px] font-mono text-fg">
                              step {ev.step}
                              {typeof ev.data.tool === 'string' ? ` · ${ev.data.tool}` : ''}
                            </span>
                          </div>
                          <span className="ltr-pin inline-flex items-center gap-1 text-[10px] font-mono text-fg-dim tabular-nums">
                            <Clock className="w-3 h-3" strokeWidth={1.5} />
                            +{deltaMs.toFixed(1)} ms (t={ev.receivedAtMs.toFixed(1)} ms)
                          </span>
                        </div>
                        {typeof ev.data.rationale === 'string' && ev.data.rationale ? (
                          <p className="text-[11px] text-fg-muted">{ev.data.rationale}</p>
                        ) : null}
                        <pre className="ltr-pin text-[10px] font-mono text-fg-dim bg-elevated/50 border border-border rounded p-2 overflow-auto max-h-28">
                          {JSON.stringify(ev.data, null, 2)}
                        </pre>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>

          {taskRecord ? (
            <Card>
              <CardHeader
                title="Final Authoritative Decision & Proof Anchor"
                subtitle={`Model: ${String(taskRecord.modelUsed ?? 'deterministic-planner')} · Fallback: ${String(Boolean(taskRecord.fallbackTriggered))}`}
                icon={
                  verdictVal === 'PASS' ? (
                    <CheckCircle2 className="w-4 h-4 text-pass" strokeWidth={1.5} />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-info" strokeWidth={1.5} />
                  )
                }
                action={merkleRoot ? <HashChip label="merkle" value={merkleRoot} /> : null}
              />
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="bg-elevated border border-border rounded p-2">
                    <div className="text-[10px] font-mono text-fg-dim uppercase">Verdict</div>
                    <div className="mt-1">
                      <Badge tone={verdictTone(verdictVal || statusVal)}>{verdictVal || statusVal}</Badge>
                    </div>
                  </div>
                  <div className="bg-elevated border border-border rounded p-2">
                    <div className="text-[10px] font-mono text-fg-dim uppercase">Pack</div>
                    <div className="ltr-pin font-mono text-fg mt-1">{String(taskRecord.packId ?? '--')}</div>
                  </div>
                  <div className="bg-elevated border border-border rounded p-2">
                    <div className="text-[10px] font-mono text-fg-dim uppercase">Exposure</div>
                    <div className="ltr-pin font-mono text-fg mt-1 tabular-nums">
                      {String(taskRecord.currency ?? 'USD')} {Number(taskRecord.totalExposure ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-elevated border border-border rounded p-2">
                    <div className="text-[10px] font-mono text-fg-dim uppercase">Findings</div>
                    <div className="font-mono text-fg mt-1 tabular-nums">
                      {Array.isArray(taskRecord.findings) ? taskRecord.findings.length : 0}
                    </div>
                  </div>
                </div>
                <CodeBlock
                  label="Task Record JSON"
                  code={JSON.stringify(
                    {
                      taskId: taskRecord.taskId,
                      status: taskRecord.status,
                      verdict: taskRecord.verdict,
                      voidable: taskRecord.voidable,
                      killSwitchTriggered: taskRecord.killSwitchTriggered,
                      minConfidence: taskRecord.minConfidence,
                      merkleRoot: taskRecord.merkleRoot,
                      guardrailEvents: taskRecord.guardrailEvents,
                      dismissedFindings: taskRecord.dismissedFindings,
                    },
                    null,
                    2
                  )}
                  maxHeight="240px"
                />
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
