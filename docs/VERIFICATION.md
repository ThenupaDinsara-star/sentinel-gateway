# Sentinel Gateway — Day 4 Verification Report

**Production URL:** https://sentinel-gateway.acrn-vault.workers.dev/  
**Deployed Worker Commit:** `7aca765` (`7aca765e710619c6ee617a2e3dadb3bd4f77af1c`) — `fix: tenant_id UUID guard, ledger migration, and live UI stabilization`  
**Verification Date:** `2026-12-21` (UTC)

---

## 1. Local Verification Gates

All mandatory local verification gates were executed directly against the repository HEAD + Day 4 artifacts:

| Gate | Command | Result |
| --- | --- | --- |
| Full Vitest Suite (serial files) | `npm test -- --no-file-parallelism` | **PASS** — 6 files, **201 passed** (`2.69s`) |
| Core Strict TypeScript | `npx tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler packages/core/src/index.ts packages/core/src/arena.ts` | **PASS** (exit `0`) |
| Worker Ledger Strict TypeScript | `npx tsc --noEmit --strict --target ES2022 --lib ES2022 --module ESNext --moduleResolution bundler --types @cloudflare/workers-types apps/worker/src/ledger.ts` | **PASS** (exit `0`) |
| Cloudflare Worker Dry-Run | `npx --prefix apps/worker wrangler deploy --dry-run --cwd apps/worker` | **PASS** — `Total Upload: 143.47 KiB / gzip: 33.81 KiB`, `env.ASSETS` bound (1 file from `apps/web`) |
| HTML5 `<script>` Escape Check | Inline script scan for `<!--`, `<script`, `</script` + `vm.Script` | **PASS** — script #1 (`170433` bytes) clean |
| JS Syntax Check | `node --check` on extracted `apps/web/index.html` script | **PASS** — script #1 (`170433` bytes) valid |
| Security / Lockfile / Model Scan | Deprecated Gemini 2.5 IDs, hardcoded secrets, `sb_secret_` in Bearer header, `package-lock.json`, `.env` | **PASS** — zero violations |

### Verified Test Counts (Per File)

| Test File | Tests Passed | Duration |
| --- | ---: | ---: |
| `apps/worker/src/mcp.test.ts` | 13 / 13 | 148 ms |
| `apps/worker/src/index.test.ts` | 19 / 19 | 201 ms |
| `apps/worker/src/extract.test.ts` | 13 / 13 | 159 ms |
| `apps/worker/src/ledger.test.ts` | 20 / 20 | 82 ms |
| `packages/core/src/index.test.ts` | 75 / 75 | 66 ms |
| `packages/core/src/arena.test.ts` | 61 / 61 | 30 ms |
| **Total (6 Test Files)** | **201 / 201** | **2.69 s** |

---

## 2. Architecture & Endpoint Summary

- `packages/core/`: Zero-dependency TypeScript compliance engine (`MOD_01`–`MOD_13`), UBL 2.1 XML compiler, SHA-256 canonical manifest builder (Web Crypto only), and shared 16-vector adversarial arena.
- `apps/worker/`: Cloudflare Worker edge gateway (Hono) running edge security firewall (`runEdgeFirewall`), fail-closed `C < 0.88` kill-switch, stateless Gemini Interactions API extraction, Supabase PostgREST ledger persistence, and stateless MCP `2026-07-28`.
- `apps/web/`: Zero-build obsidian/carbon SPA (`index.html`) served via Cloudflare Workers Static Assets (`binding: "ASSETS"`, `run_worker_first: ["/health", "/v1/*", "/api/v1/*", "/mcp"]`).
- `supabase/migrations/`: Idempotent PostgreSQL DDL, RLS policies, and schema upgrade migrations (`20261221000000_sentinel_ledger.sql`, `20261221000001_upgrade_ledger_schema.sql`, `20261221000002_relax_legacy_human_approvals_nulls.sql`).

### Endpoint Matrix

