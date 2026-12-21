# Sentinel Gateway — `v2.1.0-final` Verification Report

**Production URL:** https://sentinel-gateway.acrn-vault.workers.dev/  
**Live Deployed App Commit:** `d71b83e` (`fix(worker,web): preserve route-specific CSP headers and prevent sidebar brand truncation`, building on `5270e3e` `feat(v2.1.0): flagship clearinghouse UI, durability hardening, and branded proof surfaces`)  
**Verification Date:** `2026-12-21` (UTC)  
**Positioning Disclaimer:** *Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.*

---

## 1. Local Verification Gates

All mandatory CI/release gates were executed directly in this environment against `d71b83e`:

| Gate | Command | Result |
| --- | --- | --- |
| Static Security & Hygiene Scan | Deprecated Gemini IDs (`2.5-flash`/`2.5-pro`/`4-argon`), hardcoded secrets, bare `oklch()` in `apps/web/src` & `clearing.ts`, `sb_secret_` / `SUPABASE_SERVICE_ROLE_KEY` in `Authorization: Bearer`, emojis, purple/violet hex, lowercase `onclick=`, `package-lock.json` | **PASS** — zero violations |
| Strict TypeScript (`core`, `sdk`, `web`, `email-forwarder`, `worker/src/ledger.ts`) | `npx tsc --noEmit --strict ... && npx tsc --noEmit -p apps/web/tsconfig.json` | **PASS** (exit `0`) |
| Full Vitest Suite (serial files) | `npm test -- --no-file-parallelism` | **PASS** — **17 files, 437 / 437 passed** (`9.15s`) |
| Golden Multi-Pack Benchmark | `npx --yes tsx scripts/run-benchmark-v2.ts` | **PASS** — **85 / 85 passed** (`100%`), `p50 = 0.022 ms`, `p95 = 0.048 ms` |
| Deterministic Agent Trajectory Evals | `npx --yes tsx scripts/run-agent-evals.ts` | **PASS** — **24 / 24 passed** (`0` LLM calls) |
| Production Chaos Drill | `npx --yes tsx scripts/prod-drill.ts` | **PASS** — **10 / 10 passed** (`0` fail) |
| Web Production Build (ES2020) | `npm run build:web` | **PASS** — 1,593 modules transformed (`4.68s` via Wrangler custom build) |
| Cloudflare Worker Dry-Run | `npx wrangler deploy --dry-run --outdir=/tmp/sentinel-worker-dryrun` *(in `apps/worker`)* | **PASS** — `Total Upload: 612.99 KiB / gzip: 142.02 KiB`, `env.ASSETS` bound (7 files) |

### Verified Vitest Breakdown (17 Files, 437 / 437 Passed)

| Test File | Passed | Duration |
| --- | ---: | ---: |
| `packages/core/src/__tests__/crypto-replay.test.ts` | 32 / 32 | 812 ms |
| `apps/worker/src/__tests__/clearing-counter.test.ts` | 12 / 12 | 375 ms |
| `apps/worker/src/__tests__/cross-isolate-persistence.test.ts` | 8 / 8 | 355 ms |
| `packages/core/src/__tests__/fuzz.test.ts` *(510 seeded fuzz cases)* | 4 / 4 | 302 ms |
| `apps/worker/src/__tests__/agent-mcp-a2a.test.ts` | 17 / 17 | 276 ms |
| `apps/worker/src/index.test.ts` | 19 / 19 | 194 ms |
| `apps/worker/src/mcp.test.ts` | 13 / 13 | 171 ms |
| `apps/worker/src/extract.test.ts` | 14 / 14 | 156 ms |
| `apps/worker/src/ledger.test.ts` | 24 / 24 | 155 ms |
| `apps/worker/src/__tests__/security-auth-402.test.ts` | 20 / 20 | 148 ms |
| `packages/core/src/__tests__/packs.test.ts` | 18 / 18 | 141 ms |
| `packages/core/src/index.test.ts` | 75 / 75 | 117 ms |
| `packages/sdk/src/index.test.ts` | 16 / 16 | 107 ms |
| `packages/core/src/__tests__/kernel.test.ts` | 14 / 14 | 65 ms |
| `packages/core/src/arena.test.ts` | 61 / 61 | 38 ms |
| `packages/core/src/benchmark.test.ts` | 73 / 73 | 25 ms |
| `packages/core/src/regulatory.test.ts` | 17 / 17 | 16 ms |
| **Total** | **437 / 437** | **9.15 s** |

