# Changelog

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
