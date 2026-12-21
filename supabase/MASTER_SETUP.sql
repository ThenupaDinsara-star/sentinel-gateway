-- Sentinel Gateway v2.0.0-final — MASTER_SETUP.sql
--
-- Single idempotent PostgreSQL bootstrap & upgrade script for Supabase.
-- Safe to run repeatedly on fresh OR upgraded Day 1–5 projects:
--   - CREATE TABLE IF NOT EXISTS everywhere
--   - ALTER TABLE ... ADD COLUMN IF NOT EXISTS everywhere
--   - DROP POLICY IF EXISTS directly before every CREATE POLICY
--   - ENABLE ROW LEVEL SECURITY on every table
--   - UUID tenant_id on all tables (legacy text tenant_id handled safely via ::text casts in RLS)
--   - Guarded DROP NOT NULL loop for legacy Day 1 columns on human_approvals
--   - Zero destructive table/column/data drops
--   - Ends with `notify pgrst, 'reload schema';`

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. compliance_passports
-- Immutable audit ledger of deterministic compliance evaluation manifests.
-- ---------------------------------------------------------------------------
create table if not exists public.compliance_passports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  sha256_manifest text not null default '',
  invoice_number text not null default '',
  doc_type text not null default 'PINT_AE_INVOICE',
  pack_id text not null default 'pint_ae_1_0_5',
  status text not null default 'PASS',
  penalty_exposure_aed numeric(14,2) not null default 0,
  cpu_ms numeric(10,3) not null default 0,
  source text not null default 'validate',
  merkle_root text,
  manifest_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.compliance_passports
  add column if not exists sha256_manifest text not null default '',
  add column if not exists invoice_number text not null default '',
  add column if not exists doc_type text not null default 'PINT_AE_INVOICE',
  add column if not exists pack_id text not null default 'pint_ae_1_0_5',
  add column if not exists status text not null default 'PASS',
  add column if not exists penalty_exposure_aed numeric(14,2) not null default 0,
  add column if not exists cpu_ms numeric(10,3) not null default 0,
  add column if not exists source text not null default 'validate',
  add column if not exists merkle_root text,
  add column if not exists manifest_payload jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'compliance_passports' and column_name = 'tenant_id'
  ) then
    alter table public.compliance_passports add column tenant_id uuid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'compliance_passports_status_check'
      and conrelid = 'public.compliance_passports'::regclass
  ) then
    alter table public.compliance_passports
      add constraint compliance_passports_status_check
      check (status in ('PASS', 'FAIL', 'HUMAN_REVIEW_REQUIRED'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'compliance_passports_source_check'
      and conrelid = 'public.compliance_passports'::regclass
  ) then
    alter table public.compliance_passports
      add constraint compliance_passports_source_check
      check (source in ('validate', 'extract', 'mcp', 'precheck', 'a2a', 'agent', 'workflow'));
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
-- 2. human_approvals
-- Human-in-the-loop review queue for low-confidence (C < 0.88) or flagged docs.
-- Preserves legacy Day 1 columns and relaxes NOT NULL constraints safely.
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

-- Guarded DROP NOT NULL loop for legacy Day 1 columns.
do $$
declare
  col text;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'human_approvals' and column_name = 'tenant_id'
  ) then
    alter table public.human_approvals add column tenant_id uuid;
  end if;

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

-- Guarded backfill from legacy Day 1 columns when present.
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
    select 1 from pg_constraint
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
-- 3. recovery_leads
-- Inbound recovery lead capture for voidable invoice / detention disputes.
-- ---------------------------------------------------------------------------
create table if not exists public.recovery_leads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  email text not null default '',
  company text,
  corridor text not null default 'fmc541',
  estimated_exposure_usd numeric(14,2) not null default 0,
  source text not null default 'web',
  defect_count integer not null default 0,
  fingerprint_hash text,
  status text not null default 'NEW',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.recovery_leads
  add column if not exists tenant_id uuid,
  add column if not exists email text not null default '',
  add column if not exists company text,
  add column if not exists corridor text not null default 'fmc541',
  add column if not exists estimated_exposure_usd numeric(14,2) not null default 0,
  add column if not exists source text not null default 'web',
  add column if not exists defect_count integer not null default 0,
  add column if not exists fingerprint_hash text,
  add column if not exists status text not null default 'NEW',
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'recovery_leads_status_check'
      and conrelid = 'public.recovery_leads'::regclass
  ) then
    alter table public.recovery_leads
      add constraint recovery_leads_status_check
      check (status in ('NEW', 'QUALIFIED', 'CONTACTED', 'ARCHIVED'));
  end if;
