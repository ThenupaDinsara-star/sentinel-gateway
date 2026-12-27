# Sentinel Gateway — `v3.1.0-final` Verification Report

**Production URL:** https://sentinel-gateway.acrn-vault.workers.dev/  
**Live Deployed App Commit:** `ad818d4` (`0314380` -> `8b1ea51` -> `ad818d4`; live bundle `assets/index-Cajf8X9m.js`, `assets/index-BNBCI3UG.css`)  
**Release Tag:** `v3.1.0-final` *(existing `v3.0.0` and `v3.0.1-championship` tags untouched)*  
**Verification Date:** `2026-12-27` (UTC)  
**Positioning Disclaimer:** *Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.*

---

## 1. Local Layer A Gates (Static, Compile-Time & Unit)

| Gate | Command | Result |
| --- | --- | --- |
| Static Security & Hygiene Scan | Zero `oklch()`, zero purple/violet hex, zero emojis, zero `dangerouslySetInnerHTML`, zero HTML `onclick=`, zero secrets (test fixtures excluded), zero `sb_secret_` in `Authorization: Bearer`, zero deprecated Gemini IDs (`2.5-flash`/`2.5-pro`/`4-argon`), zero `package-lock.json`, zero `(Synthetic)` noise | **PASS** — `0` real violations |
| Strict TypeScript (`core`, `worker/ledger`, `web`) | `npx tsc --noEmit --strict packages/core/src/referenceValidators.ts apps/worker/src/ledger.ts && npx tsc --noEmit -p apps/web/tsconfig.json` | **PASS** (exit `0`) |
| Full Vitest Suite (serial files) | `npm test -- --no-file-parallelism` | **PASS** — **25 files, 489 / 489 passed** (`12.46s`) |
| Web Production Build (ES2020) | `npm run --workspace=apps/web build` | **PASS** — `1,600` modules transformed (`4.78s`) |
| Cloudflare Worker Dry-Run | `npx wrangler deploy --dry-run` *(in `apps/worker`)* | **PASS** — `Total Upload: 809.44 KiB / gzip: 186.48 KiB` (`env.ASSETS` bound, `16` static files) |

---

## 2. Bundle Budgets vs Actuals (Gzip Level 6 / Level 9)

| Target | Raw | Gzip (L6) | Gzip (L9) | Budget | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| Worker `index.js` (`wrangler` dry-run) | `809.44 KiB` | — | **`186.48 KiB`** | `<= 275 KiB` | **PASS** (`88.52 KiB` headroom) |
| **Web JS combined (all 12 chunks)** | **`431.44 KiB`** | **`133.08 KiB`** | **`132.72 KiB`** | `<= 150 KiB` | **PASS** (`16.92 KiB` headroom) |
| — Initial Tab 1 eager JS (`index` + `vendor` + `icons`) | `294.05 KiB` | **`89.06 KiB`** | **`88.78 KiB`** | — | **Eager** |
| — `assets/index-Cajf8X9m.js` | `134,116 B` | `39.27 KiB` | `39.13 KiB` | — | Eager |
| — `assets/vendor-BdQbxYnQ.js` | `133,914 B` | `42.11 KiB` | `42.02 KiB` | — | Eager |
| — `assets/icons-BK9hEGx9.js` | `33,081 B` | `7.68 KiB` | `7.63 KiB` | — | Eager |
| — `assets/ClearingDesk-BOR8O0Cz.js` | `28,769 B` | `8.24 KiB` | `8.21 KiB` | — | Lazy |
| — `assets/AuditSlaDocs-BD2yfb1z.js` | `27,745 B` | `8.00 KiB` | `7.97 KiB` | — | Lazy |
| — `assets/BatchAndPolicyStudio-DZf7m4la.js` | `21,455 B` | `6.61 KiB` | `6.60 KiB` | — | Lazy |
| — `assets/HitlArenaProtocolLab-CcZtDuF6.js` | `16,715 B` | `5.01 KiB` | `5.01 KiB` | — | Lazy |
| — `assets/VisionExtractor-BTi-UxMP.js` | `12,690 B` | `4.28 KiB` | `4.27 KiB` | — | Lazy |
| — `assets/MerkleVerifier-Dkvwib7-.js` | `11,025 B` | `4.06 KiB` | `4.06 KiB` | — | Lazy |
| — `assets/BundleAuditModal-CywF_zAT.js` | `8,965 B` | `3.03 KiB` | `3.03 KiB` | — | Lazy |
| — `assets/EmbedApp-DdtfaXx-.js` | `7,053 B` | `2.57 KiB` | `2.57 KiB` | — | Lazy |
| — `assets/DisputePacketDrawer-B-TZRxyY.js` | `6,271 B` | `2.21 KiB` | `2.21 KiB` | — | Lazy |
| Web `assets/index-BNBCI3UG.css` | `30.07 kB` | — | `7.01 kB` (Vite) | — | — |

