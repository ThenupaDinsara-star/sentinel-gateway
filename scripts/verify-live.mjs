#!/usr/bin/env node
/**
 * Sentinel Gateway v4.2.0-freeze — Automated Live Edge Audit Harness
 * Zero-dependency Node 20+ ESM script. Exits 0 only if every check passes.
 */
import { createHash } from 'node:crypto';

const BASE = (process.argv[2] || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');
const results = [];

async function sha256Hex(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

async function check(name, fn) {
  const t0 = performance.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Math.round(performance.now() - t0), detail: detail || 'ok' });
  } catch (err) {
    results.push({
      name,
      ok: false,
      ms: Math.round(performance.now() - t0),
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// 1. /api/v4/health
await check('1. GET /api/v4/health', async () => {
  const r = await fetch(`${BASE}/api/v4/health`);
  assert(r.status === 200, `HTTP ${r.status}`);
  const j = await r.json();
  assert(j.status === 'ok', `status=${j.status}`);
  assert(j.ledgerBound === true, `ledgerBound=${j.ledgerBound}`);
  assert(j.saasDbBound === true, `saasDbBound=${j.saasDbBound}`);
  assert(j.pqcDsaMode === 'native-webcrypto', `pqcDsaMode=${j.pqcDsaMode}`);
  return `ledgerBound=true saasDbBound=${j.saasDbBound} kem=${j.pqcKemMode}`;
});

// 2. Discovery docs + /sdk/sentinel-guard.js
await check('2. Discovery docs + Edge SDK', async () => {
  const paths = [
    '/.well-known/agent.json',
    '/.well-known/mcp/server-cards.json',
    '/.well-known/mcp/server-card.json',
    '/.well-known/ai-catalog.json',
    '/.well-known/ucp',
    '/llms.txt',
  ];
  for (const p of paths) {
    const r = await fetch(`${BASE}${p}`);
    assert(r.status === 200, `${p} -> HTTP ${r.status}`);
  }
  const agent = await (await fetch(`${BASE}/.well-known/agent.json`)).json();
  assert(agent.mcpProtocolVersions?.includes('2026-07-28'), 'agent.json missing 2026-07-28');
  const card = await (await fetch(`${BASE}/.well-known/mcp/server-cards.json`)).json();
  assert(card.protocolVersions?.includes('2026-07-28'), 'server-cards.json missing 2026-07-28');

  const sdkRes = await fetch(`${BASE}/sdk/sentinel-guard.js`);
  assert(sdkRes.status === 200, `sdk -> HTTP ${sdkRes.status}`);
  assert((sdkRes.headers.get('content-type') || '').includes('javascript'), 'sdk content-type');
  const sdk = await sdkRes.text();
  assert(sdk.includes('document.modelContext'), 'sdk missing document.modelContext');
  assert(!sdk.includes('navigator.modelContext'), 'sdk references deprecated navigator.modelContext');
  return '6 discovery docs + ESM SDK ok';
});

// 3. CORS preflight & exposed headers
await check('3. CORS OPTIONS & Expose-Headers', async () => {
  const r = await fetch(`${BASE}/api/v4/mcp`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://example.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type, Authorization, PAYMENT-SIGNATURE, MCP-Protocol-Version',
    },
  });
  assert(r.status === 200 || r.status === 204, `OPTIONS HTTP ${r.status}`);
  const expose = (r.headers.get('access-control-expose-headers') || '').toLowerCase();
  for (const h of ['payment-required', 'www-authenticate', 'payment-receipt', 'mcp-protocol-version']) {
    assert(expose.includes(h), `missing expose header ${h}`);
  }
  return 'expose-headers verified';
});

// 4. Security negative tests
let validProof;
await check('4. Security negative tests (400/403/413)', async () => {
  const xss = await fetch(`${BASE}/api/v4/zk/badge/%3Cscript%3E.svg`);
  assert(xss.status === 400, `badge xss expected 400, got ${xss.status}`);

  const bigBody = JSON.stringify({ pad: 'a'.repeat(70000) });
  const big = await fetch(`${BASE}/api/v4/zk/verify-cap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bigBody,
  });
  assert(big.status === 413, `>64KiB expected 413, got ${big.status}`);

  const badJson = await fetch(`${BASE}/api/v4/zk/verify-cap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad-json',
  });
  assert(badJson.status === 400, `malformed JSON expected 400, got ${badJson.status}`);

  const overCap = await fetch(`${BASE}/api/v4/zk/prove-cap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secretMaxCap: 1000, orderAmount: 2000, spendNonce: 'neg-1' }),
  });
  assert(overCap.status === 400, `order>cap expected 400, got ${overCap.status}`);

  const proveRes = await fetch(`${BASE}/api/v4/zk/prove-cap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      secretMaxCap: 50000,
      orderAmount: 12500,
      unitScale: 100,
      spendNonce: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    }),
  });
  assert(proveRes.status === 200, `prove-cap HTTP ${proveRes.status}`);
  validProof = await proveRes.json();

  const tampered = await fetch(`${BASE}/api/v4/zk/verify-cap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...validProof, orderAmount: validProof.orderAmount + 100 }),
  });
  assert(tampered.status === 403, `tampered amount expected 403, got ${tampered.status}`);
  return '400/413/403 fail-closed';
});

// 5. True 2x simultaneous race test
await check('5. 2x Simultaneous Double-Spend Race', async () => {
  assert(validProof, 'no valid proof');
  const send = () =>
    fetch(`${BASE}/api/v4/zk/verify-cap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validProof),
    }).then((r) => r.status);
  const statuses = (await Promise.all([send(), send()])).sort((a, b) => a - b);
  assert(statuses[0] === 200 && statuses[1] === 409, `expected [200, 409], got [${statuses.join(', ')}]`);
  return '[200, 409] atomic serialization';
});

