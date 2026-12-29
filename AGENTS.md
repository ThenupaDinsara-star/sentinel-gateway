# Sentinel Gateway — Engineering Invariants (`AGENTS.md`)

Authoritative architecture and safety rules for all contributors and coding agents working in `ThenupaDinsara-star/sentinel-gateway` (`v2.0.0-final`).

## 1. Architecture & Workspace Layout

- `packages/core/` — Zero-dependency deterministic compliance engine (`MOD_01`–`MOD_13`), Policy Packs (`fmc541`, `ucp600`, `pint-ae`, `three-way-match`, `naic-mpci`), UBL 2.1 XML compiler, RFC 8785 JCS canonicalization, RFC 6962 Merkle transparency log, offline HTML evidence certificates, time-travel event-sourced replay, and adversarial arena definitions.
- `packages/sdk/` — Zero-dependency TypeScript/ESM client SDK (`@sentinel/sdk`, 29 methods + `SentinelApiError`).
- `apps/worker/` — Cloudflare Worker edge gateway (Hono) exposing `/health`, `/v1/validate`, `/api/v1/precheck`, `/v1/extract`, `/v1/scan/fmc541`, `/v1/clear`, `/v1/clear/auto`, `/v1/batch`, `/v1/patterns`, `/v1/packs`, `/v1/packs/compile`, `/v1/runs/:id/{replay,certificate.html,export}`, `/v1/proofs/verify`, `/v1/transparency/{checkpoint,verify-consistency}`, `/v1/approvals`, `/v1/approvals/:id/decide`, `/v1/webhooks`, `/v1/audit`, `/v1/sla/alerts`, `/v1/agent/run`, `/v1/agent/runs/:id{/resume}`, `/v1/unlock/checkout`, `/v1/webhooks/stripe`, `/v1/leads/contingency`, `/v1/ingest/email`, `/v1/openapi.json`, `/.well-known/agent-card.json`, `/a2a`, `/verify/:id`, `/r/:token`, and stateless `/mcp`.
- `apps/web/` — Vite 5 + React 18 + TypeScript + Tailwind CSS v3.4 (`build.target: "es2020"`) 7-workspace workbench + `/embed` standalone route + `public/embed.js`, served directly by Cloudflare Workers Static Assets (`../web/dist`).
- `templates/email-forwarder/` — Cloudflare Email Routing Worker template signing inbound mail payloads with Web Crypto HMAC-SHA256 (`X-Ingest-Signature: sha256=<hex>`).
- `supabase/` — Idempotent PostgreSQL bootstrap/upgrade SQL (`MASTER_SETUP.sql`), read-only schema verifier (`verify_schema.sql`), and numbered migrations (`supabase/migrations/`).
- `docs/pilot-samples/` — 5 synthetic, PII-safe JSON test payloads (`"synthetic": true`).
- `tests/e2e/` — Repeatable Python Playwright live E2E suites (`test_v2_live.py`).
- `.github/workflows/` — CI verification gates (`ci.yml`), read-only daily live smoke checks (`live-smoke.yml`), and keep-alive pings (`keep-alive.yml`, `supabase-keepalive.yml`).

## 2. Core Purity & Cryptographic Invariants (`packages/core`)

- `packages/core` MUST remain pure TypeScript with **zero runtime dependencies**.
- Use Web Crypto (`crypto.subtle`) and standard Web APIs only — no Node-only built-ins (`fs`, `crypto`, `buffer`, `path`, etc.).
- Canonicalize signed/hashed payloads via **RFC 8785 JCS** (`canonicalizeJcs` / `jcsSha256Hex`).
- Transparency proofs MUST obey **RFC 6962** domain separation (`0x00` leaf prefix, `0x01` interior node prefix). Unsigned checkpoints MUST honestly report `signatureScheme: "unsigned-checkpoint-sha256"` and `signature: null` when no Ed25519 signing key is bound.
- Keep compliance evaluation deterministic and fast (local p50 `< 0.1 ms`, Worker CPU budget `< 6.000 ms`).

## 3. Fail-Closed Human Kill-Switch (`C < 0.88`)

