import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_API_SCOPES,
  API_KEY_PREFIX_LIVE,
  TenantApiKeyStore,
  authenticateRequest,
  constantTimeEqual,
  generateTenantApiKey,
  hasScope,
  hashApiKey,
  isValidTenantUuid,
  parseApiKeyFormat,
  verifyApiKeyRecord,
} from '../auth';
import {
  NonceReplayGuard,
  defaultNonceReplayGuard,
  evaluatePayment402Gate,
  isHttp402Enabled,
  signPaymentToken,
} from '../payment402';
import {
  IdempotencyStore,
  JsonRequestLimitError,
  SECURITY_HEADERS,
  ServerTiming,
  applySecurityHeaders,
  assertJsonRequestLimits,
  buildScopedIdempotencyKey,
  checkRateLimit,
  createRequestId,
  getClientIp,
  getRateLimitStoreSize,
  resetRateLimitStore,
} from '../security';
import {
  deleteWebhook,
  deliverWebhookTest,
  listWebhooks,
  registerWebhook,
  resetWebhookStore,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSignature,
} from '../webhooks';
import { ClearingWorkflow, ClearingWorkflowSpec, type WorkflowStepRunner } from '../workflow';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

afterEach(() => {
  resetRateLimitStore();
  resetWebhookStore();
  defaultNonceReplayGuard.clear();
  vi.restoreAllMocks();
});

describe('security.ts', () => {
  it('applySecurityHeaders sets all baseline headers and supports overrides', () => {
    const written = new Map<string, string>();
    applySecurityHeaders(
      {
        header: (k, v) => {
          written.set(k, v);
        },
      },
      { 'X-Request-Id': 'req_test' }
    );

    expect(written.get('Content-Security-Policy')).toBe(SECURITY_HEADERS['Content-Security-Policy']);
    expect(written.get('X-Content-Type-Options')).toBe('nosniff');
    expect(written.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(written.get('Permissions-Policy')).toContain('camera=()');
    expect(written.get('X-Request-Id')).toBe('req_test');
  });

  it('checkRateLimit enforces limit, resets after window, and evicts stale keys under max cap', () => {
    const t0 = 1_700_000_000_000;
    expect(checkRateLimit('1.2.3.4', 2, 1000, t0)).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkRateLimit('1.2.3.4', 2, 1000, t0 + 100)).toMatchObject({ allowed: true, remaining: 0 });
    const blocked = checkRateLimit('1.2.3.4', 2, 1000, t0 + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);

    // After window elapses, requests are allowed again.
    expect(checkRateLimit('1.2.3.4', 2, 1000, t0 + 1001).allowed).toBe(true);

    // Bounded maxKeys guard evicts oldest/expired buckets.
    resetRateLimitStore();
    for (let i = 0; i < 10; i++) {
      checkRateLimit(`ip-${i}`, 5, 1000, t0 + i, 4);
    }
    expect(getRateLimitStoreSize()).toBeLessThanOrEqual(4);
  });

  it('getClientIp prefers cf-connecting-ip over x-forwarded-for', () => {
    const headers = new Headers({
      'cf-connecting-ip': '203.0.113.10',
      'x-forwarded-for': '198.51.100.2, 198.51.100.3',
    });
    expect(getClientIp(headers)).toBe('203.0.113.10');
    expect(getClientIp({ 'x-forwarded-for': '198.51.100.9, 10.0.0.1' })).toBe('198.51.100.9');
  });

  it('IdempotencyStore enforces TTL expiration and maxSize eviction', () => {
    const store = new IdempotencyStore<{ ok: boolean }>({ defaultTtlMs: 500, maxSize: 2 });
    const t0 = 1_700_000_000_000;
    const key1 = buildScopedIdempotencyKey(TENANT_A, 'k1');
    const key2 = buildScopedIdempotencyKey(TENANT_A, 'k2');
    const key3 = buildScopedIdempotencyKey(TENANT_B, 'k3');

    store.set(key1, { ok: true }, 500, t0);
    store.set(key2, { ok: false }, 500, t0 + 10);
    expect(store.get(key1, t0 + 100)).toEqual({ ok: true });

    // Adding 3rd item evicts oldest entry when full.
    store.set(key3, { ok: true }, 500, t0 + 20);
    expect(store.size).toBeLessThanOrEqual(2);
    expect(store.has(key1, t0 + 25)).toBe(false);
    expect(store.get(key3, t0 + 25)).toEqual({ ok: true });

    // Expires after TTL.
    expect(store.get(key3, t0 + 521)).toBeUndefined();
  });

  it('createRequestId returns unique IDs and ServerTiming emits valid header', () => {
    const a = createRequestId();
    const b = createRequestId();
    expect(a).toMatch(/^req_/);
    expect(a).not.toBe(b);

    const timing = new ServerTiming();
    timing.mark('firewall', 1.23456, 'Edge Firewall');
    timing.mark('engine', 0.5);
    const header = timing.toHeader();
    expect(header).toBe('firewall;desc="Edge Firewall";dur=1.235, engine;dur=0.500');
  });

  it('assertJsonRequestLimits enforces maxBytes, maxDepth, and malformed JSON checks', () => {
    expect(assertJsonRequestLimits('{"ok":true,"n":1}', 1024, 8)).toEqual({ ok: true, n: 1 });

    // Exceeds byte limit before parse (even if JSON would be malformed).
    expect(() => assertJsonRequestLimits('x'.repeat(200), 64, 8)).toThrow(JsonRequestLimitError);
    try {
      assertJsonRequestLimits('x'.repeat(200), 64, 8);
    } catch (err) {
      expect((err as JsonRequestLimitError).httpStatus).toBe(413);
      expect((err as JsonRequestLimitError).code).toBe('MAX_BYTES_EXCEEDED');
    }

    // Exceeds nesting depth.
    const deep = '{"a":'.repeat(10) + '1' + '}'.repeat(10);
    expect(() => assertJsonRequestLimits(deep, 4096, 5)).toThrow(JsonRequestLimitError);

    // Malformed JSON.
    expect(() => assertJsonRequestLimits('{bad json', 1024, 5)).toThrow(JsonRequestLimitError);
  });
});

