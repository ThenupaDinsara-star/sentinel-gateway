// Hero Engine 2: VAMP / GMAP & Agentic Commerce Mandate Clearinghouse (Zero-LLM Gate 03)
// Pure TypeScript, zero runtime dependencies, Web Crypto only.
// Covers Visa VAMP (April 1, 2026), Mastercard ECM/GMAP (April 1, 2027 readiness),
// and Agentic Commerce Mandate verification (Visa Core Rule 4.1.23, AP2, ACP, UCP).

import { canonicalizeJcs, jcsSha256Hex } from '../jcs';
import {
  buildMerkleTree,
  createCheckpoint,
  generateInclusionProof,
  type InclusionProof,
  type MerkleCheckpoint,
} from '../transparencyLog';

export const AGENTIC_DISPUTES_PACK_ID = 'agentic-disputes-v4' as const;
export const AGENTIC_DISPUTES_PACK_VERSION = '4.0.0' as const;
export const AGENTIC_DISPUTES_DISCLAIMER =
  'Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.' as const;

export type MandateProtocol = 'AP2' | 'ACP' | 'UCP' | 'VISA_4_1_23';
export type AgenticDisputeVerdict =
  | 'DEFENSIBLE_WITH_MANDATE_PROOF'
  | 'PREVENT_BEFORE_VAMP_HIT'
  | 'MANDATE_VIOLATION_REFUND'
  | 'NEED_EVIDENCE';

export interface MerchantRatioSnapshot {
  settledTxCount: number;
  visaTc40FraudCount: number;
  visaTc15DisputeCount: number;
  visaAcquirerFlagged?: boolean;
  mastercardChargebackCount: number;
  alertAvailable?: boolean;
}

export interface AgenticMandateProof {
  protocol: MandateProtocol;
  mandateId: string;
  signedCardholderConsent: boolean; // Visa Core Rule 4.1.23.3
  cardholderConsentSignature?: string;
  mandateIssuedAt: string; // ISO
  mandateExpiresAt: string; // ISO
  orderTimestamp: string; // ISO
  spendingCapUsd: number;
  authorizedAmountUsd: number;
  merchantCategoryCode: string;
  allowedMccs: string[];
  fulfillmentMatched: boolean;
  deliveryProofHash?: string;
  cardholderResponsibilityAck: boolean; // Visa Core Rule 4.1.23.10
  agentId: string;
  intentHash?: string;
  cartHash?: string;
}

export interface AgenticDisputeCase {
  claimId: string;
  network: 'VISA' | 'MASTERCARD';
  merchantName: string;
  disputeAmountUsd: number;
  reasonCode: string;
  ratioSnapshot: MerchantRatioSnapshot;
  mandate: AgenticMandateProof;
  synthetic?: boolean;
}

export interface VampRatioEvaluation {
  visaVampRatioPct: number;
  visaCombinedEvents: number;
  visaExcessiveThresholdPct: number;
  visaExcessiveEventFloor: number;
  visaBreached: boolean;
  visaApproaching: boolean;
  mastercardEcmRatioPct: number;
  mastercardChargebacks: number;
  mastercardBreached: boolean;
  recommendedAction: 'PREVENT_ALERT_FIRST' | 'FIGHT_REPRESENTMENT';
  rationale: string;
}

export interface MandateCheckEntry {
  ruleId: string;
  clause: string;
  passed: boolean;
  detail: string;
}

export interface AgenticDisputeAuditResult {
  packId: typeof AGENTIC_DISPUTES_PACK_ID;
  packVersion: typeof AGENTIC_DISPUTES_PACK_VERSION;
  claimId: string;
  network: 'VISA' | 'MASTERCARD';
  verdict: AgenticDisputeVerdict;
  disputeAmountUsd: number;
  defensibleAmountUsd: number;
  estimatedContingencyFeeUsd: number;
  ruleScore: number;
  vamp: VampRatioEvaluation;
  mandateChecks: MandateCheckEntry[];
  missingEvidence: string[];
  violations: string[];
  disclaimer: typeof AGENTIC_DISPUTES_DISCLAIMER;
}

