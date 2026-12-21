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
export type ComplianceSource = 'validate' | 'extract' | 'mcp' | 'precheck';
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

  const body = {
    tenant_id: record.tenant_id?.trim() || 'default',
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