end
$$;

create index if not exists idx_recovery_leads_tenant_created_at
  on public.recovery_leads (tenant_id, created_at desc);
create index if not exists idx_recovery_leads_status
  on public.recovery_leads (status, created_at desc);

-- ---------------------------------------------------------------------------
-- 4. invoice_unlocks
-- Pay-per-unlock receipts (Stripe MPP / x402 / manual entitlement).
-- ---------------------------------------------------------------------------
create table if not exists public.invoice_unlocks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  run_id uuid,
  invoice_ref text not null default '',
  corridor text not null default 'pint_ae',
  payment_protocol text not null default 'manual',
  amount_minor bigint not null default 0,
  currency text not null default 'USD',
  payment_nonce text,
  receipt_sha256 text not null default '',
  status text not null default 'UNLOCKED',
  unlocked_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.invoice_unlocks
  add column if not exists tenant_id uuid,
  add column if not exists run_id uuid,
  add column if not exists invoice_ref text not null default '',
  add column if not exists corridor text not null default 'pint_ae',
  add column if not exists payment_protocol text not null default 'manual',
  add column if not exists amount_minor bigint not null default 0,
  add column if not exists currency text not null default 'USD',
  add column if not exists payment_nonce text,
  add column if not exists receipt_sha256 text not null default '',
  add column if not exists status text not null default 'UNLOCKED',
  add column if not exists unlocked_at timestamptz not null default now(),
  add column if not exists expires_at timestamptz,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'invoice_unlocks_protocol_check'
      and conrelid = 'public.invoice_unlocks'::regclass
  ) then
    alter table public.invoice_unlocks
      add constraint invoice_unlocks_protocol_check
      check (payment_protocol in ('mpp', 'x402', 'manual', 'enterprise'));
  end if;
end
$$;

create index if not exists idx_invoice_unlocks_tenant_created_at
  on public.invoice_unlocks (tenant_id, created_at desc);
create unique index if not exists idx_invoice_unlocks_nonce_unique
  on public.invoice_unlocks (payment_nonce)
  where payment_nonce is not null;

-- ---------------------------------------------------------------------------
-- 5. defect_fingerprints
-- Zero-PII hashed defect fingerprints for carrier/rule pattern aggregation.
-- ---------------------------------------------------------------------------
create table if not exists public.defect_fingerprints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  fingerprint_hash text not null default '',
  pack_id text not null default 'pint_ae_1_0_5',
  rule_id text not null default '',
  carrier_hash text,
  severity text not null default 'HIGH',
  occurrence_count integer not null default 1,
  scope text not null default 'persisted-tenant',
  metadata jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.defect_fingerprints
  add column if not exists tenant_id uuid,
  add column if not exists fingerprint_hash text not null default '',
  add column if not exists pack_id text not null default 'pint_ae_1_0_5',
  add column if not exists rule_id text not null default '',
  add column if not exists carrier_hash text,
  add column if not exists severity text not null default 'HIGH',
  add column if not exists occurrence_count integer not null default 1,
  add column if not exists scope text not null default 'persisted-tenant',
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists first_seen_at timestamptz not null default now(),
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();

create index if not exists idx_defect_fingerprints_tenant_pack
  on public.defect_fingerprints (tenant_id, pack_id, last_seen_at desc);
create unique index if not exists idx_defect_fingerprints_tenant_hash_unique
  on public.defect_fingerprints (tenant_id, fingerprint_hash)
  where tenant_id is not null;

-- ---------------------------------------------------------------------------
-- 6. ingest_events
-- Sanitized metadata log for inbound API/extract/document ingestion events.
-- ---------------------------------------------------------------------------
create table if not exists public.ingest_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  source text not null default 'api',
  idempotency_key text,
  content_sha256 text not null default '',
  content_type text not null default 'application/json',
  byte_length integer not null default 0,
  injection_blocked boolean not null default false,
  redacted_count integer not null default 0,
  status text not null default 'ACCEPTED',
  sanitized_preview jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.ingest_events
  add column if not exists tenant_id uuid,
  add column if not exists source text not null default 'api',
  add column if not exists idempotency_key text,
  add column if not exists content_sha256 text not null default '',
  add column if not exists content_type text not null default 'application/json',
  add column if not exists byte_length integer not null default 0,
  add column if not exists injection_blocked boolean not null default false,
  add column if not exists redacted_count integer not null default 0,
  add column if not exists status text not null default 'ACCEPTED',
  add column if not exists sanitized_preview jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

