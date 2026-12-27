export const LEDGER_SPEC = 'PINT-AE-1.0.5' as const;

export interface LedgerEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export type LedgerTable = 'compliance_passports' | 'human_approvals';

export type LedgerReason =
  | 'env_not_bound'
  | 'http_error'
  | 'network_error'
  | 'not_found'
  | 'already_decided'
  | 'invalid_decision';

export interface LedgerPersistResult {
  persisted: boolean;
  table: LedgerTable;
  http_status?: number;
  id?: string;
  reason?: LedgerReason;
  error?: string;
}

export interface HumanApprovalLogResult {
  logged: boolean;
  table: 'human_approvals';
  http_status?: number;
  id?: string;
  reason?: LedgerReason;
  error?: string;
}

export type ComplianceStatus = 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED';
export type ComplianceSource =
  | 'validate'
  | 'extract'
  | 'mcp'
  | 'precheck'
  | 'a2a'
  | 'agent'
  | 'workflow';
export type HumanApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type HumanApprovalDecisionAction = 'APPROVE' | 'REJECT';

export interface ComplianceManifestRecord {
  tenant_id?: string;
  sha256_manifest: string;
  invoice_number: string;
  doc_type?: string;
  status: ComplianceStatus;
  penalty_exposure_aed: number;
  cpu_ms: number;
  source?: ComplianceSource;
  manifest_payload?: Record<string, unknown>;
  created_at?: string;
}

export interface HumanApprovalInsertRecord {
  tenant_id?: string;
  invoice_number: string;
  doc_type: string;
  min_confidence: number;
  threshold?: number;
  sha256_manifest: string;
  injection_blocked: boolean;
  redacted_count: number;
  redacted_payload: unknown;
  reason: string;
  status?: 'PENDING';
  created_at?: string;
}

export interface HumanApprovalRow {
  id: string;
  tenant_id: string | null;
  invoice_number: string;
  doc_type: string;
  min_confidence: number;
  threshold: number;
  sha256_manifest: string;
  injection_blocked: boolean;
  redacted_count: number;
  redacted_payload: unknown;
  reason: string;
  status: HumanApprovalStatus;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_receipt_sha256: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListHumanApprovalsOptions {
  status?: HumanApprovalStatus | 'ALL';
  tenantId?: string;
  limit?: number;
}

export interface ListHumanApprovalsResult {
  ok: boolean;
  persisted?: boolean;
  items: HumanApprovalRow[];
  http_status?: number;
  reason?: LedgerReason;
  error?: string;
}

export interface DecideHumanApprovalInput {
  action: HumanApprovalDecisionAction;
  note?: string;
  decidedBy?: string;
  tenantId?: string;
}

export interface DecideHumanApprovalResult {
  ok: boolean;
  persisted: boolean;
  approval?: HumanApprovalRow;
  decision_receipt_sha256?: string;
  current_status?: HumanApprovalStatus;
  http_status: number;
  reason?: LedgerReason;
  error?: string;
}

const HUMAN_APPROVAL_SELECT = [
  'id',
  'tenant_id',
  'invoice_number',
  'doc_type',
  'min_confidence',
  'threshold',
  'sha256_manifest',
  'injection_blocked',
  'redacted_count',
  'redacted_payload',
  'reason',
  'status',
  'decision_note',
  'decided_by',
  'decided_at',
  'decision_receipt_sha256',
  'created_at',
  'updated_at',
].join(',');

const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_APPROVAL_STATUSES = new Set<string>(['PENDING', 'APPROVED', 'REJECTED']);
const MAX_ERROR_LEN = 240;
const SUPABASE_TIMEOUT_MS = 4000;

/**
 * Builds Supabase PostgREST request headers safely for both modern `sb_secret_*`
 * API keys and legacy JWT (`eyJ*`) service-role keys.
 *
 * Non-JWT keys (including `sb_secret_*`) MUST NOT be sent as `Authorization: Bearer`
 * because PostgREST rejects non-JWT bearer tokens with HTTP 401.
 */
export function buildSupabaseHeaders(
  apiKey: string,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      const lower = key.toLowerCase();
      if (lower === 'apikey' || lower === 'authorization') {
        continue;
      }
      headers[key] = value;
    }
  }
  headers.apikey = apiKey;
  if (apiKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function getBoundEnv(env: LedgerEnv | undefined): { baseUrl: string; apiKey: string } | null {
  const rawUrl = env?.SUPABASE_URL?.trim();
  const rawKey = env?.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !rawKey) {
    return null;
  }
  return {
    baseUrl: rawUrl.replace(/\/+$/, ''),
    apiKey: rawKey,
  };
}

function sanitizeErrorMessage(raw: string, secret?: string): string {
  let out = raw;
  if (secret && secret.length > 0) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }
  out = out.replace(/sb_secret_[A-Za-z0-9_-]+/g, '[REDACTED_SECRET]');
  out = out.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');
  out = out.replace(/\s+/g, ' ').trim();
  if (out.length > MAX_ERROR_LEN) {
    return `${out.slice(0, MAX_ERROR_LEN)}...`;
  }
  return out;
}

async function readSafeHttpError(res: Response, secret: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    return sanitizeErrorMessage(text, secret);
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function tryParseJson(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text.trim()) return undefined;
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function extractInsertedId(payload: unknown): string | undefined {
  if (Array.isArray(payload) && payload.length > 0) {
    const first = payload[0] as Record<string, unknown> | null;
    if (first && typeof first.id === 'string' && first.id.length > 0) {
      return first.id;
    }
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (typeof obj.id === 'string' && obj.id.length > 0) {
      return obj.id;
    }
  }
  return undefined;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return 50;
  }
  const intVal = Math.trunc(limit);
  if (intVal < 1) return 1;
  if (intVal > 200) return 200;
  return intVal;
}

