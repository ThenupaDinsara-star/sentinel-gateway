# Sentinel Gateway `v4.0.0-rc1` — Submission & Demo Runbook (Rollback: `v3.1.0-final`)

## v4.0 2-Minute Autonomous Cash-Recovery Demo Path (Zero Login)
1. **Engine 1 — Retail 1P Deductions:** Open `/` and click **Amazon Line-Item Shortage (\$18,450)** -> observe CaMeL quarantine `CLEAN (0)`, ReAct trace steps, `RECOVERABLE_HIGH_CONFIDENCE`, and `HALTED_APPROVAL` Exact-Effect Token. Click **Walmart OTIF 3% Fine (\$12,900)** to verify prepaid `90%` On-Time / `95%` In-Full recovery.
2. **Engine 2 — Agentic Mandate Dispute:** Click **Visa 4.1.23 Mandate Dispute (\$2,400)** -> verify `DEFENSIBLE_WITH_MANDATE_PROOF` and VAMP ratio guard.
3. **Adversarial Defense:** Click **Adversarial Prompt-Injection Payload** -> confirm CaMeL strips hidden HTML/CSS, zero-width chars, and injection tokens (`BLOCKED`).
4. **1-Byte Drift Kill Switch (`403`):** Click **Test 1-Byte Parameter Drift (403)** -> verify HTTP `403` aborts state transition to `SEALED`. Then click **Approve & Seal** -> `SEALED` and download JSON/CSV/`.html`/`.eml`/`.ics`.
5. **Free Forever `/verify/:id` Tamper Check:** Click **Verify Clean Proof** (`VERIFIED`), then **Simulate 1-Byte Tamper** (`TAMPER DETECTED — FAILED`).
6. **Toll-Gate & Self-Serve Key:** After 3 free unauthenticated audits, `/api/v4/recover` returns HTTP `402`. Click **Generate API Key** (`sg_live_...`) for \$0-upfront / 20% contingency onboarding, and click `/.well-known/agent.json` to inspect the 5 priced MCP tools (`\$0` discovery & verify, `\$15` audit, `\$49` dossier or `\$0` under contingency).

## Rollback to Frozen `v3.1.0-final` Baseline
Tag `v3.1.0-final` (`84427c5`) and `origin/main` are untouched:
```bash
git checkout v3.1.0-final
```

---

## Previous Baseline: Sentinel Gateway `v3.1.0-final` — Submission & Demo Runbook

**Production URL:** https://sentinel-gateway.acrn-vault.workers.dev/  
**Positioning Disclaimer:** *Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.*

---

## (a) 2-Minute Live Demo Click-Path

| Time | Action | What Judges See |
| --- | --- | --- |
| `0:00–0:20` | Open https://sentinel-gateway.acrn-vault.workers.dev/ (`1366x768`, Dark Mode) | Spacious **Clearing Terminal** (`>= 800px` centered Overview card, `USD 24,200` hero figure, `51 / 30d` statutory window bar, `§ 541.4` clearly labeled **Advisory** post-*WSC v. FMC* Sept 23, 2025). |
| `0:20–0:45` | Click **`Run Audit`** | Live 5-stage SSE conduit (`Sanitize -> Extract -> Rules -> Counter-Verify -> Merkle Seal`) completes with per-stage millisecond telemetry, emits **`VOIDABLE — USD 24,200`** with `6` factual findings, and renders real `<a href>` links for **Download Certificate (.html)** and **Open Proof Link**. |
| `0:45–1:05` | Click **`Proof & Trace`** tab | Source-bound **Evidence Graph**, RFC 8785 canonical hash, RFC 6962 Merkle root, and collapsible raw SSE trace. |
| `1:05–1:25` | Toggle **`AR`** (top bar) and **Light** icon | Full RTL mirror (navigation rail moves to the right), fluent Arabic labels, atomic `<Money />` (`USD 24,200`, never `24,200 US$`), atomic `<Ltr>` legal entity names and statutory codes, WCAG AA contrast across Light & Dark. |
| `1:25–1:45` | Open **`Switch Case`** -> **`+ Audit Real Bundle`** (or press `2` for **Clearing Desk**) | Upload/paste 1–5 documents (D&D invoice + BoL/arrival notice) -> `POST /v1/bundles/audit` flags cross-doc contradictions and ISO 6346 check-digit defects, opens **Dispute Packet Drawer** (`.eml` draft with `X-Unsent: 1`, print HTML dossier, RFC 5545 `.ics` deadline export). |
| `1:45–2:00` | Press `4` (**Cases, Batch & IR**) or `7` (**Audit & Docs**) | Separate honest `USD` / `AED` recovery totals (zero silent FX blending), SLA countdown strip (`UAE MoF Phase 2 ASP Appointment Deadline`), zero-PII Audit Ledger, Inbound Auto-Audit setup (`POST /v1/ingest/inbound` + Resend `/api/ingest/email`), and collapsible Verification Suite (`85 / 85` reconciled benchmark). |

