import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildSupabaseHeaders,
  persistComplianceManifest,
  insertHumanApproval,
  logHumanApproval,
  listHumanApprovals,
  decideHumanApproval,
  type LedgerEnv,
  type HumanApprovalRow,
} from './ledger';

const SUPABASE_URL = 'https://example-project.supabase.co/';
const SECRET_KEY = 'sb_secret_test123_super_secret';
const LEGACY_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature123';
const SAMPLE_HASH = 'a'.repeat(64);
const SAMPLE_ID = '11111111-2222-4333-8444-555555555555';
const SAMPLE_TENANT_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function makeSecretEnv(): LedgerEnv {
  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SECRET_KEY,
  };
}

function makeJwtEnv(): LedgerEnv {
  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: LEGACY_JWT,
  };
}

function makeSampleApprovalRow(overrides: Partial<HumanApprovalRow> = {}): HumanApprovalRow {
  return {
    id: SAMPLE_ID,
    tenant_id: SAMPLE_TENANT_UUID,
    invoice_number: 'INV-2026-0099',
    doc_type: 'PINT_AE_INVOICE',
    min_confidence: 0.72,
    threshold: 0.88,
    sha256_manifest: SAMPLE_HASH,
    injection_blocked: false,
    redacted_count: 1,
    redacted_payload: { sellerTrn15: '[REDACTED_TRN]' },
    reason: 'Confidence below 0.88 threshold',
    status: 'PENDING',
    decision_note: null,
    decided_by: null,
    decided_at: null,
    decision_receipt_sha256: null,
    created_at: '2026-12-21T05:00:00.000Z',
    updated_at: '2026-12-21T05:00:00.000Z',
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildSupabaseHeaders', () => {
  it('sets apikey and omits Authorization header for sb_secret_ keys', () => {
    const headers = buildSupabaseHeaders('sb_secret_test123', {
      'Content-Type': 'application/json',
      Authorization: 'Bearer should-be-ignored',
    });

    expect(headers.apikey).toBe('sb_secret_test123');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
  });

  it('sets both apikey and Authorization Bearer for legacy eyJ JWT keys', () => {
    const headers = buildSupabaseHeaders(LEGACY_JWT, {
      Prefer: 'return=representation',
    });

    expect(headers.apikey).toBe(LEGACY_JWT);
    expect(headers.Authorization).toBe(`Bearer ${LEGACY_JWT}`);
    expect(headers.Prefer).toBe('return=representation');
  });

  it('sets apikey and omits Authorization header for unknown non-JWT tokens', () => {
    const headers = buildSupabaseHeaders('opaque_custom_token_abc', {
      'Content-Type': 'application/json',
    });

    expect(headers.apikey).toBe('opaque_custom_token_abc');
    expect(headers.Authorization).toBeUndefined();
  });
});

