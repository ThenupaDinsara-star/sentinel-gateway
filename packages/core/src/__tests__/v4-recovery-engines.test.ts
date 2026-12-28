import { describe, expect, it } from 'vitest';
import {
  buildRetailDisputeArtifacts,
  computeRetailCutoff,
  evaluateRetailDeductions,
  type RetailDeductionBundle,
} from '../rules/retailDeductions';
import {
  buildAgenticDisputeArtifacts,
  evaluateAgenticDispute,
  evaluateVampAndGmapRatios,
  type AgenticDisputeCase,
} from '../rules/agenticDisputes';
import { verifyInclusionProof } from '../transparencyLog';

const AMAZON_SHORTAGE_FIXTURE: RetailDeductionBundle = {
  claimId: 'AMZ-SC-2026-001',
  retailer: 'AMAZON_1P',
  vendorName: 'Apex Consumer Goods LLC (Synthetic)',
  remittanceId: 'REM-2026-88412',
  deductionDate: '2026-11-15',
  asOfDate: '2026-12-28',
  synthetic: true,
  lines: [
    {
      sku: 'SKU-PRO-100',
      poNumber: 'PO-AMZ-77101',
      invoiceNumber: 'INV-90011',
      proOrTrackingNumber: 'PRO-5519201',
      deductionType: 'SHORTAGE_SC',
      poQty: 500,
      invoicedQty: 500,
      asnShippedQty: 500,
      deliveredPodQty: 500,
      poUnitCostUsd: 36.5,
      invoicedUnitCostUsd: 36.5,
      deductedAmountUsd: 18250,
      hasSignedPod: true,
      podReceiverStamp: true,
      asnTimestamp: '2026-11-10T14:22:00Z',
      vendorNameMatches: true,
      vendorAddressMatches: true,
    },
    {
      sku: 'SKU-MINI-200',
      poNumber: 'PO-AMZ-77101',
      invoiceNumber: 'INV-90011',
      proOrTrackingNumber: 'PRO-5519202',
      deductionType: 'SHORTAGE_SC',
      poQty: 10,
      invoicedQty: 10,
      asnShippedQty: 10,
      deliveredPodQty: 10,
      poUnitCostUsd: 20,
      invoicedUnitCostUsd: 20,
      deductedAmountUsd: 200,
      hasSignedPod: true,
      podReceiverStamp: true,
      asnTimestamp: '2026-11-10T14:22:00Z',
      vendorNameMatches: true,
      vendorAddressMatches: true,
    },
  ],
};

const WALMART_OTIF_FIXTURE: RetailDeductionBundle = {
  claimId: 'WMT-OTIF-2026-009',
  retailer: 'WALMART_APDP',
  vendorName: 'Apex Consumer Goods LLC (Synthetic)',
  remittanceId: 'WMT-REM-4410',
  deductionDate: '2026-10-01',
  asOfDate: '2026-12-28',
  freightMode: 'PREPAID',
  synthetic: true,
  lines: [],
  otif: {
    onTimePct: 92.4,
    inFullPct: 96.5,
    totalCogsUsd: 430_000,
    freightMode: 'PREPAID',
    fineAssessedUsd: 12_900,
    retailerFcBacklogDocumented: false,
  },
};

const VISA_MANDATE_FIXTURE: AgenticDisputeCase = {
  claimId: 'VSA-4123-2026-007',
  network: 'VISA',
  merchantName: 'SynthCommerce Storefront (Synthetic)',
  disputeAmountUsd: 2400,
  reasonCode: '10.4',
  synthetic: true,
  ratioSnapshot: {
    settledTxCount: 500_000,
    visaTc40FraudCount: 120,
    visaTc15DisputeCount: 80,
    mastercardChargebackCount: 40,
  },
  mandate: {
    protocol: 'AP2',
    mandateId: 'MND-AP2-9910',
    signedCardholderConsent: true,
    cardholderConsentSignature: 'ed25519_sig_valid_synthetic_001',
    mandateIssuedAt: '2026-12-01T00:00:00Z',
    mandateExpiresAt: '2026-12-31T23:59:59Z',
    orderTimestamp: '2026-12-15T12:00:00Z',
    spendingCapUsd: 3000,
    authorizedAmountUsd: 2400,
    merchantCategoryCode: '5732',
    allowedMccs: ['5732', '5311'],
    fulfillmentMatched: true,
    deliveryProofHash: 'sha256:delivery_synthetic_001',
    cardholderResponsibilityAck: true,
    agentId: 'agent_shop_01',
  },
};

