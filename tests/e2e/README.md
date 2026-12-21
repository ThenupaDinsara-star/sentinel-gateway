# Live E2E Verification Suite

Repeatable headless Chromium (Playwright) + stateless MCP `2026-07-28` verification suite using Python stdlib and preinstalled Playwright (zero npm dependencies, zero `package-lock.json`).

## Run Command

```bash
BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_live_e2e.py
```

Works against local dev servers as well (for example `BASE_URL=http://localhost:8787`).

## Scenarios Covered

1. **Command Center (`/`)**: `#healthBar` reaches `ONLINE`, switches `[data-sample="ucp"]`, `[data-sample="injection"]`, `[data-sample="pint"]`, executes `#runBtn`, verifies `PASS`, and inspects `#tab-trace` (`MOD_01`–`MOD_13`), `#tab-xml` (`<Invoice`), `#tab-manifest` (64-hex SHA-256), and `#tab-redacted`.
2. **Adversarial Arena**: Opens `#arenaWorkspace`, runs all `16` vectors via `#arenaRunBtn`, and verifies executed count, pass rate, latency (> 0 ms), and block/redaction/injection telemetry.
3. **Document Extractor (`POST /v1/extract`)**: Switches to raw text mode, loads sample UAE invoice text, submits `POST /v1/extract`, and verifies an honest `200` extraction OR structured `429`/`503`/`502` error state (never fakes success).
4. **Approval Queue (`GET /v1/approvals`)**: Verifies HTTP `200`, `ok: true`, zero Postgres `42703`/`22P02` errors, switches to the `ALL` filter chip, and captures the live queue state.
5. **Stateless MCP `2026-07-28` (`/mcp`)**: Directly checks `server/discover`, `tools/call validate_trade_document`, missing header rejections (`400`), forbidden `initialize` (`400`), forbidden `Mcp-Session-Id` (`400`), and `GET /mcp` (`405`).

## Outputs

- Screenshots in `docs/demo-proof/`:
  - `01-command-center-pass.png`
  - `02-command-center-xml.png`
  - `03-adversarial-arena.png`
  - `04-document-extractor.png`
  - `05-approval-queue.png`
- Structured JSON report: `docs/demo-proof/e2e-results.json` (zero secrets).

## Notes

- All interactions use real Chromium clicks at `1440x900` (no `force=True`).
- Asserts zero `pageerror` events and zero unexpected `console.error` events. Expected Chromium fetch resource-error logs emitted by `POST /v1/extract` structured `429`/`503`/`502` responses and by the Adversarial Arena's intentional negative `POST /mcp` `400` attack vectors are tracked separately under `expected_upstream_console_messages`.
