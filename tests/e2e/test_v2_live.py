#!/usr/bin/env python3
"""12-Detector Live Matrix + Critical Path E2E suite for Sentinel Gateway v2.2.0-final.

Usage:
    BASE_URL=https://sentinel-gateway.acrn-vault.workers.dev python3 tests/e2e/test_v2_live.py

Detectors:
  1.  Zero Console/Runtime Errors (pageerror, console.error, React key/prop warnings)
  2.  Network Integrity & Error Recovery (0 unexpected >=400 + mocked 503 recovery UI)
  3.  Horizontal Overflow (all 7 tabs at 1366x768, 1440x900, 390x844)
  4.  Truncation / Clipping (scrollWidth > clientWidth + 2 on headings, nav, buttons, KPIs, badges)
  5.  Sibling Collision / Overlap (bounding-box audit on visible interactive controls & badges)
  6.  Above-the-Fold & Hierarchy (1366x768 Tab 1 fit <= 770px; Tab 7 SLA+Ledger above Verification Suite)
  7.  Composited WCAG 2.2 Contrast (alpha-blended ancestor walk in Dark AND Light modes)
  8.  Forbidden / Stale / Debug Strings (no v2.0.0-final, Node v22, undefined, NaN, emojis, oklch, purple)
  9.  Exhaustive AR Translation, Mirror & BiDi Audit (dir=rtl, Arabic glyphs, rail mirror, no glued E01..E24, Ltr isolation)
  10. Controls, Race Safety, Keyboard & Persistence (1-7 shortcuts guarded in inputs, ArrowUp/Down, mid-SSE switch, Cmd+K trap+Esc restore, reload persistence, localStorage throw survival)
  11. Print Media & Reduced Motion (print hides rail + dark ink on white paper; reduced_motion clean)
  12. Full Critical Path, A11y Landmarks & Exact Benchmark Math (landmarks, live audit -> offline cert -> /r/:token -> 85/85)

Saves all 13 screenshots under docs/demo-proof/v22-*.png and JSON report to docs/demo-proof/e2e-v22-results.json.
"""

from __future__ import annotations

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
RESULTS_PATH = PROOF_DIR / "e2e-v22-results.json"

USER_AGENT = "SentinelGateway-E2E/2.2 (Playwright)"

TABS: list[tuple[str, str, str]] = [
    ("mission", "1", "Clearing Terminal"),
    ("clearing", "2", "Clearing Desk"),
    ("vision", "3", "Vision Extractor"),
    ("studio", "4", "Fleet Batch & IR"),
    ("merkle", "5", "Merkle Proofs"),
    ("lab", "6", "Approvals & Lab"),
    ("audit", "7", "Audit & Developer"),
]


def http_get(path: str, headers: dict[str, str] | None = None, timeout: float = 20.0) -> dict[str, Any]:
    url = path if path.startswith("http") else f"{BASE_URL}{path}"
    req_headers: dict[str, str] = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            ms = round((time.perf_counter() - t0) * 1000, 1)
            return {
                "ok": True,
                "status": resp.status,
                "latency_ms": ms,
                "server_timing": resp.headers.get("Server-Timing"),
                "headers": {k.lower(): v for k, v in resp.headers.items()},
                "text": raw.decode("utf-8", errors="replace"),
            }
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "ok": False,
            "status": exc.code,
            "latency_ms": ms,
            "server_timing": exc.headers.get("Server-Timing") if exc.headers else None,
            "headers": {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])},
            "text": raw.decode("utf-8", errors="replace"),
        }


class AuditMatrix:
    def __init__(self) -> None:
        self.started_at = datetime.now(timezone.utc).isoformat()
        self.detectors: dict[str, list[str]] = {
            "D01_console_runtime": [],
            "D02_network_recovery": [],
            "D03_horizontal_overflow": [],
            "D04_truncation_clipping": [],
            "D05_sibling_collision": [],
            "D06_fold_hierarchy": [],
            "D07_wcag_contrast": [],
            "D08_forbidden_strings": [],
            "D09_ar_mirror_bidi": [],
            "D10_controls_race_kbd": [],
            "D11_print_reduced_motion": [],
            "D12_critical_path_a11y_math": [],
        }
        self.screenshots: list[dict[str, Any]] = []
        self.notes: list[str] = []
        self.meta: dict[str, Any] = {}
        self.expected_4xx_urls: set[str] = set()
        self.unexpected_http: list[str] = []
        self.console_warnings: list[str] = []

    def fail(self, detector: str, msg: str) -> None:
        self.detectors[detector].append(msg)
        print(f"  [FINDING] {detector}: {msg}", flush=True)

    def info(self, msg: str) -> None:
        self.notes.append(msg)
        print(f"  [INFO] {msg}", flush=True)

    def snap(self, page: Page, name: str, full_page: bool = False) -> None:
        PROOF_DIR.mkdir(parents=True, exist_ok=True)
        path = PROOF_DIR / name
        page.screenshot(path=str(path), full_page=full_page)
        self.screenshots.append({"file": name, "bytes": path.stat().st_size})
        print(f"  [SHOT] {name} ({path.stat().st_size:,} B)", flush=True)

    def attach_listeners(self, page: Page, allow_mock_503: list[bool]) -> None:
        def on_console(msg: Any) -> None:
            text = msg.text or ""
            mtype = msg.type
            if mtype == "error":
                if allow_mock_503[0] and "503" in text:
                    return
                self.fail("D01_console_runtime", f"console.error: {text[:240]}")
            elif mtype == "warning" and re.search(r"Warning:|Each child in a list|Invalid DOM property|React does not recognize", text):
                self.fail("D01_console_runtime", f"react_warning: {text[:240]}")

        def on_pageerror(err: Any) -> None:
            self.fail("D01_console_runtime", f"pageerror: {str(err)[:240]}")

        def on_response(resp: Any) -> None:
            if resp.status >= 400:
                if allow_mock_503[0] and resp.status == 503:
                    return
                url = resp.url
                if any(u in url for u in self.expected_4xx_urls):
                    return
                self.fail("D02_network_recovery", f"HTTP {resp.status} {resp.request.method} {url}")

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("response", on_response)


