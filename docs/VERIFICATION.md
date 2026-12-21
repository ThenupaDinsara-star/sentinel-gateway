# Sentinel Gateway — `v2.0.0-final` Verification Report

**Production URL:** https://sentinel-gateway.acrn-vault.workers.dev/  
**Live Deployed App Commit:** `de01af9` (`feat(ui,sdk): v2.0.0 flagship 7-workspace workbench, embed widget, SDK, and email forwarder`)  
**Verification Date:** `2026-12-21` (UTC)  
**Positioning Disclaimer:** *Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.*

---

## 1. Local Verification Gates

All mandatory CI/release gates were executed directly in this environment against `de01af9`:

| Gate | Command | Result |
| --- | --- | --- |
| Static Security & Hygiene Scan | Deprecated Gemini IDs (`2.5-flash`/`2.5-pro`/`4-argon`), hardcoded secrets, bare `oklch()` in `apps/web/src`, `sb_secret_` / `SUPABASE_SERVICE_ROLE_KEY` in `Authorization: Bearer`, `package-lock.json` | **PASS** — zero violations |
| Strict TypeScript (`core`, `sdk`, `web`, `email-forwarder`, `worker/src/ledger.ts`) | `tsc --noEmit --strict ...` across all 5 targets | **PASS** (exit `0`) |
| Full Vitest Suite (serial files) | `npm test -- --no-file-parallelism` | **PASS** — 16 files, **429 / 429 passed** (`7.61s`) |
| Golden Multi-Pack Benchmark | `npx --yes tsx scripts/run-benchmark-v2.ts` | **PASS** — **85 / 85 passed** (`100%`), `p50 = 0.023 ms`, `p95 = 0.064 ms` (400 samples) |
| Deterministic Agent Trajectory Evals | `npx --yes tsx scripts/run-agent-evals.ts` | **PASS** — **24 / 24 passed** (`0` LLM calls) |
| Production Chaos Drill | `npx --yes tsx scripts/prod-drill.ts` | **PASS** — **10 / 10 passed** (`0` fail) |
| Web Production Build (ES2020) | `npm run build:web` | **PASS** — 1,593 modules transformed (`7.36s`) |
| Cloudflare Worker Dry-Run | `npx wrangler deploy --dry-run --outdir=/tmp/sentinel-worker-dryrun` | **PASS** — `Total Upload: 574.79 KiB / gzip: 133.88 KiB`, `env.ASSETS` bound (7 files) |

### Verified Vitest Breakdown (16 Files, 429 / 429 Passed)

| Test File | Passed | Duration |
| --- | ---: | ---: |
| `packages/core/src/__tests__/crypto-replay.test.ts` | 32 / 32 | 800 ms |
| `packages/core/src/__tests__/fuzz.test.ts` *(510 seeded fuzz cases: 200 JCS + 150 compliance + 100 injection/PII + 60 kill-switch)* | 4 / 4 | 436 ms |
| `packages/core/src/__tests__/packs.test.ts` | 18 / 18 | 87 ms |
| `packages/core/src/__tests__/kernel.test.ts` | 14 / 14 | 48 ms |
| `packages/core/src/index.test.ts` | 75 / 75 | 57 ms |
| `packages/core/src/benchmark.test.ts` | 73 / 73 | 26 ms |
| `packages/core/src/arena.test.ts` | 61 / 61 | 34 ms |
| `packages/core/src/regulatory.test.ts` | 17 / 17 | 16 ms |
| `packages/sdk/src/index.test.ts` | 16 / 16 | 133 ms |
| `apps/worker/src/__tests__/clearing-counter.test.ts` | 12 / 12 | 275 ms |
| `apps/worker/src/__tests__/agent-mcp-a2a.test.ts` | 17 / 17 | 245 ms |
| `apps/worker/src/__tests__/security-auth-402.test.ts` | 20 / 20 | 109 ms |
| `apps/worker/src/index.test.ts` | 19 / 19 | 193 ms |
| `apps/worker/src/mcp.test.ts` | 13 / 13 | 194 ms |
| `apps/worker/src/ledger.test.ts` | 24 / 24 | 95 ms |
| `apps/worker/src/extract.test.ts` | 14 / 14 | 139 ms |
| **Total** | **429 / 429** | **7.61 s** |

