/**
 * Bounded Autonomous ReAct Orchestrator (`apps/worker/src/agent/v4Orchestrator.ts`).
 *
 * Implements:
 *   Goal -> Plan -> Tool Use -> Hunt Missing Evidence -> Self-Verify ->
 *   Exact-Effect Action Gate -> Merkle Seal
 *
 * Guarantees:
 * - maxSteps <= 10
 * - CaMeL dual-LLM isolation (`quarantineParseArtifact` -> typed JSON -> `planner.ts`)
 * - Composite confidence C = 0.40*C_vision + 0.30*C_schema + 0.30*C_rule
 * - Taint-guarded memory commit (`verifierMemory.ts`)
 * - Exact-Effect Approval Token binding (`actionGate.ts`)
 * - Live structured `agentTrace[]`
 */

import {
  buildRetailDisputeArtifacts,
  evaluateRetailDeductions,
  type RetailDeductionAuditResult,
  type RetailDeductionBundle,
  type RetailDisputeArtifacts,
} from '../../../../packages/core/src/rules/retailDeductions';
import {
  buildAgenticDisputeArtifacts,
  evaluateAgenticDispute,
  type AgenticDisputeArtifacts,
  type AgenticDisputeAuditResult,
  type AgenticDisputeCase,
} from '../../../../packages/core/src/rules/agenticDisputes';
import {
  quarantineParseArtifact,
  type InjectionTelemetry,
  type ProvenanceTaintTag,
} from '../sandbox/quarantineParser';
import { planNextAutonomousStep, type RecoveryLane } from './planner';
import {
  computeCompositeConfidence,
  huntMissingEvidence,
  type CompositeConfidenceBreakdown,
  type EvidenceSourceArtifact,
} from './evidenceCollector';
import { commitVerifiedMemory, type VerifiedMemoryWriteResult } from './verifierMemory';
import { issueExactEffectToken, type ExactEffectToken } from '../gateway/actionGate';

export const V4_MAX_REACT_STEPS = 10 as const;

export interface AgentTraceStep {
  step: number;
  goal: string;
  action_taken: string;
  tool_called: string;
  confidence_before: number;
  confidence_after: number;
  taint_status: 'UNTRUSTED_EXTERNAL' | 'TRUSTED_SYSTEM' | 'GATE03_VERIFIED';
  ms: number;
}

export interface V4AutonomousRunInput {
  caseId: string;
  tenantId?: string;
  laneHint?: RecoveryLane;
  origin?: string;
  rawBundle: Record<string, unknown>;
  availableEvidence?: EvidenceSourceArtifact[];
  visionConfidence?: number;
  schemaConfidence?: number;
  actionGateSecret?: string;
  tokenTtlSeconds?: number;
  maxSteps?: number;
  timestamp?: string;
}

export interface V4AutonomousRunResult {
  caseId: string;
  lane: RecoveryLane;
  state: 'HALTED_APPROVAL' | 'NEED_EVIDENCE' | 'SEALED';
  verdict: string;
  recoverableUsd: number;
  estimatedContingencyFeeUsd: number;
  confidence: CompositeConfidenceBreakdown;
  injectionTelemetry: InjectionTelemetry;
  taint: ProvenanceTaintTag;
  memoryWrite: VerifiedMemoryWriteResult;
  exactEffectToken: ExactEffectToken | null;
  retailAudit: RetailDeductionAuditResult | null;
  retailArtifacts: RetailDisputeArtifacts | null;
  agenticAudit: AgenticDisputeAuditResult | null;
  agenticArtifacts: AgenticDisputeArtifacts | null;
  merkleRoot: string | null;
  agentTrace: AgentTraceStep[];
  stepsExecuted: number;
  elapsedMs: number;
  disclaimer: string;
}

const V4_DISCLAIMER =
  'Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.';

