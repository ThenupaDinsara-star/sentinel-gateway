# Changelog

## [6.0.0] - 2026-12-30 (Production Freeze · 22/22 Verified)

### Architecture & Security Lock
- **Cloudflare Edge + D1 + SQLite DO Stack:** Workers Static Assets (`apps/web/dist`) paired with `apps/worker` Hono edge gateway, bound D1 database `sentinel-saas` (`4ae1a224-f096-46b8-ac9e-b8017e1a57cc`, migrations `0001_saas_init.sql` & `0002_autonomous_acquisition.sql`), and linearizable SQLite Durable Object `SENTINEL_LEDGER` (`transactionSync` single-actor serialization).
- **Cryptographic Stack:** Browser-side Ristretto255 Pedersen + 12-bit CDS94 ZK spend-cap proofs (`unitScale = 100` exact integer/BigInt odd-cent headroom, `0` bits leaked), native WebCrypto NIST FIPS 204 `ML-DSA-65` & FIPS 203 `ML-KEM-768` (`webcrypto_modern_algorithms` opt-in), RFC 6962 / `SCITT-ACR JSON draft projection (non-CBOR)` at `/api/v4/ledger/acr/:leafIndex`, and PBKDF2 100K preceded by `HMAC-SHA256` `AUTH_PEPPER`.
- **Zero-Linear-Pricing Commercial Engine (`packages/shared/src/dealRails.ts`):** Permanently purged `$49/mo`, `$250/mo`, and `$299/mo` subscriptions. Locked outcome-based rails:
  - **Rail 1A (PSP / PayFac VAS):** `15 bps`, floor `$0.075`, cap `$0.35`; Founding 10 (pre-Mar 1, 2027 24-month lock, live D1 counter `X / 10`) `$0.25/$0.10` vs. Standard `$0.29/$0.06` (`+$96,000` 24-mo PSP lock advantage at 100K tx/mo).
  - **Rail 1B (Ultra-Lean Hybrid):** `$0.12/tx` flat (`$0.08/$0.04`) + `15%` won dispute (`12%/3%`).
  - **Rail 2 (White-Label OEM):** `$0` license; `$0.08/seal` wholesale OR `20%` of partner's `25%` win fee (`5%` gross).
  - **Rail 3 (Amazon 1P Recovery):** `80/15/5` agency split, `82/18` direct, `$49` flat strictly for micro-claims `< $500`.
  - **State 4 Billing Rail Switcher:** `< $2,500/mo` Polar.sh (`Polar-Version: 2026-10` pinned ahead of Jan 11, 2027) vs. `>= $2,500/mo` B2B Wire/ACH (`~$25` flat) or `x402` Base USDC (only when `TREASURY_WALLET` is bound; `TREASURY_WALLET` and `MPP_VERIFIER_URL` kept strictly unbound in production).
- **6 Autonomous Acquisition Loops & Funnel (States 0 → 4):** Polite public-header Domain Grader (`/grade`, `/grade/:domain`, `/grade/:domain.svg`, 1-click Re-scan & permanent D1 Opt-out), Rail 3 Amazon 1P estimator (`/grade/amazon-1p`), Loop 2 verifier reverse-loop on passports/ACR projections, Loop 3 CLI (`packages/sentinel-audit`) & GitHub Action (`action/`), Loop 5 zero-gate Partner Portal (`/partners`, `/partners/:slug`), Loop 6 public-repo batch scanner (`.github/workflows/batch-readiness-scan.yml` + `/index/agentic-readiness` + `/index/feed.xml`), 100% browser-local Zero-PII `/backtest`, 50-row sandbox replay, `/legal/pilot-dpa` (Adult/Guardian or Holding Entity signatory block), and `/trust-pack`.
- **v6.0.1 Post-Release Audit Hardening (`c49372c`):** Fixed `assertSafeHttpsWebhookUrl(...).ok` SSRF check on partner webhooks, blocked IPv4/reserved hostnames & 302 redirect SSRF in public scanning, batched `/api/v4/internal/grades/batch` D1 lookups to stay under Workers Free 50-query limit, escaped JSON-LD against `</script>` breakout XSS, aligned `proveZkCap` bounds (`Number.isSafeInteger`, `spendNonce <= 128`), hardened browser-local RFC-4180 CSV parsing in `/backtest`, and added chunked concurrency + 5xx retry in `scripts/batch-scan.mjs`.
- **Verification Lock:** `22/22` live edge checks (`scripts/verify-live.mjs`), `35/35` Vitest files (`549/549` tests passing), clean `npm run build` (`@noble/curves@1.8.1` hoisted-safe), and `wrangler.jsonc` serving `/sdk/sentinel-guard.js` with zero `"!/*.js"` negative globs.