---

## 2. Bundle Budgets vs Actuals

| Target | Raw Bytes | Gzip Bytes | Gzip KiB | Budget | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| Worker `index.js` (`wrangler` dry-run) | `627,699` | `144,400` | `141.02 KiB` *(Wrangler: `142.02 KiB`)* | `<= 275 KiB` | **PASS** |
| Web `assets/*.js` combined | `333,366` | `95,512` | `93.27 KiB` | `<= 150 KiB` | **PASS** |
| — `assets/index-BumzOeAI.js` | `167,957` | `44,931` | `43.88 KiB` | — | — |
| — `assets/vendor-B3YkrBem.js` | `133,914` | `43,027` | `42.02 KiB` | — | — |
| — `assets/icons-7uc-ucRj.js` | `31,495` | `7,554` | `7.38 KiB` | — | — |
| Web `assets/index-D5wJ4kNB.css` | `26,401` | `6,133` | `5.99 KiB` | — | — |
| Web `embed.js` | `5,316` | `1,948` | `1.90 KiB` | — | — |
| Web `index.html` | `926` | `527` | `0.51 KiB` | — | — |

---

## 3. Live Deployment & API Probes (`d71b83e`)

Executed via `BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py` (artifact: [`docs/demo-proof/e2e-v2-results.json`](demo-proof/e2e-v2-results.json)):

- **Cloudflare Auto-Deploy Status:** **LIVE** — `GET /` serves compiled Vite bundle (`/assets/index-BumzOeAI.js`, `/assets/icons-7uc-ucRj.js`, `/assets/vendor-B3YkrBem.js`, `/assets/index-D5wJ4kNB.css`).
- **E2E Suite Total:** **47 / 47 PASS, 0 FAIL** *(up from `42/44` in `v2.0.0-final`; includes cross-isolate durability fixes plus 3 new checks: `ui.no_preset_truncation`, `ui.mobile_no_overflow`, and `api.branded_proof_html`)*.
- **Playwright Runtime Hygiene:** `0` `pageerror` events, `0` `console.error` events.
- **UI Refinements Verified Live:** Default `/` route renders `Autonomous Agent`; zero truncation on `Sentinel Gateway v2.1` left rail and all 5 scenario card titles (`cards=5, truncated=[]`); mobile `390x844` zero horizontal overflow (`home=390/390, clearing=390/390`); Arabic RTL verified (`dir="rtl"`, `31` `.ltr-pin` elements, `0` non-LTR).

