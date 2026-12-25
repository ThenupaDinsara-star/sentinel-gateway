// Transaction-level evidence graph primitives. Pure TypeScript; no runtime dependencies.

import { jcsSha256Hex } from './jcs';

export type EvidenceVerificationStatus =
  | 'UNVERIFIED'
  | 'EXTRACTED'
  | 'COUNTER_VERIFIED'
  | 'REJECTED';

export type EvidenceDocumentRole =
  | 'invoice'
  | 'bill_of_lading'
  | 'packing_list'
  | 'letter_of_credit'
  | 'insurance'
  | 'origin'
  | 'awb'
  | 'other';

export type EvidenceFieldSemantics =
  | {
      kind: 'identity';
      key: string;
      comparableRoles: EvidenceDocumentRole[];
    }
  | {
      kind: 'amount';
      key: string;
      currency: string | null;
      unit: string | null;
      comparableRoles: EvidenceDocumentRole[];
    }
  | {
      kind: 'date';
      key: string;
      event: string;
      comparableRoles: EvidenceDocumentRole[];
    };

export interface EvidenceClaim {
  claimId: string;
  fieldPath: string;
  originalValue: unknown;
  normalizedValue: unknown;
  sourceDocumentId: string;
  sourceHash: string;
  page?: number;
  bbox?: [number, number, number, number];
  confidence?: number;
  verificationStatus: EvidenceVerificationStatus;
  processingProvenance: string[];
  semantics?: EvidenceFieldSemantics;
}

export interface EvidenceDocument {
  documentId: string;
  role: EvidenceDocumentRole;
  documentHash: string;
  version: number;
  claims: EvidenceClaim[];
  receivedAt: string;
  correction?: {
    previousVersion: number;
    reason: string;
    correctedAt: string;
  };
}

export interface EvidenceEntity {
  entityId: string;
  kind: 'seller' | 'buyer' | 'carrier' | 'applicant' | 'beneficiary' | 'container' | 'identifier';
  normalizedIdentifier: string;
  documentIds: string[];
  claimIds: string[];
}

export interface EvidenceReconciliationFinding {
  findingId: string;
  kind:
    | 'IDENTITY_CONFLICT'
    | 'AMOUNT_CONFLICT'
    | 'DATE_CONFLICT'
    | 'UNRESOLVED_COMPARISON'
    | 'MISSING_EVIDENCE'
    | 'DUPLICATE_DOCUMENT';
  resolution: 'CONTRADICTION' | 'UNRESOLVED';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  fieldPath: string;
  leftDocumentId: string;
  rightDocumentId?: string;
  leftValue: unknown;
  rightValue?: unknown;
  reason: string;
  evidenceClaimIds: string[];
  invalidationKey: string;
}

export interface EvidenceGraph {
  schema: 'sentinel-evidence-graph/v1';
  transactionId: string;
  caseId: string;
  tenantId: string | null;
  documents: EvidenceDocument[];
  entities: EvidenceEntity[];
  findings: EvidenceReconciliationFinding[];
  updatedAt: string;
}

export interface EvidenceClaimInput {
  fieldPath: string;
  originalValue: unknown;
  normalizedValue?: unknown;
  sourceDocumentId: string;
  sourceHash: string;
  page?: number;
  bbox?: [number, number, number, number];
  confidence?: number;
  processingProvenance?: string[];
  verificationStatus?: EvidenceVerificationStatus;
  semantics?: EvidenceFieldSemantics;
}

