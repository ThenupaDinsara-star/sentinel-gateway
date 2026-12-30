#!/usr/bin/env node
/**
 * sentinel-agentic-check GitHub Action entrypoint (MIT, permissions: contents: read).
 * Emits a concise PR fix-comment markdown snippet when grade is D/F.
 */
const domain = (process.env.INPUT_DOMAIN || process.argv[2] || '').trim().toLowerCase();
const gatewayUrl = (process.env.INPUT_GATEWAY_URL || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');

if (!domain) {
  console.error('Error: INPUT_DOMAIN is required.');
  process.exit(1);
}

const res = await fetch(`${gatewayUrl}/api/v4/grade/${encodeURIComponent(domain)}`, {
  headers: { 'User-Agent': 'SentinelGateway-ReadinessScanner/6.0 (+https://sentinel-gateway.acrn-vault.workers.dev/about)' },
});
if (!res.ok) {
  console.error(`Error: HTTP ${res.status} from ${gatewayUrl}: ${await res.text()}`);
  process.exit(1);
}
const data = await res.json();
const grade = data.grade || 'UNSCANNED';
const badgeUrl = `${gatewayUrl}/grade/${encodeURIComponent(domain)}.svg`;

console.log(`Sentinel Agentic Readiness for ${domain}: Grade ${grade} (${data.score ?? 0}/100)`);
console.log(`Badge: ![Agentic Readiness](${badgeUrl})`);

if (grade === 'D' || grade === 'F' || grade === 'UNSCANNED') {
  console.log('\n--- PR Fix Comment ---');
  console.log(`![Agentic Readiness](${badgeUrl})`);
  console.log(`Add pre-execution ZK-blind spend-cap clearing in 1 line:`);
  console.log(`\`\`\`js\nimport { SentinelGuard } from "${gatewayUrl}/sdk/sentinel-guard.js";\n\`\`\``);
}
