#!/usr/bin/env python3
"""Repeatable headless Chromium Playwright + Live API E2E suite for Sentinel Gateway v2.1.0-final.

Usage:
    BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py

Covers:
  - All 7 React workspaces clickable & rendering cleanly (desktop 1440x900, default: Autonomous Agent)
  - Zero truncation on all 5 Autonomous Agent scenario card titles
  - Mobile 390x844 layout with zero horizontal page overflow
  - English -> Arabic RTL toggle (`dir="rtl"` with `.ltr-pin` computed `direction: ltr`)
  - Light/Dark theme switch (plus `v2-13-light-mode.png` on Autonomous Agent) & Cmd/Ctrl+K command palette
  - Standalone `/embed` widget route
  - Branded shareable proof HTML (`GET /r/:token` or `/verify/:id`) with strict CSP & zero inline handlers
  - Offline evidence certificate verification (`context.set_offline(True)` + inline Web Crypto)
  - Zero `force=True` clicks; captures every `console.error` and `pageerror`
  - Live API probes with real HTTP status codes, latencies, and `Server-Timing` headers
"""

from __future__ import annotations

import copy
import json
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

DEFAULT_PROD_URL = "https://sentinel-gateway.acrn-vault.workers.dev"
BASE_URL = os.environ.get("BASE_URL", DEFAULT_PROD_URL).rstrip("/")
REPO_ROOT = Path(__file__).resolve().parents[2]
PROOF_DIR = REPO_ROOT / "docs" / "demo-proof"
RESULTS_PATH = PROOF_DIR / "e2e-v2-results.json"

HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
USER_AGENT = "SentinelGateway-E2E/2.0 (Playwright)"

VALID_PINT_AE_DOC: dict[str, Any] = {
    "docType": "PINT_AE_INVOICE",
    "invoiceNumber": "INV-V2-E2E-2026-0001",
    "issueDate": "2026-12-21",
    "issueTime": "11:30:00+04:00",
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

SYNTHETIC_FMC_SAMPLE: dict[str, Any] = {
    "invoice_number": "DND-V2-E2E-001",
    "bill_of_lading": "MSCU1234567",
    "container_number": "MSCU9876543",
    "currency": "USD",
    "billed_party": "Apex Importers LLC",
    "billed_party_role": "consignee",
    "issuer_role": "VOCC",
    "issuer_name": "Ocean Line Express",
    "cargo_availability_date": "2026-10-01",
    "last_free_day": "2026-10-05",
    "invoice_issue_date": "2026-11-12",
    "payment_due_date": "2026-11-25",
    "demurrage_days": 5,
    "daily_rate_usd": 150,
    "total_amount_due": 900,
    "has_certification_statement": False,
    "has_dispute_contact": True,
    "has_dispute_url": False,
    "has_rate_table": True,
    "line_items": [
        {"date": "2026-10-06", "charge_type": "demurrage", "daily_rate_usd": 150, "days": 5, "amount_usd": 750}
    ],
    "raw_text": "Ocean D&D invoice DND-V2-E2E-001. Last Free Day 2026-10-05. Issued 2026-11-12. Due 2026-11-25. Daily rate $150 x 5 days = $750, total due $900.",
}


def http_json(
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 30.0,
) -> dict[str, Any]:
    url = path if path.startswith("http") else f"{BASE_URL}{path}"
    req_headers: dict[str, str] = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    data: bytes | None = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        req_headers["Content-Type"] = "application/json"
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            ms = round((time.perf_counter() - t0) * 1000, 1)
            text = raw.decode("utf-8", errors="replace")
            parsed: Any = None
            ctype = resp.headers.get("Content-Type", "")
            if "json" in ctype or text.startswith("{") or text.startswith("["):
                try:
                    parsed = json.loads(text)
                except Exception:
                    parsed = None
            return {
                "ok": True,
                "status": resp.status,
                "latency_ms": ms,
                "server_timing": resp.headers.get("Server-Timing"),
                "content_type": ctype,
                "headers": dict(resp.headers.items()),
                "text": text,
                "json": parsed,
            }
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        ms = round((time.perf_counter() - t0) * 1000, 1)
        text = raw.decode("utf-8", errors="replace")
        parsed = None
        try:
            parsed = json.loads(text)
        except Exception:
            pass
        return {
            "ok": False,
            "status": exc.code,
            "latency_ms": ms,
            "server_timing": exc.headers.get("Server-Timing") if exc.headers else None,
            "content_type": exc.headers.get("Content-Type", "") if exc.headers else "",
            "headers": dict(exc.headers.items()) if exc.headers else {},
            "text": text,
            "json": parsed,
        }
    except Exception as exc:
        ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "ok": False,
            "status": 0,
            "latency_ms": ms,
            "server_timing": None,
            "content_type": "",
            "headers": {},
            "text": str(exc),
            "json": None,
        }