| Probe | HTTP | RTT (ms) | `Server-Timing` | Outcome |
| --- | ---: | ---: | --- | --- |
| `GET /health` | `200` | `128.0` | `total;dur=0.000` | PASS (`spec=PINT-AE-1.0.5`) |
| `GET /v1/packs` | `200` | `68.5` | `total;dur=0.000` | PASS (`5` packs) |
| `POST /v1/scan/fmc541` (teaser) | `200` | `955.6` | `total;dur=860.000` | PASS (`mode=teaser`, persisted) |
| `POST /v1/scan/fmc541` (full) | `200` | `811.1` | `total;dur=686.000` | PASS (`mode=full`, `voidable=true`, `18` findings) |
| `POST /v1/clear/auto` | `200` | `770.7` | `total;dur=672.000` | PASS (`pack_id=fmc541`) |
| `POST /v1/agent/run` (JSON) | `200` | `841.8` | `total;dur=705.000` | PASS (`status=INPUT_REQUIRED`, `taskId=279a91f3-...`) |
| `POST /v1/agent/runs/:id/resume` | **`200`** | `1,988.7` | `total;dur=1866.000` | **PASS** — cross-isolate resume (`status=COMPLETED`) |
| `POST /v1/agent/run` (SSE) | `200` | `734.8` | `total;dur=0.000` | PASS (`text/event-stream`, `14` SSE events) |
| `GET /.well-known/agent-card.json` | `200` | `49.5` | `total;dur=0.000` | PASS (`protocolVersion="1.0"`) |
| `POST /a2a` (`SendMessage`) | `200` | `974.3` | `total;dur=893.000` | PASS (`result` returned) |
| `POST /mcp` (`server/discover`) | `200` | `78.9` | `total;dur=0.000` | PASS (`stateless=true`) |
| `POST /mcp` (missing version) | `400` | `78.4` | `total;dur=0.000` | PASS (`code=-32022`) |
| `POST /mcp` (header mismatch) | `400` | `57.3` | `total;dur=0.000` | PASS (`code=-32020`) |
| `POST /mcp` (`ui://sentinel/clearing-receipt`) | `200` | `48.6` | `total;dur=0.000` | PASS (`3,240` bytes) |
| `POST /mcp` (`validate_trade_document`) | `200` | `65.0` | `total;dur=0.000` | PASS (`status=PASS`) |
| `GET /mcp` | `405` | `48.0` | `total;dur=0.000` | PASS (`Method Not Allowed`) |
| `POST /v1/proofs/verify` (valid) | `200` | `76.7` | `total;dur=0.000` | PASS (`valid=true`) |
| `POST /v1/proofs/verify` (1-byte tamper) | `200` | `50.8` | `total;dur=0.000` | PASS (`valid=false`) |
| `GET /v1/transparency/checkpoint` | **`200`** | `62.3` | `total;dur=0.000` | **PASS** — `tree_size=1`, `unsigned-checkpoint-sha256` |
| `POST /v1/runs/:id/replay` | **`200`** | `326.6` | `total;dur=234.000` | **PASS** — cross-isolate replay hydrated (`run_e031f461-...`) |
| `GET /v1/runs/:id/certificate.html` | **`200`** | `255.4` | `total;dur=202.000` | **PASS** — cross-isolate certificate served directly |
| `GET /r/shr_6af24f7485115ea1ccaa3a1f` (`Accept: text/html`) | **`200`** | `51.7` | `total;dur=0.000` | **PASS** — strict `PROOF_PAGE_CSP`, `Sentinel Gateway v2.1`, banner, CTA, `onclick=false` |
| `POST /v1/validate` (`PASS`) | `200` | `245.4` | `total;dur=191.000` | PASS (`compliance_passports` HTTP `201`, `id=1b372e5a-...`) |
| `POST /v1/validate` (`HOLD C=0.72`) | `200` | `946.6` | `total;dur=869.000` | PASS (`compliance_passports` HTTP `201`, `id=95e5a37f-...`) |
| `GET /v1/approvals?status=PENDING` | `200` | `291.7` | `total;dur=202.000` | PASS (`persisted=true`, matched hold row) |
| `POST /v1/approvals/:id/decide` | `200` | `430.6` | `total;dur=370.000` | PASS (`persisted=true`, `decision_receipt_sha256=ac1c7bc08fccc240...`) |
| `GET /v1/audit` | `200` | `49.7` | `total;dur=0.000` | PASS (`total=0` isolate-local ledger) |
| `GET /v1/sla/alerts` | `200` | `105.5` | `total;dur=0.000` | PASS (`clocks=1`: UAE MoF Phase 2 ASP deadline) |
| `GET /v1/openapi.json` | `200` | `28.2` | `total;dur=0.000` | PASS (`openapi=3.1.0`, `version=2.0.0-final`) |
| `POST /v1/extract` | `200` | `20,553.9` | `total;dur=20492.000` | PASS (`model=gemini-3.5-flash-lite`, `fallback=true` on primary failover) |

### Cross-Isolate Durability & Route-Specific CSP (**RESOLVED**)

