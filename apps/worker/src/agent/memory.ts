/**
 * Tenant-scoped, zero-PII procedural memory for the Sentinel bounded agent.
 *
 * Security invariants:
 * - Strict UUID enforcement on `tenantId` prevents cross-tenant leakage or SQLi-style keys.
 * - Only hashed rule/carrier defect patterns are retained (via `buildDefectFingerprint`).
 * - Raw UAE IBANs, 15-digit UAE TRNs, and email addresses are never stored.
 */

import { auditHashRedactPii } from '../../../../packages/core/src/defenseV2';
import {
  aggregateCarrierPatterns,
  buildDefectFingerprint,
  type CarrierPatternAggregation,
  type DefectFingerprint,
  type PatternScope,
} from '../../../../packages/core/src/patterns';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_ENTRIES_PER_TENANT = 200;
const MAX_TENANTS = 100;

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export interface RecordMemoryPatternInput {
  tenantId: string;
  carrierId?: string;
  carrierName?: string;
  packId: string;
  ruleId: string;
  clause?: string;
  severity?: string;
  scope?: PatternScope;
  outcomeHint?: string;
  timestamp?: string;
  salt?: string;
}

export interface AgentMemoryEntry {
  tenantId: string;
  fingerprint: DefectFingerprint;
  scope: PatternScope;
  outcomeHintSanitized: string;
  recordedAt: string;
}

export interface RecordMemoryResult {
  stored: boolean;
  reason?: 'invalid_tenant_id' | 'pii_detected_in_outcome';
  entry?: AgentMemoryEntry;
}

export interface QueryMemoryOptions {
  packId?: string;
  ruleId?: string;
  limit?: number;
}

const tenantStore = new Map<string, AgentMemoryEntry[]>();

export function isValidTenantUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

function normalizeTenantId(tenantId: string): string {
  return tenantId.trim().toLowerCase();
}

async function sanitizeHint(raw: string | undefined): Promise<{
  sanitized: string;
  hadRawPii: boolean;
}> {
  if (!raw || raw.trim().length === 0) {
    return { sanitized: '', hadRawPii: false };
  }
  const piiRes = await auditHashRedactPii(raw.slice(0, 240));
  const emailRedacted = piiRes.sanitized.replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
  const hadRawPii =
    piiRes.ibanCount > 0 ||
    piiRes.trnCount > 0 ||
    emailRedacted !== piiRes.sanitized;
  return { sanitized: emailRedacted, hadRawPii };
}

/**
 * Records a zero-PII hashed defect pattern scoped strictly to a validated tenant UUID.
 * Raw carrier identifiers are hashed before storage; raw IBAN/TRN/email values are redacted.
 */
export async function recordMemoryPattern(
  input: RecordMemoryPatternInput
): Promise<RecordMemoryResult> {
  if (!isValidTenantUuid(input.tenantId)) {
    return { stored: false, reason: 'invalid_tenant_id' };
  }

  const tenantKey = normalizeTenantId(input.tenantId);
  const scope: PatternScope = input.scope ?? 'current-session';
  const recordedAt = input.timestamp ?? new Date().toISOString();

  // Redact any carrierName/outcomeHint before passing anything onward.
  const carrierCheck = await sanitizeHint(input.carrierName);
  const carrierIdCheck = await sanitizeHint(input.carrierId);
  const hintCheck = await sanitizeHint(input.outcomeHint);

  const fingerprint = await buildDefectFingerprint({
    carrierId: carrierIdCheck.hadRawPii ? undefined : input.carrierId,
    carrierName: carrierCheck.hadRawPii ? 'redacted-carrier' : input.carrierName,
    packId: input.packId,
    ruleId: input.ruleId,
    clause: input.clause,
    severity: input.severity,
    timestamp: recordedAt,
    salt: input.salt ?? `sentinel-tenant:${tenantKey}`,
  });

  const entry: AgentMemoryEntry = {
    tenantId: tenantKey,
    fingerprint,
    scope,
    outcomeHintSanitized: hintCheck.sanitized,
    recordedAt,
  };

  let bucket = tenantStore.get(tenantKey);
  if (!bucket) {
    if (tenantStore.size >= MAX_TENANTS) {
      const oldestKey = tenantStore.keys().next().value;
      if (oldestKey !== undefined) {
        tenantStore.delete(oldestKey);
      }
    }
    bucket = [];
    tenantStore.set(tenantKey, bucket);
  }

  bucket.push(entry);
  if (bucket.length > MAX_ENTRIES_PER_TENANT) {
    bucket.splice(0, bucket.length - MAX_ENTRIES_PER_TENANT);
  }

  return { stored: true, entry };
}

/**
 * Queries hashed patterns strictly within a single validated tenant UUID.
 * Returns an empty array for invalid UUIDs so cross-tenant reads never occur.
 */
export function queryMemoryPatterns(
  tenantId: string,
  opts: QueryMemoryOptions = {}
): AgentMemoryEntry[] {
  if (!isValidTenantUuid(tenantId)) {
    return [];
  }
  const bucket = tenantStore.get(normalizeTenantId(tenantId));
  if (!bucket || bucket.length === 0) {
    return [];
  }
  const packFilter = opts.packId?.trim().toLowerCase();
  const ruleFilter = opts.ruleId?.trim().toUpperCase();
  const limit =
    typeof opts.limit === 'number' && Number.isFinite(opts.limit) && opts.limit > 0
      ? Math.min(Math.floor(opts.limit), MAX_ENTRIES_PER_TENANT)
      : 50;

  const filtered = bucket.filter((item) => {
    if (packFilter && item.fingerprint.packId !== packFilter) return false;
    if (ruleFilter && item.fingerprint.ruleId.toUpperCase() !== ruleFilter) return false;
    return true;
  });

  return filtered.slice(-limit);
}

/**
 * Aggregates zero-PII carrier defect patterns for a validated tenant UUID.
 */
export function aggregateTenantMemory(
  tenantId: string,
  scope: PatternScope = 'current-session'
): CarrierPatternAggregation {
  const entries = queryMemoryPatterns(tenantId, { limit: MAX_ENTRIES_PER_TENANT });
  return aggregateCarrierPatterns(
    entries.map((e) => e.fingerprint),
    scope
  );
}

/**
 * Clears procedural memory for a single validated tenant UUID.
 */
export function clearTenantMemory(tenantId: string): boolean {
  if (!isValidTenantUuid(tenantId)) {
    return false;
  }
  return tenantStore.delete(normalizeTenantId(tenantId));
}