- Whenever the minimum extraction confidence across all 6-tuple bounding boxes satisfies `C < 0.88` (including empty, missing, or non-finite values, which normalize to `0`), the gateway MUST fail closed:
  - Return `status: "HUMAN_REVIEW_REQUIRED"` and `kill_switch_triggered: true`.
  - Set `ubl_xml: null`, `breaches: []`, `module_trace: []`, `penalty_exposure_aed: 0`.
  - Emit a SHA-256 manifest and record the item in `human_approvals` (`status: "PENDING"`).
- Exact boundary `C === 0.88` passes through to deterministic evaluation.
- Enforced identically across `/v1/validate`, `/api/v1/precheck`, `/v1/extract`, `/v1/agent/run`, and `/mcp`.

## 4. Stateless MCP `2026-07-28` (`/mcp`) & A2A v1.0 (`/a2a`)

- **MCP (`POST /mcp` ONLY):** `GET` and `DELETE` MUST return `405 Method Not Allowed`.
  - **Zero sessions:** reject any non-empty `Mcp-Session-Id` header with `400`.
  - **No `initialize` handshake:** reject `initialize` and `notifications/initialized` with `400`; clients use `server/discover`.
  - **Mandatory headers:** `Mcp-Protocol-Version: 2026-07-28`, `Mcp-Method` (must match JSON-RPC `method`), and `Mcp-Name` (must match `params.name` for `tools/call`). Missing/mismatched headers return JSON-RPC `-32020`.
  - **Canonical tools:** `validate_trade_document`, `compile_ubl_xml` (with `sentinel_precheck_pint_ae` retained as a validate alias), plus MCP Apps UI resource `ui://sentinel/clearing-receipt`.
- **A2A v1.0:** Serve canonical Agent Card at `GET /.well-known/agent-card.json` (`protocolVersion: "1.0"`; honest `unsigned-card-sha256` when `A2A_SIGNING_KEY_JWK` is unset). JSON-RPC methods at `POST /a2a` (`SendMessage`, `SendStreamingMessage`, `GetTask`, `ListTasks`, `CancelTask`) must enforce tenant isolation.

## 5. Edge Security Firewall & Regulatory Honesty

- **Never mutate `document`** prior to deterministic compliance evaluation (e.g., `sellerTrn15` and `buyerTrn15` must stay intact for `MOD_04` TRN validation).
- Always run `runEdgeFirewall` to normalize obfuscation (zero-width, bidi, NFKC, homoglyphs), detect/strip prompt injections (including bounded base64 tokens), and redact UAE IBANs/TRNs into `redacted_payload`, `raw_text_sanitized`, and `firewall.audit_trail`.
- Only sanitized/redacted payloads may be written to `human_approvals` or displayed as safe previews.
- **FMC 46 CFR Part 541 post-vacatur rule:** Following *World Shipping Council v. FMC* (Sept 23, 2025), § 541.4 motor-carrier/billed-party privity findings MUST be emitted as `ADVISORY` (`voidable: false`) only — never voiding invoices under the vacated section.
- **Mandatory disclaimer:** Every UI surface, API summary, rebuttal matrix, and OpenAPI description MUST carry honest positioning: *"NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP."*

## 6. Supabase Persistence, UUID `tenant_id` & Auth Header Rule

- All 14 ledger tables enforce **UUID `tenant_id`** and Row Level Security (`supabase/MASTER_SETUP.sql`, verified by `supabase/verify_schema.sql`).
- Non-JWT secret keys (`sb_secret_*`) MUST be sent **only** in the `apikey` header — NEVER in `Authorization: Bearer` (PostgREST rejects non-JWT secrets in `Authorization: Bearer` with HTTP `401`).
- Attach `Authorization: Bearer <key>` **only** for legacy JWT keys starting with `eyJ`.
- Never swallow persistence errors or echo secret values in error responses. Return explicit `{ persisted, table, http_status?, reason?, error? }` results.
- GitHub Actions workflows MUST never pass `SUPABASE_SERVICE_ROLE_KEY` inside `Authorization: Bearer`.

## 7. Multimodal Extraction & Gemini Models