describe('auth.ts', () => {
  it('validates strict UUID tenant IDs and blocks filter injection', () => {
    expect(isValidTenantUuid(TENANT_A)).toBe(true);
    expect(isValidTenantUuid('default')).toBe(false);
    expect(isValidTenantUuid(`${TENANT_A}&or=(true)`)).toBe(false);
    expect(isValidTenantUuid('')).toBe(false);
  });

  it('constantTimeEqual returns accurate equality results', () => {
    expect(constantTimeEqual('abc123', 'abc123')).toBe(true);
    expect(constantTimeEqual('abc123', 'abc124')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });

  it('generates sg_live_ / sg_test_ keys with salted SHA-256 hashes and authenticates scopes', async () => {
    const liveKey = await generateTenantApiKey({
      tenantId: TENANT_A,
      env: 'live',
      scopes: ['scan', 'approvals:read'],
      label: 'ci-runner',
    });
    const testKey = await generateTenantApiKey({
      tenantId: TENANT_B,
      env: 'test',
      scopes: ['admin'],
      label: 'sandbox-admin',
    });

    expect(liveKey.plaintextKey.startsWith('sg_live_')).toBe(true);
    expect(testKey.plaintextKey.startsWith('sg_test_')).toBe(true);
    expect(parseApiKeyFormat(liveKey.plaintextKey)?.env).toBe('live');
    expect(parseApiKeyFormat('sk_live_invalid')).toBeNull();
    expect(liveKey.record.key_hash).toBe(await hashApiKey(liveKey.plaintextKey, liveKey.record.key_salt));
    expect(liveKey.record.key_hash).not.toBe(liveKey.plaintextKey);

    const store = new TenantApiKeyStore();
    store.add(liveKey.record);
    store.add(testKey.record);

    const okScan = await authenticateRequest(
      { Authorization: `Bearer ${liveKey.plaintextKey}` },
      store,
      { requiredScope: 'scan' }
    );
    expect(okScan.ok).toBe(true);
    if (okScan.ok) {
      expect(okScan.principal.tenantId).toBe(TENANT_A);
      expect(hasScope(okScan.principal, 'approvals:read')).toBe(true);
      expect(hasScope(okScan.principal, 'webhooks:write')).toBe(false);
    }

    const deniedScope = await authenticateRequest(
      { 'X-Sentinel-API-Key': liveKey.plaintextKey },
      store,
      { requiredScope: 'webhooks:write' }
    );
    expect(deniedScope).toMatchObject({ ok: false, status: 403, code: 'INSUFFICIENT_SCOPE' });

    // admin scope satisfies every defined scope.
    for (const scope of ALL_API_SCOPES) {
      const res = await authenticateRequest({ 'X-Sentinel-API-Key': testKey.plaintextKey }, store, {
        requiredScope: scope,
      });
      expect(res.ok).toBe(true);
    }
  });

  it('rejects revoked, expired, tampered, and non-UUID tenant records', async () => {
    const testNowMs = 1_700_000_000_000;
    const gen = await generateTenantApiKey({
      tenantId: TENANT_A,
      env: 'live',
      scopes: ['scan'],
      expiresAt: new Date(testNowMs).toISOString(),
    });

    const expired = await verifyApiKeyRecord(gen.plaintextKey, gen.record, testNowMs + 1_000);
    expect(expired).toMatchObject({ ok: false, status: 401, code: 'KEY_EXPIRED' });

    const revoked = await verifyApiKeyRecord(
      gen.plaintextKey,
      { ...gen.record, expires_at: null, revoked_at: new Date(testNowMs).toISOString() },
      testNowMs
    );
    expect(revoked).toMatchObject({ ok: false, status: 401, code: 'KEY_REVOKED' });

    const badTenant = await verifyApiKeyRecord(
      gen.plaintextKey,
      {
        ...gen.record,
        tenant_id: 'not-a-uuid',
      },
      testNowMs
    );
    expect(badTenant).toMatchObject({ ok: false, status: 401, code: 'INVALID_TENANT_ID' });

    const secretPart = gen.plaintextKey.slice(API_KEY_PREFIX_LIVE.length);
    const replacement = secretPart[0] === 'A' ? 'B' : 'A';
    const tamperedKey = `${API_KEY_PREFIX_LIVE}${replacement}${secretPart.slice(1)}`;
    const wrongKey = await verifyApiKeyRecord(
      tamperedKey,
      { ...gen.record, expires_at: null },
      testNowMs
    );
    expect(wrongKey).toMatchObject({ ok: false, status: 401, code: 'KEY_NOT_FOUND' });
  });

  it('rejects non-UUID tenantId on key generation', async () => {
    await expect(
      generateTenantApiKey({ tenantId: 'default', env: 'test', scopes: ['scan'] })
    ).rejects.toThrow(/UUID/);
  });
});

describe('webhooks.ts', () => {
  it('SSRF guard blocks localhost, private IPs, metadata, IPv6 internal, non-HTTPS, credentials, and numeric hosts', () => {
    const blockedUrls = [
      'http://example.com/hook',
      'https://user:pass@example.com/hook',
      'https://localhost/hook',
      'https://sub.localhost/hook',
      'https://api.internal/hook',
      'https://127.0.0.1/hook',
      'https://10.0.0.5/hook',
      'https://172.16.0.1/hook',
      'https://192.168.1.1/hook',
      'https://169.254.169.254/latest/meta-data/',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://[::1]/hook',
      'https://[fc00::1]/hook',
      'https://[fe80::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://[::ffff:a9fe:a9fe]/hook',
      'https://2130706433/hook',
      'https://0x7f000001/hook',
    ];
    for (const url of blockedUrls) {
      expect(validateWebhookUrl(url).ok, `expected blocked: ${url}`).toBe(false);
    }

    expect(validateWebhookUrl('https://hooks.example.com/sentinel').ok).toBe(true);
  });

  it('computes and verifies HMAC-SHA256 webhook signatures', async () => {
    const secret = 'whsec_test_secret';
    const body = JSON.stringify({ event: 'webhook.test' });
    const sig = await signWebhookPayload(secret, 1700000000, body);
    expect(sig.startsWith('sha256=')).toBe(true);
    expect(await verifyWebhookSignature(secret, 1700000000, body, sig)).toBe(true);
    expect(await verifyWebhookSignature(secret, 1700000001, body, sig)).toBe(false);
    expect(await verifyWebhookSignature('wrong', 1700000000, body, sig)).toBe(false);
  });

  it('registers, isolates by tenant, delivers signed payload with bounded retries, and gracefully returns persisted:false when unbound', async () => {
    const reg = await registerWebhook(undefined, {
      tenantId: TENANT_A,
      url: 'https://hooks.example.com/events',
      description: 'ERP receiver',
    });
    expect(reg.ok).toBe(true);
    expect(reg.persisted).toBe(false);
    expect(reg.reason).toBe('env_not_bound');
    expect(reg.endpoint).toBeDefined();
    expect(reg.signing_secret?.startsWith('whsec_')).toBe(true);

    // Tenant B cannot list, deliver, or delete Tenant A's webhook.
    const listB = await listWebhooks(undefined, TENANT_B);
    expect(listB.items).toHaveLength(0);
    const crossDeliver = await deliverWebhookTest(undefined, TENANT_B, reg.endpoint!.id);
    expect(crossDeliver.ok).toBe(false);
    expect(crossDeliver.reason).toBe('not_found');
    const crossDelete = await deleteWebhook(undefined, TENANT_B, reg.endpoint!.id);
    expect(crossDelete.ok).toBe(false);

    // Fails twice, succeeds on 3rd attempt (maxRetries = 2).
    let calls = 0;
    let capturedSig = '';
    let capturedTs = '';
    let capturedBody = '';
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      const hdrs = new Headers(init?.headers);
      capturedSig = hdrs.get('X-Sentinel-Signature-256') ?? '';
      capturedTs = hdrs.get('X-Sentinel-Timestamp') ?? '';
      capturedBody = String(init?.body ?? '');
      if (calls < 3) {
        return new Response('temporary error', { status: 502 });
      }
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const delivered = await deliverWebhookTest(undefined, TENANT_A, reg.endpoint!.id, {
      fetchImpl: fetchMock,
      maxRetries: 5, // capped internally at 2 retries -> max 3 attempts
      retryDelayMs: 0,
      timeoutMs: 2000,
    });
    expect(delivered.ok).toBe(true);
    expect(delivered.delivery?.status).toBe('DELIVERED');
    expect(delivered.delivery?.attempt_count).toBe(3);
    expect(calls).toBe(3);
    expect(
      await verifyWebhookSignature(reg.signing_secret!, capturedTs, capturedBody, capturedSig)
    ).toBe(true);

    // Delete succeeds for owning tenant.
    const delA = await deleteWebhook(undefined, TENANT_A, reg.endpoint!.id);
    expect(delA.ok).toBe(true);
    expect(delA.deleted).toBe(true);
  });

  it('uses apikey-only header (never Authorization Bearer) when persisting with sb_secret_ key', async () => {
    const capturedHeaders: Headers[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        capturedHeaders.push(new Headers(init?.headers));
        return new Response(JSON.stringify([{ id: 'ok' }]), { status: 201 });
      })
    );

    const res = await registerWebhook(
      {
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_non_jwt_key',
      },
      { tenantId: TENANT_A, url: 'https://hooks.example.com/sb' }
    );
    expect(res.ok).toBe(true);
    expect(res.persisted).toBe(true);
    expect(capturedHeaders).toHaveLength(1);
    expect(capturedHeaders[0].get('apikey')).toBe('sb_secret_test_non_jwt_key');
    expect(capturedHeaders[0].get('authorization')).toBeNull();
  });
});

