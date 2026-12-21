-- Sentinel Gateway v2.0.0-final — verify_schema.sql
--
-- Read-only schema verification query.
-- Outputs: check_type, target, status ('PASS' | 'FAIL'), detail

with expected_tables(table_name) as (
  values
    ('compliance_passports'),
    ('human_approvals'),
    ('recovery_leads'),
    ('invoice_unlocks'),
    ('defect_fingerprints'),
    ('ingest_events'),
    ('run_events'),
    ('transparency_checkpoints'),
    ('tenant_api_keys'),
    ('webhook_endpoints'),
    ('webhook_deliveries'),
    ('agent_tasks'),
    ('agent_steps'),
    ('agent_procedural_memory')
),
expected_columns(table_name, column_name) as (
  values
    ('compliance_passports', 'id'),
    ('compliance_passports', 'tenant_id'),
    ('compliance_passports', 'sha256_manifest'),
    ('compliance_passports', 'invoice_number'),
    ('compliance_passports', 'doc_type'),
    ('compliance_passports', 'status'),
    ('compliance_passports', 'penalty_exposure_aed'),
    ('compliance_passports', 'cpu_ms'),
    ('compliance_passports', 'source'),
    ('compliance_passports', 'manifest_payload'),
    ('compliance_passports', 'created_at'),

    ('human_approvals', 'id'),
    ('human_approvals', 'tenant_id'),
    ('human_approvals', 'invoice_number'),
    ('human_approvals', 'doc_type'),
    ('human_approvals', 'min_confidence'),
    ('human_approvals', 'threshold'),
    ('human_approvals', 'sha256_manifest'),
    ('human_approvals', 'injection_blocked'),
    ('human_approvals', 'redacted_count'),
    ('human_approvals', 'redacted_payload'),
    ('human_approvals', 'reason'),
    ('human_approvals', 'status'),
    ('human_approvals', 'decision_note'),
    ('human_approvals', 'decided_by'),
    ('human_approvals', 'decided_at'),
    ('human_approvals', 'decision_receipt_sha256'),
    ('human_approvals', 'created_at'),
    ('human_approvals', 'updated_at'),

    ('recovery_leads', 'id'),
    ('recovery_leads', 'tenant_id'),
    ('recovery_leads', 'email'),
    ('recovery_leads', 'corridor'),
    ('recovery_leads', 'estimated_exposure_usd'),
    ('recovery_leads', 'status'),

    ('invoice_unlocks', 'id'),
    ('invoice_unlocks', 'tenant_id'),
    ('invoice_unlocks', 'invoice_ref'),
    ('invoice_unlocks', 'payment_protocol'),
    ('invoice_unlocks', 'payment_nonce'),
    ('invoice_unlocks', 'receipt_sha256'),

    ('defect_fingerprints', 'id'),
    ('defect_fingerprints', 'tenant_id'),
    ('defect_fingerprints', 'fingerprint_hash'),
    ('defect_fingerprints', 'pack_id'),
    ('defect_fingerprints', 'rule_id'),
    ('defect_fingerprints', 'occurrence_count'),

    ('ingest_events', 'id'),
    ('ingest_events', 'tenant_id'),
    ('ingest_events', 'source'),
    ('ingest_events', 'content_sha256'),
    ('ingest_events', 'injection_blocked'),
    ('ingest_events', 'redacted_count'),

    ('run_events', 'id'),
    ('run_events', 'tenant_id'),
    ('run_events', 'run_id'),
    ('run_events', 'seq'),
    ('run_events', 'stage'),
    ('run_events', 'prev_hash'),
    ('run_events', 'event_hash'),

    ('transparency_checkpoints', 'id'),
    ('transparency_checkpoints', 'tenant_id'),
    ('transparency_checkpoints', 'tree_size'),
    ('transparency_checkpoints', 'merkle_root'),
    ('transparency_checkpoints', 'signature_scheme'),

    ('tenant_api_keys', 'id'),
    ('tenant_api_keys', 'tenant_id'),
    ('tenant_api_keys', 'key_prefix'),
    ('tenant_api_keys', 'key_env'),
    ('tenant_api_keys', 'key_salt'),
    ('tenant_api_keys', 'key_hash'),
    ('tenant_api_keys', 'scopes'),

    ('webhook_endpoints', 'id'),
    ('webhook_endpoints', 'tenant_id'),
    ('webhook_endpoints', 'url'),
    ('webhook_endpoints', 'signing_secret_hash'),
    ('webhook_endpoints', 'events'),
    ('webhook_endpoints', 'active'),

    ('webhook_deliveries', 'id'),
    ('webhook_deliveries', 'tenant_id'),
    ('webhook_deliveries', 'endpoint_id'),
    ('webhook_deliveries', 'event_type'),
    ('webhook_deliveries', 'payload_sha256'),
    ('webhook_deliveries', 'signature_header'),
    ('webhook_deliveries', 'attempt_count'),
    ('webhook_deliveries', 'status'),

    ('agent_tasks', 'id'),
    ('agent_tasks', 'tenant_id'),
    ('agent_tasks', 'status'),
    ('agent_tasks', 'goal'),
    ('agent_tasks', 'pack_id'),
    ('agent_tasks', 'step_count'),
    ('agent_tasks', 'max_steps'),
    ('agent_tasks', 'trace_handle'),

    ('agent_steps', 'id'),
    ('agent_steps', 'tenant_id'),
    ('agent_steps', 'task_id'),
    ('agent_steps', 'step_index'),
    ('agent_steps', 'tool_name'),
    ('agent_steps', 'args_hash'),
    ('agent_steps', 'guardrail_triggered'),

    ('agent_procedural_memory', 'id'),
    ('agent_procedural_memory', 'tenant_id'),
    ('agent_procedural_memory', 'pattern_hash'),
    ('agent_procedural_memory', 'pack_id'),
    ('agent_procedural_memory', 'rule_id'),
    ('agent_procedural_memory', 'resolution_code'),
    ('agent_procedural_memory', 'hit_count')
),
expected_policies(table_name, policy_name) as (
  select t.table_name, t.table_name || '_tenant_read'
  from expected_tables t
  union all
  select t.table_name, t.table_name || '_service_role_all'
  from expected_tables t
),
legacy_nullable_cols(column_name) as (
  values
    ('tenant_id'),
    ('run_id'),
    ('reviewer_email'),
    ('notes'),
    ('decided_at')
)