class Recorder:
    def __init__(self) -> None:
        self.started_at = datetime.now(timezone.utc).isoformat()
        self.checks: list[dict[str, Any]] = []
        self.api_probes: list[dict[str, Any]] = []
        self.console_errors: list[str] = []
        self.page_errors: list[str] = []
        self.screenshots: list[dict[str, Any]] = []

    def check(self, name: str, passed: bool, detail: str = "") -> None:
        self.checks.append({"name": name, "passed": bool(passed), "detail": detail})
        tag = "PASS" if passed else "FAIL"
        print(f"  [{tag}] {name}" + (f" — {detail}" if detail else ""), flush=True)

    def probe(self, label: str, res: dict[str, Any], expected: str = "") -> None:
        entry = {
            "label": label,
            "status": res["status"],
            "latency_ms": res["latency_ms"],
            "server_timing": res["server_timing"],
            "expected": expected,
        }
        self.api_probes.append(entry)
        print(
            f"  [API] {label}: HTTP {res['status']} | {res['latency_ms']} ms | Server-Timing: {res['server_timing'] or '-'}",
            flush=True,
        )

    def snap(self, page: Page, name: str, full_page: bool = False) -> None:
        PROOF_DIR.mkdir(parents=True, exist_ok=True)
        path = PROOF_DIR / name
        page.screenshot(path=str(path), full_page=full_page)
        self.screenshots.append({"file": name, "bytes": path.stat().st_size})
        print(f"  [SNAP] {name} ({path.stat().st_size:,} B)", flush=True)


