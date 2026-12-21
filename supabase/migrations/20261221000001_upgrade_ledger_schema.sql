-- Sentinel Gateway — Idempotent Production Ledger Upgrade Migration
-- File: supabase/migrations/20261221000001_upgrade_ledger_schema.sql
--
-- Reconciles the live Day 1 Supabase schema (verified via
-- information_schema.columns) with Day 3 Worker PostgREST queries in
-- `apps/worker/src/ledger.ts` and `apps/worker/src/index.ts`.
--
-- Live Day 1 `public.human_approvals` columns preserved intact:
--   id (uuid), tenant_id (uuid), run_id (uuid), reviewer_email (text),
--   decision (text), notes (text), decided_at (timestamptz),
--   created_at (timestamptz)
--
-- Day 1 -> Day 3 column reconciliation on `public.human_approvals`:
--   - `tenant_id` stays `uuid` (made nullable so Worker inserts without a
--     tenant UUID succeed; existing rows and any FK constraints stay intact).
--   - `decision`  -> backfilled into `status` ('PENDING'|'APPROVED'|'REJECTED')
--   - `notes`     -> backfilled into `decision_note`
--   - `reviewer_email` -> backfilled into `decided_by`
--   - Missing Day 3 columns added with safe defaults via ADD COLUMN IF NOT EXISTS.
--
-- `public.compliance_passports` is absent in the live DB and is created fresh
-- (with ADD COLUMN IF NOT EXISTS guards for full idempotency).
--
-- Safe to re-run repeatedly: no data loss, no 42703 missing-column errors,
-- no 42710 duplicate-policy or duplicate-constraint errors.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. compliance_passports (new table; safe if partially present)
-- ---------------------------------------------------------------------------
create table if not exists public.compliance_passports (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null default 'default',
  sha256_manifest text not null default '',
  invoice_number text not null default '',
  doc_type text not null default 'PINT_AE_INVOICE',
  status text not null default 'PASS',
  penalty_exposure_aed numeric(14,2) not null default 0,
  cpu_ms numeric(10,3) not null default 0,
  source text not null default 'validate',
  manifest_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.compliance_passports
  add column if not exists tenant_id text not null default 'default',
  add column if not exists sha256_manifest text not null default '',
  add column if not exists invoice_number text not null default '',
  add column if not exists doc_type text not null default 'PINT_AE_INVOICE',
  add column if not exists status text not null default 'PASS',
  add column if not exists penalty_exposure_aed numeric(14,2) not null default 0,
  add column if not exists cpu_ms numeric(10,3) not null default 0,
  add column if not exists source text not null default 'validate',
  add column if not exists manifest_payload jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'compliance_passports_status_check'
      and conrelid = 'public.compliance_passports'::regclass
  ) then
    alter table public.compliance_passports
      add constraint compliance_passports_status_check
      check (status in ('PASS', 'FAIL', 'HUMAN_REVIEW_REQUIRED'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'compliance_passports_source_check'
      and conrelid = 'public.compliance_passports'::regclass
  ) then
    alter table public.compliance_passports
      add constraint compliance_passports_source_check
      check (source in ('validate', 'extract', 'mcp', 'precheck'));
  end if;
end
$$;

create index if not exists idx_compliance_passports_tenant_created_at
  on public.compliance_passports (tenant_id, created_at desc);

create index if not exists idx_compliance_passports_status_created_at
  on public.compliance_passports (status, created_at desc);

create index if not exists idx_compliance_passports_sha256_manifest
  on public.compliance_passports (sha256_manifest);

-- ---------------------------------------------------------------------------
-- 2. human_approvals (upgrade existing Day 1 table in-place; zero data loss)
-- ---------------------------------------------------------------------------
create table if not exists public.human_approvals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  invoice_number text not null default '',
  doc_type text not null default 'UNKNOWN',
  min_confidence numeric(6,4) not null default 0,
  threshold numeric(6,4) not null default 0.88,
  sha256_manifest text not null default '',
  injection_blocked boolean not null default false,
  redacted_count integer not null default 0,
  redacted_payload jsonb not null default '{}'::jsonb,
  reason text not null default '',
  status text not null default 'PENDING',
  decision_note text,
  decided_by text,
  decided_at timestamptz,
  decision_receipt_sha256 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Allow Worker kill-switch inserts when no tenant UUID is bound.
alter table public.human_approvals
  alter column tenant_id drop not null;

-- Add every Day 3 column missing from the live Day 1 table.
alter table public.human_approvals
  add column if not exists invoice_number text not null default '',
  add column if not exists doc_type text not null default 'UNKNOWN',
  add column if not exists min_confidence numeric(6,4) not null default 0,
  add column if not exists threshold numeric(6,4) not null default 0.88,
  add column if not exists sha256_manifest text not null default '',
  add column if not exists injection_blocked boolean not null default false,
  add column if not exists redacted_count integer not null default 0,
  add column if not exists redacted_payload jsonb not null default '{}'::jsonb,
  add column if not exists reason text not null default '',
  add column if not exists status text not null default 'PENDING',
  add column if not exists decision_note text,
  add column if not exists decided_by text,
  add column if not exists decided_at timestamptz,
  add column if not exists decision_receipt_sha256 text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- Backfill Day 3 columns from legacy Day 1 columns when those columns exist.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'human_approvals' and column_name = 'decision'
  ) then
    execute $sql$
      update public.human_approvals
      set
        status = case
          when upper(coalesce(decision, '')) in ('APPROVE', 'APPROVED') then 'APPROVED'
          when upper(coalesce(decision, '')) in ('REJECT', 'REJECTED') then 'REJECTED'
          else status
        end,
        updated_at = coalesce(decided_at, created_at, now())
      where status = 'PENDING'
        and upper(coalesce(decision, '')) in ('APPROVE', 'APPROVED', 'REJECT', 'REJECTED')
    $sql$;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'human_approvals' and column_name = 'notes'
  ) then
    execute $sql$
      update public.human_approvals
      set decision_note = notes
      where decision_note is null
        and notes is not null
    $sql$;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'human_approvals' and column_name = 'reviewer_email'
  ) then
    execute $sql$
      update public.human_approvals
      set decided_by = reviewer_email
      where decided_by is null
        and reviewer_email is not null
    $sql$;
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'human_approvals_status_check'
      and conrelid = 'public.human_approvals'::regclass
  ) then
    alter table public.human_approvals
      add constraint human_approvals_status_check
      check (status in ('PENDING', 'APPROVED', 'REJECTED'));
  end if;