create index if not exists idx_ingest_events_tenant_created_at
  on public.ingest_events (tenant_id, created_at desc);
create index if not exists idx_ingest_events_content_sha256
  on public.ingest_events (content_sha256);

-- ---------------------------------------------------------------------------
-- 7. run_events
-- Hash-chained immutable event-sourcing log for deterministic policy replay.
-- ---------------------------------------------------------------------------
create table if not exists public.run_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  run_id uuid not null default gen_random_uuid(),
  seq integer not null default 0,
  stage text not null default 'INGESTED',
  payload_json jsonb not null default '{}'::jsonb,
  payload_sha256 text not null default '',
  prev_hash text not null default '',
  event_hash text not null default '',
  policy_version text not null default 'PINT-AE-1.0.5',
  created_at timestamptz not null default now()
);

alter table public.run_events
  add column if not exists tenant_id uuid,
  add column if not exists run_id uuid not null default gen_random_uuid(),
  add column if not exists seq integer not null default 0,
  add column if not exists stage text not null default 'INGESTED',
  add column if not exists payload_json jsonb not null default '{}'::jsonb,
  add column if not exists payload_sha256 text not null default '',
  add column if not exists prev_hash text not null default '',
  add column if not exists event_hash text not null default '',
  add column if not exists policy_version text not null default 'PINT-AE-1.0.5',
  add column if not exists created_at timestamptz not null default now();

create unique index if not exists idx_run_events_run_seq_unique
  on public.run_events (run_id, seq);
create index if not exists idx_run_events_tenant_created_at
  on public.run_events (tenant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 8. transparency_checkpoints
-- RFC 6962 / 9162 Merkle transparency log signed (or unsigned-sha256) roots.
-- ---------------------------------------------------------------------------
create table if not exists public.transparency_checkpoints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  tree_size integer not null default 0,
  merkle_root text not null default '',
  signature_scheme text not null default 'unsigned-checkpoint-sha256',
  signature text,
  public_key_thumbprint text,
  checkpoint_json jsonb not null default '{}'::jsonb,
  verified boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.transparency_checkpoints
  add column if not exists tenant_id uuid,
  add column if not exists tree_size integer not null default 0,
  add column if not exists merkle_root text not null default '',
  add column if not exists signature_scheme text not null default 'unsigned-checkpoint-sha256',
  add column if not exists signature text,
  add column if not exists public_key_thumbprint text,
  add column if not exists checkpoint_json jsonb not null default '{}'::jsonb,
  add column if not exists verified boolean not null default false,
  add column if not exists created_at timestamptz not null default now();

create index if not exists idx_transparency_checkpoints_tenant_created_at
  on public.transparency_checkpoints (tenant_id, created_at desc);
create index if not exists idx_transparency_checkpoints_merkle_root
  on public.transparency_checkpoints (merkle_root);

-- ---------------------------------------------------------------------------
-- 9. tenant_api_keys
-- Salted SHA-256 hashes of sg_live_ / sg_test_ API keys (never plaintext).
-- ---------------------------------------------------------------------------
create table if not exists public.tenant_api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  key_prefix text not null default '',
  key_env text not null default 'live',
  key_salt text not null default '',
  key_hash text not null default '',
  scopes text[] not null default array[]::text[],
  label text not null default '',
  revoked_at timestamptz,
  last_used_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.tenant_api_keys
  add column if not exists key_prefix text not null default '',
  add column if not exists key_env text not null default 'live',
  add column if not exists key_salt text not null default '',
  add column if not exists key_hash text not null default '',
  add column if not exists scopes text[] not null default array[]::text[],
  add column if not exists label text not null default '',
  add column if not exists revoked_at timestamptz,
  add column if not exists last_used_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tenant_api_keys_key_env_check'
      and conrelid = 'public.tenant_api_keys'::regclass
  ) then
    alter table public.tenant_api_keys
      add constraint tenant_api_keys_key_env_check
      check (key_env in ('live', 'test'));
  end if;
end
$$;

