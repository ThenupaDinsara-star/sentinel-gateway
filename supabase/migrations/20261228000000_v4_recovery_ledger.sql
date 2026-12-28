-- Sentinel Gateway v4.0 Append-Only Recovery & Toll Ledger + RLS
-- Strictly idempotent. Never mutates existing v3.1.0 tables.

CREATE TABLE IF NOT EXISTS public.v4_recovery_ledger (
  ledger_id text PRIMARY KEY,
  tenant_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'::uuid,
  agent_id text NOT NULL,
  api_key_id text NULL,
  pack_id text NOT NULL,
  tool_name text NOT NULL,
  verdict text NOT NULL,
  recoverable_usd numeric(14,2) NOT NULL DEFAULT 0,
  estimated_contingency_fee_usd numeric(14,2) NOT NULL DEFAULT 0,
  compute_cost_usd numeric(14,6) NULL,
  toll_fee_usd numeric(14,2) NOT NULL DEFAULT 0,
  latency_ms numeric(12,3) NOT NULL DEFAULT 0,
  leaf_hash text NOT NULL,
  source text NOT NULL DEFAULT 'live',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_v4_recovery_ledger_created_at
  ON public.v4_recovery_ledger (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_v4_recovery_ledger_tenant_source
  ON public.v4_recovery_ledger (tenant_id, source);

ALTER TABLE public.v4_recovery_ledger ENABLE ROW LEVEL SECURITY;

-- Append-only guard: block UPDATE and DELETE at the database trigger layer.
CREATE OR REPLACE FUNCTION public.v4_block_ledger_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'v4_recovery_ledger is strictly append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_v4_recovery_ledger_no_update ON public.v4_recovery_ledger;
CREATE TRIGGER trg_v4_recovery_ledger_no_update
  BEFORE UPDATE ON public.v4_recovery_ledger
  FOR EACH ROW EXECUTE FUNCTION public.v4_block_ledger_mutation();

DROP TRIGGER IF EXISTS trg_v4_recovery_ledger_no_delete ON public.v4_recovery_ledger;
CREATE TRIGGER trg_v4_recovery_ledger_no_delete
  BEFORE DELETE ON public.v4_recovery_ledger
  FOR EACH ROW EXECUTE FUNCTION public.v4_block_ledger_mutation();

-- Live KPI view strictly excluding qa_smoke rows
CREATE OR REPLACE VIEW public.v4_recovery_ledger_live_kpis AS
SELECT
  COUNT(*)::bigint AS total_entries,
  COALESCE(SUM(recoverable_usd), 0)::numeric(14,2) AS total_recoverable_usd,
  COALESCE(SUM(estimated_contingency_fee_usd), 0)::numeric(14,2) AS total_contingency_fee_usd,
  COALESCE(SUM(toll_fee_usd), 0)::numeric(14,2) AS total_toll_fee_usd,
  AVG(latency_ms)::numeric(12,3) AS avg_latency_ms
FROM public.v4_recovery_ledger
WHERE source <> 'qa_smoke';
