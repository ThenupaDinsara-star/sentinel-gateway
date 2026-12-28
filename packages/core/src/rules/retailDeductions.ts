// Hero Engine 1: Retail 1P Deduction & Line-Item Shortage Recovery (Zero-LLM Gate 03)
// Pure TypeScript, zero runtime dependencies, Web Crypto only.
// Covers Amazon Vendor Central (1P -SC post-Aug 2025 line-by-line rule),
// Walmart (APDP / OTIF), and Target (3-month domestic / 6-month import).

import { canonicalizeJcs, jcsSha256Hex } from '../jcs';
import {
  buildMerkleTree,
  createCheckpoint,
  generateInclusionProof,
  type InclusionProof,
  type MerkleCheckpoint,
} from '../transparencyLog';

export const RETAIL_DEDUCTIONS_PACK_ID = 'retail-1p-deductions-v4' as const;
export const RETAIL_DEDUCTIONS_PACK_VERSION = '4.0.0' as const;
export const RETAIL_DEDUCTIONS_DISCLAIMER =
  'Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.' as const;

export type RetailerId = 'AMAZON_1P' | 'WALMART_APDP' | 'TARGET';
export type DeductionType =
  | 'SHORTAGE_SC'
  | 'PRICE_CLAIM'
  | 'CO_OP'
  | 'OTIF_FINE'
  | 'RETURN_OVERSHIP';
export type RetailFreightMode = 'PREPAID' | 'COLLECT' | 'IMPORT';
export type RetailVerdict =
  | 'RECOVERABLE_HIGH_CONFIDENCE'
  | 'PARTIAL_RECOVERY'
  | 'NEED_EVIDENCE'
  | 'EXPIRED_OR_VALID_DEDUCTION';

export interface RetailDeductionLine {
  sku: string;
  asinOrItemId?: string;
  description?: string;
  poNumber: string;
  invoiceNumber: string;
  proOrTrackingNumber?: string;
  deductionCode?: string;
  deductionType: DeductionType;
  poQty: number;
  invoicedQty: number;
  asnShippedQty: number;
  deliveredPodQty: number;
  deliveredCartons?: number;
  poUnitCostUsd: number;
  invoicedUnitCostUsd: number;
  deductedAmountUsd: number;
  hasSignedPod: boolean;
  podReceiverStamp?: boolean;
  podSignerName?: string;
  asnTimestamp?: string;
  vendorNameMatches?: boolean;
  vendorAddressMatches?: boolean;
  specificDefectNote?: string;
}

export interface RetailOtifMetrics {
  onTimePct?: number; // e.g., 92.4
  inFullPct?: number; // e.g., 96.0
  totalCogsUsd: number;
  freightMode: RetailFreightMode;
  fineAssessedUsd: number;
  carrierDelayDocumented?: boolean;
  retailerFcBacklogDocumented?: boolean;
}

export interface RetailDeductionBundle {
  claimId: string;
  retailer: RetailerId;
  vendorName: string;
  vendorAddress?: string;
  remittanceId: string;
  deductionDate: string; // YYYY-MM-DD
  asOfDate?: string; // YYYY-MM-DD
  freightMode?: RetailFreightMode;
  isBulkGroupedClaim?: boolean;
  lines: RetailDeductionLine[];
  otif?: RetailOtifMetrics;
  sourceHash?: string;
  synthetic?: boolean;
}

export interface RetailLineAudit {
  sku: string;
  poNumber: string;
  invoiceNumber: string;
  deductionType: DeductionType;
  shortageUnits: number;
  recoverableUsd: number;
  deductedAmountUsd: number;
  isMicroDeduction: boolean;
  verdict: RetailVerdict;
  ruleIds: string[];
  proofGaps: string[];
  rebuttalReason: string;
}

export interface RetailCutoffStatus {
  windowLabel: string;
  windowDays: number;
  daysElapsed: number;
  daysRemaining: number;
  expired: boolean;
  urgency: 'EXPIRED' | 'CRITICAL_14D' | 'URGENT_30D' | 'STANDARD';
  cutoffDate: string;
}

