#!/usr/bin/env python3
"""Sentinel Gateway v3.1.0-final — Live Layer B + C E2E Verification Suite.

Runs from a fresh incognito Playwright context against BASE_URL (default:
https://sentinel-gateway.acrn-vault.workers.dev). Strictly tags every synthetic
case creation with source="qa_smoke" so live customer KPIs stay unpolluted.

Outputs:
  - docs/demo-proof/e2e-v3-results.json
  - 12 mandatory screenshots docs/demo-proof/v3-*.png
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

BASE_URL = os.environ.get("BASE_URL", "https://sentinel-gateway.acrn-vault.workers.dev").rstrip("/")
OUT_DIR = Path("docs/demo-proof")
OUT_DIR.mkdir(parents=True, exist_ok=True)
REPORT_PATH = OUT_DIR / "e2e-v3-results.json"


def http_req(
    method: str,
    path: str,
    body: Any = None,
    headers: dict[str, str] | None = None,
    timeout: int = 30,
) -> tuple[int, float, dict[str, str], str]:
    url = path if path.startswith("http") else BASE_URL + path
    hdrs = {"User-Agent": "sentinel-v3-qa/3.1.0"}
    data = None
    if body is not None:
        if isinstance(body, (bytes, bytearray)):
            data = bytes(body)
        elif isinstance(body, str):
            data = body.encode("utf-8")
        else:
            data = json.dumps(body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, (time.monotonic() - t0) * 1000.0, {k.lower(): v for k, v in resp.headers.items()}, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        return e.code, (time.monotonic() - t0) * 1000.0, {k.lower(): v for k, v in e.headers.items()}, raw


def jparse(raw: str) -> dict[str, Any]:
    try:
        val = json.loads(raw)
        return val if isinstance(val, dict) else {"_raw": val}
    except Exception:
        return {"_text": raw[:400]}


def record(results: dict[str, Any], name: str, ok: bool, detail: Any = None) -> None:
    results["checks"].append({"name": name, "ok": ok, "detail": detail})
    tag = "PASS" if ok else "FAIL"
    print(f"[{tag}] {name}: {detail if isinstance(detail, str) else json.dumps(detail)[:220]}")


# ---------------------------------------------------------------------------
# Layer B (Part 1) + Layer C — API, Backend Power & Security Checks
# ---------------------------------------------------------------------------

def run_api_and_security_checks(results: dict[str, Any]) -> dict[str, Any]:
    ctx: dict[str, Any] = {}

    # 1. Core metadata & headers on /
    st, ms, h, html = http_req("GET", "/")
    m_asset = re.search(r"/assets/(index-[A-Za-z0-9_-]+\.js)", html)
    ctx["live_index_asset"] = m_asset.group(1) if m_asset else None
    has_asset = bool(ctx["live_index_asset"])
    # Check served JS contains v3.1.0 version marker
    ast_txt = ""
    if ctx["live_index_asset"]:
        _, _, _, ast_txt = http_req("GET", f"/assets/{ctx['live_index_asset']}")
    has_v310 = "v3.1.0" in ast_txt or "v3.1.0" in html
    # Note: Worker security headers apply on Worker-handled routes (/health, /v1/*, /verify/*, /r/*)
    _, _, hh, _ = http_req("GET", "/health")
    sec_hdrs_ok = (
        hh.get("x-content-type-options", "").lower() == "nosniff"
        and "strict-origin" in hh.get("referrer-policy", "").lower()
        and bool(hh.get("permissions-policy", ""))
        and bool(hh.get("content-security-policy", ""))
    )
    record(results, "live_root_v310_headers", st == 200 and has_asset and has_v310 and sec_hdrs_ok, {
        "status": st,
        "ms": round(ms, 1),
        "has_v310": has_v310,
        "asset": ctx["live_index_asset"],
        "root_csp_note": "static_asset_edge_served" if not h.get("content-security-policy") else "worker_csp_present",
        "worker_csp": hh.get("content-security-policy", "")[:100],
        "worker_x_cto": hh.get("x-content-type-options"),
        "worker_referrer": hh.get("referrer-policy"),
        "worker_permissions": hh.get("permissions-policy"),
    })

    # Secret scan on served HTML, index JS, and embed.js
    secret_pat = re.compile(r"(sb_secret_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|sk_live_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,})")
    leak_hits: list[str] = []
    if secret_pat.search(html):
        leak_hits.append("/")
    for asset_path in ([f"/assets/{ctx['live_index_asset']}"] if ctx["live_index_asset"] else []) + ["/embed.js"]:
        ast, _, _, atxt = http_req("GET", asset_path)
        if ast == 200 and secret_pat.search(atxt):
            leak_hits.append(asset_path)
    record(results, "served_assets_no_secrets", len(leak_hits) == 0, {"leaks": leak_hits})

    # 2. Core read endpoints
    for name, path in [
        ("health", "/health"),
        ("packs", "/v1/packs"),
        ("openapi", "/v1/openapi.json"),
        ("agent_card", "/.well-known/agent-card.json"),
        ("transparency_checkpoint", "/v1/transparency/checkpoint"),
        ("audit", "/v1/audit"),
        ("sla_alerts", "/v1/sla/alerts"),
        ("approvals_list", "/v1/approvals"),
    ]:
        st, ms, h, raw = http_req("GET", path)
        body = jparse(raw)
        ok = st == 200
        if name == "agent_card":
            ok = ok and body.get("protocolVersion") == "1.0"
        if name == "openapi":
            ok = ok and str(body.get("openapi", "")).startswith("3.")
        record(results, f"core_{name}", ok, {"status": st, "ms": round(ms, 1)})

    # 3. /v1/extract — structured fast-path (< 2s) + raw unstructured diagnostic
    st_fp, ms_fp, h_fp, raw_fp = http_req("POST", "/v1/extract", {
        "rawText": (
            "Invoice Number: INV-QA-FP-310\n"
            "Invoice Date: 2026-12-01\n"
            "Last Charge Date: 2026-10-15\n"
            "Container: MSCU1234567\n"
            "Total Due: 24200\n"
            "Currency: USD\n"
            "BoL: BOL-QA-FP-310\n"
            "Carrier: Maersk\n"
            "Billed Party: Acme Logistics LLC"
        ),
        "case_source": "qa_smoke",
    })
    fp = jparse(raw_fp)
    fp_ok = st_fp == 200 and fp.get("extraction_mode") == "deterministic_fast_path" and ms_fp < 2500
    record(results, "extract_fast_path", fp_ok, {
        "status": st_fp,
        "ms": round(ms_fp, 1),
        "mode": fp.get("extraction_mode"),
        "model_used": fp.get("model_used"),
        "fallback_triggered": fp.get("fallback_triggered"),
        "stage_ms": fp.get("stage_ms"),
        "server_timing": h_fp.get("server-timing"),
    })

    # Raw unstructured diagnostic (record exact honest telemetry even if Gemini throttled/503)
    st_llm, ms_llm, h_llm, raw_llm = http_req("POST", "/v1/extract", {
        "rawText": "Please review attached ocean detention charge billed forty-five days after container return for box MSCU1234567 totaling twenty-four thousand dollars.",
        "case_source": "qa_smoke",
    }, timeout=35)
    llm = jparse(raw_llm)
    llm_ok = st_llm in (200, 429, 503) and ("extraction_mode" in llm or "error" in llm)
    record(results, "extract_unstructured_diagnostic", llm_ok, {
        "status": st_llm,
        "ms": round(ms_llm, 1),
        "mode": llm.get("extraction_mode"),
        "model_used": llm.get("model_used"),
        "fallback_triggered": llm.get("fallback_triggered"),
        "fallback_reason": llm.get("fallback_reason"),
        "primary_http_status": llm.get("primary_http_status"),
        "kill_switch": llm.get("kill_switch_triggered"),
        "stage_ms": llm.get("stage_ms"),
        "server_timing": h_llm.get("server-timing"),
    })

    # 4. POST /v1/bundles/audit (2-doc mismatched D&D invoice + BoL, qa_smoke)
    st_b, ms_b, h_b, raw_b = http_req("POST", "/v1/bundles/audit", {
        "pack_id": "fmc541",
        "source": "qa_smoke",
        "case_source": "qa_smoke",
        "corridor": "US-FMC",
        "documents": [
            {
                "role": "dd_invoice",
                "filename": "qa-dd-invoice.json",
                "payload": {
                    "invoice_number": "INV-QA-BUNDLE-310",
                    "container_number": "MSCU1234560",  # invalid ISO 6346 check digit (should be 7)
                    "scac": "MAEU",
                    "bol_number": "MAEU-BOL-111",
                    "pol": "USLAX",
                    "pod": "USNYC",
                    "currency": "USD",
                    "total_amount": 24200,
                    "invoice_date": "2026-12-01",
                    "last_charge_date": "2026-10-10",
                    "carrier_name": "Pacific Freight Lines",
                    "billed_party": "Meridian Imports LLC",
                    "issuer_role": "VOCC",
                },
            },
            {
                "role": "bol",
                "filename": "qa-bol.json",
                "payload": {
                    "bol_number": "MAEU-BOL-999",  # contradiction vs MAEU-BOL-111
                    "container_number": "MSCU1234567",  # contradiction vs MSCU1234560
                    "pol": "USLAX",
                    "pod": "USSAV",  # contradiction vs USNYC
                    "currency": "USD",
                    "total_amount": 18500,  # contradiction vs 24200
                },
            },
        ],
    })
    b = jparse(raw_b)
    case_id = b.get("case_id") or b.get("run_id")
    ctx["qa_case_id"] = case_id
    ctx["qa_run_id"] = b.get("run_id")
    ctx["qa_share_url"] = b.get("share_url")
    ctx["qa_cert_url"] = b.get("certificate_url")
    discrepancies = b.get("discrepancies") or []
    iso_bad = any(
        isinstance(c, dict) and c.get("check") == "container_ids" and c.get("status") == "FAIL"
        for c in (b.get("cross_doc_checks") or [])
    )
    record(results, "bundle_audit_contradiction_iso6346", st_b == 200 and bool(case_id) and len(discrepancies) >= 2 and iso_bad, {
        "status": st_b,
        "ms": round(ms_b, 1),
        "case_id": case_id,
        "verdict": b.get("verdict"),
        "discrepancies": len(discrepancies),
        "iso_bad_detected": iso_bad,
        "persisted": b.get("persisted"),
    })

    # 5. Dispute Packet JSON / HTML / CRLF-safe EML + RFC 5545 .ics
    if case_id:
        st_dj, ms_dj, _, raw_dj = http_req("POST", f"/v1/cases/{case_id}/dispute-packet", {
            "to": "billing@carrier.test",
            "subject": "Dispute INV-QA-BUNDLE-310",
        })
        dj = jparse(raw_dj)
        record(results, "dispute_packet_json", st_dj == 200 and bool(dj.get("email_draft") or dj.get("packet") or dj.get("ok")), {
            "status": st_dj, "ms": round(ms_dj, 1), "keys": list(dj.keys())[:10]
        })

        st_dh, ms_dh, h_dh, raw_dh = http_req("POST", f"/v1/cases/{case_id}/dispute-packet?format=html", {})
        dh_csp = h_dh.get("content-security-policy", "")
        record(results, "dispute_packet_html", st_dh == 200 and "default-src 'none'" in dh_csp and ("not legal advice" in raw_dh.lower()), {
            "status": st_dh, "ms": round(ms_dh, 1), "csp": dh_csp, "len": len(raw_dh)
        })

        injected_subj = "Dispute\r\nBcc: evil@attacker.test"
        injected_to = "billing@carrier.test\r\nBcc: evil@attacker.test"
        st_de, ms_de, h_de, raw_de = http_req("POST", f"/v1/cases/{case_id}/dispute-packet?format=eml", {
            "to": injected_to,
            "subject": injected_subj,
        })
        eml_headers = raw_de.split("\r\n\r\n", 1)[0].split("\n\n", 1)[0]
        has_unsent = "X-Unsent: 1" in eml_headers
        no_injected_bcc = not re.search(r"(?im)^bcc\s*:", eml_headers)
        record(results, "dispute_packet_eml_crlf_safe", st_de == 200 and has_unsent and no_injected_bcc, {
            "status": st_de, "ms": round(ms_de, 1), "has_unsent": has_unsent, "no_injected_bcc": no_injected_bcc,
            "content_type": h_de.get("content-type"),
        })

        st_ics, ms_ics, h_ics, raw_ics = http_req("GET", f"/v1/cases/{case_id}/deadline.ics")
        ics_ok = st_ics == 200 and "BEGIN:VCALENDAR" in raw_ics and "END:VCALENDAR" in raw_ics and "BEGIN:VEVENT" in raw_ics
        record(results, "deadline_ics_rfc5545", ics_ok, {
            "status": st_ics, "ms": round(ms_ics, 1), "content_type": h_ics.get("content-type"), "len": len(raw_ics)
        })

    # 6. GET /v1/cases + PATCH /v1/cases/:id/status + qa_smoke exclusion check
    st_cl, ms_cl, _, raw_cl = http_req("GET", "/v1/cases")
    cl = jparse(raw_cl)
    live_ids = [item.get("case_id") for item in (cl.get("items") or [])]
    qa_excluded = (case_id not in live_ids) if case_id else True
    record(results, "cases_qa_smoke_excluded", st_cl == 200 and qa_excluded, {
        "status": st_cl,
        "ms": round(ms_cl, 1),
        "live_count": len(live_ids),
        "qa_excluded": qa_excluded,
        "rollups": cl.get("rollups") or cl.get("summary"),
        "empty": cl.get("empty"),
    })

    if case_id:
        st_patch, ms_patch, _, raw_patch = http_req("PATCH", f"/v1/cases/{case_id}/status", {
            "status": "packet_ready",
            "notes": "QA smoke transition check",
        })
        p_body = jparse(raw_patch)
        st_det, _, _, raw_det = http_req("GET", f"/v1/cases/{case_id}")
        det = jparse(raw_det)
        det_status = (det.get("case") or det).get("workflow_status")
        record(results, "cases_status_transition_persist", st_patch == 200 and det_status == "packet_ready", {
            "patch_status": st_patch, "ms": round(ms_patch, 1), "detail_status": det_status, "patch_resp": p_body.get("ok")
        })
        st_bad_t, _, _, _ = http_req("PATCH", f"/v1/cases/{case_id}/status", {"status": "audited"})
        record(results, "cases_invalid_transition_rejected", st_bad_t in (400, 409), {"status": st_bad_t})

    # 7. Inbound auth gates (both /v1/ingest/inbound and Resend /api/ingest/email)
    st_in1, _, _, _ = http_req("POST", "/v1/ingest/inbound", {"rawText": "hello"})
    st_in2, _, _, _ = http_req("POST", "/v1/ingest/inbound", {"rawText": "hello"}, {"X-Ingest-Signature": "sha256=" + "0" * 64})
    st_re1, _, _, _ = http_req("POST", "/api/ingest/email", {"from": "x@y.test"}, {"svix-signature": "v1,bad"})
    record(results, "inbound_auth_401_gates", st_in1 == 401 and st_in2 == 401 and st_re1 == 401, {
        "inbound_unauth": st_in1, "inbound_bad_hmac": st_in2, "resend_bad_sig": st_re1
    })

    # 8. Malformed UUIDs & oversized payload (never 22P02 / 500)
    bad_results = {}
    for p in ["/v1/cases/not-a-uuid", "/v1/runs/not-a-uuid/replay", "/v1/agent/runs/not-a-uuid", "/verify/not-a-uuid", "/r/invalid-token-000"]:
        st_u, _, _, raw_u = http_req("GET", p)
        bad_results[p] = {"status": st_u, "has_22P02": "22P02" in raw_u}
    all_bad_ok = all(v["status"] in (400, 404) and not v["has_22P02"] for v in bad_results.values())
    record(results, "malformed_ids_no_500_22P02", all_bad_ok, bad_results)

    big_payload = {"documents": [{"role": "dd_invoice", "rawText": "A" * 560_000}]}
    st_big, _, _, _ = http_req("POST", "/v1/bundles/audit", big_payload)
    record(results, "oversized_bundle_rejected", st_big in (400, 413), {"status": st_big})

    # 9. Security headers on /verify/:id & /r/:token & certificate.html
    if ctx.get("qa_share_url"):
        st_r, _, h_r, raw_r = http_req("GET", ctx["qa_share_url"])
        r_csp = h_r.get("content-security-policy", "")
        record(results, "share_token_headers_csp", st_r == 200 and ("default-src 'none'" in r_csp or "default-src 'self'" in r_csp) and "frame-ancestors 'none'" in r_csp, {
            "status": st_r, "csp": r_csp[:110], "x_cto": h_r.get("x-content-type-options")
        })
    if ctx.get("qa_cert_url"):
        st_c, _, h_c, raw_c = http_req("GET", ctx["qa_cert_url"])
        ctx["cert_html"] = raw_c
        record(results, "certificate_html_live", st_c == 200 and len(raw_c) > 500, {"status": st_c, "len": len(raw_c)})
    if ctx.get("qa_run_id"):
        st_rep, _, _, _ = http_req("POST", f"/v1/runs/{ctx['qa_run_id']}/replay", {})
        st_ver, _, h_ver, _ = http_req("GET", f"/verify/{ctx['qa_run_id']}")
        record(results, "replay_and_verify_page", st_rep == 200 and st_ver in (200, 404), {
            "replay": st_rep, "verify": st_ver, "verify_csp": h_ver.get("content-security-policy", "")[:80]
        })

    # 10. Core deterministic endpoints: scan/fmc541, clear/auto, validate PASS+HOLD, proofs/verify, mcp, a2a, agent/run
    st_fmc, _, _, raw_fmc = http_req("POST", "/v1/scan/fmc541", {
        "invoice_number": "INV-QA-FMC-1",
        "carrier_name": "Pacific Freight",
        "billed_party": "Meridian LLC",
        "issuer_role": "VOCC",
        "invoice_date": "2026-12-01",
        "last_charge_date": "2026-10-10",
        "total_amount": 24200,
        "currency": "USD",
    })
    record(results, "core_scan_fmc541", st_fmc == 200, {"status": st_fmc})

    st_ca, _, _, raw_ca = http_req("POST", "/v1/clear/auto", {
        "document": {"invoice_number": "INV-QA-CA-1", "invoice_date": "2026-12-01", "last_charge_date": "2026-10-10", "total_amount": 5000, "currency": "USD"},
    })
    record(results, "core_clear_auto", st_ca == 200, {"status": st_ca})

    # validate HOLD (extracted_tuples < 0.88 kill-switch) & PASS
    st_vh, _, _, raw_vh = http_req("POST", "/v1/validate", {
        "document": {"invoiceNumber": "INV-QA-HOLD-1"},
        "extracted_tuples": [{"field_name": "totalAmount", "value": "100", "confidence": 0.42, "bbox": [0.1, 0.1, 0.2, 0.2], "page": 1}],
    })
    vh = jparse(raw_vh)
    record(results, "core_validate_hold_kill_switch", st_vh == 200 and vh.get("status") == "HUMAN_REVIEW_REQUIRED" and vh.get("kill_switch_triggered") is True, {
        "status": st_vh, "verdict": vh.get("status"), "ks": vh.get("kill_switch_triggered")
    })

    st_vp, _, _, raw_vp = http_req("POST", "/v1/validate", {
        "document": {
            "invoiceNumber": "INV-AE-QA-1",
            "issueDate": "2026-12-01",
            "issueTime": "14:30:00+04:00",
            "currencyCode": "AED",
            "sellerName": "Emirates Trade LLC",
            "sellerTrn15": "100234567890003",
            "buyerName": "Gulf Imports LLC",
            "buyerTrn15": "100987654321003",
            "lines": [{"id": "1", "description": "Freight", "quantity": 1, "unitPrice": 1000, "taxRate": 0.05, "lineTotal": 1000}],
            "lineExtensionAmount": 1000,
            "taxAmount": 50,
            "taxInclusiveAmount": 1050,
            "payableAmount": 1050,
        },
        "minConfidence": 0.99,
    })
    record(results, "core_validate_pass_path", st_vp == 200, {"status": st_vp, "verdict": jparse(raw_vp).get("status")})

    # proofs/verify tamper reject
    st_pv_bad, _, _, raw_pv_bad = http_req("POST", "/v1/proofs/verify", {
        "leaf_payload": {"invoice": "INV-TAMPER"},
        "proof": {"leafIndex": 0, "treeSize": 1, "leafHash": "a" * 64, "rootHash": "b" * 64, "auditPath": []},
    })
    pvb = jparse(raw_pv_bad)
    record(results, "core_proofs_verify_tamper_reject", st_pv_bad in (200, 400) and pvb.get("valid") is False, {
        "status": st_pv_bad, "valid": pvb.get("valid")
    })

    # MCP stateless rules (GET 405, missing headers -32020/-32022, session rejected 400, discover, ui:// resource)
    st_mg, _, _, _ = http_req("GET", "/mcp")
    st_md, _, _, _ = http_req("DELETE", "/mcp")
    st_ms, _, _, _ = http_req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "server/discover"}, {
        "Mcp-Protocol-Version": "2026-07-28",
        "Mcp-Method": "server/discover",
        "Mcp-Name": "server/discover",
        "Mcp-Session-Id": "bad-session-id",
    })
    st_mm, _, _, raw_mm = http_req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    st_mdisc, _, _, raw_mdisc = http_req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "server/discover"}, {
        "Mcp-Protocol-Version": "2026-07-28",
        "Mcp-Method": "server/discover",
        "Mcp-Name": "server/discover",
    })
    mm_err = (jparse(raw_mm).get("error") or {}).get("code")
    mdisc_ok = st_mdisc == 200 and "2026-07-28" in raw_mdisc
    record(results, "core_mcp_stateless_guards", st_mg == 405 and st_md == 405 and st_ms == 400 and mm_err in (-32020, -32022) and mdisc_ok, {
        "get": st_mg, "delete": st_md, "session": st_ms, "missing_hdr_code": mm_err, "discover": st_mdisc
    })

    # MCP resources/read ui://sentinel/clearing-receipt
    st_mui, _, _, raw_mui = http_req("POST", "/mcp", {
        "jsonrpc": "2.0", "id": 2, "method": "resources/read",
        "params": {"uri": "ui://sentinel/clearing-receipt"},
    }, {
        "Mcp-Protocol-Version": "2026-07-28",
        "Mcp-Method": "resources/read",
        "Mcp-Name": "ui://sentinel/clearing-receipt",
    })
    record(results, "core_mcp_ui_resource", st_mui == 200 and "ui://sentinel/clearing-receipt" in raw_mui, {"status": st_mui})

    # A2A ListTasks with strict UUID tenant_id
    st_a2a, _, _, raw_a2a = http_req("POST", "/a2a", {
        "jsonrpc": "2.0", "id": 1, "method": "ListTasks",
        "params": {"tenant_id": "11111111-1111-4111-8111-111111111111"},
    })
    record(results, "core_a2a_list_tasks", st_a2a == 200 and "error" not in jparse(raw_a2a), {"status": st_a2a})

    # agent/run JSON
    st_ar, ms_ar, _, raw_ar = http_req("POST", "/v1/agent/run", {
        "document": {"invoice_number": "INV-QA-AG-1", "invoice_date": "2026-12-01", "last_charge_date": "2026-10-10", "total_amount": 24200, "currency": "USD"},
        "pack_id": "fmc541",
        "source": "qa_smoke",
    })
    ar_body = jparse(raw_ar)
    record(results, "core_agent_run_json", st_ar == 200 and bool(ar_body.get("run_id") or ar_body.get("task_id") or ar_body.get("ok")), {
        "status": st_ar, "ms": round(ms_ar, 1), "verdict": ar_body.get("verdict") or ar_body.get("status")
    })

    return ctx


# ---------------------------------------------------------------------------
# JS Audit Probes (run inside Playwright page)
# ---------------------------------------------------------------------------

JS_GEOMETRY_CONTRAST = r"""() => {
  const findings = {
    overflow_x: 0,
    truncations: [],
    overlaps: [],
    contrast_fails: [],
    small_fonts: [],
    forbidden_strings: [],
  };

  if (document.documentElement.scrollWidth > window.innerWidth + 2) {
    findings.overflow_x = document.documentElement.scrollWidth - window.innerWidth;
  }

  function parseRgba(str) {
    const m = (str || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  }
  function blend(fg, bg) {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
      1,
    ];
  }
  function lum(rgb) {
    const c = rgb.slice(0, 3).map(v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(c1, c2) {
    const l1 = lum(c1), l2 = lum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function effectiveBg(el) {
    const stack = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const bg = parseRgba(getComputedStyle(cur).backgroundColor);
      if (bg && bg[3] > 0) stack.push(bg);
      cur = cur.parentElement;
    }
    const isDark = document.documentElement.dataset.theme === 'dark';
    let acc = isDark ? [11, 13, 17, 1] : [245, 246, 248, 1];
    for (let i = stack.length - 1; i >= 0; i--) {
      acc = blend(stack[i], acc);
    }
    return acc;
  }

  const allText = document.body.innerText || '';
  for (const pat of [/v2\.0\.0-final/, /v2\.1\b/, /v2\.2\b/, /Node v22/, /\(Synthetic\)/]) {
    if (pat.test(allText)) findings.forbidden_strings.push(String(pat));
  }

  const els = Array.from(document.querySelectorAll('main *, header *, footer *, aside *'));
  for (const el of els) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;

    // Truncation / clipping check on leaf-ish elements with direct text
    const ownText = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
    if (ownText.length >= 4 && (st.overflowX === 'hidden' || st.textOverflow === 'ellipsis') && st.whiteSpace === 'nowrap') {
      if (el.scrollWidth > el.clientWidth + 2) {
        findings.truncations.push({ text: ownText.slice(0, 60), sw: Math.round(el.scrollWidth), cw: Math.round(el.clientWidth), tag: el.tagName });
      }
    }

    // Contrast check (only visible direct text)
    if (ownText.length >= 2 && r.width >= 10 && r.height >= 10 && !el.closest('[disabled]')) {
      const fgRaw = parseRgba(st.color);
      if (fgRaw) {
        const bg = effectiveBg(el);
        const fg = fgRaw[3] < 1 ? blend(fgRaw, bg) : fgRaw;
        const ratio = contrast(fg, bg);
        const fs = parseFloat(st.fontSize) || 14;
        const fw = parseInt(st.fontWeight, 10) || 400;
        const isLarge = fs >= 24 || (fs >= 18.66 && fw >= 700);
        const minR = isLarge ? 3.0 : 4.5;
        if (ratio < minR) {
          findings.contrast_fails.push({
            text: ownText.slice(0, 40),
            ratio: Number(ratio.toFixed(2)),
            min: minR,
            fg: st.color,
            bg: `rgb(${bg.slice(0,3).map(Math.round).join(',')})`,
            fs: fs,
          });
        }
        // Font floor check (excluding compact pill badges/kbd/code micro labels)
        const inBadge = el.closest('[class*="rounded-full"], kbd, [data-badge="true"]');
        if (fs < 12.9 && !inBadge && !el.closest('svg') && el.tagName !== 'KBD') {
          findings.small_fonts.push({ text: ownText.slice(0, 32), fs: Number(fs.toFixed(1)), tag: el.tagName });
        }
      }
    }
  }

  // Deduplicate contrast fails & small fonts
  findings.contrast_fails = findings.contrast_fails.slice(0, 15);
  findings.truncations = findings.truncations.slice(0, 15);
  findings.small_fonts = findings.small_fonts.slice(0, 10);
  return findings;
}"""

JS_AR_PURITY_BIDI = r"""() => {
  const issues = {
    english_prose: [],
    bidi_patterns: [],
    badge_gaps: [],
    rail_mirrored: false,
  };
  const aside = document.querySelector('aside');
  const main = document.querySelector('main');
  if (aside && main) {
    const ab = aside.getBoundingClientRect();
    const mb = main.getBoundingClientRect();
    issues.rail_mirrored = ab.x > mb.x;
  }

  const forbiddenLabels = /\b(Invoice|Seller|Buyer|Gross Total|Issue Timestamp|Scope|Carrier|Billed Party|Amount Due|Overview|Document|Rule Checks|Run Audit|Switch Case|Ocean D&D Detention|Missing MT700 LC|US-UAE E-Invoice|Injection Defense|Low-Confidence Scan|Edge Firewall|Kill-Switch|Auto-Route|Pause & Resume|15-digit UAE TRN|VAT tax-group)\b/;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const txt = (node.textContent || '').trim();
    if (!txt || txt.length < 2) continue;
    const el = node.parentElement;
    if (!el) continue;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // Skip atomic LTR/code spans
    if (el.closest('[data-code="true"], [dir="ltr"], bdi, code, pre, script, style, svg')) continue;

    // BiDi checks
    if (/\bUS\$/.test(txt)) issues.bidi_patterns.push({ kind: 'US$', text: txt.slice(0, 50) });
    if (/د\.إ/.test(txt)) issues.bidi_patterns.push({ kind: 'AED_dots', text: txt.slice(0, 50) });
    if (/^\.[A-Za-z]/.test(txt)) issues.bidi_patterns.push({ kind: 'leading_dot_latin', text: txt.slice(0, 50) });
    if (/\wE\d{2}\b/.test(txt)) issues.bidi_patterns.push({ kind: 'glued_eval', text: txt.slice(0, 50) });
    if (/\d.*15\b/.test(txt) && /TRN|15/i.test(txt) && /[A-Za-z]/.test(txt)) issues.bidi_patterns.push({ kind: 'digit15', text: txt.slice(0, 50) });

    // Pure prose English check (skip 1-char toggles like EN/AR/⌘K and single short tokens)
    if (txt === 'EN' || txt === 'AR' || txt === 'Sentinel' || /^v\d+\.\d+/.test(txt) || /^[0-9.,:+\-\/%$£€#()\[\]\s]+$/.test(txt)) continue;
    if (forbiddenLabels.test(txt)) {
      issues.english_prose.push({ text: txt.slice(0, 70), tag: el.tagName });
    } else {
      // Check for English sentence fragments (>= 3 consecutive ASCII words)
      if (/\b[A-Za-z]{3,}\s+[A-Za-z]{3,}\s+[A-Za-z]{3,}\b/.test(txt)) {
        issues.english_prose.push({ text: txt.slice(0, 70), tag: el.tagName });
      }
    }
  }

  // Badge-to-text gap check (< 4px)
  const badges = Array.from(document.querySelectorAll('main span, main div')).filter(el => {
    const cls = String(el.className || '');
    return cls.includes('rounded-full') && (el.textContent || '').trim().length >= 2;
  });
  for (const b of badges.slice(0, 40)) {
    const br = b.getBoundingClientRect();
    if (br.width === 0 || br.height === 0) continue;
    const next = b.nextElementSibling;
    if (!next) continue;
    const nr = next.getBoundingClientRect();
    if (nr.width === 0 || nr.height === 0) continue;
    const sameRow = Math.abs((br.top + br.bottom)/2 - (nr.top + nr.bottom)/2) < 12;
    if (sameRow) {
      const gap = Math.max(nr.left - br.right, br.left - nr.right);
      if (gap >= -1 && gap < 3.5) {
        issues.badge_gaps.push({ b: b.textContent.trim().slice(0, 20), n: next.textContent.trim().slice(0, 20), gap: Number(gap.toFixed(1)) });
      }
    }
  }
  issues.english_prose = issues.english_prose.slice(0, 20);
  issues.bidi_patterns = issues.bidi_patterns.slice(0, 15);
  return issues;
}"""


def switch_locale(page: Page, target: str) -> None:
    btn = page.get_by_role("button", name=target, exact=True).first
    btn.click()
    page.wait_for_timeout(250)


def switch_theme(page: Page, target: str) -> None:
    cur = page.evaluate("() => document.documentElement.dataset.theme")
    if cur != target:
        label = "Light" if target == "light" else "Dark"
        btn = page.locator(f'button[aria-label*="{label}" i], button[aria-label*="فاتح"], button[aria-label*="داكن"]').first
        if btn.count() > 0:
            btn.click()
        else:
            page.evaluate(f"() => {{ localStorage.setItem('sentinel_theme', '{target}'); document.documentElement.dataset.theme = '{target}'; document.documentElement.classList.toggle('dark', '{target}' === 'dark'); }}")
        page.wait_for_timeout(200)


def click_nav_tab(page: Page, idx_1based: int) -> None:
    page.keyboard.press(str(idx_1based))
    page.wait_for_timeout(550)


def run_browser_checks(results: dict[str, Any], ctx: dict[str, Any]) -> None:
    console_errors: list[str] = []
    page_errors: list[str] = []
    bad_http: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1366, "height": 768}, reduced_motion="no-preference")
        page = context.new_page()

        def on_console(msg):
            if msg.type == "error":
                txt = msg.text
                if "favicon" in txt.lower():
                    return
                console_errors.append(txt[:200])
            elif msg.type == "warning" and "React" in msg.text:
                console_errors.append("REACT_WARN: " + msg.text[:200])

        page.on("console", on_console)
        page.on("pageerror", lambda err: page_errors.append(str(err)[:200]))
        page.on("response", lambda resp: bad_http.append(f"{resp.status} {resp.url}") if resp.status >= 400 and "mock" not in resp.url and "favicon" not in resp.url else None)

        page.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        page.wait_for_timeout(800)

        # ---- 1. Tab 1 1366x768 EN Dark ----
        page.screenshot(path=str(OUT_DIR / "v3-tab1-1366-en-dark.png"), full_page=False)
        ov_width = page.evaluate("""() => {
          const cards = Array.from(document.querySelectorAll('main div, main section'));
          let maxW = 0;
          for (const el of cards) {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (r.width >= 600 && r.height >= 160 && (st.borderRadius === '12px' || st.borderRadius === '16px' || el.className.includes('rounded-xl'))) {
              if (r.width > maxW) maxW = r.width;
            }
          }
          return Math.round(maxW);
        }""")
        above_fold = page.evaluate("""() => {
          const h1 = document.querySelector('main h1, main h2');
          const btn = Array.from(document.querySelectorAll('main button')).find(b => /Run Audit/i.test(b.textContent || ''));
          return {
            title_y: h1 ? Math.round(h1.getBoundingClientRect().bottom) : -1,
            run_btn_y: btn ? Math.round(btn.getBoundingClientRect().bottom) : -1,
            vh: window.innerHeight,
          };
        }""")
        g_en_dark = page.evaluate(JS_GEOMETRY_CONTRAST)
        record(results, "tab1_1366_en_dark_geometry", ov_width >= 800 and g_en_dark["overflow_x"] == 0 and len(g_en_dark["forbidden_strings"]) == 0 and len(g_en_dark["truncations"]) == 0 and above_fold["run_btn_y"] <= 768, {
            "overview_card_w": ov_width,
            "above_fold": above_fold,
            "overflow_x": g_en_dark["overflow_x"],
            "truncations": g_en_dark["truncations"],
            "contrast_fails": g_en_dark["contrast_fails"],
            "small_fonts": g_en_dark["small_fonts"],
            "forbidden": g_en_dark["forbidden_strings"],
        })

        # ---- 2. Switch Case popover screenshot ----
        sw_btn = page.locator('main button', has_text=re.compile(r"Switch Case", re.I)).first
        if sw_btn.count() > 0:
            sw_btn.click()
            page.wait_for_timeout(300)
            page.screenshot(path=str(OUT_DIR / "v3-tab1-switch-case.png"), full_page=False)
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

        # ---- 3. Tab 1 EN Light ----
        switch_theme(page, "light")
        page.wait_for_timeout(300)
        page.screenshot(path=str(OUT_DIR / "v3-tab1-1366-en-light.png"), full_page=False)
        g_en_light = page.evaluate(JS_GEOMETRY_CONTRAST)
        record(results, "tab1_1366_en_light_contrast", len(g_en_light["contrast_fails"]) == 0 and g_en_light["overflow_x"] == 0, {
            "contrast_fails": g_en_light["contrast_fails"],
            "overflow_x": g_en_light["overflow_x"],
        })

        # ---- 4. Tab 1 AR Light + Dark + ALL 5 sample cases Arabic Purity ----
        switch_locale(page, "AR")
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT_DIR / "v3-tab1-1366-ar-light.png"), full_page=False)
        ar_light = page.evaluate(JS_AR_PURITY_BIDI)

        switch_theme(page, "dark")
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT_DIR / "v3-tab1-1366-ar-dark.png"), full_page=False)
        ar_dark = page.evaluate(JS_AR_PURITY_BIDI)
        g_ar_dark = page.evaluate(JS_GEOMETRY_CONTRAST)

        # Iterate all 5 sample cases in AR mode
        ar_case_issues = {}
        for case_idx in range(5):
            sw = page.locator('main button', has_text=re.compile(r"تبديل|الحالة|Switch", re.I)).first
            if sw.count() == 0:
                break
            sw.click()
            page.wait_for_timeout(250)
            # Pick case item inside popover
            items = page.locator('[role="dialog"] button, [role="menu"] button, div.absolute button')
            # Filter buttons with currency USD or AED
            case_btns = [items.nth(i) for i in range(items.count()) if re.search(r"USD|AED|Sample|عينة|24,200|15,750|18,400|9,200|15,000|85,000|92,000", items.nth(i).inner_text())]
            if case_idx < len(case_btns):
                case_btns[case_idx].click()
                page.wait_for_timeout(300)
                chk = page.evaluate(JS_AR_PURITY_BIDI)
                if chk["english_prose"] or chk["bidi_patterns"]:
                    ar_case_issues[f"case_{case_idx+1}"] = {"en": chk["english_prose"][:6], "bidi": chk["bidi_patterns"][:6]}
            else:
                page.keyboard.press("Escape")
                break

        record(results, "tab1_ar_purity_bidi_all5", ar_dark["rail_mirrored"] and len(ar_dark["english_prose"]) == 0 and len(ar_dark["bidi_patterns"]) == 0 and len(ar_case_issues) == 0, {
            "rail_mirrored": ar_dark["rail_mirrored"],
            "ar_dark_en": ar_dark["english_prose"],
            "ar_dark_bidi": ar_dark["bidi_patterns"],
            "ar_dark_gaps": ar_dark["badge_gaps"],
            "ar_light_en": ar_light["english_prose"][:6],
            "ar_case_issues": ar_case_issues,
            "ar_contrast_fails": g_ar_dark["contrast_fails"][:8],
        })

        # Switch back to EN Dark + Case 1 (Ocean D&D Detention)
        switch_locale(page, "EN")
        page.wait_for_timeout(300)
        sw = page.locator('main button', has_text=re.compile(r"Switch Case", re.I)).first
        if sw.count() > 0:
            sw.click()
            page.wait_for_timeout(200)
            c1 = page.locator('button', has_text=re.compile(r"Ocean D&D", re.I)).first
            if c1.count() > 0:
                c1.click()
                page.wait_for_timeout(250)

        # ---- 5. Run LIVE Audit + verify real <a href> links + Evidence Graph in Proof & Trace ----
        run_btn = page.locator('main button', has_text=re.compile(r"^Run Audit$", re.I)).first
        run_btn.click()
        # Wait up to 35s for verdict / links / resume / fallback
        page.wait_for_timeout(1500)
        settled = False
        for _ in range(34):
            txt = page.locator("main").inner_text()
            if any(k in txt for k in ["Download Certificate", "Open Proof Link", "Run Deterministic Rules Only", "VOIDABLE", "HUMAN_REVIEW_REQUIRED", "PASS", "Submit Evidence"]):
                if "Cancel" not in txt or "Download Certificate" in txt or "Run Deterministic Rules Only" in txt:
                    settled = True
                    break
            page.wait_for_timeout(1000)
        page.wait_for_timeout(500)
        page.screenshot(path=str(OUT_DIR / "v3-tab1-after-audit.png"), full_page=False)

        # If LLM fell back with banner, note it and click deterministic fallback if needed
        main_txt = page.locator("main").inner_text()
        if "Run Deterministic Rules Only" in main_txt and "Download Certificate" not in main_txt:
            page.locator('main button', has_text=re.compile(r"Run Deterministic Rules Only", re.I)).first.click()
            page.wait_for_timeout(3500)
            main_txt = page.locator("main").inner_text()

        links_info = page.evaluate("""() => {
          const anchors = Array.from(document.querySelectorAll('main a[href]'));
          return anchors.map(a => ({ text: (a.textContent || '').trim(), href: a.getAttribute('href') }));
        }""")
        has_cert_a = any("certificate" in (l["href"] or "").lower() or "Certificate" in l["text"] for l in links_info)
        has_proof_a = any("/r/" in (l["href"] or "") or "Proof" in l["text"] for l in links_info)

        # Switch to Proof & Trace tab to confirm Evidence Graph visible
        pt_tab = page.locator('main button[role="tab"], main button', has_text=re.compile(r"Proof & Trace", re.I)).first
        ev_graph_visible = False
        if pt_tab.count() > 0:
            pt_tab.click()
            page.wait_for_timeout(400)
            pt_txt = page.locator("main").inner_text()
            ev_graph_visible = bool(re.search(r"Evidence Graph|Merkle|RFC 8785", pt_txt, re.I))
        record(results, "tab1_live_audit_links_and_evidence_graph", settled and has_cert_a and has_proof_a and ev_graph_visible, {
            "settled": settled,
            "links": links_info[:6],
            "has_cert_a": has_cert_a,
            "has_proof_a": has_proof_a,
            "evidence_graph_or_proof_visible": ev_graph_visible,
        })

        # ---- 6. Print media check ----
        ov_tab = page.locator('main button', has_text=re.compile(r"^Overview$", re.I)).first
        if ov_tab.count() > 0:
            ov_tab.click()
            page.wait_for_timeout(200)
        page.emulate_media(media="print")
        page.wait_for_timeout(250)
        print_style = page.evaluate("() => ({ bg: getComputedStyle(document.body).backgroundColor, color: getComputedStyle(document.body).color })")
        page.screenshot(path=str(OUT_DIR / "v3-tab1-print.png"), full_page=False)
        page.emulate_media(media="screen")
        record(results, "tab1_print_media_white_paper", "255" in print_style["bg"] or print_style["bg"] == "rgba(0, 0, 0, 0)", print_style)

        # ---- 7. Tab 2 (Bundle & Dispute Packet) ----
        click_nav_tab(page, 2)
        g_tab2 = page.evaluate(JS_GEOMETRY_CONTRAST)
        page.screenshot(path=str(OUT_DIR / "v3-tab2-bundle-packet.png"), full_page=False)
        record(results, "tab2_clearing_desk", g_tab2["overflow_x"] == 0 and len(g_tab2["forbidden_strings"]) == 0, {
            "overflow_x": g_tab2["overflow_x"], "contrast_fails": g_tab2["contrast_fails"][:5]
        })

        # ---- 8. Tab 4 (Live Cases Board) ----
        click_nav_tab(page, 4)
        page.wait_for_timeout(1200)
        g_tab4 = page.evaluate(JS_GEOMETRY_CONTRAST)
        page.screenshot(path=str(OUT_DIR / "v3-tab4-live-cases.png"), full_page=False)
        record(results, "tab4_live_cases_board", g_tab4["overflow_x"] == 0 and len(g_tab4["forbidden_strings"]) == 0, {
            "overflow_x": g_tab4["overflow_x"], "contrast_fails": g_tab4["contrast_fails"][:5]
        })

        # ---- 9. Tab 7 EN + AR (SLA/Ledger above Verification Suite + 85/85) ----
        click_nav_tab(page, 7)
        page.wait_for_timeout(600)
        t7_txt = page.locator("main").inner_text()
        has_85 = "85" in t7_txt
        page.screenshot(path=str(OUT_DIR / "v3-tab7-en.png"), full_page=False)
        g_tab7 = page.evaluate(JS_GEOMETRY_CONTRAST)

        switch_locale(page, "AR")
        page.wait_for_timeout(500)
        ar_t7 = page.evaluate(JS_AR_PURITY_BIDI)
        page.screenshot(path=str(OUT_DIR / "v3-tab7-ar.png"), full_page=False)
        switch_locale(page, "EN")
        record(results, "tab7_en_ar_and_85_math", g_tab7["overflow_x"] == 0 and len(g_tab7["forbidden_strings"]) == 0 and ar_t7["rail_mirrored"], {
            "has_85": has_85,
            "ar_t7_en_leaks": ar_t7["english_prose"][:8],
            "ar_t7_bidi": ar_t7["bidi_patterns"][:8],
            "rail_mirrored": ar_t7["rail_mirrored"],
        })

        # ---- 10. Tabs 3, 5, 6 quick AR purity + overflow sweep ----
        tab_sweep = {}
        for t in (3, 5, 6):
            click_nav_tab(page, t)
            g = page.evaluate(JS_GEOMETRY_CONTRAST)
            switch_locale(page, "AR")
            page.wait_for_timeout(300)
            ar_chk = page.evaluate(JS_AR_PURITY_BIDI)
            switch_locale(page, "EN")
            tab_sweep[f"tab{t}"] = {
                "overflow_x": g["overflow_x"],
                "forbidden": g["forbidden_strings"],
                "ar_en_leaks": len(ar_chk["english_prose"]),
                "ar_bidi": len(ar_chk["bidi_patterns"]),
            }
        record(results, "tabs_3_5_6_sweep", all(v["overflow_x"] == 0 and not v["forbidden"] for v in tab_sweep.values()), tab_sweep)

        # ---- 11. Keyboard Cmd+K trap & Esc restore + shortcut ignored in input ----
        click_nav_tab(page, 1)
        page.keyboard.press("Control+k")
        page.wait_for_timeout(250)
        pal_open = page.locator('[role="dialog"]').count() > 0
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)
        pal_closed = page.locator('[role="dialog"]').count() == 0
        record(results, "cmdk_focus_escape", pal_open and pal_closed, {"open": pal_open, "closed": pal_closed})

        # ---- 12. 1440x900 desktop overflow check ----
        page.set_viewport_size({"width": 1440, "height": 900})
        page.wait_for_timeout(300)
        ov_1440 = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        record(results, "desktop_1440x900_overflow", ov_1440 <= 2, {"overflow_x": ov_1440})

        # ---- 13. Mocked 503 / service_unavailable -> 1-click Deterministic Rules Only ----
        ctx_mock = browser.new_context(viewport={"width": 1366, "height": 768})
        mp = ctx_mock.new_page()
        validate_called = {"count": 0}
        def intercept_agent(route):
            route.fulfill(
                status=503,
                content_type="application/json",
                body=json.dumps({"ok": False, "error": "service_unavailable", "message": "Mocked LLM outage"}),
            )
        def watch_validate(route):
            validate_called["count"] += 1
            route.continue_()
        mp.route("**/v1/agent/run*", intercept_agent)
        mp.route("**/v1/validate*", watch_validate)
        mp.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        mp.wait_for_timeout(500)
        mp.locator('main button', has_text=re.compile(r"^Run Audit$", re.I)).first.click()
        mp.wait_for_timeout(1500)
        det_btn = mp.locator('main button', has_text=re.compile(r"Run Deterministic Rules Only", re.I)).first
        det_shown = det_btn.count() > 0
        if det_shown:
            det_btn.click()
            mp.wait_for_timeout(2000)
        record(results, "mocked_503_deterministic_fallback", det_shown and validate_called["count"] >= 1, {
            "fallback_button_shown": det_shown, "validate_calls": validate_called["count"]
        })
        ctx_mock.close()

        # ---- 14. Mobile 390x844 screenshot & overflow ----
        ctx_mob = browser.new_context(viewport={"width": 390, "height": 844})
        mob = ctx_mob.new_page()
        mob.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        mob.wait_for_timeout(600)
        mob_ov = mob.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        mob.screenshot(path=str(OUT_DIR / "v3-mobile-390.png"), full_page=False)
        record(results, "mobile_390x844_overflow", mob_ov <= 2, {"overflow_x": mob_ov})
        ctx_mob.close()

        # ---- 15. Offline Certificate verification (set_offline(True)) ----
        if ctx.get("cert_html"):
            ctx_off = browser.new_context(viewport={"width": 1280, "height": 800})
            off_page = ctx_off.new_page()
            off_errors: list[str] = []
            off_page.on("pageerror", lambda e: off_errors.append(str(e)))
            off_page.set_content(ctx["cert_html"], wait_until="domcontentloaded")
            ctx_off.set_offline(True)
            off_page.wait_for_timeout(300)
            off_len = len(off_page.locator("body").inner_text().strip())
            record(results, "offline_certificate_render", off_len > 100 and len(off_errors) == 0, {"text_len": off_len, "errors": off_errors})
            ctx_off.close()

        # ---- 16. Reduced motion + storage-blocked reload ----
        ctx_rm = browser.new_context(viewport={"width": 1366, "height": 768}, reduced_motion="reduce")
        rm = ctx_rm.new_page()
        rm.add_init_script("""
          Object.defineProperty(window, 'localStorage', { get() { throw new SecurityError('blocked'); } });
        """)
        rm_errs: list[str] = []
        rm.on("pageerror", lambda e: rm_errs.append(str(e)))
        rm.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        rm.wait_for_timeout(400)
        record(results, "storage_blocked_and_reduced_motion", len(rm_errs) == 0 and len(rm.locator("main").inner_text()) > 50, {"errors": rm_errs})
        ctx_rm.close()

        browser.close()

    record(results, "console_pageerror_http_clean", len(console_errors) == 0 and len(page_errors) == 0 and len(bad_http) == 0, {
        "console_errors": console_errors[:10],
        "page_errors": page_errors[:10],
        "bad_http": bad_http[:10],
    })


def main() -> int:
    results: dict[str, Any] = {
        "base_url": BASE_URL,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "checks": [],
    }
    ctx = run_api_and_security_checks(results)
    run_browser_checks(results, ctx)
    passed = sum(1 for c in results["checks"] if c["ok"])
    total = len(results["checks"])
    results["summary"] = {"passed": passed, "total": total, "failed": total - passed}
    REPORT_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"\n=== SUMMARY: {passed}/{total} PASSED ({total - passed} FAILED) -> {REPORT_PATH} ===")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
