# Sentinel Gateway (v4.0.1)

## Connect in 10 Seconds (Zero Install · Remote Edge MCP)

**Live MCP Endpoint (Streamable HTTP):** `https://sentinel-gateway.acrn-vault.workers.dev/api/v4/mcp`  
**Live A2A Agent Card:** `https://sentinel-gateway.acrn-vault.workers.dev/.well-known/agent.json`  
**Live Web App (EN + Arabic RTL):** `https://sentinel-gateway.acrn-vault.workers.dev`

```json
{
  "mcpServers": {
    "sentinel-gateway": {
      "type": "streamable-http",
      "url": "https://sentinel-gateway.acrn-vault.workers.dev/api/v4/mcp"
    }
  }
}
```

```bash
curl -sS -X POST https://sentinel-gateway.acrn-vault.workers.dev/api/v4/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
curl -sS https://sentinel-gateway.acrn-vault.workers.dev/.well-known/agent.json
curl -sS https://sentinel-gateway.acrn-vault.workers.dev/api/v4/policy-packs
```

---

> **Freeze Release (`v3.1.0-final`)**
> - **Live URL:** https://sentinel-gateway.acrn-vault.workers.dev
> - **Tests:** **25/25** Vitest files (**489/489 passing**) · **51/51** live Playwright + Backend Power E2E checks passing
> - **Bundles:** Worker `186.48 KiB` gz (`<= 275 KiB`) · Web JS **`133.08 KiB` gz6** (`89.06 KiB` eager Tab 1; `<= 150 KiB`)
> - **Regulations:** **46 CFR Part 541** (*post-WSC v. FMC Sept 23, 2025 `§ 541.4` advisory-only*) · **UAE Peppol PINT AE v1.0.5** · **ICC UCP 600** (EN & AR RTL parity)
> - **Cryptographic Proof:** Offline **RFC 6962** Merkle inclusion + **RFC 8785** JCS SHA-256 + source-bound **Evidence Graph** (zero PII)
>
> ### Judge Quick-Start (30 Seconds)
> 1. Open https://sentinel-gateway.acrn-vault.workers.dev (`1366x768`, dark or light mode).
> 2. Click **Run Audit** to stream the 5-stage deterministic pipeline and open real `<a href>` Certificate / Proof links and **Proof & Trace** Evidence Graph.
> 3. Toggle **AR** to inspect full RTL mirror, atomic `<Money />` (`USD 24,200`), and `<Ltr>` party-pair ordering.
> 4. Click **+ Audit Real Bundle** (`POST /v1/bundles/audit`) or open **Clearing Desk** (`2`) to inspect cross-doc checks, Dispute Packet (`.eml`/`.html`/`.ics`), and deterministic fallback.
> 5. Verify both signed inbound gates fail closed: `curl -X POST -H "content-type: application/json" -d "{}" https://sentinel-gateway.acrn-vault.workers.dev/v1/ingest/inbound` and `/api/ingest/email` (both return `HTTP 401`).

---

# Sentinel Gateway (`v3.1.0-final`)

Autonomous neuro-symbolic trade-compliance clearinghouse and recovery terminal deployed on **Cloudflare Workers + Static Assets** with a zero-dependency deterministic kernel (`MOD_01`–`MOD_13`), **5 Policy Packs** (`fmc541`, `ucp600`, `pint-ae`, `three-way-match`, `naic-mpci`), multi-document bundle cross-checking, RFC 5322/5545 dispute packets, **RFC 8785 JCS** canonicalization, **RFC 6962 Merkle transparency log**, fail-closed human kill-switch (`C < 0.88`), **stateless MCP `2026-07-28`**, **A2A v1.0**, multimodal Gemini ZDR extraction with deterministic fast-path, zero-dependency TypeScript SDK (`@sentinel/sdk`), drop-in `/embed` widget, and signed email-forwarder adapters.

> **Positioning Disclaimer:** Sentinel Gateway performs automated invoice verification, cryptographic archiving, and factual draft generation only — **NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.**

