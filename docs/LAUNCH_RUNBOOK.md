# Sentinel Gateway v2.0.0-final — Launch Runbook

Operational runbook for deploying, verifying, monitoring, and flipping live integrations on **Sentinel Gateway v2.0.0-final** (`https://sentinel-gateway.acrn-vault.workers.dev`).

## 1. Apply Unified Supabase Database Schema

1. Open the **Supabase SQL Editor** for your project.
2. Paste and execute [`supabase/MASTER_SETUP.sql`](../supabase/MASTER_SETUP.sql) in full.
   - Idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP POLICY IF EXISTS` before `CREATE POLICY`, UUID `tenant_id`, RLS enabled on all 14 tables).
   - Automatically relaxes legacy Day 1 `NOT NULL` constraints on `public.human_approvals` (`run_id`, `reviewer_email`, `notes`, `decided_at`) that previously caused Postgres `23502`.
   - Ends with `notify pgrst, 'reload schema';`.
3. Paste and execute [`supabase/verify_schema.sql`](../supabase/verify_schema.sql) (read-only).
4. Confirm **every row** returns `status = 'PASS'` across `TABLE`, `COLUMN`, `LEGACY_NULLABLE`, `RLS`, `POLICY`, and `ANON_PRIVILEGE`.

## 2. Configure Cloudflare Worker Secrets & Vars

Set secrets via Wrangler (from `apps/worker/`) or Cloudflare Dashboard → **Workers & Pages → sentinel-gateway → Settings → Variables and Secrets**. Never commit secrets to git or `wrangler.jsonc`.

### Core Runtime (Already Bound in Production)
| Variable | Type | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Secret/Var | Project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret | Use `sb_secret_*` key — sent **strictly** in `apikey` header, never `Authorization: Bearer` |
| `GEMINI_API_KEY` | Secret | Google AI API key for stateless Interactions API (`store: false`, `x-goog-api-key`) |
| `GEMINI_MODEL` | Var (optional) | Defaults to `gemini-helium` |
| `GEMINI_FALLBACK_MODEL` | Var (optional) | Defaults to `gemini-3.5-flash-lite` |
| `GEMINI_API_BASE` | Var (optional) | Defaults to `https://generativelanguage.googleapis.com/v1/interactions` |

### Flip On Live Stripe Checkout & Paid Unlock Gate
| Variable | Type | Notes |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | Secret | Live (`sk_live_*`) or test (`sk_test_*`) Stripe secret key for `POST /v1/unlock/checkout` |
| `STRIPE_WEBHOOK_SECRET` | Secret | Signing secret (`whsec_*`) for `POST /v1/webhooks/stripe` (`t=...,v1=...`, ±300s tolerance) |
| `ENFORCE_PAID_UNLOCK` | Var | Set to `"true"` to gate full FMC 541 reports behind verified unlock |
| `UNLOCK_PRICE_USD` | Var (optional) | Defaults to `"149"` (enterprise `"299"`) |

Configure Stripe webhook endpoint to send `checkout.session.completed` to:
`https://sentinel-gateway.acrn-vault.workers.dev/v1/webhooks/stripe`

### Flip On Inbound Email Forwarding
1. On the main `sentinel-gateway` Worker, set:
   - `INGEST_WEBHOOK_SECRET` (Secret): strong random 32+ byte hex secret.
2. Deploy [`templates/email-forwarder/`](../templates/email-forwarder/) as a Cloudflare Email Routing Worker:
   - `INGEST_WEBHOOK_SECRET` (Secret): **exact same value** as on `sentinel-gateway`.
   - `SENTINEL_INGEST_URL` (Var, optional): defaults to `https://sentinel-gateway.acrn-vault.workers.dev/v1/ingest/email`.
   - `SENTINEL_TENANT_ID` (Var): target UUID tenant ID.
   - `MAX_RAW_EMAIL_BYTES` (Var, optional): raw body cap before truncation/rejection.
3. Route your inbound address (e.g., `invoices@yourdomain.com`) to the email-forwarder Worker in Cloudflare Email Routing.

### Optional Cryptographic Signing & HTTP 402
| Variable | Type | Notes |
| --- | --- | --- |
| `A2A_SIGNING_KEY_JWK` | Secret (optional) | Ed25519 private JWK to sign `/.well-known/agent-card.json` (otherwise honestly unsigned `unsigned-card-sha256`) |
| `A2A_KEY_ID` | Var (optional) | Key ID string (defaults to `sentinel-a2a-ed25519`) |
| `TRANSPARENCY_SIGNING_KEY_JWK` | Secret (optional) | Ed25519 private JWK to sign Merkle checkpoints |
| `ENABLE_HTTP_402` | Var (optional) | Set to `"true"` to enable HTTP 402 payment challenges (requires `STRIPE_MPP_SECRET` and/or `X402_VERIFIER_SECRET`) |
| `STRIPE_MPP_SECRET` | Secret (optional) | HMAC secret for Stripe MPP payment tokens |
| `X402_VERIFIER_SECRET` | Secret (optional) | HMAC secret for x402 payment tokens |

## 3. Deploy & Post-Deploy Verification

Cloudflare Workers Git integration auto-builds `apps/web` (`npm --prefix ../web run build`) and deploys `apps/worker` on pushes to `main`.

Verify any deployment with:

```bash
# Live health & pack catalog
curl -sS https://sentinel-gateway.acrn-vault.workers.dev/health | jq .
curl -sS https://sentinel-gateway.acrn-vault.workers.dev/v1/packs | jq '.packs | length'

# Full Playwright + API live verification suite
BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py
```

## 4. Rollback Procedure

- **Instant rollback (zero rebuild):** Cloudflare Dashboard → **Workers & Pages → sentinel-gateway → Deployments → Rollback** to prior verified version.
- **Git rollback:** `git revert <commit>` and push to `main`. Never force-push `main`.
- **Database safety:** `supabase/MASTER_SETUP.sql` is strictly additive and non-destructive; application rollbacks remain compatible with upgraded tables.

## 5. Ongoing Monitoring

- **GitHub Actions `ci.yml`:** Runs on every push/PR to `main` (security scan, strict `tsc`, Vitest, 85-fixture benchmark, 24-case agent evals, 10-drill chaos test, ES2020 Vite build, gzip bundle budgets, Wrangler dry-run).
- **GitHub Actions `live-smoke.yml`:** Daily at `12:00 UTC` (zero-secret read-only edge & MCP `2026-07-28` probe).
- **GitHub Actions `keep-alive.yml` / `supabase-keepalive.yml`:** Daily at `06:00 UTC` (`apikey`-only Supabase REST ping + Worker `/health` ping).
- **Cloudflare Workers Observability:** `head_sampling_rate: 1` enabled in `apps/worker/wrangler.jsonc`.
