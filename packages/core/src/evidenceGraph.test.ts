import { describe, expect, it } from 'vitest';
import {
  addEvidenceDocument,
  buildEvidenceClaim,
  createEvidenceGraph,
  normalizeEvidenceIdentifier,
  reconcileEvidenceGraph,
  type EvidenceClaim,
  type EvidenceDocument,
  type EvidenceFieldSemantics,
} from './evidenceGraph';

const TENANT_A = '11111111-1111-4111-8111-111111111111';

function document(
  documentId: string,
  role: EvidenceDocument['role'],
  claims: EvidenceClaim[],
  version = 1,
  documentHash = `hash-${documentId}-${version}`
): EvidenceDocument {
  return {
    documentId,
    role,
    documentHash,
    version,
    claims,
    receivedAt: `2026-12-0${version}T00:00:00Z`,
  };
}

async function claim(input: {
  fieldPath: string;
  value: unknown;
  documentId: string;
  semantics?: EvidenceFieldSemantics;
}): Promise<EvidenceClaim> {
  return buildEvidenceClaim({
    fieldPath: input.fieldPath,
    originalValue: input.value,
    normalizedValue: input.value,
    sourceDocumentId: input.documentId,
    sourceHash: `source-${input.documentId}`,
    semantics: input.semantics,
    processingProvenance: ['agent-intake', 'source-hash'],
  });
}

function baseGraph(transactionId = 'txn-1') {
  return createEvidenceGraph({
    transactionId,
    caseId: `case-${transactionId}`,
    tenantId: TENANT_A,
  });
}