- **Live Gateway & 7-Workspace Workbench:** https://sentinel-gateway.acrn-vault.workers.dev/
- **Submission & Demo Runbook:** [docs/SUBMISSION_AND_DEMO_RUNBOOK.md](docs/SUBMISSION_AND_DEMO_RUNBOOK.md)
- **Verification Report & Live Proofs:** [docs/VERIFICATION.md](docs/VERIFICATION.md)
- **Release Readiness & Risk Register:** [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md)
- **Launch Runbook:** [docs/LAUNCH_RUNBOOK.md](docs/LAUNCH_RUNBOOK.md)
- **1-Page Go-Live Checklist:** [docs/GO_LIVE_CHECKLIST.md](docs/GO_LIVE_CHECKLIST.md)
- **Engineering Invariants:** [AGENTS.md](AGENTS.md)

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Clients & Integrations"]
    UI["7-Workspace React Workbench<br/>(ES2020 + Tailwind v3.4)"]
    Embed["Drop-In Embed Widget<br/>(/embed.js + /embed)"]
    SDK["@sentinel/sdk<br/>(29 typed ESM methods)"]
    MCP["MCP 2026-07-28 Client<br/>(POST /mcp, stateless)"]
    A2A["A2A v1.0 Peer Agent<br/>(POST /a2a)"]
    Mail["Cloudflare Email Forwarder<br/>(HMAC-SHA256)"]
  end

  subgraph Edge["Cloudflare Worker Edge Gateway (apps/worker)"]
    FW["Edge Security Firewall<br/>(normalize, block injection, redact PII)"]
    KS["Fail-Closed Kill-Switch<br/>(C < 0.88 -> HUMAN_REVIEW_REQUIRED)"]
    ENG["Zero-Dep Deterministic Core<br/>(packages/core: 5 Packs + MOD_01–13)"]
    AG["Autonomous Agent<br/>(SSE + MRTR + Guardrails)"]
    LOG["RFC 8785 JCS + RFC 6962<br/>Merkle Log & Offline Cert"]
  end

  subgraph External["External Services (Zero-Data-Retention)"]
    GEM["Gemini Interactions API<br/>(store: false, thinking_level: minimal)"]
    SB["Supabase Postgres<br/>(14 UUID-tenant RLS tables)"]
    STR["Stripe Checkout & Webhook<br/>(optional paid unlock gate)"]
  end

  UI & Embed & SDK & MCP & A2A & Mail --> FW
  FW --> KS --> ENG
  FW --> AG --> ENG
  ENG --> LOG
  FW -. "/v1/extract" .-> GEM
  KS & ENG -. "apikey-only (sb_secret_*)" .-> SB
  Edge -. "optional" .-> STR
```

## Policy Packs (`GET /v1/packs`)

| Pack ID | Rules | Currency | Regulatory Scope & Notes |
| --- | ---: | --- | --- |
| `fmc541` | 22 | `USD` | **FMC 46 CFR Part 541** Demurrage & Detention billing (`§ 541.6(a)–(e)`, `§ 541.7`/`§ 541.8` 30-day clocks). **Post-vacatur note:** Following *World Shipping Council v. FMC* (Sept 23, 2025), `§ 541.4` motor-carrier/billed-party privity findings emit as `ADVISORY` (`voidable: false`) only — never voiding invoices under the vacated section. |
| `ucp600` | 13 | `USD` | ICC **UCP 600 / ISBP 821** documentary credit bundles (`MT700` vs BoL, Commercial Invoice, Insurance). |
| `pint-ae` | 7 | `AED` | UAE **Peppol PINT AE v1.0.5** e-invoicing (`MOD_01`–`MOD_13`, UBL 2.1 XML compiler, `+04:00` UAE issueTime). |
| `three-way-match` | 7 | `USD` | Freight RateCon / BoL / Invoice & retail 1P POD shortage/duplicate detection. |
| `naic-mpci` | 4 | `AED` | NAIC MPCI customs & filing compliance rules. |

## 7-Workspace React Workbench (`apps/web/`)

Built with **Vite 5 + React 18 + TypeScript + Tailwind CSS v3.4** (`build.target: "es2020"`, hex/rgba tokens only, Obsidian Carbon dark default + Editorial Slate Light, EN/AR RTL toggle with `.ltr-pin` isolation, `Ctrl+K`/`Cmd+K` Command Palette, zero emojis, zero purple/violet hex):

1. **Agent Mission Control** — Autonomous SSE reasoning timeline, 5 scenario presets, step latency breakdown, inline MRTR resume.
2. **FMC 541 & Clearing Desk** — 5-pack switcher + Auto-Detect Corridor (`/v1/clear/auto`), Teaser/Full ROI view, `§ 541.6(a)–(e)` matrix, `§ 541.7`/`§ 541.8` clocks, `C < 0.88` slider, counter-verification, rebuttal matrix drawer, offline `.html` certificate download.
3. **Vision Evidence Extractor** — Live `POST /v1/extract` (`gemini-helium` → `gemini-3.5-flash-lite`, `store: false`), interactive SVG 6-tuple bounding boxes (`0–1000`), ZDR telemetry strip.
4. **Batch, Patterns & Policy IR** — Up to 50-doc batch runner (`/v1/batch`), `/v1/patterns`, Policy IR compiler (`/v1/packs/compile`), email ingest preview, replay diff.
5. **Merkle Transparency** — RFC 6962 inclusion & consistency verifier (`/v1/proofs/verify`, `/v1/transparency/checkpoint`), 1-byte tamper test.
6. **HITL, Arena & Protocol Lab** — Live Approval Queue (`/v1/approvals`), 8-probe Red-Team Arena, Stateless MCP `2026-07-28` Playground (incl. `-32020`/`-32022` & `ui://sentinel/clearing-receipt`), A2A v1.0 Inspector.
7. **Audit Ledger, SLA & Docs** — Live SLA countdown board (`/v1/sla/alerts`), verified Benchmark & Agent Eval scorecards, paginated `/v1/audit`, `/v1/webhooks` CRUD, OpenAPI 3.1 snippets.