- Use the stateless Gemini Interactions API (`https://generativelanguage.googleapis.com/v1/interactions`) with `"store": false`, `generation_config: { thinking_level: "minimal" }`, and header `x-goog-api-key` (single escalation retry to `thinking_level: "low"` permitted on malformed JSON within the bounded 30s budget).
- Primary model: `gemini-helium` (overridable via `env.GEMINI_MODEL`).
- Fallback model: `gemini-3.5-flash-lite` (overridable via `env.GEMINI_FALLBACK_MODEL`) on upstream `404`, `429`, or `5xx`.
- Forbidden legacy model IDs (blocked by CI): `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-4-argon`.
- Missing `GEMINI_API_KEY` must return HTTP `503` (`GEMINI_KEY_MISSING`); exhausted upstream rate limits must return HTTP `429` (`GEMINI_RATE_LIMITED`).

## 8. Cloudflare Workers Static Assets & React UI Safety

- `apps/worker/wrangler.jsonc` compiles and serves `apps/web/dist` via Workers Static Assets:
  - `build.command`: `"npm --prefix ../web run build"`
  - `assets.directory`: `"../web/dist"`
  - `binding`: `"ASSETS"`
  - `not_found_handling`: `"single-page-application"`
  - `run_worker_first`: `["/.well-known/*", "/a2a*", "/health", "/v1/*", "/api/v1/*", "/mcp", "/verify/*", "/r/*"]`
- `apps/web/` MUST target **ES2020** (`build.target: "es2020"`), use **Tailwind CSS v3.4 with hex/rgba tokens ONLY** (zero bare `oklch()` calls), Obsidian Carbon dark default + Editorial Slate Light, zero purple/violet hex colors, zero emojis, zero inline HTML event handlers (`onclick=`), and zero fake live responses.
- Never commit secrets or fake credentials to `wrangler.jsonc` or any tracked file.

## 9. Lockfile Policy

- Do **not** commit `package-lock.json` at the repo root or workspace packages so Cloudflare Workers builds stay clean and reproducible against workspace definitions. Install with `npm install --no-package-lock`.

## 10. Mandatory Verification Gates & Bundle Budgets

Before committing or tagging any release, verify all gates pass:

1. Static security & hygiene scan (no deprecated Gemini IDs, no hardcoded secrets, no bare `oklch()` in `apps/web/src`, no `SUPABASE_SERVICE_ROLE_KEY` in `Authorization: Bearer`, no `package-lock.json`)
2. Strict TypeScript checks across `packages/core`, `packages/sdk`, `apps/web`, `templates/email-forwarder`, and `apps/worker/src/ledger.ts`
3. Full Vitest suite: `npm test -- --no-file-parallelism`
4. Golden Multi-Pack Benchmark: `npx --yes tsx scripts/run-benchmark-v2.ts`
5. Deterministic Agent Trajectory Evals: `npx --yes tsx scripts/run-agent-evals.ts`
6. Production Chaos Drill: `npx --yes tsx scripts/prod-drill.ts`
7. ES2020 Web build (`npm run build:web`) + `npx wrangler deploy --dry-run` (in `apps/worker`)
8. **Bundle-budget gates:** Worker `index.js` gzip `<= 275 KiB`, `apps/web/dist/assets/*.js` combined gzip `<= 150 KiB`

## 11. Sentinel Gateway v4.0 Autonomous Cash-Recovery Invariants

See [`.agents/rules/v4-invariants.md`](.agents/rules/v4-invariants.md) for the complete v4.0 hard-ban and fail-closed agent rules:

