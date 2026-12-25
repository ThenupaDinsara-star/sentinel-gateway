import React, { useState, useRef, useReducer, useMemo, useCallback, useEffect } from 'react';
import {
  Play,
  Square,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Activity,
  ArrowRight,
  Download,
  Share2,
  Check,
  Copy,
  ExternalLink,
  Upload,
  Clock,
  Lock,
  CornerDownRight,
  History,
  Plus,
  Cpu,
  FileCode2,
  GitCompareArrows,
  Landmark,
  ScanSearch,
  Scale,
  Ship,
  type LucideIcon,
} from 'lucide-react';
import {
  apiRequest,
  postJson,
  resolveApiUrl,
  safeHref,
  streamAgentRun,
  type AgentSseEvent,
} from '../lib/api';
import { writeTextToClipboard } from '../lib/clipboard';
import { AGENT_PRESETS, SYNTHETIC_UCP600_DISCREPANT, type AgentPreset } from '../lib/presets';
import {
  DICTIONARY,
  I18N,
  Ltr,
  formatDate,
  formatMoney,
  formatNumber,
  type Locale,
  type WorkspaceId,
} from '../i18n/index';
import { agentReducer, INITIAL_AGENT_STATE } from '../state/agentMachine';
import { CONFIDENCE_THRESHOLD } from '../state/workbenchStore';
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

const GATE_ICONS: Record<GateId, LucideIcon> = {
  sanitize: ShieldCheck,
  extract: Cpu,
  law: Scale,
  verify: GitCompareArrows,
  seal: Lock,
};

const CASE_ICONS: Record<string, LucideIcon> = {
  'dnd-24k': Ship,
  'missing-bol': Landmark,
  'dual-corridor': FileCode2,
  'prompt-injection': ShieldAlert,
  'blurry-scan': ScanSearch,
};

const EVENT_LABELS: Record<
  string,
  {
    labelKey:
      | 'eventPlan'
      | 'eventRuleGate'
      | 'eventObservation'
      | 'eventCounterVerify'
      | 'eventGuardrail'
      | 'eventInputRequired'
      | 'eventMerkleSeal';
    tone: 'info' | 'pass' | 'hold' | 'block' | 'neutral';
  }
> = {
  'agent.plan': { labelKey: 'eventPlan', tone: 'info' },
  'agent.tool_call': { labelKey: 'eventRuleGate', tone: 'neutral' },
  'agent.tool_result': { labelKey: 'eventObservation', tone: 'pass' },
  'agent.self_correction': { labelKey: 'eventCounterVerify', tone: 'hold' },
  'agent.guardrail': { labelKey: 'eventGuardrail', tone: 'block' },
  'agent.input_required': { labelKey: 'eventInputRequired', tone: 'hold' },
  'agent.complete': { labelKey: 'eventMerkleSeal', tone: 'pass' },
};

function presetCategory(p: AgentPreset): FilterCategory {
  const pack = String(p.body.packId ?? '').toLowerCase();
  if (pack === 'fmc541') return 'dnd';
  if (pack === 'ucp600') return 'lc';
  return 'einv';
}

