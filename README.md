# Sentinel Gateway

Autonomous neuro-symbolic pre-flight compliance engine for **UAE Peppol PINT AE 1.0.5** (UBL 2.1 XML) and **UCP 600** trade finance, deployed on Cloudflare Workers with a deterministic rule engine (`MOD_01`–`MOD_13`), fail-closed human-in-the-loop kill-switch (`C < 0.88`), edge security firewall, stateless MCP `2026-07-28` endpoint, multimodal document extraction, and Supabase ledger persistence.

- **Live Gateway & Command Center:** https://sentinel-gateway.acrn-vault.workers.dev/
- **Verification Report & Live Proofs:** [docs/VERIFICATION.md](docs/VERIFICATION.md)
- **Engineering Invariants:** [AGENTS.md](AGENTS.md)
- **E2E Playwright Suite:** [tests/e2e/README.md](tests/e2e/README.md)

## Status Summary (Day 4 — Commit `7aca765` + Release Proof Pack)

| Surface | Status | Notes |
| --- | --- | --- |
| Deterministic Core (`MOD_01`–`MOD_13`, UBL 2.1, SHA-256) | **PASS** | Pure TypeScript, zero runtime deps; 136 core/arena unit tests passing |
| Edge Gateway (`/health`, `/v1/validate`, `/api/v1/precheck`) | **LIVE** | Deployed on Cloudflare Workers; `< 6.000 ms` Worker CPU budget |
| Stateless MCP `2026-07-28` (`/mcp`) | **LIVE** | 8/8 live contract & rejection checks passing (`400`/`405` guards verified) |
| Command Center & Adversarial Arena UI (`apps/web/index.html`) | **LIVE** | Zero-build static assets; `16 / 16` live arena vectors verified, `0` page errors |
| Multimodal Extractor (`POST /v1/extract`) | **LIVE (Caveat)** | Stateless Gemini Interactions API (`gemini-helium` → `gemini-3.5-flash-lite`); verified live HTTP `200` (`29` 6-tuples, `04-document-extractor.png`), though upstream Gemini latency is variable (`4.1s` error / `38.8s` success / `>90s` timeout) |
| Supabase `compliance_passports` Ledger | **LIVE** | Live `POST /v1/validate` persisted HTTP `201` (`ed2a11b1-81b4-4fc3-ab68-34931e721a39`) |
| Supabase `human_approvals` Queue (`GET /v1/approvals`) | **LIVE (Blocker)** | `GET /v1/approvals` returns HTTP `200` (zero `42703`/`22P02` errors); `INSERT` currently returns HTTP `400` Postgres `23502` (`not_null_violation`) on legacy Day 1 `NOT NULL` columns — apply [`supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql`](supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql) |
| CI/CD Gates & Live Smoke Workflows | **READY** | `.github/workflows/ci.yml` + `.github/workflows/live-smoke.yml` (daily `12:00 UTC`) |

## Architecture Layout

```text
packages/core/          Zero-dependency deterministic compliance engine (MOD_01–MOD_13),
                        UBL 2.1 XML compiler, SHA-256 canonical manifest, and 16-vector arena.
apps/worker/            Cloudflare Worker (Hono) exposing REST validation, Gemini multimodal
                        extraction, HITL approval queue/decisions, and stateless MCP 2026-07-28.
apps/web/               Zero-build dark obsidian single-page Command Center served via
                        Cloudflare Workers Static Assets (binding: ASSETS).
supabase/migrations/    Idempotent PostgreSQL DDL, RLS policies, and schema upgrade migrations
                        for public.compliance_passports and public.human_approvals.
tests/e2e/              Python Playwright live E2E suite (desktop 1440x900) + MCP contract tests.
docs/demo-proof/        Live Playwright screenshots and structured e2e-results.json report.
.github/workflows/      CI verification gates, daily live smoke check, and health keep-alive crons.
```

## Quickstart

This repository intentionally omits `package-lock.json` (see [AGENTS.md](AGENTS.md)). Use `--no-package-lock` when installing locally or in CI.

```bash
# 1. Install workspace dev dependencies (Node 22+)
npm install --no-package-lock

# 2. Run the full Vitest suite (6 files, 201 tests)
npm test -- --no-file-parallelism

# 3. Strict TypeScript checks
npx tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler \
  packages/core/src/index.ts packages/core/src/arena.ts
npx tsc --noEmit --strict --target ES2022 --lib ES2022 --module ESNext --moduleResolution bundler \
  --types @cloudflare/workers-types apps/worker/src/ledger.ts

# 4. Cloudflare Worker dry-run bundle check
npx --prefix apps/worker wrangler deploy --dry-run --cwd apps/worker

# 5. Live Playwright E2E suite (requires Python Playwright)
BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_live_e2e.py
```

## Key Invariants

- **Fail-Closed Kill-Switch (`C < 0.88`):** Any extraction with minimum 6-tuple confidence below `0.88` (including empty or non-finite values) returns `HUMAN_REVIEW_REQUIRED`, `kill_switch_triggered: true`, `ubl_xml: null`, emits a SHA-256 manifest, and queues an approval record.
- **Unmutated Evaluation:** The edge security firewall detects/strips prompt injections and redacts sensitive fields into `redacted_payload` / `firewall.audit_trail` without mutating the document prior to `MOD_01`–`MOD_13` compliance checks.
- **Stateless MCP `2026-07-28`:** `POST /mcp` only (`GET`/`DELETE` return `405`), zero sessions (`Mcp-Session-Id` rejected with `400`), no `initialize` handshake (clients use `server/discover`).
- **Supabase Auth Header Safety:** Non-JWT secret keys (`sb_secret_*`) are sent only in `apikey`; `Authorization: Bearer` is attached strictly for legacy `eyJ*` JWT keys.

See [docs/VERIFICATION.md](docs/VERIFICATION.md) for reproducible `curl` recipes, exact live round-trip receipts, E2E screenshot proofs, and remaining operational notes.