describe('persistComplianceManifest', () => {
  it('posts to compliance_passports and returns persisted=true with id', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: 'passport-123' }]), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const validTenant = '11111111-1111-4111-8111-111111111111';
    const result = await persistComplianceManifest(makeSecretEnv(), {
      tenant_id: validTenant,
      sha256_manifest: SAMPLE_HASH,
      invoice_number: 'INV-2026-0001',
      doc_type: 'PINT_AE_INVOICE',
      status: 'PASS',
      penalty_exposure_aed: 0,
      cpu_ms: 1.25,
      source: 'validate',
      manifest_payload: { algorithm: 'SHA-256', hash: SAMPLE_HASH },
    });

    expect(result).toEqual({
      persisted: true,
      table: 'compliance_passports',
      http_status: 201,
      id: 'passport-123',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example-project.supabase.co/rest/v1/compliance_passports');
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers.apikey).toBe(SECRET_KEY);
    expect(headers.Authorization).toBeUndefined();
    expect(headers.Prefer).toBe('return=representation');

    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      tenant_id: validTenant,
      sha256_manifest: SAMPLE_HASH,
      invoice_number: 'INV-2026-0001',
      doc_type: 'PINT_AE_INVOICE',
      status: 'PASS',
      penalty_exposure_aed: 0,
      cpu_ms: 1.25,
      source: 'validate',
      manifest_payload: { algorithm: 'SHA-256', hash: SAMPLE_HASH },
    });
    expect(typeof body.created_at).toBe('string');
  });

  it('gracefully handles empty 201 response body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, { status: 201 })
    );

    const result = await persistComplianceManifest(makeSecretEnv(), {
      sha256_manifest: SAMPLE_HASH,
      invoice_number: 'INV-2026-0002',
      status: 'FAIL',
      penalty_exposure_aed: 5000,
      cpu_ms: 0.75,
    });

    expect(result).toEqual({
      persisted: true,
      table: 'compliance_passports',
      http_status: 201,
    });
  });

  it('returns env_not_bound when Supabase env vars are missing', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const result = await persistComplianceManifest({}, {
      sha256_manifest: SAMPLE_HASH,
      invoice_number: 'INV-2026-0003',
      status: 'PASS',
      penalty_exposure_aed: 0,
      cpu_ms: 0.5,
    });

    expect(result).toEqual({
      persisted: false,
      table: 'compliance_passports',
      reason: 'env_not_bound',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns http_error with status and redacts secrets on HTTP failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(`Unauthorized key=${SECRET_KEY}`, { status: 401 })
    );

    const result = await persistComplianceManifest(makeSecretEnv(), {
      sha256_manifest: SAMPLE_HASH,
      invoice_number: 'INV-2026-0004',
      status: 'PASS',
      penalty_exposure_aed: 0,
      cpu_ms: 0.5,
    });

    expect(result.persisted).toBe(false);
    expect(result.table).toBe('compliance_passports');
    expect(result.reason).toBe('http_error');
    expect(result.http_status).toBe(401);
    expect(result.error).toContain('[REDACTED_SECRET]');
    expect(result.error).not.toContain(SECRET_KEY);
  });

  it('returns network_error on rejected fetch and redacts secrets', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      new Error(`Connection reset while sending ${SECRET_KEY}`)
    );

    const result = await persistComplianceManifest(makeSecretEnv(), {
      sha256_manifest: SAMPLE_HASH,
      invoice_number: 'INV-2026-0005',
      status: 'PASS',
      penalty_exposure_aed: 0,
      cpu_ms: 0.5,
    });

    expect(result.persisted).toBe(false);
    expect(result.table).toBe('compliance_passports');
    expect(result.reason).toBe('network_error');
    expect(result.error).toContain('[REDACTED_SECRET]');
    expect(result.error).not.toContain(SECRET_KEY);
  });
});

describe('insertHumanApproval & logHumanApproval', () => {
  it('omits Authorization header for sb_secret_ key and includes it for legacy eyJ JWT', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ id: 'approval-1' }]), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ id: 'approval-2' }]), { status: 201 })
      );

    const record = {
      invoice_number: 'INV-2026-0010',
      doc_type: 'PINT_AE_INVOICE',
      min_confidence: 0.71,
      threshold: 0.88,
      sha256_manifest: SAMPLE_HASH,
      injection_blocked: true,
      redacted_count: 2,
      redacted_payload: { note: '[BLOCKED_INJECTION]' },
      reason: 'OCR confidence below 0.88',
    };

    const resSecret = await insertHumanApproval(makeSecretEnv(), record);
    expect(resSecret).toEqual({
      persisted: true,
      table: 'human_approvals',
      http_status: 201,
      id: 'approval-1',
    });

    const firstHeaders = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(firstHeaders.apikey).toBe(SECRET_KEY);
    expect(firstHeaders.Authorization).toBeUndefined();

    const resJwt = await logHumanApproval(makeJwtEnv(), record);
    expect(resJwt).toEqual({
      logged: true,
      table: 'human_approvals',
      http_status: 201,
      id: 'approval-2',
    });

    const secondHeaders = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(secondHeaders.apikey).toBe(LEGACY_JWT);
    expect(secondHeaders.Authorization).toBe(`Bearer ${LEGACY_JWT}`);
  });

  it('omits non-UUID tenant_id and preserves valid UUID tenant_id on human_approvals insert', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'approval-3' }]), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'approval-4' }]), { status: 201 }));

    const base = {
      invoice_number: 'INV-2026-0011',
      doc_type: 'PINT_AE_INVOICE',
      min_confidence: 0.7,
      sha256_manifest: SAMPLE_HASH,
      injection_blocked: false,
      redacted_count: 0,
      redacted_payload: {},
      reason: 'Low confidence',
    };

    await insertHumanApproval(makeSecretEnv(), { ...base, tenant_id: 'default' });
    await insertHumanApproval(makeSecretEnv(), { ...base, tenant_id: SAMPLE_TENANT_UUID });

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(firstBody.tenant_id).toBeUndefined();
    expect(secondBody.tenant_id).toBe(SAMPLE_TENANT_UUID);
  });
});

