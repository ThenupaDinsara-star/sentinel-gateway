import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClearingRouter, resetClearingStoreForTests } from '../clearing';
import { createAgentRouter, getAgentTaskAsync, resetAgentStoreForTests } from '../agent/orchestrator';
import { toStorageUuid } from '../ledger';

const SUPABASE_URL = 'https://fixture.supabase.co';
const SECRET_KEY = 'sb_secret_cross_isolate_test_key';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

const ENV = {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: SECRET_KEY,
};

function makeFakeSupabaseFetch() {
  const passports: Array<Record<string, unknown>> = [];
  const runEvents: Array<Record<string, unknown>> = [];
  const checkpoints: Array<Record<string, unknown>> = [];
  const agentTasks: Array<Record<string, unknown>> = [];
  const agentSteps: Array<Record<string, unknown>> = [];
  const observedAuthHeaders: Array<string | undefined> = [];

  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    observedAuthHeaders.push(headers.Authorization ?? headers.authorization);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url.pathname === '/rest/v1/compliance_passports' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      passports.push(body);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/rest/v1/compliance_passports' && method === 'GET') {
      const runIdFilter = url.searchParams.get('manifest_payload->>runId');
      const tokenFilter = url.searchParams.get('manifest_payload->>share_token');
      const matched = passports.filter((row) => {
        const mp = row.manifest_payload as Record<string, unknown>;
        if (runIdFilter?.startsWith('eq.')) return mp.runId === runIdFilter.slice(3);
        if (tokenFilter?.startsWith('eq.')) return mp.share_token === tokenFilter.slice(3);
        return true;
      });
      return new Response(JSON.stringify(matched.slice(-1)), { status: 200 });
    }
    if (url.pathname === '/rest/v1/run_events' && method === 'POST') {
      const rows = JSON.parse(String(init?.body ?? '[]')) as Array<Record<string, unknown>>;
      runEvents.push(...rows);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/rest/v1/transparency_checkpoints' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      checkpoints.push(body);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/rest/v1/transparency_checkpoints' && method === 'GET') {
      return new Response(JSON.stringify(checkpoints.slice(-1)), { status: 200 });
    }
    if (url.pathname === '/rest/v1/agent_tasks' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const idx = agentTasks.findIndex((t) => t.id === body.id);
      if (idx >= 0) agentTasks[idx] = body;
      else agentTasks.push(body);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/rest/v1/agent_tasks' && method === 'GET') {
      const handleFilter = url.searchParams.get('trace_handle');
      const matched = agentTasks.filter((t) =>
        handleFilter?.startsWith('eq.') ? t.trace_handle === handleFilter.slice(3) : true
      );
      return new Response(JSON.stringify(matched.slice(-1)), { status: 200 });
    }
    if (url.pathname === '/rest/v1/agent_steps' && method === 'POST') {
      const rows = JSON.parse(String(init?.body ?? '[]')) as Array<Record<string, unknown>>;
      agentSteps.push(...rows);
      return new Response(null, { status: 201 });
    }

    return new Response('Not found', { status: 404 });
  });

  return { fetchMock, passports, runEvents, checkpoints, agentTasks, agentSteps, observedAuthHeaders };
}