Both remaining `v2.0.0-final` items are now verified live in production:
- **Cross-isolate persistence:** `POST /v1/agent/runs/:id/resume` (`200 COMPLETED`), `POST /v1/runs/:id/replay` (`200`), `GET /v1/runs/:id/certificate.html` (`200`), `GET /r/:token` (`200`), and `GET /v1/transparency/checkpoint` (`200`, `tree_size=1`) all succeeded across requests.
- **Route-specific strict CSP:** `apps/worker/src/index.ts:529` now preserves route-level `Content-Security-Policy` headers (`default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';`) on branded proof pages (`/r/:token`, `/verify/:id`) and offline certificates instead of overwriting them with `DEFAULT_CSP`.
- **Supabase HITL Round-Trip:** `compliance_passports` (`201`) and `human_approvals` (`PENDING` → `APPROVED` with `persisted: true` and 64-hex `decision_receipt_sha256`) continue to pass cleanly.

---

## 4. Playwright E2E Proof Screenshots (`docs/demo-proof/`)

| Screenshot | Bytes | Verified Surface |
| --- | ---: | --- |
| [`v2-01-mission-control.png`](demo-proof/v2-01-mission-control.png) | `242,319` | Autonomous Agent default landing (`1440x900`, Obsidian Carbon dark, zero truncation) |
| [`v2-02-clearing-desk.png`](demo-proof/v2-02-clearing-desk.png) | `151,592` | Clearing Desk (`1440x900`) |
| [`v2-03-vision-extractor.png`](demo-proof/v2-03-vision-extractor.png) | `181,885` | Vision Extractor (`1440x900`) |
| [`v2-04-batch-policy.png`](demo-proof/v2-04-batch-policy.png) | `156,302` | Fleet Batch & Policy IR (`1440x900`) |
| [`v2-05-merkle-verifier.png`](demo-proof/v2-05-merkle-verifier.png) | `146,073` | Cryptographic Proofs (`1440x900`) |
| [`v2-06-hitl-arena-protocols.png`](demo-proof/v2-06-hitl-arena-protocols.png) | `145,023` | Approvals & Red-Team (`1440x900`) |
| [`v2-07-audit-sla-docs.png`](demo-proof/v2-07-audit-sla-docs.png) | `170,042` | Audit, SLA & Developer (`1440x900`) |
| [`v2-08-mobile-clearing.png`](demo-proof/v2-08-mobile-clearing.png) | `65,240` | Mobile `390x844` Clearing Desk (`home=390/390`, `clearing=390/390`, zero overflow) |
| [`v2-09-rtl-arabic.png`](demo-proof/v2-09-rtl-arabic.png) | `164,706` | Arabic RTL (`dir="rtl"`, `31` `.ltr-pin` elements, `0` non-LTR) |
| [`v2-10-embed.png`](demo-proof/v2-10-embed.png) | `45,697` | Standalone `/embed?theme=dark&mode=teaser` route |
| [`v2-11-offline-cert.png`](demo-proof/v2-11-offline-cert.png) | `110,993` | Live `GET /v1/runs/:id/certificate.html` verified with `context.set_offline(True)` (`VERIFIED OFFLINE`) |
| [`v2-12-branded-proof.png`](demo-proof/v2-12-branded-proof.png) | `327,243` | Branded Zero-PII Counterparty Proof Page (`GET /r/:token`, strict CSP, `v2.1` pill, CTA) |
| [`v2-13-light-mode.png`](demo-proof/v2-13-light-mode.png) | `250,820` | Editorial Slate Light theme on Autonomous Agent (`1440x900`) |

---

## 5. Reproducible `curl` Recipes

```bash
export BASE_URL="https://sentinel-gateway.acrn-vault.workers.dev"

# Health & Policy Packs
curl -sS "$BASE_URL/health" | jq .
curl -sS "$BASE_URL/v1/packs" | jq '.packs | map({id,ruleCount,defaultCurrency})'

# FMC 541 scan + branded counterparty verification HTML (/r/:token)
curl -sS -X POST "$BASE_URL/v1/scan/fmc541" \
  -H "Content-Type: application/json" \
  -d '{"document":{"invoice_number":"DND-DEMO-1","total_amount_due":900,"has_certification_statement":false},"minConfidence":0.96}' \
  | jq '{run_id,share_url,certificate_url,verdict,voidable,total_exposure}'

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
