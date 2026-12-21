import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SentinelApiError, SentinelClient } from './index';

const BASE_URL = 'https://sentinel-gateway.example.workers.dev';
const TENANT_ID = '11111111-2222-4333-8444-555555555555';
const API_KEY = 'sg_test_AbCdEfGhIjKlMnOpQrStUvWx';

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return new Response(JSON.stringify(body), { ...init, headers });
}

function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'text/event-stream; charset=utf-8');
  return new Response(stream, { status: 200, ...init, headers });
}

describe('SentinelClient', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createClient() {
    return new SentinelClient({
      baseUrl: `${BASE_URL}/`,
      apiKey: API_KEY,
      tenantId: TENANT_ID,
    });
  }

  function lastCall() {
    const call = fetchMock.mock.calls.at(-1);
    if (!call) throw new Error('Expected fetch to have been called');
    const url = String(call[0]);
    const init = (call[1] ?? {}) as RequestInit;
    const headers = new Headers(init.headers);
    return { url, init, headers };
  }

  it('throws if baseUrl is empty', () => {
    expect(() => new SentinelClient({ baseUrl: '   ' })).toThrow(/baseUrl/);
  });

  it('uses custom fetch override when supplied', async () => {
    const customFetch = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ status: 'ok', engine: 'sentinel-gateway', spec: 'PINT-AE-1.0.5', timestamp: '2026-12-21T00:00:00Z' })
    );
    const client = new SentinelClient({ baseUrl: BASE_URL, fetch: customFetch });
    const res = await client.health();
    expect(res.status).toBe('ok');
    expect(customFetch).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends health, auth, tenant, request id, and idempotency headers', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ status: 'ok', engine: 'sentinel-gateway', spec: 'PINT-AE-1.0.5', timestamp: '2026-12-21T00:00:00Z' })
    );
    const client = createClient();
    const res = await client.health({ idempotencyKey: 'idem-1', requestId: 'req-1' });
    expect(res.engine).toBe('sentinel-gateway');
    const call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/health`);
    expect(call.init.method).toBe('GET');
    expect(call.headers.get('Authorization')).toBe(`Bearer ${API_KEY}`);
    expect(call.headers.get('X-Tenant-Id')).toBe(TENANT_ID);
    expect(call.headers.get('Idempotency-Key')).toBe('idem-1');
    expect(call.headers.get('X-Request-Id')).toBe('req-1');
  });

  it('calls validate with Idempotency-Key and injects tenantId', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        status: 'PASS',
        kill_switch_triggered: false,
        threshold: 0.88,
        min_confidence: 0.99,
        sha256_manifest: 'abc',
        ubl_xml: '<Invoice/>',
        breaches: [],
        module_trace: [],
        penalty_exposure_aed: 0,
        spec: 'PINT-AE-1.0.5',
      })
    );
    const client = createClient();
    const res = await client.validate(
      { document: { docType: 'PINT_AE_INVOICE', invoiceNumber: 'INV-1' } },
      { idempotencyKey: 'val-1' }
    );
    expect(res.status).toBe('PASS');
    const call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/v1/validate`);
    expect(call.headers.get('Idempotency-Key')).toBe('val-1');
    const body = JSON.parse(String(call.init.body)) as Record<string, unknown>;
    expect(body.tenantId).toBe(TENANT_ID);
  });

  it('calls scanFmc541, clear, and clearAuto with optional X-Unlock-Token', async () => {
    const mockRun = { ok: true, run_id: 'run_123', verdict: 'VOIDABLE', voidable: true };
    fetchMock.mockResolvedValueOnce(jsonResponse(mockRun));
    fetchMock.mockResolvedValueOnce(jsonResponse(mockRun));
    fetchMock.mockResolvedValueOnce(jsonResponse(mockRun));

    const client = createClient();

    await client.scanFmc541({ invoice: { invoice_number: 'DND-1' } }, { idempotencyKey: 'scan-1' });
    let call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/v1/scan/fmc541`);
    expect(call.headers.get('Idempotency-Key')).toBe('scan-1');

    await client.clear({ invoice: { invoice_number: 'DND-2' } }, { unlockToken: 'unl_abc' });
    call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/v1/clear`);
    expect(call.headers.get('X-Unlock-Token')).toBe('unl_abc');

    await client.clearAuto({ invoice: { invoice_number: 'DND-3' } });
    call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/v1/clear/auto`);
    expect(JSON.parse(String(call.init.body)).tenant_id).toBe(TENANT_ID);
  });

  it('supports JSON and FormData extraction payloads', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, status: 'PASS', model_used: 'gemini-helium' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, status: 'HUMAN_REVIEW_REQUIRED', model_used: 'gemini-helium' }));

    const client = createClient();
    await client.extract({ rawText: 'Synthetic invoice text' }, { idempotencyKey: 'ext-1' });
    let call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/v1/extract`);
    expect(call.headers.get('Content-Type')).toBe('application/json');
    expect(call.headers.get('Idempotency-Key')).toBe('ext-1');

    const fd = new FormData();
    fd.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'sample.pdf');
    await client.extract(fd);
    call = lastCall();
    expect(call.url).toBe(`${BASE_URL}/v1/extract`);
    expect(call.headers.get('Content-Type')).toBeNull();
    expect(call.init.body).toBeInstanceOf(FormData);
  });

  it('calls batch, listPatterns, listPacks, compilePack, replayRun, and getCertificateUrl', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, summary: { total: 1 }, results: [] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, scope: 'current-session' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, packs: [], bundleHash: 'h1', snapshots: [] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, bundleHash: 'h2', snapshots: [], packCount: 2 }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, run_id: 'run_1', diff: {} }));

    const client = createClient();
    await client.batch([{ invoice_number: 'A' }], { packId: 'fmc541', asOfDate: '2026-12-21' });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/batch`);
    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      documents: [{ invoice_number: 'A' }],
      pack_id: 'fmc541',
      as_of_date: '2026-12-21',
      tenant_id: TENANT_ID,
    });

    await client.listPatterns('22222222-2222-4222-8222-222222222222');
    expect(lastCall().url).toBe(`${BASE_URL}/v1/patterns?tenant_id=22222222-2222-4222-8222-222222222222`);

    await client.listPacks();
    expect(lastCall().url).toBe(`${BASE_URL}/v1/packs`);

    await client.compilePack({ packIds: ['fmc541', 'pint-ae'] });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/packs/compile`);
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ packIds: ['fmc541', 'pint-ae'] });

    await client.replayRun('run/1', { targetPackId: 'fmc541', asOfDate: '2026-12-25' });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/runs/run%2F1/replay`);
    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      target_pack_id: 'fmc541',
      as_of_date: '2026-12-25',
    });

    expect(client.getCertificateUrl('run/abc')).toBe(`${BASE_URL}/v1/runs/run%2Fabc/certificate.html`);
  });

  it('calls verifyProof, getCheckpoint, and verifyConsistency', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, valid: true, proof_valid: true, checkpoint_valid: null }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, tree_size: 3, root_hash: 'r3', checkpoint: {}, signed_mode: 'unsigned-checkpoint-sha256' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, valid: true, first_size: 1, second_size: 3 }));

    const client = createClient();
    await client.verifyProof({ leaf_payload: { a: 1 }, proof: { leafIndex: 0, treeSize: 1, leafHash: 'l', rootHash: 'r', auditPath: [] } });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/proofs/verify`);

    await client.getCheckpoint(1);
    expect(lastCall().url).toBe(`${BASE_URL}/v1/transparency/checkpoint?consistency_from=1`);

    await client.verifyConsistency({ firstSize: 1, secondSize: 3, firstRoot: 'r1', secondRoot: 'r3', proof: [] });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/transparency/verify-consistency`);
  });

  it('calls approvals, sla alerts, and audit endpoints', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, items: [] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, decision_receipt_sha256: 'deadbeef' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, disclaimer: 'x' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, items: [], pagination: { total: 0, limit: 10, offset: 5, has_more: false }, disclaimer: 'x' }));

    const client = createClient();
    await client.listApprovals({ status: 'PENDING', limit: 20 });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/approvals?status=PENDING&tenantId=${TENANT_ID}&limit=20`);

    await client.decideApproval('apr_1', { action: 'APPROVE', note: 'Verified' });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/approvals/apr_1/decide`);
    expect(JSON.parse(String(lastCall().init.body))).toMatchObject({
      action: 'APPROVE',
      note: 'Verified',
      tenantId: TENANT_ID,
    });

    await client.listSlaAlerts();
    expect(lastCall().url).toBe(`${BASE_URL}/v1/sla/alerts?tenant_id=${TENANT_ID}`);

    await client.listAudit({ limit: 10, offset: 5, packId: 'fmc541', verdict: 'VOIDABLE' });
    expect(lastCall().url).toBe(
      `${BASE_URL}/v1/audit?tenant_id=${TENANT_ID}&limit=10&offset=5&pack_id=fmc541&verdict=VOIDABLE`
    );
  });

  it('calls webhook management endpoints', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, items: [], persisted: false }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, endpoint: { id: 'wh_1' }, persisted: false }, { status: 201 }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, deleted: true, persisted: false }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, delivery: { status: 'DELIVERED' }, persisted: false }));

    const client = createClient();
    await client.listWebhooks();
    expect(lastCall().url).toBe(`${BASE_URL}/v1/webhooks?tenantId=${TENANT_ID}`);
    expect(lastCall().init.method).toBe('GET');

    await client.registerWebhook({ url: 'https://hooks.example.com/sentinel', events: ['approval.created'] });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/webhooks`);
    expect(lastCall().init.method).toBe('POST');
    expect(JSON.parse(String(lastCall().init.body))).toMatchObject({
      url: 'https://hooks.example.com/sentinel',
      events: ['approval.created'],
      tenantId: TENANT_ID,
    });

    await client.deleteWebhook('wh_1');
    expect(lastCall().url).toBe(`${BASE_URL}/v1/webhooks/wh_1?tenantId=${TENANT_ID}`);
    expect(lastCall().init.method).toBe('DELETE');

    await client.testWebhook('wh_1');
    expect(lastCall().url).toBe(`${BASE_URL}/v1/webhooks/wh_1/test`);
    expect(lastCall().init.method).toBe('POST');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ tenantId: TENANT_ID });
  });

  it('calls runAgent, resumeAgent, and getAgentRun', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, taskId: 't1', status: 'COMPLETED' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, taskId: 't1', status: 'COMPLETED' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, taskId: 't1', status: 'COMPLETED' }));

    const client = createClient();
    await client.runAgent({ packId: 'fmc541', invoice: { invoice_number: 'D1' } });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/agent/run`);
    expect(JSON.parse(String(lastCall().init.body))).toMatchObject({
      packId: 'fmc541',
      stream: false,
      tenantId: TENANT_ID,
    });

    await client.resumeAgent('t1', { rawText: 'additional evidence' });
    expect(lastCall().url).toBe(`${BASE_URL}/v1/agent/runs/t1/resume`);
    expect(JSON.parse(String(lastCall().init.body))).toMatchObject({
      rawText: 'additional evidence',
      tenantId: TENANT_ID,
    });

    await client.getAgentRun('t1');
    expect(lastCall().url).toBe(`${BASE_URL}/v1/agent/runs/t1?tenantId=${TENANT_ID}`);
  });

  it('streams and parses chunked SSE events including CRLF and comments', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        ': keepalive\n\n',
        'event: agent.plan\ndata: {"type":"agent.plan","taskId":"t1","step":0,"timestamp":"2026-12-21T00:00:00Z","data":{"tool":"inspect_and_sanitize_input"}}\n\n',
        'event: agent.tool_call\r\ndata: {"taskId":"t1","step":1,',
        '"timestamp":"2026-12-21T00:00:01Z","data":{"tool":"inspect_and_sanitize_input"}}\r\n\r\n',
        'event: agent.complete\ndata: {"type":"agent.complete","taskId":"t1","step":1,"timestamp":"2026-12-21T00:00:02Z","data":{"status":"COMPLETED"}}',
      ])
    );

    const client = createClient();
    const events = [];
    for await (const ev of client.streamAgent({ packId: 'fmc541' })) {
      events.push(ev);
    }

    expect(lastCall().headers.get('Accept')).toBe('text/event-stream');
    expect(JSON.parse(String(lastCall().init.body)).stream).toBe(true);
    expect(events).toHaveLength(3);
    expect(events[0].type).toBe('agent.plan');
    expect(events[1].type).toBe('agent.tool_call');
    expect(events[2].type).toBe('agent.complete');
  });

  it('calls getAgentCard and a2aSendMessage', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: '1.0', name: 'Sentinel' }));
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        jsonrpc: '2.0',
        id: 'req-42',
        result: { id: 'task-42', status: { state: 'completed' } },
      })
    );

    const client = createClient();
    const card = await client.getAgentCard();
    expect(card.protocolVersion).toBe('1.0');
    expect(lastCall().url).toBe(`${BASE_URL}/.well-known/agent-card.json`);

    const rpc = await client.a2aSendMessage({
      id: 'req-42',
      message: { parts: [{ kind: 'data', data: { packId: 'fmc541' } }] },
    });
    expect(rpc.result?.id).toBe('task-42');
    expect(lastCall().url).toBe(`${BASE_URL}/a2a`);
    expect(JSON.parse(String(lastCall().init.body))).toEqual({
      jsonrpc: '2.0',
      id: 'req-42',
      method: 'SendMessage',
      params: {
        message: { role: 'user', parts: [{ kind: 'data', data: { packId: 'fmc541' } }] },
        tenant_id: TENANT_ID,
      },
    });
  });

  it('throws SentinelApiError with status, code, body, and requestId on HTTP errors', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { ok: false, error: 'GEMINI_API_KEY is not configured', code: 'GEMINI_KEY_MISSING' },
        { status: 503, headers: { 'X-Request-Id': 'req-err-503' } }
      )
    );

    const client = createClient();
    let caught: unknown;
    try {
      await client.extract({ rawText: 'hello' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SentinelApiError);
    const apiErr = caught as SentinelApiError;
    expect(apiErr.status).toBe(503);
    expect(apiErr.code).toBe('GEMINI_KEY_MISSING');
    expect(apiErr.requestId).toBe('req-err-503');
    expect(apiErr.message).toBe('GEMINI_API_KEY is not configured');
    expect(apiErr.body).toEqual({
      ok: false,
      error: 'GEMINI_API_KEY is not configured',
      code: 'GEMINI_KEY_MISSING',
    });
  });

  it('throws SentinelApiError when a2aSendMessage returns a JSON-RPC error object', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32602, message: 'Invalid tenant_id' },
      })
    );

    const client = createClient();
    await expect(
      client.a2aSendMessage({ message: { parts: [{ kind: 'text', text: 'check' }] } })
    ).rejects.toMatchObject({
      name: 'SentinelApiError',
      status: 400,
      code: '-32602',
      message: 'Invalid tenant_id',
    });
  });

  it('throws SentinelApiError when streamAgent receives a non-2xx response', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ ok: false, error: 'Rate limit exceeded', code: 'RATE_LIMITED' }, { status: 429, headers: { 'X-Request-Id': 'req-sse-429' } })
    );

    const client = createClient();
    const iter = client.streamAgent({ packId: 'fmc541' });
    await expect(iter.next()).rejects.toMatchObject({
      name: 'SentinelApiError',
      status: 429,
      code: 'RATE_LIMITED',
      requestId: 'req-sse-429',
    });
  });
});
