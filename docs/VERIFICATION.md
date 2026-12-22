# Sentinel Gateway — `v2.2.0-final` Verification Report

**Production URL:** https://sentinel-gateway.acrn-vault.workers.dev/  
**Live Deployed App Commit:** `1001924` (building on `8ee2794` -> `4721b0c` -> `e99c27a` -> `1001924`; live bundle `assets/index-5xAimMJb.js`, `assets/index-C8qkxlG6.css`)  
**Verification Date:** `2026-12-22` (UTC)  
**Positioning Disclaimer:** *Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.*

---

## 1. Local Layer A Gates (Static, Compile-Time & Unit)

| Gate | Command | Result |
| --- | --- | --- |
| Static Security & Hygiene Scan | Zero `oklch()`, zero purple/violet hex, zero emojis, zero `dangerouslySetInnerHTML`, zero lowercase `onclick=`, zero secrets, zero stale `v2.0.0-final` / `Node v22` / `v22.23.5` / `node_version`, zero `package-lock.json` outside `node_modules` | **PASS** — `0` violations |
| Strict TypeScript (`apps/web`) | `npx tsc --noEmit -p apps/web/tsconfig.json` | **PASS** (exit `0`) |
| Full Vitest Suite (serial files) | `npm test -- --no-file-parallelism` | **PASS** — **21 files, 449 / 449 passed** (`7.47s`) |
| Web Production Build (ES2020) | `npm run --workspace=apps/web build` | **PASS** — `1,597` modules transformed (`3.96s`) |
| Cloudflare Worker Dry-Run | `npx wrangler deploy --dry-run` *(in `apps/worker`)* | **PASS** — `Total Upload: 612.99 KiB / gzip: 142.02 KiB` (`env.ASSETS` bound, `14` files) |

### New `apps/web/src/__tests__/` Unit Tests Added in `v2.2.0`

| Test File | Tests | Verified Invariants |
| --- | ---: | --- |
| `apps/web/src/__tests__/agentMachine.test.ts` | 7 / 7 | Valid lifecycle transitions (`idle`/`streaming`/`input_required`/`completed`/`held`), illegal transition rejection, stale `requestId` drop, `RESET -> START` sync regression, SSE cross-boundary chunk framing & trailing flush (`parseSseChunks`, `flushSseRest`) |
| `apps/web/src/__tests__/i18n-parity.test.ts` | 2 / 2 | Compile-time & runtime EN/AR parity across every key with Arabic glyph verification (strict allowlist: `privacyValue`, `labTabMcp`, `labTabA2a`); zero stale version/runtime strings in `apps/web/src` |
| `apps/web/src/__tests__/benchmark-sum.test.ts` | 1 / 1 | `BENCHMARK_RECONCILED_CATEGORIES` (10 categories) sums identically to `VERIFIED_BENCHMARK.total_fixtures` (`85`) and `BENCHMARK_RECONCILED_TOTAL` |
| `apps/web/src/__tests__/storage-safety.test.ts` | 2 / 2 | `safeStorage` memory-Map fallback when `localStorage` methods or getter throw `SecurityError` |

*(Plus all 17 existing `packages/core`, `packages/sdk`, and `apps/worker` test suites: **437 / 437 passed** -> grand total **21 files, 449 / 449 passed**.)*

---

## 2. Bundle Budgets vs Actuals (Gzip Level 9)

