# Sentinel Gateway (`v4.2.0-freeze`)

Autonomous **Zero-Knowledge Post-Quantum Clearinghouse & Commercial Cash-Recovery Agent** deployed on **Cloudflare Workers + SQLite-backed Durable Objects (`SentinelConsensusLedger`) + Static Assets**.

> **Positioning Disclaimer:** Sentinel Gateway performs automated evidence reconciliation, cryptographic archiving, and factual dispute packet generation only — **NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.**

## Architecture

```text
+------------------------------------------------------------------------------+
|  Clients & Autonomous Agents                                                 |
|  - React Workbench (apps/web, EN + AR RTL, Local Browser Ristretto255 Prover)|
|  - Zero-Install Edge SDK (/sdk/sentinel-guard.js) + Page WebMCP              |
|  - Stateless MCP 2026-07-28 (POST /api/v4/mcp) | A2A | UCP (/.well-known/ucp)|
+--------------------------------------+---------------------------------------+
                                       | HTTPS (64 KiB cap, per-IP rate guard)
                                       v
+------------------------------------------------------------------------------+
|  Cloudflare Worker Edge Gateway (apps/worker/src/v4Router.ts)                |
|  - ZK-Blind Cap Verifier (Ristretto255 Pedersen + 12-bit CDS94, 0 bits leaked)|
|  - Native NIST FIPS 204 ML-DSA-65 Receipts & NIST FIPS 203 ML-KEM-768 Sealed |
|  - Dual-Rail HTTP 402 (MPP WWW-Authenticate: Payment + x402 v2)              |
|  - Visa TAP RFC 9421 Ed25519 Signature Verifier                              |
+--------------------------------------+---------------------------------------+
                                       | Linearizable RPC
                                       v
+------------------------------------------------------------------------------+
|  SentinelConsensusLedger (Cloudflare SQLite-Backed Durable Object)           |
|  - Atomic transactionSync: nullifiers, tap_nonces, passports, daily_quotas,  |
|    kem_keys, & hash-chained transparency_log (SCITT-ACR JSON projection)     |
+------------------------------------------------------------------------------+
```

## Live Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v4/health` | `GET` | Readiness, DO binding, PQC modes, and optional secret flags |
| `/api/v4/zk/prove-cap` | `POST` | Sandbox helper for 12-bit Ristretto255 Pedersen + CDS94 proofs |
| `/api/v4/zk/verify-cap` | `POST` | Blind verifier (`leakedCapBits: 0`), atomic nullifier burn, `ML-DSA-65` receipt |
| `/api/v4/zk/passport/:nullifier` | `GET` | Offline-verifiable JSON Proof Passport |
| `/api/v4/zk/badge/:nullifier.svg` | `GET` | Hardened `image/svg+xml` Trust Badge (`nosniff`, strict CSP) |
| `/api/v4/pqc/attest` & `/verify` | `POST` | Native WebCrypto NIST FIPS 204 `ML-DSA-65` hybrid attestation |
| `/api/v4/pqc/kem-key` & `/sealed-verify` | `GET`/`POST` | Native NIST FIPS 203 `ML-KEM-768` + HKDF-SHA-256 + AES-256-GCM |
| `/api/v4/ledger/head`, `/entry/:i`, `/acr/:i` | `GET` | Linearizable SQLite SCITT transparency log & ACR JSON projection |
| `/api/v4/ledger/seal-verdict` | `POST` | Atomically seals scenario verdict digests onto `transparency_log` |
| `/api/v4/tap/verify` | `POST` | Visa TAP / Web Bot Auth RFC 9421 Ed25519 verifier |
| `/api/v4/mcp` | `POST` | Stateless MCP `2026-07-28` (`server/discover`, `tools/list`, `tools/call`) |
| `/sdk/sentinel-guard.js` | `GET` | Zero-install ES module SDK + `document.modelContext` WebMCP bridge |
| `/.well-known/{agent.json,ucp,mcp/server-cards.json}` | `GET` | Agent, UCP, and MCP Server Card discovery |

## Automated Live Audit

```bash
node scripts/verify-live.mjs https://sentinel-gateway.acrn-vault.workers.dev
```

## Optional Secret Configuration & Scope Boundaries

- **Optional Secrets:** Configure `TREASURY_WALLET` (for live Base USDC settlement addresses in HTTP `402` challenges; otherwise `settlementConfigured: false` / `recipient: "unconfigured"`), `MPP_VERIFIER_URL` (for live `Authorization: Payment` verification; otherwise fails closed `402`), and `MPP_CHALLENGE_SECRET` / `PQC_ATTESTATION_HMAC_SECRET`.
- **SCITT-ACR Format:** `/api/v4/ledger/acr/:leafIndex` serves a deterministic `json-projection` (`format: "json-projection"`, `draft: "draft-romo-scitt-agentic-commerce-receipts-01"`) rather than binary `application/acr+cbor`.
- **Zero-Knowledge Prover:** The web UI defaults to **Local Browser Proving** (`apps/web/src/lib/zkClientProver.ts`) so `secretMaxCap` never leaves the browser tab; `/api/v4/zk/prove-cap` is retained as an explicit server sandbox helper.
- **Core Scenario Demos:** `V4CashRecoveryPanel` runs deterministic synthetic dispute scenarios and seals their verdict digests onto `SENTINEL_LEDGER` via `/api/v4/ledger/seal-verdict`.