describe('transaction evidence graph', () => {
  it('normalizes identifiers and detects duplicate active document content', async () => {
    const invoiceClaim = await claim({
      fieldPath: 'invoiceNumber',
      value: ' INV- 001 ',
      documentId: 'invoice-a',
    });
    const graph = addEvidenceDocument(
      addEvidenceDocument(
        baseGraph(),
        document('invoice-a', 'invoice', [invoiceClaim], 1, 'same-content')
      ),
      document('invoice-b', 'invoice', [], 1, 'same-content')
    );

    const result = reconcileEvidenceGraph(graph);
    expect(normalizeEvidenceIdentifier(' AE 123-456 ')).toBe('AE123456');
    expect(result.findings.some((finding) => finding.kind === 'DUPLICATE_DOCUMENT')).toBe(true);
  });

  it('rejects silent replacement and appends only explicitly versioned corrections', async () => {
    const originalClaim = await claim({
      fieldPath: 'invoiceNumber',
      value: 'INV-001',
      documentId: 'invoice-a',
    });
    const original = document('invoice-a', 'invoice', [originalClaim], 1, 'original-hash');
    const graph = addEvidenceDocument(baseGraph(), original);

    expect(() => addEvidenceDocument(graph, document('invoice-a', 'invoice', [], 2))).toThrow(
      /explicit correction provenance/
    );
    expect(graph.documents).toEqual([original]);

    const correctionClaim = await claim({
      fieldPath: 'invoiceNumber',
      value: 'INV-001-CORRECTED',
      documentId: 'invoice-a',
    });
    const correction: EvidenceDocument = {
      ...document('invoice-a', 'invoice', [correctionClaim], 2, 'corrected-hash'),
      correction: {
        previousVersion: 1,
        reason: 'Issuer corrected the invoice identifier.',
        correctedAt: '2026-12-02T12:00:00Z',
      },
    };
    const correctedGraph = addEvidenceDocument(graph, correction);

    expect(correctedGraph.documents).toHaveLength(2);
    expect(correctedGraph.documents[0]).toEqual(original);
    expect(correctedGraph.documents[1]).toEqual(correction);
    expect(() => addEvidenceDocument(correctedGraph, correction)).toThrow(/already exists/);
    expect(() =>
      addEvidenceDocument(graph, {
        ...correction,
        correction: { ...correction.correction!, previousVersion: 0 },
      })
    ).toThrow(/explicit correction provenance/);
  });

  it('compares all distinct typed amount values only when currency, unit, and roles match', async () => {
    const amountSemantics: EvidenceFieldSemantics = {
      kind: 'amount',
      key: 'invoice.gross_total',
      currency: 'AED',
      unit: 'currency',
      comparableRoles: ['invoice', 'packing_list'],
    };
    const docs = await Promise.all(
      [
        ['invoice-a', 'invoice', 1050],
        ['invoice-b', 'invoice', 1100],
        ['packing-a', 'packing_list', 1250],
      ] as const
    ).then((items) =>
      Promise.all(
        items.map(async ([id, role, value]) =>
          document(
            id,
            role,
            [await claim({ fieldPath: 'grossAmount', value, documentId: id, semantics: amountSemantics })]
          )
        )
      )
    );
    const graph = docs.reduce(addEvidenceDocument, baseGraph('amounts'));
    const conflicts = reconcileEvidenceGraph(graph).findings.filter(
      (finding) => finding.kind === 'AMOUNT_CONFLICT'
    );

    expect(conflicts).toHaveLength(3);
    expect(new Set(conflicts.flatMap((finding) => finding.evidenceClaimIds)).size).toBe(3);
  });

  it('leaves currency and unit mismatches unresolved instead of comparing bare numbers', async () => {
    const amountClaim = async (
      documentId: string,
      currency: string | null,
      unit: string | null,
      value: number
    ) =>
      claim({
        fieldPath: 'amount',
        value,
        documentId,
        semantics: {
          kind: 'amount',
          key: 'invoice.gross_total',
          currency,
          unit,
          comparableRoles: ['invoice', 'packing_list'],
        },
      });
    const claims = [
      await amountClaim('invoice-a', 'USD', 'currency', 1500),
      await amountClaim('invoice-b', 'AED', 'currency', 1500),
      await amountClaim('packing-a', 'USD', 'pieces', 1500),
      await amountClaim('invoice-c', null, 'currency', 1500),
    ];
    const graph = claims.reduce(
      (current, evidenceClaim, index) =>
        addEvidenceDocument(
          current,
          document(evidenceClaim.sourceDocumentId, index === 2 ? 'packing_list' : 'invoice', [evidenceClaim])
        ),
      baseGraph('currency-units')
    );
    const findings = reconcileEvidenceGraph(graph).findings;

    expect(findings).toHaveLength(6);
    expect(findings.every((finding) => finding.kind === 'UNRESOLVED_COMPARISON')).toBe(true);
    expect(findings.every((finding) => finding.resolution === 'UNRESOLVED')).toBe(true);
  });

  it('uses event semantics and document roles to avoid comparing unrelated dates', async () => {
    const invoiceDate = await claim({
      fieldPath: 'date',
      value: '2026-12-01',
      documentId: 'invoice',
      semantics: {
        kind: 'date',
        key: 'invoice.issue_date',
        event: 'invoice_issue',
        comparableRoles: ['invoice'],
      },
    });
    const shipmentDate = await claim({
      fieldPath: 'date',
      value: '2026-12-03',
      documentId: 'bol',
      semantics: {
        kind: 'date',
        key: 'shipment.departure_date',
        event: 'shipment_departure',
        comparableRoles: ['bill_of_lading'],
      },
    });
    const graph = addEvidenceDocument(
      addEvidenceDocument(
        baseGraph('events'),
        document('invoice', 'invoice', [invoiceDate])
      ),
      document('bol', 'bill_of_lading', [shipmentDate])
    );
    expect(reconcileEvidenceGraph(graph).findings).toEqual([]);
  });

  it('reports same-event date conflicts and marks unknown semantics unresolved', async () => {
    const dateSemantics: EvidenceFieldSemantics = {
      kind: 'date',
      key: 'invoice.issue_date',
      event: 'invoice_issue',
      comparableRoles: ['invoice', 'packing_list'],
    };
    const dateA = await claim({
      fieldPath: 'issueDate',
      value: '2026-12-01T00:00:00Z',
      documentId: 'invoice-a',
      semantics: dateSemantics,
    });
    const dateB = await claim({
      fieldPath: 'issueDate',
      value: '2026-12-01T12:00:00Z',
      documentId: 'invoice-b',
      semantics: dateSemantics,
    });
    const unknownA = await claim({ fieldPath: 'reference', value: 'A-1', documentId: 'invoice-a' });
    const unknownB = await claim({ fieldPath: 'reference', value: 'B-2', documentId: 'invoice-b' });
    const graph = addEvidenceDocument(
      addEvidenceDocument(
        baseGraph('dates'),
        document('invoice-a', 'invoice', [dateA, unknownA])
      ),
      document('invoice-b', 'invoice', [dateB, unknownB])
    );
    const findings = reconcileEvidenceGraph(graph).findings;

    expect(findings.some((finding) => finding.kind === 'DATE_CONFLICT')).toBe(true);
    expect(
      findings.some(
        (finding) => finding.kind === 'UNRESOLVED_COMPARISON' && finding.fieldPath === 'reference'
      )
    ).toBe(true);
    expect(findings.every((finding) => finding.resolution !== 'CONTRADICTION' || finding.kind !== 'UNRESOLVED_COMPARISON')).toBe(true);
  });
});