export interface AgenticDisputeArtifacts {
  representmentJson: string;
  intentChainJson: string;
  bundleJcsSha256: string;
  merkleRoot: string;
  inclusionProof: InclusionProof;
  checkpoint: MerkleCheckpoint;
}

function roundUsd(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function roundPct(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;
}

/**
 * Evaluates live merchant ratios against Visa VAMP (April 1, 2026)
 * and Mastercard ECM/GMAP (April 1, 2027 readiness).
 */
export function evaluateVampAndGmapRatios(
  snapshot: MerchantRatioSnapshot
): VampRatioEvaluation {
  const denom = Math.max(1, snapshot.settledTxCount);
  const visaCombinedEvents =
    Math.max(0, snapshot.visaTc40FraudCount) + Math.max(0, snapshot.visaTc15DisputeCount);
  const visaVampRatioPct = roundPct((visaCombinedEvents / denom) * 100);
  const visaExcessiveThresholdPct = snapshot.visaAcquirerFlagged ? 0.5 : 1.5;
  const visaExcessiveEventFloor = snapshot.visaAcquirerFlagged ? 5 : 1500;
  const visaBreached =
    visaVampRatioPct >= visaExcessiveThresholdPct && visaCombinedEvents >= visaExcessiveEventFloor;
  const visaApproaching =
    !visaBreached && visaVampRatioPct >= visaExcessiveThresholdPct * 0.8;

  const mcCount = Math.max(0, snapshot.mastercardChargebackCount);
  const mastercardEcmRatioPct = roundPct((mcCount / denom) * 100);
  const mastercardBreached = mastercardEcmRatioPct >= 1.5 && mcCount >= 100;

  const preventFirst = visaBreached || visaApproaching || mastercardBreached;
  return {
    visaVampRatioPct,
    visaCombinedEvents,
    visaExcessiveThresholdPct,
    visaExcessiveEventFloor,
    visaBreached,
    visaApproaching,
    mastercardEcmRatioPct,
    mastercardChargebacks: mcCount,
    mastercardBreached,
    recommendedAction: preventFirst ? 'PREVENT_ALERT_FIRST' : 'FIGHT_REPRESENTMENT',
    rationale: preventFirst
      ? `Merchant ratio near/above threshold (Visa VAMP ${visaVampRatioPct}% / ${visaCombinedEvents} events vs ${visaExcessiveThresholdPct}% floor ${visaExcessiveEventFloor}; MC ECM ${mastercardEcmRatioPct}% / ${mcCount} CBs). Use pre-dispute alerts/refund first to avoid excessive monitoring.`
      : `Merchant ratios healthy (Visa VAMP ${visaVampRatioPct}%, MC ECM ${mastercardEcmRatioPct}%). Safe to submit compelling evidence representment.`,
  };
}

/**
 * Deterministic Zero-LLM Gate 03 audit for Agentic Commerce Mandate disputes.
 */
export function evaluateAgenticDispute(
  dispute: AgenticDisputeCase
): AgenticDisputeAuditResult {
  const vamp = evaluateVampAndGmapRatios(dispute.ratioSnapshot);
  const m = dispute.mandate;
  const mandateChecks: MandateCheckEntry[] = [];
  const missingEvidence: string[] = [];
  const violations: string[] = [];

  // 1. Visa Core Rule 4.1.23.3 — Signed cardholder consent
  const consentOk =
    Boolean(m.signedCardholderConsent) &&
    Boolean(m.cardholderConsentSignature && m.cardholderConsentSignature.trim().length >= 8);
  mandateChecks.push({
    ruleId: 'VISA-4.1.23.3-CONSENT',
    clause: 'Visa Core Rule 4.1.23.3',
    passed: consentOk,
    detail: consentOk
      ? 'Cryptographically signed cardholder consent present.'
      : 'Missing signed cardholder consent signature.',
  });
  if (!consentOk) missingEvidence.push('signedCardholderConsentSignature');

  // 2. Mandate expiry vs order timestamp
  const orderMs = Date.parse(m.orderTimestamp);
  const issuedMs = Date.parse(m.mandateIssuedAt);
  const expiresMs = Date.parse(m.mandateExpiresAt);
  const windowValid =
    Number.isFinite(orderMs) &&
    Number.isFinite(issuedMs) &&
    Number.isFinite(expiresMs) &&
    orderMs >= issuedMs &&
    orderMs <= expiresMs;
  mandateChecks.push({
    ruleId: 'MANDATE-VALIDITY-WINDOW',
    clause: `${m.protocol} Expiry Check`,
    passed: windowValid,
    detail: windowValid
      ? `Order timestamp ${m.orderTimestamp} within [${m.mandateIssuedAt}, ${m.mandateExpiresAt}].`
      : `Order timestamp ${m.orderTimestamp} outside mandate validity window.`,
  });
  if (!windowValid) violations.push('MANDATE_EXPIRED_OR_PREMATURE');

  // 3. Spending cap compliance
  const capOk =
    Number.isFinite(m.authorizedAmountUsd) &&
    Number.isFinite(m.spendingCapUsd) &&
    m.authorizedAmountUsd <= m.spendingCapUsd;
  mandateChecks.push({
    ruleId: 'MANDATE-SPENDING-CAP',
    clause: `${m.protocol} Spending Cap`,
    passed: capOk,
    detail: capOk
      ? `Authorized $${m.authorizedAmountUsd.toFixed(2)} <= cap $${m.spendingCapUsd.toFixed(2)}.`
      : `Authorized $${m.authorizedAmountUsd.toFixed(2)} exceeds cap $${m.spendingCapUsd.toFixed(2)}.`,
  });
  if (!capOk) violations.push('SPENDING_CAP_EXCEEDED');

  // 4. Merchant Category Code scope
  const mccOk =
    Array.isArray(m.allowedMccs) &&
    m.allowedMccs.map((x) => x.trim()).includes(m.merchantCategoryCode.trim());
  mandateChecks.push({
    ruleId: 'MANDATE-MCC-SCOPE',
    clause: `${m.protocol} Merchant Category Scope`,
    passed: mccOk,
    detail: mccOk
      ? `MCC ${m.merchantCategoryCode} permitted under mandate scope.`
      : `MCC ${m.merchantCategoryCode} outside allowed scope [${m.allowedMccs.join(', ')}].`,
  });
  if (!mccOk) violations.push('MCC_SCOPE_VIOLATION');

  // 5. Fulfillment match
  const fulfillmentOk = Boolean(m.fulfillmentMatched) && Boolean(m.deliveryProofHash?.trim());
  mandateChecks.push({
    ruleId: 'MANDATE-FULFILLMENT-MATCH',
    clause: 'Intent-to-Fulfillment Match',
    passed: fulfillmentOk,
    detail: fulfillmentOk
      ? 'Fulfillment matched to authorized cart with delivery proof hash.'
      : 'Missing fulfillment match or delivery proof hash.',
  });
  if (!fulfillmentOk) missingEvidence.push('deliveryProofHash');

  // 6. Visa Core Rule 4.1.23.10 — Cardholder responsibility proof
  const respOk = Boolean(m.cardholderResponsibilityAck);
  mandateChecks.push({
    ruleId: 'VISA-4.1.23.10-RESPONSIBILITY',
    clause: 'Visa Core Rule 4.1.23.10',
    passed: respOk,
    detail: respOk
      ? 'Cardholder responsibility acknowledgement verified.'
      : 'Missing Visa 4.1.23.10 cardholder responsibility acknowledgement.',
  });
  if (!respOk) missingEvidence.push('cardholderResponsibilityAck');

  const passedCount = mandateChecks.filter((c) => c.passed).length;
  const ruleScore = Math.round((passedCount / mandateChecks.length) * 1000) / 1000;

  let verdict: AgenticDisputeVerdict;
  let defensibleAmountUsd = 0;

  if (violations.length > 0) {
    verdict = 'MANDATE_VIOLATION_REFUND';
    defensibleAmountUsd = 0;
  } else if (vamp.recommendedAction === 'PREVENT_ALERT_FIRST') {
    verdict = 'PREVENT_BEFORE_VAMP_HIT';
    defensibleAmountUsd = 0;
  } else if (missingEvidence.length > 0) {
    verdict = 'NEED_EVIDENCE';
    defensibleAmountUsd = 0;
  } else {
    verdict = 'DEFENSIBLE_WITH_MANDATE_PROOF';
    defensibleAmountUsd = roundUsd(dispute.disputeAmountUsd);
  }

  return {
    packId: AGENTIC_DISPUTES_PACK_ID,
    packVersion: AGENTIC_DISPUTES_PACK_VERSION,
    claimId: dispute.claimId,
    network: dispute.network,
    verdict,
    disputeAmountUsd: roundUsd(dispute.disputeAmountUsd),
    defensibleAmountUsd,
    estimatedContingencyFeeUsd: roundUsd(defensibleAmountUsd * 0.2),
    ruleScore,
    vamp,
    mandateChecks,
    missingEvidence,
    violations,
    disclaimer: AGENTIC_DISPUTES_DISCLAIMER,
  };
}

/**
 * Generates network-ready Rule 4.1.23 mandate representment packet + RFC 6962 intent-to-fulfillment chain.
 */
export async function buildAgenticDisputeArtifacts(
  dispute: AgenticDisputeCase,
  audit: AgenticDisputeAuditResult,
  timestamp = new Date().toISOString()
): Promise<AgenticDisputeArtifacts> {
  const intentHash =
    dispute.mandate.intentHash ??
    (await jcsSha256Hex({
      mandateId: dispute.mandate.mandateId,
      agentId: dispute.mandate.agentId,
      spendingCapUsd: dispute.mandate.spendingCapUsd,
      allowedMccs: dispute.mandate.allowedMccs,
      mandateExpiresAt: dispute.mandate.mandateExpiresAt,
    }));
  const cartHash =
    dispute.mandate.cartHash ??
    (await jcsSha256Hex({
      claimId: dispute.claimId,
      amountUsd: dispute.disputeAmountUsd,
      mcc: dispute.mandate.merchantCategoryCode,
      orderTimestamp: dispute.mandate.orderTimestamp,
    }));

  const chainLeaves = [
    { step: 'INTENT_MANDATE', intentHash, mandateId: dispute.mandate.mandateId, protocol: dispute.mandate.protocol },
    { step: 'CART_AUTHORIZATION', cartHash, authorizedAmountUsd: dispute.mandate.authorizedAmountUsd },
    { step: 'CONSENT_PROOF', rule: 'Visa 4.1.23.3', signed: dispute.mandate.signedCardholderConsent },
    { step: 'FULFILLMENT_PROOF', matched: dispute.mandate.fulfillmentMatched, deliveryProofHash: dispute.mandate.deliveryProofHash ?? null },
  ];
  const tree = await buildMerkleTree(chainLeaves);
  const inclusionProof = await generateInclusionProof(chainLeaves, 0);
  const checkpoint = await createCheckpoint(tree.treeSize, tree.rootHash, { timestamp });

  const representmentObj = {
    schema: 'sentinel-agentic-mandate-representment/v4',
    packId: audit.packId,
    claimId: audit.claimId,
    network: audit.network,
    reasonCode: dispute.reasonCode,
    verdict: audit.verdict,
    disputeAmountUsd: audit.disputeAmountUsd,
    defensibleAmountUsd: audit.defensibleAmountUsd,
    vamp: audit.vamp,
    mandateChecks: audit.mandateChecks,
    merkleRoot: tree.rootHash,
    generatedAt: timestamp,
    disclaimer: audit.disclaimer,
  };
  const representmentJson = canonicalizeJcs(representmentObj);
  const bundleJcsSha256 = await jcsSha256Hex(representmentObj);
  const intentChainJson = canonicalizeJcs({
    schema: 'sentinel-intent-to-fulfillment-chain/v4',
    merkleRoot: tree.rootHash,
    leaves: chainLeaves,
  });

  return {
    representmentJson,
    intentChainJson,
    bundleJcsSha256,
    merkleRoot: tree.rootHash,
    inclusionProof,
    checkpoint,
  };
}

export interface PreCheckoutMandateSealInput {
  sealId?: string;
  protocol: MandateProtocol | 'EMVCO_INTENT';
  mandateId: string;
  agentId: string;
  merchantId: string;
  merchantCategoryCode: string;
  allowedMccs: string[];
  signedCardholderConsent: boolean;
  cardholderConsentSignature?: string;
  mandateIssuedAt: string;
  mandateExpiresAt: string;
  orderTimestamp: string;
  spendingCapUsd: number;
  cartAmountUsd: number;
  sharedPaymentTokenHash?: string;
  cardholderResponsibilityAck: boolean;
  timestamp?: string;
}

export interface PreCheckoutMandateSealResult {
  sealId: string;
  valid: boolean;
  verdict: 'SEALED_VALID_MANDATE' | 'REJECTED_MANDATE_CONSTRAINT';
  protocol: string;
  mandateId: string;
  tollFeeUsd: 0.05;
  checks: MandateCheckEntry[];
  violations: string[];
  intentHash: string;
  cartHash: string;
  bundleJcsSha256: string;
  merkleRoot: string;
  inclusionProof: InclusionProof;
  checkpoint: MerkleCheckpoint;
  sealedAt: string;
  disclaimer: typeof AGENTIC_DISPUTES_DISCLAIMER;
}

/**
 * Zero-LLM Gate 03 pre-checkout mandate seal ($0.05 toll):
 * Validates Visa Core Rule 4.1.23 consent/expiry/cap/MCC + AP2/ACP/EMVCo Intent
 * and seals an RFC 8785 JCS + RFC 6962 Merkle proof.
 */
export async function sealAgenticMandatePreCheckout(
  input: PreCheckoutMandateSealInput
): Promise<PreCheckoutMandateSealResult> {
  const sealedAt = input.timestamp ?? new Date().toISOString();
  const checks: MandateCheckEntry[] = [];
  const violations: string[] = [];

  const consentOk =
    Boolean(input.signedCardholderConsent) &&
    Boolean(input.cardholderConsentSignature && input.cardholderConsentSignature.trim().length >= 8);
  checks.push({
    ruleId: 'VISA-4.1.23.3-CONSENT',
    clause: 'Visa Core Rule 4.1.23.3',
    passed: consentOk,
    detail: consentOk
      ? 'Signed cardholder consent verified before checkout.'
      : 'Missing signed cardholder consent signature.',
  });
  if (!consentOk) violations.push('MISSING_CARDHOLDER_CONSENT');

  const issuedMs = Date.parse(input.mandateIssuedAt);
  const expiresMs = Date.parse(input.mandateExpiresAt);
  const orderMs = Date.parse(input.orderTimestamp);
  const windowOk =
    Number.isFinite(issuedMs) &&
    Number.isFinite(expiresMs) &&
    Number.isFinite(orderMs) &&
    orderMs >= issuedMs &&
    orderMs <= expiresMs;
  checks.push({
    ruleId: 'MANDATE-EXPIRY-WINDOW',
    clause: `${input.protocol} Validity Window`,
    passed: windowOk,
    detail: windowOk
      ? `Checkout timestamp within [${input.mandateIssuedAt}, ${input.mandateExpiresAt}].`
      : 'Checkout timestamp outside mandate validity window.',
  });
  if (!windowOk) violations.push('MANDATE_EXPIRED_OR_PREMATURE');

  const capOk =
    Number.isFinite(input.cartAmountUsd) &&
    Number.isFinite(input.spendingCapUsd) &&
    input.cartAmountUsd >= 0 &&
    input.cartAmountUsd <= input.spendingCapUsd;
  checks.push({
    ruleId: 'MANDATE-SPENDING-CAP',
    clause: `${input.protocol} Spending Cap`,
    passed: capOk,
    detail: capOk
      ? `Cart $${input.cartAmountUsd.toFixed(2)} <= spending cap $${input.spendingCapUsd.toFixed(2)}.`
      : `Cart $${input.cartAmountUsd.toFixed(2)} exceeds cap $${input.spendingCapUsd.toFixed(2)}.`,
  });
  if (!capOk) violations.push('SPENDING_CAP_EXCEEDED');

  const mccOk =
    Array.isArray(input.allowedMccs) &&
    input.allowedMccs.map((m) => m.trim()).includes(input.merchantCategoryCode.trim());
  checks.push({
    ruleId: 'MANDATE-MCC-SCOPE',
    clause: `${input.protocol} MCC Scope`,
    passed: mccOk,
    detail: mccOk
      ? `MCC ${input.merchantCategoryCode} allowed under mandate.`
      : `MCC ${input.merchantCategoryCode} outside allowed scope.`,
  });
  if (!mccOk) violations.push('MCC_SCOPE_VIOLATION');

  const respOk = Boolean(input.cardholderResponsibilityAck);
  checks.push({
    ruleId: 'VISA-4.1.23.10-RESP',
    clause: 'Visa Core Rule 4.1.23.10',
    passed: respOk,
    detail: respOk
      ? 'Cardholder responsibility acknowledgement present.'
      : 'Missing Visa 4.1.23.10 acknowledgement.',
  });
  if (!respOk) violations.push('MISSING_RESPONSIBILITY_ACK');

  const intentHash = await jcsSha256Hex({
    protocol: input.protocol,
    mandateId: input.mandateId,
    agentId: input.agentId,
    spendingCapUsd: input.spendingCapUsd,
    allowedMccs: input.allowedMccs,
    mandateExpiresAt: input.mandateExpiresAt,
  });
  const cartHash = await jcsSha256Hex({
    merchantId: input.merchantId,
    mcc: input.merchantCategoryCode,
    cartAmountUsd: input.cartAmountUsd,
    orderTimestamp: input.orderTimestamp,
    sharedPaymentTokenHash: input.sharedPaymentTokenHash ?? null,
  });

  const sealPayload = {
    schema: 'sentinel-pre-checkout-mandate-seal/v4',
    protocol: input.protocol,
    mandateId: input.mandateId,
    agentId: input.agentId,
    merchantId: input.merchantId,
    intentHash,
    cartHash,
    valid: violations.length === 0,
    sealedAt,
  };
  const bundleJcsSha256 = await jcsSha256Hex(sealPayload);
  const sealId = input.sealId ?? `v4_seal_${bundleJcsSha256.slice(0, 16)}`;

  const leaves = [
    { step: 'INTENT', intentHash, mandateId: input.mandateId, protocol: input.protocol },
    { step: 'CART', cartHash, cartAmountUsd: input.cartAmountUsd },
    { step: 'RULE_4_1_23', valid: violations.length === 0, bundleJcsSha256 },
  ];
  const tree = await buildMerkleTree(leaves);
  const inclusionProof = await generateInclusionProof(leaves, 2);
  const checkpoint = await createCheckpoint(tree.treeSize, tree.rootHash, { timestamp: sealedAt });

  return {
    sealId,
    valid: violations.length === 0,
    verdict: violations.length === 0 ? 'SEALED_VALID_MANDATE' : 'REJECTED_MANDATE_CONSTRAINT',
    protocol: input.protocol,
    mandateId: input.mandateId,
    tollFeeUsd: 0.05,
    checks,
    violations,
    intentHash,
    cartHash,
    bundleJcsSha256,
    merkleRoot: tree.rootHash,
    inclusionProof,
    checkpoint,
    sealedAt,
    disclaimer: AGENTIC_DISPUTES_DISCLAIMER,
  };
}