---

## 2. Bundle Budgets vs Actuals

| Target | Raw Bytes | Gzip Bytes (`gzip -c`) | Gzip KiB | Budget | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| Worker `index.js` (`wrangler` dry-run) | `588,587` | `136,706` | `133.50 KiB` *(Wrangler: `133.88 KiB`)* | `<= 275 KiB` | **PASS** |
| Web `assets/*.js` combined | `312,344` | `90,576` | `88.45 KiB` | `<= 150 KiB` | **PASS** |
| — `assets/index-D6GNHzBP.js` | `147,238` | `39,928` | `38.99 KiB` | — | — |
| — `assets/vendor-VO-v5H9X.js` | `133,914` | `43,021` | `42.01 KiB` | — | — |
| — `assets/icons-CQJx1Qft.js` | `31,192` | `7,627` | `7.45 KiB` | — | — |
| Web `assets/index-DNQXh27j.css` | `21,556` | `5,143` | `5.02 KiB` | — | — |
| Web `embed.js` | `5,064` | `1,849` | `1.81 KiB` | — | — |
| Web `index.html` | `887` | `531` | `0.52 KiB` | — | — |

---

## 3. Live Deployment & API Probes (`de01af9`)

Executed via `BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py` (artifact: [`docs/demo-proof/e2e-v2-results.json`](demo-proof/e2e-v2-results.json)):

- **Cloudflare Auto-Deploy Status:** **LIVE** — `GET /` serves compiled Vite bundle (`/assets/index-D6GNHzBP.js`, `/assets/icons-CQJx1Qft.js`, `/assets/vendor-VO-v5H9X.js`, `/assets/index-DNQXh27j.css`).
- **E2E Suite Total:** **42 / 44 PASS**, **2 FAIL** (`api.run_certificate`, `ui.offline_cert_verify` — explained below).
- **Playwright Runtime Hygiene:** `0` `pageerror` events, `0` `console.error` events.

