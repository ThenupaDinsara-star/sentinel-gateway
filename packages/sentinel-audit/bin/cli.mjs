#!/usr/bin/env node
const domain = (process.argv[2] || '').trim().toLowerCase();
const baseUrl = (process.env.SENTINEL_GATEWAY_URL || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');

if (!domain) {
  console.error('Usage: npx sentinel-audit <domain>');
  process.exit(1);
}

const res = await fetch(`${baseUrl}/api/v4/grade/${encodeURIComponent(domain)}`, {
  headers: { 'User-Agent': 'SentinelGateway-ReadinessScanner/6.0 (+https://sentinel-gateway.acrn-vault.workers.dev/about)' },
});
if (!res.ok) {
  console.error(`HTTP ${res.status}: ${await res.text()}`);
  process.exit(1);
}
const data = await res.json();
console.log(`\nSentinel Gateway — Agentic Readiness Scorecard`);
console.log(`Domain : ${data.domain}`);
console.log(`Grade  : ${data.grade} (${data.score ?? 0}/100)`);
console.log(`Badge  : ${data.badgeUrl}`);
console.log(`Embed  : ${data.embedMarkdown}`);
console.log(`Backtest: ${baseUrl}/backtest?src=loop3_cli\n`);
