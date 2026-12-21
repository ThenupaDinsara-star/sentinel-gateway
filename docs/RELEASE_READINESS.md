# Sentinel Gateway `v2.0.0-final` — Release Readiness Report

**Release Tag:** `v2.0.0-final`  
**Live Deployment:** https://sentinel-gateway.acrn-vault.workers.dev/ (serving `de01af9`)  
**Decision:** **GO** — Production freeze approved with documented post-launch enhancements below.

## 1. Readiness Scorecard

| Domain | Status | Evidence |
| --- | --- | --- |
| Deterministic Core (`packages/core`) | **READY** | Zero runtime deps, pure Web Crypto, 85/85 benchmark (`p50 = 0.023 ms`), 510 seeded fuzz cases pass |
| Test & Chaos Verification | **READY** | Vitest `429/429` (16 files), Agent Evals `24/24`, Chaos Drill `10/10` |
| Security & Hygiene | **READY** | Zero deprecated Gemini IDs, zero hardcoded secrets, zero bare `oklch()`, zero `package-lock.json`, zero `Authorization: Bearer` service-role headers |
| Bundle Budgets | **READY** | Worker `133.50 KiB` gzip (≤ `275 KiB`), Web JS `88.45 KiB` gzip (≤ `150 KiB`) |
| Live Core Edge & Protocols | **READY** | `/health`, `/v1/packs`, `/v1/scan/fmc541`, `/v1/clear/auto`, `/v1/agent/run` (JSON+SSE), `/a2a`, `/mcp` (`-32020`, `-32022`, `405`, UI resource), `/v1/proofs/verify` (valid + 1-byte tamper), `/v1/extract` (`200`, `gemini-helium`, `5.68s`) |
| Live Supabase Persistence | **READY** | `compliance_passports` (`201`) and `human_approvals` (`PENDING` → `APPROVED` + `decision_receipt_sha256`, `persisted: true`) verified live. Execute `supabase/MASTER_SETUP.sql` + `supabase/verify_schema.sql` to ensure all 14 v2.0.0 tables are provisioned. |
| CI/CD Automation | **READY** | `ci.yml` enforces static scan, strict `tsc` (5 targets), Vitest, benchmark, agent evals, chaos drill, ES2020 build, gzip budgets, and Wrangler dry-run |
| Legal / Positioning Honesty | **READY** | Post-vacatur *WSC v. FMC* `§ 541.4` emits `ADVISORY` only; mandatory disclaimer present across UI, API, and OpenAPI |

## 2. Known Limitations & Post-v2.0.0 Follow-Ups (Honest Register)

1. **Cross-Isolate Ephemeral Run/Task Lookups (`runsById` / `taskStore`):**
   - `apps/worker/src/clearing.ts` (`runsById`) and `apps/worker/src/agent/orchestrator.ts` (`taskStore`) store runs/tasks in isolate-local memory. On Cloudflare's multi-isolate edge, sequential requests to `/v1/runs/:id/{replay,certificate.html}` or `/v1/agent/runs/:id/resume` can return HTTP `404` when routed to a fresh isolate.
   - **Follow-up:** Hydrate/read through Supabase (`run_events`, `agent_tasks`, `agent_steps`) once `supabase/MASTER_SETUP.sql` is applied across environments.
2. **Optional Live Revenue & Inbound Mail Secrets (Not Yet Bound):**
   - Live Stripe Checkout requires `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `ENFORCE_PAID_UNLOCK=true`.
   - Live Email Forwarding requires `INGEST_WEBHOOK_SECRET` on both `sentinel-gateway` and `templates/email-forwarder/` (`SENTINEL_TENANT_ID`).
   - Optional Ed25519 signing requires `A2A_SIGNING_KEY_JWK` and `TRANSPARENCY_SIGNING_KEY_JWK` (unsigned checkpoints/cards are honestly labeled today).
3. **Minor Mobile Layout Polish (`v2-08-mobile-clearing.png`):**
   - At `390x844`, the Clearing Desk `CardHeader` row places the title next to the mode toggle buttons without `flex-wrap`, wrapping the title narrowly.
   - **Follow-up:** Add `flex-wrap` to `CardHeader` in `apps/web/src/components/ui.tsx`.
4. **Unsigned Checkpoints & Agent Cards by Default:**
   - Intentional honest default (`unsigned-checkpoint-sha256`, `unsigned-card-sha256`, `signature: null`) until Ed25519 JWKs are provisioned.
