# Sentinel Gateway (`v6.0.0` · Production Live · 22/22 Verified)

Zero-Knowledge Post-Quantum Blind Clearinghouse, Autonomous Agentic-Commerce Guardrail, and Self-Serve Outcome-Based Clearing Platform on Cloudflare Workers.

> **Positioning:** Sentinel Gateway is cryptographic verification, spend-policy enforcement, and dispute-evidence software. **NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.**

**Live Edge:** <https://sentinel-gateway.acrn-vault.workers.dev> · [Pricing](/pricing) · [Readiness Index](/index/agentic-readiness) · [Domain Grader](/grade) · [Local Backtest](/backtest) · [Trust Pack](/trust-pack) · [Changelog](CHANGELOG.md) · [Operations Runbook](OPERATIONS_HANDOFF.md)

## Architecture

```
Browser (True ZK Prover + WebMCP + React SPA)
   │
   ├─► Cloudflare Workers Static Assets (apps/web/dist, SPA fallback)
   └─► Edge Gateway (apps/worker, Hono)
         ├── Crypto / Clearing:
         │     ├── /api/v4/zk/*       (Ristretto255 Pedersen + 12-bit CDS94 + ML-DSA-65)
         │     ├── /api/v4/pqc/*      (NIST FIPS 204 ML-DSA-65 & FIPS 203 ML-KEM-768)
         │     ├── /api/v4/tap/verify (Visa TAP / RFC 9421 + SQLite nonce replay guard)
         │     ├── /api/v4/ledger/*   (Linearizable SQLite DO chain + SCITT-ACR JSON)
         │     └── /api/v4/mcp        (Stateless MCP 2026-07-28 + Dual-Rail 402: x402 v2 & MPP)
         ├── Durable Object: SENTINEL_LEDGER (SQLite ACID nullifiers, nonces, transparency_log, KEM)
         └── SaaS Control Plane (Cloudflare D1 `SAAS_DB` + Native `ratelimits` + Cron):
               ├── /api/v4/auth/*     (PBKDF2-SHA256, sessions, TOTP 2FA, reset, email verify)
               ├── /api/v4/keys*      (sg_live_ keys, scopes, IP allowlists, rotation, revoke)
               ├── /api/v4/policies*  (Live spend-cap & merchant enforcement + SSRF-safe HMAC webhooks)
               ├── /api/v4/billing/*  (Polar.sh 2026-10 MoR checkout, portal, Standard Webhooks)
               └── /api/v4/admin/*    (Superadmin overview, workspace plan/suspend, tickets, outbox)
```

## Live Verification

Run the zero-dependency live audit harness against production or local dev:

```bash
node scripts/verify-live.mjs https://sentinel-gateway.acrn-vault.workers.dev
```

## Setup & Deployment

1. **D1 Database & Migrations:**
   ```bash
   npx wrangler d1 create sentinel-saas
   # Update database_id in apps/worker/wrangler.jsonc
   npx wrangler d1 migrations apply sentinel-saas --remote --cwd apps/worker
   ```
2. **Optional Production Secrets (`wrangler secret put`):**
   See [`apps/worker/.dev.vars.example`](apps/worker/.dev.vars.example) for `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_PRODUCT_PRO_ID`, `POLAR_PRODUCT_SCALE_ID`, `TREASURY_WALLET`, `MPP_VERIFIER_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS`, `TOTP_ENC_KEY`.
3. **Run Tests & Build:**
   ```bash
   npm test -- --no-file-parallelism
   npx tsc --noEmit -p apps/web/tsconfig.json && npm --prefix apps/web run build
   cd apps/worker && npx wrangler deploy --dry-run
   ```

## Truthful Scope Boundaries

- **Prover Modes:** Local Browser Proving is the default (`secretMaxCap` never leaves the browser); `/api/v4/zk/prove-cap` is an optional server sandbox helper.
- **SCITT-ACR:** `/api/v4/ledger/acr/:leafIndex` emits an explicit `format: "json-projection"` aligning with `draft-romo-scitt-agentic-commerce-receipts-01`, signed with `ML-DSA-65` (not binary `application/acr+cbor`).
- **Payments:** HTTP `402` settlement and Polar.sh subscriptions fail closed (`unconfigured` / `503`) unless `TREASURY_WALLET` / `POLAR_*` secrets are configured.