/**
 * Persists a deterministic compliance manifest to `public.compliance_passports`.
 * Never swallows errors; callers receive explicit persistence status and reason.
 */
export async function persistComplianceManifest(
  env: LedgerEnv | undefined,
  record: ComplianceManifestRecord
): Promise<LedgerPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return {
      persisted: false,
      table: 'compliance_passports',
      reason: 'env_not_bound',
    };
  }

  const rawTenantId = record.tenant_id?.trim();
  const body = {
    ...(rawTenantId && UUID_PATTERN.test(rawTenantId) ? { tenant_id: rawTenantId } : {}),
    sha256_manifest: record.sha256_manifest,
    invoice_number: record.invoice_number,
    doc_type: record.doc_type ?? 'PINT_AE_INVOICE',
    status: record.status,
    penalty_exposure_aed: record.penalty_exposure_aed,
    cpu_ms: record.cpu_ms,
    source: record.source ?? 'validate',
    manifest_payload: record.manifest_payload ?? {},
    created_at: record.created_at ?? new Date().toISOString(),
  };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });

    if (!res.ok) {
      const error = await readSafeHttpError(res, bound.apiKey);
      return {
        persisted: false,
        table: 'compliance_passports',
        http_status: res.status,
        reason: 'http_error',
        error,
      };
    }

    const parsed = await tryParseJson(res);
    const id = extractInsertedId(parsed);
    return {
      persisted: true,
      table: 'compliance_passports',
      http_status: res.status,
      ...(id ? { id } : {}),
    };
  } catch (err) {
    return {
      persisted: false,
      table: 'compliance_passports',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Inserts a redacted review record into `public.human_approvals`.
 * Never swallows errors; callers receive explicit persistence status and reason.
 */
export async function insertHumanApproval(
  env: LedgerEnv | undefined,
  record: HumanApprovalInsertRecord
): Promise<LedgerPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return {
      persisted: false,
      table: 'human_approvals',
      reason: 'env_not_bound',
    };
  }

  const rawTenantId = record.tenant_id?.trim();
  const body = {
    ...(rawTenantId && UUID_PATTERN.test(rawTenantId) ? { tenant_id: rawTenantId } : {}),
    invoice_number: record.invoice_number,
    doc_type: record.doc_type,
    min_confidence: record.min_confidence,
    threshold: record.threshold ?? 0.88,
    sha256_manifest: record.sha256_manifest,
    injection_blocked: record.injection_blocked,
    redacted_count: record.redacted_count,
    redacted_payload: record.redacted_payload,
    reason: record.reason,
    status: record.status ?? 'PENDING',
    created_at: record.created_at ?? new Date().toISOString(),
  };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/human_approvals`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });

    if (!res.ok) {
      const error = await readSafeHttpError(res, bound.apiKey);
      return {
        persisted: false,
        table: 'human_approvals',
        http_status: res.status,
        reason: 'http_error',
        error,
      };
    }

    const parsed = await tryParseJson(res);
    const id = extractInsertedId(parsed);
    return {
      persisted: true,
      table: 'human_approvals',
      http_status: res.status,
      ...(id ? { id } : {}),
    };
  } catch (err) {
    return {
      persisted: false,
      table: 'human_approvals',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Compatibility wrapper matching the existing `{ logged, table, ... }` shape
 * used by `apps/worker/src/index.ts`.
 */
export async function logHumanApproval(
  env: LedgerEnv | undefined,
  record: HumanApprovalInsertRecord
): Promise<HumanApprovalLogResult> {
  const result = await insertHumanApproval(env, record);
  return {
    logged: result.persisted,
    table: 'human_approvals',
    ...(result.http_status !== undefined ? { http_status: result.http_status } : {}),
    ...(result.id ? { id: result.id } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
}

/**
 * Lists safe redacted rows from `public.human_approvals` ordered newest-first.
 */
export async function listHumanApprovals(
  env: LedgerEnv | undefined,
  options: ListHumanApprovalsOptions = {}
): Promise<ListHumanApprovalsResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return {
      ok: false,
      persisted: false,
      items: [],
      http_status: 503,
      reason: 'env_not_bound',
    };
  }

  const params = new URLSearchParams();
  params.set('select', HUMAN_APPROVAL_SELECT);
  params.set('order', 'created_at.desc');
  params.set('limit', String(clampLimit(options.limit)));

  if (options.status && options.status !== 'ALL' && VALID_APPROVAL_STATUSES.has(options.status)) {
    params.set('status', `eq.${options.status}`);
  }
  const tenantId = options.tenantId?.trim();
  if (tenantId) {
    if (!UUID_PATTERN.test(tenantId)) {
      return {
        ok: false,
        persisted: false,
        items: [],
        http_status: 400,
        reason: 'invalid_decision',
        error: 'tenantId must be a valid UUID for human_approvals',
      };
    }
    params.set('tenant_id', `eq.${tenantId}`);
  }

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/human_approvals?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });

    if (!res.ok) {
      const error = await readSafeHttpError(res, bound.apiKey);
      return {
        ok: false,
        persisted: false,
        items: [],
        http_status: res.status,
        reason: 'http_error',
        error,
      };
    }

    const parsed = await tryParseJson(res);
    const items = Array.isArray(parsed) ? (parsed as HumanApprovalRow[]) : [];
    return {
      ok: true,
      persisted: true,
      items,
      http_status: res.status,
    };
  } catch (err) {
    return {
      ok: false,
      persisted: false,
      items: [],
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Atomically approves or rejects a `PENDING` row in `public.human_approvals`
 * and computes a deterministic SHA-256 decision receipt chained to the
 * previous compliance manifest hash.
 */
export async function decideHumanApproval(
  env: LedgerEnv | undefined,
  id: string,
  decision: DecideHumanApprovalInput
): Promise<DecideHumanApprovalResult> {
  const trimmedId = typeof id === 'string' ? id.trim() : '';
  if (!SAFE_ID_PATTERN.test(trimmedId)) {
    return {
      ok: false,
      persisted: false,
      http_status: 400,
      reason: 'invalid_decision',
      error: 'Invalid approval id',
    };
  }

  if (decision?.action !== 'APPROVE' && decision?.action !== 'REJECT') {
    return {
      ok: false,
      persisted: false,
      http_status: 400,
      reason: 'invalid_decision',
      error: 'Action must be APPROVE or REJECT',
    };
  }

  const bound = getBoundEnv(env);
  if (!bound) {
    return {
      ok: false,
      persisted: false,
      http_status: 503,
      reason: 'env_not_bound',
    };
  }

  const tenantId = decision.tenantId?.trim();
  if (tenantId && !UUID_PATTERN.test(tenantId)) {
    return {
      ok: false,
      persisted: false,
      http_status: 400,
      reason: 'invalid_decision',
      error: 'tenantId must be a valid UUID for human_approvals',
    };
  }
  const lookupParams = new URLSearchParams();
  lookupParams.set('id', `eq.${trimmedId}`);
  lookupParams.set('select', 'id,status,sha256_manifest,tenant_id,invoice_number');
  if (tenantId) {
    lookupParams.set('tenant_id', `eq.${tenantId}`);
  }

  let existing: Pick<
    HumanApprovalRow,
    'id' | 'status' | 'sha256_manifest' | 'tenant_id' | 'invoice_number'
  >;

  try {
    const getRes = await fetch(
      `${bound.baseUrl}/rest/v1/human_approvals?${lookupParams.toString()}`,
      {
        method: 'GET',
        headers: buildSupabaseHeaders(bound.apiKey),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      }
    );

    if (!getRes.ok) {
      const error = await readSafeHttpError(getRes, bound.apiKey);
      return {
        ok: false,
        persisted: false,
        http_status: getRes.status,
        reason: 'http_error',
        error,
      };
    }

    const rows = await tryParseJson(getRes);
    if (!Array.isArray(rows) || rows.length === 0) {
      return {
        ok: false,
        persisted: false,
        http_status: 404,
        reason: 'not_found',
        error: 'Approval record not found',
      };
    }

    existing = rows[0] as typeof existing;
  } catch (err) {
    return {
      ok: false,
      persisted: false,
      http_status: 502,
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }

  if (existing.status !== 'PENDING') {
    return {
      ok: false,
      persisted: false,
      http_status: 409,
      reason: 'already_decided',
      current_status: existing.status,
      error: `Approval is already ${existing.status}`,
    };
  }

  const nextStatus: HumanApprovalStatus =
    decision.action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const decidedAt = new Date().toISOString();
  const decidedBy = decision.decidedBy?.trim() || 'reviewer';
  const decisionNote = decision.note?.trim() || null;

  const receiptPayload = {
    approval_id: existing.id,
    previous_sha256_manifest: existing.sha256_manifest,
    action: decision.action,
    status: nextStatus,
    decided_by: decidedBy,
    decision_note: decisionNote,
    decided_at: decidedAt,
    spec: LEDGER_SPEC,
  };
  const decisionReceiptSha256 = await sha256Hex(canonicalJson(receiptPayload));

  const patchParams = new URLSearchParams();
  patchParams.set('id', `eq.${trimmedId}`);
  patchParams.set('status', 'eq.PENDING');
  if (tenantId) {
    patchParams.set('tenant_id', `eq.${tenantId}`);
  }
  patchParams.set('select', HUMAN_APPROVAL_SELECT);

  try {
    const patchRes = await fetch(
      `${bound.baseUrl}/rest/v1/human_approvals?${patchParams.toString()}`,
      {
        method: 'PATCH',
        headers: buildSupabaseHeaders(bound.apiKey, {
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        }),
        body: JSON.stringify({
          status: nextStatus,
          decision_note: decisionNote,
          decided_by: decidedBy,
          decided_at: decidedAt,
          decision_receipt_sha256: decisionReceiptSha256,
          updated_at: decidedAt,
        }),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      }
    );

    if (!patchRes.ok) {
      const error = await readSafeHttpError(patchRes, bound.apiKey);
      return {
        ok: false,
        persisted: false,
        http_status: patchRes.status,
        reason: 'http_error',
        error,
      };
    }

    const updatedRows = await tryParseJson(patchRes);
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      return {
        ok: false,
        persisted: false,
        http_status: 409,
        reason: 'already_decided',
        error: 'Approval was already decided concurrently',
      };
    }

    return {
      ok: true,
      persisted: true,
      approval: updatedRows[0] as HumanApprovalRow,
      decision_receipt_sha256: decisionReceiptSha256,
      http_status: patchRes.status,
    };
  } catch (err) {
    return {
      ok: false,
      persisted: false,
      http_status: 502,
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

// ---------------------------------------------------------------------------
// v2.0.1 Cross-Isolate Persistence Helpers (L2 backing for L1 in-memory Maps)
// ---------------------------------------------------------------------------

export interface GenericPersistResult {
  persisted: boolean;
  table: string;
  http_status?: number;
  reason?: LedgerReason;
  error?: string;
}

function tenantFieldIfUuid(tenantId: string | null | undefined): { tenant_id?: string } {
  const trimmed = typeof tenantId === 'string' ? tenantId.trim().toLowerCase() : '';
  return UUID_PATTERN.test(trimmed) ? { tenant_id: trimmed } : {};
}

/**
 * Deterministically maps run/task string IDs (e.g. `run_<uuid>`, `agent-<uuid>`)
 * into a valid PostgreSQL UUID without requiring schema changes.
 */
export async function toStorageUuid(rawId: string): Promise<string> {
  const stripped = rawId.trim().replace(/^(?:run|agent)[_-]/i, '');
  if (UUID_PATTERN.test(stripped)) {
    return stripped.toLowerCase();
  }
  const hex = await sha256Hex(`sentinel-uuid:${rawId.trim()}`);
  // RFC 4122 v4-compatible nibble formatting from SHA-256 digest.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Persists a clearing run snapshot into `public.compliance_passports` using
 * valid `source: 'validate'` and UUID-guarded `tenant_id`.
 */
export async function persistClearingRunSnapshot(
  env: LedgerEnv | undefined,
  params: {
    runId: string;
    shareToken: string;
    tenantId: string | null;
    packId: string;
    invoiceNumber: string;
    status: 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED';
    penaltyExposureAed: number;
    cpuMs: number;
    sha256Manifest: string;
    merkleRoot: string;
    leafPayload: Record<string, unknown>;
    storedRun: unknown;
    caseSource?: 'live' | 'sample' | 'qa_smoke';
    createdAt: string;
  }
): Promise<GenericPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'compliance_passports', reason: 'env_not_bound' };
  }

  const body = {
    ...tenantFieldIfUuid(params.tenantId),
    sha256_manifest: params.sha256Manifest,
    invoice_number: params.invoiceNumber,
    doc_type: params.packId,
    pack_id: params.packId,
    status: params.status,
    penalty_exposure_aed: params.penaltyExposureAed,
    cpu_ms: params.cpuMs,
    source: 'validate',
    merkle_root: params.merkleRoot,
    manifest_payload: {
      ...params.leafPayload,
      runId: params.runId,
      share_token: params.shareToken,
      ...(params.caseSource ? { case_source: params.caseSource } : {}),
      stored_run: params.storedRun,
    },
    created_at: params.createdAt,
  };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'compliance_passports',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    return { persisted: true, table: 'compliance_passports', http_status: res.status };
  } catch (err) {
    return {
      persisted: false,
      table: 'compliance_passports',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

async function fetchClearingRunSnapshotByFilter(
  env: LedgerEnv | undefined,
  filterKey: 'runId' | 'share_token',
  filterValue: string
): Promise<{ storedRun: unknown; tenantId: string | null } | null> {
  const bound = getBoundEnv(env);
  const trimmed = typeof filterValue === 'string' ? filterValue.trim() : '';
  if (!bound || !trimmed || !SAFE_ID_PATTERN.test(trimmed)) return null;

  const params = new URLSearchParams();
  params.set(`manifest_payload->>${filterKey}`, `eq.${trimmed}`);
  params.set('select', 'tenant_id,manifest_payload,created_at');
  params.set('order', 'created_at.desc');
  params.set('limit', '1');

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const rows = await tryParseJson(res);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0] as { tenant_id?: string | null; manifest_payload?: Record<string, unknown> };
    const storedRun = row?.manifest_payload?.stored_run;
    if (!storedRun || typeof storedRun !== 'object') return null;
    return { storedRun, tenantId: row.tenant_id ?? null };
  } catch {
    return null;
  }
}

export async function fetchClearingRunSnapshotById(
  env: LedgerEnv | undefined,
  runId: string
): Promise<{ storedRun: unknown; tenantId: string | null } | null> {
  return fetchClearingRunSnapshotByFilter(env, 'runId', runId);
}

export async function fetchClearingRunSnapshotByShareToken(
  env: LedgerEnv | undefined,
  shareToken: string
): Promise<{ storedRun: unknown; tenantId: string | null } | null> {
  return fetchClearingRunSnapshotByFilter(env, 'share_token', shareToken);
}

/**
 * Batch-inserts hash-chained run events into `public.run_events` idempotently.
 */
export async function persistRunEvents(
  env: LedgerEnv | undefined,
  params: {
    runId: string;
    tenantId: string | null;
    policyVersion: string;
    events: ReadonlyArray<{
      seq: number;
      stage: string;
      timestamp: string;
      prevHash: string;
      dataHash: string;
      eventHash: string;
      data: unknown;
    }>;
  }
): Promise<GenericPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'run_events', reason: 'env_not_bound' };
  }
  if (params.events.length === 0) {
    return { persisted: true, table: 'run_events' };
  }

  const runUuid = await toStorageUuid(params.runId);
  const tenant = tenantFieldIfUuid(params.tenantId);
  const rows = params.events.map((ev) => ({
    ...tenant,
    run_id: runUuid,
    seq: ev.seq,
    stage: ev.stage,
    payload_json: ev.data ?? {},
    payload_sha256: ev.dataHash,
    prev_hash: ev.prevHash,
    event_hash: ev.eventHash,
    policy_version: params.policyVersion,
    created_at: ev.timestamp,
  }));

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/run_events?on_conflict=run_id,seq`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      }),
      body: JSON.stringify(rows),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'run_events',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    return { persisted: true, table: 'run_events', http_status: res.status };
  } catch (err) {
    return {
      persisted: false,
      table: 'run_events',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Persists a Merkle transparency checkpoint into `public.transparency_checkpoints`.
 */
export async function persistTransparencyCheckpoint(
  env: LedgerEnv | undefined,
  params: {
    tenantId: string | null;
    treeSize: number;
    merkleRoot: string;
    signatureScheme: string;
    signature?: string | null;
    publicKeyThumbprint?: string | null;
    checkpointJson: Record<string, unknown>;
    createdAt: string;
  }
): Promise<GenericPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'transparency_checkpoints', reason: 'env_not_bound' };
  }

  const body = {
    ...tenantFieldIfUuid(params.tenantId),
    tree_size: params.treeSize,
    merkle_root: params.merkleRoot,
    signature_scheme: params.signatureScheme,
    signature: params.signature ?? null,
    public_key_thumbprint: params.publicKeyThumbprint ?? null,
    checkpoint_json: params.checkpointJson,
    verified: true,
    created_at: params.createdAt,
  };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/transparency_checkpoints`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'transparency_checkpoints',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    return { persisted: true, table: 'transparency_checkpoints', http_status: res.status };
  } catch (err) {
    return {
      persisted: false,
      table: 'transparency_checkpoints',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

export async function fetchLatestTransparencyCheckpoint(
  env: LedgerEnv | undefined
): Promise<{
  tree_size: number;
  merkle_root: string;
  signature_scheme: string;
  checkpoint_json: Record<string, unknown>;
  created_at: string;
} | null> {
  const bound = getBoundEnv(env);
  if (!bound) return null;

  const params = new URLSearchParams();
  params.set('select', 'tree_size,merkle_root,signature_scheme,checkpoint_json,created_at');
  params.set('order', 'created_at.desc');
  params.set('limit', '1');

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/transparency_checkpoints?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const rows = await tryParseJson(res);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0] as {
      tree_size: number;
      merkle_root: string;
      signature_scheme: string;
      checkpoint_json: Record<string, unknown>;
      created_at: string;
    };
    if (!row || typeof row.merkle_root !== 'string') return null;
    return row;
  } catch {
    return null;
  }
}

function mapAgentStatusToDb(status: string): string {
  if (status === 'CANCELED') return 'CANCELLED';
  const allowed = new Set([
    'PENDING',
    'RUNNING',
    'INPUT_REQUIRED',
    'HUMAN_REVIEW_REQUIRED',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
  ]);
  return allowed.has(status) ? status : 'COMPLETED';
}

/**
 * Upserts an agent task into `public.agent_tasks` and writes step traces into `public.agent_steps`.
 */
export async function persistAgentTaskRecord(
  env: LedgerEnv | undefined,
  params: {
    taskId: string;
    tenantId: string | null;
    status: string;
    goal: string;
    packId: string;
    modelUsed: string;
    stepCount: number;
    maxSteps: number;
    minConfidence: number;
    escalationReason: string | null;
    inputSanitized: Record<string, unknown>;
    resultJson: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
    steps: ReadonlyArray<{
      step: number;
      tool: string;
      callHash: string;
      durationMs: number;
      summary: Record<string, unknown>;
      guardrailTriggered: boolean;
      guardrailReason: string | null;
    }>;
  }
): Promise<GenericPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'agent_tasks', reason: 'env_not_bound' };
  }

  const taskUuid = await toStorageUuid(params.taskId);
  const tenant = tenantFieldIfUuid(params.tenantId);

  const taskRow = {
    id: taskUuid,
    ...tenant,
    status: mapAgentStatusToDb(params.status),
    goal: params.goal,
    pack_id: params.packId,
    model_used: params.modelUsed,
    step_count: params.stepCount,
    max_steps: params.maxSteps,
    min_confidence: Number.isFinite(params.minConfidence) ? Number(params.minConfidence.toFixed(4)) : 0,
    escalation_reason: params.escalationReason,
    input_sanitized: params.inputSanitized,
    result_json: params.resultJson,
    trace_handle: params.taskId,
    created_at: params.createdAt,
    updated_at: params.updatedAt,
  };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/agent_tasks?on_conflict=id`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify(taskRow),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'agent_tasks',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }

    if (params.steps.length > 0) {
      const stepRows = params.steps.map((s) => ({
        ...tenant,
        task_id: taskUuid,
        step_index: s.step,
        tool_name: s.tool,
        args_hash: s.callHash,
        untrusted_input: true,
        guardrail_triggered: s.guardrailTriggered,
        guardrail_reason: s.guardrailReason,
        output_json: s.summary,
        duration_ms: s.durationMs,
        created_at: params.updatedAt,
      }));
      try {
        await fetch(`${bound.baseUrl}/rest/v1/agent_steps`, {
          method: 'POST',
          headers: buildSupabaseHeaders(bound.apiKey, {
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          }),
          body: JSON.stringify(stepRows),
          signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
        });
      } catch {
        // Best-effort step audit; primary task row already committed.
      }
    }

    return { persisted: true, table: 'agent_tasks', http_status: res.status };
  } catch (err) {
    return {
      persisted: false,
      table: 'agent_tasks',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

export async function fetchAgentTaskRecord(
  env: LedgerEnv | undefined,
  taskId: string,
  tenantId?: string
): Promise<{ tenantId: string | null; resultJson: Record<string, unknown> } | null> {
  const bound = getBoundEnv(env);
  const trimmed = typeof taskId === 'string' ? taskId.trim() : '';
  if (!bound || !trimmed || !SAFE_ID_PATTERN.test(trimmed)) return null;
  const normalizedTenantId = tenantId?.trim().toLowerCase();
  if (normalizedTenantId && !UUID_PATTERN.test(normalizedTenantId)) return null;

  const params = new URLSearchParams();
  params.set('trace_handle', `eq.${trimmed}`);
  if (normalizedTenantId) params.set('tenant_id', `eq.${normalizedTenantId}`);
  params.set('select', 'tenant_id,result_json,updated_at');
  params.set('order', 'updated_at.desc');
  params.set('limit', '1');

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/agent_tasks?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const rows = await tryParseJson(res);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0] as { tenant_id?: string | null; result_json?: Record<string, unknown> };
    if (!row?.result_json || typeof row.result_json !== 'object') return null;
    return { tenantId: row.tenant_id ?? null, resultJson: row.result_json };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// v3.0.0 Recovery Power Persistence Helpers (strictly existing 14 tables)
// ---------------------------------------------------------------------------

export interface DedupeCacheHit {
  hit: boolean;
  table: 'ingest_events' | 'compliance_passports' | null;
  record_id?: string;
  sha256?: string;
  created_at?: string;
  status?: string;
  cached_preview?: Record<string, unknown>;
}

/**
 * Checks same-tenant `ingest_events` and `compliance_passports` for an existing
 * SHA-256 content hash. Degrades honestly to `{ hit: false, table: null }` if DB is unbound/unreachable.
 */
export async function findDedupeByContentHash(
  env: LedgerEnv | undefined,
  contentSha256: string,
  tenantId?: string | null
): Promise<DedupeCacheHit> {
  const bound = getBoundEnv(env);
  const cleanHash = typeof contentSha256 === 'string' ? contentSha256.trim().toLowerCase() : '';
  if (!bound || !/^[0-9a-f]{64}$/.test(cleanHash)) {
    return { hit: false, table: null };
  }
  const cleanTenant = typeof tenantId === 'string' ? tenantId.trim().toLowerCase() : '';
  const hasValidTenantUuid = UUID_PATTERN.test(cleanTenant);

  try {
    const ingestParams = new URLSearchParams({
      content_sha256: `eq.${cleanHash}`,
      select: 'id,status,sanitized_preview,created_at',
      order: 'created_at.desc',
      limit: '1',
    });
    if (hasValidTenantUuid) {
      ingestParams.set('tenant_id', `eq.${cleanTenant}`);
    }
    const res = await fetch(`${bound.baseUrl}/rest/v1/ingest_events?${ingestParams.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (res.ok) {
      const rows = await tryParseJson(res);
      if (Array.isArray(rows) && rows.length > 0) {
        const row = rows[0] as {
          id?: string;
          status?: string;
          sanitized_preview?: Record<string, unknown>;
          created_at?: string;
        };
        return {
          hit: true,
          table: 'ingest_events',
          record_id: row.id,
          sha256: cleanHash,
          created_at: row.created_at,
          status: row.status,
          cached_preview:
            row.sanitized_preview && typeof row.sanitized_preview === 'object'
              ? row.sanitized_preview
              : undefined,
        };
      }
    }
  } catch {
    // Degrade gracefully without failing the extraction path.
  }

  try {
    const cpParams = new URLSearchParams({
      sha256_manifest: `eq.${cleanHash}`,
      select: 'id,status,manifest_payload,created_at',
      order: 'created_at.desc',
      limit: '1',
    });
    if (hasValidTenantUuid) {
      cpParams.set('tenant_id', `eq.${cleanTenant}`);
    }
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports?${cpParams.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (res.ok) {
      const rows = await tryParseJson(res);
      if (Array.isArray(rows) && rows.length > 0) {
        const row = rows[0] as {
          id?: string;
          status?: string;
          manifest_payload?: Record<string, unknown>;
          created_at?: string;
        };
        return {
          hit: true,
          table: 'compliance_passports',
          record_id: row.id,
          sha256: cleanHash,
          created_at: row.created_at,
          status: row.status,
          cached_preview:
            row.manifest_payload && typeof row.manifest_payload === 'object'
              ? row.manifest_payload
              : undefined,
        };
      }
    }
  } catch {
    // Degrade gracefully.
  }

  return { hit: false, table: null };
}

/**
 * Persists a sanitized ingest event row to `public.ingest_events`.
 */
export async function persistIngestEvent(
  env: LedgerEnv | undefined,
  params: {
    tenantId?: string | null;
    source: string;
    idempotencyKey?: string | null;
    contentSha256: string;
    contentType: string;
    byteLength: number;
    injectionBlocked: boolean;
    redactedCount: number;
    status: string;
    sanitizedPreview: Record<string, unknown>;
    createdAt?: string;
  }
): Promise<GenericPersistResult & { id?: string }> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'ingest_events', reason: 'env_not_bound' };
  }
  const body = {
    ...tenantFieldIfUuid(params.tenantId),
    source: params.source.slice(0, 64),
    ...(params.idempotencyKey ? { idempotency_key: params.idempotencyKey.slice(0, 200) } : {}),
    content_sha256: params.contentSha256,
    content_type: params.contentType.slice(0, 120),
    byte_length: Math.max(0, Math.trunc(params.byteLength)),
    injection_blocked: params.injectionBlocked,
    redacted_count: Math.max(0, Math.trunc(params.redactedCount)),
    status: params.status.slice(0, 40),
    sanitized_preview: params.sanitizedPreview,
    created_at: params.createdAt ?? new Date().toISOString(),
  };
  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/ingest_events`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'ingest_events',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    const parsed = await tryParseJson(res);
    return {
      persisted: true,
      table: 'ingest_events',
      http_status: res.status,
      id: extractInsertedId(parsed),
    };
  } catch (err) {
    return {
      persisted: false,
      table: 'ingest_events',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Best-effort persistence of zero-PII defect fingerprints into `public.defect_fingerprints`.
 */
export async function persistDefectFingerprints(
  env: LedgerEnv | undefined,
  items: ReadonlyArray<{
    tenantId?: string | null;
    fingerprintHash: string;
    packId: string;
    ruleId: string;
    carrierHash?: string | null;
    severity: string;
    scope?: string;
    metadata?: Record<string, unknown>;
    timestamp?: string;
  }>
): Promise<GenericPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'defect_fingerprints', reason: 'env_not_bound' };
  }
  if (items.length === 0) {
    return { persisted: true, table: 'defect_fingerprints' };
  }
  const nowIso = new Date().toISOString();
  const rows = items.slice(0, 50).map((it) => ({
    ...tenantFieldIfUuid(it.tenantId),
    fingerprint_hash: it.fingerprintHash,
    pack_id: it.packId,
    rule_id: it.ruleId,
    carrier_hash: it.carrierHash ?? null,
    severity: it.severity,
    occurrence_count: 1,
    scope: it.scope ?? 'persisted-tenant',
    metadata: it.metadata ?? {},
    first_seen_at: it.timestamp ?? nowIso,
    last_seen_at: it.timestamp ?? nowIso,
    created_at: it.timestamp ?? nowIso,
  }));
  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/defect_fingerprints`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(rows),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'defect_fingerprints',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    return { persisted: true, table: 'defect_fingerprints', http_status: res.status };
  } catch (err) {
    return {
      persisted: false,
      table: 'defect_fingerprints',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

export interface CompliancePassportCaseRow {
  id: string;
  tenant_id: string | null;
  invoice_number: string;
  doc_type: string;
  status: ComplianceStatus;
  penalty_exposure_aed: number;
  cpu_ms: number;
  source: ComplianceSource;
  sha256_manifest: string;
  manifest_payload: Record<string, unknown>;
  created_at: string;
}

const CASE_SELECT_COLS =
  'id,tenant_id,invoice_number,doc_type,status,penalty_exposure_aed,cpu_ms,source,sha256_manifest,manifest_payload,created_at';

/**
 * Inserts a typed recovery case into `public.compliance_passports`.
 * Strictly enforces: `penalty_exposure_aed` is 0 for non-AED currencies (NEVER stores USD in AED column).
 */
export async function persistCaseRecord(
  env: LedgerEnv | undefined,
  params: {
    rowUuid?: string;
    tenantId?: string | null;
    invoiceNumber: string;
    docType: string;
    status: ComplianceStatus;
    source: ComplianceSource;
    currency: string;
    exposureAmount: number;
    cpuMs: number;
    sha256Manifest: string;
    manifestPayload: Record<string, unknown>;
    createdAt?: string;
  }
): Promise<LedgerPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'compliance_passports', reason: 'env_not_bound' };
  }
  const currencyUpper = (params.currency || 'USD').toUpperCase();
  const safeExposure = Number.isFinite(params.exposureAmount) && params.exposureAmount > 0
    ? Math.round(params.exposureAmount * 100) / 100
    : 0;
  // NEVER store USD inside penalty_exposure_aed!
  const penaltyExposureAed = currencyUpper === 'AED' ? safeExposure : 0;

  const body: Record<string, unknown> = {
    ...(params.rowUuid && UUID_PATTERN.test(params.rowUuid) ? { id: params.rowUuid.toLowerCase() } : {}),
    ...tenantFieldIfUuid(params.tenantId),
    invoice_number: params.invoiceNumber,
    doc_type: params.docType,
    status: params.status,
    source: params.source,
    penalty_exposure_aed: penaltyExposureAed,
    cpu_ms: params.cpuMs,
    sha256_manifest: params.sha256Manifest,
    manifest_payload: {
      ...params.manifestPayload,
      currency: currencyUpper,
      exposure_amount: safeExposure,
    },
    created_at: params.createdAt ?? new Date().toISOString(),
  };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'compliance_passports',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    const parsed = await tryParseJson(res);
    return {
      persisted: true,
      table: 'compliance_passports',
      http_status: res.status,
      id: extractInsertedId(parsed),
    };
  } catch (err) {
    return {
      persisted: false,
      table: 'compliance_passports',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Lists recent rows from `public.compliance_passports` for the Cases Portfolio API.
 */
export async function listCaseRowsFromSupabase(
  env: LedgerEnv | undefined,
  options: { tenantId?: string | null; limit?: number } = {}
): Promise<{
  ok: boolean;
  persisted: boolean;
  rows: CompliancePassportCaseRow[];
  reason?: LedgerReason;
  error?: string;
}> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { ok: true, persisted: false, rows: [], reason: 'env_not_bound' };
  }
  const params = new URLSearchParams({
    select: CASE_SELECT_COLS,
    order: 'created_at.desc',
    limit: String(Math.min(200, Math.max(1, Math.trunc(options.limit ?? 200)))),
  });
  const tenantRaw = options.tenantId?.trim();
  if (tenantRaw && SAFE_ID_PATTERN.test(tenantRaw)) {
    params.set('tenant_id', `eq.${tenantRaw}`);
  }
  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        ok: false,
        persisted: false,
        rows: [],
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    const parsed = await tryParseJson(res);
    const rows = Array.isArray(parsed) ? (parsed as CompliancePassportCaseRow[]) : [];
    return { ok: true, persisted: true, rows };
  } catch (err) {
    return {
      ok: false,
      persisted: false,
      rows: [],
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Fetches a single case row from `public.compliance_passports` by row UUID,
 * `manifest_payload->>case_id`, or `manifest_payload->>runId`.
 */
export async function fetchCaseRowById(
  env: LedgerEnv | undefined,
  caseId: string
): Promise<CompliancePassportCaseRow | null> {
  const bound = getBoundEnv(env);
  const trimmed = typeof caseId === 'string' ? caseId.trim() : '';
  if (!bound || !trimmed || !SAFE_ID_PATTERN.test(trimmed)) return null;

  const queries: Array<URLSearchParams> = [];
  if (UUID_PATTERN.test(trimmed)) {
    queries.push(
      new URLSearchParams({
        id: `eq.${trimmed.toLowerCase()}`,
        select: CASE_SELECT_COLS,
        limit: '1',
      })
    );
  }
  queries.push(
    new URLSearchParams({
      'manifest_payload->>case_id': `eq.${trimmed}`,
      select: CASE_SELECT_COLS,
      order: 'created_at.desc',
      limit: '1',
    })
  );
  queries.push(
    new URLSearchParams({
      'manifest_payload->>runId': `eq.${trimmed}`,
      select: CASE_SELECT_COLS,
      order: 'created_at.desc',
      limit: '1',
    })
  );

  for (const params of queries) {
    try {
      const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports?${params.toString()}`, {
        method: 'GET',
        headers: buildSupabaseHeaders(bound.apiKey),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const rows = await tryParseJson(res);
      if (Array.isArray(rows) && rows.length > 0) {
        return rows[0] as CompliancePassportCaseRow;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Updates `manifest_payload` on an existing `public.compliance_passports` row by UUID.
 */
export async function patchCaseManifestInSupabase(
  env: LedgerEnv | undefined,
  rowUuid: string,
  manifestPayload: Record<string, unknown>
): Promise<LedgerPersistResult> {
  const bound = getBoundEnv(env);
  if (!bound) {
    return { persisted: false, table: 'compliance_passports', reason: 'env_not_bound' };
  }
  if (!UUID_PATTERN.test(rowUuid)) {
    return {
      persisted: false,
      table: 'compliance_passports',
      reason: 'invalid_decision',
      error: 'Row id must be a valid UUID',
    };
  }
  const params = new URLSearchParams({
    id: `eq.${rowUuid.toLowerCase()}`,
  });
  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/compliance_passports?${params.toString()}`, {
      method: 'PATCH',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify({ manifest_payload: manifestPayload }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table: 'compliance_passports',
        http_status: res.status,
        reason: 'http_error',
        error: await readSafeHttpError(res, bound.apiKey),
      };
    }
    return {
      persisted: true,
      table: 'compliance_passports',
      http_status: res.status,
      id: rowUuid.toLowerCase(),
    };
  } catch (err) {
    return {
      persisted: false,
      table: 'compliance_passports',
      reason: 'network_error',
      error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Fetches hash-chained events from `public.run_events` for a run handle.
 */
export async function fetchRunEventsByRunId(
  env: LedgerEnv | undefined,
  runId: string
): Promise<Array<Record<string, unknown>>> {
  const bound = getBoundEnv(env);
  const trimmed = typeof runId === 'string' ? runId.trim() : '';
  if (!bound || !trimmed || !SAFE_ID_PATTERN.test(trimmed)) return [];
  try {
    const runUuid = await toStorageUuid(trimmed);
    const params = new URLSearchParams({
      run_id: `eq.${runUuid}`,
      select: 'seq,stage,payload_sha256,prev_hash,event_hash,policy_version,created_at',
      order: 'seq.asc',
      limit: '100',
    });
    const res = await fetch(`${bound.baseUrl}/rest/v1/run_events?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const parsed = await tryParseJson(res);
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}

/**
 * Fetches linked `public.human_approvals` records by manifest hash.
 */
export async function fetchApprovalsByManifestHash(
  env: LedgerEnv | undefined,
  sha256Manifest: string
): Promise<Array<Record<string, unknown>>> {
  const bound = getBoundEnv(env);
  const cleanHash = typeof sha256Manifest === 'string' ? sha256Manifest.trim().toLowerCase() : '';
  if (!bound || !/^[0-9a-f]{64}$/.test(cleanHash)) return [];
  try {
    const params = new URLSearchParams({
      sha256_manifest: `eq.${cleanHash}`,
      select: 'id,status,min_confidence,threshold,reason,decision_note,decided_by,decided_at,created_at',
      order: 'created_at.desc',
      limit: '20',
    });
    const res = await fetch(`${bound.baseUrl}/rest/v1/human_approvals?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const parsed = await tryParseJson(res);
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}
