import { describe, it, expect } from 'vitest';
import {
  evaluateMandateScope,
  calculatePenaltyRisk,
  evaluateRegulatoryContext,
} from './regulatory';

describe('evaluateMandateScope', () => {
  it('assumes Phase 1 when annualRevenueAed is omitted', () => {
    const res = evaluateMandateScope();
    expect(res.phase).toBe('PHASE_1');
    expect(res.go_live_date).toBe('2027-01-01');
    expect(res.asp_appointment_deadline).toBeNull();
    expect(res.in_scope).toBe(true);
    expect(res.vat_tax_group_intra_group).toBe(false);
    expect(res.exclusion_window).toBeNull();
    expect(res.third_party_sales_in_scope).toBe(true);
    expect(res.authority).toBe('MD_197_2026_AND_MOF_PHASED_ROLLOUT');
    expect(res.note.toLowerCase()).toContain('assumed');
    expect(res.note.toLowerCase()).toContain('revenue');
  });

  it('classifies annualRevenueAed >= 50M as Phase 1', () => {
    const exact = evaluateMandateScope({ annualRevenueAed: 50_000_000 });
    expect(exact.phase).toBe('PHASE_1');
    expect(exact.go_live_date).toBe('2027-01-01');
    expect(exact.asp_appointment_deadline).toBeNull();
    expect(exact.in_scope).toBe(true);
    expect(exact.exclusion_window).toBeNull();

    const above = evaluateMandateScope({ annualRevenueAed: 120_000_000 });
    expect(above.phase).toBe('PHASE_1');
    expect(above.go_live_date).toBe('2027-01-01');
  });

  it('classifies 0 <= annualRevenueAed < 50M as Phase 2 with ASP deadline 2027-03-31', () => {
    const zero = evaluateMandateScope({ annualRevenueAed: 0 });
    expect(zero.phase).toBe('PHASE_2');
    expect(zero.go_live_date).toBe('2027-07-01');
    expect(zero.asp_appointment_deadline).toBe('2027-03-31');
    expect(zero.in_scope).toBe(true);
    expect(zero.exclusion_window).toBeNull();

    const mid = evaluateMandateScope({ annualRevenueAed: 49_999_999.99 });
    expect(mid.phase).toBe('PHASE_2');
    expect(mid.go_live_date).toBe('2027-07-01');
    expect(mid.asp_appointment_deadline).toBe('2027-03-31');
    expect(mid.in_scope).toBe(true);
  });

  it('classifies B2G transactions with go-live 2027-10-01', () => {
    const res = evaluateMandateScope({ isB2G: true, annualRevenueAed: 10_000_000 });
    expect(res.phase).toBe('B2G');
    expect(res.go_live_date).toBe('2027-10-01');
    expect(res.asp_appointment_deadline).toBeNull();
    expect(res.in_scope).toBe(true);
    expect(res.third_party_sales_in_scope).toBe(true);
  });

  it('applies MD 197/2026 24-month exclusion window for VAT Tax Group intra-group supplies', () => {
    const inWindow = evaluateMandateScope({
      vat_tax_group_intra_group: true,
      issueDate: '2027-06-15',
    });
    expect(inWindow.phase).toBe('EXCLUDED_TAX_GROUP_INTRA_GROUP');
    expect(inWindow.in_scope).toBe(false);
    expect(inWindow.go_live_date).toBe('2027-01-01');
    expect(inWindow.asp_appointment_deadline).toBeNull();
    expect(inWindow.vat_tax_group_intra_group).toBe(true);
    expect(inWindow.exclusion_window).toEqual({
      from: '2027-01-01',
      to: '2028-12-31',
      months: 24,
    });
    expect(inWindow.third_party_sales_in_scope).toBe(true);
    expect(inWindow.authority).toBe('MD_197_2026_AND_MOF_PHASED_ROLLOUT');

    // Final day of the exclusion window stays excluded
    const boundaryEnd = evaluateMandateScope({
      vat_tax_group_intra_group: true,
      issueDate: '2028-12-31',
    });
    expect(boundaryEnd.phase).toBe('EXCLUDED_TAX_GROUP_INTRA_GROUP');
    expect(boundaryEnd.in_scope).toBe(false);
  });

  it('marks intra-group supplies back in scope after 2028-12-31', () => {
    const afterWindow = evaluateMandateScope({
      vat_tax_group_intra_group: true,
      issueDate: '2029-01-01',
    });
    expect(afterWindow.phase).toBe('EXCLUDED_TAX_GROUP_INTRA_GROUP');
    expect(afterWindow.in_scope).toBe(true);
    expect(afterWindow.go_live_date).toBe('2027-01-01');
    expect(afterWindow.exclusion_window).toEqual({
      from: '2027-01-01',
      to: '2028-12-31',
      months: 24,
    });
    expect(afterWindow.third_party_sales_in_scope).toBe(true);
    expect(afterWindow.note.toLowerCase()).toContain('elapsed');
  });

  it('keeps third-party sales always in scope even when vat_tax_group_intra_group is true', () => {
    const res = evaluateMandateScope({
      vat_tax_group_intra_group: true,
      isThirdPartySale: true,
      annualRevenueAed: 25_000_000,
      issueDate: '2027-08-01',
    });
    expect(res.phase).toBe('PHASE_2');
    expect(res.in_scope).toBe(true);
    expect(res.go_live_date).toBe('2027-07-01');
    expect(res.asp_appointment_deadline).toBe('2027-03-31');
    expect(res.exclusion_window).toBeNull();
    expect(res.third_party_sales_in_scope).toBe(true);
  });

  it('handles non-finite and negative annualRevenueAed defensively by assuming Phase 1', () => {
    for (const val of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -500]) {
      const res = evaluateMandateScope({ annualRevenueAed: val });
      expect(res.phase).toBe('PHASE_1');
      expect(res.go_live_date).toBe('2027-01-01');
      expect(res.in_scope).toBe(true);
    }
  });
});