export function normalizeEvidenceIdentifier(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .trim()
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function normalizeEvidenceAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const parsed = Number(value.replace(/[, ]+/g, '').replace(/[^0-9.+-]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

export async function buildEvidenceClaim(input: EvidenceClaimInput): Promise<EvidenceClaim> {
  const claimPayload = {
    fieldPath: input.fieldPath,
    originalValue: input.originalValue,
    normalizedValue: input.normalizedValue ?? input.originalValue,
    sourceDocumentId: input.sourceDocumentId,
    sourceHash: input.sourceHash,
    ...(input.semantics ? { semantics: input.semantics } : {}),
  };
  const claimId = await jcsSha256Hex(claimPayload);
  return {
    claimId,
    fieldPath: input.fieldPath,
    originalValue: input.originalValue,
    normalizedValue: input.normalizedValue ?? input.originalValue,
    sourceDocumentId: input.sourceDocumentId,
    sourceHash: input.sourceHash,
    ...(input.page !== undefined ? { page: input.page } : {}),
    ...(input.bbox ? { bbox: input.bbox } : {}),
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    verificationStatus: input.verificationStatus ?? 'UNVERIFIED',
    processingProvenance: input.processingProvenance ?? ['api-intake'],
    ...(input.semantics ? { semantics: input.semantics } : {}),
  };
}

export function createEvidenceGraph(input: {
  transactionId: string;
  caseId: string;
  tenantId: string | null;
  updatedAt?: string;
}): EvidenceGraph {
  return {
    schema: 'sentinel-evidence-graph/v1',
    transactionId: input.transactionId,
    caseId: input.caseId,
    tenantId: input.tenantId,
    documents: [],
    entities: [],
    findings: [],
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
}

export function addEvidenceDocument(graph: EvidenceGraph, document: EvidenceDocument): EvidenceGraph {
  if (!Number.isInteger(document.version) || document.version < 1) {
    throw new Error(`Document "${document.documentId}" version must be a positive integer.`);
  }
  const versions = graph.documents.filter((item) => item.documentId === document.documentId);
  if (versions.length > 0) {
    const latest = versions.reduce((current, item) => item.version > current.version ? item : current);
    const correction = document.correction;
    if (
      !correction ||
      document.version !== latest.version + 1 ||
      correction.previousVersion !== latest.version ||
      !correction.reason.trim() ||
      !Number.isFinite(Date.parse(correction.correctedAt))
    ) {
      throw new Error(
        `Document "${document.documentId}" already exists; append the next version with explicit correction provenance.`
      );
    }
    if (versions.some((item) => item.version === document.version)) {
      throw new Error(`Document "${document.documentId}" version ${document.version} already exists.`);
    }
  } else if (document.correction) {
    throw new Error(`Document "${document.documentId}" cannot be corrected before an original version exists.`);
  }
  return { ...graph, documents: [...graph.documents, document], updatedAt: new Date().toISOString() };
}

export function reconcileEvidenceGraph(graph: EvidenceGraph): EvidenceEvidenceGraphReconciliation {
  const findings: EvidenceReconciliationFinding[] = [];
  const activeDocumentsById = new Map<string, EvidenceDocument>();
  for (const document of graph.documents) {
    const current = activeDocumentsById.get(document.documentId);
    if (!current || document.version > current.version) activeDocumentsById.set(document.documentId, document);
  }
  const activeDocuments = [...activeDocumentsById.values()];
  const hashGroups = new Map<string, EvidenceDocument[]>();
  for (const document of activeDocuments) {
    const bucket = hashGroups.get(document.documentHash) ?? [];
    bucket.push(document);
    hashGroups.set(document.documentHash, bucket);
  }

  for (const bucket of hashGroups.values()) {
    if (bucket.length > 1) {
      const sorted = [...bucket].sort((a, b) => a.documentId.localeCompare(b.documentId));
      for (let i = 1; i < sorted.length; i++) {
        findings.push({
          findingId: `duplicate:${sorted[0].documentId}:${sorted[i].documentId}`,
          kind: 'DUPLICATE_DOCUMENT',
          resolution: 'UNRESOLVED',
          severity: 'MEDIUM',
          fieldPath: 'documentHash',
          leftDocumentId: sorted[0].documentId,
          rightDocumentId: sorted[i].documentId,
          leftValue: sorted[0].documentHash,
          rightValue: sorted[i].documentHash,
          reason: 'Duplicate document content detected; versions must be reconciled explicitly.',
          evidenceClaimIds: sorted.flatMap((document) => document.claims.map((claim) => claim.claimId)),
          invalidationKey: `documentHash:${sorted[0].documentHash}`,
        });
      }
    }
  }

  const documentById = new Map(activeDocuments.map((document) => [document.documentId, document]));
  const claimsByField = new Map<string, EvidenceClaim[]>();
  const claimsBySemantics = new Map<string, EvidenceClaim[]>();
  for (const document of activeDocuments) {
    for (const claim of document.claims) {
      const bucket = claimsByField.get(claim.fieldPath) ?? [];
      bucket.push(claim);
      claimsByField.set(claim.fieldPath, bucket);
      if (claim.semantics) {
        const key = `${claim.semantics.kind}:${claim.semantics.key}`;
        const semanticBucket = claimsBySemantics.get(key) ?? [];
        semanticBucket.push(claim);
        claimsBySemantics.set(key, semanticBucket);
      }
    }
  }

  const recordPair = (
    left: EvidenceClaim,
    right: EvidenceClaim,
    kind: EvidenceReconciliationFinding['kind'],
    resolution: EvidenceReconciliationFinding['resolution'],
    reason: string
  ) => {
    if (left.sourceDocumentId === right.sourceDocumentId) return;
    const [first, second] = left.claimId.localeCompare(right.claimId) <= 0 ? [left, right] : [right, left];
    const fieldPath = first.fieldPath;
    const findingId = `${kind}:${fieldPath}:${first.claimId}:${second.claimId}`;
    findings.push({
      findingId,
      kind,
      resolution,
      severity: resolution === 'UNRESOLVED' ? 'MEDIUM' : kind === 'AMOUNT_CONFLICT' ? 'CRITICAL' : 'HIGH',
      fieldPath,
      leftDocumentId: first.sourceDocumentId,
      rightDocumentId: second.sourceDocumentId,
      leftValue: first.normalizedValue,
      rightValue: second.normalizedValue,
      reason,
      evidenceClaimIds: [first.claimId, second.claimId],
      invalidationKey: `claim:${fieldPath}:${first.claimId}:${second.claimId}`,
    });
  };

  // Same-path values without explicit semantics are review items, never inferred contradictions.
  for (const [fieldPath, claims] of claimsByField) {
    for (let i = 0; i < claims.length; i++) {
      for (let j = i + 1; j < claims.length; j++) {
        const left = claims[i];
        const right = claims[j];
        if (
          left.sourceDocumentId !== right.sourceDocumentId &&
          (!left.semantics || !right.semantics)
        ) {
          recordPair(
            left,
            right,
            'UNRESOLVED_COMPARISON',
            'UNRESOLVED',
            'Field semantics are missing; values require human reconciliation.'
          );
        }
      }
    }
  }

  for (const claims of claimsBySemantics.values()) {
    for (let i = 0; i < claims.length; i++) {
      for (let j = i + 1; j < claims.length; j++) {
        const left = claims[i];
        const right = claims[j];
        if (left.sourceDocumentId === right.sourceDocumentId) continue;
        const leftDocument = documentById.get(left.sourceDocumentId);
        const rightDocument = documentById.get(right.sourceDocumentId);
        if (!leftDocument || !rightDocument) continue;
        const leftSemantics = left.semantics;
        const rightSemantics = right.semantics;
        if (!leftSemantics || !rightSemantics) continue;
        if (
          !leftSemantics.comparableRoles.includes(leftDocument.role) ||
          !leftSemantics.comparableRoles.includes(rightDocument.role) ||
          !rightSemantics.comparableRoles.includes(leftDocument.role) ||
          !rightSemantics.comparableRoles.includes(rightDocument.role)
        ) {
          continue;
        }
        if (leftSemantics.kind !== rightSemantics.kind || leftSemantics.key !== rightSemantics.key) continue;

        if (leftSemantics.kind === 'amount' && rightSemantics.kind === 'amount') {
          const leftAmount = normalizeEvidenceAmount(left.normalizedValue);
          const rightAmount = normalizeEvidenceAmount(right.normalizedValue);
          if (
            !leftSemantics.currency ||
            !rightSemantics.currency ||
            !leftSemantics.unit ||
            !rightSemantics.unit ||
            leftSemantics.currency.toUpperCase() !== rightSemantics.currency.toUpperCase() ||
            leftSemantics.unit !== rightSemantics.unit ||
            leftAmount === null ||
            rightAmount === null
          ) {
            recordPair(
              left,
              right,
              'UNRESOLVED_COMPARISON',
              'UNRESOLVED',
              'Currency, unit, or numeric value is missing or differs; amounts cannot be compared safely.'
            );
          } else if (leftAmount !== rightAmount) {
            recordPair(left, right, 'AMOUNT_CONFLICT', 'CONTRADICTION', 'Comparable amounts differ.');
          }
        } else if (leftSemantics.kind === 'date' && rightSemantics.kind === 'date') {
          if (leftSemantics.event !== rightSemantics.event) continue;
          const leftDate = typeof left.normalizedValue === 'string' ? Date.parse(left.normalizedValue) : NaN;
          const rightDate = typeof right.normalizedValue === 'string' ? Date.parse(right.normalizedValue) : NaN;
          if (!Number.isFinite(leftDate) || !Number.isFinite(rightDate)) {
            recordPair(
              left,
              right,
              'UNRESOLVED_COMPARISON',
              'UNRESOLVED',
              'Date value or event semantics are ambiguous; human reconciliation is required.'
            );
          } else if (leftDate !== rightDate) {
            recordPair(left, right, 'DATE_CONFLICT', 'CONTRADICTION', 'Dates for the same event differ.');
          }
        } else if (leftSemantics.kind === 'identity' && rightSemantics.kind === 'identity') {
          const leftValue = normalizeEvidenceIdentifier(left.normalizedValue);
          const rightValue = normalizeEvidenceIdentifier(right.normalizedValue);
          if (!leftValue || !rightValue) {
            recordPair(
              left,
              right,
              'UNRESOLVED_COMPARISON',
              'UNRESOLVED',
              'Identifier value is missing or ambiguous; human reconciliation is required.'
            );
          } else if (leftValue !== rightValue) {
            recordPair(left, right, 'IDENTITY_CONFLICT', 'CONTRADICTION', 'Comparable identifiers differ.');
          }
        }
      }
    }
  }

  const unique = new Map<string, EvidenceReconciliationFinding>();
  for (const finding of findings) unique.set(finding.findingId, finding);
  return {
    findings: [...unique.values()].sort((a, b) => a.findingId.localeCompare(b.findingId)),
  };
}

export interface EvidenceEvidenceGraphReconciliation {
  findings: EvidenceReconciliationFinding[];
}
