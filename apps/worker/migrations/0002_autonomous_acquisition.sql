-- Sentinel Gateway v6.0.0-autonomous-engine — Idempotent Autonomous Acquisition Schema
-- Apply via: npx wrangler d1 migrations apply sentinel-saas --remote --cwd apps/worker

CREATE TABLE IF NOT EXISTS domain_grades (
  domain TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  cohort TEXT NOT NULL DEFAULT 'public',
  grade TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  ucp_version TEXT,
  has_acp INTEGER NOT NULL DEFAULT 0,
  has_agent_json INTEGER NOT NULL DEFAULT 0,
  has_mcp INTEGER NOT NULL DEFAULT 0,
  has_rfc9421 INTEGER NOT NULL DEFAULT 0,
  detected_psp_domain TEXT,
  is_us_ca_acquirer INTEGER NOT NULL DEFAULT 0,
  opted_out INTEGER NOT NULL DEFAULT 0,
  raw_signals_json TEXT NOT NULL DEFAULT '{}',
  previous_grade TEXT,
  scanned_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rescan_requests (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  action TEXT NOT NULL,
  requester_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  partner_name TEXT NOT NULL,
  partner_type TEXT NOT NULL DEFAULT 'agency',
  contact_email TEXT NOT NULL,
  rail TEXT NOT NULL DEFAULT 'rail_3_amazon_1p',
  webhook_url TEXT,
  ref_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referral_attributions (
  id TEXT PRIMARY KEY,
  partner_slug TEXT NOT NULL,
  ref_code TEXT NOT NULL,
  referred_domain TEXT,
  tenant_id TEXT,
  rail TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'stage0_scan',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partner_ledger (
  id TEXT PRIMARY KEY,
  partner_slug TEXT NOT NULL,
  rail TEXT NOT NULL,
  event_type TEXT NOT NULL,
  gross_cents INTEGER NOT NULL DEFAULT 0,
  partner_payout_cents INTEGER NOT NULL DEFAULT 0,
  sentinel_net_cents INTEGER NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  payout_status TEXT NOT NULL DEFAULT 'accrued',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS funnel_events (
  id TEXT PRIMARY KEY,
  stage TEXT NOT NULL,
  rail TEXT NOT NULL DEFAULT 'rail_1a_psp_vas',
  loop_source TEXT NOT NULL,
  domain TEXT,
  slug TEXT,
  referrer_domain_anon TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS commercial_contracts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  rail TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'founding_10',
  partner_slug TEXT,
  dpa_accepted_at TEXT,
  signatory_block_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  verified_mrr_cents INTEGER NOT NULL DEFAULT 0,
  collected_verified_arr_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Composite indexes for < 10ms cached/D1 edge queries
CREATE INDEX IF NOT EXISTS idx_domain_grades_slug_updated ON domain_grades(slug, updated_at);
CREATE INDEX IF NOT EXISTS idx_domain_grades_grade_updated ON domain_grades(grade, updated_at);
CREATE INDEX IF NOT EXISTS idx_domain_grades_psp ON domain_grades(detected_psp_domain);
CREATE INDEX IF NOT EXISTS idx_rescan_requests_domain_created ON rescan_requests(domain, created_at);
CREATE INDEX IF NOT EXISTS idx_partners_slug_updated ON partners(slug, updated_at);
CREATE INDEX IF NOT EXISTS idx_referral_attr_stage_rail ON referral_attributions(stage, rail);
CREATE INDEX IF NOT EXISTS idx_referral_attr_partner ON referral_attributions(partner_slug, created_at);
CREATE INDEX IF NOT EXISTS idx_partner_ledger_partner ON partner_ledger(partner_slug, created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_events_stage_rail ON funnel_events(stage, rail);
CREATE INDEX IF NOT EXISTS idx_funnel_events_slug_updated ON funnel_events(slug, created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_events_loop_source ON funnel_events(loop_source, created_at);
CREATE INDEX IF NOT EXISTS idx_contracts_stage_rail ON commercial_contracts(status, rail);
CREATE INDEX IF NOT EXISTS idx_contracts_tier_status ON commercial_contracts(tier, status);