## v5.0.1-ga (2026-12-29)

### Fixed & Hardened
- **Stateless Cross-Isolate `ML-DSA-65` Verification (`apps/worker/src/pqc.ts`):** When `PQC_ATTESTATION_HMAC_SECRET` is unset, `verifyPqcAttestation` verifies deterministically from the submitted `ML-DSA-65` public JWK and signature without relying on isolate-local ephemeral HMAC keys (still verifying HMAC when `PQC_ATTESTATION_HMAC_SECRET` is configured or in `test-fallback` mode, and failing closed `403` on tampered payloads).
- **Full-Entrypoint Regression Coverage (`apps/worker/src/saas/saas.test.ts`):** Added real Worker `app.fetch()` tests covering `GET /api/v4/billing/plans` (`200`), unauthenticated `/api/v4/{keys,policies,usage,admin/overview}` (`401`), `GET /api/v4/auth/me` (`200`), and `POST /api/v4/pqc/attest` -> `POST /api/v4/pqc/verify` (`200` / `403`).
- **Live Audit (`scripts/verify-live.mjs`):** Check #1 now explicitly asserts and prints `saasDbBound=true`; post-deploy `scripts/verify-live.mjs` confirms full `15/15` production health.

## v5.0.0-launch (2026-12-29)

### Added
- **Full Commercial SaaS Control Plane (`apps/worker/src/saas/`, D1 `SAAS_DB`):**
  - 16-table indexed D1 schema (`0001_saas_init.sql`) with real `node:sqlite` in-memory test harness.
  - PBKDF2-SHA256 auth, opaque SHA-256 sessions, account lockout, password reset (revoking all sessions), email verification, TOTP RFC 6238 2FA + recovery codes, GDPR JSON export, and account deletion.
  - Workspaces, team invites, RBAC (`owner`, `admin`, `developer`, `viewer`), ownership transfer, notifications, and security audit logs.
  - Scoped `sg_live_` API keys (create with `Idempotency-Key`, rotate, revoke, IP allowlists) wired into `/api/v4/zk/verify-cap`, `/api/v4/pqc/*`, `/api/v4/tap/verify`, `/api/v4/ledger/seal-verdict`, and `/api/v4/mcp` with live `max_order_cents`, `daily_cap_cents`, and `blocked_merchants_json` enforcement + SSRF-safe HMAC-signed outbound webhooks.
  - Polar.sh (`2026-10`) Merchant of Record checkout, customer portal, and Standard Webhooks verification (`whsec_` base64 + legacy mode + timestamp drift & out-of-order protection).
  - Founder Operations Console (`/api/v4/admin/*`) and daily maintenance Cron Trigger (`0 3 * * *`).
- **Frontend SaaS, Legal & Discovery (`apps/web`):**
  - History API SPA routing (`/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/accept-invite`, `/dashboard`, `/billing`, `/settings`, `/pricing`, `/docs`, `/status`, `/verify/:nullifier`, `/contact`, `/privacy`, `/terms`, `/refund`, `/aup`, `/admin`).
  - PWA manifest, SVG favicon, Open Graph / Twitter metadata, JSON-LD schema, `/.well-known/security.txt`, `/robots.txt`, `/sitemap.xml`.

## v4.2.0-freeze (2026-12-29)
- Client-side Ristretto255 ZK prover (`zkClientProver.ts`), 2x simultaneous race test, browser SHA-256 hash-chain auditor, SQLite DO `transactionSync` atomicity, 64 KiB body caps, SVG XSS & CSP hardening, `/api/v4/health`, `/api/v4/ledger/seal-verdict`, and `scripts/verify-live.mjs`.

## v4.1.0-freeze (2026-12-29)
- Stateless MCP `2026-07-28` (`server/discover`), Dual-Rail HTTP `402` (`x402 v2` + `MPP`), `SCITT-ACR` JSON projection, and page-level WebMCP (`useSentinelWebMcp.ts`).