create index if not exists idx_tenant_api_keys_tenant_created_at
  on public.tenant_api_keys (tenant_id, created_at desc);
create unique index if not exists idx_tenant_api_keys_key_hash_unique
  on public.tenant_api_keys (key_hash)
  where key_hash <> '';

-- ---------------------------------------------------------------------------
-- 10. webhook_endpoints
-- Tenant-isolated outbound webhook endpoint registry with HMAC signing secret hash.
-- ---------------------------------------------------------------------------
create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  url text not null default '',
  signing_secret_hash text not null default '',
  events text[] not null default array['webhook.test']::text[],
  active boolean not null default true,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.webhook_endpoints
  add column if not exists url text not null default '',
  add column if not exists signing_secret_hash text not null default '',
  add column if not exists events text[] not null default array['webhook.test']::text[],
  add column if not exists active boolean not null default true,
  add column if not exists description text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_webhook_endpoints_tenant_active
  on public.webhook_endpoints (tenant_id, active, created_at desc);

-- ---------------------------------------------------------------------------
-- 11. webhook_deliveries
-- Delivery attempt history for signed outbound webhooks.
-- ---------------------------------------------------------------------------
create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  endpoint_id uuid references public.webhook_endpoints(id) on delete set null,
  event_type text not null default 'webhook.test',
  payload_sha256 text not null default '',
  signature_header text not null default '',
  attempt_count integer not null default 0,
  http_status integer,
  status text not null default 'PENDING',
  error_message text,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.webhook_deliveries
  add column if not exists endpoint_id uuid,
  add column if not exists event_type text not null default 'webhook.test',
  add column if not exists payload_sha256 text not null default '',
  add column if not exists signature_header text not null default '',
  add column if not exists attempt_count integer not null default 0,
  add column if not exists http_status integer,
  add column if not exists status text not null default 'PENDING',
  add column if not exists error_message text,
  add column if not exists delivered_at timestamptz,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'webhook_deliveries_status_check'
      and conrelid = 'public.webhook_deliveries'::regclass
  ) then
    alter table public.webhook_deliveries
      add constraint webhook_deliveries_status_check
      check (status in ('PENDING', 'DELIVERED', 'FAILED', 'BLOCKED_SSRF'));
  end if;
end
$$;

create index if not exists idx_webhook_deliveries_tenant_created_at
  on public.webhook_deliveries (tenant_id, created_at desc);
create index if not exists idx_webhook_deliveries_endpoint_id
  on public.webhook_deliveries (endpoint_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 12. agent_tasks
-- Bounded autonomous neuro-symbolic agent task ledger.
-- ---------------------------------------------------------------------------
create table if not exists public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  status text not null default 'PENDING',
  goal text not null default '',
  pack_id text not null default 'pint_ae_1_0_5',
  model_used text,
  step_count integer not null default 0,
  max_steps integer not null default 6,
  min_confidence numeric(6,4),
  escalation_reason text,
  input_sanitized jsonb not null default '{}'::jsonb,
  result_json jsonb,
  trace_handle text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.agent_tasks
  add column if not exists tenant_id uuid,
  add column if not exists status text not null default 'PENDING',
  add column if not exists goal text not null default '',
  add column if not exists pack_id text not null default 'pint_ae_1_0_5',
  add column if not exists model_used text,
  add column if not exists step_count integer not null default 0,
  add column if not exists max_steps integer not null default 6,
  add column if not exists min_confidence numeric(6,4),
  add column if not exists escalation_reason text,
  add column if not exists input_sanitized jsonb not null default '{}'::jsonb,
  add column if not exists result_json jsonb,
  add column if not exists trace_handle text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'agent_tasks_status_check'
      and conrelid = 'public.agent_tasks'::regclass
  ) then
    alter table public.agent_tasks
      add constraint agent_tasks_status_check
      check (status in ('PENDING', 'RUNNING', 'INPUT_REQUIRED', 'HUMAN_REVIEW_REQUIRED', 'COMPLETED', 'FAILED', 'CANCELLED'));
  end if;
end
$$;

create index if not exists idx_agent_tasks_tenant_created_at
  on public.agent_tasks (tenant_id, created_at desc);
create index if not exists idx_agent_tasks_status_created_at
  on public.agent_tasks (status, created_at desc);

