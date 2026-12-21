import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  BENCHMARK_CORPUS_LABEL,
  GOLDEN_FIXTURES,
  classifyMd197VatGroupScope,
  runGoldenBenchmark,
} from './benchmark';

describe('Synthetic Golden Corpus Benchmark', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const report = runGoldenBenchmark({ nodeVersion: process.version });
  const resultById = new Map(report.results.map((r) => [r.id, r]));

  it('labels corpus honestly as Synthetic Golden Corpus with non-certification disclaimer', () => {
    expect(report.corpus_label).toBe('Synthetic Golden Corpus');
    expect(report.corpus_label).toBe(BENCHMARK_CORPUS_LABEL);
    expect(report.disclaimer.toLowerCase()).toContain('synthetic');
    expect(report.disclaimer.toLowerCase()).toContain('not an external certification');
  });

  it('includes at least 50 deterministic fixtures (69 total) and executes with zero network calls', () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Network call forbidden in deterministic golden benchmark');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const offlineReport = runGoldenBenchmark({
      generatedAt: '2026-12-21T00:00:00.000Z',
      nodeVersion: process.version,
      warmupIterations: 2,
      latencyPasses: 1,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(offlineReport.fixture_count).toBeGreaterThanOrEqual(50);
    expect(offlineReport.fixture_count).toBe(GOLDEN_FIXTURES.length);
  });

  it('meets all compliance, security, kill-switch, and latency gates', () => {
    expect(report.compliance.violation_recall_pct).toBe(100);
    expect(report.compliance.false_positive_rate_pct).toBe(0);
    expect(report.compliance.false_negatives).toBe(0);
    expect(report.compliance.false_positives).toBe(0);
    expect(report.compliance.md197_total).toBeGreaterThanOrEqual(4);
    expect(report.compliance.md197_correct).toBe(report.compliance.md197_total);

    expect(report.security.redaction_rate_pct).toBe(100);
    expect(report.security.pii_controls_total).toBeGreaterThanOrEqual(1);
    expect(report.security.pii_controls_clean).toBe(report.security.pii_controls_total);
    expect(report.security.injection_block_rate_pct).toBe(100);
    expect(report.security.xml_neutralized).toBe(report.security.xml_total);

    expect(report.kill_switch.accuracy_pct).toBe(100);
    expect(report.kill_switch.allow_expected).toBeGreaterThanOrEqual(2);
    expect(report.kill_switch.hold_expected).toBeGreaterThanOrEqual(7);

    expect(report.latency_ms.samples).toBeGreaterThan(0);
    expect(report.latency_ms.p95_ms).toBeLessThan(6);
  });

  describe('Individual Golden Fixtures', () => {
    it.each(GOLDEN_FIXTURES)('$id [$category]: $name', (fixture) => {
      const result = resultById.get(fixture.id);
      expect(result).toBeDefined();
      expect(result!.passed).toBe(true);
    });
  });

  describe('Local MD 197/2026 VAT Tax Group Scope Helper', () => {
    it('excludes intra-group supplies strictly within 2027-01-01..2028-12-31', () => {
      expect(classifyMd197VatGroupScope('2026-12-31', true, true).in_scope).toBe(true);
      expect(classifyMd197VatGroupScope('2027-01-01', true, true).in_scope).toBe(false);
      expect(classifyMd197VatGroupScope('2028-12-31', true, true).in_scope).toBe(false);
      expect(classifyMd197VatGroupScope('2029-01-01', true, true).in_scope).toBe(true);
      expect(classifyMd197VatGroupScope('2027-06-15', true, false).in_scope).toBe(true);
      expect(classifyMd197VatGroupScope('2027-06-15', false, true).in_scope).toBe(true);
    });
  });
});