end
$$;

create index if not exists idx_human_approvals_tenant_created_at
  on public.human_approvals (tenant_id, created_at desc);

create index if not exists idx_human_approvals_status_created_at
  on public.human_approvals (status, created_at desc);

create index if not exists idx_human_approvals_sha256_manifest
  on public.human_approvals (sha256_manifest);

-- ---------------------------------------------------------------------------
-- 3. Row Level Security (RLS) — safe to re-run (DROP POLICY IF EXISTS first)
-- Casts `tenant_id::text` so both uuid (human_approvals) and text
-- (compliance_passports) match JWT claim `tenant_id` cleanly.
-- ---------------------------------------------------------------------------
alter table public.compliance_passports enable row level security;
alter table public.human_approvals enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.compliance_passports from anon;
    revoke all on table public.human_approvals from anon;
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    drop policy if exists compliance_passports_tenant_read on public.compliance_passports;
    create policy compliance_passports_tenant_read
      on public.compliance_passports
      for select
      to authenticated
      using (
        tenant_id::text = (
          coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'tenant_id'
        )
      );

    drop policy if exists human_approvals_tenant_read on public.human_approvals;
    create policy human_approvals_tenant_read
      on public.human_approvals
      for select
      to authenticated
      using (
        tenant_id::text = (
          coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'tenant_id'
        )
      );
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    drop policy if exists compliance_passports_service_role_all on public.compliance_passports;
    create policy compliance_passports_service_role_all
      on public.compliance_passports
      for all
      to service_role
      using (true)
      with check (true);

    drop policy if exists human_approvals_service_role_all on public.human_approvals;
    create policy human_approvals_service_role_all
      on public.human_approvals
      for all
      to service_role
      using (true)
      with check (true);
  end if;
end
$$;

-- Force PostgREST schema cache reload so new columns are visible immediately.
notify pgrst, 'reload schema';