export interface RetailDisputeArtifacts {
  payloadJson: string;
  payloadCsv: string;
  rebuttalHtml: string;
  rebuttalEml: string;
  deadlineIcs: string;
  merkleRoot: string;
  bundleJcsSha256: string;
  inclusionProof: InclusionProof;
  checkpoint: MerkleCheckpoint;
}

export interface RetailDeductionAuditResult {
  packId: typeof RETAIL_DEDUCTIONS_PACK_ID;
  packVersion: typeof RETAIL_DEDUCTIONS_PACK_VERSION;
  claimId: string;
  retailer: RetailerId;
  verdict: RetailVerdict;
  totalDeductedUsd: number;
  recoverableUsd: number;
  microDeductionCount: number;
  microDeductionTotalUsd: number;
  estimatedContingencyFeeUsd: number;
  netClientRecoveryUsd: number;
  cutoff: RetailCutoffStatus;
  ruleScore: number; // 0..1 deterministic proof completeness score
  bulkGroupingViolation: boolean;
  missingProofFields: string[];
  lineAudits: RetailLineAudit[];
  otifFinding: {
    evaluated: boolean;
    targetPct: number | null;
    observedPct: number | null;
    expectedPenaltyUsd: number;
    fineAssessedUsd: number;
    recoverableUsd: number;
    reason: string;
  } | null;
  disclaimer: typeof RETAIL_DEDUCTIONS_DISCLAIMER;
}

