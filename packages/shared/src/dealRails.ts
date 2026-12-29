/**
 * Sentinel Gateway v6.0.0-autonomous-engine — Locked Commercial Deal Engine
 * Single source of truth imported by Worker, Web UI, CLI, and invoicing.
 *
 * ZERO linear SaaS monthly fees ($49/mo, $250/mo, $299/mo permanently purged).
 * The ONLY permitted $49 figure is the Rail 3 Amazon 1P micro-claim flat fee (< $500 claims).
 */

export const FOUNDING_10_TOTAL_SLOTS = 10;
export const FOUNDING_10_CLOSE_UTC = '2027-03-01T00:00:00.000Z';
export const MASTERCARD_GMAP_UTC = '2027-04-01T00:00:00.000Z';
export const CHARGEFLOW_PREVENT_EFFECTIVE_UTC = '2027-01-01T00:00:00.000Z';
export const STATE_4_WIRE_THRESHOLD_USD = 2500;
export const ANNUAL_PREPAID_DISCOUNT_PCT = 15;
export const AMAZON_1P_MICRO_CLAIM_THRESHOLD_USD = 500;
export const AMAZON_1P_MICRO_CLAIM_FLAT_FEE_USD = 49;

export type DealRailId = 'rail_1a_psp_vas' | 'rail_1b_hybrid' | 'rail_2_oem' | 'rail_3_amazon_1p';

export interface Rail1ABreakdown {
  rail: 'rail_1a_psp_vas';
  tier: 'founding_10' | 'standard';
  aovUsd: number;
  monthlyTx: number;
  feePerTx: number;
  sentinelSharePerTx: number;
  pspSharePerTx: number;
  monthlyGrossUsd: number;
  monthlySentinelUsd: number;
  monthlyPspProfitUsd: number;
  annualSentinelUsd: number;
  annualPspProfitUsd: number;
  founding24MoAdvantageUsd: number;
  anchorWarrantNote: string;
}

export interface Rail1BBreakdown {
  rail: 'rail_1b_hybrid';
  monthlyTx: number;
  disputeRate: number;
  winRate: number;
  aovUsd: number;
  sentinelFlatPerTx: number;
  pspFlatPerTx: number;
  totalFlatPerTx: number;
  wonDisputesPerMonth: number;
  monthlySentinelUsd: number;
  monthlyPspProfitUsd: number;
  annualSentinelUsd: number;
  annualPspProfitUsd: number;
}

export interface RailComparatorResult {
  rail1a: Rail1ABreakdown;
  rail1aStandard: Rail1ABreakdown;
  rail1b: Rail1BBreakdown;
  chargeflowPreventMonthlyUsd: number; // $0.10/scan effective Jan 1, 2027
  stripeCbpMonthlyUsd: number; // 0.40% of GMV
  recommendedRail: 'rail_1a_psp_vas' | 'rail_1b_hybrid';
}

export interface Rail2OemBreakdown {
  rail: 'rail_2_oem';
  licenseFeeUsd: 0;
  wholesaleSealUsd: 0.08;
  revShareOfPartnerWinFeePct: 20;
  effectiveGrossWinPct: 5;
}

export interface Rail3AmazonBreakdown {
  rail: 'rail_3_amazon_1p';
  mode: 'agency' | 'direct';
  brandsCount: number;
  annualLeakLowUsd: number;
  annualLeakHighUsd: number;
  shortageLowUsd: number;
  shortageHighUsd: number;
  brandSharePct: number;
  sentinelSharePct: number;
  agencySharePct: number;
  microClaimFlatFeeUsd: typeof AMAZON_1P_MICRO_CLAIM_FLAT_FEE_USD;
  microClaimThresholdUsd: typeof AMAZON_1P_MICRO_CLAIM_THRESHOLD_USD;
  modeledAnnualSentinelUsd: number;
  modeledAnnualAgencyProfitUsd: number;
}

export interface BillingRailDecision {
  monthlyBillUsd: number;
  recommendedRail: 'polar_2026_10' | 'wire_ach_flat' | 'x402_base_usdc';
  polarApiVersion: '2026-10';
  polarFeeMonthlyUsd: number;
  wireFeeMonthlyUsd: number;
  annualSavingsVsPolarUsd: number;
  x402Enabled: boolean;
  prepaidAnnualCreditDiscountPct: number;
  prepaidAnnualNetUsd: number;
}

const KNOWN_OEM_SIGNATURES = [
  'chargebacks911',
  'chargeflow',
  'justt',
  'riskified',
  'signifyd',
  'midigator',
  'ethoca',
  'verifi',
  'kount',
  'disputifier',
] as const;

