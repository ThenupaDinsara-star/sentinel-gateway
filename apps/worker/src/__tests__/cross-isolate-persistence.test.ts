import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClearingRouter, resetClearingStoreForTests } from '../clearing';
import { createAgentRouter, getAgentTaskAsync, resetAgentStoreForTests } from '../agent/orchestrator';
import { generateTenantApiKey, TenantApiKeyStore } from '../auth';
import {
  decideHumanApproval,
  insertHumanApproval,
  listHumanApprovals,
  persistComplianceManifest,
  toStorageUuid,
} from '../ledger';

const SUPABASE_URL = 'https://fixture.supabase.co';
const SECRET_KEY = 'sb_secret_cross_isolate_test_key';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const leads: Array<Record<string, unknown>> = [];
  const observedAuthHeaders: Array<string | undefined> = [];
  const observedSignals: Array<boolean> = [];
  const requestLog: Array<{ method: string; path: string; search: string }> = [];

  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    observedAuthHeaders.push(headers.Authorization ?? headers.authorization);
    observedSignals.push(Boolean(init?.signal));
    const method = (init?.method ?? 'GET').toUpperCase();
    requestLog.push({ method, path: url.pathname, search: url.search });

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
      const tenantFilter = url.searchParams.get('tenant_id');
      const matched = agentTasks.filter((t) => {
        const handleMatches = handleFilter?.startsWith('eq.') ? t.trace_handle === handleFilter.slice(3) : true;
        const tenantMatches = tenantFilter?.startsWith('eq.') ? t.tenant_id === tenantFilter.slice(3) : true;
        return handleMatches && tenantMatches;
      });
      return new Response(JSON.stringify(matched.slice(-1)), { status: 200 });
    }
    if (url.pathname === '/rest/v1/agent_steps' && method === 'POST') {
      const rows = JSON.parse(String(init?.body ?? '[]')) as Array<Record<string, unknown>>;
      agentSteps.push(...rows);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/rest/v1/recovery_leads' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      leads.push(body);
      return new Response(null, { status: 201 });
    }

    return new Response('Not found', { status: 404 });
  });

  return {
    fetchMock,
    passports,
    runEvents,
    checkpoints,
    agentTasks,
    agentSteps,
    leads,
    observedAuthHeaders,
    observedSignals,
    requestLog,
  };
}