| Method & Path | Purpose | Key Contract |
| --- | --- | --- |
| `GET /health` | Service health probe | Returns HTTP `200` `{ status: "ok", engine: "sentinel-gateway", spec: "PINT-AE-1.0.5", timestamp }` |
| `POST /v1/validate` | Deterministic pre-flight validation + UBL 2.1 compile | Enforces `C < 0.88` fail-closed kill-switch, edge firewall redaction without mutating `document`, persists manifest to `compliance_passports` (and `human_approvals` on hold) |
| `POST /api/v1/precheck` | Precheck alias for validation | Same validation, firewall, and kill-switch invariants as `/v1/validate` |
| `POST /v1/extract` | Multimodal extraction + compliance pipeline | Stateless Gemini Interactions API (`store: false`, `gemini-helium` primary, `gemini-3.5-flash-lite` fallback); accepts JSON, `multipart/form-data`, or `text/plain`; missing key → `503`, rate limit → `429`, upstream/output failure → `502` |
| `GET /v1/approvals` | List HITL approval records | Filters by `status` (`PENDING`, `APPROVED`, `REJECTED`, `ALL`), optional `tenantId`, and `limit`; returns safe redacted projections only |
| `POST /v1/approvals/:id/decide` | Approve/reject pending HITL record | Validates `action` (`APPROVE`/`REJECT`), guards atomic `status=eq.PENDING` PATCH (`409` on race/already decided), emits 64-hex `decision_receipt_sha256` |
| `POST /mcp` | Stateless MCP `2026-07-28` server | Rejects `GET`/`DELETE` with `405`, rejects `Mcp-Session-Id` & `initialize` with `400`, requires `Mcp-Protocol-Version: 2026-07-28`, `Mcp-Method`, and `Mcp-Name` (for `tools/call`); tools: `validate_trade_document`, `compile_ubl_xml`, `sentinel_precheck_pint_ae` |

---

## 3. Reproducible `curl` Commands

Set `BASE_URL`:

```bash
export BASE_URL="https://sentinel-gateway.acrn-vault.workers.dev"
```

### `GET /health`

```bash
curl -sS "$BASE_URL/health" | jq .
```

### `POST /v1/validate` (Valid PINT AE Document)

```bash
curl -sS -X POST "$BASE_URL/v1/validate" \
  -H "Content-Type: application/json" \
  -d '{
    "document": {
      "invoiceNumber": "INV-CURL-001",
      "typeCode": "380",
      "currency": "AED",
      "issueDate": "2026-12-21",
      "dueDate": "2027-01-20",
      "sellerTrn15": "100123456789012",
      "netTotal": 1000,
      "vatTotal": 50,
      "grossTotal": 1050
    },
    "minConfidence": 0.96
  }' | jq '{status, kill_switch_triggered, sha256_manifest, ledger}'
```

### `POST /api/v1/precheck` (Alias)

```bash
curl -sS -X POST "$BASE_URL/api/v1/precheck" \
  -H "Content-Type: application/json" \
  -d '{
    "document": {
      "invoiceNumber": "INV-PRECHECK-001",
      "typeCode": "380",
      "currency": "AED",
      "issueDate": "2026-12-21",
      "dueDate": "2027-01-20",
      "sellerTrn15": "100123456789012",
      "netTotal": 500,
      "vatTotal": 25,
      "grossTotal": 525
    },
    "minConfidence": 0.72
  }' | jq '{status, kill_switch_triggered, ubl_xml, sha256_manifest}'
```

### `POST /v1/extract` (Raw Text)

```bash
curl -sS -X POST "$BASE_URL/v1/extract" \
  -H "Content-Type: application/json" \
  -d '{"rawText":"Tax Invoice INV-EXT-001 Date 2026-12-21 Seller TRN 100123456789012 Currency AED Net 1000.00 VAT 50.00 Total 1050.00"}' \
  | jq '{status, model_used, fallback_triggered, min_confidence, code, error}'
```

### `GET /v1/approvals`

```bash
curl -sS "$BASE_URL/v1/approvals?status=PENDING" | jq .
```

### `POST /v1/approvals/:id/decide`

```bash
curl -sS -X POST "$BASE_URL/v1/approvals/<APPROVAL_UUID>/decide" \
  -H "Content-Type: application/json" \
  -d '{"action":"APPROVE","note":"verified-by-operator","decidedBy":"compliance-lead"}' | jq .
```

### Stateless MCP `2026-07-28` (`POST /mcp` & Rejections)