describe('Hero Engine 1: Retail 1P Deductions (Zero-LLM Gate 03)', () => {
  it('recovers $18,450 Amazon line-item shortage and flags $200 micro-deduction', async () => {
    const audit = evaluateRetailDeductions(AMAZON_SHORTAGE_FIXTURE);
    expect(audit.verdict).toBe('RECOVERABLE_HIGH_CONFIDENCE');
    expect(audit.recoverableUsd).toBe(18450);
    expect(audit.estimatedContingencyFeeUsd).toBe(3690);
    expect(audit.microDeductionCount).toBe(1);
    expect(audit.microDeductionTotalUsd).toBe(200);
    expect(audit.cutoff.expired).toBe(false);

    const artifacts = await buildRetailDisputeArtifacts(
      AMAZON_SHORTAGE_FIXTURE,
      audit,
      '2026-12-28T00:00:00Z'
    );
    expect(artifacts.payloadCsv).toContain('SKU-PRO-100');
    expect(artifacts.rebuttalEml).toContain('\r\n');
    expect(artifacts.deadlineIcs).toContain('BEGIN:VCALENDAR');
    expect(artifacts.merkleRoot).toMatch(/^[0-9a-f]{64}$/);
    const verified = await verifyInclusionProof(
      { kind: 'audit_summary', verdict: audit.verdict, recoverableUsd: audit.recoverableUsd, bundleJcsSha256: artifacts.bundleJcsSha256 },
      artifacts.inclusionProof
    );
    expect(verified).toBe(true);
  });

  it('rejects Amazon bulk-grouped claims per post-Aug 2025 line-by-line rule', () => {
    const audit = evaluateRetailDeductions({
      ...AMAZON_SHORTAGE_FIXTURE,
      isBulkGroupedClaim: true,
    });
    expect(audit.bulkGroupingViolation).toBe(true);
    expect(audit.verdict).toBe('NEED_EVIDENCE');
    expect(audit.missingProofFields).toContain('AMAZON_LINE_BY_LINE_SPLIT_REQUIRED');
  });

  it('recovers Walmart OTIF 3% fine when On-Time >= 90% prepaid & In-Full >= 95%', () => {
    const audit = evaluateRetailDeductions(WALMART_OTIF_FIXTURE);
    expect(audit.verdict).toBe('RECOVERABLE_HIGH_CONFIDENCE');
    expect(audit.recoverableUsd).toBe(12_900);
    expect(audit.otifFinding?.evaluated).toBe(true);
  });

  it('enforces exact dispute cutoff windows (Amazon 2y, Walmart OTIF 13m, Target 3m/6m)', () => {
    expect(computeRetailCutoff('AMAZON_1P', '2024-01-01', '2026-12-28').expired).toBe(true);
    expect(computeRetailCutoff('WALMART_APDP', '2025-10-01', '2026-12-28', 'PREPAID', true).expired).toBe(true);
    expect(computeRetailCutoff('TARGET', '2026-10-15', '2026-12-28', 'DOMESTIC' as any).expired).toBe(false);
    expect(computeRetailCutoff('TARGET', '2026-08-01', '2026-12-28', 'PREPAID').expired).toBe(true);
    expect(computeRetailCutoff('TARGET', '2026-08-01', '2026-12-28', 'IMPORT').expired).toBe(false);
  });
});

describe('Hero Engine 2: VAMP / GMAP & Agentic Commerce Mandate Clearinghouse', () => {
  it('verifies defensible Visa 4.1.23 mandate and proves 1-byte Merkle tamper fails', async () => {
    const audit = evaluateAgenticDispute(VISA_MANDATE_FIXTURE);
    expect(audit.verdict).toBe('DEFENSIBLE_WITH_MANDATE_PROOF');
    expect(audit.defensibleAmountUsd).toBe(2400);
    expect(audit.vamp.recommendedAction).toBe('FIGHT_REPRESENTMENT');

    const artifacts = await buildAgenticDisputeArtifacts(
      VISA_MANDATE_FIXTURE,
      audit,
      '2026-12-28T00:00:00Z'
    );
    const leaf0 = JSON.parse(artifacts.intentChainJson).leaves[0];
    const ok = await verifyInclusionProof(leaf0, artifacts.inclusionProof);
    expect(ok).toBe(true);

    // 1-byte tamper must fail
    const tampered = { ...leaf0, mandateId: 'MND-AP2-9911' };
    const fail = await verifyInclusionProof(tampered, artifacts.inclusionProof);
    expect(fail).toBe(false);
  });

  it('flags PREVENT_BEFORE_VAMP_HIT when Visa VAMP approaches excessive threshold', () => {
    const vamp = evaluateVampAndGmapRatios({
      settledTxCount: 100_000,
      visaTc40FraudCount: 900,
      visaTc15DisputeCount: 700,
      mastercardChargebackCount: 10,
    });
    expect(vamp.visaBreached).toBe(true);
    expect(vamp.recommendedAction).toBe('PREVENT_ALERT_FIRST');

    const audit = evaluateAgenticDispute({
      ...VISA_MANDATE_FIXTURE,
      ratioSnapshot: {
        settledTxCount: 100_000,
        visaTc40FraudCount: 900,
        visaTc15DisputeCount: 700,
        mastercardChargebackCount: 10,
      },
    });
    expect(audit.verdict).toBe('PREVENT_BEFORE_VAMP_HIT');
    expect(audit.defensibleAmountUsd).toBe(0);
  });

  it('flags MANDATE_VIOLATION_REFUND when spending cap exceeded or mandate expired', () => {
    const audit = evaluateAgenticDispute({
      ...VISA_MANDATE_FIXTURE,
      mandate: {
        ...VISA_MANDATE_FIXTURE.mandate,
        authorizedAmountUsd: 3500,
        orderTimestamp: '2027-01-15T00:00:00Z',
      },
    });
    expect(audit.verdict).toBe('MANDATE_VIOLATION_REFUND');
    expect(audit.violations).toContain('SPENDING_CAP_EXCEEDED');
    expect(audit.violations).toContain('MANDATE_EXPIRED_OR_PREMATURE');
  });
});
