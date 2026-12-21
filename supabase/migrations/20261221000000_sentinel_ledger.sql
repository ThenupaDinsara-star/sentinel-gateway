-- Sentinel Gateway Ledger Migration
-- File: supabase/migrations/20261221000000_sentinel_ledger.sql
--
-- IMPORTANT — REPOSITORY SCHEMA AUDIT NOTE (NO GUESSED SILENT SCHEMAS):
-- Prior to this migration, there were NO `.sql` migration files anywhere in
-- `ThenupaDinsara-star/sentinel-gateway` or its git history.
-- The only table and column names referenced in repository history are:
--   - `compliance_passports` (commit `00c6916`):
--       sha256_manifest, invoice_number, status, penalty_exposure_aed, cpu_ms
--   - `human_approvals` (`apps/worker/src/index.ts`):
--       invoice_number, doc_type, min_confidence, threshold, sha256_manifest,
--       injection_blocked, redacted_count, redacted_payload, reason, status,
--       created_at
--
-- Operators MUST review and verify this schema against their target Supabase
-- project before applying it in production. If older tables already exist from
-- manual setup, verify column compatibility (or add missing columns explicitly
-- with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`).
--
-- This migration is idempotent (`CREATE TABLE IF NOT EXISTS`,
-- `CREATE INDEX IF NOT EXISTS`, and guarded policy creation).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. compliance_passports
-- Immutable audit ledger of deterministic compliance evaluation manifests.
-- ---------------------------------------------------------------------------
create table if not exists public.compliance_passports (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null default 'default',
  sha256_manifest text not null,
  invoice_number text not null,
  doc_type text not null default 'PINT_AE_INVOICE',
  status text not null check (status in ('PASS', 'FAIL', 'HUMAN_REVIEW_REQUIRED')),
  penalty_exposure_aed numeric(14,2) not null default 0,
  cpu_ms numeric(10,3) not null default 0,
  source text not null default 'validate' check (source in ('validate', 'extract', 'mcp', 'precheck')),
  manifest_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_compliance_passports_tenant_created_at
  on public.compliance_passports (tenant_id, created_at desc);

create index if not exists idx_compliance_passports_status_created_at
  on public.compliance_passports (status, created_at desc);

create index if not exists idx_compliance_passports_sha256_manifest
  on public.compliance_passports (sha256_manifest);

-- ---------------------------------------------------------------------------
-- 2. human_approvals
-- Human-in-the-loop review queue for low-confidence (C < 0.88) or flagged docs.
-- ---------------------------------------------------------------------------
create table if not exists public.human_approvals (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null default 'default',
  invoice_number text not null,
  doc_type text not null,
  min_confidence numeric(6,4) not null,
  threshold numeric(6,4) not null default 0.88,
  sha256_manifest text not null,
  injection_blocked boolean not null default false,
  redacted_count integer not null default 0,
  redacted_payload jsonb not null default '{}'::jsonb,
  reason text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  decision_note text,
  decided_by text,
  decided_at timestamptz,
  decision_receipt_sha256 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_human_approvals_tenant_created_at
  on public.human_approvals (tenant_id, created_at desc);

create index if not exists idx_human_approvals_status_created_at
  on public.human_approvals (status, created_at desc);

create index if not exists idx_human_approvals_sha256_manifest
  on public.human_approvals (sha256_manifest);

-- ---------------------------------------------------------------------------
-- 3. Row Level Security (RLS)
-- - No public / anon access.
-- - Authenticated users may only read rows matching JWT claim `tenant_id`.
-- - Service role has full access for Worker persistence and governance routes.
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
        tenant_id = (
          coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'tenant_id'
        )
      );

    drop policy if exists human_approvals_tenant_read on public.human_approvals;
    create policy human_approvals_tenant_read
      on public.human_approvals
      for select
      to authenticated
      using (
        tenant_id = (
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
