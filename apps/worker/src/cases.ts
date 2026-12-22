import type { Fmc541DeadlineResult } from '../../../packages/core/src/referenceValidators';
import type { CaseDisputeData, CaseFindingSummary } from './dispute';
import {
  fetchApprovalsByManifestHash,
  fetchCaseRowById,
  fetchRunEventsByRunId,
  listCaseRowsFromSupabase,
  patchCaseManifestInSupabase,
  persistCaseRecord,
  type CompliancePassportCaseRow,
  type ComplianceSource,
  type ComplianceStatus,
  type LedgerEnv,
} from './ledger';
import { triggerTenantWebhooks } from './webhooks';

export type CaseWorkflowStatus =
  | 'audited'
  | 'packet_ready'
  | 'disputed'
  | 'waived'
  | 'rejected'
  | 'settled';

export type CaseSource = 'live' | 'sample' | 'qa_smoke';

export const ALLOWED_CASE_STATUSES = new Set<CaseWorkflowStatus>([
  'audited',
  'packet_ready',
  'disputed',
  'waived',
  'rejected',
  'settled',
]);

export const CASE_TRANSITIONS: Readonly<Record<CaseWorkflowStatus, ReadonlyArray<CaseWorkflowStatus>>> = {
  audited: ['packet_ready', 'disputed', 'waived', 'rejected', 'settled'],
  packet_ready: ['disputed', 'waived', 'rejected', 'settled'],
  disputed: ['waived', 'rejected', 'settled'],
  waived: [],
  rejected: [],
  settled: [],
};

export interface SavedCaseRecord extends CaseDisputeData {
  rowUuid: string;
  tenantId: string | null;
  status: ComplianceStatus;
  source: ComplianceSource;
  workflowStatus: CaseWorkflowStatus;
  caseSource: CaseSource;
  recoveredAmount: number;
  notes: string | null;
  cpuMs: number;
  updatedAt: string;
  persisted: boolean;
}

