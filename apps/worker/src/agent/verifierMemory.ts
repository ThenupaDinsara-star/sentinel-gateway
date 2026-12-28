/**
 * Taint-Guarded Self-Verifying Memory (`apps/worker/src/agent/verifierMemory.ts`).
 *
 * Security invariant (Memory Poisoning Defense):
 * - Enforces composite confidence C >= 0.88 before commit.
 * - HARD-BLOCKS ANY write to long-term case memory if `trust_level === "UNTRUSTED_EXTERNAL"`
 *   UNLESS the record has passed deterministic Gate 03 validation AND `C >= 0.88`.
 */

import { jcsSha256Hex } from '../../../../packages/core/src/jcs';
import type { TrustLevel } from '../sandbox/quarantineParser';

export interface VerifiedMemoryWriteInput {
  caseId: string;
  tenantId: string;
  packId: string;
  verdict: string;
  recoverableUsd: number;
  compositeConfidence: number;
  gate03Passed: boolean;
  trustLevel: TrustLevel;
  sourceHash: string;
  summary: Record<string, unknown>;
  timestamp?: string;
}

export interface VerifiedMemoryRecord {
  memoryId: string;
  caseId: string;
  tenantId: string;
  packId: string;
  verdict: string;
  recoverableUsd: number;
  compositeConfidence: number;
  gate03Passed: boolean;
  trustLevel: TrustLevel;
  sourceHash: string;
  recordHash: string;
  committedAt: string;
}

export interface VerifiedMemoryWriteResult {
  committed: boolean;
  reason:
    | 'COMMITTED'
    | 'BLOCKED_TAINTED_UNVERIFIED'
    | 'BLOCKED_LOW_CONFIDENCE'
    | 'BLOCKED_GATE03_REQUIRED';
  record?: VerifiedMemoryRecord;
}

const memoryStore = new Map<string, VerifiedMemoryRecord[]>();

export async function commitVerifiedMemory(
  input: VerifiedMemoryWriteInput
): Promise<VerifiedMemoryWriteResult> {
  // Memory poisoning defense: untrusted external data may NEVER write directly without Gate 03 + C >= 0.88
  if (input.trustLevel === 'UNTRUSTED_EXTERNAL' && !input.gate03Passed) {
    return {
      committed: false,
      reason: 'BLOCKED_TAINTED_UNVERIFIED',
    };
  }

  if (!Number.isFinite(input.compositeConfidence) || input.compositeConfidence < 0.88) {
    return {
      committed: false,
      reason: 'BLOCKED_LOW_CONFIDENCE',
    };
  }

  if (!input.gate03Passed) {
    return {
      committed: false,
      reason: 'BLOCKED_GATE03_REQUIRED',
    };
  }

  const committedAt = input.timestamp ?? new Date().toISOString();
  const recordHash = await jcsSha256Hex({
    caseId: input.caseId,
    tenantId: input.tenantId,
    packId: input.packId,
    verdict: input.verdict,
    recoverableUsd: input.recoverableUsd,
    sourceHash: input.sourceHash,
    committedAt,
  });

  const record: VerifiedMemoryRecord = {
    memoryId: `mem_${recordHash.slice(0, 16)}`,
    caseId: input.caseId,
    tenantId: input.tenantId,
    packId: input.packId,
    verdict: input.verdict,
    recoverableUsd: input.recoverableUsd,
    compositeConfidence: input.compositeConfidence,
    gate03Passed: input.gate03Passed,
    trustLevel: input.trustLevel,
    sourceHash: input.sourceHash,
    recordHash,
    committedAt,
  };

  const bucket = memoryStore.get(input.tenantId) ?? [];
  bucket.push(record);
  if (bucket.length > 200) bucket.splice(0, bucket.length - 200);
  memoryStore.set(input.tenantId, bucket);

  return {
    committed: true,
    reason: 'COMMITTED',
    record,
  };
}

export function listVerifiedMemory(tenantId: string): VerifiedMemoryRecord[] {
  return [...(memoryStore.get(tenantId) ?? [])];
}

export function clearVerifiedMemory(tenantId?: string): void {
  if (tenantId) {
    memoryStore.delete(tenantId);
  } else {
    memoryStore.clear();
  }
}