describe('calculatePenaltyRisk', () => {
  it('returns 0 AED with statutory basis and disclaimer when there are no breaches or delays', () => {
    const res = calculatePenaltyRisk();
    expect(res).toEqual({
      currency: 'AED',
      estimate_total_aed: 0,
      missing_asp_exposure_aed: 0,
      rejected_documents_exposure_aed: 0,
      late_data_update_exposure_aed: 0,
      statutory_basis: 'Cabinet Decision No. 173 of 2026',
      disclaimer: 'Statutory exposure estimate only — not legal or tax advice.',
      breakdown: {
        missing_asp_months: 0,
        rejected_or_missing_docs: 0,
        late_data_update_days: 0,
      },
    });
  });

  it('calculates missing ASP exposure at AED 5,000 + AED 5,000/month capped at AED 50,000', () => {
    expect(calculatePenaltyRisk({ missingAsp: true }).missing_asp_exposure_aed).toBe(5_000);
    expect(calculatePenaltyRisk({ missingAsp: true, missingAspMonths: 0 }).missing_asp_exposure_aed).toBe(5_000);
    expect(calculatePenaltyRisk({ missingAspMonths: 1 }).missing_asp_exposure_aed).toBe(10_000);
    expect(calculatePenaltyRisk({ missingAsp: true, missingAspMonths: 3 }).missing_asp_exposure_aed).toBe(20_000);
    expect(calculatePenaltyRisk({ missingAsp: true, missingAspMonths: 9 }).missing_asp_exposure_aed).toBe(50_000);
    expect(calculatePenaltyRisk({ missingAsp: true, missingAspMonths: 18 }).missing_asp_exposure_aed).toBe(50_000);
  });

  it('calculates rejected/missing documents exposure at AED 100/doc capped at AED 5,000', () => {
    expect(calculatePenaltyRisk({ rejectedOrMissingDocs: 1 }).rejected_documents_exposure_aed).toBe(100);
    expect(calculatePenaltyRisk({ rejectedOrMissingDocs: 12 }).rejected_documents_exposure_aed).toBe(1_200);
    expect(calculatePenaltyRisk({ rejectedOrMissingDocs: 50 }).rejected_documents_exposure_aed).toBe(5_000);
    expect(calculatePenaltyRisk({ rejectedOrMissingDocs: 120 }).rejected_documents_exposure_aed).toBe(5_000);

    // Fallback to monthlyVolume when breachCount > 0 and rejectedOrMissingDocs omitted
    expect(calculatePenaltyRisk({ breachCount: 2 }).rejected_documents_exposure_aed).toBe(100);
    expect(calculatePenaltyRisk({ breachCount: 2, monthlyVolume: 15 }).rejected_documents_exposure_aed).toBe(1_500);
    expect(calculatePenaltyRisk({ breachCount: 2, monthlyVolume: 80 }).rejected_documents_exposure_aed).toBe(5_000);

    // Explicit rejectedOrMissingDocs=0 takes precedence over breachCount fallback
    expect(calculatePenaltyRisk({ rejectedOrMissingDocs: 0, breachCount: 5, monthlyVolume: 50 }).rejected_documents_exposure_aed).toBe(0);
  });

  it('calculates late registered-data updates at AED 250/day capped at AED 5,000', () => {
    expect(calculatePenaltyRisk({ lateDataUpdateDays: 1 }).late_data_update_exposure_aed).toBe(250);
    expect(calculatePenaltyRisk({ lateDataUpdateDays: 7 }).late_data_update_exposure_aed).toBe(1_750);
    expect(calculatePenaltyRisk({ lateDataUpdateDays: 20 }).late_data_update_exposure_aed).toBe(5_000);
    expect(calculatePenaltyRisk({ lateDataUpdateDays: 45 }).late_data_update_exposure_aed).toBe(5_000);
  });

  it('sums all three exposure categories and enforces combined cap of AED 60,000', () => {
    const mid = calculatePenaltyRisk({
      missingAsp: true,
      missingAspMonths: 2, // 15,000
      rejectedOrMissingDocs: 10, // 1,000
      lateDataUpdateDays: 4, // 1,000
    });
    expect(mid.missing_asp_exposure_aed).toBe(15_000);
    expect(mid.rejected_documents_exposure_aed).toBe(1_000);
    expect(mid.late_data_update_exposure_aed).toBe(1_000);
    expect(mid.estimate_total_aed).toBe(17_000);
    expect(mid.disclaimer).toBe('Statutory exposure estimate only — not legal or tax advice.');

    const maxed = calculatePenaltyRisk({
      missingAsp: true,
      missingAspMonths: 24,
      rejectedOrMissingDocs: 500,
      lateDataUpdateDays: 365,
    });
    expect(maxed.missing_asp_exposure_aed).toBe(50_000);
    expect(maxed.rejected_documents_exposure_aed).toBe(5_000);
    expect(maxed.late_data_update_exposure_aed).toBe(5_000);
    expect(maxed.estimate_total_aed).toBe(60_000);
  });

  it('clamps negative, fractional, and NaN/Infinity inputs defensively', () => {
    const res = calculatePenaltyRisk({
      missingAspMonths: -5,
      rejectedOrMissingDocs: Number.NaN,
      lateDataUpdateDays: -12,
      monthlyVolume: -3,
      breachCount: Number.POSITIVE_INFINITY,
    });
    expect(res.missing_asp_exposure_aed).toBe(0);
    expect(res.rejected_documents_exposure_aed).toBe(0);
    expect(res.late_data_update_exposure_aed).toBe(0);
    expect(res.estimate_total_aed).toBe(0);
    expect(res.breakdown).toEqual({
      missing_asp_months: 0,
      rejected_or_missing_docs: 0,
      late_data_update_days: 0,
    });

    const fractional = calculatePenaltyRisk({
      missingAsp: true,
      missingAspMonths: 2.9,
      rejectedOrMissingDocs: 4.8,
      lateDataUpdateDays: 3.7,
    });
    expect(fractional.breakdown).toEqual({
      missing_asp_months: 2,
      rejected_or_missing_docs: 4,
      late_data_update_days: 3,
    });
    expect(fractional.estimate_total_aed).toBe(15_000 + 400 + 750);
  });
});