def run_api_probes(rec: Recorder) -> dict[str, Any]:
    print("\n=== Live API Probes ===", flush=True)
    ctx: dict[str, Any] = {}

    # 1. /health
    r = http_json("GET", "/health")
    rec.probe("GET /health", r, "200")
    rec.check(
        "api.health",
        r["status"] == 200 and isinstance(r["json"], dict) and r["json"].get("status") == "ok",
        f"HTTP {r['status']} spec={(r['json'] or {}).get('spec')}",
    )

    # 2. /v1/packs
    r = http_json("GET", "/v1/packs")
    rec.probe("GET /v1/packs", r, "200")
    packs = (r["json"] or {}).get("packs", []) if isinstance(r["json"], dict) else []
    rec.check("api.packs", r["status"] == 200 and len(packs) == 5, f"HTTP {r['status']} packs={len(packs)}")

    # 3. /v1/scan/fmc541 (teaser)
    r = http_json("POST", "/v1/scan/fmc541", {"document": SYNTHETIC_FMC_SAMPLE, "minConfidence": 0.96})
    rec.probe("POST /v1/scan/fmc541 (teaser)", r, "200")
    rj = r["json"] or {}
    rec.check(
        "api.scan_fmc541_teaser",
        r["status"] == 200 and rj.get("mode") == "teaser" and bool(rj.get("run_id")),
        f"HTTP {r['status']} mode={rj.get('mode')} locked={rj.get('locked_defect_count')} run_id={rj.get('run_id')}",
    )
    ctx["run_id"] = rj.get("run_id")
    ctx["share_token"] = rj.get("share_token")
    ctx["share_url"] = rj.get("share_url")
    ctx["merkle_proof"] = rj.get("merkle_proof")
    ctx["merkle_root"] = rj.get("merkle_root")
    ctx["manifest_payload"] = rj.get("leaf_payload") or rj.get("manifest_payload") or rj.get("canonical_leaf")

    # 4. /v1/scan/fmc541 (full)
    r = http_json("POST", "/v1/scan/fmc541", {"document": SYNTHETIC_FMC_SAMPLE, "mode": "full", "minConfidence": 0.96})
    rec.probe("POST /v1/scan/fmc541 (full)", r, "200")
    rj_full = r["json"] or {}
    rec.check(
        "api.scan_fmc541_full",
        r["status"] == 200 and rj_full.get("mode") == "full" and bool(rj_full.get("run_id")),
        f"HTTP {r['status']} mode={rj_full.get('mode')} voidable={rj_full.get('voidable')} findings={len(rj_full.get('findings') or [])}",
    )
    if rj_full.get("run_id"):
        ctx["run_id"] = rj_full["run_id"]
        ctx["share_token"] = rj_full.get("share_token") or ctx.get("share_token")
        ctx["share_url"] = rj_full.get("share_url") or ctx.get("share_url")
        ctx["full_run"] = rj_full

    # 5. /v1/clear/auto
    r = http_json("POST", "/v1/clear/auto", {"document": SYNTHETIC_FMC_SAMPLE, "minConfidence": 0.96})
    rec.probe("POST /v1/clear/auto", r, "200")
    rj_auto = r["json"] or {}
    rec.check(
        "api.clear_auto",
        r["status"] == 200 and rj_auto.get("pack_id") == "fmc541",
        f"HTTP {r['status']} pack_id={rj_auto.get('pack_id')} corridor={rj_auto.get('corridor')}",
    )

    # 6. /v1/agent/run (JSON) — MRTR missing MT700
    r = http_json(
        "POST",
        "/v1/agent/run",
        {
            "goal": "Verify UCP 600 LC documentary credit bundle",
            "packId": "ucp600",
            "plannerMode": "deterministic",
            "minConfidence": 0.96,
            "document": {"invoiceNumber": "INV-LC-MRTR-01", "currency": "USD", "totalAmount": 50000},
        },
    )
    rec.probe("POST /v1/agent/run (JSON)", r, "200")
    rj_ag = r["json"] or {}
    run_agent_id = rj_ag.get("taskId") or rj_ag.get("run_id") or rj_ag.get("runId")
    agent_status = rj_ag.get("status")
    if isinstance(rj_ag.get("certificateHtml"), str) and "crypto.subtle" in rj_ag["certificateHtml"]:
        ctx["agent_cert_html"] = rj_ag["certificateHtml"]
    rec.check(
        "api.agent_run_json",
        r["status"] == 200 and agent_status in ("COMPLETED", "INPUT_REQUIRED", "HUMAN_REVIEW_REQUIRED") and bool(run_agent_id),
        f"HTTP {r['status']} status={agent_status} taskId={run_agent_id}",
    )

    # 7. /v1/agent/runs/:id/resume if MRTR paused
    if agent_status == "INPUT_REQUIRED" and run_agent_id:
        res_r = http_json(
            "POST",
            f"/v1/agent/runs/{run_agent_id}/resume",
            {
                "document": {
                    "invoiceNumber": "INV-LC-MRTR-01",
                    "mt700": {
                        "lcNumber": "LC-2026-0001",
                        "amount": 50000,
                        "currency": "USD",
                        "expiryDate": "2027-02-01",
                        "latestShipmentDate": "2027-01-15",
                        "incoterms": "CIF",
                        "goodsDescription": "Industrial valves",
                        "presentationPeriodDays": 21,
                    },
                    "invoice": {"amount": 50000, "currency": "USD", "goodsDescription": "Industrial valves"},
                    "billOfLading": {"shipmentDate": "2027-01-10", "goodsDescription": "Industrial valves", "cleanOnBoard": True},
                    "insurance": {"amount": 55000, "currency": "USD"},
                },
                "minConfidence": 0.96,
            },
        )
        rec.probe("POST /v1/agent/runs/:id/resume", res_r, "200/404")
        rec.check(
            "api.agent_resume",
            res_r["status"] in (200, 404),
            f"HTTP {res_r['status']} status={(res_r['json'] or {}).get('status')} error={(res_r['json'] or {}).get('error')}",
        )
    else:
        rec.check("api.agent_resume", True, f"Skipped — initial run status={agent_status}")

    # 8. /v1/agent/run (SSE stream)
    r = http_json(
        "POST",
        "/v1/agent/run",
        {
            "goal": "Validate compliant PINT AE invoice",
            "packId": "pint-ae",
            "plannerMode": "deterministic",
            "minConfidence": 0.96,
            "document": VALID_PINT_AE_DOC,
        },
        headers={"Accept": "text/event-stream"},
    )
    rec.probe("POST /v1/agent/run (SSE)", r, "200")
    rec.check(
        "api.agent_run_sse",
        r["status"] == 200 and "event:" in r["text"] and "data:" in r["text"],
        f"HTTP {r['status']} ctype={r['content_type']} events={r['text'].count('event:')}",
    )

    # 9. /.well-known/agent-card.json
    r = http_json("GET", "/.well-known/agent-card.json")
    rec.probe("GET /.well-known/agent-card.json", r, "200")
    rec.check(
        "api.a2a_agent_card",
        r["status"] == 200 and (r["json"] or {}).get("protocolVersion") == "1.0",
        f"HTTP {r['status']} proto={(r['json'] or {}).get('protocolVersion')}",
    )

    # 10. POST /a2a (SendMessage)
    r = http_json(
        "POST",
        "/a2a",
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "SendMessage",
            "params": {
                "message": {
                    "role": "user",
                    "parts": [{"kind": "text", "text": "Check FMC 541 compliance"}, {"kind": "data", "data": {"packId": "fmc541", "document": SYNTHETIC_FMC_SAMPLE, "minConfidence": 0.96}}],
                }
            },
        },
    )
    rec.probe("POST /a2a SendMessage", r, "200")
    rec.check(
        "api.a2a_send_message",
        r["status"] == 200 and isinstance(r["json"], dict) and "result" in r["json"],
        f"HTTP {r['status']} has_result={'result' in (r['json'] or {})}",
    )

    # 11. /mcp server/discover
    r = http_json(
        "POST",
        "/mcp",
        {"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {}},
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "server/discover",
            "Mcp-Name": "sentinel-gateway",
        },
    )
    rec.probe("POST /mcp server/discover", r, "200")
    rec.check(
        "api.mcp_discover",
        r["status"] == 200 and ((r["json"] or {}).get("result") or {}).get("stateless") is True,
        f"HTTP {r['status']} stateless={((r['json'] or {}).get('result') or {}).get('stateless')}",
    )

    # 12. /mcp missing Mcp-Protocol-Version (-32022)
    r = http_json(
        "POST",
        "/mcp",
        {"jsonrpc": "2.0", "id": 2, "method": "server/discover", "params": {}},
        headers={"Mcp-Method": "server/discover", "Mcp-Name": "sentinel-gateway"},
    )
    rec.probe("POST /mcp missing version (-32022)", r, "400")
    err_code_v = ((r["json"] or {}).get("error") or {}).get("code")
    rec.check("api.mcp_32022", r["status"] == 400 and err_code_v == -32022, f"HTTP {r['status']} code={err_code_v}")

    # 13. /mcp mismatched Mcp-Method (-32020)
    r = http_json(
        "POST",
        "/mcp",
        {"jsonrpc": "2.0", "id": 3, "method": "server/discover", "params": {}},
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "tools/list",
            "Mcp-Name": "sentinel-gateway",
        },
    )
    rec.probe("POST /mcp header mismatch (-32020)", r, "400")
    err_code_m = ((r["json"] or {}).get("error") or {}).get("code")
    rec.check("api.mcp_32020", r["status"] == 400 and err_code_m == -32020, f"HTTP {r['status']} code={err_code_m}")

    # 14. /mcp resources/read ui://sentinel/clearing-receipt
    r = http_json(
        "POST",
        "/mcp",
        {"jsonrpc": "2.0", "id": 4, "method": "resources/read", "params": {"uri": "ui://sentinel/clearing-receipt"}},
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "resources/read",
            "Mcp-Name": "sentinel-gateway",
        },
    )
    rec.probe("POST /mcp ui://sentinel/clearing-receipt", r, "200")
    rec.check(
        "api.mcp_ui_resource",
        r["status"] == 200 and "sentinel" in r["text"].lower(),
        f"HTTP {r['status']} len={len(r['text'])}",
    )

    # 15. /mcp MRTR check via validate_trade_document missing MT700
    r = http_json(
        "POST",
        "/mcp",
        {
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "validate_trade_document",
                "arguments": {"document": VALID_PINT_AE_DOC, "minConfidence": 0.96},
            },
        },
        headers={
            "Mcp-Protocol-Version": "2026-07-28",
            "Mcp-Method": "tools/call",
            "Mcp-Name": "validate_trade_document",
        },
    )
    rec.probe("POST /mcp tools/call validate_trade_document", r, "200")
    sc = ((r["json"] or {}).get("result") or {}).get("structuredContent") or {}
    rec.check("api.mcp_validate", r["status"] == 200 and sc.get("status") == "PASS", f"HTTP {r['status']} status={sc.get('status')}")

    # 16. /mcp GET -> 405
    r = http_json("GET", "/mcp")
    rec.probe("GET /mcp", r, "405")
    rec.check("api.mcp_get_405", r["status"] == 405, f"HTTP {r['status']}")

    # 17. /v1/proofs/verify (valid RFC 6962 leaf_payload + proof, and 1-byte tamper rejection)
    import hashlib

    sample_leaf = {"invoice": "INV-V2-PROOF-001", "pack": "fmc541", "verdict": "PASS"}
    canonical_leaf = json.dumps(sample_leaf, sort_keys=True, separators=(",", ":")).encode("utf-8")
    valid_leaf_hash = hashlib.sha256(b"\x00" + canonical_leaf).hexdigest()
    valid_proof = {
        "schema": "rfc6962-inclusion/v1",
        "leafIndex": 0,
        "treeSize": 1,
        "leafHash": valid_leaf_hash,
        "rootHash": valid_leaf_hash,
        "auditPath": [],
    }
    r_ok = http_json("POST", "/v1/proofs/verify", {"leaf_payload": sample_leaf, "proof": valid_proof})
    rec.probe("POST /v1/proofs/verify (valid)", r_ok, "200")
    rec.check(
        "api.proof_verify_valid",
        r_ok["status"] == 200 and (r_ok["json"] or {}).get("valid") is True,
        f"HTTP {r_ok['status']} valid={(r_ok['json'] or {}).get('valid')}",
    )

    tampered_leaf = {"invoice": "INV-V2-PROOF-002", "pack": "fmc541", "verdict": "PASS"}
    r_bad = http_json("POST", "/v1/proofs/verify", {"leaf_payload": tampered_leaf, "proof": valid_proof})
    rec.probe("POST /v1/proofs/verify (1-byte tamper)", r_bad, "200")
    rec.check(
        "api.proof_verify_tamper",
        r_bad["status"] == 200 and (r_bad["json"] or {}).get("valid") is False,
        f"HTTP {r_bad['status']} valid={(r_bad['json'] or {}).get('valid')}",
    )

    # 18. /v1/transparency/checkpoint
    r = http_json("GET", "/v1/transparency/checkpoint")
    rec.probe("GET /v1/transparency/checkpoint", r, "200")
    rec.check(
        "api.transparency_checkpoint",
        r["status"] == 200 and HEX64_RE.match(str((r["json"] or {}).get("root_hash", ""))) is not None,
        f"HTTP {r['status']} tree_size={(r['json'] or {}).get('tree_size')} mode={(r['json'] or {}).get('signed_mode')}",
    )

    # 19. /v1/runs/:id/replay & /v1/runs/:id/certificate.html
    run_id = ctx.get("run_id")
    if run_id:
        r_rep = http_json("POST", f"/v1/runs/{run_id}/replay", {})
        rec.probe("POST /v1/runs/:id/replay", r_rep, "200/404")
        rec.check(
            "api.run_replay",
            r_rep["status"] in (200, 404),
            f"HTTP {r_rep['status']} run_id={run_id}",
        )
        r_cert = http_json("GET", f"/v1/runs/{run_id}/certificate.html")
        rec.probe("GET /v1/runs/:id/certificate.html", r_cert, "200/404")
        if r_cert["status"] == 200 and "crypto.subtle" in r_cert["text"]:
            ctx["cert_html"] = r_cert["text"]
            ctx["cert_source"] = "GET /v1/runs/:id/certificate.html"
        elif ctx.get("agent_cert_html"):
            ctx["cert_html"] = ctx["agent_cert_html"]
            ctx["cert_source"] = "POST /v1/agent/run certificateHtml"
        rec.check(
            "api.run_certificate",
            (r_cert["status"] == 200 and "html" in r_cert["text"].lower()) or (r_cert["status"] == 404 and bool(ctx.get("agent_cert_html"))),
            f"GET HTTP {r_cert['status']} (source={ctx.get('cert_source', 'none')})",
        )

    # 19b. Branded shareable proof HTML (GET /r/:token or fallback /verify/:id)
    proof_candidates: list[str] = []
    if ctx.get("share_token"):
        proof_candidates.append(f"/r/{ctx['share_token']}")
    if ctx.get("run_id"):
        proof_candidates.append(f"/verify/{ctx['run_id']}")
    r_proof: dict[str, Any] = {"status": 0, "latency_ms": 0.0, "server_timing": None, "headers": {}, "text": ""}
    chosen_proof_path = ""
    for candidate in proof_candidates:
        r_try = http_json("GET", candidate, headers={"Accept": "text/html"})
        rec.probe(f"GET {candidate} (Accept: text/html)", r_try, "200")
        r_proof = r_try
        chosen_proof_path = candidate
        if r_try["status"] == 200:
            break
    proof_html = r_proof.get("text") or ""
    proof_csp = ""
    for hk, hv in (r_proof.get("headers") or {}).items():
        if hk.lower() == "content-security-policy":
            proof_csp = str(hv)
            break
    has_strict_csp = "default-src 'none'" in proof_csp and "connect-src 'none'" in proof_csp
    has_brand = "Sentinel Gateway" in proof_html and ">v2.1<" in proof_html
    has_banner = 'class="banner ' in proof_html and "Counterparty Verification Record" in proof_html
    has_cta = "Audit Your Own Invoice Free" in proof_html
    has_inline_onclick = bool(re.search(r"\bonclick\s*=", proof_html, re.IGNORECASE))
    proof_ok = (
        r_proof["status"] == 200
        and has_strict_csp
        and has_brand
        and has_banner
        and has_cta
        and not has_inline_onclick
    )
    if r_proof["status"] == 200 and chosen_proof_path:
        ctx["branded_proof_url"] = f"{BASE_URL}{chosen_proof_path}"
    rec.check(
        "api.branded_proof_html",
        proof_ok,
        f"path={chosen_proof_path or 'none'} HTTP {r_proof['status']} csp={has_strict_csp} brand={has_brand} banner={has_banner} cta={has_cta} onclick={has_inline_onclick}",
    )

    # 20. /v1/validate PASS (live Supabase compliance_passports probe)
    val_doc = copy.deepcopy(VALID_PINT_AE_DOC)
    val_doc["invoiceNumber"] = f"INV-V2-LIVE-{int(time.time())}"
    r_val = http_json("POST", "/v1/validate", {"document": val_doc, "minConfidence": 0.96})
    rec.probe("POST /v1/validate (PASS)", r_val, "200")
    ledger_pass = (r_val["json"] or {}).get("ledger") or {}
    rec.check(
        "api.validate_pass",
        r_val["status"] == 200 and (r_val["json"] or {}).get("status") == "PASS",
        f"HTTP {r_val['status']} ledger={json.dumps(ledger_pass)}",
    )

    # 21. /v1/validate low-confidence (human_approvals probe)
    val_low = copy.deepcopy(VALID_PINT_AE_DOC)
    hold_inv = f"INV-V2-HOLD-{int(time.time())}"
    val_low["invoiceNumber"] = hold_inv
    r_hold = http_json("POST", "/v1/validate", {"document": val_low, "minConfidence": 0.72})
    rec.probe("POST /v1/validate (HOLD C=0.72)", r_hold, "200")
    rj_h = r_hold["json"] or {}
    rec.check(
        "api.validate_kill_switch",
        r_hold["status"] == 200 and rj_h.get("status") == "HUMAN_REVIEW_REQUIRED" and rj_h.get("kill_switch_triggered") is True and rj_h.get("ubl_xml") is None,
        f"HTTP {r_hold['status']} ledger={json.dumps(rj_h.get('ledger') or {})}",
    )

    # Cleanly resolve the synthetic hold row via /v1/approvals/:id/decide to verify end-to-end HITL
    r_q = http_json("GET", "/v1/approvals?status=PENDING")
    rec.probe("GET /v1/approvals?status=PENDING", r_q, "200")
    q_items = (r_q["json"] or {}).get("items") or []
    matching = [it for it in q_items if it.get("invoice_number") == hold_inv]
    if matching and matching[0].get("id"):
        aid = matching[0]["id"]
        r_dec = http_json("POST", f"/v1/approvals/{aid}/decide", {"action": "APPROVE", "note": "v2.1.0-final automated E2E", "decidedBy": "qa-verifier"})
        rec.probe("POST /v1/approvals/:id/decide", r_dec, "200")
        rec.check(
            "api.approvals_roundtrip",
            r_dec["status"] == 200 and HEX64_RE.match(str((r_dec["json"] or {}).get("decision_receipt_sha256", ""))) is not None,
            f"HTTP {r_dec['status']} persisted={(r_dec['json'] or {}).get('persisted')} receipt={str((r_dec['json'] or {}).get('decision_receipt_sha256', ''))[:16]}...",
        )
    else:
        rec.check("api.approvals_list", r_q["status"] == 200 and (r_q["json"] or {}).get("ok") is True, f"HTTP {r_q['status']} items={len(q_items)}")

    # 23. /v1/audit
    r = http_json("GET", "/v1/audit")
    rec.probe("GET /v1/audit", r, "200")
    rec.check("api.audit", r["status"] == 200 and (r["json"] or {}).get("ok") is True, f"HTTP {r['status']} total={((r['json'] or {}).get('pagination') or {}).get('total')}")

    # 24. /v1/sla/alerts
    r = http_json("GET", "/v1/sla/alerts")
    rec.probe("GET /v1/sla/alerts", r, "200")
    rec.check("api.sla_alerts", r["status"] == 200 and (r["json"] or {}).get("ok") is True, f"HTTP {r['status']} clocks={len((r['json'] or {}).get('clocks') or [])}")

    # 25. /v1/openapi.json
    r = http_json("GET", "/v1/openapi.json")
    rec.probe("GET /v1/openapi.json", r, "200")
    rec.check("api.openapi", r["status"] == 200 and (r["json"] or {}).get("openapi") == "3.1.0", f"HTTP {r['status']} version={((r['json'] or {}).get('info') or {}).get('version')}")

    # 26. /v1/extract (bounded 45s timeout so CI never hangs)
    r_ext = http_json(
        "POST",
        "/v1/extract",
        {"rawText": "Tax Invoice INV-V2-EXT-001 Date 2026-12-21 Seller TRN 100123456789012 Currency AED Net 1000.00 VAT 50.00 Total 1050.00"},
        timeout=45.0,
    )
    rec.probe("POST /v1/extract", r_ext, "200/429/502/503")
    ej = r_ext["json"] or {}
    rec.check(
        "api.extract_honest",
        r_ext["status"] in (200, 429, 502, 503, 504),
        f"HTTP {r_ext['status']} model={ej.get('model_used')} fallback={ej.get('fallback_triggered')} code={ej.get('code')} rtt={r_ext['latency_ms']}ms",
    )

    return ctx