export async function runV4AutonomousAgent(
  input: V4AutonomousRunInput
): Promise<V4AutonomousRunResult> {
  const startAll = performance.now();
  const maxSteps = Math.min(V4_MAX_REACT_STEPS, Math.max(1, input.maxSteps ?? V4_MAX_REACT_STEPS));
  const tenantId = input.tenantId ?? '00000000-0000-4000-8000-000000000001';
  const nowIso = input.timestamp ?? new Date().toISOString();
  const agentTrace: AgentTraceStep[] = [];
  let stepNum = 0;

  const pushTrace = (entry: Omit<AgentTraceStep, 'step'>) => {
    if (agentTrace.length < maxSteps) {
      stepNum += 1;
      agentTrace.push({ step: stepNum, ...entry });
    }
  };

  // Step 1: CaMeL Quarantined Parse (zero tools, zero egress, zero memory writes)
  const s1Start = performance.now();
  const hasRetail = Array.isArray(input.rawBundle.lines) || Boolean(input.rawBundle.otif);
  const hasMandate = Boolean(input.rawBundle.mandate) || Boolean(input.rawBundle.ratioSnapshot);
  const quarantined = await quarantineParseArtifact<Record<string, unknown>>({
    documentId: input.caseId,
    docType: hasMandate ? 'AP2_ACP_MANDATE' : hasRetail ? 'REMITTANCE_ADVICE' : 'GENERIC_BUNDLE',
    origin: input.origin ?? 'api_upload',
    rawPayload: input.rawBundle,
    trustLevel: 'UNTRUSTED_EXTERNAL',
    timestamp: nowIso,
  });

  const cVision = typeof input.visionConfidence === 'number' ? input.visionConfidence : 0.94;
  const cSchema = typeof input.schemaConfidence === 'number' ? input.schemaConfidence : 0.95;
  let currentConf = computeCompositeConfidence({
    cVision,
    cSchema,
    cRule: hasRetail || hasMandate ? 0.9 : 0.72,
  });

  pushTrace({
    goal: 'Isolate untrusted input via CaMeL dual-LLM quarantine',
    action_taken: quarantined.injectionTelemetry.blocked
      ? `Stripped ${quarantined.injectionTelemetry.total_stripped} injection/obfuscation payload(s)`
      : 'Canonicalized bundle cleanly with zero injections detected',
    tool_called: 'quarantineParseArtifact',
    confidence_before: 0,
    confidence_after: currentConf.composite,
    taint_status: 'UNTRUSTED_EXTERNAL',
    ms: Number((performance.now() - s1Start).toFixed(3)),
  });

  // Step 2: Privileged Planner (typed schema only — never observes raw untrusted strings)
  const s2Start = performance.now();
  const missingFields: string[] = [];
  if (hasRetail && Array.isArray(quarantined.sanitizedData.lines)) {
    for (const rawLine of quarantined.sanitizedData.lines) {
      if (rawLine && typeof rawLine === 'object') {
        const line = rawLine as Record<string, unknown>;
        if (!line.hasSignedPod) missingFields.push(`${String(line.sku ?? 'LINE')}:hasSignedPod`);
        if (!line.asnTimestamp) missingFields.push(`${String(line.sku ?? 'LINE')}:asnTimestamp`);
      }
    }
  }
  if (hasMandate && quarantined.sanitizedData.mandate && typeof quarantined.sanitizedData.mandate === 'object') {
    const m = quarantined.sanitizedData.mandate as Record<string, unknown>;
    if (!m.signedCardholderConsent) missingFields.push('signedCardholderConsentSignature');
    if (!m.deliveryProofHash) missingFields.push('deliveryProofHash');
  }

  let recoveryAttemptsUsed = 0;
  let plan = planNextAutonomousStep({
    documentId: input.caseId,
    docType: quarantined.docType,
    laneHint: input.laneHint,
    hasRetailLines: Array.isArray(quarantined.sanitizedData.lines),
    hasOtifMetrics: Boolean(quarantined.sanitizedData.otif),
    hasMandateProof: Boolean(quarantined.sanitizedData.mandate),
    hasVampSnapshot: Boolean(quarantined.sanitizedData.ratioSnapshot),
    hasFmcFields: Boolean(quarantined.sanitizedData.fmcInvoice),
    missingFields,
    compositeConfidence: currentConf.composite,
    injectionBlocked: quarantined.injectionTelemetry.blocked,
    recoveryAttemptsUsed,
  });

  pushTrace({
    goal: plan.goal,
    action_taken: `Classified lane=${plan.lane}, nextTool=${plan.nextTool}`,
    tool_called: 'planNextAutonomousStep',
    confidence_before: currentConf.composite,
    confidence_after: currentConf.composite,
    taint_status: 'TRUSTED_SYSTEM',
    ms: Number((performance.now() - s2Start).toFixed(3)),
  });

  // Step 3: Autonomous Evidence Hunter (up to 3 bounded retries)
  if (plan.nextTool === 'hunt_missing_evidence') {
    const huntStart = performance.now();
    const huntRes = await huntMissingEvidence({
      claimId: input.caseId,
      missingFields,
      initialConfidence: currentConf.composite,
      availableArtifacts: input.availableEvidence,
      maxRetries: 3,
    });
    recoveryAttemptsUsed = huntRes.attemptsUsed;
    const beforeConf = currentConf.composite;
    if (Object.keys(huntRes.recoveredFields).length > 0) {
      // Apply recovered evidence back onto sanitized payload
      if (hasRetail && Array.isArray(quarantined.sanitizedData.lines)) {
        for (const rawLine of quarantined.sanitizedData.lines) {
          if (rawLine && typeof rawLine === 'object') {
            const line = rawLine as Record<string, unknown>;
            const sku = String(line.sku ?? 'LINE');
            if (`${sku}:hasSignedPod` in huntRes.recoveredFields) {
              line.hasSignedPod = Boolean(huntRes.recoveredFields[`${sku}:hasSignedPod`]);
              line.podReceiverStamp = true;
            }
            if (`${sku}:asnTimestamp` in huntRes.recoveredFields) {
              line.asnTimestamp = String(huntRes.recoveredFields[`${sku}:asnTimestamp`]);
            }
          }
        }
      }
      if (hasMandate && quarantined.sanitizedData.mandate && typeof quarantined.sanitizedData.mandate === 'object') {
        const m = quarantined.sanitizedData.mandate as Record<string, unknown>;
        if ('signedCardholderConsentSignature' in huntRes.recoveredFields) {
          m.signedCardholderConsent = true;
          m.cardholderConsentSignature = String(huntRes.recoveredFields.signedCardholderConsentSignature);
        }
        if ('deliveryProofHash' in huntRes.recoveredFields) {
          m.fulfillmentMatched = true;
          m.deliveryProofHash = String(huntRes.recoveredFields.deliveryProofHash);
        }
      }
      currentConf = computeCompositeConfidence({
        cVision,
        cSchema,
        cRule: Math.max(0.9, huntRes.finalConfidence),
      });
    } else {
      currentConf = computeCompositeConfidence({
        cVision,
        cSchema,
        cRule: Math.min(currentConf.cRule, missingFields.length > 0 ? 0.5 : currentConf.cRule),
      });
    }

    pushTrace({
      goal: 'Hunt missing proof artifacts via quarantined re-entry',
      action_taken: `Executed ${huntRes.attemptsUsed} retry attempt(s); recovered ${Object.keys(huntRes.recoveredFields).length} field(s), remaining ${huntRes.remainingMissingFields.length}`,
      tool_called: 'huntMissingEvidence',
      confidence_before: beforeConf,
      confidence_after: currentConf.composite,
      taint_status: 'UNTRUSTED_EXTERNAL',
      ms: Number((performance.now() - huntStart).toFixed(3)),
    });
  }

  // Step 4: Deterministic Zero-LLM Gate 03 Engine
  let retailAudit: RetailDeductionAuditResult | null = null;
  let retailArtifacts: RetailDisputeArtifacts | null = null;
  let agenticAudit: AgenticDisputeAuditResult | null = null;
  let agenticArtifacts: AgenticDisputeArtifacts | null = null;
  let verdict = 'NEED_EVIDENCE';
  let recoverableUsd = 0;
  let estimatedContingencyFeeUsd = 0;
  let bundleJcsSha256: string | null = null;
  let merkleRoot: string | null = null;
  let gate03Passed = false;
  let retailerOrNetwork = 'UNKNOWN';
  let actionType: 'submit_retail_dispute_packet' | 'submit_chargeback_representment' =
    'submit_retail_dispute_packet';

  const g3Start = performance.now();
  if (plan.lane === 'AGENTIC_COMMERCE_DISPUTE' && hasMandate) {
    const disputeCase = quarantined.sanitizedData as unknown as AgenticDisputeCase;
    agenticAudit = evaluateAgenticDispute({
      ...disputeCase,
      claimId: disputeCase.claimId || input.caseId,
    });
    agenticArtifacts = await buildAgenticDisputeArtifacts(disputeCase, agenticAudit, nowIso);
    verdict = agenticAudit.verdict;
    recoverableUsd = agenticAudit.defensibleAmountUsd;
    estimatedContingencyFeeUsd = agenticAudit.estimatedContingencyFeeUsd;
    bundleJcsSha256 = agenticArtifacts.bundleJcsSha256;
    merkleRoot = agenticArtifacts.merkleRoot;
    retailerOrNetwork = agenticAudit.network;
    actionType = 'submit_chargeback_representment';
    currentConf = computeCompositeConfidence({
      cVision,
      cSchema,
      cRule: agenticAudit.ruleScore,
    });
    gate03Passed =
      currentConf.passesGate &&
      (agenticAudit.verdict === 'DEFENSIBLE_WITH_MANDATE_PROOF' ||
        agenticAudit.verdict === 'PREVENT_BEFORE_VAMP_HIT');
    pushTrace({
      goal: 'Evaluate VAMP/GMAP & Visa Core Rule 4.1.23 mandate chain',
      action_taken: `Verdict=${verdict}, defensible=$${recoverableUsd.toFixed(2)}, ruleScore=${agenticAudit.ruleScore}`,
      tool_called: 'evaluateAgenticDispute',
      confidence_before: currentConf.composite,
      confidence_after: currentConf.composite,
      taint_status: 'GATE03_VERIFIED',
      ms: Number((performance.now() - g3Start).toFixed(3)),
    });
  } else if (hasRetail) {
    const bundle = quarantined.sanitizedData as unknown as RetailDeductionBundle;
    retailAudit = evaluateRetailDeductions({
      ...bundle,
      claimId: bundle.claimId || input.caseId,
    });
    retailArtifacts = await buildRetailDisputeArtifacts(bundle, retailAudit, nowIso);
    verdict = retailAudit.verdict;
    recoverableUsd = retailAudit.recoverableUsd;
    estimatedContingencyFeeUsd = retailAudit.estimatedContingencyFeeUsd;
    bundleJcsSha256 = retailArtifacts.bundleJcsSha256;
    merkleRoot = retailArtifacts.merkleRoot;
    retailerOrNetwork = retailAudit.retailer;
    actionType = 'submit_retail_dispute_packet';
    currentConf = computeCompositeConfidence({
      cVision,
      cSchema,
      cRule: retailAudit.ruleScore,
    });
    gate03Passed =
      currentConf.passesGate &&
      (retailAudit.verdict === 'RECOVERABLE_HIGH_CONFIDENCE' ||
        retailAudit.verdict === 'PARTIAL_RECOVERY');
    pushTrace({
      goal: 'Reconcile Retail 1P deductions line-by-line (Zero-LLM Gate 03)',
      action_taken: `Verdict=${verdict}, recoverable=$${recoverableUsd.toFixed(2)}, microFlags=${retailAudit.microDeductionCount}, ruleScore=${retailAudit.ruleScore}`,
      tool_called: 'evaluateRetailDeductions',
      confidence_before: currentConf.composite,
      confidence_after: currentConf.composite,
      taint_status: 'GATE03_VERIFIED',
      ms: Number((performance.now() - g3Start).toFixed(3)),
    });
  } else {
    pushTrace({
      goal: 'Check deterministic engine eligibility',
      action_taken: 'No Retail 1P or Agentic Mandate schema detected; escalating',
      tool_called: 'escalate_need_evidence',
      confidence_before: currentConf.composite,
      confidence_after: currentConf.composite,
      taint_status: 'UNTRUSTED_EXTERNAL',
      ms: Number((performance.now() - g3Start).toFixed(3)),
    });
  }

  // Step 5: Taint-Guarded Self-Verifying Memory Commit
  const memStart = performance.now();
  const memoryWrite = await commitVerifiedMemory({
    caseId: input.caseId,
    tenantId,
    packId: retailAudit?.packId ?? agenticAudit?.packId ?? 'retail-1p-deductions-v4',
    verdict,
    recoverableUsd,
    compositeConfidence: currentConf.composite,
    gate03Passed,
    trustLevel: quarantined.taint.trust_level,
    sourceHash: quarantined.taint.source_hash,
    summary: { lane: plan.lane, verdict, recoverableUsd },
    timestamp: nowIso,
  });
  pushTrace({
    goal: 'Commit verified case pattern to taint-guarded memory',
    action_taken: memoryWrite.committed
      ? `Committed ${memoryWrite.record?.memoryId}`
      : `Blocked memory write: ${memoryWrite.reason}`,
    tool_called: 'commitVerifiedMemory',
    confidence_before: currentConf.composite,
    confidence_after: currentConf.composite,
    taint_status: memoryWrite.committed ? 'GATE03_VERIFIED' : 'UNTRUSTED_EXTERNAL',
    ms: Number((performance.now() - memStart).toFixed(3)),
  });

  // Step 6: Exact-Effect Approval Token Gate (HALTED_APPROVAL)
  let exactEffectToken: ExactEffectToken | null = null;
  let state: V4AutonomousRunResult['state'] = 'NEED_EVIDENCE';
  if (gate03Passed && bundleJcsSha256 && recoverableUsd > 0) {
    const gateStart = performance.now();
    const expiresMs = Date.parse(nowIso) + (input.tokenTtlSeconds ?? 900) * 1000;
    exactEffectToken = await issueExactEffectToken(
      {
        action_type: actionType,
        retailer_or_network: retailerOrNetwork,
        claim_id: input.caseId,
        recoverable_usd: recoverableUsd,
        bundle_jcs_sha256: bundleJcsSha256,
        policy_revision: '4.0.0',
        expires_at: new Date(expiresMs).toISOString(),
      },
      input.actionGateSecret
    );
    state = 'HALTED_APPROVAL';
    pushTrace({
      goal: 'Bind Exact-Effect Approval Token before privileged submission',
      action_taken: `Issued ${exactEffectToken.tokenId} (HALTED_APPROVAL; 1-byte drift abort active)`,
      tool_called: 'issueExactEffectToken',
      confidence_before: currentConf.composite,
      confidence_after: currentConf.composite,
      taint_status: 'TRUSTED_SYSTEM',
      ms: Number((performance.now() - gateStart).toFixed(3)),
    });
  }

  return {
    caseId: input.caseId,
    lane: plan.lane,
    state,
    verdict,
    recoverableUsd,
    estimatedContingencyFeeUsd,
    confidence: currentConf,
    injectionTelemetry: quarantined.injectionTelemetry,
    taint: quarantined.taint,
    memoryWrite,
    exactEffectToken,
    retailAudit,
    retailArtifacts,
    agenticAudit,
    agenticArtifacts,
    merkleRoot,
    agentTrace,
    stepsExecuted: agentTrace.length,
    elapsedMs: Number((performance.now() - startAll).toFixed(3)),
    disclaimer: V4_DISCLAIMER,
  };
}
