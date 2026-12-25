import { describe, expect, it } from 'vitest';
import { ar, en, formatAed, formatMoney, formatUsd } from '../i18n/index';
import { INITIAL_HEALTH_STATE, requestHealth } from '../lib/health';
import { formatGateTiming } from '../workspaces/AgentMissionControl';
import { syntheticTuples } from '../workspaces/VisionExtractor';
import { AGENT_PRESETS } from '../lib/presets';
import {
  CONFIDENCE_THRESHOLD,
  confidenceStatus,
  INITIAL_WORKBENCH_STATE,
  isTerminalProofAllowed,
  workbenchReducer,
} from '../state/workbenchStore';

describe('terminal display precision', () => {
  it('uses the unified confidence threshold and blocks terminal proof before an executed audit', () => {
    expect(CONFIDENCE_THRESHOLD).toBe(0.88);
    expect(confidenceStatus(0.879999)).toBe('HOLD');
    expect(confidenceStatus(0.88)).toBe('PASS');
    expect(confidenceStatus(Number.NaN)).toBe('UNVERIFIED');
    expect(isTerminalProofAllowed(INITIAL_WORKBENCH_STATE)).toBe(false);
    const running = workbenchReducer(INITIAL_WORKBENCH_STATE, {
      type: 'AUDIT_STARTED',
      startedAt: '2026-12-25T00:00:00.000Z',
    });
    expect(running.phase).toBe('RUNNING');
    expect(isTerminalProofAllowed(running)).toBe(false);
    const sealed = workbenchReducer(running, {
      type: 'AUDIT_SEALED',
      runId: 'run-synthetic-1',
      completedAt: '2026-12-25T00:00:01.000Z',
    });
    expect(sealed.phase).toBe('SEALED');
    expect(isTerminalProofAllowed(sealed)).toBe(true);
    expect(workbenchReducer(INITIAL_WORKBENCH_STATE, {
      type: 'AUDIT_SEALED',
      runId: 'premature',
      completedAt: '2026-12-25T00:00:01.000Z',
    })).toBe(INITIAL_WORKBENCH_STATE);
    const held = workbenchReducer(running, {
      type: 'AUDIT_HALTED',
      completedAt: '2026-12-25T00:00:01.000Z',
    });
    expect(held.phase).toBe('HALTED_APPROVAL');
    expect(isTerminalProofAllowed(held)).toBe(false);
  });
  it('keeps synthetic USD and AED grounding tuples scoped to the selected invoice', () => {
    const usd = syntheticTuples('INV-005');
    const aed = syntheticTuples('INV-AE-2026-00419');
    expect(usd.find((tuple) => tuple.field_name === 'grossTotal')?.value).toBe(1564);
    expect(usd.find((tuple) => tuple.field_name === 'grossTotal')?.source_quote).toBe('Total Due: USD 1,564.00');
    expect(aed.find((tuple) => tuple.field_name === 'grossTotal')?.value).toBe(15750);
    expect(aed.find((tuple) => tuple.field_name === 'grossTotal')?.source_quote).toBe('Total Due: AED 15,750.00');
  });
  it('assigns every queue scenario a unique synthetic ID and exposure label', () => {
    expect(new Set(AGENT_PRESETS.map((preset) => preset.syntheticId)).size).toBe(AGENT_PRESETS.length);
    expect(new Set(AGENT_PRESETS.map((preset) => preset.exposureLabel)).size).toBe(AGENT_PRESETS.length);
  });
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