| Probe | HTTP | RTT (ms) | `Server-Timing` | Outcome |
| --- | ---: | ---: | --- | --- |
| `GET /health` | `200` | `99.9` | `total;dur=0.000` | PASS (`spec=PINT-AE-1.0.5`) |
| `GET /v1/packs` | `200` | `46.5` | `total;dur=0.000` | PASS (`5` packs) |
| `POST /v1/scan/fmc541` (teaser) | `200` | `54.6` | `total;dur=0.000` | PASS (`mode=teaser`) |
| `POST /v1/scan/fmc541` (full) | `200` | `48.0` | `total;dur=0.000` | PASS (`mode=full`, `voidable=true`, `18` findings) |
| `POST /v1/clear/auto` | `200` | `59.0` | `total;dur=0.000` | PASS (`pack_id=fmc541`) |
| `POST /v1/agent/run` (JSON) | `200` | `293.5` | `total;dur=222.000` | PASS (`status=INPUT_REQUIRED`, `taskId` returned) |
| `POST /v1/agent/runs/:id/resume` | `404` | `78.4` | `total;dur=0.000` | Cross-isolate `taskStore` miss *(in-memory Map)* |
| `POST /v1/agent/run` (SSE) | `200` | `383.4` | `total;dur=0.000` | PASS (`text/event-stream`, `14` SSE events) |
| `GET /.well-known/agent-card.json` | `200` | `50.9` | `total;dur=0.000` | PASS (`protocolVersion="1.0"`) |
| `POST /a2a` (`SendMessage`) | `200` | `532.0` | `total;dur=425.000` | PASS (`result` returned) |
| `POST /mcp` (`server/discover`) | `200` | `43.6` | `total;dur=0.000` | PASS (`stateless=true`) |
| `POST /mcp` (missing version) | `400` | `34.0` | `total;dur=0.000` | PASS (`code=-32022`) |
| `POST /mcp` (header mismatch) | `400` | `38.0` | `total;dur=0.000` | PASS (`code=-32020`) |
| `POST /mcp` (`ui://sentinel/clearing-receipt`) | `200` | `41.2` | `total;dur=0.000` | PASS (`3,240` bytes) |
| `POST /mcp` (`validate_trade_document`) | `200` | `49.0` | `total;dur=0.000` | PASS (`status=PASS`) |
| `GET /mcp` | `405` | `64.7` | `total;dur=0.000` | PASS (`Method Not Allowed`) |
| `POST /v1/proofs/verify` (valid) | `200` | `62.6` | `total;dur=0.000` | PASS (`valid=true`) |
| `POST /v1/proofs/verify` (1-byte tamper) | `200` | `55.1` | `total;dur=0.000` | PASS (`valid=false`) |
| `GET /v1/transparency/checkpoint` | `200` | `48.2` | `total;dur=0.000` | PASS (`tree_size=0`, `unsigned-checkpoint-sha256`) |
| `POST /v1/runs/:id/replay` | `404` | `47.7` | `total;dur=0.000` | Cross-isolate `runsById` miss *(in-memory Map)* |
| `GET /v1/runs/:id/certificate.html` | `404` | `57.2` | `total;dur=0.000` | **FAIL** — cross-isolate `runsById` miss *(in-memory Map)* |
| `POST /v1/validate` (`PASS`) | `200` | `1,182.2` | `total;dur=1108.000` | PASS (`compliance_passports` HTTP `201`, `id=d0463763-0330-4915-871e-b9d494d96191`) |
| `POST /v1/validate` (`HOLD C=0.72`) | `200` | `524.7` | `total;dur=456.000` | PASS (`compliance_passports` HTTP `201`, `id=34108a23-71e6-44d7-98b3-a6cf1a99a14f`) |
| `GET /v1/approvals?status=PENDING` | `200` | `963.0` | `total;dur=852.000` | PASS (`persisted=true`, matched hold row) |
| `POST /v1/approvals/:id/decide` | `200` | `982.8` | `total;dur=943.000` | PASS (`persisted=true`, `decision_receipt_sha256=0b97fdbff321f90f...`) |
| `GET /v1/audit` | `200` | `58.5` | `total;dur=0.000` | PASS (`total=0` on fresh isolate) |
| `GET /v1/sla/alerts` | `200` | `53.3` | `total;dur=0.000` | PASS (`clocks=1`: UAE MoF Phase 2 ASP deadline) |
| `GET /v1/openapi.json` | `200` | `49.2` | `total;dur=0.000` | PASS (`openapi=3.1.0`, `version=2.0.0-final`) |
| `POST /v1/extract` | `200` | `5,680.6` | `total;dur=5635.000` | PASS (`model=gemini-helium`, `fallback=false`) |

### Live Supabase HITL Round-Trip Status (**RESOLVED**)

The legacy Day 4 Postgres `23502` (`not_null_violation`) blocker on `public.human_approvals` is **RESOLVED** in live production:
- `POST /v1/validate` (`C = 0.72`) persisted both `compliance_passports` (HTTP `201`) and `human_approvals`.
- `GET /v1/approvals?status=PENDING` returned HTTP `200` with `persisted: true`.
- `POST /v1/approvals/:id/decide` returned HTTP `200` with `persisted: true` and valid 64-hex `decision_receipt_sha256` (`79781f744aee894bd7ebc81eae1f3a0384c263087e4642ac633a9204e77ac30c` in manual probe; `0b97fdbff321f90f...` in automated E2E).

---

## 4. Playwright E2E Proof Screenshots (`docs/demo-proof/`)