-- ---------------------------------------------------------------------------
-- 13. agent_steps
-- Step-by-step deterministic tool trace for agent runs.
-- ---------------------------------------------------------------------------
create table if not exists public.agent_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  task_id uuid references public.agent_tasks(id) on delete cascade,
  step_index integer not null default 0,
  tool_name text not null default '',
  args_hash text not null default '',
  untrusted_input boolean not null default true,
  guardrail_triggered boolean not null default false,
  guardrail_reason text,
  output_json jsonb not null default '{}'::jsonb,
  duration_ms numeric(10,3) not null default 0,
  created_at timestamptz not null default now()
);

alter table public.agent_steps
  add column if not exists tenant_id uuid,
  add column if not exists task_id uuid,
  add column if not exists step_index integer not null default 0,
  add column if not exists tool_name text not null default '',
  add column if not exists args_hash text not null default '',
  add column if not exists untrusted_input boolean not null default true,
  add column if not exists guardrail_triggered boolean not null default false,
  add column if not exists guardrail_reason text,
  add column if not exists output_json jsonb not null default '{}'::jsonb,
  add column if not exists duration_ms numeric(10,3) not null default 0,
  add column if not exists created_at timestamptz not null default now();

create index if not exists idx_agent_steps_task_step
  on public.agent_steps (task_id, step_index asc);
create index if not exists idx_agent_steps_tenant_created_at
  on public.agent_steps (tenant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 14. agent_procedural_memory
-- Tenant-scoped zero-PII procedural memory (hashed patterns only; no IBAN/TRN).
-- ---------------------------------------------------------------------------
create table if not exists public.agent_procedural_memory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  pattern_hash text not null default '',
  pack_id text not null default 'pint_ae_1_0_5',
  rule_id text not null default '',
  carrier_hash text,
  resolution_code text not null default '',
  hit_count integer not null default 1,
  confidence_score numeric(6,4) not null default 0.5,
  metadata jsonb not null default '{}'::jsonb,
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.agent_procedural_memory
  add column if not exists pattern_hash text not null default '',
  add column if not exists pack_id text not null default 'pint_ae_1_0_5',
  add column if not exists rule_id text not null default '',
  add column if not exists carrier_hash text,
  add column if not exists resolution_code text not null default '',
  add column if not exists hit_count integer not null default 1,
  add column if not exists confidence_score numeric(6,4) not null default 0.5,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists last_used_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();

create unique index if not exists idx_agent_procedural_memory_tenant_pattern_unique
  on public.agent_procedural_memory (tenant_id, pattern_hash);
create index if not exists idx_agent_procedural_memory_tenant_pack
  on public.agent_procedural_memory (tenant_id, pack_id, last_used_at desc);

-- ---------------------------------------------------------------------------
-- 15. Row Level Security (RLS) across all 14 tables
-- - ENABLE ROW LEVEL SECURITY
-- - REVOKE ALL FROM anon
-- - DROP POLICY IF EXISTS directly before every CREATE POLICY
-- - authenticated: SELECT scoped to JWT claim `tenant_id` (using ::text cast)
-- - service_role: ALL access for Worker persistence
-- ---------------------------------------------------------------------------
do $$
declare
  tbl text;
  all_tables text[] := array[
    'compliance_passports',
    'human_approvals',
    'recovery_leads',
    'invoice_unlocks',
    'defect_fingerprints',
    'ingest_events',
    'run_events',
    'transparency_checkpoints',
    'tenant_api_keys',
    'webhook_endpoints',
    'webhook_deliveries',
    'agent_tasks',
    'agent_steps',
    'agent_procedural_memory'
  ];
begin
  foreach tbl in array all_tables loop
    execute format('alter table public.%I enable row level security', tbl);

    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on table public.%I from anon', tbl);
    end if;

    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('drop policy if exists %I on public.%I', tbl || '_tenant_read', tbl);
      execute format(
        $policy$
        create policy %I
          on public.%I
          for select
          to authenticated
          using (
            tenant_id::text = (
              coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'tenant_id'
            )
          )
        $policy$,
        tbl || '_tenant_read',
        tbl
      );
    end if;

    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('drop policy if exists %I on public.%I', tbl || '_service_role_all', tbl);
      execute format(
        $policy$
        create policy %I
          on public.%I
          for all
          to service_role
          using (true)
          with check (true)
        $policy$,
        tbl || '_service_role_all',
        tbl
      );
    end if;
  end loop;
end
$$;

-- Force PostgREST schema cache reload immediately.
notify pgrst, 'reload schema';