describe('listHumanApprovals', () => {
  it('filters by status and tenantId with explicit redacted select projection', async () => {
    const row = makeSampleApprovalRow();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([row]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await listHumanApprovals(makeSecretEnv(), {
      status: 'PENDING',
      tenantId: SAMPLE_TENANT_UUID,
      limit: 25,
    });

    expect(result).toEqual({
      ok: true,
      persisted: true,
      items: [row],
      http_status: 200,
    });

    const [url, init] = fetchMock.mock.calls[0];
    const parsedUrl = new URL(String(url));
    expect(parsedUrl.pathname).toBe('/rest/v1/human_approvals');
    expect(parsedUrl.searchParams.get('order')).toBe('created_at.desc');
    expect(parsedUrl.searchParams.get('limit')).toBe('25');
    expect(parsedUrl.searchParams.get('status')).toBe('eq.PENDING');
    expect(parsedUrl.searchParams.get('tenant_id')).toBe(`eq.${SAMPLE_TENANT_UUID}`);
    const select = parsedUrl.searchParams.get('select') ?? '';
    expect(select).toContain('redacted_payload');
    expect(select).toContain('decision_receipt_sha256');
    expect(select).not.toBe('*');

    const headers = init?.headers as Record<string, string>;
    expect(headers.apikey).toBe(SECRET_KEY);
    expect(headers.Authorization).toBeUndefined();
  });

  it('rejects non-UUID tenantId filter without calling fetch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const result = await listHumanApprovals(makeSecretEnv(), { tenantId: 'not-a-uuid' });
    expect(result).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 400,
      reason: 'invalid_decision',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('omits status filter when status is ALL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([]), { status: 200 })
    );

    const result = await listHumanApprovals(makeSecretEnv(), { status: 'ALL' });
    expect(result.ok).toBe(true);
    expect(result.items).toEqual([]);

    const parsedUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(parsedUrl.searchParams.get('status')).toBeNull();
  });

  it('returns ok=false with env_not_bound when env is missing', async () => {
    const result = await listHumanApprovals({});
    expect(result).toEqual({
      ok: false,
      persisted: false,
      items: [],
      http_status: 503,
      reason: 'env_not_bound',
    });
  });
});