export interface CaseRollups {
  total_cases: number;
  total_audited_exposure_usd: number;
  total_audited_exposure_aed: number;
  active_disputes: number;
  confirmed_recovered_usd: number;
  confirmed_recovered_aed: number;
  overdue_deadlines: number;
  by_rule_top5: Array<{ rule_id: string; count: number }>;
  empty: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const casesById = new Map<string, SavedCaseRecord>();

export function resetCasesStoreForTests(): void {
  casesById.clear();
}

function roundMoney(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function normalizeCaseSource(raw: unknown): CaseSource {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'sample') return 'sample';
  if (s === 'qa_smoke' || s === 'qa' || s === 'smoke') return 'qa_smoke';
  return 'live';
}

function normalizeWorkflowStatus(raw: unknown): CaseWorkflowStatus {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (ALLOWED_CASE_STATUSES.has(s as CaseWorkflowStatus)) {
    return s as CaseWorkflowStatus;
  }
  return 'audited';
}

function buildManifestPayloadFromCase(c: SavedCaseRecord): Record<string, unknown> {
  return {
    case_id: c.caseId,
    runId: c.runId,
    share_token: c.shareToken,
    pack_id: c.packId,
    corridor: c.corridor,
    verdict: c.verdict,
    voidable: c.voidable,
    currency: c.currency,
    exposure_amount: c.exposureAmount,
    recovered_amount: c.recoveredAmount,
    workflow_status: c.workflowStatus,
    case_source: c.caseSource,
    counterparty: c.counterparty,
    bol_number: c.bolNumber,
    container_number: c.containerNumber,
    scac_code: c.scacCode,
    dispute_contact: c.disputeContact,
    as_of_date: c.asOfDate,
    due_date: c.dueDate,
    notes: c.notes,
    bundle_docs: c.bundleDocs,
    policy_ir_hash: c.policyIrHash,
    merkle_root: c.merkleRoot,
    leaf_hash: c.leafHash,
    findings: c.findings,
    advisories: c.advisories,
    discrepancies: c.discrepancies,
    deadlines: c.deadlines,
    updated_at: c.updatedAt,
  };
}

function hydrateCaseFromRow(row: CompliancePassportCaseRow): SavedCaseRecord {
  const mp = (row.manifest_payload && typeof row.manifest_payload === 'object'
    ? row.manifest_payload
    : {}) as Record<string, unknown>;
  const storedRun =
    mp.stored_run && typeof mp.stored_run === 'object'
      ? (mp.stored_run as Record<string, unknown>)
      : null;

  const caseId =
    typeof mp.case_id === 'string' && mp.case_id.trim()
      ? mp.case_id.trim()
      : typeof mp.runId === 'string' && mp.runId.trim()
        ? mp.runId.trim()
        : row.id;
  const runId =
    typeof mp.runId === 'string' && mp.runId.trim()
      ? mp.runId.trim()
      : caseId;

  const currency =
    typeof mp.currency === 'string' && mp.currency.trim()
      ? mp.currency.trim().toUpperCase()
      : typeof storedRun?.currency === 'string'
        ? storedRun.currency.toUpperCase()
        : row.penalty_exposure_aed > 0
          ? 'AED'
          : 'USD';

  const exposureAmount =
    typeof mp.exposure_amount === 'number' && Number.isFinite(mp.exposure_amount)
      ? roundMoney(mp.exposure_amount)
      : typeof storedRun?.totalExposure === 'number' && Number.isFinite(storedRun.totalExposure)
        ? roundMoney(storedRun.totalExposure)
        : currency === 'AED' && Number.isFinite(Number(row.penalty_exposure_aed))
          ? roundMoney(Number(row.penalty_exposure_aed))
          : 0;

  const recoveredAmount =
    typeof mp.recovered_amount === 'number' && Number.isFinite(mp.recovered_amount)
      ? roundMoney(mp.recovered_amount)
      : 0;

  const findings = Array.isArray(mp.findings)
    ? (mp.findings as CaseFindingSummary[])
    : Array.isArray((storedRun?.evaluation as Record<string, unknown> | undefined)?.findings)
      ? (((storedRun?.evaluation as Record<string, unknown>).findings) as CaseFindingSummary[])
      : [];

  const advisories = Array.isArray(mp.advisories)
    ? (mp.advisories as CaseFindingSummary[])
    : Array.isArray((storedRun?.evaluation as Record<string, unknown> | undefined)?.advisories)
      ? (((storedRun?.evaluation as Record<string, unknown>).advisories) as CaseFindingSummary[])
      : [];

  const packId =
    typeof mp.pack_id === 'string' && mp.pack_id.trim()
      ? mp.pack_id.trim()
      : typeof storedRun?.packId === 'string'
        ? storedRun.packId
        : row.doc_type || 'fmc541';

  const corridor =
    typeof mp.corridor === 'string' && mp.corridor.trim()
      ? mp.corridor.trim()
      : packId;

  const record: SavedCaseRecord = {
    rowUuid: row.id,
    caseId,
    runId,
    shareToken:
      typeof mp.share_token === 'string' && mp.share_token.trim()
        ? mp.share_token.trim()
        : typeof storedRun?.shareToken === 'string'
          ? storedRun.shareToken
          : null,
    tenantId: row.tenant_id ?? null,
    invoiceNumber: row.invoice_number || caseId,
    packId,
    corridor,
    status: row.status,
    source: row.source,
    verdict:
      typeof mp.verdict === 'string' && mp.verdict.trim()
        ? mp.verdict.trim()
        : typeof storedRun?.verdict === 'string'
          ? storedRun.verdict
          : row.status,
    voidable:
      typeof mp.voidable === 'boolean'
        ? mp.voidable
        : typeof storedRun?.voidable === 'boolean'
          ? storedRun.voidable
          : row.status === 'FAIL',
    currency,
    exposureAmount,
    recoveredAmount,
    workflowStatus: normalizeWorkflowStatus(mp.workflow_status),
    caseSource: normalizeCaseSource(mp.case_source),
    counterparty: typeof mp.counterparty === 'string' ? mp.counterparty : null,
    bolNumber: typeof mp.bol_number === 'string' ? mp.bol_number : null,
    containerNumber: typeof mp.container_number === 'string' ? mp.container_number : null,
    scacCode: typeof mp.scac_code === 'string' ? mp.scac_code : null,
    disputeContact: typeof mp.dispute_contact === 'string' ? mp.dispute_contact : null,
    asOfDate:
      typeof mp.as_of_date === 'string' && mp.as_of_date.trim()
        ? mp.as_of_date.trim()
        : (row.created_at || new Date().toISOString()).slice(0, 10),
    dueDate: typeof mp.due_date === 'string' ? mp.due_date : null,
    notes: typeof mp.notes === 'string' ? mp.notes : null,
    bundleDocs: Array.isArray(mp.bundle_docs)
      ? (mp.bundle_docs as Array<{ role: string; filename?: string }>)
      : [],
    policyIrHash: typeof mp.policy_ir_hash === 'string' ? mp.policy_ir_hash : null,
    merkleRoot: typeof mp.merkle_root === 'string' ? mp.merkle_root : null,
    leafHash: typeof mp.leaf_hash === 'string' ? mp.leaf_hash : null,
    sha256Manifest: row.sha256_manifest || '',
    findings,
    advisories,
    discrepancies: Array.isArray(mp.discrepancies)
      ? (mp.discrepancies as SavedCaseRecord['discrepancies'])
      : [],
    deadlines:
      mp.deadlines && typeof mp.deadlines === 'object'
        ? (mp.deadlines as Fmc541DeadlineResult)
        : null,
    cpuMs: Number.isFinite(Number(row.cpu_ms)) ? Number(row.cpu_ms) : 0,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: typeof mp.updated_at === 'string' ? mp.updated_at : row.created_at || new Date().toISOString(),
    persisted: true,
  };

  return record;
}

export function serializeCaseSummary(c: SavedCaseRecord): Record<string, unknown> {
  return {
    case_id: c.caseId,
    run_id: c.runId,
    row_uuid: c.rowUuid,
    tenant_id: c.tenantId,
    invoice_number: c.invoiceNumber,
    pack_id: c.packId,
    corridor: c.corridor,
    status: c.status,
    source: c.source,
    case_source: c.caseSource,
    workflow_status: c.workflowStatus,
    verdict: c.verdict,
    voidable: c.voidable,
    currency: c.currency,
    exposure_amount: c.exposureAmount,
    recovered_amount: c.recoveredAmount,
    counterparty: c.counterparty,
    bol_number: c.bolNumber,
    container_number: c.containerNumber,
    scac_code: c.scacCode,
    due_date: c.dueDate ?? c.deadlines?.disputeDeadline ?? null,
    deadlines: c.deadlines,
    findings_count: c.findings.length,
    discrepancies_count: c.discrepancies.length,
    bundle_docs_count: c.bundleDocs.length,
    notes: c.notes,
    sha256_manifest: c.sha256Manifest,
    merkle_root: c.merkleRoot,
    share_url: c.shareToken ? `/r/${c.shareToken}` : `/verify/${c.runId}`,
    certificate_url: `/v1/runs/${c.runId}/certificate.html`,
    dispute_packet_url: `/v1/cases/${c.caseId}/dispute-packet`,
    deadline_ics_url: `/v1/cases/${c.caseId}/deadline.ics`,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
    persisted: c.persisted,
  };
}

/**
 * Persists a saved recovery case into L1 memory + L2 Supabase `compliance_passports`.
 * Strictly enforces: non-AED currencies NEVER store values inside `penalty_exposure_aed`.
 */
export async function saveCase(
  env: LedgerEnv | undefined,
  input: {
    caseId?: string;
    runId?: string;
    shareToken?: string | null;
    tenantId?: string | null;
    invoiceNumber: string;
    packId: string;
    corridor?: string;
    status: ComplianceStatus;
    source: ComplianceSource;
    caseSource?: CaseSource;
    workflowStatus?: CaseWorkflowStatus;
    verdict: string;
    voidable: boolean;
    currency: string;
    exposureAmount: number;
    recoveredAmount?: number;
    counterparty?: string | null;
    bolNumber?: string | null;
    containerNumber?: string | null;
    scacCode?: string | null;
    disputeContact?: string | null;
    asOfDate: string;
    dueDate?: string | null;
    notes?: string | null;
    bundleDocs?: Array<{ role: string; filename?: string }>;
    policyIrHash?: string | null;
    merkleRoot?: string | null;
    leafHash?: string | null;
    sha256Manifest: string;
    findings?: CaseFindingSummary[];
    advisories?: CaseFindingSummary[];
    discrepancies?: SavedCaseRecord['discrepancies'];
    deadlines?: Fmc541DeadlineResult | null;
    cpuMs?: number;
    createdAt?: string;
  }
): Promise<SavedCaseRecord> {
  const rowUuid = crypto.randomUUID();
  const caseId = input.caseId?.trim() || input.runId?.trim() || rowUuid;
  const runId = input.runId?.trim() || caseId;
  const nowIso = input.createdAt ?? new Date().toISOString();
  const currency = (input.currency || 'USD').toUpperCase();
  const exposureAmount = roundMoney(input.exposureAmount);

  const record: SavedCaseRecord = {
    rowUuid,
    caseId,
    runId,
    shareToken: input.shareToken ?? null,
    tenantId: input.tenantId && UUID_RE.test(input.tenantId) ? input.tenantId.toLowerCase() : null,
    invoiceNumber: input.invoiceNumber || caseId,
    packId: input.packId,
    corridor: input.corridor?.trim() || input.packId,
    status: input.status,
    source: input.source,
    caseSource: normalizeCaseSource(input.caseSource),
    workflowStatus: normalizeWorkflowStatus(input.workflowStatus),
    verdict: input.verdict,
    voidable: input.voidable,
    currency,
    exposureAmount,
    recoveredAmount: roundMoney(input.recoveredAmount ?? 0),
    counterparty: input.counterparty ?? null,
    bolNumber: input.bolNumber ?? null,
    containerNumber: input.containerNumber ?? null,
    scacCode: input.scacCode ?? null,
    disputeContact: input.disputeContact ?? null,
    asOfDate: input.asOfDate,
    dueDate: input.dueDate ?? input.deadlines?.disputeDeadline ?? null,
    notes: input.notes ?? null,
    bundleDocs: input.bundleDocs ?? [],
    policyIrHash: input.policyIrHash ?? null,
    merkleRoot: input.merkleRoot ?? null,
    leafHash: input.leafHash ?? null,
    sha256Manifest: input.sha256Manifest,
    findings: input.findings ?? [],
    advisories: input.advisories ?? [],
    discrepancies: input.discrepancies ?? [],
    deadlines: input.deadlines ?? null,
    cpuMs: Number.isFinite(input.cpuMs) ? Number(input.cpuMs) : 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    persisted: false,
  };

  casesById.set(caseId, record);

  const persistRes = await persistCaseRecord(env, {
    rowUuid,
    tenantId: record.tenantId,
    invoiceNumber: record.invoiceNumber,
    docType: record.packId,
    status: record.status,
    source: record.source,
    currency: record.currency,
    exposureAmount: record.exposureAmount,
    cpuMs: record.cpuMs,
    sha256Manifest: record.sha256Manifest,
    manifestPayload: buildManifestPayloadFromCase(record),
    createdAt: nowIso,
  });

  if (persistRes.persisted) {
    record.persisted = true;
    if (persistRes.id && UUID_RE.test(persistRes.id)) {
      record.rowUuid = persistRes.id.toLowerCase();
    }
  }

  return record;
}

/**
 * Loads a case from L1 or Supabase (`compliance_passports`), enforcing optional tenant isolation.
 */
export async function loadCaseById(
  env: LedgerEnv | undefined,
  caseId: string,
  tenantId?: string | null
): Promise<SavedCaseRecord | null> {
  const trimmed = typeof caseId === 'string' ? caseId.trim() : '';
  if (!trimmed) return null;

  let found = casesById.get(trimmed) ?? null;
  if (!found) {
    for (const candidate of casesById.values()) {
      if (candidate.rowUuid === trimmed.toLowerCase() || candidate.runId === trimmed) {
        found = candidate;
        break;
      }
    }
  }
  if (!found) {
    const row = await fetchCaseRowById(env, trimmed);
    if (row) {
      found = hydrateCaseFromRow(row);
      casesById.set(found.caseId, found);
    }
  }
  if (!found) return null;

  if (tenantId && found.tenantId && found.tenantId.toLowerCase() !== tenantId.trim().toLowerCase()) {
    return null;
  }
  return found;
}

/**
 * Computes honest server-side rollups keeping USD and AED strictly separate (no silent FX blending).
 */
export function computeCaseRollups(
  items: ReadonlyArray<SavedCaseRecord>,
  asOfDate: string = new Date().toISOString().slice(0, 10)
): CaseRollups {
  let totalAuditedUsd = 0;
  let totalAuditedAed = 0;
  let confirmedRecoveredUsd = 0;
  let confirmedRecoveredAed = 0;
  let activeDisputes = 0;
  let overdueDeadlines = 0;
  const ruleCounts = new Map<string, number>();

  for (const c of items) {
    if (c.currency === 'USD') {
      totalAuditedUsd += c.exposureAmount;
      if (c.workflowStatus === 'waived' || c.workflowStatus === 'settled') {
        confirmedRecoveredUsd += c.recoveredAmount > 0 ? c.recoveredAmount : c.exposureAmount;
      }
    } else if (c.currency === 'AED') {
      totalAuditedAed += c.exposureAmount;
      if (c.workflowStatus === 'waived' || c.workflowStatus === 'settled') {
        confirmedRecoveredAed += c.recoveredAmount > 0 ? c.recoveredAmount : c.exposureAmount;
      }
    }

    if (c.workflowStatus === 'disputed' || c.workflowStatus === 'packet_ready') {
      activeDisputes++;
    }

    const deadline = c.deadlines?.disputeDeadline ?? c.dueDate;
    const isTerminal =
      c.workflowStatus === 'waived' ||
      c.workflowStatus === 'rejected' ||
      c.workflowStatus === 'settled';
    if (!isTerminal && deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline) && asOfDate > deadline) {
      overdueDeadlines++;
    }

    for (const f of c.findings) {
      if (f.ruleId) {
        ruleCounts.set(f.ruleId, (ruleCounts.get(f.ruleId) ?? 0) + 1);
      }
    }
  }

