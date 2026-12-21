// Standalone zero-internet, self-verifying HTML5 Evidence Certificate generator (pure TS, zero deps).

import type { InclusionProof, MerkleCheckpoint } from './transparencyLog';

export interface OfflineCertificateInput {
  runId: string;
  title: string;
  redactedPayload: unknown;
  leafHash: string;
  proof: InclusionProof;
  checkpoint: MerkleCheckpoint;
  verdict: string;
  policyIrHash: string;
  disclaimer?: string;
}

const DEFAULT_DISCLAIMER =
  'Self-verifying cryptographic evidence snapshot. Integrity verification confirms inclusion against the embedded checkpoint root hash only — not legal or tax advice.';

/**
 * Strict HTML escaping for all dynamic text nodes and attribute values.
 */
export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safely embeds JSON inside an HTML5 script element, eliminating any possibility of
 * closing-tag breakout, comment-open parsing quirks, or angle-bracket injection.
 */
export function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function verdictBadgeClass(verdict: string): string {
  const upper = verdict.toUpperCase();
  if (upper === 'PASS' || upper === 'VERIFIED' || upper === 'ALLOW') return 'badge-pass';
  if (upper === 'FAIL' || upper === 'VOIDABLE' || upper === 'REJECTED') return 'badge-fail';
  return 'badge-warn';
}

/**
 * Generates a standalone, zero-internet, self-verifying `.html` Evidence Certificate
 * containing an inline ES2020 Web Crypto script that recomputes the RFC 6962 Merkle
 * Inclusion Proof and verifies it offline against `checkpoint.rootHash`.
 */