describe('decideHumanApproval', () => {
  it('transitions PENDING -> APPROVED with 64-hex SHA-256 receipt and atomic status=eq.PENDING PATCH', async () => {
    const pending = makeSampleApprovalRow({ status: 'PENDING' });
    const approved = makeSampleApprovalRow({
      status: 'APPROVED',
      decision_note: 'Verified against original TRN certificate',
      decided_by: 'compliance-officer@acme.ae',
      decided_at: '2026-12-21T06:00:00.000Z',
    });

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: pending.id,
              status: pending.status,
              sha256_manifest: pending.sha256_manifest,
              tenant_id: pending.tenant_id,
              invoice_number: pending.invoice_number,
            },
          ]),
          { status: 200 }
        )
      )
      .mockImplementationOnce(async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify([
            {
              ...approved,
              decision_receipt_sha256: body.decision_receipt_sha256,
              decided_at: body.decided_at,
              updated_at: body.updated_at,
            },
          ]),
          { status: 200 }
        );
      });

    const result = await decideHumanApproval(makeSecretEnv(), SAMPLE_ID, {
      action: 'APPROVE',
      note: 'Verified against original TRN certificate',
      decidedBy: 'compliance-officer@acme.ae',
      tenantId: SAMPLE_TENANT_UUID,
    });

    expect(result.ok).toBe(true);
    expect(result.persisted).toBe(true);
    expect(result.http_status).toBe(200);
    expect(result.decision_receipt_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.approval?.status).toBe('APPROVED');
    expect(result.approval?.decision_receipt_sha256).toBe(result.decision_receipt_sha256);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const patchUrl = new URL(String(fetchMock.mock.calls[1][0]));
    const patchInit = fetchMock.mock.calls[1][1];
    expect(patchInit?.method).toBe('PATCH');
    expect(patchUrl.searchParams.get('id')).toBe(`eq.${SAMPLE_ID}`);
    expect(patchUrl.searchParams.get('status')).toBe('eq.PENDING');
    expect(patchUrl.searchParams.get('tenant_id')).toBe(`eq.${SAMPLE_TENANT_UUID}`);

    const patchBody = JSON.parse(String(patchInit?.body));
    expect(patchBody.status).toBe('APPROVED');
    expect(patchBody.decision_note).toBe('Verified against original TRN certificate');
    expect(patchBody.decided_by).toBe('compliance-officer@acme.ae');
    expect(patchBody.decision_receipt_sha256).toBe(result.decision_receipt_sha256);
    expect(patchBody.updated_at).toBe(patchBody.decided_at);
  });

  it('transitions PENDING -> REJECTED with reviewer note and decidedBy', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: SAMPLE_ID,
              status: 'PENDING',
              sha256_manifest: SAMPLE_HASH,
              tenant_id: 'acme-uae',
              invoice_number: 'INV-2026-0099',
            },
          ]),
          { status: 200 }
        )
      )
      .mockImplementationOnce(async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify([
            makeSampleApprovalRow({
              status: body.status,
              decision_note: body.decision_note,
              decided_by: body.decided_by,
              decided_at: body.decided_at,
              decision_receipt_sha256: body.decision_receipt_sha256,
            }),
          ]),
          { status: 200 }
        );
      });

    const result = await decideHumanApproval(makeSecretEnv(), SAMPLE_ID, {
      action: 'REJECT',
      note: 'Missing signed commercial invoice page 2',
      decidedBy: 'auditor-1',
    });

    expect(result.ok).toBe(true);
    expect(result.persisted).toBe(true);
    expect(result.approval?.status).toBe('REJECTED');
    expect(result.approval?.decision_note).toBe('Missing signed commercial invoice page 2');
    expect(result.approval?.decided_by).toBe('auditor-1');
    expect(result.decision_receipt_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects already-decided approval row with 409 already_decided', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            id: SAMPLE_ID,
            status: 'APPROVED',
            sha256_manifest: SAMPLE_HASH,
            tenant_id: 'acme-uae',
            invoice_number: 'INV-2026-0099',
          },
        ]),
        { status: 200 }
      )
    );

    const result = await decideHumanApproval(makeSecretEnv(), SAMPLE_ID, {
      action: 'REJECT',
      note: 'Too late',
    });

    expect(result).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 409,
      reason: 'already_decided',
      current_status: 'APPROVED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns 404 not_found for unknown approval ID', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([]), { status: 200 })
    );

    const result = await decideHumanApproval(makeSecretEnv(), '99999999-9999-4999-8999-999999999999', {
      action: 'APPROVE',
    });

    expect(result).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 404,
      reason: 'not_found',
    });
  });

  it('returns 409 already_decided on race-condition empty PATCH result', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: SAMPLE_ID,
              status: 'PENDING',
              sha256_manifest: SAMPLE_HASH,
              tenant_id: 'acme-uae',
              invoice_number: 'INV-2026-0099',
            },
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

    const result = await decideHumanApproval(makeSecretEnv(), SAMPLE_ID, {
      action: 'APPROVE',
    });

    expect(result).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 409,
      reason: 'already_decided',
    });
  });

  it('rejects invalid action and unsafe ID characters without calling fetch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const badAction = await decideHumanApproval(makeSecretEnv(), SAMPLE_ID, {
      action: 'DELETE' as 'APPROVE',
    });
    expect(badAction).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 400,
      reason: 'invalid_decision',
    });

    const badIds = ['', '../admin', 'id&status=eq.APPROVED', 'id,or(true)', 'abc def'];
    for (const id of badIds) {
      const res = await decideHumanApproval(makeSecretEnv(), id, { action: 'APPROVE' });
      expect(res).toMatchObject({
        ok: false,
        persisted: false,
        http_status: 400,
        reason: 'invalid_decision',
      });
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('cross-tenant isolation', () => {
  const TENANT_A_UUID = 'aaaaaaaa-1111-4111-8111-111111111111';
  const TENANT_B_UUID = 'bbbbbbbb-2222-4222-8222-222222222222';
  const TENANT_B_APPROVAL_ID = '22222222-3333-4444-8555-666666666666';

  it('listHumanApprovals scopes query to tenant_id=eq.<tenantA> and never leaks Tenant B records when filtered', async () => {
    const tenantARow = makeSampleApprovalRow({
      id: SAMPLE_ID,
      tenant_id: TENANT_A_UUID,
      invoice_number: 'INV-TENANT-A-001',
    });
    const tenantBRow = makeSampleApprovalRow({
      id: TENANT_B_APPROVAL_ID,
      tenant_id: TENANT_B_UUID,
      invoice_number: 'INV-TENANT-B-001',
    });
    const db = [tenantARow, tenantBRow];

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (input) => {
      const parsed = new URL(String(input));
      const tenantFilter = parsed.searchParams.get('tenant_id');
      const filtered = tenantFilter?.startsWith('eq.')
        ? db.filter((row) => row.tenant_id === tenantFilter.slice(3))
        : db;
      return new Response(JSON.stringify(filtered), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const result = await listHumanApprovals(makeSecretEnv(), {
      status: 'PENDING',
      tenantId: TENANT_A_UUID,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const parsedUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(parsedUrl.searchParams.get('tenant_id')).toBe(`eq.${TENANT_A_UUID}`);
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].tenant_id).toBe(TENANT_A_UUID);
    expect(result.items.some((r) => r.tenant_id === TENANT_B_UUID)).toBe(false);
  });

  it('decideHumanApproval scopes GET lookup to tenant_id=eq.<tenantA> and returns 404 not_found with no PATCH mutation for Tenant B approval', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await decideHumanApproval(makeSecretEnv(), TENANT_B_APPROVAL_ID, {
      action: 'APPROVE',
      decidedBy: 'tenant-a-reviewer',
      note: 'Cross-tenant attempt',
      tenantId: TENANT_A_UUID,
    });

    expect(result).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 404,
      reason: 'not_found',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const getUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(fetchMock.mock.calls[0][1]?.method).toBe('GET');
    expect(getUrl.searchParams.get('id')).toBe(`eq.${TENANT_B_APPROVAL_ID}`);
    expect(getUrl.searchParams.get('tenant_id')).toBe(`eq.${TENANT_A_UUID}`);
  });

  it('decideHumanApproval enforces tenant_id=eq.<tenantA> on BOTH GET lookup and PATCH update', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: TENANT_B_APPROVAL_ID,
              status: 'PENDING',
              sha256_manifest: SAMPLE_HASH,
              tenant_id: TENANT_A_UUID,
              invoice_number: 'INV-TENANT-A-002',
            },
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

    const result = await decideHumanApproval(makeSecretEnv(), TENANT_B_APPROVAL_ID, {
      action: 'REJECT',
      decidedBy: 'tenant-a-reviewer',
      tenantId: TENANT_A_UUID,
    });

    expect(result).toMatchObject({
      ok: false,
      persisted: false,
      http_status: 409,
      reason: 'already_decided',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const getUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(fetchMock.mock.calls[0][1]?.method).toBe('GET');
    expect(getUrl.searchParams.get('tenant_id')).toBe(`eq.${TENANT_A_UUID}`);

    const patchUrl = new URL(String(fetchMock.mock.calls[1][0]));
    expect(fetchMock.mock.calls[1][1]?.method).toBe('PATCH');
    expect(patchUrl.searchParams.get('id')).toBe(`eq.${TENANT_B_APPROVAL_ID}`);
    expect(patchUrl.searchParams.get('status')).toBe('eq.PENDING');
    expect(patchUrl.searchParams.get('tenant_id')).toBe(`eq.${TENANT_A_UUID}`);
  });

  it('rejects non-UUID tenantId values with 400 invalid_decision without issuing unscoped queries', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const badTenants = [
      'tenant-a',
      'default',
      'not-a-uuid',
      `${TENANT_A_UUID}&or=(true)`,
      `eq.${TENANT_A_UUID}`,
    ];

    for (const badTenant of badTenants) {
      const listRes = await listHumanApprovals(makeSecretEnv(), { tenantId: badTenant });
      expect(listRes).toMatchObject({
        ok: false,
        persisted: false,
        http_status: 400,
        reason: 'invalid_decision',
      });

      const decideRes = await decideHumanApproval(makeSecretEnv(), SAMPLE_ID, {
        action: 'APPROVE',
        tenantId: badTenant,
      });
      expect(decideRes).toMatchObject({
        ok: false,
        persisted: false,
        http_status: 400,
        reason: 'invalid_decision',
      });
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