  const byRuleTop5 = Array.from(ruleCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([rule_id, count]) => ({ rule_id, count }));

  return {
    total_cases: items.length,
    total_audited_exposure_usd: roundMoney(totalAuditedUsd),
    total_audited_exposure_aed: roundMoney(totalAuditedAed),
    active_disputes: activeDisputes,
    confirmed_recovered_usd: roundMoney(confirmedRecoveredUsd),
    confirmed_recovered_aed: roundMoney(confirmedRecoveredAed),
    overdue_deadlines: overdueDeadlines,
    by_rule_top5: byRuleTop5,
    empty: items.length === 0,
  };
}

/**
 * Lists saved cases across L2 Supabase + L1 memory with strict `qa_smoke` exclusion
 * from live KPIs unless `includeQa === true`.
 */
export async function listCasesWithRollups(
  env: LedgerEnv | undefined,
  filters: {
    tenantId?: string | null;
    status?: string;
    corridor?: string;
    source?: string;
    q?: string;
    includeQa?: boolean;
    limit?: number;
    offset?: number;
    asOfDate?: string;
  }
): Promise<{
  ok: true;
  items: Record<string, unknown>[];
  rollups: CaseRollups;
  pagination: { total: number; limit: number; offset: number; has_more: boolean };
  persisted: boolean;
}> {
  const remote = await listCaseRowsFromSupabase(env, {
    tenantId: filters.tenantId,
    limit: 200,
  });

  const merged = new Map<string, SavedCaseRecord>();
  for (const row of remote.rows) {
    const hydrated = hydrateCaseFromRow(row);
    merged.set(hydrated.caseId, hydrated);
  }
  for (const local of casesById.values()) {
    if (!merged.has(local.caseId)) {
      merged.set(local.caseId, local);
    }
  }

  const tenantFilter = filters.tenantId?.trim().toLowerCase() || null;
  const statusFilter = filters.status?.trim().toLowerCase() || null;
  const corridorFilter = filters.corridor?.trim().toLowerCase() || null;
  const sourceFilter = filters.source?.trim().toLowerCase() || 'all';
  const queryFilter = filters.q?.trim().toLowerCase() || null;
  const includeQa = filters.includeQa === true;

  const filtered = Array.from(merged.values())
    .filter((c) => {
      if (tenantFilter && c.tenantId?.toLowerCase() !== tenantFilter) return false;
      if (!includeQa && c.caseSource === 'qa_smoke') return false;
      if (sourceFilter === 'live' && c.caseSource !== 'live') return false;
      if (sourceFilter === 'sample' && c.caseSource !== 'sample') return false;
      if (statusFilter && statusFilter !== 'all' && c.workflowStatus !== statusFilter) return false;
      if (corridorFilter && corridorFilter !== 'all' && c.corridor.toLowerCase() !== corridorFilter && c.packId.toLowerCase() !== corridorFilter) {
        return false;
      }
      if (queryFilter) {
        const hay = `${c.caseId} ${c.invoiceNumber} ${c.counterparty ?? ''} ${c.bolNumber ?? ''} ${c.containerNumber ?? ''} ${c.notes ?? ''}`.toLowerCase();
        if (!hay.includes(queryFilter)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0));

  const rollups = computeCaseRollups(filtered, filters.asOfDate);
  const limit = Math.min(100, Math.max(1, Math.trunc(filters.limit ?? 50)));
  const offset = Math.max(0, Math.trunc(filters.offset ?? 0));
  const slice = filtered.slice(offset, offset + limit).map(serializeCaseSummary);

  return {
    ok: true,
    items: slice,
    rollups,
    pagination: {
      total: filtered.length,
      limit,
      offset,
      has_more: offset + limit < filtered.length,
    },
    persisted: remote.persisted,
  };
}

/**
 * Hydrates full case detail including linked `run_events` and `human_approvals`.
 */
export async function getCaseDetail(
  env: LedgerEnv | undefined,
  caseId: string,
  tenantId?: string | null
): Promise<Record<string, unknown> | null> {
  const c = await loadCaseById(env, caseId, tenantId);
  if (!c) return null;

  const [runEvents, approvals] = await Promise.all([
    fetchRunEventsByRunId(env, c.runId),
    c.sha256Manifest ? fetchApprovalsByManifestHash(env, c.sha256Manifest) : Promise.resolve([]),
  ]);

  return {
    ...serializeCaseSummary(c),
    findings: c.findings,
    advisories: c.advisories,
    discrepancies: c.discrepancies,
    bundle_docs: c.bundleDocs,
    policy_ir_hash: c.policyIrHash,
    leaf_hash: c.leafHash,
    run_events: runEvents,
    approvals,
    allowed_transitions: CASE_TRANSITIONS[c.workflowStatus],
  };
}

/**
 * Validates and executes a case workflow status transition, persists PATCH to Supabase,
 * and triggers signed HMAC-SHA256 outbound webhooks (best-effort, non-blocking).
 */
export async function transitionCaseStatus(
  env: LedgerEnv | undefined,
  caseId: string,
  input: {
    status: string;
    tenantId?: string | null;
    recoveredAmount?: number;
    notes?: string;
    counterparty?: string;
  }
): Promise<
  | { ok: true; case: Record<string, unknown>; persisted: boolean; webhooks: { triggered: number; delivered: number; failed: number } }
  | { ok: false; status: 400 | 404 | 409; error: string }
> {
  const nextRaw = typeof input.status === 'string' ? input.status.trim().toLowerCase() : '';
  if (!ALLOWED_CASE_STATUSES.has(nextRaw as CaseWorkflowStatus)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid workflow status "${input.status}". Allowed: ${Array.from(ALLOWED_CASE_STATUSES).join(', ')}.`,
    };
  }
  const nextStatus = nextRaw as CaseWorkflowStatus;

  const existing = await loadCaseById(env, caseId, input.tenantId);
  if (!existing) {
    return { ok: false, status: 404, error: `Case "${caseId}" not found.` };
  }

  const allowed = CASE_TRANSITIONS[existing.workflowStatus];
  if (!allowed.includes(nextStatus)) {
    return {
      ok: false,
      status: 409,
      error: `Invalid transition from "${existing.workflowStatus}" to "${nextStatus}". Allowed next states: ${allowed.length > 0 ? allowed.join(', ') : 'none (terminal state)'}.`,
    };
  }

  const prevStatus = existing.workflowStatus;
  existing.workflowStatus = nextStatus;
  existing.updatedAt = new Date().toISOString();
  if (typeof input.recoveredAmount === 'number' && Number.isFinite(input.recoveredAmount) && input.recoveredAmount >= 0) {
    existing.recoveredAmount = roundMoney(input.recoveredAmount);
  }
  if (typeof input.notes === 'string') {
    existing.notes = input.notes.trim().slice(0, 1000) || null;
  }
  if (typeof input.counterparty === 'string') {
    existing.counterparty = input.counterparty.trim().slice(0, 200) || null;
  }
  casesById.set(existing.caseId, existing);

  const patchRes = await patchCaseManifestInSupabase(
    env,
    existing.rowUuid,
    buildManifestPayloadFromCase(existing)
  );
  if (patchRes.persisted) {
    existing.persisted = true;
  }

  const webhooks = await triggerTenantWebhooks(env, existing.tenantId, 'case.status_changed', {
    case_id: existing.caseId,
    invoice_number: existing.invoiceNumber,
    previous_status: prevStatus,
    new_status: nextStatus,
    currency: existing.currency,
    exposure_amount: existing.exposureAmount,
    recovered_amount: existing.recoveredAmount,
    updated_at: existing.updatedAt,
  });

  return {
    ok: true,
    case: serializeCaseSummary(existing),
    persisted: patchRes.persisted,
    webhooks,
  };
}
