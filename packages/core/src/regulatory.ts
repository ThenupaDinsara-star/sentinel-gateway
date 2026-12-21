/**
 * UAE E-Invoicing Regulatory Context Engine
 *
 * Pure, deterministic, zero-dependency rules covering:
 * - Ministerial Decision No. 197 of 2026 (24-month VAT Tax Group intra-group exclusion)
 * - MoF phased rollout schedule (Phase 1, Phase 2, B2G)
 * - Cabinet Decision No. 173 of 2026 administrative penalty exposure estimates
 */

export type MandatePhase =
  | 'PHASE_1'
  | 'PHASE_2'
  | 'B2G'
  | 'EXCLUDED_TAX_GROUP_INTRA_GROUP';

export interface MandateScopeInput {
  annualRevenueAed?: number;
  isB2G?: boolean;
  vat_tax_group_intra_group?: boolean;
  isThirdPartySale?: boolean; // defaults true if !vat_tax_group_intra_group
  issueDate?: string; // YYYY-MM-DD
}

export interface MandateScopeResult {
  phase: MandatePhase;
  go_live_date: '2027-01-01' | '2027-07-01' | '2027-10-01';
  asp_appointment_deadline: string | null; // '2027-03-31' for Phase 2
  in_scope: boolean;
  vat_tax_group_intra_group: boolean;
  exclusion_window: { from: '2027-01-01'; to: '2028-12-31'; months: 24 } | null;
  third_party_sales_in_scope: true;
  authority: 'MD_197_2026_AND_MOF_PHASED_ROLLOUT';
  note: string;
}

export interface PenaltyRiskInput {
  missingAsp?: boolean;
  missingAspMonths?: number; // months late beyond deadline
  rejectedOrMissingDocs?: number; // e-invoices or e-credit notes
  lateDataUpdateDays?: number; // days late updating registered data
  monthlyVolume?: number; // optional fallback for breach docs when rejectedOrMissingDocs omitted
  breachCount?: number;
}

export interface PenaltyRiskResult {
  currency: 'AED';
  estimate_total_aed: number;
  missing_asp_exposure_aed: number;
  rejected_documents_exposure_aed: number;
  late_data_update_exposure_aed: number;
  statutory_basis: 'Cabinet Decision No. 173 of 2026';
  disclaimer: 'Statutory exposure estimate only — not legal or tax advice.';
  breakdown: {
    missing_asp_months: number;
    rejected_or_missing_docs: number;
    late_data_update_days: number;
  };
}

export interface RegulatoryContext {
  mandate_scope: MandateScopeResult;
  penalty_risk: PenaltyRiskResult;
}

const AUTHORITY = 'MD_197_2026_AND_MOF_PHASED_ROLLOUT' as const;
const STATUTORY_BASIS = 'Cabinet Decision No. 173 of 2026' as const;
const DISCLAIMER = 'Statutory exposure estimate only — not legal or tax advice.' as const;

const PHASE_1_REVENUE_THRESHOLD_AED = 50_000_000;
const PHASE_1_GO_LIVE_DATE = '2027-01-01' as const;
const PHASE_2_GO_LIVE_DATE = '2027-07-01' as const;
const PHASE_2_ASP_DEADLINE = '2027-03-31' as const;
const B2G_GO_LIVE_DATE = '2027-10-01' as const;
const EXCLUSION_WINDOW_END = '2028-12-31' as const;

const MISSING_ASP_BASE_AED = 5_000;
const MISSING_ASP_MONTHLY_AED = 5_000;
const MISSING_ASP_CAP_AED = 50_000;

const REJECTED_DOC_UNIT_AED = 100;
const REJECTED_DOC_CAP_AED = 5_000;

const LATE_DATA_UPDATE_DAILY_AED = 250;
const LATE_DATA_UPDATE_CAP_AED = 5_000;

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

function createExclusionWindow(): { from: '2027-01-01'; to: '2028-12-31'; months: 24 } {
  return { from: '2027-01-01', to: '2028-12-31', months: 24 };
}

