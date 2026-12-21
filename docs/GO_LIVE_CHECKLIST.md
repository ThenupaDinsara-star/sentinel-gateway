# Sentinel Gateway v2.0.0-final — 1-Page Go-Live Checklist

Use this sheet to flip **Sentinel Gateway** from sandbox-safe deployment to full live production revenue & ingestion.

## 1. Database Bootstrap (Supabase SQL Editor)
- [ ] Run [`supabase/MASTER_SETUP.sql`](../supabase/MASTER_SETUP.sql) (idempotent; creates/upgrades all 14 UUID-isolated tables, RLS policies, and relaxes legacy `human_approvals` `NOT NULL` constraints that trigger Postgres `23502`).
- [ ] Run [`supabase/verify_schema.sql`](../supabase/verify_schema.sql) and verify **all rows return `PASS`**.
- [ ] Re-run live `POST /v1/validate` with `minConfidence: 0.72` and confirm `human_approvals` persists (`201`), then approve via `POST /v1/approvals/:id/decide` to capture `decision_receipt_sha256`.

## 2. Flip Live Stripe Checkout (`POST /v1/unlock/checkout` & `/v1/webhooks/stripe`)
- [ ] `STRIPE_SECRET_KEY` — live `sk_live_*` (or `sk_test_*` for staging)
- [ ] `STRIPE_WEBHOOK_SECRET` — `whsec_*` matching `https://sentinel-gateway.acrn-vault.workers.dev/v1/webhooks/stripe` (`checkout.session.completed`)
- [ ] `ENFORCE_PAID_UNLOCK=true` — enforces verified unlock on full FMC 541 reports
- [ ] `UNLOCK_PRICE_USD=149` *(optional; default `149`, enterprise `299`)*

## 3. Flip Live Inbound Email Forwarding (`POST /v1/ingest/email`)
- [ ] Set `INGEST_WEBHOOK_SECRET` (32+ byte random secret) on **`sentinel-gateway`** Worker
- [ ] Deploy [`templates/email-forwarder/`](../templates/email-forwarder/) with:
  - `INGEST_WEBHOOK_SECRET` *(identical secret)*
  - `SENTINEL_TENANT_ID` *(UUID of target tenant)*
  - `SENTINEL_INGEST_URL` *(optional; defaults to `https://sentinel-gateway.acrn-vault.workers.dev/v1/ingest/email`)*
  - `MAX_RAW_EMAIL_BYTES` *(optional raw email size cap)*
- [ ] Bind Cloudflare Email Routing address to the deployed forwarder Worker

## 4. Optional Production Hardening
- [ ] `A2A_SIGNING_KEY_JWK` (+ optional `A2A_KEY_ID`) — Ed25519 signing for `/.well-known/agent-card.json`
- [ ] `TRANSPARENCY_SIGNING_KEY_JWK` — Ed25519 signing for Merkle checkpoints
- [ ] `ENABLE_HTTP_402=true` + `STRIPE_MPP_SECRET` and/or `X402_VERIFIER_SECRET` — machine-to-machine HTTP 402 paywall
- [ ] Confirm `GEMINI_API_KEY` quota/billing headroom for `POST /v1/extract` (`gemini-helium` → `gemini-3.5-flash-lite`)

## 5. Final Smoke Check
- [ ] `BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py`
- [ ] Legal/compliance review sign-off: UI, API, and dispute templates state *"NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP."*
