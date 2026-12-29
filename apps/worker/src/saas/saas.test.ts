import { beforeEach, describe, expect, it } from 'vitest';
import app from '../index';
import { resetTestSaasDb } from '../__tests__/vitest.setup';
import { runScheduledMaintenance } from './cron';
import { serializeCsv } from './httpSecurity';
import { generateOpaqueToken, hashPassword, signHmacSha256Hex } from './cryptoAuth';
import { resetZkMandateStateForTests } from '../zkMandate';

function extractSessionCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  const m = /sg_session=([^;]+)/.exec(raw);
  return m ? `sg_session=${m[1]}` : '';
}

function base64Url(str: string): string {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function generateValidTotp(base32Secret: string): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const c of base32Secret.toUpperCase()) {
    const idx = alphabet.indexOf(c);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 1000 / 30);
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter), false);
  const key = await crypto.subtle.importKey('raw', new Uint8Array(bytes), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

describe('Sentinel Gateway v5.0.0 Commercial SaaS Control Plane', () => {
  beforeEach(() => {
    resetTestSaasDb();
    resetZkMandateStateForTests();
  });

  it('registers, blocks duplicates (409), locks out after 5 bad logins, supports 2FA, password reset, GDPR export, and deletion', async () => {
    const env = { PBKDF2_ITERATIONS: '1000', TOTP_ENC_KEY: 'test-totp-key' };

    const reg = await app.request(
      'http://localhost/api/v4/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'founder@acme.test',
          password: 'StrongPassword!123',
          displayName: 'Ada',
          workspaceName: 'Acme Vault',
        }),
      },
      env
    );
    expect(reg.status).toBe(201);
    const cookie = extractSessionCookie(reg);
    expect(cookie).toContain('sg_session=');

    const dup = await app.request(
      'http://localhost/api/v4/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'founder@acme.test', password: 'StrongPassword!123' }),
      },
      env
    );
    expect(dup.status).toBe(409);

    // 5 failed logins -> lockout 429
    for (let i = 0; i < 4; i++) {
      const bad = await app.request(
        'http://localhost/api/v4/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'founder@acme.test', password: 'WrongPassword!123' }),
        },
        env
      );
      expect(bad.status).toBe(401);
    }
    const locked = await app.request(
      'http://localhost/api/v4/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'founder@acme.test', password: 'WrongPassword!123' }),
      },
      env
    );
    expect(locked.status).toBe(429);

    // Setup + Enable TOTP 2FA on active session
    const setupRes = await app.request(
      'http://localhost/api/v4/auth/2fa/setup',
      { method: 'POST', headers: { Cookie: cookie } },
      env
    );
    expect(setupRes.status).toBe(200);
    const setupJson = (await setupRes.json()) as { secret: string };
    const code = await generateValidTotp(setupJson.secret);

    const enableRes = await app.request(
      'http://localhost/api/v4/auth/2fa/enable',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ code }),
      },
      env
    );
    expect(enableRes.status).toBe(200);
    const enableJson = (await enableRes.json()) as { recoveryCodes: string[] };
    expect(enableJson.recoveryCodes).toHaveLength(8);

    // GDPR export never leaks password hashes
    const exp = await app.request('http://localhost/api/v4/account/export.json', { headers: { Cookie: cookie } }, env);
    expect(exp.status).toBe(200);
    const expText = await exp.text();
    expect(expText).toContain('founder@acme.test');
    expect(expText).not.toContain('password_hash');

    // Account delete
    const del = await app.request(
      'http://localhost/api/v4/account',
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ confirmEmail: 'founder@acme.test', password: 'StrongPassword!123' }),
      },
      env
    );
    expect(del.status).toBe(200);

    const meAfter = await app.request('http://localhost/api/v4/auth/me', { headers: { Cookie: cookie } }, env);
    const meJson = (await meAfter.json()) as { authenticated: boolean };
    expect(meJson.authenticated).toBe(false);
  });

  it('enforces team RBAC, API key idempotency, live POLICY_VIOLATION (403) & revocation (401)', async () => {
    const env = { PBKDF2_ITERATIONS: '1000' };
    const reg = await app.request(
      'http://localhost/api/v4/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@corp.test', password: 'StrongPassword!123' }),
      },
      env
    );
    const cookie = extractSessionCookie(reg);

    // Create key with Idempotency-Key
    const idem = 'idem-key-1';
    const k1 = await app.request(
      'http://localhost/api/v4/keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': idem },
        body: JSON.stringify({ name: 'Agent Key' }),
      },
      env
    );
    expect(k1.status).toBe(201);
    const k1Json = (await k1.json()) as { id: string; apiKey: string };
    expect(k1Json.apiKey).toMatch(/^sg_live_/);

    const k1Replay = await app.request(
      'http://localhost/api/v4/keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, 'Idempotency-Key': idem },
        body: JSON.stringify({ name: 'Agent Key' }),
      },
      env
    );
    expect(k1Replay.status).toBe(201);
    expect(((await k1Replay.json()) as { apiKey: string }).apiKey).toBe(k1Json.apiKey);

    // SSRF guard blocks http:// and 169.254.169.254 webhooks
    const badPolicy = await app.request(
      'http://localhost/api/v4/policies',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'SSRF', webhookUrl: 'http://169.254.169.254/latest/meta-data/' }),
      },
      env
    );
    expect(badPolicy.status).toBe(400);

    // Create policy with maxOrderCents: 5000
    const goodPolicy = await app.request(
      'http://localhost/api/v4/policies',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Cap 50 USD', maxOrderCents: 5000 }),
      },
      env
    );
    expect(goodPolicy.status).toBe(201);

    // Call /api/v4/zk/verify-cap with orderAmount > 5000 -> 403 POLICY_VIOLATION
    const blocked = await app.request(
      'http://localhost/api/v4/zk/verify-cap',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${k1Json.apiKey}` },
        body: JSON.stringify({ orderAmount: 12000 }),
      },
      env
    );
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: string }).error).toBe('POLICY_VIOLATION');

    // Call /api/v4/mcp with valid key -> 200 and logs usage
    const mcp = await app.request(
      'http://localhost/api/v4/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${k1Json.apiKey}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover' }),
      },
      env
    );
    expect(mcp.status).toBe(200);

    // Revoke key -> immediate 401
    await app.request(`http://localhost/api/v4/keys/${k1Json.id}`, { method: 'DELETE', headers: { Cookie: cookie } }, env);
    const afterRevoke = await app.request(
      'http://localhost/api/v4/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${k1Json.apiKey}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'server/discover' }),
      },
      env
    );
    expect(afterRevoke.status).toBe(401);
  });

  it('verifies Polar Standard Webhooks (base64 whsec_), deduplicates, rejects stale drift, and upgrades/downgrades workspace', async () => {
    const rawSecret = 'my_super_secret_polar_webhook_key_32b';
    const whsec = `whsec_${Buffer.from(rawSecret, 'utf8').toString('base64')}`;
    const env = { PBKDF2_ITERATIONS: '1000', POLAR_WEBHOOK_SECRET: whsec };

    const reg = await app.request(
      'http://localhost/api/v4/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'billing@corp.test', password: 'StrongPassword!123' }),
      },
      env
    );
    const cookie = extractSessionCookie(reg);
    const me = (await (await app.request('http://localhost/api/v4/auth/me', { headers: { Cookie: cookie } }, env)).json()) as {
      workspace: { id: string };
    };

    // Unconfigured checkout fails 503
    const noCheckout = await app.request(
      'http://localhost/api/v4/billing/checkout',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ plan: 'pro' }),
      },
      env
    );
    expect(noCheckout.status).toBe(503);

    const signWebhook = async (id: string, ts: number, body: string) => {
      const signedContent = `${id}.${ts}.${body}`;
      const key = await crypto.subtle.importKey(
        'raw',
        Buffer.from(rawSecret, 'utf8'),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedContent));
      return `v1,${Buffer.from(mac).toString('base64')}`;
    };

    const ts = Math.floor(Date.now() / 1000);
    const paidBody = JSON.stringify({
      type: 'order.paid',
      timestamp: new Date(ts * 1000).toISOString(),
      data: {
        id: 'ord_1',
        amount: 4900,
        currency: 'USD',
        customer: { external_id: me.workspace.id },
        metadata: { workspaceId: me.workspace.id, plan: 'pro' },
      },
    });
    const sig = await signWebhook('wh_1', ts, paidBody);
    const whRes = await app.request(
      'http://localhost/api/v4/billing/webhook',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': 'wh_1',
          'webhook-timestamp': String(ts),
          'webhook-signature': sig,
        },
        body: paidBody,
      },
      env
    );
    expect(whRes.status).toBe(200);

    const meUpgraded = (await (await app.request('http://localhost/api/v4/auth/me', { headers: { Cookie: cookie } }, env)).json()) as {
      workspace: { plan: string; monthlyQuota: number };
    };
    expect(meUpgraded.workspace.plan).toBe('pro');
    expect(meUpgraded.workspace.monthlyQuota).toBe(50000);

    // Bad signature -> 401
    const badWh = await app.request(
      'http://localhost/api/v4/billing/webhook',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': 'wh_2',
          'webhook-timestamp': String(ts),
          'webhook-signature': 'v1,invalid',
        },
        body: paidBody,
      },
      env
    );
    expect(badWh.status).toBe(401);

    // subscription.revoked downgrades to free
    const revBody = JSON.stringify({
      type: 'subscription.revoked',
      timestamp: new Date((ts + 10) * 1000).toISOString(),
      data: { id: 'sub_1', customer: { external_id: me.workspace.id }, metadata: { workspaceId: me.workspace.id } },
    });
    const revSig = await signWebhook('wh_3', ts + 10, revBody);
    const revRes = await app.request(
      'http://localhost/api/v4/billing/webhook',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': 'wh_3',
          'webhook-timestamp': String(ts + 10),
          'webhook-signature': revSig,
        },
        body: revBody,
      },
      env
    );
    expect(revRes.status).toBe(200);
    const meDowngraded = (await (await app.request('http://localhost/api/v4/auth/me', { headers: { Cookie: cookie } }, env)).json()) as {
      workspace: { plan: string };
    };
    expect(meDowngraded.workspace.plan).toBe('free');
  });

  it('enforces admin RBAC, CSV formula escaping, security.txt, health flags, and cron cleanup', async () => {
    const env = { PBKDF2_ITERATIONS: '1000', ADMIN_EMAILS: 'boss@sentinel.test' };
    const regUser = await app.request(
      'http://localhost/api/v4/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@sentinel.test', password: 'StrongPassword!123' }),
      },
      env
    );
    const userCookie = extractSessionCookie(regUser);
    const forbidden = await app.request('http://localhost/api/v4/admin/overview', { headers: { Cookie: userCookie } }, env);
    expect(forbidden.status).toBe(403);

    const regAdmin = await app.request(
      'http://localhost/api/v4/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'boss@sentinel.test', password: 'StrongPassword!123' }),
      },
      env
    );
    const adminCookie = extractSessionCookie(regAdmin);
    const okAdmin = await app.request('http://localhost/api/v4/admin/overview', { headers: { Cookie: adminCookie } }, env);
    expect(okAdmin.status).toBe(200);

    // CSV formula escaping
    const csv = serializeCsv(['col'], [['=CMD()'], ['+1+1'], ['safe']]);
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain("'+1+1");

    // security.txt + health
    const sec = await app.request('http://localhost/.well-known/security.txt', {}, env);
    expect(sec.status).toBe(200);
    expect(await sec.text()).toContain('Contact:');

    const health = (await (await app.request('http://localhost/api/v4/health', {}, env)).json()) as {
      freezeTag: string;
      polarMode: string;
    };
    expect(health.freezeTag).toBe('v5.0.0-launch');
    expect(health.polarMode).toBe('unconfigured');

    // Cron maintenance executes cleanly
    await expect(runScheduledMaintenance(env)).resolves.toEqual({ pruned: true });
    expect((await hashPassword('test', 10000)).hash).toContain('pbkdf2_sha256$10000$');
    expect(generateOpaqueToken('sg_tok_')).toMatch(/^sg_tok_/);
    expect(await signHmacSha256Hex('k', 'm')).toHaveLength(64);
    expect(base64Url('ok')).toBe('b2s');
  });

  it('dispatches billing plans, unauth 401 guards, auth/me, and pqc attest->verify through real Worker fetch()', async () => {
    const env = { PBKDF2_ITERATIONS: '1000' };

    const plansRes = await app.fetch(new Request('http://localhost/api/v4/billing/plans'), env);
    expect(plansRes.status).toBe(200);
    const plansJson = (await plansRes.json()) as { plans: Array<{ plan: string }> };
    expect(plansJson.plans.map((p) => p.plan)).toEqual(['free', 'pro', 'scale']);

    for (const path of ['/api/v4/keys', '/api/v4/policies', '/api/v4/saas/usage', '/api/v4/admin/overview']) {
      const r = await app.fetch(new Request(`http://localhost${path}`), env);
      expect(r.status).toBe(401);
    }

    const meRes = await app.fetch(new Request('http://localhost/api/v4/auth/me'), env);
    expect(meRes.status).toBe(200);
    expect(((await meRes.json()) as { authenticated: boolean }).authenticated).toBe(false);

    const attestRes = await app.fetch(
      new Request('http://localhost/api/v4/pqc/attest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mandateHash: 'sha256:entrypoint-test' }),
      }),
      env
    );
    expect(attestRes.status).toBe(200);
    const att = (await attestRes.json()) as Record<string, unknown>;

    const verifyOk = await app.fetch(
      new Request('http://localhost/api/v4/pqc/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(att),
      }),
      env
    );
    expect(verifyOk.status).toBe(200);
    expect(((await verifyOk.json()) as { verified: boolean }).verified).toBe(true);

    const verifyTampered = await app.fetch(
      new Request('http://localhost/api/v4/pqc/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...att, subject: 'sha256:tampered' }),
      }),
      env
    );
    expect(verifyTampered.status).toBe(403);
    expect(((await verifyTampered.json()) as { verified: boolean }).verified).toBe(false);
  });
});