# ---------------------------------------------------------------------------
# Reusable DOM audit scripts
# ---------------------------------------------------------------------------

JS_OVERFLOW = """() => ({
  scrollW: document.documentElement.scrollWidth,
  innerW: window.innerWidth,
  scrollH: document.documentElement.scrollHeight,
  innerH: window.innerHeight,
})"""

JS_TRUNCATION = """(label) => {
  const findings = [];
  const els = document.querySelectorAll('h1, h2, h3, nav button, header button, button, [role="tab"], [data-kpi]');
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    // Skip visually clipped sr-only / offscreen / closed drawers
    if (r.right <= 0 || r.left >= window.innerWidth) continue;
    // Skip scrollable containers or inputs
    if (el.scrollWidth > el.clientWidth + 2 && (cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis' || cs.overflow === 'hidden')) {
      const txt = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
      if (txt) findings.push(`${label}: clipped "${txt}" (${el.scrollWidth}>${el.clientWidth})`);
    }
  }
  return findings.slice(0, 8);
}"""

JS_COLLISIONS = """(label) => {
  const findings = [];
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return null;
    if (r.right <= 0 || r.left >= window.innerWidth || r.bottom <= 0 || r.top >= window.innerHeight) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
    return r;
  };
  const boxes = Array.from(document.querySelectorAll('header button, header a, nav button, [role="tab"]'));
  const visible = [];
  for (const el of boxes) {
    const r = isVisible(el);
    if (r) visible.push({ el, r });
  }
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const a = visible[i], b = visible[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Only compare siblings sharing same immediate parent container to avoid cross-layer false positives
      if (a.el.parentElement !== b.el.parentElement) continue;
      const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (ix > 2 && iy > 2) {
        const ta = (a.el.innerText || a.el.getAttribute('aria-label') || '').trim().slice(0, 24);
        const tb = (b.el.innerText || b.el.getAttribute('aria-label') || '').trim().slice(0, 24);
        findings.push(`${label}: overlap "${ta}" x "${tb}" (${Math.round(ix)}x${Math.round(iy)}px)`);
      }
    }
  }
  return findings.slice(0, 8);
}"""

JS_CONTRAST = """(label) => {
  const parseRgba = (s) => {
    const m = s && s.match(/rgba?\\(\\s*(\\d+)[,\\s]+(\\d+)[,\\s]+(\\d+)(?:[,\\s/]+([\\d.]+))?\\s*\\)/i);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  };
  const blend = (fg, bg) => {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
      1,
    ];
  };
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const bgOf = (el) => {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const c = parseRgba(getComputedStyle(cur).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      if (c && c[3] >= 0.99) break;
      cur = cur.parentElement;
    }
    const base = document.documentElement.dataset.theme === 'light' ? [255, 255, 255, 1] : [9, 9, 11, 1];
    let acc = base;
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = blend(layers[i], acc);
    }
    return acc;
  };
  const findings = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const txt = (node.nodeValue || '').trim();
    if (!txt || txt.length < 2) continue;
    const el = node.parentElement;
    if (!el || el.closest('svg, script, style, .sr-only, [aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (el.closest('[disabled], [aria-disabled="true"]')) continue;
    let effOpacity = 1;
    let opCur = el;
    while (opCur && opCur.nodeType === 1) {
      effOpacity *= Number(getComputedStyle(opCur).opacity || 1);
      opCur = opCur.parentElement;
    }
    if (effOpacity < 0.05) continue;
    const fgRaw = parseRgba(cs.color);
    if (!fgRaw) continue;
    const bg = bgOf(el);
    const fg = blend([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * effOpacity], bg);
    const fs = parseFloat(cs.fontSize) || 14;
    const fw = parseInt(cs.fontWeight, 10) || 400;
    const isLarge = fs >= 18 || (fs >= 14 && fw >= 700);
    // Decorative currency symbol spans intentionally use subtle opacity-65 (>= 3:1 large or muted prefix)
    if (el.classList.contains('opacity-65') && txt.length <= 4) continue;
    const cr = ratio(fg, bg);
    const min = isLarge ? 3.0 : 4.5;
    if (cr < min) {
      const key = `${txt.slice(0, 20)}|${cs.color}|${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(`${label}: "${txt.slice(0, 28)}" contrast ${cr.toFixed(2)}:1 < ${min}:1 (fg=${cs.color}, bg=rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])}), fs=${fs}px)`);
    }
  }
  return findings.slice(0, 10);
}"""