describe('payment402.ts', () => {
  const requirement = {
    amountMinor: 250,
    currency: 'USD',
    resource: '/v1/unlock/INV-100',
  };

  it('passes through when ENABLE_HTTP_402 is unset or false', async () => {
    expect(isHttp402Enabled(undefined)).toBe(false);
    expect(isHttp402Enabled({ ENABLE_HTTP_402: 'false' })).toBe(false);
    const res = await evaluatePayment402Gate({}, {}, requirement);
    expect(res).toEqual({ enabled: false, allowed: true, mode: 'disabled' });
  });

  it('fails closed with 503 when enabled without live verification secrets', async () => {
    const res = await evaluatePayment402Gate({ ENABLE_HTTP_402: 'true' }, {}, requirement);
    expect(res).toMatchObject({
      enabled: true,
      allowed: false,
      status: 503,
      code: 'PAYMENT_CONFIG_MISSING',
    });
  });

  it('returns 402 with Stripe MPP and x402 challenge headers when credentials are missing', async () => {
    const res = await evaluatePayment402Gate(
      { ENABLE_HTTP_402: 'true', PAYMENT_HMAC_SECRET: 'live-secret-123' },
      {},
      requirement
    );
    expect(res.allowed).toBe(false);
    if (!res.allowed) {
      expect(res.status).toBe(402);
      expect(res.headers['WWW-Authenticate']).toContain('Payment ');
      expect(res.headers['PAYMENT-REQUIRED']).toBeTruthy();
    }
  });

  it('verifies Stripe MPP and x402 tokens, emits Payment-Receipt, and rejects replayed nonces', async () => {
    const env = {
      ENABLE_HTTP_402: 'true',
      STRIPE_MPP_SECRET: 'mpp-secret-abc',
      X402_VERIFIER_SECRET: 'x402-secret-xyz',
    };
    const nowMs = 1_760_000_000_000;
    const exp = Math.floor(nowMs / 1000) + 300;
    const guard = new NonceReplayGuard();

    const mppToken = await signPaymentToken(env.STRIPE_MPP_SECRET, {
      protocol: 'mpp',
      nonce: 'nonce-mpp-1',
      amount_minor: 250,
      currency: 'USD',
      resource: requirement.resource,
      exp,
    });
    const mppOk = await evaluatePayment402Gate(
      env,
      { Authorization: `Payment ${mppToken}` },
      requirement,
      { replayGuard: guard, nowMs }
    );
    expect(mppOk.allowed).toBe(true);
    if (mppOk.allowed && mppOk.enabled) {
      expect(mppOk.protocol).toBe('mpp');
      expect(mppOk.receiptHeaderName).toBe('Payment-Receipt');
      expect(mppOk.receiptHeaderValue).toContain('receipt=sha256:');
    }

    // Replaying exact same nonce must fail closed with 402.
    const mppReplay = await evaluatePayment402Gate(
      env,
      { Authorization: `Payment ${mppToken}` },
      requirement,
      { replayGuard: guard, nowMs }
    );
    expect(mppReplay).toMatchObject({ allowed: false, status: 402, code: 'PAYMENT_NONCE_REPLAYED' });

    // x402 valid token succeeds once.
    const x402Token = await signPaymentToken(env.X402_VERIFIER_SECRET, {
      protocol: 'x402',
      nonce: 'nonce-x402-1',
      amount_minor: 300,
      currency: 'USD',
      resource: requirement.resource,
      exp,
    });
    const x402Ok = await evaluatePayment402Gate(
      env,
      { 'PAYMENT-SIGNATURE': x402Token },
      requirement,
      { replayGuard: guard, nowMs }
    );
    expect(x402Ok).toMatchObject({ allowed: true, protocol: 'x402' });

    // Underpaid or expired token fails with 402.
    const underpaidToken = await signPaymentToken(env.X402_VERIFIER_SECRET, {
      protocol: 'x402',
      nonce: 'nonce-x402-low',
      amount_minor: 100,
      currency: 'USD',
      resource: requirement.resource,
      exp,
    });
    const underpaid = await evaluatePayment402Gate(
      env,
      { 'PAYMENT-SIGNATURE': underpaidToken },
      requirement,
      { replayGuard: guard, nowMs }
    );
    expect(underpaid).toMatchObject({ allowed: false, status: 402, code: 'PAYMENT_UNDERPAID' });

    const expiredToken = await signPaymentToken(env.STRIPE_MPP_SECRET, {
      protocol: 'mpp',
      nonce: 'nonce-mpp-exp',
      amount_minor: 250,
      currency: 'USD',
      resource: requirement.resource,
      exp: Math.floor(nowMs / 1000) - 10,
    });
    const expired = await evaluatePayment402Gate(
      env,
      { Authorization: `Payment ${expiredToken}` },
      requirement,
      { replayGuard: guard, nowMs }
    );
    expect(expired).toMatchObject({ allowed: false, status: 402, code: 'PAYMENT_EXPIRED' });
  });
});

