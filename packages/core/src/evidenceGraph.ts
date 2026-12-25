// Transaction-level evidence graph primitives. Pure TypeScript; no runtime dependencies.

import { jcsSha256Hex } from './jcs';

export type EvidenceVerificationStatus =
  | 'UNVERIFIED'
  | 'EXTRACTED'
  | 'COUNTER_VERIFIED'
  | 'REJECTED';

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
}

export interface EvidenceDocument {
  documentId: string;
  role: 'invoice' | 'bill_of_lading' | 'packing_list' | 'letter_of_credit' | 'insurance' | 'origin' | 'awb' | 'other';
  documentHash: string;
  version: number;
  claims: EvidenceClaim[];
  receivedAt: string;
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
  kind: 'IDENTITY_CONFLICT' | 'AMOUNT_CONFLICT' | 'DATE_CONFLICT' | 'MISSING_EVIDENCE' | 'DUPLICATE_DOCUMENT';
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
  tenantId: string;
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
  };
}

export function createEvidenceGraph(input: {
  transactionId: string;
  caseId: string;
  tenantId: string;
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
  const existingIndex = graph.documents.findIndex((item) => item.documentId === document.documentId);
  const documents = [...graph.documents];
  if (existingIndex >= 0) {
    documents[existingIndex] = document;
  } else {
    documents.push(document);
  }
  return { ...graph, documents, updatedAt: new Date().toISOString() };
}

export function reconcileEvidenceGraph(graph: EvidenceGraph): EvidenceEvidenceGraphReconciliation {
  const findings: EvidenceReconciliationFinding[] = [];
  const hashGroups = new Map<string, EvidenceDocument[]>();
  for (const document of graph.documents) {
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

  const claimsByField = new Map<string, EvidenceClaim[]>();
  for (const document of graph.documents) {
    for (const claim of document.claims) {
      const bucket = claimsByField.get(claim.fieldPath) ?? [];
      bucket.push(claim);
      claimsByField.set(claim.fieldPath, bucket);
    }
  }

  for (const [fieldPath, claims] of claimsByField.entries()) {
    if (claims.length < 2) continue;
    const identifierField =
      fieldPath.toLowerCase().includes('amount') ||
      fieldPath.toLowerCase().includes('total');
    const dateField =
      fieldPath.toLowerCase().includes('date') ||
      fieldPath.toLowerCase().includes('time');
    const distinct = new Map<string, EvidenceClaim[]>();
    for (const claim of claims) {
      let key: string;
      if (identifierField) {
        const amount = normalizeEvidenceAmount(claim.normalizedValue);
        key = amount === null ? '__MISSING__' : amount.toFixed(6);
      } else if (dateField) {
        key = typeof claim.normalizedValue === 'string'
          ? claim.normalizedValue.trim().slice(0, 10)
          : '__MISSING__';
      } else {
        key = normalizeEvidenceIdentifier(claim.normalizedValue);
      }
      const bucket = distinct.get(key) ?? [];
      bucket.push(claim);
      distinct.set(key, bucket);
    }
    if (distinct.size < 2) continue;
    const groups = [...distinct.entries()].sort((a, b) => b[1].length - a[1].length);
    const left = groups[0][1];
    const right = groups[1][1];
    for (const rightClaim of right) {
      for (const leftClaim of left) {
        if (leftClaim.sourceDocumentId === rightClaim.sourceDocumentId) continue;
        findings.push({
          findingId: `conflict:${fieldPath}:${leftClaim.sourceDocumentId}:${rightClaim.sourceDocumentId}`,
          kind: identifierField
            ? 'AMOUNT_CONFLICT'
            : dateField
              ? 'DATE_CONFLICT'
              : 'IDENTITY_CONFLICT',
          severity: identifierField ? 'CRITICAL' : 'HIGH',
          fieldPath,
          leftDocumentId: leftClaim.sourceDocumentId,
          rightDocumentId: rightClaim.sourceDocumentId,
          leftValue: leftClaim.normalizedValue,
          rightValue: rightClaim.normalizedValue,
          reason: 'Cross-document values conflict after identifier/amount/date normalization.',
          evidenceClaimIds: [leftClaim.claimId, rightClaim.claimId],
          invalidationKey: `claim:${fieldPath}:${leftClaim.sourceDocumentId}:${rightClaim.sourceDocumentId}`,
        });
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