| Target | Gzip KiB | Budget | Status |
| --- | ---: | ---: | --- |
| Worker `index.js` (`wrangler` dry-run) | `142.02 KiB` *(612.99 KiB raw upload)* | `<= 275 KiB` | **PASS** |
| **Web JS combined (all 10 chunks)** | **`119.86 KiB`** | `<= 150 KiB` | **PASS** |
| — Initial Tab 1 eager JS (`index` + `vendor` + `icons`) | **`83.42 KiB`** | — | **Eager** |
| — `assets/index-5xAimMJb.js` | `33.95 KiB` | — | Eager |
| — `assets/vendor-2see5ftR.js` | `42.05 KiB` | — | Eager |
| — `assets/icons-oTIfdoL9.js` | `7.42 KiB` | — | Eager |
| — `assets/AuditSlaDocs-BO8nafJc.js` | `7.81 KiB` | — | Lazy |
| — `assets/ClearingDesk-BZ0ytOoA.js` | `7.56 KiB` | — | Lazy |
| — `assets/BatchAndPolicyStudio-CCYRTpo-.js` | `5.18 KiB` | — | Lazy |
| — `assets/HitlArenaProtocolLab-oA3OFZDc.js` | `5.04 KiB` | — | Lazy |
| — `assets/VisionExtractor-E7ILT5yI.js` | `4.21 KiB` | — | Lazy |
| — `assets/MerkleVerifier-CcZHJ5II.js` | `4.10 KiB` | — | Lazy |
| — `assets/EmbedApp-BtdBmdR8.js` | `2.54 KiB` | — | Lazy |
| Web `assets/index-C8qkxlG6.css` | `6.64 KiB` *(Vite report: `6.80 kB`)* | — | — |
| Web `index.html` | `0.78 kB` | — | — |

---

## 3. Live 12-Detector Audit Matrix (`1001924`)

Executed via `BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py` after verifying all asset MIME types (`index-5xAimMJb.js`, `index-C8qkxlG6.css`, `AuditSlaDocs-BO8nafJc.js`). Artifact: [`docs/demo-proof/e2e-v22-results.json`](demo-proof/e2e-v22-results.json).

| Detector | Status | Findings | Key Evidence |
| --- | --- | ---: | --- |
| `D01_console_runtime` | **PASS** | `0` | `0` `pageerror`, `0` `console.error`, `0` React key/prop warnings |
| `D02_network_recovery` | **PASS** | `0` | `0` unexpected `HTTP >= 400`; mocked `HTTP 503` on Tab 2 shows clean error + retry |
| `D03_horizontal_overflow` | **PASS** | `0` | `scrollWidth <= innerWidth + 1` across all 7 tabs at `1366x768`, `1440x900`, `390x844`, and AR RTL |
| `D04_truncation_clipping` | **PASS** | `0` | Zero unexpected clipped headings, nav buttons, tabs, or KPIs |
| `D05_sibling_collision` | **PASS** | `0` | Zero bounding-box overlaps across visible sibling controls |
| `D06_fold_hierarchy` | **PASS** | `0` | Tab 1 `1366x768`: `docH=768`, `runBtn` (`y=107..141`), `queueRow1` (`y=138..200`), `docSheet` (`y=188..742`); Tab 7 hierarchy: `slaY=77 < ledgerY=320.9 < verifY=803.3` |
| `D07_wcag_contrast` | **PASS** | `0` | Ancestor alpha-blended WCAG 2.2 check passed across Dark, Light, and live Tab 6 `PENDING` approval cards after lifting `--color-block-ink` to `#f87171` |
| `D08_forbidden_strings` | **PASS** | `0` | Zero `v2.0.0-final`, `Node v22`, `v22.23.5`, `undefined`, `[object Object]`, `TODO`, `Lorem`, emojis, `oklch()`, purple/violet hex, or runtime `NaN` |
| `D09_ar_mirror_bidi` | **PASS** | `0` | `dir="rtl"`, Arabic glyphs verified, rail mirrored (`railX=1214 > mainX=0`), `0` glued eval IDs, `188` `.ltr-pin` elements (`0` non-LTR), `0` narrow gaps `< 4px` |
| `D10_controls_race_kbd` | **PASS** | `0` | Typing `"2"` in textarea does not switch tabs; `Ctrl+K` focus trap + `Esc` close; shortcuts `1–7`; `ArrowDown` queue nav; mid-SSE row switch drops stale chunk; `light+ar` reload persistence; survives throwing `localStorage` (`SecurityError`) |
| `D11_print_reduced_motion` | **PASS** | `0` | `@media print` from Dark mode hides rail (`railHidden=true`), renders `rgb(0,0,0)` on `rgb(255,255,255)`; `prefers-reduced-motion: reduce` clean |
| `D12_critical_path_a11y_math` | **PASS** | `0` | `<main>`, `<nav>`, `aria-live="polite"`, `0` unlabeled icon buttons; live `Run Autonomous Audit` completes (`VOIDABLE`, `$24,200`, `19` SSE frames, Merkle root); Tab 7 Verification Suite shows exact `85 / 85` |