describe('evaluateRegulatoryContext', () => {
  it('combines mandate scope and penalty risk cleanly for a trade document', () => {
    const ctx = evaluateRegulatoryContext(
      {
        issueDate: '2027-07-15',
        annualRevenueAed: 20_000_000,
        monthlyVolume: 10,
        missingAsp: true,
        missingAspMonths: 1,
        lateDataUpdateDays: 2,
      },
      1
    );

    expect(ctx.mandate_scope.phase).toBe('PHASE_2');
    expect(ctx.mandate_scope.asp_appointment_deadline).toBe('2027-03-31');
    expect(ctx.mandate_scope.go_live_date).toBe('2027-07-01');
    expect(ctx.penalty_risk.missing_asp_exposure_aed).toBe(10_000);
    expect(ctx.penalty_risk.rejected_documents_exposure_aed).toBe(1_000);
    expect(ctx.penalty_risk.late_data_update_exposure_aed).toBe(500);
    expect(ctx.penalty_risk.estimate_total_aed).toBe(11_500);
    expect(ctx.penalty_risk.statutory_basis).toBe('Cabinet Decision No. 173 of 2026');
    expect(ctx.penalty_risk.disclaimer).toBe(
      'Statutory exposure estimate only — not legal or tax advice.'
    );
  });

  it('defaults safely to Phase 1 and 0 AED when invoked with no arguments', () => {
    const ctx = evaluateRegulatoryContext();
    expect(ctx.mandate_scope.phase).toBe('PHASE_1');
    expect(ctx.penalty_risk.estimate_total_aed).toBe(0);
  });

  it('excludes intra-group tax group document within the 24-month window with 0 breaches', () => {
    const ctx = evaluateRegulatoryContext(
      {
        vat_tax_group_intra_group: true,
        issueDate: '2028-02-01',
      },
      0
    );
    expect(ctx.mandate_scope.phase).toBe('EXCLUDED_TAX_GROUP_INTRA_GROUP');
    expect(ctx.mandate_scope.in_scope).toBe(false);
    expect(ctx.penalty_risk.estimate_total_aed).toBe(0);
  });
});
