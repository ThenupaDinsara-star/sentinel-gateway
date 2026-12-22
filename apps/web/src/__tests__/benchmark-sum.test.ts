import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_RECONCILED_CATEGORIES,
  BENCHMARK_RECONCILED_TOTAL,
  VERIFIED_BENCHMARK,
} from '../lib/evalData';

describe('benchmark reconciled category totals', () => {
  it('sums identically to VERIFIED_BENCHMARK.total_fixtures (85) and BENCHMARK_RECONCILED_TOTAL', () => {
    const sumTotal = BENCHMARK_RECONCILED_CATEGORIES.reduce((acc, row) => acc + row.total, 0);
    const sumPassed = BENCHMARK_RECONCILED_CATEGORIES.reduce((acc, row) => acc + row.passed, 0);
    const sumFailed = BENCHMARK_RECONCILED_CATEGORIES.reduce((acc, row) => acc + row.failed, 0);

    expect(VERIFIED_BENCHMARK.total_fixtures).toBe(85);
    expect(sumTotal).toBe(85);
    expect(sumTotal).toBe(VERIFIED_BENCHMARK.total_fixtures);
    expect(sumPassed).toBe(VERIFIED_BENCHMARK.passed_fixtures);
    expect(sumFailed).toBe(VERIFIED_BENCHMARK.failed_fixtures);
    expect(BENCHMARK_RECONCILED_TOTAL).toEqual({
      total: sumTotal,
      passed: sumPassed,
      failed: sumFailed,
    });
    expect(BENCHMARK_RECONCILED_CATEGORIES).toHaveLength(10);
  });
});
