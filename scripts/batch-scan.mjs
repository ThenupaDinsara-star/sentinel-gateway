#!/usr/bin/env node
/**
 * Loop 6 — Polite Public-Header Batch Readiness Scanner (Free GitHub Actions Runner).
 * Sends polite GET requests ONLY to /.well-known/* and root headers, then posts
 * aggregated results to POST /api/v4/internal/grades/batch using INGEST_API_KEY.
 */

const BASE_URL = (process.env.APP_BASE_URL || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');
const INGEST_KEY = (process.env.INGEST_API_KEY || '').trim();
const COHORT = process.env.SCAN_COHORT || 'priority_psp';
const USER_AGENT = 'SentinelGateway-ReadinessScanner/6.0 (+https://sentinel-gateway.acrn-vault.workers.dev/about)';

const DEFAULT_DOMAINS = [
  'stripe.com',
  'adyen.com',
  'checkout.com',
  'paypal.com',
  'shopify.com',
  'worldpay.com',
  'fiserv.com',
  'nuvei.com',
  'dlocal.com',
  'airwallex.com',
];

const domains = (process.env.SCAN_DOMAINS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
function isSafePublicDomain(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split('?')[0].split('#')[0].replace(/\.$/, '');
  if (!cleaned || cleaned.length > 253) return false;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) return false;
  const labels = cleaned.split('.');
  if (/^\d+$/.test(labels[labels.length - 1])) return false;
  if (cleaned === 'localhost' || cleaned === 'metadata.google.internal' || /\.(local|internal|localhost|localdomain|arpa)$/.test(cleaned)) return false;
  return true;
}

const rawTargets = domains.length > 0 ? domains : DEFAULT_DOMAINS;
const targets = [...new Set(rawTargets.filter(isSafePublicDomain))];

async function fetchSafe(url) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/html' },
      signal: AbortSignal.timeout(4000),
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const json = res.ok && contentType.includes('json') ? await res.json().catch(() => null) : null;
    return { ok: res.ok, headers: res.headers, json };
  } catch {
    return { ok: false, headers: new Headers(), json: null };
  }
}

function scoreToGrade(score) {
  if (score >= 95) return 'A+';
  if (score >= 82) return 'A';
  if (score >= 68) return 'B';
  if (score >= 52) return 'C';
  if (score >= 30) return 'D';
  return 'F';
}

async function scanDomain(domain) {
  const [root, ucp, acp, agent] = await Promise.all([
    fetchSafe(`https://${domain}/`),
    fetchSafe(`https://${domain}/.well-known/ucp`),
    fetchSafe(`https://${domain}/.well-known/acp.json`),
    fetchSafe(`https://${domain}/.well-known/agent.json`),
  ]);
  const ucpVersion =
    typeof ucp.json?.ucp_version === 'string'
      ? ucp.json.ucp_version
      : typeof ucp.json?.version === 'string'
        ? ucp.json.version
        : ucp.ok
          ? 'present'
          : null;
  const hasAcp = Boolean(acp.ok && acp.json);
  const hasAgentJson = Boolean(agent.ok && agent.json);
  const hasMcp = Boolean(
    agent.json?.mcp || ucp.json?.mcp || (Array.isArray(agent.json?.mcpProtocolVersions) && agent.json.mcpProtocolVersions.length > 0)
  );
  const sig = root.headers.get('accept-signature') || root.headers.get('signature-input') || '';
  const hasRfc9421 = sig.length > 0 || Boolean(agent.json?.tap || agent.json?.rfc9421);
  let score = 0;
  if (ucpVersion) score += 25;
  if (hasAcp) score += 20;
  if (hasAgentJson) score += 20;
  if (hasMcp) score += 20;
  if (hasRfc9421) score += 15;
  return {
    domain,
    cohort: COHORT,
    grade: scoreToGrade(score),
    score,
    ucpVersion,
    hasAcp,
    hasAgentJson,
    hasMcp,
    hasRfc9421,
    isUsCaAcquirer: ['stripe.com', 'paypal.com', 'shopify.com', 'fiserv.com', 'worldpay.com'].includes(domain),
    signals: { userAgent: USER_AGENT, ucpFound: ucp.ok, acpFound: acp.ok, agentJsonFound: agent.ok },
  };
}

const grades = [];
const CONCURRENCY = 6;
let cursor = 0;
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, targets.length) }, async () => {
    while (cursor < targets.length) {
      const idx = cursor++;
      grades[idx] = await scanDomain(targets[idx]);
    }
  })
);

console.log(`Scanned ${grades.length} domains in cohort=${COHORT}`);
for (const g of grades) {
  console.log(`  ${g.domain.padEnd(22)} ${g.grade.padEnd(3)} ${String(g.score).padStart(3)}/100`);
}

if (INGEST_KEY) {
  const CHUNK_SIZE = 50;
  for (let i = 0; i < grades.length; i += CHUNK_SIZE) {
    const chunk = grades.slice(i, i + CHUNK_SIZE);
    let res;
    for (let attempt = 1; attempt <= 2; attempt++) {
      res = await fetch(`${BASE_URL}/api/v4/internal/grades/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${INGEST_KEY}` },
        body: JSON.stringify({ grades: chunk }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok || res.status < 500 || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const text = await res.text();
    console.log(`Ingest chunk ${Math.floor(i / CHUNK_SIZE) + 1} HTTP ${res.status}:`, text);
    if (!res.ok) process.exit(1);
  }
} else {
  console.log('INGEST_API_KEY not set — dry-run scan complete.');
}