describe('v2.1.0 cross-isolate Supabase L2 persistence & counterparty proof surfaces', () => {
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
      checkpoint: { rootHash: string; treeSize: number };
    };

    expect(db.passports).toHaveLength(1);
    expect(db.passports[0].source).toBe('validate');
    expect(db.passports[0].tenant_id).toBe(TENANT_A);
    expect(db.runEvents.length).toBeGreaterThanOrEqual(5);
    expect(db.checkpoints).toHaveLength(1);
    // sb_secret_ must NEVER be sent in Authorization: Bearer, and every fetch has AbortSignal.
    expect(db.observedAuthHeaders.every((h) => h === undefined)).toBe(true);
    expect(db.observedSignals.every(Boolean)).toBe(true);

    // Simulate a completely different Cloudflare isolate with empty L1 cache.
    resetClearingStoreForTests();
    const certRes = await router.request(`/v1/runs/${scanJson.run_id}/certificate.html`, {}, ENV);
    expect(certRes.status).toBe(200);
    expect(await certRes.text()).toContain('VERIFIED OFFLINE');

    resetClearingStoreForTests();
    const exportRes = await router.request(`/v1/runs/${scanJson.run_id}/export?tenant_id=${TENANT_A}`, {}, ENV);
    expect(exportRes.status).toBe(200);
    expect(((await exportRes.json()) as { leaf_hash: string }).leaf_hash).toBe(scanJson.leaf_hash);

    resetClearingStoreForTests();
    const replayRes = await router.request(
      `/v1/runs/${scanJson.run_id}/replay`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: TENANT_A }) },
      ENV
    );
    expect(replayRes.status).toBe(200);

    resetClearingStoreForTests();
    const verifyRes = await router.request(`/verify/${scanJson.run_id}`, {}, ENV);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.headers.get('content-type')).toContain('application/json');

    resetClearingStoreForTests();
    const shareRes = await router.request(`/r/${scanJson.share_token}`, {}, ENV);
    expect(shareRes.status).toBe(200);
    expect(shareRes.headers.get('content-type')).toContain('application/json');

    resetClearingStoreForTests();
    const cpRes = await router.request('/v1/transparency/checkpoint', {}, ENV);
    expect(cpRes.status).toBe(200);
    const cpJson = (await cpRes.json()) as { tree_size: number; root_hash: string; source?: string };
    expect(cpJson.tree_size).toBe(1);
    expect(cpJson.root_hash).toBe(scanJson.checkpoint.rootHash);
    expect(cpJson.source).toBe('supabase');
  });

  it('enforces cross-tenant isolation across clearing export, replay, cert, and agent get/resume', async () => {
    makeFakeSupabaseFetch();
    const clearing = createClearingRouter();
    const agent = createAgentRouter();

    const scanRes = await clearing.request(
      '/v1/scan/fmc541',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'full',
          tenant_id: TENANT_A,
          invoice: {
            invoice_number: 'DND-TENANT-A',
            invoice_date: '2026-12-01',
            last_charge_date: '2026-10-01',
            total_due_usd: 1500,
            currency: 'USD',
          },
        }),
      },
      ENV
    );
    const { run_id: runId } = (await scanRes.json()) as { run_id: string };

    resetClearingStoreForTests();
    expect((await clearing.request(`/v1/runs/${runId}/export?tenant_id=${TENANT_B}`, {}, ENV)).status).toBe(404);
    expect(
      (await clearing.request(`/v1/runs/${runId}/export`, { headers: { 'X-Tenant-Id': TENANT_B } }, ENV)).status
    ).toBe(404);
    expect((await clearing.request(`/v1/runs/${runId}/export?tenant_id=not-a-uuid`, {}, ENV)).status).toBe(400);

    resetClearingStoreForTests();
    expect(
      (
        await clearing.request(
          `/v1/runs/${runId}/replay`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tenant_id: TENANT_B }),
          },
          ENV
        )
      ).status
    ).toBe(404);
    expect(
      (
        await clearing.request(
          `/v1/runs/${runId}/replay`,
          { method: 'POST', headers: { 'X-Tenant-Id': TENANT_B }, body: '{}' },
          ENV
        )
      ).status
    ).toBe(404);

    resetClearingStoreForTests();
    expect((await clearing.request(`/v1/runs/${runId}/certificate.html?tenant_id=${TENANT_B}`, {}, ENV)).status).toBe(404);
    expect(
      (await clearing.request(`/v1/runs/${runId}/certificate.html`, { headers: { 'X-Tenant-Id': TENANT_B } }, ENV)).status
    ).toBe(404);
    expect((await clearing.request(`/v1/runs/${runId}/certificate.html?tenant_id=${TENANT_A}`, {}, ENV)).status).toBe(200);

    // Agent cross-tenant checks after L1 wipe
    const runRes = await agent.request(
      '/v1/agent/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: TENANT_A,
          packId: 'fmc541',
          invoice: { invoice_number: 'AGT-TENANT-A', total_due_usd: 900, currency: 'USD' },
        }),
      },
      ENV
    );
    const { taskId } = (await runRes.json()) as { taskId: string };

    resetAgentStoreForTests();
    expect((await getAgentTaskAsync(taskId, ENV, TENANT_B))).toBeNull();
    expect((await agent.request(`/v1/agent/runs/${taskId}?tenant_id=${TENANT_B}`, {}, ENV)).status).toBe(404);
    expect((await agent.request(`/v1/agent/runs/${taskId}`, { headers: { 'X-Tenant-Id': TENANT_B } }, ENV)).status).toBe(404);
    expect(
      (
        await agent.request(
          `/v1/agent/runs/${taskId}/resume`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': TENANT_B }, body: '{}' },
          ENV
        )
      ).status
    ).toBe(403);
    expect(
      (
        await agent.request(
          `/v1/agent/runs/${taskId}/resume`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': TENANT_A }, body: '{}' },
          ENV
        )
      ).status
    ).toBe(200);
  });

  it('persists, retrieves, and repairs evidence graphs in the tenant-scoped canonical task row', async () => {
    const db = makeFakeSupabaseFetch();
    const agent = createAgentRouter();
    const rawText = '{"invoice_number":"GRAPH-PERSIST-1","total_due":900}';
    const runRes = await agent.request(
      '/v1/agent/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: TENANT_A,
          packId: 'fmc541',
          invoice: { invoice_number: 'GRAPH-PERSIST-1', total_due: 900, currency: 'USD' },
          rawText,
          sourceDocument: { filename: 'graph-invoice.json', mediaType: 'application/json' },
          extraction: [
            { field_name: 'total_due', value: 900, page: 1, confidence: 0.96, bbox: [1, 2, 3, 4] },
          ],
        }),
      },
      ENV
    );
    expect(runRes.status).toBe(200);
    const run = (await runRes.json()) as {
      taskId: string;
      evidenceGraph: {
        schema: string;
        transactionId: string;
        caseId: string;
        tenantId: string;
        documents: unknown[];
        entities: unknown[];
        findings: unknown[];
        updatedAt: string;
      };
    };
    expect(run.evidenceGraph.documents).toHaveLength(1);

    const storedRow = db.agentTasks.find((row) => row.trace_handle === run.taskId);
    expect(storedRow).toBeDefined();
    const storedResult = storedRow?.result_json as Record<string, unknown>;
    expect(storedResult.evidenceGraph).toEqual(run.evidenceGraph);

    if (!storedRow) throw new Error('Expected the canonical agent task row to be persisted.');
    storedRow.result_json = {
      ...storedResult,
      evidenceGraph: {
        ...run.evidenceGraph,
        documents: [],
        entities: [],
        findings: [],
      },
    };
    resetAgentStoreForTests();

    const retrieved = await agent.request(
      `/v1/agent/runs/${run.taskId}?tenantId=${TENANT_A}`,
      {},
      ENV
    );
    expect(retrieved.status).toBe(200);
    const retrievedTask = (await retrieved.json()) as {
      evidenceGraph: {
        tenantId: string;
        documents: Array<{
          sourceMetadata?: { fileName?: string };
          claims: unknown[];
        }>;
      };
      persisted: boolean;
    };
    expect(retrievedTask.evidenceGraph.tenantId).toBe(TENANT_A);
    expect(retrievedTask.evidenceGraph.documents[0].sourceMetadata?.fileName).toBe('graph-invoice.json');
    expect(retrievedTask.evidenceGraph.documents[0].claims).toHaveLength(1);
    expect(retrievedTask.persisted).toBe(true);
    const repairedRow = db.agentTasks.find((row) => row.trace_handle === run.taskId);
    expect((repairedRow?.result_json as Record<string, unknown>).evidenceGraph).toEqual(
      retrievedTask.evidenceGraph
    );
  });

  it('authenticates cancellation and resolves then persists tenant-scoped tasks after an isolate reset', async () => {
    const db = makeFakeSupabaseFetch();
    const apiKeyStore = new TenantApiKeyStore();
    const tenantAKey = await generateTenantApiKey({
      tenantId: TENANT_A,
      env: 'test',
      scopes: ['agent:run'],
      label: 'cross-isolate cancel tenant A',
    });
    const tenantBKey = await generateTenantApiKey({
      tenantId: TENANT_B,
      env: 'test',
      scopes: ['agent:run'],
      label: 'cross-isolate cancel tenant B',
    });
    apiKeyStore.add(tenantAKey.record);
    apiKeyStore.add(tenantBKey.record);
    const router = createAgentRouter({ apiKeyStore });

    const runRes = await router.request(
      '/v1/agent/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: TENANT_A,
          packId: 'fmc541',
          invoice: { invoice_number: 'CANCEL-CROSS-ISOLATE', total_due: 900, currency: 'USD' },
        }),
      },
      ENV
    );
    expect(runRes.status).toBe(200);
    const { taskId } = (await runRes.json()) as { taskId: string };
    expect(db.agentTasks).toHaveLength(1);

    resetAgentStoreForTests();
    const spoofed = await router.request(`/v1/agent/runs/${taskId}/cancel?tenantId=${TENANT_A}`, {
      method: 'POST',
      headers: { 'X-Tenant-Id': TENANT_A },
    }, ENV);
    expect(spoofed.status).toBe(401);

    const otherTenant = await router.request(`/v1/agent/runs/${taskId}/cancel`, {
      method: 'POST',
      headers: { 'X-Sentinel-API-Key': tenantBKey.plaintextKey },
    }, ENV);
    expect(otherTenant.status).toBe(404);

    const authorized = await router.request(`/v1/agent/runs/${taskId}/cancel`, {
      method: 'POST',
      headers: { 'X-Sentinel-API-Key': tenantAKey.plaintextKey },
    }, ENV);
    expect(authorized.status).toBe(200);
    expect(((await authorized.json()) as { status: string }).status).toBe('CANCELED');

    const stored = db.agentTasks[0];
    expect(stored.status).toBe('CANCELLED');
    expect((stored.result_json as Record<string, unknown>).status).toBe('CANCELED');
    expect(
      db.requestLog.some(
        (request) =>
          request.method === 'GET' &&
          request.path === '/rest/v1/agent_tasks' &&
          request.search.includes(`tenant_id=eq.${TENANT_A}`)
      )
    ).toBe(true);
  });

  it('hydrates and resumes an INPUT_REQUIRED agent task across Cloudflare isolates', async () => {
    const db = makeFakeSupabaseFetch();
    const router = createAgentRouter();

    const pausedRes = await router.request(
      '/v1/agent/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: TENANT_A,
          packId: 'ucp600',
          minConfidence: 0.96,
          packet: {},
        }),
      },
      ENV
    );
    expect(pausedRes.status).toBe(200);
    const pausedJson = (await pausedRes.json()) as { taskId: string; status: string };
    expect(pausedJson.status).toBe('INPUT_REQUIRED');
    expect(db.agentTasks).toHaveLength(1);
    expect(db.observedAuthHeaders.every((h) => h === undefined)).toBe(true);

    // Wipe L1 to simulate cold isolate.
    resetAgentStoreForTests();

    const resumedRes = await router.request(
      `/v1/agent/runs/${pausedJson.taskId}/resume`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: TENANT_A,
          packet: {
            mt700: {
              lc_number: 'LC-2026-RESUME-01',
              currency: 'USD',
              amount: 25000,
              expiry_date: '2027-01-31',
              latest_shipment_date: '2027-01-10',
            },
            presentation_date: '2027-01-15',
            invoice: {
              invoice_number: 'INV-LC-01',
              amount: 25000,
              currency: 'USD',
              goods_description: 'Solar inverters',
            },
          },
        }),
      },
      ENV
    );
    expect(resumedRes.status).toBe(200);
    const resumedJson = (await resumedRes.json()) as { status: string; resumeCount: number; taskId: string };
    expect(resumedJson.taskId).toBe(pausedJson.taskId);
    expect(resumedJson.resumeCount).toBe(1);
    expect(resumedJson.status).not.toBe('INPUT_REQUIRED');
  });

  it('returns clean 400/404 (never 22P02/500) for non-UUID and malformed run IDs and share tokens', async () => {
    const db = makeFakeSupabaseFetch();
    const clearing = createClearingRouter();
    const agent = createAgentRouter();

    const badIds = ['bad;drop', "id'OR'1=1", 'id with spaces', 'bad!token'];
    for (const raw of badIds) {
      const encoded = encodeURIComponent(raw);
      expect((await clearing.request(`/v1/runs/${encoded}/certificate.html`, {}, ENV)).status).toBe(404);
      expect((await clearing.request(`/v1/runs/${encoded}/export`, {}, ENV)).status).toBe(404);
      expect(
        (await clearing.request(`/v1/runs/${encoded}/replay`, { method: 'POST', body: '{}' }, ENV)).status
      ).toBe(404);
      expect((await clearing.request(`/r/${encoded}`, {}, ENV)).status).toBe(404);
      expect((await clearing.request(`/verify/${encoded}`, {}, ENV)).status).toBe(404);
      expect((await agent.request(`/v1/agent/runs/${encoded}`, {}, ENV)).status).toBe(404);
      expect(
        (
          await agent.request(
            `/v1/agent/runs/${encoded}/resume`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
            ENV
          )
        ).status
      ).toBe(404);
    }

    // Malformed IDs should be rejected before touching Supabase.
    expect(db.requestLog).toHaveLength(0);

    // Safe non-UUID unknown handles return clean 404 (never 22P02/500).
    expect((await clearing.request('/v1/runs/not-a-uuid/export', {}, ENV)).status).toBe(404);
    expect((await clearing.request('/verify/not-a-uuid', {}, ENV)).status).toBe(404);
    expect((await clearing.request('/r/shr_missing_token', {}, ENV)).status).toBe(404);
    expect((await agent.request('/v1/agent/runs/not-a-uuid', {}, ENV)).status).toBe(404);

    // Non-object JSON bodies return clean 400 on agent routes.
    expect(
      (
        await agent.request(
          '/v1/agent/run',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[]' },
          ENV
        )
      ).status
    ).toBe(400);
    expect(
      (
        await agent.request(
          '/v1/agent/runs/run-1/resume',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '"bad"' },
          ENV
        )
      ).status
    ).toBe(400);
  });

  it('attaches bounded AbortSignal timeouts and degrades gracefully on slow/unreachable Supabase', async () => {
    const abortErr = Object.assign(new Error(`timeout contacting ${SECRET_KEY}`), { name: 'TimeoutError' });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortErr);

    const cpRes = await persistComplianceManifest(ENV, {
      tenant_id: 'default',
      sha256_manifest: 'a'.repeat(64),
      invoice_number: 'INV-TIMEOUT-1',
      status: 'PASS',
      penalty_exposure_aed: 0,
      cpu_ms: 0.4,
    });
    expect(cpRes.persisted).toBe(false);
    expect(cpRes.reason).toBe('network_error');
    expect(cpRes.error).not.toContain(SECRET_KEY);

    const haRes = await insertHumanApproval(ENV, {
      tenant_id: 'default',
      invoice_number: 'INV-TIMEOUT-2',
      doc_type: 'PINT_AE_INVOICE',
      min_confidence: 0.72,
      sha256_manifest: 'b'.repeat(64),
      injection_blocked: false,
      redacted_count: 0,
      redacted_payload: {},
      reason: 'Low confidence',
    });
    expect(haRes.persisted).toBe(false);
    expect(haRes.reason).toBe('network_error');
    expect(haRes.error).not.toContain(SECRET_KEY);

    const listRes = await listHumanApprovals(ENV, { limit: 5 });
    expect(listRes.ok).toBe(false);
    expect(listRes.reason).toBe('network_error');

    const decideRes = await decideHumanApproval(ENV, TENANT_A, { action: 'APPROVE' });
    expect(decideRes.ok).toBe(false);
    expect(decideRes.reason).toBe('network_error');

    // Every pre-v2.0.1 ledger fetch carries an AbortSignal and applies the modern apikey-only rule for non-JWT secrets.
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.signal).toBeDefined();
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      expect(hdrs.apikey).toBe(SECRET_KEY);
      expect(hdrs.Authorization).toBeUndefined();
    }

    const clearing = createClearingRouter();
    const scanRes = await clearing.request(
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
    expect(scanRes.status).toBe(200);

    const leadFailRes = await clearing.request(
      '/v1/leads/contingency',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ops@example.com',
          company: 'Acme Freight',
          exposure_usd: 4200,
        }),
      },
      ENV
    );
    expect(leadFailRes.status).toBe(201);
    const leadFailJson = (await leadFailRes.json()) as { persisted: boolean; reason?: string };
    expect(leadFailJson.persisted).toBe(false);
    expect(leadFailJson.reason).toBe('network_error');
  });

  it('persists recovery_leads with valid UUID id and canonical MASTER_SETUP.sql columns', async () => {
    const db = makeFakeSupabaseFetch();
    const clearing = createClearingRouter();

    const res = await clearing.request(
      '/v1/leads/contingency',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'finance@example.com',
          company: 'Global Shipper LLC',
          exposure_usd: 18500.5,
          notes: 'Invoice AE070331234567890123456',
        }),
      },
      ENV
    );
    expect(res.status).toBe(201);
    expect(db.leads).toHaveLength(1);
    expect(String(db.leads[0].id)).toMatch(UUID_RE);
    expect(db.leads[0].estimated_exposure_usd).toBe(18500.5);
    expect(db.leads[0].corridor).toBe('fmc541');
    expect(db.leads[0].tenant_id).toBeUndefined();
    expect(db.observedAuthHeaders.every((h) => h === undefined)).toBe(true);
    expect(db.observedSignals.every(Boolean)).toBe(true);
  });

  it('renders brand-unified Obsidian counterparty proof HTML with strict CSP, light/print modes, zero XSS, and JSON negotiation', async () => {
    makeFakeSupabaseFetch();
    const clearing = createClearingRouter();

    // 1. Defective FMC invoice (FAIL/VOIDABLE) with attempted HTML injection payload
    const failScan = await clearing.request(
      '/v1/scan/fmc541',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'full',
          invoice: {
            invoice_number: 'DND-PROOF-<script>alert(1)</script>',
            invoice_date: '2026-12-01',
            last_charge_date: '2026-10-01',
            total_due_usd: 3450,
            currency: 'USD',
            issuer_role: 'ocean_carrier',
            certifications: {},
          },
        }),
      },
      ENV
    );
    const failData = (await failScan.json()) as { run_id: string; share_token: string };

    // Default API fetch preserves JSON response.
    const jsonRes = await clearing.request(`/verify/${failData.run_id}`, {}, ENV);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');

    // Accept: application/json preserves JSON response.
    const acceptJsonRes = await clearing.request(
      `/r/${failData.share_token}`,
      { headers: { Accept: 'application/json' } },
      ENV
    );
    expect(acceptJsonRes.status).toBe(200);
    expect(acceptJsonRes.headers.get('content-type')).toContain('application/json');

    // HTML proof view via ?format=html and Accept: text/html
    const htmlRes = await clearing.request(`/verify/${failData.run_id}?format=html`, {}, ENV);
    expect(htmlRes.status).toBe(200);
    const csp = htmlRes.headers.get('content-security-policy') ?? '';
    expect(csp).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';");

    const html = await htmlRes.text();
    expect(html).toContain('Sentinel Gateway');
    expect(html).toContain('v3.0');
    expect(html).toContain('DEFECTS DETECTED — DISPUTE PROOF READY');
    expect(html).toContain('#0B0D11');
    expect(html).toContain('#12151C');
    expect(html).toContain('#171B24');
    expect(html).toContain('#10B981');
    expect(html).toContain('#F59E0B');
    expect(html).toContain('#EF4444');
    expect(html).toContain('@media (prefers-color-scheme: light)');
    expect(html).toContain('@media print');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('overflow-x: hidden');
    expect(html).toContain('word-break: break-all');
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('<details>');
    expect(html).toContain('Inspect Redacted Payload (Zero-PII)');
    expect(html).toContain('Audit Your Own Invoice Free');
    expect(html).toContain('href="/"');
    expect(html).toContain('Not Legal Advice, Not a Bank, Not a Customs Broker, Not an FTA-Accredited ASP.');
    expect(html).not.toContain('<script>');
    expect(html).not.toMatch(/onclick\s*=/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    // Short share token via Accept: text/html
    const shareHtmlRes = await clearing.request(
      `/r/${failData.share_token}`,
      { headers: { Accept: 'text/html' } },
      ENV
    );
    expect(shareHtmlRes.status).toBe(200);
    expect(await shareHtmlRes.text()).toContain('DEFECTS DETECTED — DISPUTE PROOF READY');

    // 2. Clean synthetic PINT-AE v1.0.5 PASS invoice shows STATUTORY PROOF VERIFIED + SLA clock + TRN redaction
    const passScan = await clearing.request(
      '/v1/clear',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pack_id: 'pint-ae',
          mode: 'full',
          as_of_date: '2026-12-10',
          document: {
            docType: 'PINT_AE_INVOICE',
            invoiceNumber: 'INV-SYN-2026-0005',
            issueDate: '2026-12-01',
            issueTime: '14:30:00+04:00',
            dueDate: '2026-12-31',
            typeCode: '380',
            currency: 'AED',
            sellerName: 'Synthetic Al Noor Trading LLC',
            sellerTrn15: '100000000000001',
            buyerName: 'Synthetic Emirates Logistics Co LLC',
            buyerTrn15: '100000000000002',
            buyerIsB2B: true,
            lines: [
              {
                description: 'Synthetic trade compliance software subscription (annual)',
                quantity: 1,
                unitPrice: 8000,
                lineTotal: 8000,
                vatRate: 5,
                vatCategory: 'S',
              },
            ],
            netTotal: 8000,
            vatTotal: 400,
            grossTotal: 8400,
            taxTotalAed: 400,
          },
        }),
      },
      ENV
    );
    const passData = (await passScan.json()) as { run_id: string; verdict: string };
    expect(passData.verdict).toBe('PASS');
    const passHtmlRes = await clearing.request(`/verify/${passData.run_id}?format=html`, {}, ENV);
    expect(passHtmlRes.status).toBe(200);
    const passHtml = await passHtmlRes.text();
    expect(passHtml).toContain('STATUTORY PROOF VERIFIED');
    expect(passHtml).toContain('PINT AE Invoice Due Date');
    expect(passHtml).not.toContain('100000000000001');
  });
});