## Verified `v2.0.0-final` Metrics

| Gate | Result | Details |
| --- | --- | --- |
| Vitest Suite (serial files) | **PASS — 429 / 429** | 16 test files (`7.61s`), incl. core fuzz (510 randomized cases) |
| Golden Multi-Pack Benchmark | **PASS — 85 / 85** | 100% synthetic corpus (`p50 = 0.023 ms`, `p95 = 0.064 ms`, 400 samples) |
| Deterministic Agent Trajectory Evals | **PASS — 24 / 24** | 0 LLM calls (`docs/AGENT_EVALS.json`) |
| Production Chaos Drill (`prod-drill.ts`) | **PASS — 10 / 10** | Timeout, 429 burst, 503 failover, `C < 0.88`, injection, cross-tenant, tamper, MCP `-32020`, idempotency, unbound DB |
| Live E2E Suite (`test_v2_live.py`) | **42 / 44 PASS** | 0 `pageerror`, 0 `console.error`; live Supabase `human_approvals` round-trip **PASS**; `POST /v1/extract` **HTTP 200 (`gemini-helium`, 5.68s)**. 2 checks failed due to isolate-local `runsById` returning `404` on cross-isolate `GET /v1/runs/:id/certificate.html` (see [docs/VERIFICATION.md](docs/VERIFICATION.md)) |
| Worker Bundle Gzip | **133.50 KiB** | `index.js`: 588,587 B raw / 136,706 B gzip (`wrangler`: 133.88 KiB) — **limit ≤ 275 KiB** |
| Web JS Combined Gzip | **88.45 KiB** | `assets/*.js`: 312,344 B raw / 90,576 B gzip — **limit ≤ 150 KiB** |

## Distribution Surfaces

- **SDK:** [`packages/sdk/`](packages/sdk/) (`@sentinel/sdk` — zero deps, 29 methods + `SentinelApiError`, SSE `streamAgent()` generator).
- **Embed Widget:** `<script src="https://sentinel-gateway.acrn-vault.workers.dev/embed.js" data-target="#sentinel-scanner" data-theme="dark" data-mode="teaser"></script>` mounting sandboxed `/embed`.
- **Email Forwarder Template:** [`templates/email-forwarder/`](templates/email-forwarder/) — Cloudflare Email Routing Worker signing raw JSON with Web Crypto HMAC-SHA256 (`X-Ingest-Signature: sha256=<hex>`).
- **Synthetic Pilot Samples:** [`docs/pilot-samples/`](docs/pilot-samples/) — 5 PII-safe JSON test payloads (`"synthetic": true`).

## Quickstart

This repository intentionally omits `package-lock.json` (see [AGENTS.md](AGENTS.md)). Install with `--no-package-lock`.

```bash
npm install --no-package-lock
npm test -- --no-file-parallelism
npx --yes tsx scripts/run-benchmark-v2.ts
npx --yes tsx scripts/run-agent-evals.ts
npx --yes tsx scripts/prod-drill.ts
npm run build:web
npx --prefix apps/worker wrangler deploy --dry-run --cwd apps/worker
BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py
```

See [docs/VERIFICATION.md](docs/VERIFICATION.md) for full reproducible `curl` recipes, live latency/header tables, and screenshot proofs.
