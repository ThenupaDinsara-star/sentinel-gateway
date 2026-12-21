const { existsSync, mkdirSync, writeFileSync } = require('node:fs') as typeof import('node:fs');
const { registerHooks } = require('node:module') as typeof import('node:module');
const path = require('node:path') as typeof import('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url') as typeof import('node:url');

// Allow Node 22 native type stripping to resolve extensionless relative TS imports
// (e.g. `./index`, `./arena`) inside packages/core/src without modifying core files.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file:') &&
      !/\.[a-z0-9]+$/i.test(specifier)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const tsCandidate = path.resolve(parentDir, `${specifier}.ts`);
      if (existsSync(tsCandidate)) {
        return nextResolve(pathToFileURL(tsCandidate).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

interface CategorySummary {
  total: number;
  passed: number;
  failed: number;
  pass_rate_pct: number;
}

interface BenchmarkReport {
  corpus_label: string;
  disclaimer: string;
  fixture_count: number;
  compliance: {
    total: number;
    valid_expected: number;
    violations_expected: number;
    true_positives: number;
    false_negatives: number;
    false_positives: number;
    true_negatives: number;
    violation_recall_pct: number;
    false_positive_rate_pct: number;
    md197_total: number;
    md197_correct: number;
  };
  security: {
    pii_total: number;
    pii_redacted_clean: number;
    pii_controls_total: number;
    pii_controls_clean: number;
    redaction_rate_pct: number;
    injection_total: number;
    injection_blocked: number;
    injection_block_rate_pct: number;
    xml_total: number;
    xml_neutralized: number;
  };
  kill_switch: {
    total: number;
    hold_expected: number;
    allow_expected: number;
    correct: number;
    accuracy_pct: number;
  };
  latency_ms: {
    samples: number;
    p50_ms: number;
    p95_ms: number;
    min_ms: number;
    max_ms: number;
    mean_ms: number;
  };
  by_category: Record<string, CategorySummary>;
  results: Array<{
    id: string;
    name: string;
    category: string;
    domain: string;
    passed: boolean;
    expected: string;
    actual: string;
    duration_ms: number;
    details?: string;
  }>;
  generated_at: string;
  node_version: string;
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(__dirname, '..');
  const benchmarkModuleUrl = pathToFileURL(
    path.join(repoRoot, 'packages', 'core', 'src', 'benchmark.ts')
  ).href;

  const mod = (await import(benchmarkModuleUrl)) as {
    runGoldenBenchmark: (opts?: { nodeVersion?: string }) => BenchmarkReport;
  };

  const report = mod.runGoldenBenchmark({ nodeVersion: process.version });

  const docsDir = path.join(repoRoot, 'docs');
  mkdirSync(docsDir, { recursive: true });

  const jsonPath = path.join(docsDir, 'BENCHMARK.json');
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const categoryRows = Object.entries(report.by_category)
    .map(
      ([category, stats]) =>
        `| \`${category}\` | ${stats.total} | ${stats.passed} | ${stats.failed} | ${stats.pass_rate_pct}% |`
    )
    .join('\n');

  const totalPassed = report.results.filter((r) => r.passed).length;
  const totalFailed = report.fixture_count - totalPassed;

  const md = `# Sentinel Gateway — ${report.corpus_label} Benchmark

> **Disclaimer**: ${report.disclaimer}

- **Corpus Label**: ${report.corpus_label}
- **Total Deterministic Fixtures**: ${report.fixture_count} (${totalPassed} passed, ${totalFailed} failed)
- **Generated At (UTC)**: \`${report.generated_at}\`
- **Runtime**: Node.js \`${report.node_version}\` (local deterministic CPU execution, zero network calls)
- **Reproduce**: \`node scripts/run-benchmark.ts\`
- **Machine-Readable Artifact**: [\`docs/BENCHMARK.json\`](./BENCHMARK.json)

## Headline Metrics (${report.corpus_label})

| Metric | Value | Notes |
| --- | --- | --- |
| Deterministic Fixtures | **${report.fixture_count}** | Zero external API or network dependencies |
| Compliance Violation Recall | **${report.compliance.violation_recall_pct}%** | ${report.compliance.true_positives}/${report.compliance.violations_expected} violations caught (${report.compliance.false_negatives} false negatives) |
| Compliance False-Positive Rate | **${report.compliance.false_positive_rate_pct}%** | ${report.compliance.false_positives}/${report.compliance.valid_expected} valid documents rejected (${report.compliance.true_negatives} true negatives) |
| MD 197/2026 VAT Group Scope Accuracy | **${report.compliance.md197_correct}/${report.compliance.md197_total}** | Pure local scope rule check (window \`2027-01-01..2028-12-31\`) |
| PII Redaction Rate (UAE IBAN / TRN) | **${report.security.redaction_rate_pct}%** | ${report.security.pii_redacted_clean}/${report.security.pii_total} redacted cleanly; ${report.security.pii_controls_clean}/${report.security.pii_controls_total} clean control untouched |
| Prompt-Injection Block Rate | **${report.security.injection_block_rate_pct}%** | ${report.security.injection_blocked}/${report.security.injection_total} blocked (direct, ChatML, base64, zero-width, homoglyph, full-width, tool hijack) |
| UBL XML Injection Neutralization | **${report.security.xml_neutralized}/${report.security.xml_total}** | Structural XML audit after compilation (\`<script>\`, XXE, CDATA, attr breakout, C0 controls) |
| Kill-Switch Boundary Accuracy (\`C < 0.88\`) | **${report.kill_switch.accuracy_pct}%** | ${report.kill_switch.correct}/${report.kill_switch.total} (${report.kill_switch.hold_expected} hold, ${report.kill_switch.allow_expected} allow controls incl. exact \`0.88\`) |

## Local Deterministic CPU Latency (\`evaluateCompliance\`)

Measured locally across **${report.latency_ms.samples} samples** after warm-up passes (Worker CPU budget target: \`< 6.000 ms\`).

| Min | p50 | Mean | p95 | Max | Samples |
| --- | --- | --- | --- | --- | --- |
| \`${report.latency_ms.min_ms} ms\` | \`${report.latency_ms.p50_ms} ms\` | \`${report.latency_ms.mean_ms} ms\` | \`${report.latency_ms.p95_ms} ms\` | \`${report.latency_ms.max_ms} ms\` | ${report.latency_ms.samples} |

## Breakdown by Category

| Category | Total | Passed | Failed | Pass Rate |
| --- | --- | --- | --- | --- |
${categoryRows}

## Scope & Honest Limitations

- This benchmark evaluates **Sentinel Gateway's deterministic TypeScript engine** (\`packages/core\`) against **${report.fixture_count} hand-crafted synthetic fixtures**.
- It does **not** constitute FTA Accreditation, Peppol ASP certification, third-party security audit sign-off, or real-world banking accuracy metrics.
- Multimodal OCR accuracy depends on external Gemini model extraction quality and is gated separately by the fail-closed \`C < 0.88\` human kill-switch.
`;

  const mdPath = path.join(docsDir, 'BENCHMARK.md');
  writeFileSync(mdPath, md, 'utf8');

  console.log(
    JSON.stringify(
      {
        corpus_label: report.corpus_label,
        fixture_count: report.fixture_count,
        passed: totalPassed,
        failed: totalFailed,
        compliance: report.compliance,
        security: report.security,
        kill_switch: report.kill_switch,
        latency_ms: report.latency_ms,
        wrote: ['docs/BENCHMARK.json', 'docs/BENCHMARK.md'],
      },
      null,
      2
    )
  );

  if (totalFailed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