| Screenshot | Bytes | Verified Surface |
| --- | ---: | --- |
| [`v2-01-mission-control.png`](demo-proof/v2-01-mission-control.png) | `173,636` | Agent Mission Control (desktop `1440x900`) |
| [`v2-02-clearing-desk.png`](demo-proof/v2-02-clearing-desk.png) | `163,392` | FMC 541 & Clearing Desk (desktop `1440x900`) |
| [`v2-03-vision-extractor.png`](demo-proof/v2-03-vision-extractor.png) | `166,900` | Vision Evidence Extractor (desktop `1440x900`) |
| [`v2-04-batch-policy.png`](demo-proof/v2-04-batch-policy.png) | `155,172` | Batch, Patterns & Policy IR (desktop `1440x900`) |
| [`v2-05-merkle-verifier.png`](demo-proof/v2-05-merkle-verifier.png) | `156,979` | Merkle Transparency Verifier (desktop `1440x900`) |
| [`v2-06-hitl-arena-protocols.png`](demo-proof/v2-06-hitl-arena-protocols.png) | `89,980` | HITL, Arena & Protocol Lab (desktop `1440x900`) |
| [`v2-07-audit-sla-docs.png`](demo-proof/v2-07-audit-sla-docs.png) | `172,984` | Audit Ledger, SLA & Docs (desktop `1440x900`) |
| [`v2-08-mobile-clearing.png`](demo-proof/v2-08-mobile-clearing.png) | `60,517` | Mobile `390x844` Clearing Desk *(minor `CardHeader` wrap polish noted in `RELEASE_READINESS.md`)* |
| [`v2-09-rtl-arabic.png`](demo-proof/v2-09-rtl-arabic.png) | `169,079` | Arabic RTL (`dir="rtl"`, `27` `.ltr-pin` elements) |
| [`v2-10-embed.png`](demo-proof/v2-10-embed.png) | `38,297` | Standalone `/embed?theme=dark&mode=teaser` route |
| [`v2-11-offline-cert.png`](demo-proof/v2-11-offline-cert.png) | `100,325` | Offline HTML Evidence Certificate verified with `context.set_offline(True)` (`OFFLINE_ERRS=[]`, generated from `packages/core/src/offlineCertificate.ts` because cross-isolate `GET /v1/runs/:id/certificate.html` returned `404`) |

---

## 5. Reproducible `curl` Recipes

```bash
export BASE_URL="https://sentinel-gateway.acrn-vault.workers.dev"

# Health & Policy Packs
curl -sS "$BASE_URL/health" | jq .
curl -sS "$BASE_URL/v1/packs" | jq '.packs | map({id,ruleCount,defaultCurrency})'

# FMC 541 teaser scan
curl -sS -X POST "$BASE_URL/v1/scan/fmc541" \
  -H "Content-Type: application/json" \
  -d '{"document":{"invoice_number":"DND-DEMO-1","total_amount_due":900,"has_certification_statement":false},"minConfidence":0.96}' | jq '{run_id,mode,verdict,voidable,total_exposure}'

# Autonomous agent (JSON + SSE)
curl -sS -X POST "$BASE_URL/v1/agent/run" \
  -H "Content-Type: application/json" -H "Accept: text/event-stream" \
  -d '{"goal":"Verify UCP 600","packId":"ucp600","plannerMode":"deterministic","minConfidence":0.96,"document":{"invoiceNumber":"INV-LC-1","currency":"USD","totalAmount":50000}}'

# Stateless MCP 2026-07-28 discover & header guard (-32022)
curl -sS -X POST "$BASE_URL/mcp" \
  -H "Content-Type: application/json" -H "Mcp-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: server/discover" -H "Mcp-Name: sentinel-gateway" \
  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}' | jq .
curl -sS -X POST "$BASE_URL/mcp" \
  -H "Content-Type: application/json" -H "Mcp-Method: server/discover" -H "Mcp-Name: sentinel-gateway" \
  -d '{"jsonrpc":"2.0","id":2,"method":"server/discover","params":{}}' | jq .error

# A2A v1.0 Agent Card, Transparency Checkpoint, SLA, Audit, OpenAPI
curl -sS "$BASE_URL/.well-known/agent-card.json" | jq '{protocolVersion,name,version}'
curl -sS "$BASE_URL/v1/transparency/checkpoint" | jq .
curl -sS "$BASE_URL/v1/sla/alerts" | jq .
curl -sS "$BASE_URL/v1/audit" | jq .
curl -sS "$BASE_URL/v1/openapi.json" | jq '{openapi,info}'

# HITL Approval Queue & Multimodal Extraction
curl -sS "$BASE_URL/v1/approvals?status=PENDING" | jq .
curl -sS -X POST "$BASE_URL/v1/extract" \
  -H "Content-Type: application/json" \
  -d '{"rawText":"Tax Invoice INV-EXT-1 Date 2026-12-21 Seller TRN 100123456789012 Currency AED Net 1000.00 VAT 50.00 Total 1050.00"}' \
  | jq '{status,model_used,fallback_triggered,min_confidence}'
```
