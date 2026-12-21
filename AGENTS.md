# Sentinel Gateway — Engineering Invariants (`AGENTS.md`)

Authoritative architecture and safety rules for all contributors and coding agents working in `ThenupaDinsara-star/sentinel-gateway`.

## 1. Architecture & Workspace Layout

- `packages/core/` — Deterministic compliance engine (`MOD_01`–`MOD_13`), UBL 2.1 XML compiler, SHA-256 canonical manifest builder, and shared adversarial arena definitions.
- `apps/worker/` — Cloudflare Worker edge gateway (Hono) exposing `/health`, `/v1/validate`, `/api/v1/precheck`, `/v1/extract`, `/v1/approvals`, `/v1/approvals/:id/decide`, and stateless `/mcp`.
- `apps/web/` — Zero-build single-page command center (`index.html`) served directly by Cloudflare Workers Static Assets.
- `supabase/migrations/` — Idempotent PostgreSQL DDL and RLS policies for `public.compliance_passports` and `public.human_approvals`.
- `.github/workflows/` — Scheduled health keep-alive workflows.

## 2. Core Purity Rule (`packages/core`)

- `packages/core` MUST remain pure TypeScript with **zero runtime dependencies**.
- Use Web Crypto (`crypto.subtle.digest`) and standard Web APIs only — no Node-only built-ins (`fs`, `crypto`, `buffer`, `path`, etc.).
- Keep compliance evaluation deterministic and fast (Worker CPU budget `< 6.000 ms`).

## 3. Fail-Closed Human Kill-Switch (`C < 0.88`)

- Whenever the minimum extraction confidence across all 6-tuple bounding boxes satisfies `C < 0.88` (including empty, missing, or non-finite values, which normalize to `0`), the gateway MUST fail closed:
  - Return `status: "HUMAN_REVIEW_REQUIRED"` and `kill_switch_triggered: true`.
  - Set `ubl_xml: null`, `breaches: []`, `module_trace: []`, `penalty_exposure_aed: 0`.
  - Emit a SHA-256 manifest and record the item in `human_approvals` (`status: "PENDING"`).
- Exact boundary `C === 0.88` passes through to `evaluateCompliance`.
- Enforced identically across `/v1/validate`, `/api/v1/precheck`, `/v1/extract`, and `/mcp`.

## 4. Stateless MCP `2026-07-28` Contract (`/mcp`)

- `POST /mcp` ONLY — `GET` and `DELETE` MUST return `405 Method Not Allowed`.
- **Zero sessions**: reject any non-empty `Mcp-Session-Id` header with `400`.
- **No `initialize` handshake**: reject `initialize` and `notifications/initialized` with `400`; clients use `server/discover`.
- **Mandatory headers**: `Mcp-Protocol-Version: 2026-07-28`, `Mcp-Method` (must match JSON-RPC `method`), and `Mcp-Name` (must match `params.name` for `tools/call`).
- **Canonical tools**: `validate_trade_document` and `compile_ubl_xml` (with `sentinel_precheck_pint_ae` kept as a validate alias).

## 5. Edge Security Firewall Invariant

- **Never mutate `document`** prior to deterministic compliance evaluation (e.g., `sellerTrn15` and `buyerTrn15` must stay intact for `MOD_04` TRN validation).
- Always run `runEdgeFirewall` to detect/strip prompt injections (including zero-width obfuscation and bounded base64 tokens) and redact UAE IBANs/TRNs into `redacted_payload`, `raw_text_sanitized`, and `firewall.audit_trail`.
- Only sanitized/redacted payloads may be written to `human_approvals` or displayed as safe previews.

## 6. Supabase Persistence & Auth Header Rule

- Non-JWT secret keys (`sb_secret_*`) MUST be sent **only** in the `apikey` header — NEVER in `Authorization: Bearer` (PostgREST rejects non-JWT secrets in `Authorization: Bearer` with HTTP `401`).
- Attach `Authorization: Bearer <key>` **only** for legacy JWT keys starting with `eyJ`.
- Never swallow persistence errors or echo secret values in error responses. Return explicit `{ persisted, table, http_status?, reason?, error? }` results.
- **Migration transparency**: No pre-existing `.sql` migration files existed in repo git history prior to `supabase/migrations/20261221000000_sentinel_ledger.sql`. Operators must inspect and apply that migration in Supabase before relying on live ledger persistence.

## 7. Multimodal Extraction & Gemini Models

- Use the stateless Gemini Interactions API (`https://generativelanguage.googleapis.com/v1/interactions`) with `"store": false` and header `x-goog-api-key`.
- Primary model: `gemini-helium` (overridable via `env.GEMINI_MODEL`).
- Fallback model: `gemini-3.5-flash-lite` (overridable via `env.GEMINI_FALLBACK_MODEL`) on upstream `404`, `429`, or `5xx`.
- Legacy 2.5-series models are forbidden across code, configuration, and tests.
- Missing `GEMINI_API_KEY` must return HTTP `503` (`GEMINI_KEY_MISSING`); exhausted upstream rate limits must return HTTP `429` (`GEMINI_RATE_LIMITED`).

## 8. Cloudflare Workers Static Assets & UI Safety

- `apps/worker/wrangler.jsonc` serves `apps/web` via Workers Static Assets:
  - `assets.directory`: `"../web"`
  - `binding`: `"ASSETS"`
  - `not_found_handling`: `"single-page-application"`
  - `run_worker_first`: `["/health", "/v1/*", "/api/v1/*", "/mcp"]`
- `apps/web/index.html` must remain zero-build, dark obsidian/carbon (no purple/violet hex colors, no neon glows, no grid backgrounds), XSS-safe via `escapeHtml()`, with zero inline event handlers (`onclick=`) and zero fake live responses.
- Never commit secrets or fake credentials to `wrangler.jsonc` or any tracked file.

## 9. Lockfile Policy

- Do **not** commit `package-lock.json` at the repo root or workspace packages so Cloudflare Workers builds stay clean and reproducible against workspace definitions.

## 10. Mandatory Verification Gates

Before committing any change, run and verify all three gates pass:

1. `npm test` (full Vitest suite across `packages/core` and `apps/worker`)
2. `npx tsc --noEmit --strict packages/core/src/index.ts packages/core/src/arena.ts` (plus worker type-check when editing worker files)
3. `npx wrangler deploy --dry-run` (executed from `apps/worker`)
