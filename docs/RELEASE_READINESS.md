# Sentinel Gateway `v3.1.0-final` — Release Readiness Report

**Release Tag:** `v3.1.0-final` *(existing `v3.0.0` and `v3.0.1-championship` tags preserved)*  
**Live Deployment:** https://sentinel-gateway.acrn-vault.workers.dev/ (serving `ad818d4` / `assets/index-Cajf8X9m.js`)  
**Decision:** **GO — FREEZE & SHIP.** All **51 / 51 live E2E checks PASS (`0` failed)**, all **25 / 25 Vitest files (489 / 489 tests)** pass, strict TypeScript exits `0`, Worker gzip is **`186.48 KiB`** (`<= 275 KiB`), and total Web JS gzip is **`133.08 KiB` (L6) / `132.72 KiB` (L9)** (`89.06 KiB` eager Tab 1; `<= 150 KiB`).

## 1. Readiness Scorecard

| Domain | Status | Evidence |
| --- | --- | --- |
| Spacious Clearing Terminal (`apps/web`) | **READY** | `976px` Overview card at `1366x768`, Obsidian Dark `#0B0D11` + Light `#F5F6F8`, 0 ellipsis in rail/topbar, clean print-to-paper `@media print`, `390x844` mobile zero overflow |
| Bilingual EN/AR & BiDi Parity | **READY** | `0` English leaks & `0` BiDi bugs across all 5 sample cases + Tab 7 in AR; rail mirrored; `<Money />` (`USD 24,200`) + single `<Ltr>` party-pair arrow |
| Backend Recovery Engine | **READY** | Fast-path `/v1/extract` (`677.8ms`, 0 LLM), honest `gemini-helium` / `gemini-3.5-flash-lite` telemetry, 1–5 doc `/v1/bundles/audit` (`persisted: true`), dispute `.html`/CRLF-safe `.eml`/`.ics`, `qa_smoke` exclusion verified |
| Security & Auth Hardening | **READY** | Dual signed inbound `401` gates (`/v1/ingest/inbound` + Resend `/api/ingest/email`), malformed UUIDs return `404` (`0` `22P02`/`500`), `560 KiB` bundle rejected `400`, zero secrets in served HTML/JS/`embed.js`, strict CSP on Worker routes |
| Protocols & Evidence Graph | **READY** | Stateless MCP `2026-07-28`, A2A v1.0 UUID tenant isolation, RFC 6962 Merkle proofs, Evidence Graph in `Proof & Trace`, offline `certificate.html` verified |
| Tests & Bundle Budgets | **READY** | Vitest `25 / 25` files (**`489 / 489`**), Live E2E **`51 / 51`**, Worker **`186.48 KiB` gz**, Web JS **`133.08 KiB` gz6** (`132.72 KiB` gz9) |
| Legal / Positioning Honesty | **READY** | Post-vacatur *WSC v. FMC* `§ 541.4` emits `ADVISORY` only; mandatory disclaimer visible across UI, API, dispute packets, and docs |

## 2. Release Commits (`236789a` → `v3.1.0-final`)

- `0314380` — `feat(web): v3.1.0 spacious clearing terminal, full AR/BiDi parity, recovery UX, and Evidence Graph`
- `8b1ea51` — `fix(v3.1.0): persist case_source/validate source, guard /v1/validate 400, lift light contrast & polish AR/print`
- `ad818d4` — `fix(web): isolate entire Parties pair inside single <Ltr> so AR arrow stays carrier -> buyer` *(live deployed app)*

## 3. Honest Operational Notes

1. **Historical Live DB Rows:** Default `GET /v1/cases` includes earlier live/synthetic probe records created prior to `8b1ea51` (`total_cases: 125`, `USD 80,700`, `AED 255,000` — separate honest totals, never blended). All new `qa_smoke` records from `8b1ea51` onward are strictly excluded (`qa_excluded: true`).
2. **Root Static Asset CSP:** `/` is served directly by Cloudflare Workers Static Assets edge cache; Worker-injected `CSP`/`Referrer-Policy`/`Permissions-Policy` apply on `/health`, `/v1/*`, `/verify/*`, and `/r/*`. Optional `_headers` file can extend CSP to static HTML if desired.
3. **Optional Live Secrets:** `STRIPE_*`, `ENFORCE_PAID_UNLOCK=true`, `INGEST_WEBHOOK_SECRET`, `A2A_SIGNING_KEY_JWK`, and `TRANSPARENCY_SIGNING_KEY_JWK` remain optional; unsigned checkpoints/agent cards honestly report `unsigned-checkpoint-sha256` / `unsigned-card-sha256`.
4. **Submission & Demo Guide:** See [SUBMISSION_AND_DEMO_RUNBOOK.md](SUBMISSION_AND_DEMO_RUNBOOK.md).