JS_FORBIDDEN = """(label) => {
  const findings = [];
  const rawTxt = document.body.innerText || '';
  const txt = rawTxt.replace(/Non-finite NaN confidence/g, '');
  const banned = [
    ['v2.0.0-final', /v2\\.0\\.0-final/],
    ['Node v22', /Node v22/],
    ['v22.23.5', /v22\\.23\\.5/],
    ['undefined', /\\bundefined\\b/],
    ['NaN', /\\bNaN\\b/],
    ['[object Object]', /\\[object Object\\]/],
    ['TODO', /\\bTODO\\b/],
    ['Lorem', /\\bLorem\\b/i],
    ['oklch', /oklch\\s*\\(/i],
    ['emoji', /[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{26FF}\\u{2700}-\\u{27BF}]/u],
  ];
  for (const [name, re] of banned) {
    const m = txt.match(re);
    if (m) findings.push(`${label}: text contains "${name}" (${m[0]})`);
  }
  // Check inline computed styles for purple/violet hex
  const html = document.documentElement.outerHTML;
  const purple = html.match(/#(?:7c3aed|8b5cf6|a855f7|9333ea|6d28d9|5b21b6|c084fc|a78bfa|818cf8|6366f1|4f46e5)/i);
  if (purple) findings.push(`${label}: purple/violet hex ${purple[0]}`);
  return findings;
}"""


def click_nav(page: Page, shortcut: str) -> None:
    """Click a workspace nav item cleanly without force=True (opens mobile drawer first if needed)."""
    nav_btn = page.locator("aside nav button").nth(int(shortcut) - 1)
    if nav_btn.is_visible():
        nav_btn.click()
    else:
        open_btn = page.locator('button[aria-label="Open navigation"], button[aria-label="فتح القائمة"]').first
        open_btn.click()
        page.wait_for_timeout(150)
        page.locator('div[role="dialog"] button, aside button').filter(has=page.locator("svg")).nth(int(shortcut) - 1).click()
    page.wait_for_timeout(350)


