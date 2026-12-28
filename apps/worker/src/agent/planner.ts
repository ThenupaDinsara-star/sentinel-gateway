/**
 * Privileged Planner (`apps/worker/src/agent/planner.ts`).
 *
 * CaMeL invariant: NEVER observes raw untrusted document text.
 * Plans strictly over typed, quarantined JSON schemas and provenance metadata.
 */

import type { ArtifactDocType } from '../sandbox/quarantineParser';

export type RecoveryLane =
  | 'RETAIL_1P_DEDUCTION'
  | 'AGENTIC_COMMERCE_DISPUTE'
  | 'FMC_541_TRADE';

export interface StructuredPlanInput {
  documentId: string;
  docType: ArtifactDocType;
  laneHint?: RecoveryLane;
  hasRetailLines: boolean;
  hasOtifMetrics: boolean;
  hasMandateProof: boolean;
  hasVampSnapshot: boolean;
  hasFmcFields: boolean;
  missingFields: string[];
  compositeConfidence: number;
  injectionBlocked: boolean;
  recoveryAttemptsUsed: number;
}

export interface PlannerStepDecision {
  nextTool:
    | 'classify_recovery_lane'
    | 'hunt_missing_evidence'
    | 'run_retail_deduction_engine'
    | 'run_agentic_dispute_engine'
    | 'run_fmc541_engine'
    | 'commit_verified_memory'
    | 'halt_for_exact_effect_approval'
    | 'escalate_need_evidence';
  lane: RecoveryLane;
  goal: string;
  reason: string;
}

export function classifyRecoveryLane(input: Pick<
  StructuredPlanInput,
  'laneHint' | 'hasRetailLines' | 'hasOtifMetrics' | 'hasMandateProof' | 'hasVampSnapshot' | 'hasFmcFields'
>): RecoveryLane {
  if (input.laneHint) return input.laneHint;
  if (input.hasMandateProof || input.hasVampSnapshot) return 'AGENTIC_COMMERCE_DISPUTE';
  if (input.hasRetailLines || input.hasOtifMetrics) return 'RETAIL_1P_DEDUCTION';
  if (input.hasFmcFields) return 'FMC_541_TRADE';
  return 'RETAIL_1P_DEDUCTION';
}

export function planNextAutonomousStep(input: StructuredPlanInput): PlannerStepDecision {
  const lane = classifyRecoveryLane(input);

  // If proof gaps or low confidence remain and retry budget (< 3) is available, hunt evidence.
  if (
    (input.missingFields.length > 0 || input.compositeConfidence < 0.88) &&
    input.recoveryAttemptsUsed < 3
  ) {
    return {
      nextTool: 'hunt_missing_evidence',
      lane,
      goal: 'Recover missing proof artifacts to reach C >= 0.88',
      reason: `Confidence=${input.compositeConfidence.toFixed(3)}, missing=${input.missingFields.length}, retry=${input.recoveryAttemptsUsed + 1}/3.`,
    };
  }

  // After retries exhausted, if still below threshold or missing required proof -> escalate.
  if (input.compositeConfidence < 0.88) {
    return {
      nextTool: 'escalate_need_evidence',
      lane,
      goal: 'Fail closed and escalate to human review',
      reason: `Composite confidence ${input.compositeConfidence.toFixed(3)} < 0.88 after ${input.recoveryAttemptsUsed} hunter retries.`,
    };
  }

  if (lane === 'AGENTIC_COMMERCE_DISPUTE') {
    return {
      nextTool: 'run_agentic_dispute_engine',
      lane,
      goal: 'Execute Zero-LLM Gate 03 VAMP/GMAP & Visa 4.1.23 mandate verification',
      reason: 'Structured schema contains mandate/VAMP snapshot with sufficient confidence.',
    };
  }

  if (lane === 'FMC_541_TRADE') {
    return {
      nextTool: 'run_fmc541_engine',
      lane,
      goal: 'Execute Zero-LLM Gate 03 FMC 46 CFR Part 541 check',
      reason: 'Structured schema classified as maritime detention/demurrage.',
    };
  }

  return {
    nextTool: 'run_retail_deduction_engine',
    lane,
    goal: 'Execute Zero-LLM Gate 03 Retail 1P line-by-line deduction reconciliation',
    reason: 'Structured schema contains Retail 1P deduction lines/OTIF metrics.',
  };
}
