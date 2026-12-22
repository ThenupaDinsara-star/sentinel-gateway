# Sentinel Gateway `v2.2.0-final` — Release Readiness Report

**Release Tag:** `v2.2.0-final`  
**Live Deployment:** https://sentinel-gateway.acrn-vault.workers.dev/ (serving `1001924` / `assets/index-5xAimMJb.js`)  
**Decision:** **GO** — Production freeze approved. All **12 / 12 live detectors report `0` findings**, all **21 / 21 Vitest files (449 / 449 tests)** pass, `apps/web` compiles cleanly with strict TypeScript, and total Web JS gzip is **`119.86 KiB`** (`83.42 KiB` eager Tab 1) vs the `150 KiB` budget.

## 1. Readiness Scorecard

| Domain | Status | Evidence |
| --- | --- | --- |
| Institutional Clearing Terminal (`apps/web`) | **READY** | Viewport-locked `1366x768` (`docH=768`), neutral Obsidian Dark + Editorial Paper Light, `React.lazy` Tabs 2–7, 5-gate live SSE rail, print-to-paper `@media print` |
| Compile-Time EN/AR i18n & BiDi | **READY** | Exhaustive `ar: Record<keyof typeof en, string>`, `188` `.ltr-pin` elements (`0` non-LTR), rail mirrored (`railX=1214 > mainX=0`), `0` glued eval IDs, `numberingSystem: 'latn'` |
| Test & Static Verification | **READY** | Vitest `21` files / `449 / 449` tests (including 4 new web unit test suites), `tsc` exit `0`, static hygiene scan `0` violations, Wrangler dry-run `PASS` |
| Bundle Budgets | **READY** | Worker `142.02 KiB` gzip (`<= 275 KiB`), **Web JS combined `119.86 KiB` gzip** (`83.42 KiB` eager Tab 1; `<= 150 KiB`), CSS `6.64 KiB` gzip |
| 12-Detector Live Matrix | **READY** | **`12 / 12 PASS, 0 findings`** across `1366x768`, `1440x900`, `390x844` × Dark/Light × EN/AR × all 7 workspaces + mocked `503` recovery + `localStorage` `SecurityError` survival |
| Accessibility & WCAG 2.2 Contrast | **READY** | `<main>`, `<nav>`, `aria-live="polite"`, `0` unlabeled icon buttons, `0` contrast failures in Dark, Light, and live Tab 6 `PENDING` approval cards (`--color-block-ink: #f87171`) |
| Exact Benchmark Integrity | **READY** | `BENCHMARK_RECONCILED_CATEGORIES` (10 categories) sums strictly to **`85 / 85`**; stale `node_version`, `Node v22`, and `v2.0.0-final` removed |
| Legal / Positioning Honesty | **READY** | Post-vacatur *WSC v. FMC* `§ 541.4` emits `ADVISORY` only; mandatory disclaimer present across UI, API, and docs |

## 2. Release Commits (`v2.1.0-final` → `v2.2.0-final`)

- `8ee2794` — `feat(web): v2.2.0 institutional clearing terminal, AR/BiDi parity, and unit tests`
- `4721b0c` — `fix(web): sync agentMachine RESET requestId and un-truncate footer disclaimer`
- `e99c27a` — `fix(web): polish mobile SLA stacking, Vision overlay alignment, and action strip`
- `1001924` — `fix(web): lift dark-mode --color-block-ink to #f87171 for WCAG AA contrast` *(live deployed app)*

## 3. Honest Backend / Environment Notes

1. **Upstream Gemini transient HTTP `503`:** Live `human_approvals` showed 2 `PENDING` rows produced when `gemini-3.5-flash-lite` experienced temporary high demand (`service_unavailable`). Sentinel failed closed cleanly (`C = 0.000`, `HUMAN_REVIEW_REQUIRED`).
2. **Optional Live Secrets (unchanged from `v2.1.0-final`):** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ENFORCE_PAID_UNLOCK=true`, `INGEST_WEBHOOK_SECRET`, `A2A_SIGNING_KEY_JWK`, and `TRANSPARENCY_SIGNING_KEY_JWK` remain optional; checkpoints/agent cards honestly report `unsigned-checkpoint-sha256` / `unsigned-card-sha256`.
3. **Frozen Backend Paths:** `packages/core/**`, `apps/worker/**`, `packages/sdk/**`, and `supabase/**` were strictly untouched throughout `v2.2.0-final`.
