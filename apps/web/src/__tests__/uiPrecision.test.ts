import { describe, expect, it } from 'vitest';
import { ar, en, formatAed, formatMoney, formatUsd } from '../i18n/index';
import { INITIAL_HEALTH_STATE, requestHealth } from '../lib/health';
import { formatGateTiming } from '../workspaces/AgentMissionControl';

describe('terminal display precision', () => {
  it('formats currencies once with stable code-first grouping in EN and AR', () => {
    expect(formatUsd(24_200)).toBe('US$ 24,200');
    expect(formatAed(55_720)).toBe('AED 55,720');
    expect(formatUsd(180_000)).toBe('US$ 180,000');
    expect(formatMoney(24_200, 'USD', 'ar')).toBe('US$ 24,200');
    expect(formatMoney(Number.NaN, 'USD')).toBe('US$ 0');

    for (const value of [formatUsd(24_200), formatMoney(24_200, 'USD', 'ar')]) {
      expect(value).not.toMatch(/\$US\$|24,20024,200/);
    }
  });

  it('renders sub-millisecond gate timings without a misleading zero', () => {
    expect(formatGateTiming(0, 'en')).toBe('<1ms');
    expect(formatGateTiming(0.4, 'ar')).toBe('<1ms');
    expect(formatGateTiming(1.4, 'en')).toBe('1ms');
  });

  it('keeps Arabic translation keys complete, non-empty, and distinct from EN values', () => {
    const enKeys = Object.keys(en).sort();
    const arKeys = Object.keys(ar).sort();
    expect(arKeys).toEqual(enKeys);
    expect(Object.values(ar).every((value) => value.trim().length > 0)).toBe(true);
    expect(
      enKeys.filter((key) => {
        const typedKey = key as keyof typeof en;
        return ar[typedKey] === en[typedKey] && !['privacyValue', 'labTabMcp', 'labTabA2a'].includes(key);
      })
    ).toEqual([]);
  });

  it('moves the health monitor from loading to live on HTTP 200 at same origin', async () => {
    let requestedUrl = '';
    const fetcher: typeof fetch = async (input) => {
      requestedUrl = String(input);
      return new Response(JSON.stringify({ status: 'ok', spec: '2.1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    expect(INITIAL_HEALTH_STATE.status).toBe('loading');
    const health = await requestHealth(fetcher, 'https://gateway.example');
    expect(requestedUrl).toBe('https://gateway.example/health');
    expect(health.status).toBe('ok');
    expect(health.meta?.status).toBe(200);
    expect(health.meta?.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('moves the health monitor to offline when the request fails', async () => {
    const fetcher: typeof fetch = async () => {
      throw new Error('network unavailable');
    };
    const health = await requestHealth(fetcher, 'https://gateway.example');
    expect(health.status).toBe('offline');
    expect(health.meta?.status).toBe(0);
    expect(health.error).toBe('network unavailable');
  });
});