function extractIsoDate(value: string | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  const match = ISO_DATE_PREFIX_RE.exec(trimmed);
  return match ? match[0] : null;
}

function normalizeNonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

/**
 * Classifies a trade transaction or entity under Ministerial Decision No. 197 of 2026
 * and the UAE MoF phased e-invoicing rollout schedule.
 */
export function evaluateMandateScope(input?: MandateScopeInput): MandateScopeResult {
  const isIntraGroup = input?.vat_tax_group_intra_group === true;
  const isThirdPartySale =
    input?.isThirdPartySale !== undefined ? input.isThirdPartySale : !isIntraGroup;

  if (isIntraGroup && isThirdPartySale !== true) {
    const issueDate = extractIsoDate(input?.issueDate);
    const windowElapsed = issueDate !== null && issueDate > EXCLUSION_WINDOW_END;

    return {
      phase: 'EXCLUDED_TAX_GROUP_INTRA_GROUP',
      go_live_date: PHASE_1_GO_LIVE_DATE,
      asp_appointment_deadline: null,
      in_scope: windowElapsed,
      vat_tax_group_intra_group: true,
      exclusion_window: createExclusionWindow(),
      third_party_sales_in_scope: true,
      authority: AUTHORITY,
      note: windowElapsed
        ? 'MD 197/2026 24-month VAT Tax Group intra-group exclusion window (2027-01-01 to 2028-12-31) has elapsed; transaction is back in scope. Third-party sales remain in scope throughout.'
        : 'Excluded from UAE e-invoicing mandate for 24 months (2027-01-01 to 2028-12-31) under Ministerial Decision No. 197 of 2026 for VAT Tax Group intra-group supplies; third-party sales remain in scope.',
    };
  }

  const thirdPartyCaveat = isIntraGroup
    ? ' Third-party sales remain in scope regardless of VAT Tax Group membership.'
    : '';

  if (input?.isB2G === true) {
    return {
      phase: 'B2G',
      go_live_date: B2G_GO_LIVE_DATE,
      asp_appointment_deadline: null,
      in_scope: true,
      vat_tax_group_intra_group: isIntraGroup,
      exclusion_window: null,
      third_party_sales_in_scope: true,
      authority: AUTHORITY,
      note: `In scope under UAE MoF B2G rollout phase (go-live 2027-10-01).${thirdPartyCaveat}`,
    };
  }

  const rawRevenue = input?.annualRevenueAed;
  if (typeof rawRevenue !== 'number' || !Number.isFinite(rawRevenue) || rawRevenue < 0) {
    return {
      phase: 'PHASE_1',
      go_live_date: PHASE_1_GO_LIVE_DATE,
      asp_appointment_deadline: null,
      in_scope: true,
      vat_tax_group_intra_group: isIntraGroup,
      exclusion_window: null,
      third_party_sales_in_scope: true,
      authority: AUTHORITY,
      note: `Phase 1 threshold (>= AED 50M, go-live 2027-01-01) assumed pending annual revenue input.${thirdPartyCaveat}`,
    };
  }

  if (rawRevenue >= PHASE_1_REVENUE_THRESHOLD_AED) {
    return {
      phase: 'PHASE_1',
      go_live_date: PHASE_1_GO_LIVE_DATE,
      asp_appointment_deadline: null,
      in_scope: true,
      vat_tax_group_intra_group: isIntraGroup,
      exclusion_window: null,
      third_party_sales_in_scope: true,
      authority: AUTHORITY,
      note: `In scope under UAE MoF Phase 1 (annual revenue >= AED 50M, go-live 2027-01-01).${thirdPartyCaveat}`,
    };
  }

  return {
    phase: 'PHASE_2',
    go_live_date: PHASE_2_GO_LIVE_DATE,
    asp_appointment_deadline: PHASE_2_ASP_DEADLINE,
    in_scope: true,
    vat_tax_group_intra_group: isIntraGroup,
    exclusion_window: null,
    third_party_sales_in_scope: true,
    authority: AUTHORITY,
    note: `In scope under UAE MoF Phase 2 (annual revenue < AED 50M, ASP appointment deadline 2027-03-31, go-live 2027-07-01).${thirdPartyCaveat}`,
  };
}

