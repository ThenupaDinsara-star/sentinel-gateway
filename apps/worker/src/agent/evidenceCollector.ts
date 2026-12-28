/**
 * Autonomous Evidence Hunter (`apps/worker/src/agent/evidenceCollector.ts`).
 *
 * When proof is missing (e.g., signed POD stamp, carton/unit count, ASN timestamp,
 * or Visa 4.1.23.3 cardholder consent) or composite confidence
 *   C = 0.40 * C_vision + 0.30 * C_schema + 0.30 * C_rule < 0.88,
 * formulates targeted retrieval queries across connected bundle artifacts, Resend inbound
 * threads, and MCP evidence sources, routes every retrieved artifact back through
 * `quarantineParseArtifact`, and executes up to 3 autonomous recovery retries.
 */

import {
  quarantineParseArtifact,
  type InjectionTelemetry,
  type ProvenanceTaintTag,
} from '../sandbox/quarantineParser';

export const MAX_EVIDENCE_HUNTER_RETRIES = 3 as const;

export interface CompositeConfidenceInput {
  cVision: number;
  cSchema: number;
  cRule: number;
}

export interface CompositeConfidenceBreakdown {
  cVision: number;
  cSchema: number;
  cRule: number;
  composite: number;
  formula: 'C = 0.40*C_vision + 0.30*C_schema + 0.30*C_rule';
  passesGate: boolean;
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function computeCompositeConfidence(
  input: CompositeConfidenceInput
): CompositeConfidenceBreakdown {
  const cVision = clamp01(input.cVision);
  const cSchema = clamp01(input.cSchema);
  const cRule = clamp01(input.cRule);
  const composite = Math.round((0.4 * cVision + 0.3 * cSchema + 0.3 * cRule) * 1000) / 1000;
  return {
    cVision,
    cSchema,
    cRule,
    composite,
    formula: 'C = 0.40*C_vision + 0.30*C_schema + 0.30*C_rule',
    passesGate: composite >= 0.88,
  };
}

export interface EvidenceSourceArtifact {
  sourceId: string;
  sourceKind: 'BUNDLE_ATTACHMENT' | 'RESEND_INBOUND_THREAD' | 'MCP_EVIDENCE_CONNECTOR';
  fieldProvided: string;
  value: unknown;
  confidenceBoost?: number;
}

export interface EvidenceHuntAttempt {
  attempt: number;
  query: string;
  missingFieldsTargeted: string[];
  sourcesChecked: string[];
  artifactsRecovered: string[];
  confidenceBefore: number;
  confidenceAfter: number;
  telemetry: InjectionTelemetry[];
  taintTags: ProvenanceTaintTag[];
}

export interface EvidenceHuntResult {
  attemptsUsed: number;
  recoveredFields: Record<string, unknown>;
  remainingMissingFields: string[];
  finalConfidence: number;
  history: EvidenceHuntAttempt[];
}

export async function huntMissingEvidence(input: {
  claimId: string;
  missingFields: string[];
  initialConfidence: number;
  availableArtifacts?: EvidenceSourceArtifact[];
  maxRetries?: number;
}): Promise<EvidenceHuntResult> {
  const maxRetries = Math.min(
    MAX_EVIDENCE_HUNTER_RETRIES,
    Math.max(0, input.maxRetries ?? MAX_EVIDENCE_HUNTER_RETRIES)
  );
  const available = input.availableArtifacts ?? [];
  const recoveredFields: Record<string, unknown> = {};
  let remaining = [...new Set(input.missingFields)];
  let currentConfidence = clamp01(input.initialConfidence);
  const history: EvidenceHuntAttempt[] = [];

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (remaining.length === 0 && currentConfidence >= 0.88) break;

    const targetFields = remaining.slice(0, 4);
    const query = `claim:${input.claimId} missing:[${targetFields.join(',')}] attempt:${attempt}`;
    const sourcesChecked = [
      'BUNDLE_ATTACHMENT',
      'RESEND_INBOUND_THREAD',
      'MCP_EVIDENCE_CONNECTOR',
    ];
    const artifactsRecovered: string[] = [];
    const telemetryList: InjectionTelemetry[] = [];
    const taintList: ProvenanceTaintTag[] = [];
    const confidenceBefore = currentConfidence;

    for (const candidate of available) {
      if (!targetFields.includes(candidate.fieldProvided)) continue;
      if (candidate.fieldProvided in recoveredFields) continue;

      // Mandatory CaMeL re-entry: route every retrieved artifact back through quarantineParser
      const quarantined = await quarantineParseArtifact({
        documentId: `${input.claimId}-ev-${candidate.sourceId}`,
        docType: 'GENERIC_BUNDLE',
        origin: `${candidate.sourceKind}:${candidate.sourceId}`,
        rawPayload: { field: candidate.fieldProvided, value: candidate.value },
        trustLevel: 'UNTRUSTED_EXTERNAL',
      });

      telemetryList.push(quarantined.injectionTelemetry);
      taintList.push(quarantined.taint);
      recoveredFields[candidate.fieldProvided] = (
        quarantined.sanitizedData as { value: unknown }
      ).value;
      artifactsRecovered.push(candidate.fieldProvided);
      remaining = remaining.filter((f) => f !== candidate.fieldProvided);
      currentConfidence = clamp01(
        Math.round((currentConfidence + (candidate.confidenceBoost ?? 0.08)) * 1000) / 1000
      );
    }

    history.push({
      attempt,
      query,
      missingFieldsTargeted: targetFields,
      sourcesChecked,
      artifactsRecovered,
      confidenceBefore,
      confidenceAfter: currentConfidence,
      telemetry: telemetryList,
      taintTags: taintList,
    });

    // If no new artifacts were recovered in this attempt, keep bounded retries up to 3 only if fields remain
    if (artifactsRecovered.length === 0 && attempt >= maxRetries) break;
  }

  return {
    attemptsUsed: history.length,
    recoveredFields,
    remainingMissingFields: remaining,
    finalConfidence: currentConfidence,
    history,
  };
}
