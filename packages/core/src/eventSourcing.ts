// Immutable hash-chained event sourcing & zero-LLM-cost Shadow Policy Diff replay (pure TS, zero deps).

import type { PolicyEvaluationResult, PolicyFinding } from './ir';
import { constantTimeEqualHex, jcsSha256Hex } from './jcs';

export type RunEventStage =
  | 'INTAKE'
  | 'EVIDENCE_GRAPH_BUILT'
  | 'FIREWALL_CLEAN'
  | 'EXTRACTED'
  | 'COUNTER_VERIFIED'
  | 'SOLVED'
  | 'LOG_COMMITTED'
  | 'HITL_HELD'
  | 'DECIDED';

export const GENESIS_PREV_HASH = '0'.repeat(64);

export interface RunEvent<TData = unknown> {
  seq: number;
  stage: RunEventStage;
  timestamp: string;
  prevHash: string;
  dataHash: string;
  eventHash: string;
  data: TData;
}

export interface ChainVerificationResult {
  valid: boolean;
  length: number;
  headHash: string;
  errors: string[];
  brokenAtSeq?: number;
}

export interface ShadowPolicyDiff {
  addedFindings: PolicyFinding[];
  resolvedFindings: PolicyFinding[];
  verdictChanged: boolean;
  oldVerdict: PolicyEvaluationResult['verdict'];
  newVerdict: PolicyEvaluationResult['verdict'];
  oldExposure: number;
  newExposure: number;
  exposureDelta: number;
  oldIrHash: string;
  newIrHash: string;
  replayedFromSeq: number;
  replayedFromStage: RunEventStage;
  chainVerified: boolean;
  llmCallsUsed: 0;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeEventHash(header: {
  seq: number;
  stage: RunEventStage;
  timestamp: string;
  prevHash: string;
  dataHash: string;
}): Promise<string> {
  return jcsSha256Hex({
    schema: 'sentinel-run-event/v1',
    seq: header.seq,
    stage: header.stage,
    timestamp: header.timestamp,
    prevHash: header.prevHash,
    dataHash: header.dataHash,
  });
}

/**
 * Appends a new immutable hash-chained event to `chain` without mutating the input array.
 */
export async function appendRunEvent<TData = unknown>(
  chain: readonly RunEvent[],
  stage: RunEventStage,
  data: TData,
  timestamp?: string
): Promise<RunEvent[]> {
  const seq = chain.length;
  const prevHash = seq === 0 ? GENESIS_PREV_HASH : chain[seq - 1].eventHash;
  const ts = timestamp ?? new Date().toISOString();
  const dataHash = await jcsSha256Hex(data);
  const eventHash = await computeEventHash({
    seq,
    stage,
    timestamp: ts,
    prevHash,
    dataHash,
  });

  const event: RunEvent<TData> = {
    seq,
    stage,
    timestamp: ts,
    prevHash,
    dataHash,
    eventHash,
    data,
  };

  return [...chain, event];
}

/**
 * Verifies sequence continuity, prevHash linkage, canonical dataHash integrity, and eventHash
 * across the entire event chain. Detects any tampered payload, reordered/missing event, or fork.
 */
export async function verifyEventChain(chain: readonly RunEvent[]): Promise<ChainVerificationResult> {
  if (!Array.isArray(chain)) {
    return {
      valid: false,
      length: 0,
      headHash: GENESIS_PREV_HASH,
      errors: ['Event chain is not an array.'],
      brokenAtSeq: 0,
    };
  }

  if (chain.length === 0) {
    return {
      valid: true,
      length: 0,
      headHash: GENESIS_PREV_HASH,
      errors: [],
    };
  }

  const errors: string[] = [];
  let brokenAtSeq: number | undefined;
  let expectedPrevHash = GENESIS_PREV_HASH;

  for (let i = 0; i < chain.length; i++) {
    const evt = chain[i];
    if (!evt || typeof evt !== 'object') {
      errors.push(`Event at index ${i} is not an object.`);
      if (brokenAtSeq === undefined) brokenAtSeq = i;
      break;
    }
    if (evt.seq !== i) {
      errors.push(`Sequence mismatch at index ${i}: expected seq=${i}, got seq=${String(evt.seq)}.`);
      if (brokenAtSeq === undefined) brokenAtSeq = i;
    }
    if (!constantTimeEqualHex(evt.prevHash, expectedPrevHash)) {
      errors.push(`prevHash mismatch at seq=${i}.`);
      if (brokenAtSeq === undefined) brokenAtSeq = i;
    }

    let recomputedDataHash: string;
    try {
      recomputedDataHash = await jcsSha256Hex(evt.data);
    } catch (err) {
      errors.push(`Failed to canonicalize data at seq=${i}: ${err instanceof Error ? err.message : String(err)}`);
      if (brokenAtSeq === undefined) brokenAtSeq = i;
      break;
    }

    if (!constantTimeEqualHex(evt.dataHash, recomputedDataHash)) {
      errors.push(`dataHash mismatch (tampered payload) at seq=${i}.`);
      if (brokenAtSeq === undefined) brokenAtSeq = i;
    }

    const recomputedEventHash = await computeEventHash({
      seq: evt.seq,
      stage: evt.stage,
      timestamp: evt.timestamp,
      prevHash: evt.prevHash,
      dataHash: recomputedDataHash,
    });

    if (!constantTimeEqualHex(evt.eventHash, recomputedEventHash)) {
      errors.push(`eventHash mismatch at seq=${i}.`);
      if (brokenAtSeq === undefined) brokenAtSeq = i;
    }

    expectedPrevHash = evt.eventHash;
  }

  return {
    valid: errors.length === 0,
    length: chain.length,
    headHash: chain[chain.length - 1]?.eventHash ?? GENESIS_PREV_HASH,
    errors,
    ...(brokenAtSeq !== undefined ? { brokenAtSeq } : {}),
  };
}

function findingKey(f: PolicyFinding): string {
  return [
    f.packId,
    f.ruleId,
    f.clause,
    f.subsection ?? '',
    f.fieldPath ?? '',
  ].join('::');
}

function findReplaySourceEvent(chain: readonly RunEvent[]): RunEvent {
  const priority: RunEventStage[] = ['EXTRACTED', 'FIREWALL_CLEAN', 'INTAKE'];
  for (const stage of priority) {
    for (let i = chain.length - 1; i >= 0; i--) {
      if (chain[i].stage === stage) {
        return chain[i];
      }
    }
  }
  throw new Error('Cannot replay run: event chain contains no EXTRACTED, FIREWALL_CLEAN, or INTAKE event');
}

/**
 * Replays an immutable event chain's captured extraction payload against a new deterministic
 * policy evaluator to produce a zero-LLM-cost Shadow Policy Diff.
 */
export async function replayRunAgainstPolicy(
  chain: readonly RunEvent[],
  oldResult: PolicyEvaluationResult,
  newEvaluator: (payload: unknown) => Promise<PolicyEvaluationResult> | PolicyEvaluationResult
): Promise<ShadowPolicyDiff> {
  const verification = await verifyEventChain(chain);
  if (!verification.valid) {
    throw new Error(
      `Cannot replay tampered event chain (broken at seq=${String(verification.brokenAtSeq)}): ${verification.errors.join('; ')}`
    );
  }

  const sourceEvent = findReplaySourceEvent(chain);
  const newResult = await newEvaluator(sourceEvent.data);

  const oldMap = new Map<string, PolicyFinding>();
  for (const f of oldResult.findings) {
    oldMap.set(findingKey(f), f);
  }
  const newMap = new Map<string, PolicyFinding>();
  for (const f of newResult.findings) {
    newMap.set(findingKey(f), f);
  }

  const addedFindings: PolicyFinding[] = [];
  for (const [k, f] of newMap.entries()) {
    if (!oldMap.has(k)) {
      addedFindings.push(f);
    }
  }

  const resolvedFindings: PolicyFinding[] = [];
  for (const [k, f] of oldMap.entries()) {
    if (!newMap.has(k)) {
      resolvedFindings.push(f);
    }
  }

  return {
    addedFindings,
    resolvedFindings,
    verdictChanged: oldResult.verdict !== newResult.verdict,
    oldVerdict: oldResult.verdict,
    newVerdict: newResult.verdict,
    oldExposure: oldResult.totalExposure,
    newExposure: newResult.totalExposure,
    exposureDelta: roundMoney(newResult.totalExposure - oldResult.totalExposure),
    oldIrHash: oldResult.policyIrHash,
    newIrHash: newResult.policyIrHash,
    replayedFromSeq: sourceEvent.seq,
    replayedFromStage: sourceEvent.stage,
    chainVerified: true,
    llmCallsUsed: 0,
  };
}
