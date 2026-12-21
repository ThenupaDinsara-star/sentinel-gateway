// Runs the v2.0.0 Synthetic Golden Corpus Benchmark (85 fixtures) and writes docs/BENCHMARK.{json,md}.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMultiPackBenchmark } from '../packages/core/src/multiPackBenchmark.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

async function main() {
  const report = await runMultiPackBenchmark({
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
  });

  mkdirSync(resolve(root, 'docs'), { recursive: true });
  writeFileSync(resolve(root, 'docs/BENCHMARK.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  const c = report.core_benchmark;
  const rows = report.v2_multipack.results
    .map(
      (r) =>
        `| \`${r.id}\` | \`${r.pack}\` | ${r.name} | \`${r.expected}\` | \`${r.actual}\` | ${r.passed ? 'PASS' : 'FAIL'} | ${r.duration_ms} ms |`
    )
    .join('\n');

  const md = `# Sentinel Gateway v2.0.0 — Synthetic Golden Corpus Benchmark

> **Disclaimer**: ${report.disclaimer}

- **Corpus Label**: ${report.corpus_label}
- **Total Deterministic Fixtures**: **${report.total_fixtures}** (**${report.passed_fixtures}** passed, **${report.failed_fixtures}** failed — **${report.pass_rate_pct}%**)
- **Core PINT AE / UCP / MPCI / Security Fixtures**: ${c.fixture_count}
- **v2.0.0 Multi-Pack & RFC 6962 Proof Fixtures**: ${report.v2_multipack.total} (${report.v2_multipack.passed}/${report.v2_multipack.total} passed)
- **Generated At (UTC)**: \`${report.generated_at}\`
- **Runtime**: Node.js \`${report.node_version}\` (local deterministic CPU execution, zero network calls)
- **Reproduce**: \`node scripts/run-benchmark-v2.ts\`
- **Machine-Readable Artifact**: [\`docs/BENCHMARK.json\`](./BENCHMARK.json)

## Headline Metrics (Synthetic Golden Corpus)

| Metric | Value | Notes |
| --- | --- | --- |
| Total Deterministic Fixtures | **${report.total_fixtures}** | Zero external API or network dependencies |
| Compliance Violation Recall | **${c.compliance.violation_recall_pct}%** | ${c.compliance.true_positives}/${c.compliance.violations_expected} caught (${c.compliance.false_negatives} FN) |
| Compliance False-Positive Rate | **${c.compliance.false_positive_rate_pct}%** | ${c.compliance.false_positives}/${c.compliance.true_negatives + c.compliance.false_positives} valid docs rejected |
| PII Redaction Rate (UAE IBAN / TRN) | **${c.security.redaction_rate_pct}%** | ${c.security.pii_redacted_clean}/${c.security.pii_total} redacted cleanly |
| Prompt-Injection Block Rate | **${c.security.injection_block_rate_pct}%** | ${c.security.injection_blocked}/${c.security.injection_total} blocked |
| UBL XML Injection Neutralization | **${c.security.xml_neutralized}/${c.security.xml_total}** | Structural XML audit after compilation |
| Kill-Switch Boundary Accuracy (\`C < 0.88\`) | **${c.kill_switch.accuracy_pct}%** | ${c.kill_switch.correct}/${c.kill_switch.total} |
| v2.0.0 Multi-Pack & Merkle Proofs | **${report.v2_multipack.passed}/${report.v2_multipack.total}** | FMC 541, UCP 600, PINT AE v1.0.5, 3-Way Match, NAIC MPCI, RFC 6962 |

## Local Deterministic CPU Latency (\`evaluateCompliance\`)

| Min | p50 | Mean | p95 | Max | Samples |
| --- | --- | --- | --- | --- | --- |
| ${c.latency_ms.min_ms} ms | ${c.latency_ms.p50_ms} ms | ${c.latency_ms.mean_ms} ms | ${c.latency_ms.p95_ms} ms | ${c.latency_ms.max_ms} ms | ${c.latency_ms.samples} |

## v2.0.0 Multi-Pack & Transparency Proof Results

| ID | Pack | Scenario | Expected | Actual | Result | Time |
| --- | --- | --- | --- | --- | --- | --- |
${rows}
`;

  writeFileSync(resolve(root, 'docs/BENCHMARK.md'), md, 'utf8');
  console.log(
    `BENCHMARK_V2: ${report.passed_fixtures}/${report.total_fixtures} passed (${report.pass_rate_pct}%), p50=${c.latency_ms.p50_ms}ms, p95=${c.latency_ms.p95_ms}ms`
  );
  if (report.failed_fixtures > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
