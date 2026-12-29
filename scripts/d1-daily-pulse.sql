-- Sentinel Gateway v6.0.0 — Automated 6-Metric Daily Pulse (Zero Vanity Counters)
-- Run via: npx wrangler d1 execute sentinel-saas --remote --file=scripts/d1-daily-pulse.sql
--
-- Reconciled Targets (30-Day):
--   Gate 1 (Day 12):      >=1,200 stage0_scans | >=45 stage1_audits | >=12 stage2_dpas |  4 signed
--   Gate 2 (Day 19 $100M): >=2,400 stage0_scans | >=110 stage1_audits | >=35 stage2_dpas | 12 signed
--   Gate 3 (Day 24 $200M): 24 signed
--   Base 30-day intake:    4,917 stage0_scans | 295 stage1_audits | 103 stage2_dpas | 36 signed ($12,277,800 Net ARR)
--   Note: COLLECTED_VERIFIED MRR/ARR is strictly separated from pipeline/modeled ARR.

SELECT
  (SELECT COUNT(DISTINCT domain) FROM domain_grades WHERE opted_out = 0)
    + (SELECT COUNT(*) FROM funnel_events WHERE stage = 'stage0_scan' AND loop_source IN ('loop3_cli', 'loop3_action'))
    AS stage0_scans,
  (SELECT COUNT(*) FROM funnel_events WHERE stage = 'stage1_audit')
    AS stage1_audits,
  (SELECT COUNT(*) FROM commercial_contracts WHERE dpa_accepted_at IS NOT NULL)
    AS stage2_dpas,
  (SELECT COUNT(*) FROM funnel_events WHERE loop_source = 'loop2_passport')
    AS loop2_hits,
  (SELECT COUNT(DISTINCT p.slug)
     FROM partners p
     INNER JOIN referral_attributions r ON r.partner_slug = p.slug
     WHERE p.status = 'active')
    AS loop5_partners,
  (SELECT COUNT(*) FROM commercial_contracts WHERE status IN ('signed', 'active'))
    AS stage3_signed_contracts,
  (SELECT COALESCE(SUM(verified_mrr_cents), 0) FROM commercial_contracts WHERE status IN ('signed', 'active'))
    AS stage3_collected_verified_mrr_cents,
  (SELECT COALESCE(SUM(collected_verified_arr_cents), 0) FROM commercial_contracts WHERE status IN ('signed', 'active'))
    AS stage3_collected_verified_arr_cents,
  (SELECT COUNT(*) FROM commercial_contracts WHERE tier = 'founding_10' AND status IN ('signed', 'active', 'pending_countersign'))
    AS founding_10_claimed_slots;