function presetShortTitle(p: AgentPreset, locale: Locale): string {
  if (locale === 'ar') return p.ar.title;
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

export function formatGateTiming(ms: number, locale: Locale): string {
  const elapsed = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  return elapsed < 1 ? '<1ms' : `${formatNumber(elapsed, locale, 0)}ms`;
}

function daysBetween(startIso?: string, endIso?: string): number | null {
  if (!startIso || !endIso) return null;
  const a = Date.parse(startIso);
  const b = Date.parse(endIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function firstNonEmptyText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export interface ChecklistItem {
  code: string;
  title: string;
  arTitle: string;
}

export function buildChecklistForPreset(p: AgentPreset): ChecklistItem[] {
  const pack = String(p.body.packId ?? '');
  if (pack === 'fmc541') {
    return [
      { code: '§ 541.7', title: '30-day VOCC invoice issuance deadline', arTitle: 'المهلة النظامية لإصدار الفاتورة خلال 30 يوماً' },
      { code: '§ 541.6(e)', title: 'Mandatory compliance certification text', arTitle: 'نص شهادة الامتثال الإلزامية' },
      { code: '§ 541.6(c)', title: 'Daily rate & container arithmetic match', arTitle: 'مطابقة السعر اليومي وحسابات الحاويات' },
      { code: 'RFC 6962', title: 'JCS canonical leaf & Merkle proof', arTitle: 'ورقة معيارية وفق JCS وإثبات ميركل' },
    ];
  }
  if (pack === 'ucp600') {
    return [
      { code: 'MT700', title: 'Credit terms & tolerance present', arTitle: 'شروط الاعتماد وحدود السماح' },
      { code: 'Art. 14(c)', title: '21-day presentation window', arTitle: 'مهلة تقديم المستندات خلال 21 يوماً' },
      { code: 'Art. 28', title: 'CIF insurance >= 110% coverage', arTitle: 'تغطية التأمين بنسبة لا تقل عن 110٪' },
      { code: 'Art. 20', title: 'BoL port & on-board date match', arTitle: 'مطابقة ميناء بوليصة الشحن وتاريخ الشحن على متن السفينة' },
      { code: 'RFC 6962', title: 'JCS canonical leaf & Merkle proof', arTitle: 'ورقة معيارية وفق JCS وإثبات ميركل' },
    ];
  }
  return [
    { code: 'MOD_04', title: '15-digit UAE TRN validation', arTitle: 'التحقق من الرقم الضريبي الإماراتي المكوّن من 15 خانة' },
    { code: 'MOD_07', title: 'UAE +04:00 issueTime (ibr-190-ae)', arTitle: 'وقت الإصدار بتوقيت الإمارات +04:00' },
    { code: 'MD 197', title: 'VAT tax-group & line arithmetic', arTitle: 'مطابقة مجموعة ضريبة القيمة المضافة وحسابات البنود' },
    { code: `C >= ${CONFIDENCE_THRESHOLD.toFixed(2)}`, title: 'Fail-closed extraction confidence gate', arTitle: 'بوابة ثقة الاستخراج والإغلاق الآمن' },
    { code: 'UBL 2.1', title: 'XML compilation & Merkle seal', arTitle: 'تجميع XML وختم ميركل' },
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

const FACT_TOKEN_PATTERN =
  /(§\s*\d+(?:\.\d+)?(?:\([a-z]\))?|RFC\s+\d+|U\+[A-Z0-9]+|\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:\d{2})?)?|[A-Z]{2,}[A-Z0-9]*(?:[-_/][A-Z0-9]+)*|\d[\d,]*(?:\.\d+)?(?:%|٪)?)/g;

function FactValue({
  value,
  locale,
  className = '',
}: {
  value: string;
  locale: Locale;
  className?: string;
}) {
  if (locale === 'en') {
    return <Ltr className={className}>{value}</Ltr>;
  }
  return (
    <span
      dir="auto"
      translate="no"
      className={`notranslate tabular-nums ${className}`}
      style={{ unicodeBidi: 'isolate' }}
    >
      {value.split(FACT_TOKEN_PATTERN).map((part, index) =>
        index % 2 === 1 ? <Ltr key={`${part}-${index}`}>{part}</Ltr> : part
      )}
    </span>
  );
}

function isEvidenceRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeEvidenceDisplayValue(fieldPath: string, value: unknown): string {
  if (/trn|iban/i.test(fieldPath)) return '[REDACTED]';
  const text =
    typeof value === 'string'
      ? value
      : JSON.stringify(value) ?? String(value);
  return text
    .replace(/\bae\d{2}(?:[\s-]?\d{4}){4}[\s-]?\d{3}\b|\bae\d{21}\b/gi, '[REDACTED_IBAN]')
    .replace(/\b100(?:[\s-]?\d{4}){3}\b|\b100\d{12}\b/g, '[REDACTED_TRN]');
}

export function EvidenceGraphPanel({
  graph,
  locale,
}: {
  graph: unknown;
  locale: Locale;
}) {
  const graphRecord = isEvidenceRecord(graph) ? graph : {};
  const documents = Array.isArray(graphRecord.documents)
    ? graphRecord.documents.filter(isEvidenceRecord)
    : [];
  const findings = Array.isArray(graphRecord.findings)
    ? graphRecord.findings.filter(isEvidenceRecord)
    : [];
  const claimCount = documents.reduce(
    (total, item) =>
      total +
      (Array.isArray(item.claims) ? item.claims.filter(isEvidenceRecord).length : 0),
    0
  );
  const labels =
    locale === 'ar'
      ? {
          title: 'مخطط الأدلة',
          documents: 'المستندات',
          claims: 'المطالبات المستخرجة',
          discrepancies: 'التعارضات',
          empty: 'لم يتم تحميل مستندات مصدر. أضف مستندًا عبر الإدخال المخصص لعرض أدلته هنا.',
          noClaims: 'لا توجد مطالبات مستخرجة من هذا المستند.',
          reconciliation: 'مطابقة الأدلة — ملاحظات غير تشريعية',
          sourceHash: 'بصمة ملف المصدر',
          original: 'الأصل',
          provenance: 'المصدر',
        }
      : {
          title: 'Evidence Graph',
          documents: 'Source documents',
          claims: 'Extracted claims',
          discrepancies: 'Discrepancies',
          empty: 'No source documents uploaded. Add a source through Custom Intake to see its evidence here.',
          noClaims: 'No extracted claims are available for this document.',
          reconciliation: 'Evidence reconciliation — non-statutory observations',
          sourceHash: 'Source file SHA-256',
          original: 'Original',
          provenance: 'Provenance',
        };

  return (
    <section
      aria-label={labels.title}
      className="rounded-lg border border-border bg-elevated/35 p-3.5 space-y-3"
      data-testid="evidence-graph"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold tracking-[-0.015em] text-fg">{labels.title}</h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone="neutral"><Ltr>{documents.length}</Ltr> {labels.documents}</Badge>
          <Badge tone="neutral"><Ltr>{claimCount}</Ltr> {labels.claims}</Badge>
          <Badge tone={findings.length ? 'hold' : 'neutral'}>
            <Ltr>{findings.length}</Ltr> {labels.discrepancies}
          </Badge>
        </div>
      </div>

      {documents.length === 0 ? (
        <p className="rounded-md border border-dashed border-border-strong px-3 py-3 text-[11px] leading-relaxed text-fg-muted">
          {labels.empty}
        </p>
      ) : (
        <div className="space-y-2.5">
          {documents.map((document, documentIndex) => {
            const metadata = isEvidenceRecord(document.sourceMetadata)
              ? document.sourceMetadata
              : {};
            const claims = Array.isArray(document.claims)
              ? document.claims.filter(isEvidenceRecord)
              : [];
            const documentLabel =
              typeof metadata.fileName === 'string'
                ? metadata.fileName
                : String(document.documentId ?? `document-${documentIndex + 1}`);
            const documentHash =
              typeof document.documentHash === 'string' ? document.documentHash : '';
            return (
              <article
                className="rounded-md border border-border bg-surface p-3 space-y-2"
                key={String(document.documentId ?? documentIndex)}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="break-all text-[11px] font-semibold text-fg">{documentLabel}</div>
                    <div className="mt-0.5 text-[10px] text-fg-dim">
                      {String(document.role ?? 'other')}
                      {typeof metadata.mediaType === 'string' ? ` · ${metadata.mediaType}` : ''}
                      {typeof metadata.byteLength === 'number' ? ` · ${metadata.byteLength} B` : ''}
                    </div>
                  </div>
                  <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[9px] font-mono text-fg-muted">
                    v{String(document.version ?? 1)}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="text-[9px] font-semibold uppercase tracking-[0.07em] text-fg-dim">
                    SHA-256
                  </div>
                  <code className="block break-all text-[9px] leading-relaxed text-fg-muted">
                    {documentHash || 'Unavailable'}
                  </code>
                  {typeof metadata.sourceFileHash === 'string' ? (
                    <>
                      <div className="pt-1 text-[9px] font-semibold uppercase tracking-[0.07em] text-fg-dim">
                        {labels.sourceHash}
                      </div>
                      <code className="block break-all text-[9px] leading-relaxed text-fg-muted">
                        {metadata.sourceFileHash}
                      </code>
                    </>
                  ) : null}
                </div>
                {claims.length > 0 ? (
                  <ul className="divide-y divide-border rounded border border-border">
                    {claims.map((claim, claimIndex) => {
                      const fieldPath = String(claim.fieldPath ?? 'unknown field');
                      const originalValue = safeEvidenceDisplayValue(fieldPath, claim.originalValue);
                      const normalizedValue = safeEvidenceDisplayValue(fieldPath, claim.normalizedValue);
                      const provenance = Array.isArray(claim.processingProvenance)
                        ? claim.processingProvenance.filter((item): item is string => typeof item === 'string')
                        : [];
                      return (
                        <li
                          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-2 px-2 py-1.5 text-[10px]"
                          key={String(claim.claimId ?? claimIndex)}
                        >
                          <span className="break-all font-mono text-fg-muted">{fieldPath}</span>
                          <span className="break-words text-fg">
                            <span className="block">{normalizedValue}</span>
                            {originalValue !== normalizedValue ? (
                              <span className="block text-fg-dim">{labels.original}: {originalValue}</span>
                            ) : null}
                            {typeof claim.page === 'number' || typeof claim.confidence === 'number' ? (
                              <span className="block text-fg-dim">
                                {typeof claim.page === 'number' ? `p.${claim.page}` : ''}
                                {typeof claim.page === 'number' && typeof claim.confidence === 'number' ? ' · ' : ''}
                                {typeof claim.confidence === 'number'
                                  ? `${Math.round(claim.confidence * 100)}%`
                                  : ''}
                              </span>
                            ) : null}
                            {provenance.length > 0 ? (
                              <span className="mt-0.5 block break-all text-[9px] text-fg-dim">
                                {labels.provenance}: {provenance.join(' · ')}
                              </span>
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-[10px] text-fg-dim">{labels.noClaims}</p>
                )}
              </article>
            );
          })}
        </div>
      )}

      {findings.length > 0 ? (
        <div className="space-y-1.5">
          <h4 className="text-[10px] font-semibold uppercase tracking-[0.07em] text-hold-ink">
            {labels.reconciliation}
          </h4>
          {findings.map((finding, index) => {
            const fieldPath = String(finding.fieldPath ?? 'unknown field');
            return (
              <div
                className="rounded-md border border-hold/25 bg-hold/5 px-2.5 py-2 text-[10px]"
                key={String(finding.findingId ?? index)}
              >
                <div className="font-semibold text-hold-ink">
                  {String(finding.kind ?? 'UNRESOLVED')} · {fieldPath}
                </div>
                <p className="mt-0.5 text-fg-muted">{String(finding.reason ?? '')}</p>
                <p className="mt-1 break-words font-mono text-fg">
                  {safeEvidenceDisplayValue(fieldPath, finding.leftValue)}
                  {finding.rightValue !== undefined
                    ? ` ↔ ${safeEvidenceDisplayValue(fieldPath, finding.rightValue)}`
                    : ''}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
      <p className="border-t border-border pt-2 text-[9px] leading-relaxed text-fg-dim">
        {DICTIONARY.en.disclaimerBanner}
      </p>
    </section>
  );
}

export function AgentMissionControl({
  locale,
  onNavigate,
  onRunCreated,
  runActionRef,
  onRunningChange,
  onGateStatusChange,
  onAuditHalted,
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
  onGateStatusChange?: (gate: GateId, status: 'RUNNING' | 'PASS' | 'HOLD') => void;
  onAuditHalted?: () => void;
}) {
  const dict = DICTIONARY[locale];
  const t = I18N[locale];

  const [filter, setFilter] = useState<FilterCategory>('all');
  const [selectedPreset, setSelectedPreset] = useState<string>(AGENT_PRESETS[0].id);
  const [displayExposure, setDisplayExposure] = useState(
    () => presetNumericAmount(AGENT_PRESETS[0]).amount
  );
  const [docMode, setDocMode] = useState<DocViewMode>('document');
  const [goalText, setGoalText] = useState<string>(String(AGENT_PRESETS[0].body.goal ?? ''));
  const [intakeText, setIntakeText] = useState<string>(JSON.stringify(AGENT_PRESETS[0].body, null, 2));
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customFileMeta, setCustomFileMeta] = useState<{
    name: string;
    bytes: number;
    mediaType: string;
  } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  let intakeValidation: { valid: boolean; message: string } = { valid: true, message: 'SYNTHETIC JSON SCHEMA READY' };
  try {
    const parsed = JSON.parse(intakeText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      intakeValidation = { valid: false, message: 'JSON object required' };
    } else if ('container_count' in parsed && !Number.isFinite(Number((parsed as Record<string, unknown>).container_count))) {
      intakeValidation = { valid: false, message: 'container_count must be numeric' };
    }
  } catch {
    intakeValidation = { valid: false, message: 'INVALID JSON SYNTAX' };
  }

  const [fsm, dispatch] = useReducer(agentReducer, INITIAL_AGENT_STATE);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const displayExposureRef = useRef(displayExposure);
  const displayCurrencyRef = useRef(presetNumericAmount(AGENT_PRESETS[0]).currency);

  const [resumeJson, setResumeJson] = useState<string>(
    JSON.stringify({ packet: { mt700: SYNTHETIC_UCP600_DISCREPANT.mt700 } }, null, 2)
  );
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMerkleRoot, setCopiedMerkleRoot] = useState(false);
  const [proofActionError, setProofActionError] = useState<string | null>(null);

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
  const displayFacts = useMemo(
    () => (locale === 'ar' ? currentPreset.ar.briefFacts : currentPreset.briefFacts),
    [currentPreset, locale]
  );

  const loadPreset = useCallback((preset: AgentPreset) => {
    abortRef.current?.abort();
    abortRef.current = null;
    const nextReq = Math.max(requestIdRef.current, fsm.requestId) + 1;
    requestIdRef.current = nextReq;
    setSelectedPreset(preset.id);
    setGoalText(String(preset.body.goal ?? ''));
    setIntakeText(JSON.stringify(preset.body, null, 2));
    setCustomFileMeta(null);
    setResumeError(null);
    setCopiedLink(false);
    setCopiedMerkleRoot(false);
    setProofActionError(null);
    setDocMode('document');
    dispatch({ type: 'RESET', requestId: nextReq });
  }, [fsm.requestId]);

  const handleLaunch = useCallback(
    async (overrideBody?: Record<string, unknown>) => {
      setResumeError(null);
      setCopiedLink(false);
      setCopiedMerkleRoot(false);
      setProofActionError(null);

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
            if (
              customFileMeta &&
              !['document', 'invoice', 'packet', 'payload', 'extraction'].some((key) => key in body)
            ) {
              body = { document: body };
            }
          }
        } catch {
          body = { rawText: intakeText, goal: goalText || intakeText.slice(0, 240), packId: 'auto' };
        }
        if (customFileMeta) {
          body.rawText = intakeText;
          body.sourceDocument = {
            filename: customFileMeta.name,
            mediaType: customFileMeta.mediaType,
          };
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
    [customFileMeta, fsm.requestId, goalText, intakeText, onRunCreated]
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
    setCopiedMerkleRoot(false);
    setProofActionError(null);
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
    const resumedTaskId = typeof res.data.taskId === 'string' ? res.data.taskId : taskId;
    if (onRunCreated && typeof res.data.merkleRoot === 'string') {
      onRunCreated({
        runId: resumedTaskId,
        leafPayload: res.data.leafPayload ?? res.data.leaf_payload,
        proof: res.data.merkleProof ?? res.data.merkle_proof ?? res.data.proof,
        checkpoint: res.data.checkpoint,
        packId: typeof res.data.packId === 'string' ? res.data.packId : undefined,
      });
    }
  }, [dict.invalidJsonError, fsm, onRunCreated, resumeJson]);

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
    const mediaType =
      file.type ||
      (file.name.toLowerCase().endsWith('.json') ? 'application/json' : 'text/plain');
    setCustomFileMeta({ name: file.name, bytes: file.size, mediaType });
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
  const heroAmount = taskRecord ? totalExposure : selectedAmount.amount;
  const heroCurrency = taskRecord ? currency : selectedAmount.currency;
  const heroStatusLabel = running
    ? dict.auditingLive
    : killSwitch || resumeState
      ? dict.verdictEscalated
      : taskRecord
        ? verdictVal === 'PASS'
          ? dict.verdictCleared
          : dict.verdictBlocked
        : locale === 'ar'
          ? 'لم يبدأ التدقيق'
          : 'Audit Not Started';
  const heroStatusTone = running
    ? 'info'
    : killSwitch || resumeState
      ? 'hold'
      : taskRecord
        ? verdictVal === 'PASS'
          ? 'pass'
          : 'block'
        : 'neutral';

  useEffect(() => {
    const frameId = { current: 0 };
    const previousAmount = displayExposureRef.current;
    const currencyChanged = displayCurrencyRef.current !== heroCurrency;
    displayCurrencyRef.current = heroCurrency;

    if (
      currencyChanged ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
      typeof window.requestAnimationFrame !== 'function' ||
      previousAmount === heroAmount
    ) {
      displayExposureRef.current = heroAmount;
      setDisplayExposure(heroAmount);
      return;
    }

    const startedAt = performance.now();
    const duration = 240;
    const animate = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - (1 - progress) ** 3;
      const nextAmount = Math.round(previousAmount + (heroAmount - previousAmount) * eased);
      displayExposureRef.current = nextAmount;
      setDisplayExposure(nextAmount);
      if (progress < 1) frameId.current = requestAnimationFrame(animate);
    };

    frameId.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId.current);
  }, [heroAmount, heroCurrency]);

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

  // The worker returns the canonical evidence graph on the full task record.
  // Keep the UI defensive because older persisted runs may predate this field.
  const evidenceGraphRecord =
    taskRecord?.evidenceGraph && typeof taskRecord.evidenceGraph === 'object' && !Array.isArray(taskRecord.evidenceGraph)
      ? (taskRecord.evidenceGraph as Record<string, unknown>)
      : null;
  const evidenceDocuments = Array.isArray(evidenceGraphRecord?.documents)
    ? (evidenceGraphRecord.documents as Array<Record<string, unknown>>)
    : [];
  const evidenceGraphFindings = Array.isArray(evidenceGraphRecord?.findings)
    ? (evidenceGraphRecord.findings as Array<Record<string, unknown>>)
    : [];
  const evidenceClaimCount = evidenceDocuments.reduce(
    (total, document) => total + (Array.isArray(document.claims) ? document.claims.length : 0),
    0
  );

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

  useEffect(() => {
    if (!running || !onGateStatusChange) return;
    for (const event of events) {
      const stage = classifyEventStage(event);
      onGateStatusChange(stage, stage === activeStage ? 'RUNNING' : 'PASS');
    }
  }, [activeStage, events, onGateStatusChange, running]);

  useEffect(() => {
    if (fsm.status === 'held') onAuditHalted?.();
  }, [fsm.status, onAuditHalted]);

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

  const handleShareProof = async () => {
    const shareUrl = firstNonEmptyText(taskRecord?.share_url, taskRecord?.shareUrl);
    const shareToken = firstNonEmptyText(taskRecord?.shareToken);
    const id = typeof taskRecord?.taskId === 'string' ? taskRecord.taskId : null;
    const rawDest =
      shareUrl ??
      (shareToken
        ? `/r/${encodeURIComponent(shareToken)}`
        : id
          ? `/verify/${encodeURIComponent(id)}`
          : null);
    const safePath = safeHref(rawDest);
    if (!safePath) {
      setProofActionError(dict.proofActionFailed);
      return;
    }
    const fullUrl = safePath.startsWith('https://')
      ? safePath
      : `${window.location.origin}${safePath}`;
    try {
      await writeTextToClipboard(fullUrl);
      setProofActionError(null);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setProofActionError(dict.proofActionFailed);
    }
  };

  const copyMerkleRoot = async () => {
    if (!merkleRoot) return;
    try {
      await writeTextToClipboard(merkleRoot);
      setProofActionError(null);
      setCopiedMerkleRoot(true);
      window.setTimeout(() => setCopiedMerkleRoot(false), 1800);
    } catch {
      setProofActionError(dict.proofActionFailed);
    }
  };

  const verifyProofOrReceipt = () => {
    setProofActionError(null);
    const shareUrl = firstNonEmptyText(taskRecord?.share_url, taskRecord?.shareUrl);
    const shareToken = firstNonEmptyText(taskRecord?.shareToken);
    if (shareUrl || shareToken) {
      const receiptPath = safeHref(
        shareUrl ?? `/r/${encodeURIComponent(shareToken ?? '')}`
      );
      if (!receiptPath) {
        setProofActionError(dict.proofActionFailed);
        return;
      }
      const receiptWindow = window.open(receiptPath, '_blank');
      if (receiptWindow) {
        receiptWindow.opener = null;
      } else {
        window.location.assign(receiptPath);
      }
      return;
    }
    if (onNavigate) {
      onNavigate('merkle');
      return;
    }
    setProofActionError(dict.proofActionFailed);
  };

  const exportAuditPacket = () => {
    if (!taskRecord) return;
    try {
      const proof =
        taskRecord.merkleProof ?? taskRecord.merkle_proof ?? taskRecord.proof ?? null;
      const packet = {
        schema: 'sentinel-audit-proof/v1',
        exportedAt: new Date().toISOString(),
        caseId: currentPreset.id,
        audit: {
          taskId: taskRecord.taskId ?? null,
          status: statusVal,
          verdict: verdictVal,
          statutoryRegime: currentPreset.statutoryPack,
          totalExposure,
          currency,
          killSwitchTriggered: killSwitch,
          findings: findingsList,
          dismissedFindings,
        },
        cryptographicProof: {
          merkleRoot,
          proof,
          checkpoint: taskRecord.checkpoint ?? null,
          signatureScheme: taskRecord.signatureScheme ?? taskRecord.signature_scheme ?? null,
          signature: taskRecord.signature ?? null,
        },
      };
      const serializedPacket = JSON.stringify(packet, null, 2);
      if (!serializedPacket) throw new Error('Audit packet serialization failed');
      const blob = new Blob([serializedPacket], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `sentinel-audit-${currentPreset.id}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setProofActionError(null);
    } catch {
      setProofActionError(dict.proofActionFailed);
    }
  };

  // Structured Financial Document Sheet fields
  const invObj = (currentPreset.body.invoice ?? null) as Record<string, unknown> | null;
  const pktObj = (currentPreset.body.packet ?? null) as Record<string, Record<string, unknown>> | null;
  const docObj = (currentPreset.body.document ?? null) as Record<string, unknown> | null;

  const docIssuerSource = firstNonEmptyText(
    invObj?.issuer_name,
    docObj?.sellerName,
    pktObj?.commercial_invoice?.issuer,
    pktObj?.mt700?.beneficiary_name,
    pktObj?.mt700?.beneficiaryName
  );
  const docBilledSource = firstNonEmptyText(
    invObj?.billed_party_name,
    docObj?.buyerName,
    pktObj?.mt700?.applicant_name,
    pktObj?.mt700?.applicantName
  );
  const docIssuerArabic = firstNonEmptyText(
    currentPreset.ar.briefFacts.find((fact) => ['الناقل', 'البائع'].includes(fact.label))?.value
  );
  const docBilledArabic = firstNonEmptyText(
    currentPreset.ar.briefFacts.find((fact) => ['الطرف المفوتر', 'المشتري'].includes(fact.label))
      ?.value
  );
  const docIssuer = locale === 'ar' ? docIssuerArabic : docIssuerSource;
  const docBilled = locale === 'ar' ? docBilledArabic : docBilledSource;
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
  const docPort = firstNonEmptyText(
    invObj?.port_of_discharge,
    pktObj?.bill_of_lading?.port_of_discharge,
    pktObj?.bill_of_lading?.portOfDischarge,
    docObj?.portOfDischarge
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

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-bg">
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Case dock */}
        <section
          aria-label={dict.activeQueue}
          className="no-print w-full max-w-full lg:w-[268px] lg:max-w-[268px] shrink-0 bg-surface flex flex-col lg:min-h-0 border-b lg:border-b-0 border-border contain-pane"
        >
          <div className="queue-heading px-3.5 py-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-semibold tracking-[0.08em] uppercase text-fg-muted">{dict.activeQueue}</span>
            <span className="text-[10px] text-fg-dim tabular-nums">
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
          <div className="px-3 py-2.5 border-b border-border flex items-center justify-between gap-2 shrink-0">
            <div className="filter-rail flex items-center gap-0.5 p-0.5 rounded-full" role="tablist" aria-label={dict.activeQueue}>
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
                    className={`filter-option ease-sentinel px-2 py-1 rounded-full text-[10px] font-medium transition-colors ${
                      active ? 'is-active' : ''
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
                const CaseIcon = CASE_ICONS[p.id] ?? FileCode2;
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
                    className={`case-card ease-sentinel relative w-full text-start px-3 py-2.5 transition-colors block ${
                      active
                        ? 'bg-subtle border-s-2 border-pass'
                        : 'bg-surface border-s-2 border-transparent hover:bg-subtle'
                    }`}
                    onPointerMove={(event) => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      event.currentTarget.style.setProperty('--mx', `${event.clientX - bounds.left}px`);
                      event.currentTarget.style.setProperty('--my', `${event.clientY - bounds.top}px`);
                    }}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className={`case-icon case-icon-${p.tone}`}>
                        <CaseIcon className="w-4 h-4" strokeWidth={1.7} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className="text-[12px] leading-4 font-semibold text-fg break-words">
                            {presetShortTitle(p, locale)}
                          </span>
                          <Ltr className="text-[11px] font-semibold text-fg shrink-0 tabular-nums">
                            {p.exposureLabel}
                          </Ltr>
                        </span>
                        <Ltr className="block mt-1 font-mono text-[9px] text-fg-dim tabular-nums">
                          {p.syntheticId}
                        </Ltr>
                        <span className="flex items-start justify-between gap-2 mt-1.5">
                          <span className="text-[10px] leading-4 text-fg-muted whitespace-normal break-words">
                            {locale === 'ar' ? p.ar.subtitle : p.corridor}
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-[9px] leading-4 text-fg-muted text-end shrink-0">
                            <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
                            <span>{locale === 'ar' ? p.ar.tag : p.tag}</span>
                          </span>
                        </span>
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

        {/* Sovereign command stage */}
        <section className="flex-1 min-w-0 flex flex-col lg:min-h-0 overflow-y-auto contain-pane">
          <div className="px-3 py-2.5 sm:px-4 lg:px-5">
            <header className={`hero-verdict glass-panel hero-verdict-${heroStatusTone} rounded-md p-4 lg:px-5 lg:py-3.5`}>
              <div className="hero-core-layout">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="regime-chip">
                      <span className={`status-beacon status-beacon-${heroStatusTone}`} />
                      <Ltr>{statutoryRegime.toUpperCase()}</Ltr>
                    </span>
                    <Badge tone={heroStatusTone}>{heroStatusLabel}</Badge>
                  </div>
                  <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-[-0.025em] text-fg">
                    {presetShortTitle(currentPreset, locale)}
                  </h2>
                  <p className="hero-summary mt-1 text-[10px] sm:text-[11px] leading-snug text-fg-muted">
                    {locale === 'ar' ? currentPreset.ar.subtitle : currentPreset.corridor}
                  </p>
                  <div className="mt-3">
                    <div className="hero-eyebrow mb-1">{dict.exposureAtRisk}</div>
                    <MoneyDisplay
                      amount={displayExposure}
                      currency={heroCurrency}
                      locale={locale}
                      className="exposure-value text-[clamp(2.75rem,3.5vw,3rem)] font-semibold tracking-[-0.045em] leading-none text-fg"
                    />
                  </div>
                </div>

                <div className="hero-telemetry">
                  <div className={`confidence-gauge confidence-gauge-${heroStatusTone} ${running ? 'is-running' : ''}`} role="img" aria-label={dict.guardrailValue}>
                    <svg viewBox="0 0 112 112" className="confidence-gauge-svg" aria-hidden="true">
                      <g className="confidence-gauge-ticks">
                        {Array.from({ length: 36 }, (_, index) => (
                          <line
                            key={index}
                            x1="56"
                            y1={index % 3 === 0 ? '2' : '4'}
                            x2="56"
                            y2={index % 3 === 0 ? '8' : '6'}
                            transform={`rotate(${index * 10} 56 56)`}
                          />
                        ))}
                      </g>
                      <circle className="confidence-gauge-track" cx="56" cy="56" r="43" />
                      <circle className="confidence-gauge-threshold" cx="56" cy="56" r="43" />
                      <circle className="confidence-gauge-inner" cx="56" cy="56" r="35" />
                      <circle className="confidence-gauge-sweep" cx="56" cy="56" r="43" />
                    </svg>
                    <div className="confidence-gauge-copy">
                      <Ltr className="confidence-gauge-value">C ≥ {CONFIDENCE_THRESHOLD.toFixed(2)}</Ltr>
                      <span>{locale === 'ar' ? dict.guardrailLabel : 'FAIL-CLOSED'}</span>
                    </div>
                  </div>
                  <div className="hero-telemetry-stack">
                    <div className="telemetry-capsule">
                      <span className="telemetry-icon telemetry-icon-pass">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="telemetry-label">{dict.privacyLabel}</span>
                        <Ltr className="telemetry-value">{dict.privacyValue}</Ltr>
                        <span className="telemetry-fingerprint">
                          {merkleRoot ? (
                            <Ltr>{merkleRoot.slice(0, 16)}</Ltr>
                          ) : (
                            <>
                              <Ltr>SHA-256 //</Ltr> {dict.gateIdle}
                            </>
                          )}
                        </span>
                      </span>
                    </div>
                    <div className="telemetry-capsule">
                      <span className={`telemetry-icon telemetry-icon-${heroStatusTone}`}>
                        {running ? (
                          <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="telemetry-label">{dict.statusCol}</span>
                        <span className={`telemetry-value telemetry-state-${heroStatusTone}`}>
                          {heroStatusLabel}
                        </span>
                      </span>
                      <span className={`status-beacon status-beacon-${heroStatusTone}`} />
                    </div>
                  </div>
                </div>
              </div>
            </header>
          </div>

          {/* Connected 5-gate telemetry conduit */}
          <div
            role="status"
            aria-live="polite"
            className="gate-panel glass-panel mx-3 sm:mx-4 lg:mx-5 mb-2 rounded-md border border-border flex flex-col shrink-0"
          >
            <div className={`gate-conduit p-2 sm:p-2.5 grid grid-cols-1 sm:grid-cols-5 gap-1.5 ${running ? 'is-running' : ''}`}>
              {GATE_STAGES.map((stage) => {
                const done = gateSeen.has(stage.id);
                const active = activeStage === stage.id;
                const held = killSwitch && stage.id === 'extract';
                const ms = gateTimings[stage.id];
                const GateIcon = GATE_ICONS[stage.id];
                const stageStatus = held
                  ? dict.gateEscalated
                  : active
                    ? dict.gateRunning
                    : done
                      ? dict.gatePassed
                      : dict.gateIdle;
                return (
                  <React.Fragment key={stage.id}>
                    <div className={`gate-module ${held ? 'is-escalated' : active ? 'is-running' : done ? 'is-passed' : ''}`}>
                      <span className={`gate-icon-frame ${held ? 'is-escalated' : active ? 'is-running' : done ? 'is-passed' : ''}`}>
                        <GateIcon className="w-4 h-4" strokeWidth={1.7} />
                      </span>
                      <span className="gate-module-copy">
                        <span className="gate-module-heading">
                          <Ltr className="gate-index">{String(stage.index).padStart(2, '0')}</Ltr>
                          <span className="gate-title">{dict[stage.labelKey]}</span>
                        </span>
                        <span className="gate-module-status">
                          <span className={`status-beacon status-beacon-${held ? 'hold' : active ? 'info' : done ? 'pass' : 'idle'}`} />
                          <span>{stageStatus}</span>
                          {ms !== undefined ? (
                            <Ltr className="ms-auto font-mono text-[9px] tabular-nums">
                              {formatGateTiming(ms, locale)}
                            </Ltr>
                          ) : null}
                        </span>
                      </span>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {/* Lower Split (6 / 6 grid, internal scroll only) */}
          <div className="bento-deck grid grid-cols-1 lg:grid-cols-2 lg:divide-x rtl:lg:divide-x-reverse divide-border">
            {/* Left 6 Cols: Tangible Financial Document Sheet */}
          <div className="intelligence-panel flex flex-col min-w-0 p-3 lg:p-3 space-y-2 border-b lg:border-b-0 border-border">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-dim">
                  {dict.tabDocument} · <Ltr>{docRef}</Ltr>
                </span>
                <div
                  className="frosted-tabs inline-flex items-center p-0.5 rounded-full"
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
                      className={`frosted-tab ease-sentinel px-2.5 py-1 rounded-full text-[10px] font-medium transition-colors ${
                        docMode === m.id ? 'is-active' : ''
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {docMode === 'document' ? (
                <div className={`ledger-card print-card glass-panel hero-specular rounded-md bg-elevated border border-border overflow-hidden ${running ? 'is-scanning' : ''}`}>
                  {/* Document Sheet Header */}
                  <div className="px-4 py-3 border-b border-border flex items-start justify-between gap-3">
                    {docIssuer || docBilled ? (
                      <div className="min-w-0">
                        {docIssuer ? (
                          <div className="text-[13px] font-semibold text-fg break-words">
                            <span className="text-[10px] font-normal text-fg-dim">
                              {String(currentPreset.body.packId ?? '') === 'fmc541'
                                ? dict.docCarrier
                                : dict.docIssuer}
                              :{' '}
                            </span>
                            {locale === 'ar' ? (
                              <span dir="auto" className="notranslate break-words">{docIssuer}</span>
                            ) : (
                              <Ltr className="break-words">{docIssuer}</Ltr>
                            )}
                          </div>
                        ) : null}
                        {docBilled ? (
                          <div className="text-[11px] text-fg-dim mt-0.5 break-words">
                            {dict.docBilledParty}:{' '}
                            {locale === 'ar' ? (
                              <span dir="auto" className="notranslate text-fg-muted break-words">{docBilled}</span>
                            ) : (
                              <Ltr className="text-fg-muted break-words">{docBilled}</Ltr>
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <Badge tone={currentPreset.tone === 'block' ? 'block' : currentPreset.tone === 'hold' ? 'hold' : 'info'} mono>
                      <span>{locale === 'ar' ? currentPreset.ar.tag : currentPreset.tag}</span>
                    </Badge>
                  </div>

                  {/* Metadata Grid */}
                  <div className="ledger-meta-grid grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] divide-x rtl:divide-x-reverse divide-border border-b border-border text-[11px]">
                    <div className="ledger-field-tile px-4 py-2.5 space-y-1">
                      <div className="text-fg-dim">{dict.docInvoiceNumber}</div>
                      <Ltr className="font-mono text-fg font-medium block break-all">{docInvoiceNumber}</Ltr>
                    </div>
                    {docPort ? (
                      <div className="ledger-field-tile px-4 py-2.5 space-y-1">
                        <div className="text-fg-dim">{dict.docPort}</div>
                        <Ltr className="font-mono text-fg font-medium block break-all">{docPort}</Ltr>
                      </div>
                    ) : null}
                    {docRef !== docInvoiceNumber ? (
                      <div className="ledger-field-tile px-4 py-2.5 space-y-1">
                        <div className="text-fg-dim">{dict.docReference}</div>
                        <Ltr className="font-mono text-fg font-medium block break-all">{docRef}</Ltr>
                      </div>
                    ) : null}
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
                    {displayFacts
                      .filter((fact) => !/^(amount due|invoice amount|gross total|invoice|الرسوم المستحقة|قيمة الفاتورة|الإجمالي المستحق|رقم الفاتورة)$/i.test(fact.label))
                      .map((fact) => {
                      const flagged =
                        fact.value.toLowerCase().includes('absent') ||
                        fact.value.toLowerCase().includes('0.72') ||
                        fact.value.toLowerCase().includes('override');
                      return (
                        <div
                          key={fact.label}
                          className={`fact-row px-4 py-2.5 grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-start gap-3 ${
                            flagged ? 'bg-block/5' : ''
                          }`}
                        >
                          <span className="text-fg-muted break-words">{fact.label}</span>
                          <FactValue
                            locale={locale}
                            value={fact.value.replace(/\((\d+)\s+days\)/i, '($1d)')}
                            className={`text-start font-mono text-[11px] whitespace-normal break-words ${
                              flagged ? 'text-block-ink font-semibold' : 'text-fg'
                            }`}
                          />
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
                          const label = String(row.tier ?? row.description ?? `${dict.lineItem} ${idx + 1}`);
                          const sub = row.start_date
                            ? `${String(row.start_date)}..${String(row.end_date ?? '')}`
                            : `${dict.quantityShort} ${String(row.quantity ?? 1)}`;
                          const total = Number(row.line_total ?? row.lineTotal ?? 0);
                          return (
                            <div key={idx} className="px-4 py-2 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-fg whitespace-normal break-words">{label}</div>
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
                <div className="space-y-2">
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
                      onChange={(e) => {
                        setCustomFileMeta(null);
                        setIntakeText(e.target.value);
                      }}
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
            <div className="flex flex-col min-w-0 p-4 space-y-3">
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
                  {running ? dict.auditingLive : taskRecord ? dict.auditComplete : locale === 'ar' ? 'لم يبدأ التدقيق' : 'Audit Not Started'}
                  </Badge>
                </div>
                <div className="rule-matrix glass-panel rounded-xl bg-surface border border-border divide-y divide-border">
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
                  const title = locale === 'ar' ? item.arTitle : item.title;
                  return (
                    <div
                      key={item.code}
                      className="rule-row px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-fg-dim/60 shrink-0" />
                        <div className="min-w-0">
                          <Ltr className="rule-citation text-[10px] font-mono font-semibold text-fg-muted">{item.code}</Ltr>
                          <div className="text-[12px] text-fg whitespace-normal break-words">{title}</div>
                        </div>
                      </div>
                      <Badge tone={statusTone}>{statusLabel}</Badge>
                    </div>
                  );
                  })}
                </div>
                <div className="trace-ticker" aria-live="polite" aria-label={dict.statutoryChecklist}>
                  {events.slice(-2).length > 0
                    ? events.slice(-2).map((event, index) => {
                        const stage = GATE_STAGES.find((item) => item.id === classifyEventStage(event));
                        const eventLabel = EVENT_LABELS[event.type] ?? EVENT_LABELS['agent.plan'];
                        return (
                          <div className="trace-ticker-row" key={`${event.step}-${event.type}-${index}`}>
                            <Ltr className="trace-ticker-time">
                              {formatNumber(event.receivedAtMs, locale, 0)}ms
                            </Ltr>
                            <span>{stage ? dict[stage.labelKey] : dict.gateIdle}</span>
                            <span className="trace-ticker-event">{dict[eventLabel.labelKey]}</span>
                          </div>
                        );
                      })
                    : GATE_STAGES.slice(0, 2).map((stage) => (
                        <div className="trace-ticker-row" key={stage.id}>
                          <Ltr className="trace-ticker-time">{String(stage.index).padStart(2, '0')}</Ltr>
                          <span>{dict[stage.labelKey]}</span>
                          <span className="trace-ticker-event">{dict.gateIdle}</span>
                        </div>
                      ))}
                </div>
                {String(currentPreset.body.packId ?? '') === 'fmc541' ? (
                  <div className="historical-rule px-3.5 py-2.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-medium text-fg-muted">
                      {dict.historicalVacatedTitle}
                    </div>
                    <p className="text-[11px] text-fg-dim mt-1">
                      <Ltr>§ 541.4</Ltr> · {dict.historicalVacatedDescription}
                    </p>
                  </div>
                  <Badge tone="neutral">{dict.advisoryLabel}</Badge>
                  </div>
                ) : null}
                {fsm.status === 'idle' ? (
                  <p className="text-[11px] text-fg-dim leading-relaxed">
                  {locale === 'ar' ? currentPreset.ar.description : currentPreset.description}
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
                    aria-label={dict.evidencePatchJson}
                    className="ltr-pin w-full px-2.5 py-2 text-[11px] font-mono rounded-sm bg-bg border border-border-strong text-fg focus:border-hold"
                  />
                  {resumeError ? (
                    <p className="text-[11px] text-block-ink">{resumeError}</p>
                  ) : null}
                  <Button
                    variant="emerald"
                    size="sm"
                    onClick={() => void handleResume()}
                    disabled={resuming || !intakeValidation.valid}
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

                    <EvidenceGraphPanel graph={taskRecord.evidenceGraph} locale={locale} />

                    <div className="proof-action-bar">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-dim">
                          {dict.proofActionsTitle}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            variant={copiedMerkleRoot ? 'pass' : 'secondary'}
                            size="xs"
                            onClick={() => void copyMerkleRoot()}
                            disabled={!merkleRoot}
                          >
                            {copiedMerkleRoot ? (
                              <Check className="w-3 h-3" strokeWidth={1.8} />
                            ) : (
                              <Copy className="w-3 h-3" strokeWidth={1.6} />
                            )}
                            {copiedMerkleRoot ? `${dict.copied} ✓` : dict.copyMerkleRoot}
                          </Button>
                          <Button variant="secondary" size="xs" onClick={verifyProofOrReceipt}>
                            <ExternalLink className="w-3 h-3" strokeWidth={1.6} />
                            {dict.verifyProofReceipt}
                          </Button>
                          <Button variant="secondary" size="xs" onClick={exportAuditPacket}>
                            <Download className="w-3 h-3" strokeWidth={1.6} />
                            {dict.exportAuditJson}
                          </Button>
                        </div>
                      </div>
                      {proofActionError ? (
                        <p className="proof-action-error" role="alert">{proofActionError}</p>
                      ) : null}
                    </div>

                    {/* Backend-generated, source-bound evidence graph */}
                    {taskRecord ? (
                      <section className="mt-3 rounded-xl border border-border bg-surface overflow-hidden" aria-label="Evidence graph">
                        <div className="px-3.5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <GitCompareArrows className="w-4 h-4 text-fg-muted" strokeWidth={1.7} />
                              <h3 className="text-[12px] font-semibold text-fg">Evidence graph</h3>
                              <Badge tone={evidenceGraphRecord ? 'pass' : 'hold'}>
                                {evidenceGraphRecord ? 'SOURCE-BOUND' : 'NOT RETURNED'}
                              </Badge>
                            </div>
                            <p className="mt-1 text-[10.5px] text-fg-muted">
                              Claims, document hashes, provenance and cross-document reconciliation from this audit.
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge tone="neutral"><Ltr>{evidenceDocuments.length}</Ltr> documents</Badge>
                            <Badge tone="neutral"><Ltr>{evidenceClaimCount}</Ltr> claims</Badge>
                            <Badge tone={evidenceGraphFindings.length ? 'hold' : 'pass'}>
                              <Ltr>{evidenceGraphFindings.length}</Ltr> graph findings
                            </Badge>
                          </div>
                        </div>
                        {evidenceGraphRecord ? (
                          <div className="p-3.5 space-y-3">
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-fg-muted font-mono">
                              <span>SCHEMA: {String(evidenceGraphRecord.schema ?? 'unknown')}</span>
                              <span>TRANSACTION: {String(evidenceGraphRecord.transactionId ?? taskRecord.taskId ?? '—')}</span>
                              <span>UPDATED: {String(evidenceGraphRecord.updatedAt ?? '—')}</span>
                            </div>
                            {evidenceDocuments.length ? (
                              <div className="space-y-2">
                                {evidenceDocuments.map((document, documentIndex) => {
                                  const claims = Array.isArray(document.claims)
                                    ? (document.claims as Array<Record<string, unknown>>)
                                    : [];
                                  return (
                                    <details key={String(document.documentId ?? documentIndex)} className="rounded-lg border border-border bg-panel/40">
                                      <summary className="cursor-pointer list-none px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0">
                                          <div className="text-[11px] font-semibold text-fg">
                                            {String(document.role ?? 'other').replace(/_/g, ' ')}
                                            <span className="ml-2 text-fg-muted font-normal">v{String(document.version ?? 1)}</span>
                                          </div>
                                          <div className="mt-0.5 text-[9.5px] font-mono text-fg-muted break-all">
                                            {String(document.documentId ?? 'unknown document')}
                                          </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                          <Badge tone="neutral"><Ltr>{claims.length}</Ltr> claims</Badge>
                                          <span className="text-[9px] font-mono text-fg-dim">
                                            {String(document.documentHash ?? '').slice(0, 16)}…
                                          </span>
                                        </div>
                                      </summary>
                                      <div className="border-t border-border divide-y divide-border">
                                        {claims.map((claim, claimIndex) => {
                                          const provenance = Array.isArray(claim.processingProvenance)
                                            ? claim.processingProvenance.map(String)
                                            : [];
                                          const originalValue = claim.originalValue;
                                          const normalizedValue = claim.normalizedValue;
                                          const valueText = (value: unknown) =>
                                            typeof value === 'string' ? value : JSON.stringify(value ?? null);
                                          return (
                                            <div key={String(claim.claimId ?? claimIndex)} className="px-3 py-2.5 space-y-1.5">
                                              <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="text-[10.5px] font-mono font-semibold text-fg break-all">{String(claim.fieldPath ?? 'unknown field')}</span>
                                                <Badge tone={claim.verificationStatus === 'COUNTER_VERIFIED' ? 'pass' : claim.verificationStatus === 'REJECTED' ? 'block' : 'neutral'}>
                                                  {String(claim.verificationStatus ?? 'UNVERIFIED')}
                                                </Badge>
                                              </div>
                                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
                                                <div className="min-w-0"><span className="text-fg-dim">SOURCE VALUE</span><div className="mt-0.5 text-fg break-words">{valueText(originalValue)}</div></div>
                                                <div className="min-w-0"><span className="text-fg-dim">NORMALIZED VALUE</span><div className="mt-0.5 text-fg break-words">{valueText(normalizedValue)}</div></div>
                                              </div>
                                              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] font-mono text-fg-muted">
                                                <span>CLAIM {String(claim.claimId ?? '').slice(0, 14)}…</span>
                                                {typeof claim.page === 'number' ? <span>PAGE {claim.page}</span> : null}
                                                {typeof claim.confidence === 'number' ? <span>CONFIDENCE {(claim.confidence * 100).toFixed(1)}%</span> : null}
                                                <span>HASH {String(claim.sourceHash ?? '').slice(0, 14)}…</span>
                                              </div>
                                              {provenance.length ? (
                                                <div className="flex flex-wrap gap-1">
                                                  {provenance.map((step, index) => <span key={index} className="rounded bg-surface px-1.5 py-0.5 text-[9px] text-fg-muted font-mono">{step}</span>)}
                                                </div>
                                              ) : null}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </details>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-[10.5px] text-fg-muted">The backend returned an evidence graph with no source documents for this intake.</p>
                            )}
                            {evidenceGraphFindings.length ? (
                              <div className="rounded-lg border border-hold/30 overflow-hidden">
                                <div className="px-3 py-2 bg-hold/5 text-[10px] font-semibold text-fg">CROSS-DOCUMENT RECONCILIATION</div>
                                <div className="divide-y divide-border">
                                  {evidenceGraphFindings.map((finding, index) => (
                                    <div key={String(finding.findingId ?? index)} className="px-3 py-2.5 space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Badge tone={finding.severity === 'CRITICAL' ? 'block' : 'hold'}>{String(finding.severity ?? 'REVIEW')}</Badge>
                                        <span className="text-[10px] font-mono text-fg">{String(finding.kind ?? 'UNRESOLVED_COMPARISON')}</span>
                                        <span className="text-[9px] text-fg-muted">{String(finding.resolution ?? 'UNRESOLVED')}</span>
                                      </div>
                                      <p className="text-[10.5px] text-fg-muted">{String(finding.reason ?? 'Manual reconciliation required.')}</p>
                                      <div className="text-[9px] font-mono text-fg-dim break-all">{String(finding.fieldPath ?? '')} · {String(finding.leftDocumentId ?? '')}{finding.rightDocumentId ? ` ↔ ${String(finding.rightDocumentId)}` : ''}</div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <p className="text-[10px] text-pass-ink">No cross-document reconciliation conflicts were returned by the evidence graph.</p>
                            )}
                            <p className="text-[9px] text-fg-dim">
                              Evidence-graph findings are review signals; the statutory verdict remains controlled by the deterministic compliance engine.
                            </p>
                          </div>
                        ) : (
                          <div className="p-3.5 text-[10.5px] text-fg-muted">
                            This task record did not include an evidence graph. Older persisted runs may not contain this field; run a new audit to populate it.
                          </div>
                        )}
                      </section>
                    ) : null}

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
                              <Badge tone={meta.tone}>{dict[meta.labelKey]}</Badge>
                              <Ltr className="text-[11px] font-mono text-fg truncate">
                                {dict.eventStep} {ev.step}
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
            onChange={(e) => {
              setCustomFileMeta(null);
              setIntakeText(e.target.value);
            }}
            rows={8}
            spellCheck={false}
            aria-label={dict.tabRawJson}
            className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone={intakeValidation.valid ? 'pass' : 'hold'} mono>
              <Ltr>{intakeValidation.valid ? 'VALID JSON · SYNTHETIC' : intakeValidation.message}</Ltr>
            </Badge>
            <Button
              size="xs"
              variant="secondary"
              disabled={!intakeValidation.valid}
              onClick={() => {
                try {
                  setCustomFileMeta(null);
                  setIntakeText(JSON.stringify(JSON.parse(intakeText), null, 2));
                } catch {
                  // The visible validation badge is the source of truth for malformed input.
                }
              }}
            >
              {locale === 'ar' ? 'تنسيق JSON' : 'Format JSON'}
            </Button>
          </div>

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