// 6. Passport JSON + SVG Badge
await check('6. Passport JSON + SVG Badge', async () => {
  const p = await fetch(`${BASE}/api/v4/zk/passport/${validProof.nullifier}`);
  assert(p.status === 200, `passport HTTP ${p.status}`);
  const pj = await p.json();
  assert(Boolean(pj.pqcReceipt), 'missing pqcReceipt');

  const b = await fetch(`${BASE}/api/v4/zk/badge/${validProof.nullifier}.svg`);
  assert(b.status === 200, `badge HTTP ${b.status}`);
  assert((b.headers.get('content-type') || '').includes('image/svg+xml'), 'badge content-type');
  assert(b.headers.get('x-content-type-options') === 'nosniff', 'badge missing nosniff');
  assert(Boolean(b.headers.get('content-security-policy')), 'badge missing CSP');
  return 'passport + hardened SVG ok';
});

// 7. Transparency log head + chain integrity + SCITT-ACR
await check('7. SCITT Log Chain + ACR Projection', async () => {
  const h = await (await fetch(`${BASE}/api/v4/ledger/head`)).json();
  assert(h.treeSize >= 1, `treeSize=${h.treeSize}`);
  const start = Math.max(1, h.treeSize - 4);
  let prev = null;
  for (let i = start; i <= h.treeSize; i++) {
    const e = await (await fetch(`${BASE}/api/v4/ledger/entry/${i}`)).json();
    const expected = await sha256Hex(`${e.prevHash}|${e.eventType}|${e.digest}|${e.leafIndex}`);
    assert(expected === e.entryHash, `hash mismatch at #${i}`);
    if (prev) assert(e.prevHash === prev.entryHash, `broken chain at #${i}`);
    prev = e;
  }
  const acrRes = await fetch(`${BASE}/api/v4/ledger/acr/${h.treeSize}`);
  assert(acrRes.status === 200, `acr HTTP ${acrRes.status}`);
  const acr = await acrRes.json();
  assert(acr.acrClaims?.v === 1 && acr.format === 'json-projection', 'invalid acr projection');
  return `treeSize=${h.treeSize} chain verified`;
});