export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function computeRail1A(
  aovUsd: number,
  monthlyTx: number,
  tier: 'founding_10' | 'standard'
): Rail1ABreakdown {
  const safeAov = Math.max(0, Number.isFinite(aovUsd) ? aovUsd : 250);
  const safeTx = Math.max(0, Number.isFinite(monthlyTx) ? Math.floor(monthlyTx) : 100_000);
  const feePerTx = round4(Math.min(0.35, Math.max(0.075, safeAov * 0.0015)));

  const sentinelSharePerTx =
    tier === 'founding_10'
      ? round4(Math.min(0.25, safeAov * 0.001))
      : round4(Math.min(0.29, safeAov * 0.0012));
  const pspSharePerTx = round4(Math.max(0, feePerTx - sentinelSharePerTx));

  const monthlyGrossUsd = roundCents(feePerTx * safeTx);
  const monthlySentinelUsd = roundCents(sentinelSharePerTx * safeTx);
  const monthlyPspProfitUsd = roundCents(pspSharePerTx * safeTx);

  // Founding 10 24-month lock advantage vs Standard at the same tx/AOV volume
  const stdSentinel = Math.min(0.29, safeAov * 0.0012);
  const stdPsp = Math.max(0, feePerTx - stdSentinel);
  const founding24MoAdvantageUsd = roundCents((pspSharePerTx - stdPsp) * safeTx * 24);

  return {
    rail: 'rail_1a_psp_vas',
    tier,
    aovUsd: safeAov,
    monthlyTx: safeTx,
    feePerTx,
    sentinelSharePerTx,
    pspSharePerTx,
    monthlyGrossUsd,
    monthlySentinelUsd,
    monthlyPspProfitUsd,
    annualSentinelUsd: roundCents(monthlySentinelUsd * 12),
    annualPspProfitUsd: roundCents(monthlyPspProfitUsd * 12),
    founding24MoAdvantageUsd: Math.max(0, founding24MoAdvantageUsd),
    anchorWarrantNote:
      'Optional 0.10%-0.25% Anchor Warrant vests strictly AFTER $50,000,000+ live GMV clears through Sentinel Gateway.',
  };
}

export function computeRail1B(
  aovUsd: number,
  monthlyTx: number,
  disputeRate = 0.006,
  winRate = 0.65
): Rail1BBreakdown {
  const safeAov = Math.max(0, Number.isFinite(aovUsd) ? aovUsd : 120);
  const safeTx = Math.max(0, Number.isFinite(monthlyTx) ? Math.floor(monthlyTx) : 100_000);
  const safeDisputeRate = Math.min(0.2, Math.max(0, disputeRate));
  const safeWinRate = Math.min(1, Math.max(0, winRate));

  const wonDisputesPerMonth = safeTx * safeDisputeRate * safeWinRate;
  const sentinelFlatPerTx = 0.08;
  const pspFlatPerTx = 0.04;
  const monthlySentinelUsd = roundCents(safeTx * sentinelFlatPerTx + wonDisputesPerMonth * safeAov * 0.12);
  const monthlyPspProfitUsd = roundCents(safeTx * pspFlatPerTx + wonDisputesPerMonth * safeAov * 0.03);

  return {
    rail: 'rail_1b_hybrid',
    monthlyTx: safeTx,
    disputeRate: safeDisputeRate,
    winRate: safeWinRate,
    aovUsd: safeAov,
    sentinelFlatPerTx,
    pspFlatPerTx,
    totalFlatPerTx: 0.12,
    wonDisputesPerMonth: roundCents(wonDisputesPerMonth),
    monthlySentinelUsd,
    monthlyPspProfitUsd,
    annualSentinelUsd: roundCents(monthlySentinelUsd * 12),
    annualPspProfitUsd: roundCents(monthlyPspProfitUsd * 12),
  };
}

export function computeRailComparator(
  aovUsd: number,
  monthlyTx: number,
  foundingOpen = true,
  disputeRate = 0.006,
  winRate = 0.65
): RailComparatorResult {
  const rail1a = computeRail1A(aovUsd, monthlyTx, foundingOpen ? 'founding_10' : 'standard');
  const rail1aStandard = computeRail1A(aovUsd, monthlyTx, 'standard');
  const rail1b = computeRail1B(aovUsd, monthlyTx, disputeRate, winRate);
  const chargeflowPreventMonthlyUsd = roundCents(Math.max(0, monthlyTx) * 0.1);
  const stripeCbpMonthlyUsd = roundCents(Math.max(0, aovUsd) * Math.max(0, monthlyTx) * 0.004);
  const recommendedRail = aovUsd >= 120 ? 'rail_1a_psp_vas' : 'rail_1b_hybrid';

  return {
    rail1a,
    rail1aStandard,
    rail1b,
    chargeflowPreventMonthlyUsd,
    stripeCbpMonthlyUsd,
    recommendedRail,
  };
}

export function getRail2OemTerms(): Rail2OemBreakdown {
  return {
    rail: 'rail_2_oem',
    licenseFeeUsd: 0,
    wholesaleSealUsd: 0.08,
    revShareOfPartnerWinFeePct: 20,
    effectiveGrossWinPct: 5,
  };
}