```bash
# 1. server/discover -> HTTP 200
curl -sS -X POST "$BASE_URL/mcp" \
  -H "Content-Type: application/json" \
  -H "Mcp-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: server/discover" \
  -H "Mcp-Name: sentinel-gateway" \
  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}' | jq .

# 2. tools/call validate_trade_document -> HTTP 200
curl -sS -X POST "$BASE_URL/mcp" \
  -H "Content-Type: application/json" \
  -H "Mcp-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: tools/call" \
  -H "Mcp-Name: validate_trade_document" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"validate_trade_document","arguments":{"document":{"invoiceNumber":"INV-MCP-001","typeCode":"380","currency":"AED","issueDate":"2026-12-21","dueDate":"2027-01-20","sellerTrn15":"100123456789012","netTotal":1000,"vatTotal":50,"grossTotal":1050},"minConfidence":0.97}}}' | jq '.result.structuredContent | {status, sha256_manifest}'

# 3. GET /mcp -> HTTP 405 Method Not Allowed
curl -i -sS "$BASE_URL/mcp" | head -n 1

# 4. Forbidden initialize handshake -> HTTP 400
curl -sS -o /dev/null -w "HTTP %{http_code}\n" -X POST "$BASE_URL/mcp" \
  -H "Content-Type: application/json" \
  -H "Mcp-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: initialize" \
  -H "Mcp-Name: sentinel-gateway" \
  -d '{"jsonrpc":"2.0","id":3,"method":"initialize","params":{}}'

# 5. Forbidden Mcp-Session-Id header -> HTTP 400
curl -sS -o /dev/null -w "HTTP %{http_code}\n" -X POST "$BASE_URL/mcp" \
  -H "Content-Type: application/json" \
  -H "Mcp-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: server/discover" \
  -H "Mcp-Name: sentinel-gateway" \
  -H "Mcp-Session-Id: session-forbidden" \
  -d '{"jsonrpc":"2.0","id":4,"method":"server/discover","params":{}}'
```

---

## 4. Live HITL Round-Trip Proof (`7aca765`)

Executed against `https://sentinel-gateway.acrn-vault.workers.dev` after pushing `7aca765` (`fix: tenant_id UUID guard, ledger migration, and live UI stabilization`).

| Step | Endpoint & Payload | HTTP | Observed Outcome |
| --- | --- | ---: | --- |
| Health Check | `GET /health` | `200` | `{"status":"ok","engine":"sentinel-gateway","spec":"PINT-AE-1.0.5","timestamp":"2026-12-21T06:54:49.580Z"}` |
| Step (a) Primary | `POST /v1/validate` (`INV-E2E-SMOKE-1797836089`, `minConfidence: 0.72`) | `200` | `status: "HUMAN_REVIEW_REQUIRED"`, `kill_switch_triggered: true`, `ubl_xml: null`, `sha256_manifest: "dff8051e05fc3bfb2a887b39b0b03ade1945ea0847fc1bf32dacccfc14c86d23"`. **`compliance_passports` PERSISTED**: HTTP `201`, `id: "ed2a11b1-81b4-4fc3-ab68-34931e721a39"`. **`human_approvals` BLOCKED**: HTTP `400`, Postgres `23502` (`not_null_violation`) — zero `22P02` / `42703` errors. |
| Step (a) Diagnostic Probe | `POST /v1/validate` (`INV-E2E-PROBE-1797836114`, explicit valid `tenantId: "00000000-0000-4000-8000-000000000001"`) | `200` | **`compliance_passports` PERSISTED**: HTTP `201`, `id: "48b56f02-c511-4a75-a5b0-11e0e7ff9529"`. **`human_approvals` BLOCKED**: still HTTP `400`, Postgres `23502`, with `(run_id, reviewer_email, notes, decided_at)` = `(null, null, null, null)`. |
| Step (b) Queue Read | `GET /v1/approvals?status=PENDING` | `200` | `{"ok":true,"total_pending_items":0,"matched":null}` — zero `42703` / `22P02` errors; schema columns exist and PostgREST projection succeeds. |
| Step (c) Approval Decision | `POST /v1/approvals/:id/decide` | **SKIPPED** | **Blocked** because Step (a) could not insert a row into `public.human_approvals` due to legacy Day 1 `NOT NULL` constraint (`23502`). No `decision_receipt_sha256` was generated or fabricated. |

### Unblock Action for Step (c)

Migration [`supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql`](../supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql) provides the safe, idempotent fix. Equivalently, run in the Supabase SQL Editor:

