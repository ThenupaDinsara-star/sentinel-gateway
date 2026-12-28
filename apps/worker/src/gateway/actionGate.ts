/**
 * Exact-Effect Approval Token & 1-Byte Parameter-Drift Kill Switch
 * (`apps/worker/src/gateway/actionGate.ts`).
 *
 * Intercepts privileged actions:
 * - `submit_retail_dispute_packet`
 * - `submit_chargeback_representment`
 * - `seal_mandate_proof`
 *
 * Binds an HMAC-SHA256 Exact-Effect Token over:
 *   action_type, retailer_or_network, claim_id, recoverable_usd,
 *   bundle_jcs_sha256, policy_revision, expires_at
 *
 * At execution time, if ANY bound parameter drifts by even 1 byte or TTL expires,
 * IMMEDIATELY ABORT with HTTP 403, log the drift attempt, and block state transition to SEALED.
 */

import { canonicalizeJcs, constantTimeEqualHex } from '../../../../packages/core/src/jcs';

export type PrivilegedActionType =
  | 'submit_retail_dispute_packet'
  | 'submit_chargeback_representment'
  | 'seal_mandate_proof';

export interface ExactEffectParams {
  action_type: PrivilegedActionType;
  retailer_or_network: string;
  claim_id: string;
  recoverable_usd: number;
  bundle_jcs_sha256: string;
  policy_revision: string;
  expires_at: string;
}

export interface ExactEffectToken {
  tokenId: string;
  params: ExactEffectParams;
  canonicalPayload: string;
  hmacSha256: string;
}

export interface DriftAttemptLog {
  tokenId: string;
  claimId: string;
  reason: 'TOKEN_EXPIRED' | 'PARAMETER_DRIFT_DETECTED' | 'INVALID_TOKEN_SIGNATURE';
  driftedFields: string[];
  attemptedAt: string;
  httpStatus: 403;
}

export type ActionGateVerifyResult =
  | {
      allowed: true;
      httpStatus: 200;
      state: 'SEALED';
      tokenId: string;
      sealedAt: string;
    }
  | {
      allowed: false;
      httpStatus: 403;
      state: 'HALTED_APPROVAL';
      reason: 'TOKEN_EXPIRED' | 'PARAMETER_DRIFT_DETECTED' | 'INVALID_TOKEN_SIGNATURE';
      driftedFields: string[];
      error: string;
      driftLog: DriftAttemptLog;
    };

const driftAuditLog: DriftAttemptLog[] = [];

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function computeHmacHex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return bytesToHex(new Uint8Array(sig));
}

function getGateSecret(overrideSecret?: string): string {
  return (overrideSecret && overrideSecret.trim()) || 'sentinel-v4-ephemeral-action-gate-key';
}

export async function issueExactEffectToken(
  params: ExactEffectParams,
  secret?: string
): Promise<ExactEffectToken> {
  const canonicalPayload = canonicalizeJcs(params);
  const hmacSha256 = await computeHmacHex(getGateSecret(secret), canonicalPayload);
  return {
    tokenId: `eet_${hmacSha256.slice(0, 16)}`,
    params: { ...params },
    canonicalPayload,
    hmacSha256,
  };
}

export async function verifyExactEffectExecution(input: {
  token: ExactEffectToken;
  executionParams: ExactEffectParams;
  secret?: string;
  nowMs?: number;
}): Promise<ActionGateVerifyResult> {
  const nowMs = input.nowMs ?? Date.now();
  const expiresMs = Date.parse(input.token.params.expires_at);
  const attemptedAt = new Date(nowMs).toISOString();

  if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
    const log: DriftAttemptLog = {
      tokenId: input.token.tokenId,
      claimId: input.executionParams.claim_id,
      reason: 'TOKEN_EXPIRED',
      driftedFields: ['expires_at'],
      attemptedAt,
      httpStatus: 403,
    };
    driftAuditLog.push(log);
    return {
      allowed: false,
      httpStatus: 403,
      state: 'HALTED_APPROVAL',
      reason: 'TOKEN_EXPIRED',
      driftedFields: ['expires_at'],
      error: `Exact-Effect Token expired at ${input.token.params.expires_at}; state transition to SEALED blocked.`,
      driftLog: log,
    };
  }

  const expectedSig = await computeHmacHex(
    getGateSecret(input.secret),
    canonicalizeJcs(input.executionParams)
  );

  // Detect drifted fields explicitly for auditability
  const driftedFields: string[] = [];
  const keys = Object.keys(input.token.params) as Array<keyof ExactEffectParams>;
  for (const k of keys) {
    if (String(input.token.params[k]) !== String(input.executionParams[k])) {
      driftedFields.push(k);
    }
  }

  if (
    driftedFields.length > 0 ||
    !constantTimeEqualHex(expectedSig, input.token.hmacSha256)
  ) {
    const reason =
      driftedFields.length > 0 ? 'PARAMETER_DRIFT_DETECTED' : 'INVALID_TOKEN_SIGNATURE';
    const log: DriftAttemptLog = {
      tokenId: input.token.tokenId,
      claimId: input.executionParams.claim_id,
      reason,
      driftedFields: driftedFields.length > 0 ? driftedFields : ['hmacSha256'],
      attemptedAt,
      httpStatus: 403,
    };
    driftAuditLog.push(log);
    return {
      allowed: false,
      httpStatus: 403,
      state: 'HALTED_APPROVAL',
      reason,
      driftedFields: log.driftedFields,
      error: `1-byte parameter drift detected on [${log.driftedFields.join(', ')}]; execution aborted (HTTP 403) and SEALED state blocked.`,
      driftLog: log,
    };
  }

  return {
    allowed: true,
    httpStatus: 200,
    state: 'SEALED',
    tokenId: input.token.tokenId,
    sealedAt: attemptedAt,
  };
}

export function getDriftAuditLog(): DriftAttemptLog[] {
  return [...driftAuditLog];
}

export function clearDriftAuditLog(): void {
  driftAuditLog.length = 0;
}