describe('workflow.ts', () => {
  it('exposes ClearingWorkflowSpec and runs auto-pass and human-review paths', async () => {
    expect(ClearingWorkflowSpec.killSwitchThreshold).toBe(0.88);
    expect(ClearingWorkflowSpec.stages.some((s) => s.primitive === 'step.waitForEvent')).toBe(true);

    const makeStep = (action: 'APPROVE' | 'REJECT'): WorkflowStepRunner => ({
      do: async (_name, fn) => fn(),
      waitForEvent: async () => ({
        payload: { action, decidedBy: 'reviewer@example.com' } as never,
      }),
    });

    const wf = new ClearingWorkflow();
    const autoPass = await wf.run(
      { payload: { invoiceNumber: 'INV-1', minConfidence: 0.92, sha256Manifest: 'abc' } },
      makeStep('APPROVE')
    );
    expect(autoPass.status).toBe('COMPLETED');
    expect(autoPass.killSwitchTriggered).toBe(false);
    expect(autoPass.approvalAction).toBe('AUTO_PASS');
    expect(autoPass.stagesExecuted).not.toContain('await-human-approval');

    const approved = await wf.run(
      { payload: { invoiceNumber: 'INV-2', minConfidence: 0.72, sha256Manifest: 'def' } },
      makeStep('APPROVE')
    );
    expect(approved.status).toBe('COMPLETED');
    expect(approved.killSwitchTriggered).toBe(true);
    expect(approved.approvalAction).toBe('APPROVE');
    expect(approved.stagesExecuted).toContain('await-human-approval');

    const rejected = await wf.run(
      { payload: { invoiceNumber: 'INV-3', minConfidence: 0.5, sha256Manifest: 'ghi' } },
      makeStep('REJECT')
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.killSwitchTriggered).toBe(true);
    expect(rejected.approvalAction).toBe('REJECT');
    expect(rejected.stagesExecuted).not.toContain('mint-transparency-proof');
  });
});