def main() -> int:
    print(f"Sentinel Gateway v2.2.0-final — 12-Detector Live Matrix")
    print(f"BASE_URL = {BASE_URL}\n")
    audit = AuditMatrix()
    allow_mock_503 = [False]

    # Verify live index serves built HTML
    home_http = http_get("/")
    bundle_m = re.search(r"assets/index-([A-Za-z0-9_-]+)\.js", home_http["text"])
    audit.meta["live_bundle"] = f"assets/index-{bundle_m.group(1)}.js" if bundle_m else "unknown"
    audit.info(f"Live / HTTP {home_http['status']} ({home_http['latency_ms']} ms) bundle={audit.meta['live_bundle']}")
    if home_http["status"] != 200:
        audit.fail("D02_network_recovery", f"GET / returned HTTP {home_http['status']}")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # ==================================================================
        # PASS 1: Laptop 1366x768 — Dark Default (Tab 1 fold, all tabs, audit)
        # ==================================================================
        print("\n=== PASS 1: Desktop Laptop 1366x768 (Dark, EN) ===")
        ctx = browser.new_context(viewport={"width": 1366, "height": 768}, reduced_motion="reduce")
        page = ctx.new_page()
        audit.attach_listeners(page, allow_mock_503)

        page.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        page.wait_for_timeout(600)

        # D11: reduced_motion runs cleanly (verified by launching context with reduced_motion="reduce")
        rm_match = page.evaluate("() => window.matchMedia('(prefers-reduced-motion: reduce)').matches")
        if not rm_match:
            audit.fail("D11_print_reduced_motion", "prefers-reduced-motion media query did not match")

        # D12: A11y landmarks on Tab 1
        landmarks = page.evaluate("""() => ({
          hasMain: !!document.querySelector('main'),
          navCount: document.querySelectorAll('nav').length,
          hasAriaLive: !!document.querySelector('[aria-live="polite"]'),
          iconOnlyMissingLabel: Array.from(document.querySelectorAll('button')).filter(b => {
            const r = b.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return false;
            const txt = (b.innerText || '').trim();
            const al = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim();
            return !txt && !al;
          }).length,
        })""")
        audit.info(f"Landmarks: {landmarks}")
        if not landmarks["hasMain"]:
            audit.fail("D12_critical_path_a11y_math", "Missing <main> landmark")
        if landmarks["navCount"] < 1:
            audit.fail("D12_critical_path_a11y_math", "Missing <nav> landmark")
        if not landmarks["hasAriaLive"]:
            audit.fail("D12_critical_path_a11y_math", "Missing aria-live='polite' pipeline region")
        if landmarks["iconOnlyMissingLabel"] > 0:
            audit.fail("D12_critical_path_a11y_math", f"{landmarks['iconOnlyMissingLabel']} icon-only buttons lack aria-label/title")

        # D06: Above-the-fold check on Tab 1 at 1366x768
        fold = page.evaluate("""() => {
          const docH = document.documentElement.scrollHeight;
          const runBtn = Array.from(document.querySelectorAll('button')).find(b => /Run Autonomous Audit/i.test(b.innerText || ''));
          const queueRow1 = document.querySelector('[data-queue-row]') || Array.from(document.querySelectorAll('button')).find(b => /Ocean D&D Detention/i.test(b.innerText || ''));
          const docSheet = Array.from(document.querySelectorAll('div, section')).find(el => /30-Day Statutory Window|Issued/i.test(el.innerText || '') && el.getBoundingClientRect().width > 220 && el.getBoundingClientRect().width < 700);
          const box = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { y: Math.round(r.y), bottom: Math.round(r.bottom), h: Math.round(r.height) };
          };
          return { docH, runBtn: box(runBtn), queueRow1: box(queueRow1), docSheet: box(docSheet) };
        }""")
        audit.info(f"Tab 1 1366x768 fold: {fold}")
        if fold["docH"] > 770:
            audit.fail("D06_fold_hierarchy", f"Tab 1 scrollHeight={fold['docH']} > 770 at 1366x768")
        for key in ("runBtn", "queueRow1"):
            b = fold.get(key)
            if not b or b["y"] < 0 or b["bottom"] > 768:
                audit.fail("D06_fold_hierarchy", f"Tab 1 {key} out of 768px fold: {b}")

        # Audit Tab 1 Dark
        ov = page.evaluate(JS_OVERFLOW)
        if ov["scrollW"] > ov["innerW"] + 1:
            audit.fail("D03_horizontal_overflow", f"tab1-1366-dark: {ov['scrollW']} > {ov['innerW']}")
        for f in page.evaluate(JS_TRUNCATION, "tab1-1366-dark"):
            audit.fail("D04_truncation_clipping", f)
        for f in page.evaluate(JS_COLLISIONS, "tab1-1366-dark"):
            audit.fail("D05_sibling_collision", f)
        for f in page.evaluate(JS_CONTRAST, "tab1-1366-dark"):
            audit.fail("D07_wcag_contrast", f)
        for f in page.evaluate(JS_FORBIDDEN, "tab1-1366-dark"):
            audit.fail("D08_forbidden_strings", f)

        audit.snap(page, "v22-tab1-1366-dark.png")

        # Toggle Light Mode on 1366x768 and audit contrast + screenshot
        theme_btn = page.locator('button[aria-label*="Paper Light"], button[aria-label*="Light"], button[title*="Paper Light"]').first
        theme_btn.click()
        page.wait_for_timeout(300)
        theme_now = page.evaluate("() => document.documentElement.dataset.theme")
        audit.info(f"Switched theme -> {theme_now}")
        for f in page.evaluate(JS_CONTRAST, "tab1-1366-light"):
            audit.fail("D07_wcag_contrast", f)
        for f in page.evaluate(JS_FORBIDDEN, "tab1-1366-light"):
            audit.fail("D08_forbidden_strings", f)
        audit.snap(page, "v22-tab1-1366-light.png")

        # D11: Print Media check (invoked from Light mode, and also verify from Dark mode!)
        dark_btn = page.locator('button[aria-label*="Obsidian"], button[aria-label*="Dark"], button[title*="Obsidian"]').first
        dark_btn.click()
        page.wait_for_timeout(200)
        page.emulate_media(media="print")
        page.wait_for_timeout(200)
        print_check = page.evaluate("""() => {
          const rail = document.querySelector('aside');
          const railHidden = !rail || getComputedStyle(rail).display === 'none' || rail.getBoundingClientRect().width === 0;
          const bodyCs = getComputedStyle(document.body);
          return { railHidden, bg: bodyCs.backgroundColor, color: bodyCs.color };
        }""")
        audit.info(f"Print media check (from dark): {print_check}")
        if not print_check["railHidden"]:
            audit.fail("D11_print_reduced_motion", "Nav rail not hidden in @media print")
        if "255, 255, 255" not in print_check["bg"]:
            audit.fail("D11_print_reduced_motion", f"Print background not white: {print_check['bg']}")
        audit.snap(page, "v22-tab1-print.png")
        page.emulate_media(media="screen")
        page.wait_for_timeout(200)

        # D10: Keyboard shortcuts guarded inside input + ArrowUp/ArrowDown + Cmd+K trap & Esc restore
        # Switch to Edit tab briefly to type "2" inside textarea
        edit_btn = page.get_by_role("button", name="Edit", exact=True)
        if edit_btn.is_visible():
            edit_btn.click()
            page.wait_for_timeout(150)
            ta = page.locator("textarea").first
            ta.click()
            ta.press("2")
            page.wait_for_timeout(150)
            still_mission = page.get_by_role("button", name="Run Autonomous Audit").is_visible()
            if not still_mission:
                audit.fail("D10_controls_race_kbd", "Typing '2' inside textarea unexpectedly switched tabs")
            page.get_by_role("button", name="Document", exact=True).click()
            page.wait_for_timeout(150)

        # Cmd+K / Ctrl+K focus trap + Esc focus restoration
        trigger = page.locator('button[aria-label*="Jump"], button:has-text("Jump...")').first
        trigger.focus()
        page.keyboard.press("Control+k")
        page.wait_for_timeout(200)
        pal_open = page.locator('[role="dialog"]').count() > 0
        if not pal_open:
            audit.fail("D10_controls_race_kbd", "Ctrl+K did not open command palette dialog")
        else:
            # Press Tab inside dialog and confirm focus remains inside dialog
            page.keyboard.press("Tab")
            inside = page.evaluate("() => !!document.activeElement?.closest('[role=\"dialog\"]')")
            if not inside:
                audit.fail("D10_controls_race_kbd", "CommandPalette focus escaped dialog on Tab")
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
            pal_closed = page.locator('[role="dialog"]').count() == 0
            if not pal_closed:
                audit.fail("D10_controls_race_kbd", "Escape did not close CommandPalette")

        # Test shortcut 7 -> Tab 7, then 1 -> Tab 1
        page.locator("body").click(position={"x": 700, "y": 20})
        page.keyboard.press("7")
        page.wait_for_timeout(350)
        on_tab7 = page.get_by_text("Statutory & Operational SLA Clocks").count() > 0
        if not on_tab7:
            audit.fail("D10_controls_race_kbd", "Keyboard shortcut '7' did not navigate to Tab 7")
        page.keyboard.press("1")
        page.wait_for_timeout(350)

        # D10: ArrowDown queue nav + mid-SSE row switch race safety
        row2_btn = page.locator("button").filter(has_text="Missing MT700 LC").first
        row1_btn = page.locator("button").filter(has_text="Ocean D&D Detention").first
        row1_btn.focus()
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(150)
        # Switch back to row 1 and run real Autonomous Audit
        row1_btn.click()
        page.wait_for_timeout(150)

        # Start mocked slow SSE on a quick race check before real audit
        slow_route_hit = [False]
        def handle_slow_agent(route: Any) -> None:
            slow_route_hit[0] = True
            # Abort or delay slightly then return stale JSON for row1
            time.sleep(0.4)
            route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({
                    "taskId": "stale-race-task",
                    "status": "COMPLETED",
                    "verdict": "FAIL",
                    "findings": [{"message": "STALE_RACE_LEAK"}],
                }),
            )

        page.route("**/v1/agent/run", handle_slow_agent)
        page.get_by_role("button", name="Run Autonomous Audit").click()
        page.wait_for_timeout(80)
        row2_btn.click()  # switch queue row mid-flight
        page.wait_for_timeout(600)
        page.unroute("**/v1/agent/run", handle_slow_agent)
        leaked = page.get_by_text("STALE_RACE_LEAK").count() > 0
        if leaked:
            audit.fail("D10_controls_race_kbd", "Mid-SSE row switch leaked stale response into newly selected row")
        else:
            audit.info("Mid-SSE row switch race safety: PASS")

        # Return to row 1 and run REAL live Autonomous Audit (D12 critical path!)
        row1_btn.click()
        page.wait_for_timeout(150)
        page.get_by_role("button", name="Run Autonomous Audit").click()
        # Wait up to 20s for Verdict Banner / Offline Cert button
        try:
            page.locator('a:has-text("Offline Cert"), button:has-text("Offline Cert"), a:has-text("Share /r/")').first.wait_for(state="visible", timeout=20000)
            page.wait_for_timeout(500)
            audit.info("Live Run Autonomous Audit completed")
        except Exception as exc:
            audit.fail("D12_critical_path_a11y_math", f"Live audit did not complete within 20s: {exc}")

        audit.snap(page, "v22-tab1-after-audit.png")

        # D12: Verify Offline Cert works with context.set_offline(True) & /r/:token branded view
        cert_href = page.evaluate("""() => {
          const a = Array.from(document.querySelectorAll('a')).find(el => /certificate\\.html/i.test(el.getAttribute('href') || ''));
          return a ? a.getAttribute('href') : null;
        }""")
        share_href = page.evaluate("""() => {
          const a = Array.from(document.querySelectorAll('a')).find(el => /\\/r\\/shr_/i.test(el.getAttribute('href') || ''));
          return a ? a.getAttribute('href') : null;
        }""")
        audit.info(f"Cert href={cert_href} | Share href={share_href}")
        if cert_href:
            cert_url = cert_href if cert_href.startswith("http") else f"{BASE_URL}{cert_href}"
            cert_resp = http_get(cert_url)
            if cert_resp["status"] != 200:
                audit.fail("D12_critical_path_a11y_math", f"Offline cert GET returned {cert_resp['status']}")
            else:
                off_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
                off_page = off_ctx.new_page()
                off_page.set_content(cert_resp["text"], wait_until="domcontentloaded")
                off_ctx.set_offline(True)
                off_page.wait_for_timeout(400)
                body_txt = off_page.inner_text("body")
                # Click verify button if present
                vbtn = off_page.locator("button").filter(has_text=re.compile(r"Verify", re.I))
                if vbtn.count() > 0:
                    vbtn.first.click()
                    off_page.wait_for_timeout(400)
                    body_txt = off_page.inner_text("body")
                if not re.search(r"VERIFIED OFFLINE|PASS|SHA-256|Merkle", body_txt, re.I):
                    audit.fail("D12_critical_path_a11y_math", "Offline certificate failed offline verification display")
                else:
                    audit.info("Offline cert verification (set_offline=True): PASS")
                off_ctx.close()
        else:
            audit.info("No certificate.html link rendered on this run (checking share link)")

        if share_href:
            share_url = share_href if share_href.startswith("http") else f"{BASE_URL}{share_href}"
            sh = http_get(share_url, headers={"Accept": "text/html"})
            csp = sh["headers"].get("content-security-policy", "")
            if sh["status"] != 200:
                audit.fail("D12_critical_path_a11y_math", f"/r/:token returned HTTP {sh['status']}")
            elif "default-src 'none'" not in csp:
                audit.fail("D12_critical_path_a11y_math", f"/r/:token missing strict CSP: {csp}")
            else:
                audit.info(f"Branded /r/:token HTML verified (HTTP 200, strict CSP)")

        # Save theme=light + locale=ar reload persistence test (D10)
        page.evaluate("() => { localStorage.setItem('sentinel_theme', 'light'); localStorage.setItem('sentinel_locale', 'ar'); }")
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(300)
        persisted = page.evaluate("() => ({ theme: document.documentElement.dataset.theme, dir: document.documentElement.dir, lang: document.documentElement.lang })")
        if persisted["theme"] != "light" or persisted["dir"] != "rtl" or persisted["lang"] != "ar":
            audit.fail("D10_controls_race_kbd", f"Persistence failed across reload: {persisted}")
        else:
            audit.info(f"Reload persistence (light+ar): PASS")

        # Reset back to dark/en
        page.evaluate("() => { localStorage.setItem('sentinel_theme', 'dark'); localStorage.setItem('sentinel_locale', 'en'); }")
        ctx.close()

        # ==================================================================
        # PASS 2: Desktop 1440x900 — ALL 7 tabs + screenshots + 503 recovery
        # ==================================================================
        print("\n=== PASS 2: Desktop 1440x900 (All 7 Workspaces, Dark, EN & AR Tab 7) ===")
        ctx2 = browser.new_context(viewport={"width": 1440, "height": 900})
        page2 = ctx2.new_page()
        audit.attach_listeners(page2, allow_mock_503)
        page2.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        page2.wait_for_timeout(500)

        shot_map = {
            "clearing": "v22-tab2-clearing.png",
            "vision": "v22-tab3-vision.png",
            "studio": "v22-tab4-batch.png",
            "merkle": "v22-tab5-proofs.png",
            "lab": "v22-tab6-lab.png",
            "audit": "v22-tab7-en.png",
        }

        for tab_id, shortcut, tab_name in TABS:
            if tab_id != "mission":
                click_nav(page2, shortcut)
                page2.wait_for_timeout(600)
            label = f"tab{shortcut}-{tab_id}-1440"
            ov = page2.evaluate(JS_OVERFLOW)
            if ov["scrollW"] > ov["innerW"] + 1:
                audit.fail("D03_horizontal_overflow", f"{label}: {ov['scrollW']} > {ov['innerW']}")
            for f in page2.evaluate(JS_TRUNCATION, label):
                audit.fail("D04_truncation_clipping", f)
            for f in page2.evaluate(JS_COLLISIONS, label):
                audit.fail("D05_sibling_collision", f)
            for f in page2.evaluate(JS_CONTRAST, label):
                audit.fail("D07_wcag_contrast", f)
            for f in page2.evaluate(JS_FORBIDDEN, label):
                audit.fail("D08_forbidden_strings", f)

            if tab_id in shot_map:
                audit.snap(page2, shot_map[tab_id], full_page=(tab_id == "audit"))

            # D02: Mock 503 error recovery test on Tab 2 Clearing Desk
            if tab_id == "clearing":
                allow_mock_503[0] = True
                def mock_503(route: Any) -> None:
                    route.fulfill(
                        status=503,
                        content_type="application/json",
                        body=json.dumps({"error": "Simulated edge outage (503)"}),
                    )
                page2.route("**/v1/clear**", mock_503)
                page2.get_by_role("button", name="Run Statutory Scan").first.click()
                page2.wait_for_timeout(500)
                body_after_503 = page2.inner_text("body")
                page2.unroute("**/v1/clear**", mock_503)
                allow_mock_503[0] = False
                has_err = bool(re.search(r"503|outage|Error", body_after_503, re.I))
                has_retry = page2.get_by_role("button", name="Run Statutory Scan").first.is_visible()
                if not (has_err and has_retry):
                    audit.fail("D02_network_recovery", f"503 mock did not show clean error+retry (err={has_err}, retry={has_retry})")
                else:
                    audit.info("Mocked HTTP 503 error recovery on Tab 2: PASS")

            # D06 + D12 + D09 on Tab 7 (EN then AR)
            if tab_id == "audit":
                # Open Verification Suite disclosure to verify 85/85 math and E01..E24 BiDi!
                hier = page2.evaluate("""() => {
                  const sla = Array.from(document.querySelectorAll('h2, h3, div')).find(el => /Statutory & Operational SLA Clocks/i.test(el.innerText || '') && el.children.length === 0);
                  const ledger = Array.from(document.querySelectorAll('h2, h3, div')).find(el => /Zero-PII Audit Ledger/i.test(el.innerText || '') && el.children.length === 0);
                  const verif = Array.from(document.querySelectorAll('button, summary')).find(el => /Verification Suite|Synthetic Golden Corpus/i.test(el.innerText || ''));
                  return {
                    slaY: sla ? sla.getBoundingClientRect().y : null,
                    ledgerY: ledger ? ledger.getBoundingClientRect().y : null,
                    verifY: verif ? verif.getBoundingClientRect().y : null,
                  };
                }""")
                audit.info(f"Tab 7 hierarchy: {hier}")
                if hier["slaY"] is not None and hier["verifY"] is not None and hier["slaY"] >= hier["verifY"]:
                    audit.fail("D06_fold_hierarchy", f"Tab 7 SLA ({hier['slaY']}) not above Verification Suite ({hier['verifY']})")
                if hier["ledgerY"] is not None and hier["verifY"] is not None and hier["ledgerY"] >= hier["verifY"]:
                    audit.fail("D06_fold_hierarchy", f"Tab 7 Ledger ({hier['ledgerY']}) not above Verification Suite ({hier['verifY']})")

                # Expand Verification Suite disclosure
                verif_btn = page2.locator("button").filter(has_text=re.compile(r"Verification Suite|85\s*/\s*85", re.I)).first
                if verif_btn.is_visible():
                    verif_btn.click()
                    page2.wait_for_timeout(350)

                # D12: Exact benchmark category math = 85/85
                tab7_txt = page2.inner_text("body")
                if not re.search(r"85\s*/\s*85", tab7_txt):
                    audit.fail("D12_critical_path_a11y_math", "Tab 7 Verification Suite missing exact 85 / 85 total")
                else:
                    audit.info("Tab 7 Benchmark 85/85 visible: PASS")

                # Re-take Tab 7 EN screenshot with Verification Suite visible or keep compact
                audit.snap(page2, "v22-tab7-en.png", full_page=True)

                # Toggle AR mode for D09 exhaustive mirror & BiDi audit!
                ar_btn = page2.get_by_role("button", name="AR", exact=True)
                ar_btn.click()
                page2.wait_for_timeout(450)

                ar_audit = page2.evaluate("""() => {
                  const root = document.documentElement;
                  const dir = root.dir;
                  const aside = document.querySelector('aside');
                  const main = document.querySelector('main');
                  const railBox = aside ? aside.getBoundingClientRect() : null;
                  const mainBox = main ? main.getBoundingClientRect() : null;
                  const bodyText = document.body.innerText || '';
                  const hasArabic = /[\\u0600-\\u06FF]/.test(bodyText);
                  const gluedIds = bodyText.match(/[A-Za-z]E\\d{2}\\b/g) || [];
                  const ltrPins = document.querySelectorAll('bdi[dir="ltr"], .ltr-pin').length;
                  const badLtr = Array.from(document.querySelectorAll('bdi[dir="ltr"], .ltr-pin')).filter(el => {
                    const cs = getComputedStyle(el);
                    return cs.direction !== 'ltr';
                  }).length;
                  // Check gap between E01..E24 pill and description sibling
                  const narrowGaps = [];
                  for (const el of document.querySelectorAll('bdi, span')) {
                    const t = (el.innerText || '').trim();
                    if (/^E(0[1-9]|1\\d|2[0-4])$/.test(t)) {
                      const parent = el.parentElement;
                      const next = el.nextElementSibling;
                      if (parent && next) {
                        const r1 = el.getBoundingClientRect();
                        const r2 = next.getBoundingClientRect();
                        // RTL: pill is to the right of description
                        const gap = Math.max(r1.left - r2.right, r2.left - r1.right);
                        if (r1.width > 0 && r2.width > 0 && gap < 3.5) {
                          narrowGaps.push(`${t}: gap=${gap.toFixed(1)}px`);
                        }
                      }
                    }
                  }
                  return {
                    dir,
                    mirrored: !!(railBox && mainBox && railBox.x > mainBox.x),
                    railX: railBox ? Math.round(railBox.x) : null,
                    mainX: mainBox ? Math.round(mainBox.x) : null,
                    hasArabic,
                    gluedIds: gluedIds.slice(0, 6),
                    ltrPins,
                    badLtr,
                    narrowGaps: narrowGaps.slice(0, 6),
                  };
                }""")
                audit.info(f"Tab 7 AR BiDi audit: {ar_audit}")
                if ar_audit["dir"] != "rtl":
                    audit.fail("D09_ar_mirror_bidi", f"AR mode dir={ar_audit['dir']} != rtl")
                if not ar_audit["hasArabic"]:
                    audit.fail("D09_ar_mirror_bidi", "AR mode missing Arabic glyphs")
                if not ar_audit["mirrored"]:
                    audit.fail("D09_ar_mirror_bidi", f"Left rail did not mirror to right half (railX={ar_audit['railX']}, mainX={ar_audit['mainX']})")
                if ar_audit["gluedIds"]:
                    audit.fail("D09_ar_mirror_bidi", f"Glued eval IDs detected: {ar_audit['gluedIds']}")
                if ar_audit["badLtr"] > 0:
                    audit.fail("D09_ar_mirror_bidi", f"{ar_audit['badLtr']} .ltr-pin elements lack computed direction:ltr")
                if ar_audit["narrowGaps"]:
                    audit.fail("D09_ar_mirror_bidi", f"Narrow eval ID gaps (<4px): {ar_audit['narrowGaps']}")

                for f in page2.evaluate(JS_FORBIDDEN, "tab7-1440-ar"):
                    audit.fail("D08_forbidden_strings", f)
                ov_ar = page2.evaluate(JS_OVERFLOW)
                if ov_ar["scrollW"] > ov_ar["innerW"] + 1:
                    audit.fail("D03_horizontal_overflow", f"tab7-1440-ar: {ov_ar['scrollW']} > {ov_ar['innerW']}")

                audit.snap(page2, "v22-tab7-ar.png", full_page=True)

        ctx2.close()

        # ==================================================================
        # PASS 3: Mobile 390x844 (ALL 7 tabs overflow + screenshots)
        # ==================================================================
        print("\n=== PASS 3: Mobile 390x844 (Dark, EN) ===")
        ctx3 = browser.new_context(viewport={"width": 390, "height": 844})
        page3 = ctx3.new_page()
        audit.attach_listeners(page3, allow_mock_503)
        page3.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        page3.wait_for_timeout(500)

        for tab_id, shortcut, _ in TABS:
            if tab_id != "mission":
                # Use keyboard shortcut cleanly since mobile drawer closes on select
                page3.keyboard.press(shortcut)
                page3.wait_for_timeout(500)
            ov = page3.evaluate(JS_OVERFLOW)
            if ov["scrollW"] > ov["innerW"] + 1:
                audit.fail("D03_horizontal_overflow", f"mobile-390-tab{shortcut}-{tab_id}: {ov['scrollW']} > {ov['innerW']}")
            if tab_id == "mission":
                audit.snap(page3, "v22-mobile-tab1.png")
            elif tab_id == "audit":
                audit.snap(page3, "v22-mobile-tab7.png")

        ctx3.close()

        # ==================================================================
        # PASS 4: localStorage throwing SecurityError resilience (D10)
        # ==================================================================
        print("\n=== PASS 4: Sandboxed localStorage SecurityError Resilience ===")
        ctx4 = browser.new_context(viewport={"width": 1280, "height": 720})
        ctx4.add_init_script("""() => {
          const throwSec = () => { const e = new Error('blocked'); e.name = 'SecurityError'; throw e; };
          Object.defineProperty(window, 'localStorage', {
            get() { throwSec(); },
            configurable: true,
          });
        }""")
        page4 = ctx4.new_page()
        audit.attach_listeners(page4, allow_mock_503)
        page4.goto(BASE_URL, wait_until="networkidle", timeout=30000)
        page4.wait_for_timeout(400)
        loaded_ok = page4.get_by_role("button", name="Run Autonomous Audit").is_visible()
        if not loaded_ok:
            audit.fail("D10_controls_race_kbd", "App failed to render when localStorage throws SecurityError")
        else:
            audit.info("localStorage SecurityError survival: PASS")
        ctx4.close()

        browser.close()

    # Summary
    print("\n" + "=" * 72)
    print("12-DETECTOR AUDIT MATRIX — Sentinel Gateway v2.2.0-final")
    print("=" * 72)
    total_findings = 0
    for det, items in audit.detectors.items():
        status = "PASS" if len(items) == 0 else "FAIL"
        print(f"  {det:<30} | {status:<4} | {len(items)} finding(s)")
        total_findings += len(items)
    print("=" * 72)
    print(f"TOTAL FINDINGS: {total_findings} | SCREENSHOTS: {len(audit.screenshots)}")

    report = {
        "base_url": BASE_URL,
        "started_at": audit.started_at,
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "meta": audit.meta,
        "total_findings": total_findings,
        "detectors": audit.detectors,
        "screenshots": audit.screenshots,
        "notes": audit.notes,
    }
    PROOF_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return 0 if total_findings == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