select
  'TABLE' as check_type,
  'public.' || t.table_name as target,
  case when pt.tablename is not null then 'PASS' else 'FAIL' end as status,
  case when pt.tablename is not null then 'table exists' else 'missing table' end as detail
from expected_tables t
left join pg_tables pt
  on pt.schemaname = 'public' and pt.tablename = t.table_name

union all

select
  'COLUMN' as check_type,
  'public.' || c.table_name || '.' || c.column_name as target,
  case when ic.column_name is not null then 'PASS' else 'FAIL' end as status,
  case
    when ic.column_name is not null then 'type=' || ic.data_type || ', nullable=' || ic.is_nullable
    else 'missing column'
  end as detail
from expected_columns c
left join information_schema.columns ic
  on ic.table_schema = 'public'
 and ic.table_name = c.table_name
 and ic.column_name = c.column_name

union all

select
  'LEGACY_NULLABLE' as check_type,
  'public.human_approvals.' || ln.column_name as target,
  case
    when ic.column_name is null then 'PASS'
    when ic.is_nullable = 'YES' then 'PASS'
    else 'FAIL'
  end as status,
  case
    when ic.column_name is null then 'column not present (ok)'
    when ic.is_nullable = 'YES' then 'nullable=YES (ok)'
    else 'still NOT NULL (blocks Day 3+ inserts)'
  end as detail
from legacy_nullable_cols ln
left join information_schema.columns ic
  on ic.table_schema = 'public'
 and ic.table_name = 'human_approvals'
 and ic.column_name = ln.column_name

union all

select
  'RLS' as check_type,
  'public.' || t.table_name as target,
  case when cls.relrowsecurity is true then 'PASS' else 'FAIL' end as status,
  case
    when cls.oid is null then 'table missing'
    when cls.relrowsecurity is true then 'row level security enabled'
    else 'row level security DISABLED'
  end as detail
from expected_tables t
left join pg_namespace ns on ns.nspname = 'public'
left join pg_class cls on cls.relnamespace = ns.oid and cls.relname = t.table_name and cls.relkind = 'r'

union all

select
  'POLICY' as check_type,
  'public.' || p.table_name || ':' || p.policy_name as target,
  case when pp.policyname is not null then 'PASS' else 'FAIL' end as status,
  case
    when pp.policyname is not null then 'cmd=' || pp.cmd || ', roles=' || array_to_string(pp.roles, ',')
    else 'missing RLS policy'
  end as detail
from expected_policies p
left join pg_policies pp
  on pp.schemaname = 'public'
 and pp.tablename = p.table_name
 and pp.policyname = p.policy_name

union all

select
  'ANON_PRIVILEGE' as check_type,
  'public.' || t.table_name as target,
  case
    when exists (
      select 1 from pg_roles where rolname = 'anon'
    ) and to_regclass('public.' || t.table_name) is not null and (
      has_table_privilege('anon', 'public.' || t.table_name, 'SELECT')
      or has_table_privilege('anon', 'public.' || t.table_name, 'INSERT')
      or has_table_privilege('anon', 'public.' || t.table_name, 'UPDATE')
      or has_table_privilege('anon', 'public.' || t.table_name, 'DELETE')
    ) then 'FAIL'
    else 'PASS'
  end as status,
  case
    when not exists (select 1 from pg_roles where rolname = 'anon') then 'anon role absent (ok)'
    when to_regclass('public.' || t.table_name) is null then 'table missing'
    else 'anon access check'
  end as detail
from expected_tables t

order by check_type, target;