```sql
alter table public.human_approvals
  alter column run_id drop not null,
  alter column reviewer_email drop not null,
  alter column notes drop not null,
  alter column decided_at drop not null;
notify pgrst, 'reload schema';
```

After executing that SQL, re-run Steps (a)–(c) to verify `human_approvals` insert (`201`), queue visibility, and `APPROVED` decision receipt (`decision_receipt_sha256`).

---

## 5. Live Playwright E2E Proof Pack

Suite: [`tests/e2e/test_live_e2e.py`](../tests/e2e/test_live_e2e.py) (Chromium headless, desktop `1440x900`, real clicks with zero `force=True`).  
Machine-readable summary: [`docs/demo-proof/e2e-results.json`](demo-proof/e2e-results.json).

- **Final Run Total (`e2e-results.json`):** **23 / 24 PASS**, **1 FAIL** (`extractor.unexpected_exception`: `TimeoutError` waiting `>90s` on live upstream `POST /v1/extract`)
- **Runtime Errors:** `0` `pageerror` events, `0` unexpected JS console errors (`3` intentional Adversarial Arena negative `POST /mcp` `400` fetch responses logged under `expected_upstream_console_messages`)

### Scenario Breakdown

| Scenario | Checks Passed | Key Live Telemetry / HTTP Codes |
| --- | --- | --- |
| **(a) Command Center (`/`)** | 7 / 7 PASS | `GET /health` `200` (`ONLINE`), 3 sample buttons switch cleanly, `POST /v1/validate` `200` (`PASS`), `#tab-trace` (`MOD_01`–`MOD_13`), `#tab-xml` (`<Invoice`, `1981` chars), `#tab-manifest` (64-hex `8680a876fc10a21d...`), `#tab-redacted` (`1289` chars) |
| **(b) Adversarial Arena** | 3 / 3 PASS | `16 / 16` vectors completed (`16` table rows), pass rate `100%`, latency `177 / 435 ms` (avg/p95), `blocks=5`, `redactions=32`, `injections=7` |
| **(c) Document Extractor (`POST /v1/extract`)** | 1 / 2 PASS (final run) | **Run 1:** HTTP `502` `GEMINI_UPSTREAM_ERROR` (`gemini-3.5-flash-lite` Google `503 service_unavailable`, `4120 ms`; UI displayed honest error pill). **Run 2 (`04-document-extractor.png`):** HTTP `200` `PASS` via `gemini-helium` (`fallback_triggered: false`, `29` 6-tuples, `min_confidence: 0.98`, UBL 2.1 XML `2.3KB`, `11` firewall rules, `compliance_passports: PERSISTED`, `38846 ms` RTT). **Run 3 (final `e2e-results.json`):** `TimeoutError` (`>90s` upstream hang). |
| **(d) Approval Queue (`GET /v1/approvals`)** | 2 / 2 PASS | Initial `GET /v1/approvals` → HTTP `200` (`ok: true`, `0` items); `ALL` filter → HTTP `200` (clean empty state matching `#18` `23502` blocker; zero `42703`/`22P02` errors) |
| **(e) Stateless MCP `2026-07-28` (`/mcp`)** | 8 / 8 PASS | `server/discover` `200` (`stateless: true`), `tools/call validate_trade_document` `200` (`PASS`, `b8093fc979f63816...`), missing `Mcp-Protocol-Version`/`Mcp-Method`/`Mcp-Name` `400`, forbidden `initialize` `400`, forbidden `Mcp-Session-Id` `400`, `GET /mcp` `405` |
| **Runtime Hygiene** | 2 / 2 PASS | `page_errors = 0`, `console_errors = 0` |

### Captured Screenshots (`docs/demo-proof/`)