---

## 3. Live E2E, Backend Power, Security & UI Matrix (`ad818d4`)

Executed via `python3 tests/e2e/test_v3_live.py` from a fresh incognito Playwright context against `https://sentinel-gateway.acrn-vault.workers.dev`. Artifact: [`docs/demo-proof/e2e-v3-results.json`](demo-proof/e2e-v3-results.json).

**Result: `51 / 51 PASSED (0 FAILED)`**

| Category | Key Verified Evidence |
| --- | --- |
| Live Root & Security Headers | `HTTP 200` (`139.6ms`), serves `index-Cajf8X9m.js` (`v3.1.0`); Worker routes emit `CSP`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`; zero secrets in HTML/JS/`embed.js`. *(Note: `/` itself is served directly by Cloudflare Workers Static Assets edge cache; Worker CSP applies to `/health`, `/v1/*`, `/verify/*`, `/r/*`.)* |
| `/v1/extract` Fast-Path vs LLM | Fast-path: **`677.8ms`**, `extraction_mode: "deterministic_fast_path"`, `model_used: "deterministic-parser-v3"`, `fallback_triggered: false`. Unstructured LLM: **`8198.9ms`**, `model_used: "gemini-helium"`, `primary_http_status: 200`, `fallback_triggered: false`, `kill_switch: true` (`fail_closed`). *(Earlier Cycle 1 run also confirmed honest `fallback_triggered: true`, `fallback_reason: "http_503"`, `model_used: "gemini-3.5-flash-lite"` during upstream `503`.)* |
| Multi-Doc Bundle Audit (`qa_smoke`) | `POST /v1/bundles/audit` returned `200` (`1258.9ms`), `discrepancies: 7`, `iso_bad_detected: true`, **`persisted: true`** |
| Dispute Packet & Calendar Export | JSON (`200`), HTML (`200`, `CSP: default-src 'none'`), CRLF-safe `.eml` (`200`, `X-Unsent: 1`, injected `\r\nBcc: evil@attacker.test` stripped), RFC 5545 `.ics` (`200`, `text/calendar; charset=utf-8`) |
| Cases CRUD & `qa_smoke` Isolation | `GET /v1/cases` excluded `qa_smoke` row (`qa_excluded: true`); `PATCH /v1/cases/:id/status` persisted `packet_ready` (`200`); invalid transition rejected (`409`). Separate honest USD (`80,700`) / AED (`255,000`) rollups *(includes prior historical test records)*. |
| Signed Inbound Auth Gates | `POST /v1/ingest/inbound` unauth `401` + invalid HMAC `401`; `POST /api/ingest/email` (Resend Svix) invalid signature `401` |
| Malformed IDs & Bounds | Non-UUID paths (`/v1/cases/not-a-uuid`, `/v1/runs/not-a-uuid/replay`, `/v1/agent/runs/not-a-uuid`, `/verify/not-a-uuid`, `/r/invalid-token-000`) all return `404` (`0` `22P02`/`500`); `560 KiB` bundle rejected (`400`) |
| Core Endpoints & Protocols | `health`, `packs`, `openapi`, `agent-card.json`, `transparency/checkpoint`, `audit`, `sla/alerts`, `approvals`, `scan/fmc541`, `clear/auto`, `validate` HOLD (`C=0.42`, `kill_switch: true`) + PASS path, `proofs/verify` tamper reject, `POST /v1/runs/:id/replay` (`200`), `certificate.html` (`15,533 B`), `/r/:token` (`200`, strict CSP), `/verify/:id` (`200`, strict CSP), `mcp` (`GET/DELETE 405`, session `400`, missing header `-32022`, `server/discover 200`, `ui://` `200`), `a2a ListTasks` (`200`), `agent/run` (`200`, `812.2ms`) |
| Geometry, Contrast & Fold (`1366x768`) | `Overview` card width **`976px`** (`>= 800px`), `Run Audit` bottom `y=240` (`vh=768`), **`0` horizontal overflow** (`1366`, `1440`, `390x844`), **`0` truncations**, **`0` WCAG AA contrast failures** in Dark AND Light |
| Arabic Purity & BiDi (All 5 Sample Cases) | Rail mirrored (`railBox.x > mainBox.x`), **`0` English prose leaks**, **`0` BiDi issues**, **`0` badge gaps**, **`0` contrast fails** across all 5 cases on Tab 1 and Tab 7; `Parties` row renders `Pacific Horizon Line → Apex Freight Importers LLC` left-to-right identically in EN and AR. *(Honest note: Tab 3 Vision Extractor sweep logged 1 raw sample text token inside preview pane.)* |
| Links, Evidence Graph, Fallback & Offline | Real `<a href>` tags for `Download Certificate (.html)` & `Open Proof Link`; Evidence Graph visible in `Proof & Trace`; mocked `503` surfaces 1-click `Run Deterministic Rules Only` calling live `POST /v1/validate`; offline `certificate.html` (`set_offline(True)`) renders cleanly (`1,697` chars, `0` errors); `storage_blocked` & `reduced_motion` clean; `@media print` renders black-on-white; `0` `console.error`, `0` `pageerror`, `0` unexpected `HTTP >= 400` |

### Mandatory Screenshots (`docs/demo-proof/`)
All 12 live screenshots visually inspected: `v3-tab1-1366-en-dark.png`, `v3-tab1-1366-en-light.png`, `v3-tab1-1366-ar-dark.png`, `v3-tab1-1366-ar-light.png`, `v3-tab1-switch-case.png`, `v3-tab1-after-audit.png`, `v3-tab2-bundle-packet.png`, `v3-tab4-live-cases.png`, `v3-tab7-en.png`, `v3-tab7-ar.png`, `v3-tab1-print.png`, `v3-mobile-390.png`.

---

## 4. Closed-Loop Self-Fixes Verified in `v3.1.0-final`

1. **`8b1ea51` — Backend P0 (`POST /v1/bundles/audit` & `POST /v1/cases` `persisted: false` + `qa_smoke` leakage):** Live Supabase `compliance_passports` rejected `source: 'workflow'`, leaving untagged `validate` rows classified as `'live'`. Switched `saveCase` to `source: 'validate'` and forwarded `caseSource` into `persistClearingRunSnapshot` (`manifest_payload.case_source`). Result: `persisted: true` and `qa_excluded: true` live.
2. **`8b1ea51` — Backend P0 (`POST /v1/validate` HTTP `500` on `extracted_tuples` / partial docs):** Added `extracted_tuples` support to `extractSixTuples` and wrapped `evaluateCompliance` in `try/catch` returning clean `HTTP 400`.
3. **`8b1ea51` — Backend Ergonomics (`PATCH /v1/cases/:id/status`):** Accepted `body.status ?? body.workflow_status` alias.
4. **`8b1ea51` — UI Contrast, Truncation & Print:** Darkened light-mode `--p-ink-light-tertiary` (`#64748b` -> `#4f5d70`, `0` contrast failures), shortened `Audit & Developer` -> `Audit & Docs` and `Jump...`/`انتقال...` -> `Search`/`بحث`, added `print:hidden` on segmented tablist (eliminating stray print circle).
5. **`ad818d4` — Visual AR BiDi Bug:** Caught reversed `Parties` arrow visually in `v3-tab1-1366-ar-dark.png`; wrapped the entire `docIssuer → docBilled` pair inside a single `<Ltr>` isolate so it always reads carrier → buyer.