- **Identity:** Autonomous Commercial Cash-Recovery & Cryptographic Dispute Agent (`$0 Upfront / 20% Performance Recovery Fee`; agentic toll-gate: `$0.00` discovery & `/verify/:id`, 3 free unauthenticated audits, `$15.00` audit / `$49.00` dossier).
- **CaMeL Dual-LLM Isolation:** `apps/worker/src/sandbox/quarantineParser.ts` (zero tools, zero network, zero memory writes) feeds typed JSON + provenance taint tags to `apps/worker/src/agent/planner.ts`.
- **Taint-Guarded Memory:** `apps/worker/src/agent/verifierMemory.ts` blocks `UNTRUSTED_EXTERNAL` writes unless Gate 03 passed and `C >= 0.88`.
- **Exact-Effect Action Gate:** `apps/worker/src/gateway/actionGate.ts` binds HMAC-SHA256 tokens over action parameters and aborts with HTTP `403` on any 1-byte drift or expiry.
- **Hero Recovery Engines:** Zero-LLM `packages/core/src/rules/retailDeductions.ts` (Amazon `-SC`, Walmart OTIF/APDP, Target) and `packages/core/src/rules/agenticDisputes.ts` (Visa VAMP / Rule `4.1.23`, Mastercard ECM/GMAP, AP2/ACP/UCP).
- **Baseline Lock:** Never modify/delete tag `v3.1.0-final` or force-push `origin/main`.

## 12. Sentinel Gateway v6.0.0-autonomous-engine Permanent Locks

- **Zero Linear SaaS Pricing:** NEVER reintroduce `$49/mo`, `$250/mo`, or `$299/mo` monthly linear subscriptions anywhere in code, UI, docs, Polar configs, or tests. The ONLY permitted `$49` figure is the **Rail 3 Amazon 1P micro-claim flat fee** (`$49` flat strictly for claims `< $500`).
- **Locked Deal Rails (`packages/shared/src/dealRails.ts`):**
  - Rail 1A PSP/PayFac VAS (`15 bps`, floor `$0.075`, cap `$0.35`; Founding 10 pre-Mar 1, 2027 24-mo lock `$0.25/$0.10` vs Standard `$0.29/$0.06`, live D1 counter `X / 10`).
  - Rail 1B Ultra-Lean Hybrid (`$0.12/tx` flat `$0.08/$0.04` + `15%` won dispute `12%/3%`).
  - Rail 2 White-Label OEM (`$0` license, `$0.08/seal` or `20%` of partner's `25%` win fee).
  - Rail 3 Amazon 1P Deduction & Shortage Recovery (`80/15/5` agency split, `82/18` direct, `$49` flat `< $500`).
  - State 4 Billing Rail Switcher (`< $2,500/mo` -> Polar `Polar-Version: 2026-10`; `>= $2,500/mo` -> B2B Wire/ACH `~$25` flat or `x402` Base USDC ONLY when `TREASURY_WALLET` bound; optional `15%` Prepaid Annual Credit Toggle).
- **Zero Manual Sales Friction:** No "Book a Demo", "Contact Sales", Zoom queues, manual ticket forms, or hardcoded vanity counters. Everything is self-serve and D1-backed.
- **Polar.sh Pin:** Always send `Polar-Version: 2026-10` on outbound Polar calls and `"api_version": "2026-10"` on webhooks ahead of the Jan 11, 2027 cutover.
- **Crypto & Disclosure Locks:** PBKDF2 100K ceiling mitigated via `AUTH_PEPPER` HMAC-SHA256 hook; exact integer/BigInt odd-cent headroom in `zkMandate.ts`; `/api/v4/ledger/acr/:leafIndex` explicitly labeled `"SCITT-ACR JSON draft projection (non-CBOR)"`; `webcrypto_modern_algorithms` disclosed as opt-in.
- **Unbound Settlement Secrets:** Keep `TREASURY_WALLET` and `MPP_VERIFIER_URL` strictly unbound in production until live settlement activation.
- **Polite Scanner & Legal Locks:** Public `GET` headers only (`SentinelGateway-ReadinessScanner/6.0`), 1-click Re-scan + permanent D1 Opt-out; `/backtest` runs 100% browser-local (zero PII/PAN uploads); `/legal/pilot-dpa` MUST include the **Adult / Legal Guardian Co-Signature OR Holding Entity Authorized Signatory** block while founder is under age 18.
- **D1 Database Lock:** Never overwrite `database_id` (`4ae1a224-f096-46b8-ac9e-b8017e1a57cc`) in `apps/worker/wrangler.jsonc`. Keep static exclusions (`!/assets/*`, `!/og/*`, `!/*.png`, `!/*.js`, `!/*.css`, `!/*.ico`) in `assets.run_worker_first`.


