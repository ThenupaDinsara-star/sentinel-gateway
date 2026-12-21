# Sentinel Gateway — Live E2E Playwright Suite (`tests/e2e/`)

Repeatable headless Chromium Playwright and live API verification suite for **Sentinel Gateway `v2.0.0-final`**.

## Run

```bash
BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py
```

## Coverage

- **Live API Probes** (HTTP status, RTT ms, `Server-Timing`):
  - `/health`, `/v1/packs`, `/v1/scan/fmc541` (teaser & full), `/v1/clear/auto`
  - `/v1/agent/run` (JSON + SSE `text/event-stream`) and `/v1/agent/runs/:id/resume` (when MRTR pauses)
  - `/.well-known/agent-card.json` and `POST /a2a` (`SendMessage`)
  - Stateless MCP `2026-07-28`: `server/discover`, missing header (`-32020`), unknown tool error, `ui://sentinel/clearing-receipt`, `tools/call validate_trade_document`, `GET /mcp` (`405`)
  - `/v1/proofs/verify` (valid + 1-byte tamper rejection), `/v1/transparency/checkpoint`
  - `/v1/runs/:id/replay`, `/v1/runs/:id/certificate.html`
  - `/v1/validate` (PASS + fail-closed `C = 0.72` hold), `/v1/approvals?status=PENDING`
  - `/v1/audit`, `/v1/sla/alerts`, `/v1/openapi.json`, `/v1/extract` (bounded 45s timeout)
- **Playwright UI Suite** (zero `force=True` clicks, captures every `pageerror` & `console.error`):
  - All 7 React workspaces at `1440x900`
  - `Ctrl+K` Command Palette, Light/Dark theme switch, EN/AR RTL switch (`dir="rtl"` + `.ltr-pin`)
  - Mobile `390x844` Clearing Desk layout
  - Standalone `/embed?theme=dark&mode=teaser` route
  - Offline evidence certificate verification (`context.set_offline(True)` + inline Web Crypto check)
- **Artifacts:** Saves `docs/demo-proof/v2-*.png` screenshots and `docs/demo-proof/e2e-v2-results.json`.

> Note: `test_live_e2e.py` is the archived Day 4 suite for the legacy single-file HTML interface. Use `test_v2_live.py` for v2.0.0+.
