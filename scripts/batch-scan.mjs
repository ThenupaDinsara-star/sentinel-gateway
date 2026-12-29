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
const targets = domains.length > 0 ? domains : DEFAULT_DOMAINS;

async function fetchSafe(url) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/html' },
      signal: AbortSignal.timeout(4000),
    });
    const json = res.ok ? await res.json().catch(() => null) : null;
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

const grades = [];
for (const domain of targets) {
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
  grades.push({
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
  });
}

console.log(`Scanned ${grades.length} domains in cohort=${COHORT}`);
for (const g of grades) {
  console.log(`  ${g.domain.padEnd(22)} ${g.grade.padEnd(3)} ${String(g.score).padStart(3)}/100`);
}

if (INGEST_KEY) {
  const res = await fetch(`${BASE_URL}/api/v4/internal/grades/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${INGEST_KEY}` },
    body: JSON.stringify({ grades }),
  });
  console.log(`Ingest HTTP ${res.status}:`, await res.text());
  if (!res.ok) process.exit(1);
} else {
  console.log('INGEST_API_KEY not set — dry-run scan complete.');
}