### Zero-Wi-Fi / LLM-Throttle Fallback Plan
1. **Upstream Gemini `503` / `429` / timeout:** Click **`Run Deterministic Rules Only`** directly inside the Verdict panel — calls live `POST /v1/validate` (zero LLM dependency, deterministic rules + fail-closed `C < 0.88` kill-switch).
2. **Structured fast-path extraction:** Paste clean JSON, CSV, UBL/XML, or `key: value` text into `POST /v1/extract` — returns `extraction_mode: "deterministic_fast_path"` in `< 1.5s` with **0 LLM calls**.
3. **Zero Wi-Fi offline proof:** Open a previously downloaded `certificate.html` locally in any browser — renders completely offline (`set_offline(True)` verified, `0` network calls, `0` console errors).
4. **Backup visual evidence:** All `12` live screenshots live in `docs/demo-proof/v3-*.png`.

---

## (b) 6-Minute Pitch Claim-to-Evidence Table

| Claim | Concrete Evidence | Where to Verify |
| --- | --- | --- |
| Zero-dependency deterministic statutory core (`MOD_01`–`MOD_13`, 5 policy packs) | `packages/core/` has zero runtime dependencies; `85 / 85` golden benchmark fixtures reconciled; `25 / 25` Vitest files (**489 / 489 tests**) passing | `GET /v1/packs`, `npm test -- --no-file-parallelism`, `docs/BENCHMARK.md` |
| Post-vacatur FMC regulatory honesty (`WSC v. FMC`, Sept 23, 2025) | `§ 541.4` motor-carrier/billed-party privity emits **`ADVISORY`** (`voidable: false`) only — never voids under vacated section | Tab 1 **Check Readiness**, `POST /v1/scan/fmc541`, `packages/core/src/regulatory.test.ts` |
| Fail-closed human kill-switch (`C < 0.88`) | Returns `HUMAN_REVIEW_REQUIRED`, `kill_switch_triggered: true`, `ubl_xml: null`, logs redacted payload to `human_approvals` | `POST /v1/validate` (`C = 0.42`), Tab 6 Approvals Queue, `apps/worker/src/index.test.ts` |
| Fast-path extraction & honest LLM fallback telemetry | Structured text returns `deterministic_fast_path` (`0` LLM calls, `< 1.5s`); unstructured LLM call exposes `model_used`, `fallback_triggered`, `fallback_reason`, `primary_http_status`, `stage_ms`, `Server-Timing` | `POST /v1/extract`, Tab 3 **Vision Extractor** |
| Multi-document cross-check & ISO 6346 / SCAC / TRN / IBAN MOD-97 | 1–5 doc reconciliation detects container check-digit failures, conflicting BoLs/ports/totals, and missing companion docs | `POST /v1/bundles/audit`, `packages/core/src/__tests__/referenceValidators.test.ts` |
| Audit-to-recovery dispute dossier (`.html`, CRLF-safe `.eml`, `.ics`) | `X-Unsent: 1` RFC 5322 draft strips injected `\r\nBcc:`; HTML dossier uses `CSP: default-src 'none'`; valid RFC 5545 `VCALENDAR` export | `POST /v1/cases/:id/dispute-packet`, `GET /v1/cases/:id/deadline.ics` |
| Cross-isolate durability & cryptographic proof | RFC 8785 JCS + RFC 6962 Merkle proofs (`0x00`/`0x01` domain separation), offline `certificate.html`, `/verify/:id`, `/r/:token`, Evidence Graph | Tab 5 **Merkle Proofs**, Tab 1 **Proof & Trace**, `apps/worker/src/__tests__/cross-isolate-persistence.test.ts` |
| Dual signed inbound auto-audit gates | `POST /v1/ingest/inbound` (HMAC-SHA256 / tenant API key) & `POST /api/ingest/email` (Resend Svix) both fail closed with `HTTP 401` | `tests/e2e/test_v3_live.py`, `apps/worker/src/resendIngest.ts` |
| Stateless MCP `2026-07-28` & A2A v1.0 | `GET`/`DELETE /mcp` return `405`, sessions rejected `400`, missing headers return `-32020`/`-32022`, `ui://sentinel/clearing-receipt` served; A2A `ListTasks` enforces UUID `tenant_id` | `POST /mcp`, `POST /a2a`, `GET /.well-known/agent-card.json` |
| Edge security & bundle discipline | Zero secrets in served HTML/JS/`embed.js`, `sb_secret_` strictly in `apikey` header only, malformed IDs return `400`/`404` (never `22P02`/`500`), Web JS gzip well under `150 KiB`, Worker gzip well under `275 KiB` | `apps/worker/wrangler.jsonc`, `tests/e2e/test_v3_live.py`, `docs/VERIFICATION.md` |