| Screenshot | Size (Bytes) | What It Proves |
| --- | ---: | --- |
| [`docs/demo-proof/01-command-center-pass.png`](demo-proof/01-command-center-pass.png) | `195,410` | Command Center `ONLINE`, live `POST /v1/validate` `PASS`, `MOD_01`–`MOD_13` trace |
| [`docs/demo-proof/02-command-center-xml.png`](demo-proof/02-command-center-xml.png) | `201,336` | Compiled UBL 2.1 XML `<Invoice>` output in Command Center |
| [`docs/demo-proof/03-adversarial-arena.png`](demo-proof/03-adversarial-arena.png) | `147,426` | `16 / 16` Adversarial Arena live execution telemetry & table |
| [`docs/demo-proof/04-document-extractor.png`](demo-proof/04-document-extractor.png) | `182,450` | Live Run 2 HTTP `200` `PASS` extraction via `gemini-helium` (`29` 6-tuples, `0.98` min confidence, `compliance_passports` persisted) |
| [`docs/demo-proof/05-approval-queue.png`](demo-proof/05-approval-queue.png) | `83,956` | Approval Queue HTTP `200` clean empty state (pending `23502` DB migration) |

---

## 6. CI/CD Workflows

| Workflow | Triggers | Purpose & Notes |
| --- | --- | --- |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | `push` (`main`), `pull_request` (`main`), `workflow_dispatch` | Lockfile-free `npm install --no-package-lock`; regression & security scan (deprecated Gemini 2.5 IDs, hardcoded secrets, `sb_secret_` in Bearer headers, `package-lock.json`); HTML5 `<script>` escape + `node --check`; strict `tsc` (`core` + `worker/src/ledger.ts`); `vitest run --no-file-parallelism`; `wrangler deploy --dry-run` |
| [`.github/workflows/live-smoke.yml`](../.github/workflows/live-smoke.yml) | `schedule` (`0 12 * * *` daily UTC), `workflow_dispatch` | Read-only zero-secret `curl` + `jq` probe validating `/health`, `GET /v1/approvals?status=PENDING`, `POST /mcp server/discover`, missing header rejections (`400`), forbidden `initialize` (`400`), forbidden `Mcp-Session-Id` (`400`), and `GET /mcp` (`405`). Verified locally: **9 / 9 passed** |
| [`.github/workflows/supabase-keepalive.yml`](../.github/workflows/supabase-keepalive.yml) | `schedule` (`0 6 * * *` daily UTC), `workflow_dispatch` | Daily keep-alive `GET /health` ping against the live Cloudflare Worker |
| [`.github/workflows/keep-alive.yml`](../.github/workflows/keep-alive.yml) *(legacy)* | `schedule` (`0 6 * * *` daily UTC), `workflow_dispatch` | **Known issue (left untouched per scope):** Sends `Authorization: Bearer` using `secrets.SUPABASE_SERVICE_ROLE_KEY` alongside `apikey`. Modern non-JWT `sb_secret_*` keys return HTTP `401` when sent in `Authorization: Bearer` — only legacy `eyJ*` JWT keys should use that header. Update or retire this workflow when migrating secrets to `sb_secret_*`. |

---

## 7. Remaining Blockers & Operational Notes

1. **Supabase `public.human_approvals` Legacy `NOT NULL` Constraint (`23502`) — Operator Action Required:**
   - Blocks `POST /v1/validate` / `POST /v1/extract` low-confidence inserts into `human_approvals` and therefore blocks live Step (c) `POST /v1/approvals/:id/decide`.
   - Fix: apply [`supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql`](../supabase/migrations/20261221000002_relax_legacy_human_approvals_nulls.sql) in Supabase, then re-run Steps (a)–(c).
2. **Gemini Upstream Latency Variability (`POST /v1/extract`) — Operational Caveat:**
   - End-to-end integration is live and proven (`04-document-extractor.png`: HTTP `200`, `gemini-helium`, `29` 6-tuples, `38.8s`), with `GEMINI_API_KEY` active on the deployed Worker.
   - Across 3 live Playwright runs, upstream Gemini varied from `4.1s` (`503 service_unavailable` → Worker HTTP `502`), to `38.8s` (`200 PASS`), to `>90s` timeout. Follow-up recommendation: add a bounded `AbortSignal.timeout()` inside `apps/worker/src/extract.ts` so hung upstream calls fail fast to fallback or structured `502`/`504`.
3. **Legacy `.github/workflows/keep-alive.yml` Auth Header:**
   - Still sends `Authorization: Bearer` with `secrets.SUPABASE_SERVICE_ROLE_KEY`; fails with HTTP `401` when `SUPABASE_SERVICE_ROLE_KEY` is a non-JWT `sb_secret_*` key. `supabase-keepalive.yml` (`GET /health`) and `live-smoke.yml` do not have this issue.
