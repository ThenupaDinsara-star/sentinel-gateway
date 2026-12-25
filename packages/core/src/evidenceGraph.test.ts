import { describe, expect, it } from 'vitest';
import {
  addEvidenceDocument,
  buildEvidenceClaim,
  createEvidenceGraph,
  normalizeEvidenceIdentifier,
  reconcileEvidenceGraph,
} from './evidenceGraph';

describe('transaction evidence graph', () => {
  it('normalizes identifiers and detects duplicate document content', async () => {
    const graph = createEvidenceGraph({
      transactionId: 'txn-1',
      caseId: 'case-1',
      tenantId: '11111111-1111-4111-8111-111111111111',
    });
    const claim = await buildEvidenceClaim({
      fieldPath: 'invoiceNumber',
      originalValue: ' INV- 001 ',
      normalizedValue: normalizeEvidenceIdentifier(' INV- 001 '),
      sourceDocumentId: 'invoice-a',
      sourceHash: 'hash-a',
      confidence: 0.99,
      processingProvenance: ['ocr', 'normalizer'],
    });
    const withInvoice = addEvidenceDocument(graph, {
      documentId: 'invoice-a',
      role: 'invoice',
      documentHash: 'same-content',
      version: 1,
      claims: [claim],
      receivedAt: '2026-12-01T00:00:00Z',
    });
    const withDuplicate = addEvidenceDocument(withInvoice, {
      documentId: 'invoice-b',
      role: 'invoice',
      documentHash: 'same-content',
      version: 2,
      claims: [claim],
      receivedAt: '2026-12-02T00:00:00Z',
    });

    const result = reconcileEvidenceGraph(withDuplicate);
    expect(normalizeEvidenceIdentifier(' AE 123-456 ')).toBe('AE123456');
    expect(result.findings.some((finding) => finding.kind === 'DUPLICATE_DOCUMENT')).toBe(true);
  });

  it('detects normalized amount and date conflicts across source documents', async () => {
    const graph = createEvidenceGraph({
      transactionId: 'txn-2',
      caseId: 'case-2',
      tenantId: '22222222-2222-4222-8222-222222222222',
    });
    const amountA = await buildEvidenceClaim({
      fieldPath: 'grossAmount',
      originalValue: 'AED 1,050.00',
      normalizedValue: 1050,
      sourceDocumentId: 'invoice-a',
      sourceHash: 'hash-a',
    });
    const amountB = await buildEvidenceClaim({
      fieldPath: 'grossAmount',
      originalValue: 'AED 1,100',
      normalizedValue: 1100,
      sourceDocumentId: 'bol-a',
      sourceHash: 'hash-b',
    });
    const dateA = await buildEvidenceClaim({
      fieldPath: 'issueDate',
      originalValue: '2026-12-01',
      normalizedValue: '2026-12-01',
      sourceDocumentId: 'invoice-a',
      sourceHash: 'hash-a',
    });
    const dateB = await buildEvidenceClaim({
      fieldPath: 'issueDate',
      originalValue: '2026-12-03',
      normalizedValue: '2026-12-03',
      sourceDocumentId: 'bol-a',
      sourceHash: 'hash-b',
    });
    const withDocuments = addEvidenceDocument(
      addEvidenceDocument(graph, {
        documentId: 'invoice-a',
        role: 'invoice',
        documentHash: 'hash-a',
        version: 1,
        claims: [amountA, dateA],
        receivedAt: '2026-12-01T00:00:00Z',
      }),
      {
        documentId: 'bol-a',
        role: 'bill_of_lading',
        documentHash: 'hash-b',
        version: 1,
        claims: [amountB, dateB],
        receivedAt: '2026-12-02T00:00:00Z',
      }
    );

    const result = reconcileEvidenceGraph(withDocuments);
    expect(result.findings.some((finding) => finding.kind === 'AMOUNT_CONFLICT')).toBe(true);
    expect(result.findings.some((finding) => finding.kind === 'DATE_CONFLICT')).toBe(true);
  });
});