export function generateOfflineCertificateHtml(input: OfflineCertificateInput): string {
  const disclaimer = input.disclaimer ?? DEFAULT_DISCLAIMER;
  const bundle = {
    runId: input.runId,
    title: input.title,
    verdict: input.verdict,
    policyIrHash: input.policyIrHash,
    leafHash: input.leafHash,
    proof: input.proof,
    checkpoint: input.checkpoint,
    redactedPayload: input.redactedPayload,
  };

  const embeddedJson = escapeJsonForScript(bundle);
  const prettyPayload = escapeHtml(JSON.stringify(input.redactedPayload, null, 2));
  const prettyProof = escapeHtml(JSON.stringify(input.proof, null, 2));

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none';">
<title>${escapeHtml(input.title)} — Evidence Certificate</title>
<style>
  :root {
    --bg: #0b0d10;
    --surface: #12161c;
    --surface-alt: #181d25;
    --border: #262c36;
    --text: #e6ebf2;
    --muted: #98a2b3;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --ok: #10b981;
    --ok-bg: #0a261d;
    --warn: #f59e0b;
    --warn-bg: #2b2009;
    --fail: #ef4444;
    --fail-bg: #2c1012;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 20px;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 14px;
    line-height: 1.5;
  }
  .container {
    max-width: 960px;
    margin: 0 auto;
  }
  header {
    border: 1px solid var(--border);
    background: var(--surface);
    padding: 24px;
    border-radius: 6px;
    margin-bottom: 20px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
  }
  .eyebrow {
    font-family: var(--mono);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    margin: 0 0 6px 0;
  }
  h1 {
    margin: 0 0 6px 0;
    font-size: 20px;
    font-weight: 600;
    color: var(--text);
  }
  .meta-line {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--muted);
  }
  .badge {
    display: inline-block;
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    padding: 5px 10px;
    border-radius: 4px;
    border: 1px solid var(--border);
  }
  .badge-pass { color: var(--ok); background: var(--ok-bg); border-color: #165e46; }
  .badge-fail { color: var(--fail); background: var(--fail-bg); border-color: #6b1d22; }
  .badge-warn { color: var(--warn); background: var(--warn-bg); border-color: #69490f; }
  .card {
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: 6px;
    padding: 20px;
    margin-bottom: 16px;
  }
  .card h2 {
    margin: 0 0 12px 0;
    font-size: 13px;
    font-family: var(--mono);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
  }
  .kv {
    background: var(--surface-alt);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 10px 12px;
  }
  .kv-label {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    margin-bottom: 4px;
  }
  .kv-value {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--text);
    word-break: break-all;
  }
  .verify-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--surface-alt);
    margin-bottom: 12px;
  }
  .verify-bar.ok { border-color: #165e46; background: var(--ok-bg); }
  .verify-bar.bad { border-color: #6b1d22; background: var(--fail-bg); }
  button {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 6px 12px;
    border-radius: 4px;
    cursor: pointer;
  }
  button:hover { border-color: #4b5563; }
  pre {
    margin: 0;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    font-family: var(--mono);
    font-size: 11.5px;
    overflow-x: auto;
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .status-list {
    list-style: none;
    padding: 0;
    margin: 0;
    font-family: var(--mono);
    font-size: 12px;
  }
  .status-list li {
    padding: 4px 0;
    border-bottom: 1px solid var(--border);
  }
  .status-list li:last-child { border-bottom: none; }
  footer {
    font-size: 12px;
    color: var(--muted);
    padding: 12px 4px;
    border-top: 1px solid var(--border);
    margin-top: 20px;
  }
  @media print {
    body { background: #ffffff; color: #111827; padding: 0; }
    header, .card, .kv, .verify-bar, pre {
      background: #ffffff !important;
      color: #111827 !important;
      border-color: #d1d5db !important;
      break-inside: avoid;
    }
    .eyebrow, .meta-line, .kv-label, footer, .card h2 { color: #4b5563 !important; }
    button { display: none; }
    .badge { background: #f3f4f6 !important; color: #111827 !important; border-color: #9ca3af !important; }
  }
</style>
</head>
<body>
<div class="container">
  <header>
    <div>
      <p class="eyebrow">Sentinel Gateway — Offline Evidence Certificate (RFC 6962 / RFC 8785)</p>
      <h1>${escapeHtml(input.title)}</h1>
      <div class="meta-line">Run ID: ${escapeHtml(input.runId)} | Timestamp: ${escapeHtml(input.checkpoint.timestamp)}</div>
    </div>
    <span class="badge ${verdictBadgeClass(input.verdict)}">Verdict: ${escapeHtml(input.verdict)}</span>
  </header>

  <section class="card">
    <h2>Offline Cryptographic Verification</h2>
    <div id="verify-bar" class="verify-bar">
      <strong id="verify-summary">Pending local Web Crypto verification...</strong>
      <button type="button" id="reverify-btn">Re-verify Offline</button>
    </div>
    <ul id="verify-details" class="status-list"></ul>
  </section>

  <section class="card">
    <h2>Digest &amp; Checkpoint Binding</h2>
    <div class="grid">
      <div class="kv">
        <div class="kv-label">Policy IR Hash (SHA-256)</div>
        <div class="kv-value">${escapeHtml(input.policyIrHash)}</div>
      </div>
      <div class="kv">
        <div class="kv-label">Leaf Hash (0x00 || JCS)</div>
        <div class="kv-value">${escapeHtml(input.leafHash)}</div>
      </div>
      <div class="kv">
        <div class="kv-label">Checkpoint Root Hash</div>
        <div class="kv-value">${escapeHtml(input.checkpoint.rootHash)}</div>
      </div>
      <div class="kv">
        <div class="kv-label">Checkpoint Hash &amp; Scheme</div>
        <div class="kv-value">${escapeHtml(input.checkpoint.signatureScheme)} | ${escapeHtml(input.checkpoint.checkpointHash)}</div>
      </div>
      <div class="kv">
        <div class="kv-label">Tree Size / Leaf Index</div>
        <div class="kv-value">${escapeHtml(String(input.checkpoint.treeSize))} / ${escapeHtml(String(input.proof.leafIndex))}</div>
      </div>
      <div class="kv">
        <div class="kv-label">Signature Status</div>
        <div class="kv-value">${escapeHtml(input.checkpoint.signature ? 'Present (Ed25519)' : 'Unsigned SHA-256 checkpoint')}</div>
      </div>
    </div>
  </section>

  <section class="card">
    <h2>RFC 6962 Inclusion Proof</h2>
    <pre>${prettyProof}</pre>
  </section>

  <section class="card">
    <h2>Redacted Evidence Payload</h2>
    <pre>${prettyPayload}</pre>
  </section>

  <footer>${escapeHtml(disclaimer)}</footer>
</div>

<script id="sentinel-evidence-data" type="application/json">${embeddedJson}</script>
<script>
(function () {
  'use strict';

  function compareUtf16(a, b) {
    if (a === b) return 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const d = a.charCodeAt(i) - b.charCodeAt(i);
      if (d !== 0) return d;
    }
    return a.length - b.length;
  }

  function canonicalizeJcs(val) {
    if (val === null || val === undefined) return 'null';
    const t = typeof val;
    if (t === 'boolean') return val ? 'true' : 'false';
    if (t === 'number') return Object.is(val, -0) ? '0' : JSON.stringify(val);
    if (t === 'string') return JSON.stringify(val);
    if (Array.isArray(val)) {
      return '[' + val.map((x) => (x === undefined || typeof x === 'function' ? 'null' : canonicalizeJcs(x))).join(',') + ']';
    }
    if (t === 'object') {
      const keys = Object.keys(val).filter((k) => val[k] !== undefined && typeof val[k] !== 'function').sort(compareUtf16);
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalizeJcs(val[k])).join(',') + '}';
    }
    return 'null';
  }

  function hexToBytes(hex) {
    const clean = String(hex || '').trim().toLowerCase();
    if (!/^[0-9a-f]*$/.test(clean) || clean.length % 2 !== 0) {
      throw new Error('Invalid hex digest');
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  function constantTimeEqHex(a, b) {
    const l = String(a || '').toLowerCase();
    const r = String(b || '').toLowerCase();
    if (l.length === 0 || l.length !== r.length) return false;
    let diff = 0;
    for (let i = 0; i < l.length; i++) {
      diff |= l.charCodeAt(i) ^ r.charCodeAt(i);
    }
    return diff === 0;
  }

  async function sha256(bytes) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return new Uint8Array(digest);
  }

  async function hashNode(left, right) {
    const buf = new Uint8Array(1 + left.byteLength + right.byteLength);
    buf[0] = 0x01;
    buf.set(left, 1);
    buf.set(right, 1 + left.byteLength);
    return sha256(buf);
  }

  async function hashLeaf(payload) {
    const encoded = new TextEncoder().encode(canonicalizeJcs(payload));
    const buf = new Uint8Array(1 + encoded.byteLength);
    buf[0] = 0x00;
    buf.set(encoded, 1);
    return sha256(buf);
  }

  async function verifyOffline() {
    const bar = document.getElementById('verify-bar');
    const summary = document.getElementById('verify-summary');
    const list = document.getElementById('verify-details');
    list.innerHTML = '';

    function addLine(text) {
      const li = document.createElement('li');
      li.textContent = text;
      list.appendChild(li);
    }

    try {
      if (!globalThis.crypto || !crypto.subtle) {
        throw new Error('Web Crypto API is unavailable in this context.');
      }
      const raw = document.getElementById('sentinel-evidence-data').textContent;
      const data = JSON.parse(raw);
      const proof = data.proof;
      const cp = data.checkpoint;

      const cpPayload = {
        schema: 'sentinel-merkle-checkpoint/v1',
        treeSize: cp.treeSize,
        rootHash: String(cp.rootHash).trim().toLowerCase(),
        timestamp: cp.timestamp
      };
      if (cp.keyId) cpPayload.keyId = cp.keyId;

      const cpHashHex = bytesToHex(await sha256(new TextEncoder().encode(canonicalizeJcs(cpPayload))));
      const cpHashOk = constantTimeEqHex(cpHashHex, cp.checkpointHash);
      addLine('Checkpoint canonical SHA-256: ' + (cpHashOk ? 'PASS' : 'FAIL'));

      const sizeMatch = proof.treeSize === cp.treeSize && proof.leafIndex >= 0 && proof.leafIndex < cp.treeSize;
      addLine('Tree size and leaf index bounds: ' + (sizeMatch ? 'PASS' : 'FAIL'));

      let r = hexToBytes(data.leafHash);
      let fn = proof.leafIndex;
      let sn = proof.treeSize - 1;
      let pathValid = true;
      for (const stepHex of proof.auditPath) {
        if (sn === 0) {
          pathValid = false;
          break;
        }
        const step = hexToBytes(stepHex);
        if ((fn & 1) === 1 || fn === sn) {
          r = await hashNode(step, r);
          while ((fn & 1) === 0 && fn !== 0) {
            fn = Math.floor(fn / 2);
            sn = Math.floor(sn / 2);
          }
        } else {
          r = await hashNode(r, step);
        }
        fn = Math.floor(fn / 2);
        sn = Math.floor(sn / 2);
      }
      const computedRoot = bytesToHex(r);
      const rootOk = pathValid && sn === 0 && constantTimeEqHex(computedRoot, cp.rootHash) && constantTimeEqHex(computedRoot, proof.rootHash);
      addLine('RFC 6962 inclusion proof recomputation: ' + (rootOk ? 'PASS' : 'FAIL') + ' (root=' + computedRoot.slice(0, 16) + '...)');

      const leafPayloadHashHex = bytesToHex(await hashLeaf(data.redactedPayload));
      const directLeafMatch = constantTimeEqHex(leafPayloadHashHex, data.leafHash);
      addLine('Direct redacted payload leaf hash match: ' + (directLeafMatch ? 'MATCH' : 'WRAPPED_LEAF (verify outer envelope hash separately)'));

      const ok = cpHashOk && sizeMatch && rootOk;
      bar.className = 'verify-bar ' + (ok ? 'ok' : 'bad');
      summary.textContent = ok
        ? 'VERIFIED OFFLINE: Inclusion proof matches checkpoint root hash.'
        : 'VERIFICATION FAILED: Proof or checkpoint integrity check did not pass.';
    } catch (err) {
      bar.className = 'verify-bar bad';
      summary.textContent = 'VERIFICATION ERROR: ' + (err && err.message ? err.message : String(err));
    }
  }

  document.getElementById('reverify-btn').addEventListener('click', verifyOffline);
  verifyOffline();
})();
</script>
</body>
</html>`;
}
