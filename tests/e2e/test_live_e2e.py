#!/usr/bin/env python3
"""Repeatable headless Chromium Playwright + stateless MCP E2E suite for Sentinel Gateway.

Usage:
    BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_live_e2e.py

Covers:
    (a) Command Center (/) — live /health, sample switching, validation PASS, Trace/XML/Manifest/Redacted tabs
    (b) Adversarial Arena — executes all 16 live vectors, verifies pass/block & latency telemetry
    (c) Document Extractor (POST /v1/extract) — raw text sample, verifies honest 200 or structured 429/503/502
    (d) Approval Queue (GET /v1/approvals) — HTTP 200, zero 42703/22P02 errors, ALL filter chip
    (e) Stateless MCP 2026-07-28 (/mcp) — discover, validate_trade_document, header rejections, GET 405
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, Response, sync_playwright

DEFAULT_PROD_URL = "https://sentinel-gateway.acrn-vault.workers.dev"
BASE_URL = os.environ.get("BASE_URL", DEFAULT_PROD_URL).rstrip("/")
REPO_ROOT = Path(__file__).resolve().parents[2]
PROOF_DIR = REPO_ROOT / "docs" / "demo-proof"
RESULTS_PATH = PROOF_DIR / "e2e-results.json"

HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
USER_AGENT = "SentinelGateway-E2E/1.0 (Playwright)"

VALID_PINT_AE_DOC: dict[str, Any] = {
    "docType": "PINT_AE_INVOICE",
    "invoiceNumber": "INV-E2E-MCP-2026-0001",
    "issueDate": "2026-12-21",
    "dueDate": "2027-01-20",
    "typeCode": "380",
    "btae02Flag": "00000000",
    "currency": "AED",
    "sellerName": "Sentinel Trading LLC",
    "sellerTrn15": "100123456789012",
    "buyerName": "Emirates Logistics PJSC",
    "lines": [
        {
            "description": "Stateless MCP Compliance Check",
            "quantity": 2,
            "unitPrice": 500,
            "lineTotal": 1000,
            "vatRate": 5,
            "vatCategory": "S",
        }
    ],
    "netTotal": 1000,
    "vatTotal": 50,
    "grossTotal": 1050,
    "monthlyVolume": 120,
}


class SuiteRecorder:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url
        self.started_at = datetime.now(timezone.utc).isoformat()
        self.checks: list[dict[str, Any]] = []
        self.http_statuses: dict[str, Any] = {}
        self.extract_outcome: dict[str, Any] = {}
        self.approvals_summary: dict[str, Any] = {}
        self.arena_summary: dict[str, Any] = {}
        self.console_errors: list[str] = []
        self.expected_upstream_console_messages: list[str] = []
        self.page_errors: list[str] = []
        self.screenshots: list[dict[str, Any]] = []
        self.raw_console_errors: list[dict[str, str]] = []
        self.allowed_upstream_statuses: set[int] = set()
        self.arena_mcp_400_expected: bool = False

    def record(self, name: str, passed: bool, detail: str = "", status: int | None = None) -> None:
        entry: dict[str, Any] = {"name": name, "passed": bool(passed), "detail": detail}
        if status is not None:
            entry["http_status"] = status
        self.checks.append(entry)
        tag = "PASS" if passed else "FAIL"
        suffix = f" [HTTP {status}]" if status is not None else ""
        msg = f"  [{tag}] {name}{suffix}"
        if detail:
            msg += f" — {detail}"
        print(msg, flush=True)

    def screenshot(self, page: Page, filename: str, full_page: bool = False) -> Path:
        PROOF_DIR.mkdir(parents=True, exist_ok=True)
        path = PROOF_DIR / filename
        page.screenshot(path=str(path), full_page=full_page)
        size = path.stat().st_size
        self.screenshots.append(
            {
                "file": str(path.relative_to(REPO_ROOT)),
                "filename": filename,
                "bytes": size,
            }
        )
        print(f"  [SHOT] {filename} ({size} bytes)", flush=True)
        return path

    def finalize_console_events(self) -> None:
        """Separate JS/runtime console errors from explicitly-expected network logs.

        Only two categories are exempted (and still recorded transparently):
        1. Expected Chromium fetch logs for POST /v1/extract when it returned a verified
           structured 429/503/502 upstream response.
        2. Expected Chromium fetch logs for POST /mcp returning HTTP 400 during the
           Adversarial Arena's intentional negative MCP protocol attack vectors.
        """
        for item in self.raw_console_errors:
            text = item.get("text", "")
            url = item.get("url", "")
            is_expected_extract_net_err = (
                bool(self.allowed_upstream_statuses)
                and (
                    ("status of 429" in text and 429 in self.allowed_upstream_statuses)
                    or ("status of 503" in text and 503 in self.allowed_upstream_statuses)
                    or ("status of 502" in text and 502 in self.allowed_upstream_statuses)
                )
                and ("/v1/extract" in url or url == "" or "Failed to load resource" in text)
            )
            is_expected_arena_mcp_400 = (
                self.arena_mcp_400_expected
                and "status of 400" in text
                and url.rstrip("/").endswith("/mcp")
                and "Failed to load resource" in text
            )
            if is_expected_extract_net_err:
                self.expected_upstream_console_messages.append(
                    f"[expected /v1/extract upstream] {text} ({url})" if url else text
                )
            elif is_expected_arena_mcp_400:
                self.expected_upstream_console_messages.append(
                    f"[expected arena negative /mcp 400] {text} ({url})"
                )
            else:
                self.console_errors.append(f"{text} ({url})" if url else text)

    def write_results(self) -> dict[str, Any]:
        passed_count = sum(1 for c in self.checks if c["passed"])
        failed_count = sum(1 for c in self.checks if not c["passed"])
        payload: dict[str, Any] = {
            "base_url": self.base_url,
            "started_at": self.started_at,
            "finished_at": datetime.now(timezone.utc).isoformat(),
            "summary": {
                "total": len(self.checks),
                "passed": passed_count,
                "failed": failed_count,
                "console_errors": len(self.console_errors),
                "expected_upstream_console_messages": len(self.expected_upstream_console_messages),
                "page_errors": len(self.page_errors),
                "all_ok": failed_count == 0 and len(self.console_errors) == 0 and len(self.page_errors) == 0,
            },
            "http_statuses": self.http_statuses,
            "arena_summary": self.arena_summary,
            "extract_outcome": self.extract_outcome,
            "approvals_summary": self.approvals_summary,
            "checks": self.checks,
            "console_errors": self.console_errors,
            "expected_upstream_console_messages": self.expected_upstream_console_messages,
            "page_errors": self.page_errors,
            "screenshots": self.screenshots,
        }
        PROOF_DIR.mkdir(parents=True, exist_ok=True)
        RESULTS_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        return payload


def http_json(
    method: str,
    url: str,
    body: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 20.0,
) -> tuple[int, dict[str, str], str, Any]:
    req_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    data: bytes | None = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                parsed = None
            return resp.status, resp_headers, raw, parsed
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        resp_headers = {k.lower(): v for k, v in err.headers.items()}
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = None
        return err.code, resp_headers, raw, parsed


def parse_first_int(text: str) -> int:
    match = re.search(r"\d+", text.replace(",", ""))
    return int(match.group(0)) if match else 0


def parse_first_float(text: str) -> float:
    match = re.search(r"\d+(?:\.\d+)?", text.replace(",", ""))
    return float(match.group(0)) if match else 0.0


def run_command_center(page: Page, rec: SuiteRecorder) -> None:
    print("\n[A] Command Center (/)", flush=True)
    health_resp_box: list[int] = []

    def on_health(resp: Response) -> bool:
        return "/health" in resp.url and resp.request.method == "GET"

    with page.expect_response(on_health, timeout=20000) as h_info:
        page.goto(f"{BASE_URL}/", wait_until="domcontentloaded", timeout=30000)
    health_resp = h_info.value
    health_resp_box.append(health_resp.status)
    rec.http_statuses["GET /health"] = health_resp.status

    if BASE_URL != DEFAULT_PROD_URL:
        page.locator("#endpointInput").fill(BASE_URL)
        with page.expect_response(on_health, timeout=20000) as ping_info:
            page.locator("#pingBtn").click()
        rec.http_statuses["GET /health (target)"] = ping_info.value.status

    page.wait_for_function(
        "() => document.querySelector('#healthBar')?.getAttribute('data-state') === 'online'",
        timeout=20000,
    )
    health_state = page.locator("#healthBar").get_attribute("data-state") or ""
    health_text = page.locator("#healthStatusText").inner_text().strip()
    rec.record(
        "command_center.health_online",
        health_state == "online" and "ONLINE" in health_text.upper(),
        f"data-state={health_state}, text={health_text}",
        status=rec.http_statuses.get("GET /health (target)", health_resp_box[0]),
    )

    # Verify all 3 sample buttons switch active state via real clicks.
    sample_states: dict[str, bool] = {}
    for sample_key in ("ucp", "injection", "pint"):
        btn = page.locator(f'[data-sample="{sample_key}"]')
        btn.click()
        page.wait_for_function(
            f"() => document.querySelector('[data-sample=\"{sample_key}\"]')?.classList.contains('active') === true",
            timeout=10000,
        )
        cls = btn.get_attribute("class") or ""
        sample_states[sample_key] = "active" in cls.split()
    rec.record(
        "command_center.sample_switching",
        all(sample_states.values()),
        f"active states={sample_states}",
    )

    # Wait briefly for any auto-run triggered by switching back to pint to settle, then click #runBtn explicitly.
    page.wait_for_function("() => !document.querySelector('#runBtn')?.disabled", timeout=20000)
    with page.expect_response(
        lambda r: "/v1/validate" in r.url and r.request.method == "POST",
        timeout=25000,
    ) as val_info:
        page.locator("#runBtn").click()
    val_status_code = val_info.value.status
    rec.http_statuses["POST /v1/validate"] = val_status_code

    page.wait_for_function(
        "() => document.querySelector('#verdictCard')?.getAttribute('data-status') === 'PASS'",
        timeout=20000,
    )
    verdict_text = page.locator("#verdictStatus").inner_text().strip()
    rec.record(
        "command_center.validate_pass",
        val_status_code == 200 and verdict_text == "PASS",
        f"verdict={verdict_text}",
        status=val_status_code,
    )

    # Tab: Trace (MOD_01–MOD_13)
    page.locator("#tab-trace").click()
    page.wait_for_selector("#panel-trace.active", state="visible", timeout=10000)
    trace_text = page.locator("#traceList").inner_text()
    missing_mods = [f"MOD_{i:02d}" for i in range(1, 14) if f"MOD_{i:02d}" not in trace_text]
    rec.record(
        "command_center.tab_trace_mod01_13",
        len(missing_mods) == 0,
        "MOD_01..MOD_13 visible" if not missing_mods else f"missing={missing_mods}",
    )
    rec.screenshot(page, "01-command-center-pass.png")

    # Tab: XML (<Invoice)
    page.locator("#tab-xml").click()
    page.wait_for_selector("#panel-xml.active", state="visible", timeout=10000)
    xml_visible = page.locator("#xmlViewer").is_visible()
    xml_text = page.locator("#xmlViewer").inner_text() if xml_visible else ""
    rec.record(
        "command_center.tab_xml_invoice",
        xml_visible and "<Invoice" in xml_text,
        f"xml_len={len(xml_text)}, contains_<Invoice={'<Invoice' in xml_text}",
    )
    rec.screenshot(page, "02-command-center-xml.png")

    # Tab: Manifest (64-hex SHA-256)
    page.locator("#tab-manifest").click()
    page.wait_for_selector("#panel-manifest.active", state="visible", timeout=10000)
    manifest_visible = page.locator("#manifestContent").is_visible()
    manifest_hash = page.locator("#manifestHashValue").inner_text().strip()
    rec.record(
        "command_center.tab_manifest_sha256",
        manifest_visible and bool(HEX64_RE.match(manifest_hash)),
        f"sha256={manifest_hash[:16]}... (len={len(manifest_hash)})",
    )

    # Tab: Redacted
    page.locator("#tab-redacted").click()
    page.wait_for_selector("#panel-redacted.active", state="visible", timeout=10000)
    redacted_visible = page.locator("#redactedContent").is_visible()
    redacted_json = page.locator("#redactedJsonPre").inner_text().strip()
    rec.record(
        "command_center.tab_redacted",
        redacted_visible and len(redacted_json) > 10,
        f"redacted_json_len={len(redacted_json)}",
    )


def run_adversarial_arena(page: Page, rec: SuiteRecorder) -> None:
    print("\n[B] Adversarial Arena", flush=True)
    page.locator("#modeArenaBtn").click()
    page.wait_for_selector("#arenaWorkspace", state="visible", timeout=10000)
    rec.record("arena.workspace_visible", page.locator("#arenaWorkspace").is_visible(), "#arenaWorkspace visible")

    rec.arena_mcp_400_expected = True
    page.locator("#arenaRunBtn").click()
    page.wait_for_function(
        """() => {
            const right = document.querySelector('#arenaProgressRight')?.textContent || '';
            const btn = document.querySelector('#arenaRunBtn');
            return right.startsWith('16 / 16') && btn && !btn.disabled;
        }""",
        timeout=60000,
    )

    executed_text = page.locator("#arenaKpiExecuted").inner_text().strip()
    pass_rate_text = page.locator("#arenaKpiPassRate").inner_text().strip()
    latency_text = page.locator("#arenaKpiLatency").inner_text().strip()
    redactions_text = page.locator("#arenaKpiRedactions").inner_text().strip()
    injections_text = page.locator("#arenaKpiInjections").inner_text().strip()
    blocks_text = page.locator("#arenaKpiBlocks").inner_text().strip()
    row_count = page.locator("#arenaTableBody tr").count()

    executed_n = parse_first_int(executed_text)
    latency_ms = parse_first_float(latency_text)
    pass_pct = parse_first_float(pass_rate_text)
    redactions_n = parse_first_int(redactions_text)
    injections_n = parse_first_int(injections_text)
    blocks_n = parse_first_int(blocks_text)

    rec.arena_summary = {
        "executed": executed_text,
        "pass_rate": pass_rate_text,
        "latency": latency_text,
        "redactions": redactions_n,
        "injections": injections_n,
        "blocks": blocks_n,
        "table_rows": row_count,
    }
    rec.record(
        "arena.16_vectors_completed",
        executed_n == 16 and row_count == 16,
        f"executed={executed_text}, table_rows={row_count}",
    )
    rec.record(
        "arena.telemetry_populated",
        pass_rate_text != "—" and latency_text != "—" and latency_ms > 0 and pass_pct > 0 and (blocks_n + redactions_n + injections_n) > 0,
        f"pass_rate={pass_rate_text}, latency={latency_text}, blocks={blocks_n}, redactions={redactions_n}, injections={injections_n}",
    )
    rec.screenshot(page, "03-adversarial-arena.png")


def run_document_extractor(page: Page, rec: SuiteRecorder) -> None:
    print("\n[C] Document Extractor (POST /v1/extract)", flush=True)
    page.locator("#modeExtractBtn").click()
    page.wait_for_selector("#extractWorkspace", state="visible", timeout=10000)
    page.locator("#extractModeTextBtn").click()
    page.wait_for_selector("#extractTextPanel", state="visible", timeout=10000)
    page.locator("#extractLoadSampleBtn").click()
    sample_val = page.locator("#extractRawTextInput").input_value().strip()
    rec.record(
        "extractor.sample_text_loaded",
        len(sample_val) > 20,
        f"raw_text_len={len(sample_val)}",
    )

    with page.expect_response(
        lambda r: "/v1/extract" in r.url and r.request.method == "POST",
        timeout=90000,
    ) as ext_info:
        page.locator("#extractRunBtn").click()
    ext_resp = ext_info.value
    status_code = ext_resp.status
    rec.http_statuses["POST /v1/extract"] = status_code

    try:
        ext_body = ext_resp.json()
    except Exception:
        ext_body = None

    # Wait for UI button to return to ready state after rendering outcome.
    page.wait_for_function("() => !document.querySelector('#extractRunBtn')?.disabled", timeout=15000)

    verdict_status = page.locator("#extractVerdictStatus").inner_text().strip()
    model_badge = page.locator("#extractModelBadge").inner_text().strip()
    fallback_visible = page.locator("#extractFallbackBadge").is_visible()
    error_box_visible = page.locator("#extractErrorBox").is_visible()
    error_pill = page.locator("#extractErrorCodePill").inner_text().strip() if error_box_visible else ""
    error_msg = page.locator("#extractErrorMessage").inner_text().strip() if error_box_visible else ""

    if status_code == 200 and isinstance(ext_body, dict):
        model_used = ext_body.get("model_used")
        fallback_triggered = ext_body.get("fallback_triggered")
        tuples_n = len(ext_body.get("extracted_tuples") or [])
        ok = (
            not error_box_visible
            and verdict_status in {"PASS", "FAIL", "HUMAN_REVIEW_REQUIRED"}
            and bool(model_used)
            and "MODEL:" in model_badge
            and "—" not in model_badge
        )
        rec.extract_outcome = {
            "http_status": 200,
            "mode": "live_extraction",
            "verdict": verdict_status,
            "model_used": model_used,
            "fallback_triggered": fallback_triggered,
            "tuples_count": tuples_n,
            "min_confidence": ext_body.get("min_confidence"),
        }
        rec.record(
            "extractor.honest_outcome",
            ok,
            f"verdict={verdict_status}, model_used={model_used}, fallback={fallback_triggered}, tuples={tuples_n}",
            status=200,
        )
    elif status_code in {429, 503, 502} and isinstance(ext_body, dict):
        # Record expected upstream error status so Chromium's fetch resource error log is classified cleanly.
        rec.allowed_upstream_statuses.add(status_code)
        code = ext_body.get("code") or ""
        err_text = ext_body.get("error") or ""
        ok = (
            error_box_visible
            and bool(code)
            and bool(err_text)
            and verdict_status != "PASS"
            and len(error_msg) > 0
        )
        rec.extract_outcome = {
            "http_status": status_code,
            "mode": "structured_upstream_error",
            "code": code,
            "error": err_text,
            "ui_error_pill": error_pill,
            "ui_verdict": verdict_status,
            "fallback_visible": fallback_visible,
        }
        rec.record(
            "extractor.honest_outcome",
            ok,
            f"structured error code={code}, ui_pill={error_pill}, ui_verdict={verdict_status}",
            status=status_code,
        )
    else:
        rec.extract_outcome = {
            "http_status": status_code,
            "mode": "unexpected",
            "body_preview": str(ext_body)[:240],
        }
        rec.record(
            "extractor.honest_outcome",
            False,
            f"unexpected status={status_code}, error_box_visible={error_box_visible}",
            status=status_code,
        )

    rec.screenshot(page, "04-document-extractor.png")


def run_approval_queue(page: Page, rec: SuiteRecorder) -> None:
    print("\n[D] Approval Queue (GET /v1/approvals)", flush=True)
    with page.expect_response(
        lambda r: "/v1/approvals" in r.url and r.request.method == "GET",
        timeout=20000,
    ) as app_info:
        page.locator("#modeApprovalsBtn").click()
    app_resp = app_info.value
    pending_status = app_resp.status
    rec.http_statuses["GET /v1/approvals (initial)"] = pending_status
    page.wait_for_selector("#approvalsWorkspace", state="visible", timeout=10000)

    try:
        pending_body = app_resp.json()
    except Exception:
        pending_body = None
    pending_raw = json.dumps(pending_body) if pending_body is not None else ""
    no_pg_errors_initial = "42703" not in pending_raw and "22P02" not in pending_raw
    error_box_hidden = not page.locator("#approvalsErrorBox").is_visible()

    rec.record(
        "approvals.initial_get_200",
        pending_status == 200 and isinstance(pending_body, dict) and pending_body.get("ok") is True and no_pg_errors_initial and error_box_hidden,
        f"ok={pending_body.get('ok') if isinstance(pending_body, dict) else None}, count={len(pending_body.get('items', [])) if isinstance(pending_body, dict) else 'n/a'}",
        status=pending_status,
    )

    # Switch filter chip to ALL so any APPROVED live smoke-test record is visible in the queue & screenshot.
    with page.expect_response(
        lambda r: "/v1/approvals" in r.url and "status=ALL" in r.url and r.request.method == "GET",
        timeout=20000,
    ) as all_info:
        page.locator('[data-approval-status="ALL"]').click()
    all_resp = all_info.value
    all_status = all_resp.status
    rec.http_statuses["GET /v1/approvals?status=ALL"] = all_status
    try:
        all_body = all_resp.json()
    except Exception:
        all_body = None

    page.wait_for_function("() => !document.querySelector('#approvalsRefreshBtn')?.disabled", timeout=15000)

    items = all_body.get("items", []) if isinstance(all_body, dict) else []
    approved_items = [it for it in items if it.get("status") == "APPROVED"]
    smoke_items = [it for it in items if str(it.get("invoice_number", "")).startswith("INV-E2E-SMOKE-")]
    all_raw = json.dumps(all_body) if all_body is not None else ""
    list_or_empty_visible = page.locator("#approvalsList").is_visible() or page.locator("#approvalsEmpty").is_visible()
    no_pg_errors_all = "42703" not in all_raw and "22P02" not in all_raw

    rec.approvals_summary = {
        "initial_http_status": pending_status,
        "all_http_status": all_status,
        "total_items_all": len(items),
        "approved_count": len(approved_items),
        "pending_count": sum(1 for it in items if it.get("status") == "PENDING"),
        "rejected_count": sum(1 for it in items if it.get("status") == "REJECTED"),
        "smoke_invoices_visible": [str(it.get("invoice_number", "")) for it in smoke_items],
        "kpi_total": page.locator("#appKpiTotal").inner_text().strip(),
        "kpi_approved": page.locator("#appKpiApproved").inner_text().strip(),
        "kpi_pending": page.locator("#appKpiPending").inner_text().strip(),
        "kpi_rejected": page.locator("#appKpiRejected").inner_text().strip(),
    }
    rec.record(
        "approvals.filter_all_clean",
        all_status == 200 and isinstance(all_body, dict) and all_body.get("ok") is True and no_pg_errors_all and list_or_empty_visible,
        f"items={len(items)}, approved={len(approved_items)}, smoke={rec.approvals_summary['smoke_invoices_visible']}",
        status=all_status,
    )
    rec.screenshot(page, "05-approval-queue.png")


def run_mcp_contract_checks(rec: SuiteRecorder) -> None:
    print("\n[E] Stateless MCP 2026-07-28 (/mcp)", flush=True)
    mcp_url = f"{BASE_URL}/mcp"

    # 1. server/discover -> 200, stateless: true, protocolVersion: 2026-07-28
    st, _, raw, data = http_json(
        "POST",
        mcp_url,
        body={"jsonrpc": "2.0", "id": 1, "method": "server/discover"},
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "server/discover",
            "Mcp-Name": "sentinel-gateway",
        },
    )
    rec.http_statuses["POST /mcp server/discover"] = st
    result = data.get("result", {}) if isinstance(data, dict) else {}
    rec.record(
        "mcp.server_discover",
        st == 200 and result.get("stateless") is True and result.get("protocolVersion") == "2026-07-28",
        f"stateless={result.get('stateless')}, protocolVersion={result.get('protocolVersion')}",
        status=st,
    )

    # 2. tools/call validate_trade_document -> 200, PASS, 64-hex sha256_manifest
    st, _, raw, data = http_json(
        "POST",
        mcp_url,
        body={
            "jsonrpc": "2.0",
            "id": "e2e-mcp-validate",
            "method": "tools/call",
            "params": {
                "name": "validate_trade_document",
                "arguments": {
                    "document": VALID_PINT_AE_DOC,
                    "minConfidence": 0.96,
                },
            },
        },
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "tools/call",
            "Mcp-Name": "validate_trade_document",
        },
    )
    rec.http_statuses["POST /mcp tools/call validate_trade_document"] = st
    sc = (data.get("result", {}) if isinstance(data, dict) else {}).get("structuredContent", {})
    sha = str(sc.get("sha256_manifest", ""))
    rec.record(
        "mcp.validate_trade_document_pass",
        st == 200 and sc.get("status") == "PASS" and bool(HEX64_RE.match(sha)),
        f"status={sc.get('status')}, sha256={sha[:16]}...",
        status=st,
    )

    # 3. Missing Mcp-Protocol-Version -> 400
    st, _, _, _ = http_json(
        "POST",
        mcp_url,
        body={"jsonrpc": "2.0", "id": 3, "method": "server/discover"},
        headers={"Mcp-Method": "server/discover", "Mcp-Name": "sentinel-gateway"},
    )
    rec.http_statuses["POST /mcp missing Mcp-Protocol-Version"] = st
    rec.record("mcp.reject_missing_protocol_version", st == 400, "expected 400", status=st)

    # 4. Missing Mcp-Method -> 400
    st, _, _, _ = http_json(
        "POST",
        mcp_url,
        body={"jsonrpc": "2.0", "id": 4, "method": "server/discover"},
        headers={"Mcp-Protocol-Version": "2026-07-28", "Mcp-Name": "sentinel-gateway"},
    )
    rec.http_statuses["POST /mcp missing Mcp-Method"] = st
    rec.record("mcp.reject_missing_method", st == 400, "expected 400", status=st)

    # 5. Missing Mcp-Name -> 400
    st, _, _, _ = http_json(
        "POST",
        mcp_url,
        body={"jsonrpc": "2.0", "id": 5, "method": "server/discover"},
        headers={"Mcp-Protocol-Version": "2026-07-28", "Mcp-Method": "server/discover"},
    )
    rec.http_statuses["POST /mcp missing Mcp-Name"] = st
    rec.record("mcp.reject_missing_name", st == 400, "expected 400", status=st)

    # 6. Forbidden initialize handshake -> 400
    st, _, _, _ = http_json(
        "POST",
        mcp_url,
        body={"jsonrpc": "2.0", "id": 6, "method": "initialize", "params": {}},
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "initialize",
            "Mcp-Name": "initialize",
        },
    )
    rec.http_statuses["POST /mcp initialize"] = st
    rec.record("mcp.reject_initialize_handshake", st == 400, "expected 400", status=st)

    # 7. Forbidden Mcp-Session-Id header -> 400
    st, _, _, _ = http_json(
        "POST",
        mcp_url,
        body={"jsonrpc": "2.0", "id": 7, "method": "server/discover"},
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "server/discover",
            "Mcp-Name": "sentinel-gateway",
            "Mcp-Session-Id": "session-should-be-rejected",
        },
    )
    rec.http_statuses["POST /mcp Mcp-Session-Id"] = st
    rec.record("mcp.reject_session_id_header", st == 400, "expected 400", status=st)

    # 8. GET /mcp -> 405
    st, _, _, _ = http_json("GET", mcp_url)
    rec.http_statuses["GET /mcp"] = st
    rec.record("mcp.get_405", st == 405, "expected 405", status=st)


def main() -> int:
    print(f"Sentinel Gateway Live E2E Suite -> {BASE_URL}", flush=True)
    rec = SuiteRecorder(BASE_URL)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, user_agent=USER_AGENT)
        page = context.new_page()

        def handle_console(msg: Any) -> None:
            if msg.type == "error":
                loc = msg.location or {}
                rec.raw_console_errors.append(
                    {
                        "text": msg.text,
                        "url": loc.get("url", "") if isinstance(loc, dict) else "",
                    }
                )

        def handle_pageerror(err: Any) -> None:
            rec.page_errors.append(str(err))

        page.on("console", handle_console)
        page.on("pageerror", handle_pageerror)

        try:
            for label, fn in (
                ("command_center", run_command_center),
                ("arena", run_adversarial_arena),
                ("extractor", run_document_extractor),
                ("approvals", run_approval_queue),
            ):
                try:
                    fn(page, rec)
                except Exception as exc:
                    rec.record(f"{label}.unexpected_exception", False, f"{type(exc).__name__}: {exc}")
        finally:
            browser.close()

    try:
        run_mcp_contract_checks(rec)
    except Exception as exc:
        rec.record("mcp.unexpected_exception", False, f"{type(exc).__name__}: {exc}")

    rec.finalize_console_events()
    rec.record(
        "runtime.zero_pageerrors",
        len(rec.page_errors) == 0,
        f"page_errors={len(rec.page_errors)}",
    )
    rec.record(
        "runtime.zero_console_errors",
        len(rec.console_errors) == 0,
        (
            f"console_errors={len(rec.console_errors)}, "
            f"expected_upstream_extract_network_logs={len(rec.expected_upstream_console_messages)}"
        ),
    )

    payload = rec.write_results()
    summary = payload["summary"]
    print("\n=== SUMMARY ===", flush=True)
    print(f"Passed: {summary['passed']} / {summary['total']} (Failed: {summary['failed']})", flush=True)
    print(
        f"Page errors: {summary['page_errors']} | Unexpected console errors: {summary['console_errors']} "
        f"| Expected upstream extract logs: {summary['expected_upstream_console_messages']}",
        flush=True,
    )
    print(f"Results written to: {RESULTS_PATH.relative_to(REPO_ROOT)}", flush=True)
    return 0 if summary["all_ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