describe('v2.0.1 cross-isolate Supabase L2 persistence', () => {
  beforeEach(() => {
    resetClearingStoreForTests();
    resetAgentStoreForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps run/task string IDs deterministically to valid PostgreSQL UUIDs', async () => {
    const rawUuid = '123e4567-e89b-42d3-a456-426614174000';
    expect(await toStorageUuid(`run_${rawUuid}`)).toBe(rawUuid);
    expect(await toStorageUuid(`agent-${rawUuid}`)).toBe(rawUuid);
    const derivedA = await toStorageUuid('custom-task-id-1');
    const derivedB = await toStorageUuid('custom-task-id-1');
    expect(derivedA).toBe(derivedB);
    expect(derivedA).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('writes through and reads back clearing runs, certs, exports, replay, share links, and checkpoints after L1 cache clear', async () => {
    const db = makeFakeSupabaseFetch();
    const router = createClearingRouter();

    const scanRes = await router.request(
      '/v1/scan/fmc541',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'full',
          tenant_id: TENANT_A,
          invoice: {
            invoice_number: 'DND-ISO-001',
            invoice_date: '2026-12-01',
            last_charge_date: '2026-10-01',
            total_due_usd: 1200,
            currency: 'USD',
            issuer_role: 'ocean_carrier',
            certifications: {},
          },
        }),
      },
      ENV
    );

    expect(scanRes.status).toBe(200);
    const scanJson = (await scanRes.json()) as {
      run_id: string;
      share_token: string;
      leaf_hash: string;
    };

    expect(db.passports).toHaveLength(1);
    expect(db.passports[0].source).toBe('validate');
    expect(db.passports[0].tenant_id).toBe(TENANT_A);
    expect(db.runEvents.length).toBeGreaterThanOrEqual(5);
    expect(db.checkpoints).toHaveLength(1);
    // sb_secret_ must NEVER be sent in Authorization: Bearer.
    expect(db.observedAuthHeaders.every((h) => h === undefined)).toBe(true);

    // Simulate a completely different Cloudflare isolate with empty L1 cache.
    resetClearingStoreForTests();

    const certRes = await router.request(`/v1/runs/${scanJson.run_id}/certificate.html`, {}, ENV);
    expect(certRes.status).toBe(200);
    expect(await certRes.text()).toContain('VERIFIED OFFLINE');

    resetClearingStoreForTests();
    const exportRes = await router.request(`/v1/runs/${scanJson.run_id}/export`, {}, ENV);
    expect(exportRes.status).toBe(200);
    expect(((await exportRes.json()) as { leaf_hash: string }).leaf_hash).toBe(scanJson.leaf_hash);

    resetClearingStoreForTests();
    const replayRes = await router.request(
      `/v1/runs/${scanJson.run_id}/replay`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      ENV
    );
    expect(replayRes.status).toBe(200);

    resetClearingStoreForTests();
    const verifyRes = await router.request(`/verify/${scanJson.run_id}`, {}, ENV);
    expect(verifyRes.status).toBe(200);

    resetClearingStoreForTests();
    const shareRes = await router.request(`/r/${scanJson.share_token}`, {}, ENV);
    expect(shareRes.status).toBe(200);

    resetClearingStoreForTests();
    const cpRes = await router.request('/v1/transparency/checkpoint', {}, ENV);
    expect(cpRes.status).toBe(200);
    const cpJson = (await cpRes.json()) as { tree_size: number; source?: string };
    expect(cpJson.tree_size).toBe(1);
    expect(cpJson.source).toBe('supabase');
  });

  it('writes through and reads back agent tasks across isolates with strict tenant isolation', async () => {
    const db = makeFakeSupabaseFetch();
    const router = createAgentRouter();

    const runRes = await router.request(
      '/v1/agent/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: TENANT_A,
          packId: 'fmc541',
          invoice: {
            invoice_number: 'AGT-ISO-001',
            invoice_date: '2026-12-01',
            total_due_usd: 900,
            currency: 'USD',
          },
        }),
      },
      ENV
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as { taskId: string; status: string };
    expect(db.agentTasks).toHaveLength(1);
    expect(db.agentSteps.length).toBeGreaterThanOrEqual(1);
    expect(db.observedAuthHeaders.every((h) => h === undefined)).toBe(true);

    // Clear L1 cache to simulate fresh isolate.
    resetAgentStoreForTests();

    const crossTenant = await getAgentTaskAsync(runJson.taskId, ENV, TENANT_B);
    expect(crossTenant).toBeNull();

    const getRes = await router.request(
      `/v1/agent/runs/${runJson.taskId}?tenant_id=${TENANT_A}`,
      {},
      ENV
    );
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as { taskId: string }).taskId).toBe(runJson.taskId);

    resetAgentStoreForTests();
    const resumeDenied = await router.request(
      `/v1/agent/runs/${runJson.taskId}/resume`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: TENANT_B }),
      },
      ENV
    );
    expect(resumeDenied.status).toBe(403);

    const resumeOk = await router.request(
      `/v1/agent/runs/${runJson.taskId}/resume`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: TENANT_A }),
      },
      ENV
    );
    expect(resumeOk.status).toBe(200);
    expect(((await resumeOk.json()) as { resumeCount: number }).resumeCount).toBe(1);
  });

  it('degrades gracefully when Supabase is unreachable during clearing scan', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('supabase down'));
    const router = createClearingRouter();

    const res = await router.request(
      '/v1/scan/fmc541',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'full',
          invoice: { invoice_number: 'DND-DOWN-001', total_due_usd: 500, currency: 'USD' },
        }),
      },
      ENV
    );
    expect(res.status).toBe(200);
  });
});