// 8. ML-DSA-65 attest -> verify -> tamper
await check('8. ML-DSA-65 Attest & Verify', async () => {
  const aRes = await fetch(`${BASE}/api/v4/pqc/attest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mandateHash: 'sha256:verify-live-audit' }),
  });
  assert(aRes.status === 200, `attest HTTP ${aRes.status}`);
  const att = await aRes.json();
  assert(att.implementation === 'native-webcrypto', `impl=${att.implementation}`);
  const vOk = await fetch(`${BASE}/api/v4/pqc/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(att),
  });
  assert(vOk.status === 200, `verify HTTP ${vOk.status}`);
  const vBad = await fetch(`${BASE}/api/v4/pqc/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...att, subject: 'sha256:tampered' }),
  });
  assert(vBad.status === 403, `tampered verify expected 403, got ${vBad.status}`);
  return 'native-webcrypto ML-DSA-65 ok';
});

// 9. ML-KEM-768 public key
await check('9. ML-KEM-768 Public Key', async () => {
  const r = await fetch(`${BASE}/api/v4/pqc/kem-key`);
  assert(r.status === 200, `HTTP ${r.status}`);
  const j = await r.json();
  assert(j.algorithm === 'ML-KEM-768' && j.mode === 'native-webcrypto', `mode=${j.mode}`);
  assert(j.publicKeyJwk?.kty === 'AKP', `kty=${j.publicKeyJwk?.kty}`);
  return `${j.keyId} (${j.mode})`;
});

// 10. Stateless MCP 2026-07-28 + MPP 402
await check('10. MCP 2026-07-28 + MPP Fail-Closed 402', async () => {
  const disc = await fetch(`${BASE}/api/v4/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2026-07-28' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover' }),
  });
  assert(disc.status === 200, `discover HTTP ${disc.status}`);
  const dj = await disc.json();
  assert(dj.result?.resultType === 'complete' && dj.result?.ttlMs === 3600000, 'invalid discover');

  const cred = Buffer.from(JSON.stringify({ proof: 'unverified' })).toString('base64url');
  const mpp = await fetch(`${BASE}/api/v4/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': '2026-07-28',
      Authorization: `Payment ${cred}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  });
  assert(mpp.status === 402, `expected 402, got ${mpp.status}`);
  assert((mpp.headers.get('www-authenticate') || '').includes('Payment id='), 'missing WWW-Authenticate Payment');
  const mj = await mpp.json();
  assert(mj.error?.code === -32042, `expected -32042, got ${mj.error?.code}`);
  return '2026-07-28 + dual-rail 402 ok';
});