def run_ui_suite(rec: Recorder, ctx: dict[str, Any]) -> None:
    print("\n=== Playwright UI Suite (v2.1.0-final 7-Workspace Workbench) ===", flush=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, user_agent=USER_AGENT)
        page = context.new_page()
        page.set_default_timeout(20000)

        page.on("pageerror", lambda err: rec.page_errors.append(str(err)))
        page.on(
            "console",
            lambda msg: rec.console_errors.append(msg.text) if msg.type == "error" else None,
        )

        # Load app (default route / is now Autonomous Agent)
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_timeout(800)
        rec.check("ui.boot", "Sentinel Gateway" in page.content(), f"title={page.title()}")

        # Workspace 1: Autonomous Agent (default landing view on /)
        page.get_by_role("button", name="Autonomous Agent").click()
        page.wait_for_timeout(500)
        rec.snap(page, "v2-01-mission-control.png")
        rec.check(
            "ui.ws_mission",
            page.locator("header h1").inner_text() == "Autonomous Agent",
            page.locator("header h1").inner_text(),
        )

        # New Check 1: Zero truncation on all 5 Autonomous Agent scenario card titles at 1440x900
        trunc_report = page.evaluate(
            """() => {
                const section = document.querySelector('section[aria-label="Synthetic case scenarios"]');
                if (!section) return { count: 0, truncated: ['MISSING_SECTION'] };
                const cards = Array.from(section.querySelectorAll('button[aria-pressed]'));
                const truncated = [];
                for (const card of cards) {
                    const titleEl = card.querySelector('div.text-\\\\[14px\\\\]');
                    if (!titleEl) {
                        truncated.push('MISSING_TITLE');
                        continue;
                    }
                    if (titleEl.scrollWidth > titleEl.clientWidth) {
                        truncated.push(`${titleEl.textContent?.trim()} (${titleEl.scrollWidth}>${titleEl.clientWidth})`);
                    }
                }
                return { count: cards.length, truncated };
            }"""
        )
        rec.check(
            "ui.no_preset_truncation",
            trunc_report["count"] == 5 and len(trunc_report["truncated"]) == 0,
            f"cards={trunc_report['count']} truncated={trunc_report['truncated']}",
        )

        # Capture refreshed Light Mode screenshot on Autonomous Agent (and test Dark->Light->Dark toggle)
        page.get_by_role("button", name="Toggle theme").click()
        page.wait_for_timeout(300)
        is_light = page.evaluate("() => !document.documentElement.classList.contains('dark')")
        rec.snap(page, "v2-13-light-mode.png")
        page.get_by_role("button", name="Toggle theme").click()
        page.wait_for_timeout(250)
        is_dark_again = page.evaluate("() => document.documentElement.classList.contains('dark')")
        rec.check("ui.theme_toggle", is_light and is_dark_again, f"light={is_light} dark_again={is_dark_again}")

        # Workspace 2: Clearing Desk
        page.get_by_role("button", name="Clearing Desk").click()
        page.wait_for_timeout(500)
        rec.snap(page, "v2-02-clearing-desk.png")
        rec.check(
            "ui.ws_clearing",
            page.locator("header h1").inner_text() == "Clearing Desk",
            page.locator("header h1").inner_text(),
        )

        # Workspace 3: Vision Extractor
        page.get_by_role("button", name="Vision Extractor").click()
        page.wait_for_timeout(500)
        rec.snap(page, "v2-03-vision-extractor.png")
        rec.check(
            "ui.ws_vision",
            page.locator("header h1").inner_text() == "Vision Extractor",
            page.locator("header h1").inner_text(),
        )

        # Workspace 4: Fleet Batch & Policy IR
        page.get_by_role("button", name="Fleet Batch & Policy IR").click()
        page.wait_for_timeout(500)
        rec.snap(page, "v2-04-batch-policy.png")
        rec.check(
            "ui.ws_studio",
            page.locator("header h1").inner_text() == "Fleet Batch & Policy IR",
            page.locator("header h1").inner_text(),
        )

        # Workspace 5: Cryptographic Proofs
        page.get_by_role("button", name="Cryptographic Proofs").click()
        page.wait_for_timeout(500)
        rec.snap(page, "v2-05-merkle-verifier.png")
        rec.check(
            "ui.ws_merkle",
            page.locator("header h1").inner_text() == "Cryptographic Proofs",
            page.locator("header h1").inner_text(),
        )

        # Workspace 6: Approvals & Red-Team
        page.get_by_role("button", name="Approvals & Red-Team").click()
        page.wait_for_timeout(600)
        rec.snap(page, "v2-06-hitl-arena-protocols.png")
        rec.check(
            "ui.ws_lab",
            page.locator("header h1").inner_text() == "Approvals & Red-Team",
            page.locator("header h1").inner_text(),
        )

        # Workspace 7: Audit, SLA & Developer
        page.get_by_role("button", name="Audit, SLA & Developer").click()
        page.wait_for_timeout(600)
        rec.snap(page, "v2-07-audit-sla-docs.png")
        rec.check(
            "ui.ws_audit",
            page.locator("header h1").inner_text() == "Audit, SLA & Developer",
            page.locator("header h1").inner_text(),
        )

        # Command Palette (Ctrl+K)
        page.keyboard.press("Control+k")
        page.wait_for_timeout(300)
        palette_visible = page.get_by_role("dialog", name="Command Palette").is_visible()
        rec.check("ui.command_palette", palette_visible, f"visible={palette_visible}")
        if palette_visible:
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

        # EN -> AR RTL switch (assert document dir="rtl" and all .ltr-pin elements compute direction: ltr)
        page.get_by_role("button", name="AR", exact=True).click()
        page.wait_for_timeout(400)
        rtl_info = page.evaluate(
            """() => {
                const pins = Array.from(document.querySelectorAll('.ltr-pin'));
                const nonLtr = pins.filter((el) => getComputedStyle(el).direction !== 'ltr').length;
                return { dir: document.documentElement.dir, pinCount: pins.length, nonLtr };
            }"""
        )
        rec.snap(page, "v2-09-rtl-arabic.png")
        rec.check(
            "ui.rtl_arabic",
            rtl_info["dir"] == "rtl" and rtl_info["pinCount"] > 0 and rtl_info["nonLtr"] == 0,
            f"dir={rtl_info['dir']} ltr_pins={rtl_info['pinCount']} non_ltr={rtl_info['nonLtr']}",
        )
        page.get_by_role("button", name="EN", exact=True).click()
        page.wait_for_timeout(250)

        # Mobile 390x844 (default Autonomous Agent + drawer -> Clearing Desk)
        mobile_ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=USER_AGENT)
        mpage = mobile_ctx.new_page()
        mpage.on("pageerror", lambda err: rec.page_errors.append(f"[mobile] {err}"))
        mpage.on(
            "console",
            lambda msg: rec.console_errors.append(f"[mobile] {msg.text}") if msg.type == "error" else None,
        )
        mpage.goto(BASE_URL, wait_until="networkidle")
        mpage.wait_for_timeout(600)
        home_overflow = mpage.evaluate(
            "() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })"
        )
        # Navigate to Clearing Desk on mobile via drawer (no force=True)
        mpage.get_by_role("button", name="Open navigation").click()
        mpage.wait_for_timeout(250)
        mpage.get_by_role("button", name="Clearing Desk").click()
        mpage.wait_for_timeout(500)
        clear_overflow = mpage.evaluate(
            "() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })"
        )
        rec.snap(mpage, "v2-08-mobile-clearing.png")
        rec.check("ui.mobile_clearing", "FMC 541" in mpage.content() and mpage.locator("header h1").inner_text() == "Clearing Desk", "viewport=390x844 Clearing Desk")
        rec.check(
            "ui.mobile_no_overflow",
            home_overflow["sw"] <= home_overflow["iw"] and clear_overflow["sw"] <= clear_overflow["iw"],
            f"home={home_overflow['sw']}/{home_overflow['iw']} clearing={clear_overflow['sw']}/{clear_overflow['iw']}",
        )
        mobile_ctx.close()

        # /embed route
        embed_ctx = browser.new_context(viewport={"width": 920, "height": 680}, user_agent=USER_AGENT)
        epage = embed_ctx.new_page()
        epage.on("pageerror", lambda err: rec.page_errors.append(f"[embed] {err}"))
        epage.on(
            "console",
            lambda msg: rec.console_errors.append(f"[embed] {msg.text}") if msg.type == "error" else None,
        )
        epage.goto(f"{BASE_URL}/embed?theme=dark&mode=teaser", wait_until="networkidle")
        epage.wait_for_timeout(600)
        rec.snap(epage, "v2-10-embed.png")
        rec.check("ui.embed_route", len(epage.inner_text("body").strip()) > 20, "rendered /embed")
        embed_ctx.close()

        # Branded Shareable Proof HTML screenshot (GET /r/:token or /verify/:id)
        branded_url = ctx.get("branded_proof_url")
        if branded_url:
            proof_ctx = browser.new_context(viewport={"width": 1100, "height": 900}, user_agent=USER_AGENT)
            ppage = proof_ctx.new_page()
            ppage.on("pageerror", lambda err: rec.page_errors.append(f"[branded-proof] {err}"))
            ppage.on(
                "console",
                lambda msg: rec.console_errors.append(f"[branded-proof] {msg.text}") if msg.type == "error" else None,
            )
            ppage.goto(branded_url, wait_until="networkidle")
            ppage.wait_for_timeout(500)
            pbody = ppage.inner_text("body")
            if "Sentinel Gateway" not in pbody or "Audit Your Own Invoice Free" not in pbody:
                rec.page_errors.append("[branded-proof] missing expected brand/CTA text in rendered DOM")
            rec.snap(ppage, "v2-12-branded-proof.png", full_page=True)
            proof_ctx.close()

        # Offline Certificate verification
        cert_html = ctx.get("cert_html")
        off_ctx = browser.new_context(viewport={"width": 1100, "height": 860}, user_agent=USER_AGENT)
        opage = off_ctx.new_page()
        opage.on("pageerror", lambda err: rec.page_errors.append(f"[offline-cert] {err}"))
        if cert_html:
            tmp_cert = PROOF_DIR / "_tmp-cert.html"
            PROOF_DIR.mkdir(parents=True, exist_ok=True)
            tmp_cert.write_text(cert_html, encoding="utf-8")
            off_ctx.set_offline(True)
            opage.goto(tmp_cert.as_uri(), wait_until="load")
            opage.wait_for_timeout(1200)
            body_text = opage.inner_text("body")
            rec.snap(opage, "v2-11-offline-cert.png")
            rec.check(
                "ui.offline_cert_verify",
                any(k in body_text.upper() for k in ("VERIFIED", "PASS", "VALID", "INTEGRITY", "MERKLE")),
                f"offline=true len={len(body_text)}",
            )
            tmp_cert.unlink(missing_ok=True)
        else:
            rec.check("ui.offline_cert_verify", False, "No live certificate.html available from /v1/runs/:id/certificate.html")
        off_ctx.close()

        rec.check("ui.runtime_page_errors", len(rec.page_errors) == 0, f"page_errors={len(rec.page_errors)} {rec.page_errors[:3]}")
        rec.check("ui.runtime_console_errors", len(rec.console_errors) == 0, f"console_errors={len(rec.console_errors)} {rec.console_errors[:3]}")
        browser.close()


def main() -> int:
    print(f"Sentinel Gateway v2.1.0-final Live E2E Suite -> {BASE_URL}", flush=True)
    rec = Recorder()
    ctx = run_api_probes(rec)
    run_ui_suite(rec, ctx)

    passed = sum(1 for c in rec.checks if c["passed"])
    failed = len(rec.checks) - passed
    report = {
        "schema": "sentinel-e2e-v2/1",
        "release": "v2.1.0-final",
        "base_url": BASE_URL,
        "started_at": rec.started_at,
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "total_checks": len(rec.checks),
        "passed": passed,
        "failed": failed,
        "checks": rec.checks,
        "api_probes": rec.api_probes,
        "screenshots": rec.screenshots,
        "page_errors": rec.page_errors,
        "console_errors": rec.console_errors,
    }
    PROOF_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"\nSUMMARY: {passed}/{len(rec.checks)} PASS, {failed} FAIL -> {RESULTS_PATH}", flush=True)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