**Total Findings:** `0` across all 12 detectors.  
**Live Screenshots Captured (13 unique surfaces, 14 snaps):** [`docs/demo-proof/`](demo-proof/) — `v22-tab1-1366-dark.png`, `v22-tab1-1366-light.png`, `v22-tab1-after-audit.png`, `v22-tab1-print.png`, `v22-tab2-clearing.png`, `v22-tab3-vision.png`, `v22-tab4-batch.png`, `v22-tab5-proofs.png`, `v22-tab6-lab.png`, `v22-tab7-en.png`, `v22-tab7-ar.png`, `v22-mobile-tab1.png`, `v22-mobile-tab7.png`.

---

## 4. Closed-Loop Self-Fixes Found & Verified in `v2.2.0`

1. **`agentMachine` `RESET` / `START` `requestId` desync (`4721b0c`):** Live Pass 1 revealed that switching queue rows incremented `fsm.requestId` via `RESET` without syncing `requestIdRef.current`, silently dropping subsequent `START` clicks. Fixed in `agentMachine.ts` + `AgentMissionControl.tsx` with a regression unit test.
2. **Footer disclaimer truncation (`4721b0c`):** Removed artificial `max-w-[78ch]` on the grounded footer in `App.tsx` so more of the mandatory positioning statement displays on `1366px+` laptops.
3. **Document Sheet wrap & duplicate trace toggle (`4721b0c`, `e99c27a`):** Compacted `51 days` -> `51d` to prevent orphan wrapping and removed the redundant plain-text `Inspect Raw Trace` button above the collapsible `<Disclosure>`.
4. **Vision 6-Tuple preview alignment & Mobile Tab 7 SLA stacking (`e99c27a`):** Aligned synthetic invoice preview text coordinates to the `0–1000` SVG bbox grid in `VisionExtractor.tsx` and stacked SLA metadata beneath the deadline title on `< 640px` viewports in `AuditSlaDocs.tsx`.
5. **Dark-mode `Reject` button WCAG AA contrast (`1001924`):** Live Pass 3 surfaced a `4.03:1` dip on real `PENDING` approval cards in Tab 6 (`#ef4444` on `bg-block/15`). Lifted dark-mode `--color-block-ink` to `#f87171` (`>= 5.1:1`), verified `0` contrast findings across all 7 tabs.

---

## 5. Honest Environment / Backend Notes

- **Upstream Gemini transient `503` observed on live `human_approvals`:** During live testing, Tab 6 displayed 2 real `PENDING` records created when `gemini-3.5-flash-lite` returned upstream HTTP `503` (`"currently experiencing high demand"`). Sentinel failed closed safely (`C = 0.000`, `HUMAN_REVIEW_REQUIRED`) with SHA-256 manifests and zero fabricated outputs.
- **Note on `Action Strip` links in `AgentMissionControl.tsx`:** `Offline Cert .html` and `Share /r/ Link` render as `<button>` controls invoking download/copy handlers rather than direct `<a href>` anchors (so the standalone offline cert/share token check in `v2.2` validated the live audit completion + Tab 7 `85/85` math, while direct HTTP/CSP checks on `/r/:token` and `certificate.html` remain verified from `v2.1.0-final`).