// 11. TAP missing/invalid signature fail-closed
await check('11. TAP Signature Fail-Closed', async () => {
  const r = await fetch(`${BASE}/api/v4/tap/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'POST', url: `${BASE}/api/v4/tap/verify`, headers: {} }),
  });
  assert([400, 401, 403].includes(r.status), `expected 400/401/403, got ${r.status}`);
  return `HTTP ${r.status}`;
});

// 12. Public UI /
await check('12. Public UI /', async () => {
  const r = await fetch(`${BASE}/`);
  assert(r.status === 200, `HTTP ${r.status}`);
  assert((r.headers.get('content-type') || '').includes('text/html'), 'not text/html');
  return 'text/html 200';
});

// 13. security.txt, robots.txt, sitemap.xml
await check('13. Security.txt & SEO Routes', async () => {
  const [sec, rob, map] = await Promise.all([
    fetch(`${BASE}/.well-known/security.txt`),
    fetch(`${BASE}/robots.txt`),
    fetch(`${BASE}/sitemap.xml`),
  ]);
  assert(sec.status === 200 && (await sec.text()).includes('Contact:'), 'invalid security.txt');
  assert(rob.status === 200 && (await rob.text()).includes('Sitemap:'), 'invalid robots.txt');
  assert(map.status === 200 && (await map.text()).includes('<urlset'), 'invalid sitemap.xml');
  return 'security.txt, robots.txt, sitemap.xml ok';
});

// 14. Billing plans + unauthenticated SaaS fail-closed
await check('14. SaaS Billing Plans & Unauth 401', async () => {
  const [plans, keys] = await Promise.all([
    fetch(`${BASE}/api/v4/billing/plans`),
    fetch(`${BASE}/api/v4/keys`),
  ]);
  assert(plans.status === 200, `plans HTTP ${plans.status}`);
  const pj = await plans.json();
  assert(Array.isArray(pj.plans) && pj.plans.length >= 3, 'missing billing plans');
  assert(keys.status === 401, `expected unauth /api/v4/keys -> 401, got ${keys.status}`);
  return `plans=${pj.plans.length}, unauth=/api/v4/keys 401`;
});

// 15. SPA routes return 200 text/html
await check('15. SPA Routes (Pricing/Docs/Login)', async () => {
  for (const p of ['/pricing', '/docs', '/login', '/privacy']) {
    const r = await fetch(`${BASE}${p}`);
    assert(r.status === 200, `${p} HTTP ${r.status}`);
    assert((r.headers.get('content-type') || '').includes('text/html'), `${p} not text/html`);
  }
  return '/pricing, /docs, /login, /privacy -> 200';
});

// 16. Edge SEO / AI-Search SSR + Raster PNGs + /llms-full.txt
await check('16. Apex GEO SSR, PNGs & llms-full.txt', async () => {
  const [homeRes, founderRes, ogHome, ogArch, llmsFull] = await Promise.all([
    fetch(`${BASE}/`, { headers: { 'User-Agent': 'OAI-SearchBot/1.0' } }),
    fetch(`${BASE}/founder`, { headers: { 'User-Agent': 'OAI-SearchBot/1.0' } }),
    fetch(`${BASE}/og/og-home.png`),
    fetch(`${BASE}/og/og-architecture.png`),
    fetch(`${BASE}/llms-full.txt`),
  ]);
  const homeHtml = await homeRes.text();
  const founderHtml = await founderRes.text();
  assert(homeRes.status === 200 && homeHtml.includes('<link rel="canonical"'), 'missing canonical on /');
  assert(homeHtml.includes('application/ld+json') && homeHtml.includes('og:image'), 'missing JSON-LD/og:image on /');
  assert(homeHtml.includes('<h1') && homeHtml.includes('Sentinel Gateway'), 'missing first-byte H1 on /');
  assert(founderRes.status === 200 && founderHtml.includes('Thenupa Weerasuriya'), 'missing founder attribution on /founder');
  assert(ogHome.status === 200 && (ogHome.headers.get('content-type') || '').includes('image/png'), 'og-home.png not image/png');
  assert((await ogHome.arrayBuffer()).byteLength > 10 * 1024, 'og-home.png <= 10 KiB');
  assert(ogArch.status === 200 && (ogArch.headers.get('content-type') || '').includes('image/png'), 'og-architecture.png not image/png');
  assert((await ogArch.arrayBuffer()).byteLength > 10 * 1024, 'og-architecture.png <= 10 KiB');
  assert(llmsFull.status === 200 && (llmsFull.headers.get('content-type') || '').includes('text/markdown'), 'llms-full.txt not text/markdown');
  return 'SSR + @graph + PNGs + llms-full.txt ok';
});

// 17. Loop 1 /grade + SVG badge + Amazon 1P
await check('17. Loop 1 Grade, SVG Badge & Amazon 1P', async () => {
  const [g, svg, amz] = await Promise.all([
    fetch(`${BASE}/api/v4/grade/stripe.com`),
    fetch(`${BASE}/grade/stripe.com.svg`),
    fetch(`${BASE}/api/v4/grade/amazon-1p?annualRevenueUsd=10000000&mode=agency`),
  ]);
  assert(g.status === 200, `grade HTTP ${g.status}`);
  assert(svg.status === 200 && (svg.headers.get('content-type') || '').includes('image/svg+xml'), 'grade SVG invalid');
  assert(svg.headers.get('x-content-type-options') === 'nosniff', 'grade SVG missing nosniff');
  assert(amz.status === 200, `amazon-1p HTTP ${amz.status}`);
  const aj = await amz.json();
  assert(aj.estimator?.modeledAnnualSentinelUsd === 398520, 'amazon-1p modeled ARR mismatch');
  return 'grade + SVG + amazon-1p ok';
});

// 18. Loop 6 Index + Atom feed + State 0-4 SPA routes
await check('18. Loop 6 Index, Feed & Funnel Routes', async () => {
  const [idx, feed, rails] = await Promise.all([
    fetch(`${BASE}/api/v4/index/agentic-readiness`),
    fetch(`${BASE}/index/feed.xml`),
    fetch(`${BASE}/api/v4/deal-rails`),
  ]);
  assert(idx.status === 200, `index HTTP ${idx.status}`);
  assert(feed.status === 200 && (feed.headers.get('content-type') || '').includes('application/atom+xml'), 'feed.xml invalid');
  assert(rails.status === 200, `deal-rails HTTP ${rails.status}`);
  for (const p of ['/backtest', '/partners', '/legal/pilot-dpa', '/trust-pack', '/index/agentic-readiness']) {
    const r = await fetch(`${BASE}${p}`);
    assert(r.status === 200 && (r.headers.get('content-type') || '').includes('text/html'), `${p} not 200 html`);
  }
  return 'index + feed + funnel routes ok';
});

// 19. Unbound settlement secrets & Polar 2026-10 invariant
await check('19. Unbound Treasury/MPP & Zero Linear Pricing', async () => {
  const [h, pricing] = await Promise.all([
    fetch(`${BASE}/api/v4/health`).then((r) => r.json()),
    fetch(`${BASE}/pricing`).then((r) => r.text()),
  ]);
  assert(h.treasuryConfigured === false, 'TREASURY_WALLET must stay unbound');
  assert(h.mppVerifierConfigured === false, 'MPP_VERIFIER_URL must stay unbound');
  assert(!pricing.includes('$49/mo') && !pricing.includes('$250/mo') && !pricing.includes('$299/mo'), 'linear SaaS pricing leaked on /pricing');
  return 'secrets unbound + zero linear pricing ok';
});

// 20. Version v6.0.0 Parity & Zero Legacy Pricing
await check('20. Version v6.0.0 Parity & Zero Legacy Pricing', async () => {
  const [homeHtml, pricingHtml] = await Promise.all([
    fetch(`${BASE}/`).then((r) => r.text()),
    fetch(`${BASE}/pricing`).then((r) => r.text()),
  ]);
  assert(!homeHtml.includes('Edge Live v4.0.1') && !homeHtml.includes('Sentinel v4.0.1'), 'stale v4.0.1 UI label on /');
  assert(!pricingHtml.includes('$49/mo') && !pricingHtml.includes('$250/mo') && !pricingHtml.includes('$299/mo'), 'linear pricing on /pricing');
  return 'zero stale v4.0.1 UI & zero linear pricing';
});

// 21. Full Self-Serve Funnel & Live D1 Founding 10 API
await check('21. Self-Serve Funnel & Founding 10 API', async () => {
  for (const p of ['/grade', '/backtest', '/partners', '/legal/pilot-dpa', '/trust-pack']) {
    const r = await fetch(`${BASE}${p}`);
    assert(r.status === 200, `${p} HTTP ${r.status}`);
  }
  const f10Res = await fetch(`${BASE}/api/v4/contracts/founding-10`);
  assert(f10Res.status === 200, `founding-10 HTTP ${f10Res.status}`);
  const f10 = await f10Res.json();
  assert(typeof f10.remainingSlots === 'number' && typeof f10.totalSlots === 'number', 'missing live D1 Founding 10 fields');
  return `funnel 200 + founding10=${f10.remainingSlots}/${f10.totalSlots}`;
});

// 22. Batch Ingest Auth Guard (401 Fail-Closed)
await check('22. Batch Ingest Auth Guard (401)', async () => {
  const r = await fetch(`${BASE}/api/v4/internal/grades/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grades: [] }),
  });
  assert(r.status === 401, `expected 401 on unauth batch ingest, got ${r.status}`);
  return 'unauth batch ingest -> 401 fail-closed';
});

console.log(`\nSentinel Gateway Live Audit (${BASE})\n${'-'.repeat(78)}`);
for (const row of results) {
  const tag = row.ok ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${row.name.padEnd(40)} ${String(row.ms).padStart(4)}ms  ${row.detail}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`${'-'.repeat(78)}\nTotal: ${results.length - failed.length}/${results.length} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