---

## (c) Day-1 Real Ocean D&D PDF Checklist

1. **Gather 1–5 companion documents** per shipment: Demurrage/Detention invoice PDF, Bill of Lading (BoL), Arrival Notice / Notice of Availability, Delivery Order / Gate-Out receipt, and any carrier tariff exception memo.
2. **Verify PII & ZDR posture before upload:** Gemini Interactions API runs with `"store": false` (Zero Data Retention), and Edge Firewall redacts UAE IBANs/TRNs prior to logging to `human_approvals`. Do not upload unrelated customer lists or banking passwords.
3. **Upload via `+ Audit Real Bundle` (or Tab 2 Clearing Desk / `POST /v1/bundles/audit`).** If extraction confidence drops below `0.88`, Sentinel **fails closed** to `HUMAN_REVIEW_REQUIRED` — manually verify the flagged bounding-box fields before approving.
4. **Review deterministic statutory output:**
   - Check **`46 CFR § 541.6(a)–(e)`** mandatory elements (dates, container/BoL, itemized rates, carrier contact, compliance certifications).
   - Check **`§ 541.7` 30-day issuance clock** (last charge date -> invoice date) and **`§ 541.8` dispute deadline** (export `deadline.ics` to calendar).
   - Treat **`§ 541.4` findings as `ADVISORY` only** following *World Shipping Council v. FMC* (Sept 23, 2025).
5. **Confirm cross-document checks:** ISO 6346 container check digit, SCAC code, BoL number, POL/POD, currency, and total alignment across all submitted docs.
6. **Generate Dispute Packet (`.eml` + print `.html` + `.ics`):** Review every factual statement with qualified counsel or licensed customs/logistics staff before sending — Sentinel generates **factual verification drafts only**, not legal advice.
7. **Track outcome in Tab 4 (`Cases, Batch & IR`):** Move case status `audited -> packet_ready -> disputed -> waived | rejected | settled` (recording actual `recovered_amount` per currency — never blending USD and AED).

---

## (d) Rollback Command & Post-Deploy Health Checks

### Single-Command Cloudflare Worker Rollback
```bash
# Run from apps/worker/ — lists recent deployments and rolls back immediately
npx wrangler rollback
```

### Mandatory Post-Deploy / Post-Rollback Health Checks
```bash
BASE="https://sentinel-gateway.acrn-vault.workers.dev"

# 1. Edge gateway health + Worker security headers
curl -sS -D - "$BASE/health"

# 2. Policy packs catalog (expect 5 packs, HTTP 200)
curl -sS "$BASE/v1/packs" | jq '.packs | map(.id)'

# 3. Signed inbound auth gates (BOTH MUST return HTTP 401)
curl -sS -o /dev/null -w "inbound=%{http_code}\n" -X POST -H "content-type: application/json" -d '{}' "$BASE/v1/ingest/inbound"
curl -sS -o /dev/null -w "resend=%{http_code}\n"  -X POST -H "content-type: application/json" -d '{}' "$BASE/api/ingest/email"

# 4. Malformed UUID guard (MUST return 404, never 500 / 22P02)
curl -sS -o /dev/null -w "bad_uuid=%{http_code}\n" "$BASE/v1/cases/not-a-uuid"

# 5. Live Playwright verification suite (tags QA cases qa_smoke)
python3 tests/e2e/test_v3_live.py
```