function roundUsd(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function parseIsoDay(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return Date.UTC(2026, 11, 28);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatIcsDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function formatIsoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function escapeCsv(v: string | number | boolean): string {
  const s = String(v);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').trim();
}

export function computeRetailCutoff(
  retailer: RetailerId,
  deductionDate: string,
  asOfDate: string,
  freightMode: RetailFreightMode = 'PREPAID',
  isOtif = false
): RetailCutoffStatus {
  let windowDays = 730;
  let windowLabel = 'Amazon Vendor Central 2-year cutoff';
  if (retailer === 'WALMART_APDP') {
    if (isOtif) {
      windowDays = 395;
      windowLabel = 'Walmart OTIF 13-month dispute window';
    } else {
      windowDays = 730;
      windowLabel = 'Walmart APDP 2-year dispute window';
    }
  } else if (retailer === 'TARGET') {
    if (freightMode === 'IMPORT') {
      windowDays = 180;
      windowLabel = 'Target 6-month import deduction window';
    } else {
      windowDays = 90;
      windowLabel = 'Target 3-month domestic deduction window';
    }
  }

  const startMs = parseIsoDay(deductionDate);
  const nowMs = parseIsoDay(asOfDate);
  const cutoffMs = startMs + windowDays * 86_400_000;
  const daysElapsed = Math.max(0, Math.floor((nowMs - startMs) / 86_400_000));
  const daysRemaining = Math.floor((cutoffMs - nowMs) / 86_400_000);
  const expired = daysRemaining < 0;
  const urgency: RetailCutoffStatus['urgency'] = expired
    ? 'EXPIRED'
    : daysRemaining <= 14
      ? 'CRITICAL_14D'
      : daysRemaining <= 30
        ? 'URGENT_30D'
        : 'STANDARD';

  return {
    windowLabel,
    windowDays,
    daysElapsed,
    daysRemaining,
    expired,
    urgency,
    cutoffDate: formatIsoDate(cutoffMs),
  };
}

/**
 * Deterministic Zero-LLM Gate 03 audit for Retail 1P deductions.
 */
export function evaluateRetailDeductions(
  bundle: RetailDeductionBundle
): RetailDeductionAuditResult {
  const asOf = bundle.asOfDate ?? '2026-12-28';
  const hasOtifOnly = bundle.lines.length === 0 && Boolean(bundle.otif);
  const cutoff = computeRetailCutoff(
    bundle.retailer,
    bundle.deductionDate,
    asOf,
    bundle.freightMode ?? bundle.otif?.freightMode ?? 'PREPAID',
    hasOtifOnly || Boolean(bundle.otif && bundle.retailer === 'WALMART_APDP')
  );

  const missingProofFields: string[] = [];
  const lineAudits: RetailLineAudit[] = [];
  let totalDeductedUsd = 0;
  let recoverableUsd = 0;
  let microDeductionCount = 0;
  let microDeductionTotalUsd = 0;
  let totalChecks = 0;
  let passedChecks = 0;

  // Enforce Amazon post-August 2025 line-by-line rule (never group bulk claims)
  const bulkGroupingViolation =
    bundle.retailer === 'AMAZON_1P' && Boolean(bundle.isBulkGroupedClaim);
  if (bulkGroupingViolation) {
    missingProofFields.push('AMAZON_LINE_BY_LINE_SPLIT_REQUIRED');
  }

  for (const line of bundle.lines) {
    const ruleIds: string[] = [];
    const proofGaps: string[] = [];
    totalDeductedUsd += Math.max(0, line.deductedAmountUsd);

    const isMicroDeduction =
      line.deductedAmountUsd >= 50 && line.deductedAmountUsd <= 250;
    if (isMicroDeduction) {
      microDeductionCount += 1;
      microDeductionTotalUsd += line.deductedAmountUsd;
      ruleIds.push('R1P-MICRO-DEDUCTION-FLAG');
    }

    // AI-Screener proof completeness checks
    const reqFields: Array<[string, boolean]> = [
      ['poNumber', Boolean(line.poNumber?.trim())],
      ['invoiceNumber', Boolean(line.invoiceNumber?.trim())],
      ['proOrTrackingNumber', Boolean(line.proOrTrackingNumber?.trim())],
      ['vendorNameMatches', line.vendorNameMatches !== false],
      ['vendorAddressMatches', line.vendorAddressMatches !== false],
      ['hasSignedPod', Boolean(line.hasSignedPod)],
      ['podReceiverStamp', line.podReceiverStamp !== false && Boolean(line.hasSignedPod)],
      ['asnTimestamp', Boolean(line.asnTimestamp?.trim())],
    ];

    for (const [fieldName, ok] of reqFields) {
      totalChecks += 1;
      if (ok) {
        passedChecks += 1;
      } else {
        proofGaps.push(`${line.sku}:${fieldName}`);
        missingProofFields.push(`${line.sku}:${fieldName}`);
      }
    }

    let lineRecoverable = 0;
    let shortageUnits = 0;
    let lineVerdict: RetailVerdict = 'EXPIRED_OR_VALID_DEDUCTION';
    let rebuttalReason = '';

    if (cutoff.expired) {
      ruleIds.push('R1P-CUTOFF-EXPIRED');
      lineVerdict = 'EXPIRED_OR_VALID_DEDUCTION';
      rebuttalReason = `Dispute window expired (${cutoff.windowLabel}; ${cutoff.daysRemaining}d remaining).`;
    } else if (line.deductionType === 'SHORTAGE_SC') {
      ruleIds.push('R1P-AMZ-SHORTAGE-LINE-BY-LINE');
      const expectedQty = Math.min(line.poQty, line.invoicedQty, line.asnShippedQty);
      shortageUnits = Math.max(0, expectedQty - line.deliveredPodQty);
      const provedDeliveredUnits = Math.max(0, line.deliveredPodQty);
      const billedUnits = Math.min(line.poQty, line.invoicedQty);

      if (line.deliveredPodQty >= billedUnits && line.asnShippedQty >= billedUnits) {
        if (proofGaps.length === 0) {
          lineRecoverable = roundUsd(line.deductedAmountUsd);
          lineVerdict = 'RECOVERABLE_HIGH_CONFIDENCE';
          rebuttalReason = `PO=${line.poQty}, INV=${line.invoicedQty}, ASN=${line.asnShippedQty}, Signed POD=${line.deliveredPodQty}. Full unit parity proven per SKU ${line.sku}; zero shortage verified.`;
        } else {
          lineRecoverable = 0;
          lineVerdict = 'NEED_EVIDENCE';
          rebuttalReason = `Line ${line.sku} shows quantity parity but is missing AI-screener proof: ${proofGaps.join(', ')}.`;
        }
      } else if (provedDeliveredUnits > 0 && shortageUnits > 0 && line.deductedAmountUsd > shortageUnits * line.poUnitCostUsd) {
        const validShortage = roundUsd(shortageUnits * line.poUnitCostUsd);
        lineRecoverable = roundUsd(Math.max(0, line.deductedAmountUsd - validShortage));
        lineVerdict = proofGaps.length === 0 ? 'PARTIAL_RECOVERY' : 'NEED_EVIDENCE';
        rebuttalReason = `Over-deduction detected on ${line.sku}: deducted $${line.deductedAmountUsd.toFixed(2)} vs actual shortage value $${validShortage.toFixed(2)} (${shortageUnits} units).`;
      } else if (line.deliveredPodQty < billedUnits) {
        lineVerdict = 'EXPIRED_OR_VALID_DEDUCTION';
        rebuttalReason = `Signed POD confirms ${line.deliveredPodQty} delivered vs ${billedUnits} billed on SKU ${line.sku}; shortage appears valid.`;
      }
    } else if (line.deductionType === 'PRICE_CLAIM') {
      ruleIds.push('R1P-PRICE-PARITY');
      if (Math.abs(line.invoicedUnitCostUsd - line.poUnitCostUsd) < 0.005) {
        if (proofGaps.length === 0) {
          lineRecoverable = roundUsd(line.deductedAmountUsd);
          lineVerdict = 'RECOVERABLE_HIGH_CONFIDENCE';
          rebuttalReason = `Invoiced unit cost $${line.invoicedUnitCostUsd.toFixed(2)} matches contracted PO cost $${line.poUnitCostUsd.toFixed(2)} for SKU ${line.sku}.`;
        } else {
          lineVerdict = 'NEED_EVIDENCE';
          rebuttalReason = `Price parity confirmed for ${line.sku}, pending proof fields: ${proofGaps.join(', ')}.`;
        }
      } else {
        const varianceUsd = roundUsd(
          Math.max(0, line.invoicedUnitCostUsd - line.poUnitCostUsd) * line.deliveredPodQty
        );
        if (line.deductedAmountUsd > varianceUsd) {
          lineRecoverable = roundUsd(line.deductedAmountUsd - varianceUsd);
          lineVerdict = 'PARTIAL_RECOVERY';
          rebuttalReason = `Price claim excess on ${line.sku}: deducted $${line.deductedAmountUsd.toFixed(2)} vs variance $${varianceUsd.toFixed(2)}.`;
        } else {
          lineVerdict = 'EXPIRED_OR_VALID_DEDUCTION';
          rebuttalReason = `Price deduction matches PO unit cost variance ($${varianceUsd.toFixed(2)}).`;
        }
      }
    } else if (line.deductionType === 'CO_OP') {
      ruleIds.push('R1P-COOP-AUDIT');
      if (line.specificDefectNote && line.specificDefectNote.trim().length > 0 && proofGaps.length <= 2) {
        lineRecoverable = roundUsd(line.deductedAmountUsd);
        lineVerdict = proofGaps.length === 0 ? 'RECOVERABLE_HIGH_CONFIDENCE' : 'NEED_EVIDENCE';
        rebuttalReason = `Co-op deduction disputed with specific defect rebuttal: ${line.specificDefectNote}`;
      } else {
        lineVerdict = 'NEED_EVIDENCE';
        rebuttalReason = `Co-op audit requires signed promotional agreement & specific defect rebuttal.`;
      }
    } else if (line.deductionType === 'RETURN_OVERSHIP' || line.deductionType === 'OTIF_FINE') {
      ruleIds.push('R1P-LINE-DISPUTE');
      if (proofGaps.length === 0 && line.specificDefectNote) {
        lineRecoverable = roundUsd(line.deductedAmountUsd);
        lineVerdict = 'RECOVERABLE_HIGH_CONFIDENCE';
        rebuttalReason = line.specificDefectNote;
      } else {
        lineVerdict = 'NEED_EVIDENCE';
        rebuttalReason = `Additional proof required: ${proofGaps.join(', ') || 'carrier/dock exception note'}.`;
      }
    }

    if (bulkGroupingViolation && lineRecoverable > 0) {
      lineVerdict = 'NEED_EVIDENCE';
      proofGaps.push('SPLIT_BULK_CLAIM_BY_SKU');
      rebuttalReason = `Amazon post-August 2025 rule prohibits grouped bulk claims; split SKU ${line.sku} into standalone line-item dispute. ${rebuttalReason}`;
    }

    recoverableUsd += lineRecoverable;
    lineAudits.push({
      sku: line.sku,
      poNumber: line.poNumber,
      invoiceNumber: line.invoiceNumber,
      deductionType: line.deductionType,
      shortageUnits,
      recoverableUsd: roundUsd(lineRecoverable),
      deductedAmountUsd: roundUsd(line.deductedAmountUsd),
      isMicroDeduction,
      verdict: lineVerdict,
      ruleIds,
      proofGaps,
      rebuttalReason,
    });
  }

  let otifFinding: RetailDeductionAuditResult['otifFinding'] = null;
  if (bundle.otif) {
    const o = bundle.otif;
    totalDeductedUsd += Math.max(0, o.fineAssessedUsd);
    let targetPct = 95;
    let observedPct: number | null = o.onTimePct ?? null;
    if (bundle.retailer === 'WALMART_APDP') {
      const onTimeTarget = o.freightMode === 'COLLECT' ? 98 : 90;
      const inFullTarget = 95;
      const onTimeOk = (o.onTimePct ?? 100) >= onTimeTarget;
      const inFullOk = (o.inFullPct ?? 100) >= inFullTarget;
      targetPct = !onTimeOk ? onTimeTarget : inFullTarget;
      observedPct = !onTimeOk ? (o.onTimePct ?? null) : (o.inFullPct ?? null);
      const expectedPenaltyUsd = onTimeOk && inFullOk ? 0 : roundUsd(o.totalCogsUsd * 0.03);
      if (cutoff.expired) {
        otifFinding = {
          evaluated: true,
          targetPct,
          observedPct,
          expectedPenaltyUsd,
          fineAssessedUsd: roundUsd(o.fineAssessedUsd),
          recoverableUsd: 0,
          reason: `Walmart OTIF 13-month dispute window expired (${cutoff.daysRemaining}d remaining).`,
        };
      } else if (o.retailerFcBacklogDocumented || o.carrierDelayDocumented || (onTimeOk && inFullOk)) {
        const rec = roundUsd(o.fineAssessedUsd);
        recoverableUsd += rec;
        totalChecks += 1;
        passedChecks += 1;
        otifFinding = {
          evaluated: true,
          targetPct,
          observedPct,
          expectedPenaltyUsd: 0,
          fineAssessedUsd: roundUsd(o.fineAssessedUsd),
          recoverableUsd: rec,
          reason: onTimeOk && inFullOk
            ? `Walmart OTIF compliance verified (On-Time >= ${onTimeTarget}%, In-Full >= ${inFullTarget}%). Full 3% COGS fine ($${rec.toFixed(2)}) recoverable.`
            : `Documented ${o.retailerFcBacklogDocumented ? 'retailer FC backlog' : 'collect/carrier exception'} waives Walmart 3% COGS OTIF penalty ($${rec.toFixed(2)}).`,
        };
      } else if (o.fineAssessedUsd > expectedPenaltyUsd) {
        const rec = roundUsd(o.fineAssessedUsd - expectedPenaltyUsd);
        recoverableUsd += rec;
        otifFinding = {
          evaluated: true,
          targetPct,
          observedPct,
          expectedPenaltyUsd,
          fineAssessedUsd: roundUsd(o.fineAssessedUsd),
          recoverableUsd: rec,
          reason: `Walmart OTIF fine ($${o.fineAssessedUsd.toFixed(2)}) exceeds statutory 3% COGS cap ($${expectedPenaltyUsd.toFixed(2)}).`,
        };
      } else {
        otifFinding = {
          evaluated: true,
          targetPct,
          observedPct,
          expectedPenaltyUsd,
          fineAssessedUsd: roundUsd(o.fineAssessedUsd),
          recoverableUsd: 0,
          reason: `Walmart OTIF below target (On-Time target ${onTimeTarget}%, In-Full target ${inFullTarget}%) with no documented exception.`,
        };
      }
    } else {
      // Amazon NA On-Time Shipment 95% target / 3% COGS penalty
      targetPct = 95;
      const ok = (o.onTimePct ?? 100) >= 95;
      const expectedPenaltyUsd = ok ? 0 : roundUsd(o.totalCogsUsd * 0.03);
      if (!cutoff.expired && (ok || o.retailerFcBacklogDocumented || o.carrierDelayDocumented)) {
        const rec = roundUsd(o.fineAssessedUsd);
        recoverableUsd += rec;
        totalChecks += 1;
        passedChecks += 1;
        otifFinding = {
          evaluated: true,
          targetPct,
          observedPct: o.onTimePct ?? null,
          expectedPenaltyUsd: 0,
          fineAssessedUsd: roundUsd(o.fineAssessedUsd),
          recoverableUsd: rec,
          reason: ok
            ? `Amazon NA On-Time Shipment >= 95% target. Full 3% COGS fine ($${rec.toFixed(2)}) recoverable.`
            : `Documented carrier/FC exception waives Amazon On-Time 3% COGS fine ($${rec.toFixed(2)}).`,
        };
      } else {
        otifFinding = {
          evaluated: true,
          targetPct,
          observedPct: o.onTimePct ?? null,
          expectedPenaltyUsd,
          fineAssessedUsd: roundUsd(o.fineAssessedUsd),
          recoverableUsd: 0,
          reason: cutoff.expired
            ? `Amazon 2-year cutoff expired.`
            : `On-Time Shipment below 95% target without documented exception.`,
        };
      }
    }
  }

  totalDeductedUsd = roundUsd(totalDeductedUsd);
  recoverableUsd = roundUsd(Math.min(recoverableUsd, totalDeductedUsd));
  const estimatedContingencyFeeUsd = roundUsd(recoverableUsd * 0.2);
  const netClientRecoveryUsd = roundUsd(recoverableUsd - estimatedContingencyFeeUsd);
  const ruleScore =
    totalChecks === 0 ? (bundle.otif ? 0.92 : 0) : Math.round((passedChecks / totalChecks) * 1000) / 1000;

  let verdict: RetailVerdict;
  if (cutoff.expired) {
    verdict = 'EXPIRED_OR_VALID_DEDUCTION';
  } else if (bulkGroupingViolation || lineAudits.some((l) => l.verdict === 'NEED_EVIDENCE')) {
    verdict = 'NEED_EVIDENCE';
  } else if (recoverableUsd >= totalDeductedUsd && recoverableUsd > 0) {
    verdict = 'RECOVERABLE_HIGH_CONFIDENCE';
  } else if (recoverableUsd > 0) {
    verdict = 'PARTIAL_RECOVERY';
  } else {
    verdict = 'EXPIRED_OR_VALID_DEDUCTION';
  }

  return {
    packId: RETAIL_DEDUCTIONS_PACK_ID,
    packVersion: RETAIL_DEDUCTIONS_PACK_VERSION,
    claimId: bundle.claimId,
    retailer: bundle.retailer,
    verdict,
    totalDeductedUsd,
    recoverableUsd,
    microDeductionCount,
    microDeductionTotalUsd: roundUsd(microDeductionTotalUsd),
    estimatedContingencyFeeUsd,
    netClientRecoveryUsd,
    cutoff,
    ruleScore,
    bulkGroupingViolation,
    missingProofFields: [...new Set(missingProofFields)],
    lineAudits,
    otifFinding,
    disclaimer: RETAIL_DEDUCTIONS_DISCLAIMER,
  };
}

/**
 * Generates submission-ready Retail 1P dispute artifacts:
 * JSON, CSV, HTML rebuttal letter, CRLF-safe .eml, .ics calendar alert,
 * and RFC 8785 + RFC 6962 Merkle evidence proof.
 */
export async function buildRetailDisputeArtifacts(
  bundle: RetailDeductionBundle,
  audit: RetailDeductionAuditResult,
  timestamp = new Date().toISOString()
): Promise<RetailDisputeArtifacts> {
  const payloadObj = {
    schema: 'sentinel-retail-1p-dispute/v4',
    packId: audit.packId,
    claimId: audit.claimId,
    retailer: audit.retailer,
    remittanceId: bundle.remittanceId,
    vendorName: bundle.vendorName,
    verdict: audit.verdict,
    totalDeductedUsd: audit.totalDeductedUsd,
    recoverableUsd: audit.recoverableUsd,
    estimatedContingencyFeeUsd: audit.estimatedContingencyFeeUsd,
    cutoff: audit.cutoff,
    lineItems: audit.lineAudits,
    otifFinding: audit.otifFinding,
    disclaimer: audit.disclaimer,
    generatedAt: timestamp,
  };

  const payloadJson = canonicalizeJcs(payloadObj);
  const bundleJcsSha256 = await jcsSha256Hex(payloadObj);

  const leafPayloads = [
    { kind: 'claim_header', claimId: audit.claimId, retailer: audit.retailer, remittanceId: bundle.remittanceId },
    { kind: 'audit_summary', verdict: audit.verdict, recoverableUsd: audit.recoverableUsd, bundleJcsSha256 },
    ...audit.lineAudits.map((l) => ({ kind: 'line_audit', sku: l.sku, poNumber: l.poNumber, recoverableUsd: l.recoverableUsd })),
  ];
  const tree = await buildMerkleTree(leafPayloads);
  const inclusionProof = await generateInclusionProof(leafPayloads, 1);
  const checkpoint = await createCheckpoint(tree.treeSize, tree.rootHash, { timestamp });

  const csvHeader = [
    'claim_id',
    'retailer',
    'sku',
    'po_number',
    'invoice_number',
    'deduction_type',
    'deducted_usd',
    'recoverable_usd',
    'micro_deduction',
    'verdict',
    'rebuttal_reason',
  ].join(',');
  const csvRows = audit.lineAudits.map((l) =>
    [
      escapeCsv(audit.claimId),
      escapeCsv(audit.retailer),
      escapeCsv(l.sku),
      escapeCsv(l.poNumber),
      escapeCsv(l.invoiceNumber),
      escapeCsv(l.deductionType),
      escapeCsv(l.deductedAmountUsd.toFixed(2)),
      escapeCsv(l.recoverableUsd.toFixed(2)),
      escapeCsv(l.isMicroDeduction),
      escapeCsv(l.verdict),
      escapeCsv(l.rebuttalReason),
    ].join(',')
  );
  const payloadCsv = [csvHeader, ...csvRows].join('\n');

  const linesHtml = audit.lineAudits
    .map(
      (l) =>
        `<tr><td>${escapeHtml(l.sku)}</td><td>${escapeHtml(l.poNumber)}</td><td>${escapeHtml(l.invoiceNumber)}</td><td>$${l.deductedAmountUsd.toFixed(2)}</td><td>$${l.recoverableUsd.toFixed(2)}</td><td>${escapeHtml(l.rebuttalReason)}</td></tr>`
    )
    .join('');

  const rebuttalHtml = [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">',
    `<title>Dispute Rebuttal — ${escapeHtml(audit.claimId)}</title></head>`,
    '<body style="font-family:ui-sans-serif,system-ui,sans-serif;max-width:860px;margin:24px auto;color:#111827">',
    `<h1>${escapeHtml(audit.retailer)} Deduction Dispute Rebuttal</h1>`,
    `<p><strong>Claim ID:</strong> ${escapeHtml(audit.claimId)} | <strong>Remittance:</strong> ${escapeHtml(bundle.remittanceId)} | <strong>Verdict:</strong> ${escapeHtml(audit.verdict)}</p>`,
    `<p><strong>Total Deducted:</strong> $${audit.totalDeductedUsd.toFixed(2)} | <strong>Recoverable:</strong> $${audit.recoverableUsd.toFixed(2)} | <strong>Cutoff:</strong> ${escapeHtml(audit.cutoff.cutoffDate)} (${audit.cutoff.daysRemaining} days remaining)</p>`,
    '<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px">',
    '<thead><tr><th>SKU</th><th>PO#</th><th>Invoice#</th><th>Deducted</th><th>Recoverable</th><th>Specific Defect Rebuttal</th></tr></thead>',
    `<tbody>${linesHtml || `<tr><td colspan="6">${escapeHtml(audit.otifFinding?.reason ?? 'OTIF dispute')}</td></tr>`}</tbody></table>`,
    `<p style="margin-top:16px;font-size:12px;color:#374151"><strong>RFC 6962 Merkle Root:</strong> <code>${escapeHtml(tree.rootHash)}</code></p>`,
    `<p style="font-size:11px;color:#6b7280">${escapeHtml(audit.disclaimer)}</p>`,
    '</body></html>',
  ].join('\n');

  const safeSubject = sanitizeHeaderValue(
    `[DISPUTE ${audit.claimId}] ${audit.retailer} Rebuttal — $${audit.recoverableUsd.toFixed(2)} Recoverable`
  );
  const safeFrom = sanitizeHeaderValue(`${bundle.vendorName} <disputes@example.invalid>`);
  const safeTo = sanitizeHeaderValue(`${audit.retailer} Vendor Deductions <ap-disputes@example.invalid>`);
  const bodyLines = [
    `Claim ID: ${audit.claimId}`,
    `Retailer: ${audit.retailer}`,
    `Remittance ID: ${bundle.remittanceId}`,
    `Verdict: ${audit.verdict}`,
    `Total Deducted: USD ${audit.totalDeductedUsd.toFixed(2)}`,
    `Recoverable Amount: USD ${audit.recoverableUsd.toFixed(2)}`,
    `Dispute Cutoff Date: ${audit.cutoff.cutoffDate} (${audit.cutoff.daysRemaining} days remaining)`,
    `RFC 6962 Merkle Root: ${tree.rootHash}`,
    '',
    'Line-by-Line Rebuttal:',
    ...audit.lineAudits.map(
      (l) => `- SKU ${l.sku} | PO ${l.poNumber} | INV ${l.invoiceNumber} | Recoverable USD ${l.recoverableUsd.toFixed(2)} | ${l.rebuttalReason}`
    ),
    ...(audit.otifFinding ? [`- OTIF Finding: ${audit.otifFinding.reason}`] : []),
    '',
    audit.disclaimer,
  ];
  const rebuttalEml = [
    `From: ${safeFrom}`,
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    `Date: ${new Date(timestamp).toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'X-Sentinel-Merkle-Root: ' + tree.rootHash,
    '',
    ...bodyLines,
  ].join('\r\n');

  const cutoffMs = parseIsoDay(audit.cutoff.cutoffDate);
  const dtStamp = formatIcsDate(parseIsoDay(timestamp.slice(0, 10))) + 'T000000Z';
  const dtStart = formatIcsDate(cutoffMs);
  const dtEnd = formatIcsDate(cutoffMs + 86_400_000);
  const deadlineIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Sentinel Gateway//v4.0 Cash Recovery//EN',
    'BEGIN:VEVENT',
    `UID:sentinel-${audit.claimId}@sentinel-gateway`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${sanitizeHeaderValue(`${audit.retailer} Dispute Cutoff ${audit.claimId} ($${audit.recoverableUsd.toFixed(2)})`)}`,
    `DESCRIPTION:${sanitizeHeaderValue(`Merkle Root ${tree.rootHash} | ${audit.cutoff.windowLabel}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  return {
    payloadJson,
    payloadCsv,
    rebuttalHtml,
    rebuttalEml,
    deadlineIcs,
    merkleRoot: tree.rootHash,
    bundleJcsSha256,
    inclusionProof,
    checkpoint,
  };
}