export function detectOemPlatformSignature(input: string | null | undefined): string | null {
  if (!input) return null;
  const lower = input.toLowerCase();
  for (const sig of KNOWN_OEM_SIGNATURES) {
    if (lower.includes(sig)) return sig;
  }
  return null;
}

export function computeRail3Amazon1P(
  annualVendorRevenueUsd: number,
  mode: 'agency' | 'direct' = 'agency',
  brandsCount = 20
): Rail3AmazonBreakdown {
  const safeRev = Math.max(0, Number.isFinite(annualVendorRevenueUsd) ? annualVendorRevenueUsd : 10_000_000);
  const safeBrands = Math.max(1, Math.floor(brandsCount || 1));
  const annualLeakLowUsd = roundCents(safeRev * 0.03);
  const annualLeakHighUsd = roundCents(safeRev * 0.11);
  const shortageLowUsd = roundCents(safeRev * 0.005);
  const shortageHighUsd = roundCents(safeRev * 0.03);

  const brandSharePct = mode === 'agency' ? 80 : 82;
  const sentinelSharePct = mode === 'agency' ? 15 : 18;
  const agencySharePct = mode === 'agency' ? 5 : 0;

  // Baseline modeled recovery per 20-brand agency = $398,520 Sentinel / $132,840 Agency
  const scaleFactor = safeBrands / 20;
  const modeledAnnualSentinelUsd =
    mode === 'agency'
      ? roundCents(398_520 * scaleFactor)
      : roundCents(((shortageLowUsd + shortageHighUsd) / 2) * 0.18);
  const modeledAnnualAgencyProfitUsd = mode === 'agency' ? roundCents(132_840 * scaleFactor) : 0;

  return {
    rail: 'rail_3_amazon_1p',
    mode,
    brandsCount: safeBrands,
    annualLeakLowUsd,
    annualLeakHighUsd,
    shortageLowUsd,
    shortageHighUsd,
    brandSharePct,
    sentinelSharePct,
    agencySharePct,
    microClaimFlatFeeUsd: AMAZON_1P_MICRO_CLAIM_FLAT_FEE_USD,
    microClaimThresholdUsd: AMAZON_1P_MICRO_CLAIM_THRESHOLD_USD,
    modeledAnnualSentinelUsd,
    modeledAnnualAgencyProfitUsd,
  };
}

export function selectBillingRail(
  monthlyBillUsd: number,
  options?: { treasuryWalletBound?: boolean; prepaidAnnualCredit?: boolean }
): BillingRailDecision {
  const safeBill = Math.max(0, Number.isFinite(monthlyBillUsd) ? monthlyBillUsd : 0);
  const x402Enabled = Boolean(options?.treasuryWalletBound);
  const useWire = safeBill >= STATE_4_WIRE_THRESHOLD_USD;
  const polarFeeMonthlyUsd = roundCents(safeBill * 0.034 + (safeBill > 0 ? 0.3 : 0));
  const wireFeeMonthlyUsd = safeBill > 0 ? 25 : 0;
  const annualSavingsVsPolarUsd = useWire
    ? roundCents(Math.max(0, (polarFeeMonthlyUsd - wireFeeMonthlyUsd) * 12))
    : 0;
  const discountPct = options?.prepaidAnnualCredit ? ANNUAL_PREPAID_DISCOUNT_PCT : 0;
  const prepaidAnnualNetUsd = roundCents(safeBill * 12 * (1 - discountPct / 100));

  return {
    monthlyBillUsd: roundCents(safeBill),
    recommendedRail: useWire ? 'wire_ach_flat' : 'polar_2026_10',
    polarApiVersion: '2026-10',
    polarFeeMonthlyUsd,
    wireFeeMonthlyUsd,
    annualSavingsVsPolarUsd,
    x402Enabled,
    prepaidAnnualCreditDiscountPct: discountPct,
    prepaidAnnualNetUsd,
  };
}

export function computePartnerReferralAnnualUsd(
  partnerType: 'agency' | 'psp_referrer',
  count = 1
): { label: string; annualPartnerProfitUsd: number } {
  const safeCount = Math.max(1, Math.floor(count || 1));
  if (partnerType === 'agency') {
    return {
      label: `${safeCount * 20} managed brands (Rail 3 · 5% gross)`,
      annualPartnerProfitUsd: roundCents(132_840 * safeCount),
    };
  }
  return {
    label: `${safeCount} referred 100K tx/mo PSP(s) (Rail 1A · 2 bps cap $0.05/tx)`,
    annualPartnerProfitUsd: roundCents(60_000 * safeCount),
  };
}

export function computeCountdown(targetIsoUtc: string, nowMs = Date.now()): {
  targetUtc: string;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  closed: boolean;
} {
  const targetMs = Date.parse(targetIsoUtc);
  const diff = Math.max(0, targetMs - nowMs);
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  return { targetUtc: targetIsoUtc, remainingMs: diff, days, hours, minutes, closed: diff === 0 };
}
