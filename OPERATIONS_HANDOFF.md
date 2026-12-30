# Sentinel Gateway v6.0.0 — Operations Handoff Runbook

**Effective Window:** Dec 30, 2026 – Jan 28, 2027 (30-Day Autonomous Execution)
**Production Edge:** `https://sentinel-gateway.acrn-vault.workers.dev`
**Baseline Spend:** `$0/mo` mandatory (Cloudflare Workers Free + D1 `sentinel-saas` + Free GitHub Actions)

---

## 1. Daily 60-Second Pulse (D1 Live Metrics)

Run once daily from the repo root (requires authenticated Wrangler session):

```bash
npm run pulse:d1
```

Executes [`scripts/d1-daily-pulse.sql`](scripts/d1-daily-pulse.sql) against remote D1 `sentinel-saas` (`4ae1a224-f096-46b8-ac9e-b8017e1a57cc`) and reports:

1. `stage0_scans` — Public opted-in domains graded (`domain_grades` + CLI/Action events).
2. `stage1_audits` — Completed browser-local `/backtest` aggregate attestations (zero raw CSV/PII).
3. `stage2_dpas` — Accepted Mutual Zero-PII Pilot DPAs (`commercial_contracts` with `dpa_accepted_at`).
4. `loop2_hits` — External referrer hits on `/api/v4/zk/passport/:nullifier` & `/api/v4/ledger/acr/:leafIndex`.
5. `loop5_partners` — Active partners with at least one recorded attribution in `referral_attributions`.
6. `stage3_signed_contracts` / `stage3_collected_verified_mrr_cents` / `stage3_collected_verified_arr_cents` — Executed contracts and strictly verified collected revenue (separate from modeled pipeline).

---

## 2. Autonomous Batch Scanner (Loop 6)

Trigger bulk public-header scans via GitHub Actions (`.github/workflows/batch-readiness-scan.yml`) using `secrets.INGEST_API_KEY`:

1. Open **GitHub → Actions → Batch Readiness Scan → Run workflow**.
2. Select `cohort`: `priority` | `ucp` | `rescan-diff`.
3. Optionally pass comma-separated `domains` (defaults to priority PSP cohort).
4. After completion, verify ingestion on:
   - `https://sentinel-gateway.acrn-vault.workers.dev/index/agentic-readiness`
   - `https://sentinel-gateway.acrn-vault.workers.dev/index/feed.xml`
   - `npm run pulse:d1` (`stage0_scans` increments automatically; opted-out domains are respected globally).

Local dry-run (no `INGEST_API_KEY` required):

```bash
node scripts/batch-scan.mjs
```

---

## 3. Live Health & 22/22 Edge Verification

Confirm all 22 live checks anytime (zero mutations to production contracts):

```bash
npm run verify:live
```

Target: **`22/22` passed** (health, discovery + `/sdk/sentinel-guard.js`, CORS, negative `400/403/413`, 2x double-spend race `[200, 409]`, passport + hardened SVG, SCITT-ACR projection, native `ML-DSA-65` & `ML-KEM-768`, `MCP 2026-07-28` + dual-rail `402`, Visa TAP `401`, UI/SEO/`llms-full.txt`, v6.0.0 parity, Founding 10 API, and unauth batch ingest `401`).

---

## 4. Day-5 Distribution Checklist

| Channel | Source Path | Publish / Submit Command |
| :--- | :--- | :--- |
| **CLI (`npx sentinel-audit`)** | `packages/sentinel-audit/` | `npm publish --workspace=packages/sentinel-audit --access public` |
| **GitHub Action** | `action/action.yml` + `action/check.mjs` | Tag release & enable Marketplace listing in GitHub repo settings (`contents: read`) |
| **Official MCP Registry (feeds Glama)** | `server.json` (`io.github.ThenupaDinsara-star/sentinel-gateway`) | `mcp-publisher publish` (from repo root pointing to `/api/v4/mcp`) |
| **Adapters** | `packages/adapters/` | `openai-agents.mjs`, `langgraph.mjs`, `n8n-node.json` (ready to reference from docs) |

---

## 5. 30-Day Change-Freeze Policy

- **No feature development** during Dec 30, 2026 – Jan 28, 2027.
- **Hotfix criteria:** Only P0 production outages, active security vulnerabilities, or compliance defects.
- **Secret hygiene:** Never commit secrets; keep `TREASURY_WALLET` and `MPP_VERIFIER_URL` unbound until live settlement activation. Rotate `INGEST_API_KEY` immediately via `wrangler secret put INGEST_API_KEY` and GitHub Actions Secrets if ever exposed in logs or screenshots.
- **Legal invariant:** Every binding agreement (`/legal/pilot-dpa`, Founding 10 Addendum) retains the **Adult / Legal Guardian Co-Signature OR Holding Entity Authorized Signatory** block while the founder is under age 18.
- **Polar API pin:** Keep `Polar-Version: 2026-10` pinned ahead of the Jan 11, 2027 `Current -> 2027-01` cutover.
