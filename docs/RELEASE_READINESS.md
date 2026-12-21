# Sentinel Gateway `v2.1.0-final` — Release Readiness Report

**Release Tag:** `v2.1.0-final`  
**Live Deployment:** https://sentinel-gateway.acrn-vault.workers.dev/ (serving `d71b83e`)  
**Decision:** **GO** — Production freeze approved. All 47/47 live E2E checks, cross-isolate durability flows, strict CSP headers, and flagship clearinghouse UI checks pass with `0` errors.

## 1. Readiness Scorecard

| Domain | Status | Evidence |
| --- | --- | --- |
| Deterministic Core (`packages/core`) | **READY** | Zero runtime deps, pure Web Crypto, `85/85` benchmark (`p50 = 0.022 ms`, `p95 = 0.048 ms`), `510` seeded fuzz cases pass |
| Test & Chaos Verification | **READY** | Vitest `437/437` (`17` files), Agent Evals `24/24`, Chaos Drill `10/10` |
| Security & Hygiene | **READY** | Zero deprecated Gemini IDs, zero hardcoded secrets, zero bare `oklch()`, zero `package-lock.json`, zero emojis, zero purple/violet hex, zero lowercase `onclick=`, route-specific strict CSP preserved on `/r/:token` & `/verify/:id` |
| Bundle Budgets | **READY** | Worker `141.02 KiB` gzip (`142.02 KiB` Wrangler, ≤ `275 KiB`), Web JS `93.27 KiB` gzip (≤ `150 KiB`), CSS `5.99 KiB` gzip, `embed.js` `1.90 KiB` gzip |
| Live Core Edge & Protocols | **READY** | **47/47 live E2E PASS (`0` FAIL, `0` `pageerror`, `0` `console.error`)** across `/health`, `/v1/packs`, `/v1/scan/fmc541`, `/v1/clear/auto`, `/v1/agent/run` (JSON+SSE), `/a2a`, `/mcp` (`-32020`, `-32022`, `405`, UI resource), `/v1/proofs/verify`, `/v1/extract` (`200`, `gemini-3.5-flash-lite` automatic failover), and branded `/r/:token` HTML |
| Cross-Isolate Durability & Supabase | **READY** | `POST /v1/agent/runs/:id/resume` (`200 COMPLETED`), `POST /v1/runs/:id/replay` (`200`), `GET /v1/runs/:id/certificate.html` (`200`, verified offline), `GET /r/:token` (`200`), `GET /v1/transparency/checkpoint` (`200`, `tree_size=1`), `compliance_passports` (`201`), and `human_approvals` (`PENDING` → `APPROVED` + `decision_receipt_sha256`, `persisted: true`) verified live |
| Flagship 7-Workspace UI & Mobile/RTL | **READY** | Default `/` route is `Autonomous Agent`; zero truncation on `Sentinel Gateway v2.1` rail (`252px`) and all `5` scenario cards (`1440x900`); Obsidian Carbon dark + Editorial Slate Light (`v2-13-light-mode.png`); mobile `390x844` zero horizontal overflow (`390/390`); Arabic RTL (`dir="rtl"`, `31` `.ltr-pin` elements, `0` non-LTR) |
| CI/CD Automation | **READY** | `ci.yml` enforces static scan, strict `tsc` (`5` targets), Vitest, benchmark, agent evals, chaos drill, ES2020 build, gzip budgets, and Wrangler dry-run |
| Legal / Positioning Honesty | **READY** | Post-vacatur *WSC v. FMC* `§ 541.4` emits `ADVISORY` only; mandatory disclaimer present across UI, branded proof HTML, API, and OpenAPI |

## 2. Resolved Since `v2.0.0-final`

1. **Cross-Isolate Run/Task/Checkpoint Persistence (`RESOLVED`):** `runsById`, `taskStore`, replay events, share tokens, and transparency checkpoints now hydrate seamlessly through Supabase across Cloudflare edge isolates (`47/47` live E2E PASS).
2. **Route-Specific Strict CSP Preservation (`RESOLVED` in `d71b83e`):** `apps/worker/src/index.ts` preserves route-level `Content-Security-Policy` headers (`default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';`) on `/r/:token`, `/verify/:id`, and `/v1/runs/:id/certificate.html`.
3. **Mobile `CardHeader` Wrapping & Left Rail Brand Width (`RESOLVED`):** Mobile `390x844` Clearing Desk wraps cleanly with zero overflow (`390/390`), and the widened `252px` left rail renders `Sentinel Gateway v2.1` with zero truncation.

## 3. Optional Environment Secrets (Honest Register)

1. **Optional Live Revenue & Inbound Mail Secrets (Not Yet Bound):**
   - Live Stripe Checkout requires `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `ENFORCE_PAID_UNLOCK=true`.
   - Live Email Forwarding requires `INGEST_WEBHOOK_SECRET` on both `sentinel-gateway` and `templates/email-forwarder/` (`SENTINEL_TENANT_ID`).
2. **Unsigned Checkpoints & Agent Cards by Default:**
   - Intentional honest default (`unsigned-checkpoint-sha256`, `unsigned-card-sha256`, `signature: null`) until optional Ed25519 JWKs (`A2A_SIGNING_KEY_JWK`, `TRANSPARENCY_SIGNING_KEY_JWK`) are provisioned.
3. **OpenAPI Info Version String:**
   - `/v1/openapi.json` currently reports `info.version = "2.0.0-final"` (cosmetic metadata; all routes match `v2.1.0-final`).