/**
 * Computes statutory administrative penalty exposure estimates under
 * Cabinet Decision No. 173 of 2026. All numeric inputs are defensively clamped.
 */
export function calculatePenaltyRisk(input?: PenaltyRiskInput): PenaltyRiskResult {
  const missingAspMonths = normalizeNonNegativeInt(input?.missingAspMonths);
  const missingAspTriggered = input?.missingAsp === true || missingAspMonths > 0;
  const missingAspExposure = missingAspTriggered
    ? Math.min(MISSING_ASP_BASE_AED + missingAspMonths * MISSING_ASP_MONTHLY_AED, MISSING_ASP_CAP_AED)
    : 0;

  let rejectedOrMissingDocs = 0;
  if (input?.rejectedOrMissingDocs !== undefined) {
    rejectedOrMissingDocs = normalizeNonNegativeInt(input.rejectedOrMissingDocs);
  } else {
    const safeBreachCount = normalizeNonNegativeInt(input?.breachCount);
    if (safeBreachCount > 0) {
      const safeMonthlyVolume = normalizeNonNegativeInt(input?.monthlyVolume);
      rejectedOrMissingDocs = Math.max(1, safeMonthlyVolume);
    }
  }
  const rejectedDocsExposure = Math.min(
    rejectedOrMissingDocs * REJECTED_DOC_UNIT_AED,
    REJECTED_DOC_CAP_AED
  );

  const lateDataUpdateDays = normalizeNonNegativeInt(input?.lateDataUpdateDays);
  const lateDataUpdateExposure = Math.min(
    lateDataUpdateDays * LATE_DATA_UPDATE_DAILY_AED,
    LATE_DATA_UPDATE_CAP_AED
  );

  const estimateTotalAed =
    missingAspExposure + rejectedDocsExposure + lateDataUpdateExposure;

  return {
    currency: 'AED',
    estimate_total_aed: estimateTotalAed,
    missing_asp_exposure_aed: missingAspExposure,
    rejected_documents_exposure_aed: rejectedDocsExposure,
    late_data_update_exposure_aed: lateDataUpdateExposure,
    statutory_basis: STATUTORY_BASIS,
    disclaimer: DISCLAIMER,
    breakdown: {
      missing_asp_months: missingAspMonths,
      rejected_or_missing_docs: rejectedOrMissingDocs,
      late_data_update_days: lateDataUpdateDays,
    },
  };
}

/**
 * Evaluates combined mandate scope and penalty exposure context for a trade document.
 */
export function evaluateRegulatoryContext(
  doc?: {
    issueDate?: string;
    monthlyVolume?: number;
    vat_tax_group_intra_group?: boolean;
    annualRevenueAed?: number;
    isB2G?: boolean;
    missingAsp?: boolean;
    missingAspMonths?: number;
    lateDataUpdateDays?: number;
    rejectedOrMissingDocs?: number;
  },
  breachCount = 0
): RegulatoryContext {
  const mandate_scope = evaluateMandateScope({
    annualRevenueAed: doc?.annualRevenueAed,
    isB2G: doc?.isB2G,
    vat_tax_group_intra_group: doc?.vat_tax_group_intra_group,
    issueDate: doc?.issueDate,
  });

  const penalty_risk = calculatePenaltyRisk({
    missingAsp: doc?.missingAsp,
    missingAspMonths: doc?.missingAspMonths,
    rejectedOrMissingDocs: doc?.rejectedOrMissingDocs,
    lateDataUpdateDays: doc?.lateDataUpdateDays,
    monthlyVolume: doc?.monthlyVolume,
    breachCount,
  });

  return {
    mandate_scope,
    penalty_risk,
  };
}
