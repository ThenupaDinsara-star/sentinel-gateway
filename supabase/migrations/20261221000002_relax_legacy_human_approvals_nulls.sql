-- Sentinel Gateway — Relax Legacy Day 1 NOT NULL Constraints on human_approvals
-- File: supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql
--
-- Fixes live Postgres error `23502` (`not_null_violation`) observed during Day 4
-- HITL smoke testing after `7aca765`:
--   Day 3 Worker `POST /rest/v1/human_approvals` populates Day 3 columns
--   (`invoice_number`, `doc_type`, `min_confidence`, `threshold`,
--    `sha256_manifest`, `injection_blocked`, `redacted_count`,
--    `redacted_payload`, `reason`, `status`, `created_at`) and optional UUID
--   `tenant_id`, leaving legacy Day 1 columns (`run_id`, `reviewer_email`,
--   `notes`, `decided_at`) null on initial insert.
--
-- Safe & idempotent: checks column existence before altering; zero data loss.

do $$
declare
  col text;
begin
  foreach col in array array['tenant_id', 'run_id', 'reviewer_email', 'notes', 'decided_at'] loop
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'human_approvals'
        and column_name = col
        and is_nullable = 'NO'
    ) then
      execute format('alter table public.human_approvals alter column %I drop not null', col);
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';
