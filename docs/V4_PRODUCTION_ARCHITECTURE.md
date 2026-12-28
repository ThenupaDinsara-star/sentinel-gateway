# Sentinel Gateway `v4.0.0-final` — Production Architecture

**Identity:** Autonomous Agentic-Commerce Liability Clearinghouse & Commercial Cash-Recovery Agent  
**Release Branch:** `feat/v4-autonomous-cash-agent`  
**Release Tag:** `v4.0.0-final`  
**Frozen Rollback Baseline:** `v3.1.0-final` (`origin/main` at `84427c5` — unmodified)

> *Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.*

## 1. Commercial Model (Infrastructure Toll-Gate + Profit-Center Recovery)

| Surface | Pricing | Notes |
| --- | --- | --- |
| `list_policy_packs`, `verify_proof`, `get_usage`, `/verify/:id` | `$0.00` forever | Ungated discovery & offline RFC 6962 proof verification |
| `POST /api/v4/mandates/seal` / `seal_agentic_mandate` | `$0.05 USD` | Pre-checkout Visa `4.1.23` / AP2 / ACP / EMVCo Intent seal |
| Unauthenticated recovery audits | `3 free` -> HTTP `402` | Anti-abuse fingerprint bucket |
| `audit_recovery_case` (`/api/v4/audit`, `/api/v4/recover`) | `$15.00 USD` | `$0.00` under 20% recovery contingency |
| `generate_dispute_dossier` | `$49.00 USD` | `$0.00` under 20% contingency or non-recoverable verdict |
| Commercial Cash-Recovery Contingency | `$0` upfront / `20%` fee | Performance fee on verified recovered cash |

## 2. Production Endpoints (`apps/worker/src/v4Router.ts`)

| Endpoint | Method | Security / Gate | Local Measured Latency |
| --- | --- | --- | --- |
| `/.well-known/agent.json` | `GET` | Public A2A Card (`6` MCP tools) | `76.58ms` (cold) |
| `/api/v4/policy-packs` | `GET` | Public (`agentic-disputes-v4` primary hero) | `1.89ms` |
| `/api/v4/mandates/seal` | `POST` | CaMeL quarantine + Gate 03 + `$0.05` toll | `15.20ms` |
| `/api/v4/webhooks/ingest` | `POST` | HMAC-SHA256 `X-Sentinel-Signature` (`401` unsigned, `200` signed) | `1.89ms` / `9.14ms` |
| `/api/v4/mcp` | `POST` | 6 priced hireable MCP tools (JSON-RPC) | `1.75ms–3.48ms` |
| `/api/v4/audit` (alias `/api/v4/recover`) | `POST` | 3-free-audit gate -> HTTP `402` | `4.96ms–5.83ms` (`0.46ms` 402) |
| `/api/v4/action/execute` (alias `/api/v4/action-gate/verify`) | `POST` | Exact-Effect Token (`403` on 1-byte drift/expiry) | `1.53ms` |
| `/verify/:id` (`v4_*`) | `GET` | Strict CSP (`default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';`) | `0.89ms` |
| `/api/v4/agents/register` | `POST` | Self-serve hashed API keys (`sg_live_` / `sg_test_`) | `<5ms` |
| `/api/v4/ledger` | `GET` | Append-only, excludes `qa_smoke`, zero-500 fallback | `<5ms` |
| `/api/v4/verify` | `POST` | Free forever RFC 6962 verifier | `<5ms` |

## 3. Fail-Closed Security Invariants

1. **CaMeL Dual-LLM Isolation (`apps/worker/src/sandbox/quarantineParser.ts`):** Zero tools, zero network egress, zero memory writes; strips hidden HTML/CSS, zero-width Unicode, metadata injections; emits RFC 8785 canonical JSON + provenance taint tags.
2. **Bounded ReAct Orchestrator (`apps/worker/src/agent/v4Orchestrator.ts`):** `maxSteps <= 10`, structured `agentTrace[]`, deterministic Zero-LLM Gate 03.
3. **Autonomous Evidence Hunter (`apps/worker/src/agent/evidenceCollector.ts`):** Composite confidence `C = 0.40*C_vision + 0.30*C_schema + 0.30*C_rule`; up to 3 quarantined recovery retries.
4. **Taint-Guarded Memory (`apps/worker/src/agent/verifierMemory.ts`):** Hard-blocks `UNTRUSTED_EXTERNAL` writes unless Gate 03 passed and `C >= 0.88`.
5. **Exact-Effect Action Gate (`apps/worker/src/gateway/actionGate.ts`):** HMAC-SHA256 bound over `action_type`, `retailer_or_network`, `claim_id`, `recoverable_usd`, `bundle_jcs_sha256`, `policy_revision`, `expires_at`; aborts HTTP `403` on 1-byte drift or expiry.
6. **Zero-500 Persistence Fallback (`apps/worker/src/billing/ledger.ts`):** Reports `storage_mode: "supabase" | "kv_fallback" | "memory_fallback"` honestly when Supabase migration `20261228000000_v4_recovery_ledger.sql` is not yet applied.

## 4. Deploy & Rollback Commands

```bash
# Deploy v4.0.0-final (requires Cloudflare token with Workers Scripts: Edit)
cd apps/worker && set -a && source .env && set +a && CLOUDFLARE_ACCOUNT_ID=<account_id> npx wrangler deploy

# Rollback to frozen v3.1.0-final baseline
git checkout v3.1.0-final && cd apps/worker && npx wrangler deploy
```

## 5. Honest Disclosures

- `$0 ARR`, `0 paying clients`, synthetic test fixtures.
- External Gemini LLM runtime cost and live edge latency on `v4.0.0-final`: `UNKNOWN` until deployed with a `Workers Scripts: Edit`-scoped Cloudflare token.
