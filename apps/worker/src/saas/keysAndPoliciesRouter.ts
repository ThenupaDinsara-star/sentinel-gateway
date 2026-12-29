import { Hono, type Context } from 'hono';
import { hasMinRole, resolveSession, writeAuditLog } from './authRouter';
import { generateOpaqueToken, sha256HexString, signHmacSha256Hex } from './cryptoAuth';
import {
  currentDayStartIso,
  currentMonthStartIso,
  getSaasDb,
  PLAN_LIMITS,
  SaasDbUnavailableError,
  type PlanTier,
  type SaasEnv,
} from './db';
import {
  assertSafeHttpsWebhookUrl,
  readJsonLimited,
  saasCredentialCors,
  serializeCsv,
  withIdempotency,
} from './httpSecurity';

export interface ApiKeyAuthResult {
  workspaceId: string;
  apiKeyId: string;
  plan: PlanTier;
  monthlyQuota: number;
}

export async function authenticateAndEnforceApiKey(
  c: Context<{ Bindings: SaasEnv }>,
  opts: { requiredScope: string; orderCents?: number; merchantId?: string; isZkBlind?: boolean; isPqc?: boolean }
): Promise<
  | { kind: 'anonymous' }
  | { kind: 'authorized'; auth: ApiKeyAuthResult }
  | { kind: 'rejected'; status: 401 | 403 | 429; error: string; policyName?: string }
> {
  const authHeader = c.req.header('Authorization')?.trim() || '';
  if (!authHeader.startsWith('Bearer sg_live_')) {
    return { kind: 'anonymous' };
  }
  const rawKey = authHeader.slice('Bearer '.length).trim();
  const db = getSaasDb(c.env);
  const keyHash = await sha256HexString(rawKey);
  const nowIso = new Date().toISOString();

  const row = await db
    .prepare(
      `SELECT k.id as key_id, k.workspace_id, k.scopes_json, k.ip_allowlist_json, k.expires_at, k.status,
              w.plan, w.monthly_quota, w.suspended
       FROM api_keys k
       JOIN workspaces w ON w.id = k.workspace_id
       WHERE k.key_hash = ?`
    )
    .bind(keyHash)
    .first<Record<string, unknown>>();

  if (!row || String(row.status) !== 'active') {
    return { kind: 'rejected', status: 401, error: 'INVALID_API_KEY' };
  }
  if (row.expires_at && String(row.expires_at) <= nowIso) {
    return { kind: 'rejected', status: 401, error: 'API_KEY_EXPIRED' };
  }
  if (Number(row.suspended) === 1) {
    return { kind: 'rejected', status: 403, error: 'WORKSPACE_SUSPENDED' };
  }

  const scopes = JSON.parse(String(row.scopes_json || '["*"]')) as string[];
  if (!scopes.includes('*') && !scopes.includes(opts.requiredScope)) {
    return { kind: 'rejected', status: 403, error: 'API_KEY_SCOPE_DENIED' };
  }

  if (row.ip_allowlist_json) {
    const allowlist = JSON.parse(String(row.ip_allowlist_json)) as string[];
    if (allowlist.length > 0) {
      const clientIp = c.req.header('CF-Connecting-IP')?.trim() || '';
      if (!clientIp || !allowlist.includes(clientIp)) {
        return { kind: 'rejected', status: 403, error: 'API_KEY_IP_DENIED' };
      }
    }
  }

  const workspaceId = String(row.workspace_id);
  const monthlyQuota = Number(row.monthly_quota ?? 1000);
  const monthStart = currentMonthStartIso();
  const dayStart = currentDayStartIso();

  const [monthUsage, daySpend, policiesRes] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) as cnt FROM usage_events WHERE workspace_id = ? AND created_at >= ?')
      .bind(workspaceId, monthStart)
      .first<{ cnt: number }>(),
    db
      .prepare('SELECT COALESCE(SUM(amount_cents), 0) as total FROM usage_events WHERE workspace_id = ? AND created_at >= ?')
      .bind(workspaceId, dayStart)
      .first<{ total: number }>(),
    db
      .prepare('SELECT id, name, max_order_cents, daily_cap_cents, require_zk_blind, require_pqc_seal, blocked_merchants_json FROM policies WHERE workspace_id = ? AND enabled = 1')
      .bind(workspaceId)
      .all<Record<string, unknown>>(),
  ]);

  const used = Number(monthUsage?.cnt ?? 0);
  if (used >= monthlyQuota) {
    return { kind: 'rejected', status: 429, error: 'QUOTA_EXCEEDED' };
  }

  const dailySpentCents = Number(daySpend?.total ?? 0);
  for (const pol of policiesRes.results) {
    const polName = String(pol.name);
    if (opts.orderCents !== undefined && pol.max_order_cents !== null && opts.orderCents > Number(pol.max_order_cents)) {
      return { kind: 'rejected', status: 403, error: 'POLICY_VIOLATION', policyName: polName };
    }
    if (opts.orderCents !== undefined && pol.daily_cap_cents !== null && dailySpentCents + opts.orderCents > Number(pol.daily_cap_cents)) {
      return { kind: 'rejected', status: 403, error: 'POLICY_VIOLATION', policyName: polName };
    }
    if (opts.merchantId && pol.blocked_merchants_json) {
      const blocked = JSON.parse(String(pol.blocked_merchants_json)) as string[];
      if (blocked.map((m) => m.toLowerCase()).includes(opts.merchantId.toLowerCase())) {
        return { kind: 'rejected', status: 403, error: 'POLICY_VIOLATION', policyName: polName };
      }
    }
  }

  return {
    kind: 'authorized',
    auth: {
      workspaceId,
      apiKeyId: String(row.key_id),
      plan: (String(row.plan || 'free') as PlanTier),
      monthlyQuota,
    },
  };
}

export async function deliverSignedWebhook(
  env: SaasEnv | undefined,
  params: {
    workspaceId: string;
    policyId?: string | null;
    targetUrl: string;
    secret: string;
    eventType: string;
    payload: Record<string, unknown>;
    attempt?: number;
  }
): Promise<{ ok: boolean; statusCode: number | null; snippet: string }> {
  const safe = assertSafeHttpsWebhookUrl(params.targetUrl);
  const nowIso = new Date().toISOString();
  const eventId = `evt_${crypto.randomUUID()}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const payloadStr = JSON.stringify({ id: eventId, eventType: params.eventType, createdAt: nowIso, data: params.payload });

  let statusCode: number | null = null;
  let snippet = '';
  let success = 0;

  if (!safe.ok) {
    snippet = safe.error;
  } else {
    try {
      const sig = await signHmacSha256Hex(params.secret, `${ts}.${payloadStr}`);
      const res = await fetch(safe.url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Sentinel-Signature-256': `sha256=${sig}`,
          'X-Sentinel-Timestamp': ts,
          'X-Sentinel-Event-Id': eventId,
        },
        body: payloadStr,
      });
      statusCode = res.status;
      snippet = (await res.text().catch(() => '')).slice(0, 200);
      success = res.ok ? 1 : 0;
    } catch (err) {
      snippet = err instanceof Error ? err.message.slice(0, 200) : 'delivery_error';
    }
  }

  try {
    const db = getSaasDb(env);
    await db
      .prepare(
        'INSERT INTO webhook_deliveries (id, workspace_id, policy_id, event_type, target_url, payload_json, status_code, response_snippet, success, attempt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        `whd_${crypto.randomUUID()}`,
        params.workspaceId,
        params.policyId ?? null,
        params.eventType,
        params.targetUrl,
        payloadStr,
        statusCode,
        snippet,
        success,
        params.attempt ?? 1,
        nowIso
      )
      .run();
  } catch {
    // non-fatal
  }

  return { ok: success === 1, statusCode, snippet };
}

export async function recordUsageAndDeliverWebhooks(
  env: SaasEnv | undefined,
  params: {
    auth: ApiKeyAuthResult;
    endpoint: string;
    method: string;
    statusCode: number;
    amountCents?: number;
    merchantId?: string;
    verdict: string;
    errorCode?: string;
    ledgerLeaf?: number;
    latencyMs: number;
  }
): Promise<void> {
  const db = getSaasDb(env);
  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        'INSERT INTO usage_events (id, workspace_id, api_key_id, endpoint, method, status_code, amount_cents, merchant_id, verdict, error_code, ledger_leaf, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        `usg_${crypto.randomUUID()}`,
        params.auth.workspaceId,
        params.auth.apiKeyId,
        params.endpoint,
        params.method,
        params.statusCode,
        params.amountCents ?? null,
        params.merchantId ?? null,
        params.verdict,
        params.errorCode ?? null,
        params.ledgerLeaf ?? null,
        params.latencyMs,
        nowIso
      ),
    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').bind(nowIso, params.auth.apiKeyId),
  ]);

  const { results: hookPolicies } = await db
    .prepare('SELECT id, webhook_url, webhook_secret FROM policies WHERE workspace_id = ? AND enabled = 1 AND webhook_url IS NOT NULL')
    .bind(params.auth.workspaceId)
    .all<{ id: string; webhook_url: string; webhook_secret: string | null }>();

  for (const pol of hookPolicies) {
    if (pol.webhook_url && pol.webhook_secret) {
      await deliverSignedWebhook(env, {
        workspaceId: params.auth.workspaceId,
        policyId: pol.id,
        targetUrl: pol.webhook_url,
        secret: pol.webhook_secret,
        eventType: params.statusCode >= 400 ? 'mandate.blocked' : 'mandate.cleared',
        payload: {
          endpoint: params.endpoint,
          statusCode: params.statusCode,
          verdict: params.verdict,
          errorCode: params.errorCode ?? null,
          ledgerLeaf: params.ledgerLeaf ?? null,
        },
      });
    }
  }
}

export function createKeysAndPoliciesRouter() {
  const router = new Hono<{ Bindings: SaasEnv }>();
  router.use('/api/v4/keys*', saasCredentialCors);
  router.use('/api/v4/policies*', saasCredentialCors);
  router.use('/api/v4/usage*', saasCredentialCors);
  router.use('/api/v4/saas/usage*', saasCredentialCors);
  router.use('/api/v4/webhooks*', saasCredentialCors);
  router.use('/api/v4/notifications*', saasCredentialCors);
  router.use('/api/v4/audit*', saasCredentialCors);

  router.onError((err, c) => {
    if (err instanceof SaasDbUnavailableError) {
      return c.json({ error: err.code }, 503);
    }
    throw err;
  });

  // API KEYS
  router.get('/api/v4/keys', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, name, key_prefix, scopes_json, ip_allowlist_json, expires_at, status, last_used_at, created_at, revoked_at FROM api_keys WHERE workspace_id = ? ORDER BY created_at DESC')
      .bind(sess.workspaceId)
      .all();
    return c.json({ keys: results, maxKeys: PLAN_LIMITS[sess.plan].maxKeys });
  });

  router.post('/api/v4/keys', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);

    const out = await withIdempotency(c.env, sess.workspaceId, 'POST:/api/v4/keys', c.req.raw, async () => {
      const db = getSaasDb(c.env);
      const cnt = await db
        .prepare('SELECT COUNT(*) as cnt FROM api_keys WHERE workspace_id = ? AND status = ?')
        .bind(sess.workspaceId, 'active')
        .first<{ cnt: number }>();
      if (Number(cnt?.cnt ?? 0) >= PLAN_LIMITS[sess.plan].maxKeys) {
        return { status: 403, body: { error: 'API_KEY_LIMIT_REACHED' } };
      }

      const body = (parsed.data ?? {}) as Record<string, unknown>;
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 64) : 'Default Key';
      const scopes = Array.isArray(body.scopes) && body.scopes.length > 0 ? body.scopes.map(String) : ['*'];
      const ipAllowlist = Array.isArray(body.ipAllowlist) ? body.ipAllowlist.map(String).filter(Boolean) : null;
      const expiresAt = typeof body.expiresAt === 'string' && body.expiresAt.trim() ? body.expiresAt.trim() : null;

      const plaintextKey = generateOpaqueToken('sg_live_');
      const keyHash = await sha256HexString(plaintextKey);
      const keyPrefix = plaintextKey.slice(0, 14);
      const id = `key_${crypto.randomUUID()}`;
      const nowIso = new Date().toISOString();

      await db
        .prepare(
          'INSERT INTO api_keys (id, workspace_id, name, key_prefix, key_hash, scopes_json, ip_allowlist_json, expires_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          id,
          sess.workspaceId,
          name,
          keyPrefix,
          keyHash,
          JSON.stringify(scopes),
          ipAllowlist ? JSON.stringify(ipAllowlist) : null,
          expiresAt,
          'active',
          nowIso
        )
        .run();

      await writeAuditLog(c.env, {
        workspaceId: sess.workspaceId,
        actorUserId: sess.userId,
        actorEmail: sess.email,
        action: 'api_key.create',
        targetType: 'api_key',
        targetId: id,
      });

      return {
        status: 201,
        body: { id, name, keyPrefix, plaintextKey, apiKey: plaintextKey, scopes, expiresAt, createdAt: nowIso },
      };
    });
    return c.json(out.body, out.status as 201);
  });

  router.patch('/api/v4/keys/:id', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const name = typeof (parsed.data as Record<string, unknown>)?.name === 'string'
      ? String((parsed.data as Record<string, unknown>).name).trim().slice(0, 64)
      : '';
    if (!name) return c.json({ error: 'INVALID_NAME' }, 400);
    const db = getSaasDb(c.env);
    await db
      .prepare('UPDATE api_keys SET name = ? WHERE id = ? AND workspace_id = ?')
      .bind(name, c.req.param('id'), sess.workspaceId)
      .run();
    return c.json({ ok: true });
  });

  router.post('/api/v4/keys/:id/rotate', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const db = getSaasDb(c.env);
    const oldId = c.req.param('id');
    const existing = await db
      .prepare('SELECT name, scopes_json, ip_allowlist_json, expires_at FROM api_keys WHERE id = ? AND workspace_id = ? AND status = ?')
      .bind(oldId, sess.workspaceId, 'active')
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'KEY_NOT_FOUND' }, 404);

    const plaintextKey = generateOpaqueToken('sg_live_');
    const keyHash = await sha256HexString(plaintextKey);
    const keyPrefix = plaintextKey.slice(0, 14);
    const newId = `key_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    await db.batch([
      db.prepare('UPDATE api_keys SET status = ?, revoked_at = ? WHERE id = ? AND workspace_id = ?').bind('revoked', nowIso, oldId, sess.workspaceId),
      db
        .prepare('INSERT INTO api_keys (id, workspace_id, name, key_prefix, key_hash, scopes_json, ip_allowlist_json, expires_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(
          newId,
          sess.workspaceId,
          String(existing.name),
          keyPrefix,
          keyHash,
          String(existing.scopes_json),
          existing.ip_allowlist_json ? String(existing.ip_allowlist_json) : null,
          existing.expires_at ? String(existing.expires_at) : null,
          'active',
          nowIso
        ),
    ]);
    await writeAuditLog(c.env, {
      workspaceId: sess.workspaceId,
      actorUserId: sess.userId,
      actorEmail: sess.email,
      action: 'api_key.rotate',
      targetType: 'api_key',
      targetId: newId,
    });
    return c.json({ id: newId, keyPrefix, plaintextKey, apiKey: plaintextKey, rotatedFrom: oldId }, 201);
  });

  router.delete('/api/v4/keys/:id', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const db = getSaasDb(c.env);
    await db
      .prepare('UPDATE api_keys SET status = ?, revoked_at = ? WHERE id = ? AND workspace_id = ?')
      .bind('revoked', new Date().toISOString(), c.req.param('id'), sess.workspaceId)
      .run();
    await writeAuditLog(c.env, {
      workspaceId: sess.workspaceId,
      actorUserId: sess.userId,
      actorEmail: sess.email,
      action: 'api_key.revoke',
      targetType: 'api_key',
      targetId: c.req.param('id'),
    });
    return c.json({ revoked: true });
  });

  // POLICIES & WEBHOOKS
  router.get('/api/v4/policies', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, name, max_order_cents, daily_cap_cents, require_zk_blind, require_pqc_seal, blocked_merchants_json, webhook_url, enabled, created_at, updated_at FROM policies WHERE workspace_id = ? ORDER BY created_at DESC')
      .bind(sess.workspaceId)
      .all();
    return c.json({ policies: results, maxPolicies: PLAN_LIMITS[sess.plan].maxPolicies });
  });

  router.post('/api/v4/policies', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);

    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const db = getSaasDb(c.env);
    const cnt = await db
      .prepare('SELECT COUNT(*) as cnt FROM policies WHERE workspace_id = ?')
      .bind(sess.workspaceId)
      .first<{ cnt: number }>();
    if (Number(cnt?.cnt ?? 0) >= PLAN_LIMITS[sess.plan].maxPolicies) {
      return c.json({ error: 'POLICY_LIMIT_REACHED' }, 403);
    }

    let webhookUrl: string | null = null;
    if (typeof body.webhookUrl === 'string' && body.webhookUrl.trim()) {
      const safe = assertSafeHttpsWebhookUrl(body.webhookUrl);
      if (!safe.ok) return c.json({ error: safe.error }, 400);
      webhookUrl = safe.url;
    }

    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Custom Policy';
    const maxOrderCents = typeof body.maxOrderCents === 'number' && body.maxOrderCents >= 0 ? Math.trunc(body.maxOrderCents) : null;
    const dailyCapCents = typeof body.dailyCapCents === 'number' && body.dailyCapCents >= 0 ? Math.trunc(body.dailyCapCents) : null;
    const blockedMerchants = Array.isArray(body.blockedMerchants) ? body.blockedMerchants.map(String) : [];
    const webhookSecret = webhookUrl ? generateOpaqueToken('whsec_') : null;
    const id = `pol_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    await db
      .prepare(
        'INSERT INTO policies (id, workspace_id, name, max_order_cents, daily_cap_cents, require_zk_blind, require_pqc_seal, blocked_merchants_json, webhook_url, webhook_secret, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
      )
      .bind(
        id,
        sess.workspaceId,
        name,
        maxOrderCents,
        dailyCapCents,
        body.requireZkBlind === false ? 0 : 1,
        body.requirePqcSeal === false ? 0 : 1,
        JSON.stringify(blockedMerchants),
        webhookUrl,
        webhookSecret,
        nowIso,
        nowIso
      )
      .run();

    await writeAuditLog(c.env, {
      workspaceId: sess.workspaceId,
      actorUserId: sess.userId,
      actorEmail: sess.email,
      action: 'policy.create',
      targetType: 'policy',
      targetId: id,
    });
    return c.json({ id, name, webhookUrl, webhookSecret, createdAt: nowIso }, 201);
  });

  router.patch('/api/v4/policies/:id', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const db = getSaasDb(c.env);
    const id = c.req.param('id');
    const nowIso = new Date().toISOString();

    if (typeof body.enabled === 'boolean') {
      await db
        .prepare('UPDATE policies SET enabled = ?, updated_at = ? WHERE id = ? AND workspace_id = ?')
        .bind(body.enabled ? 1 : 0, nowIso, id, sess.workspaceId)
        .run();
    }
    if (typeof body.webhookUrl === 'string') {
      if (!body.webhookUrl.trim()) {
        await db
          .prepare('UPDATE policies SET webhook_url = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?')
          .bind(nowIso, id, sess.workspaceId)
          .run();
      } else {
        const safe = assertSafeHttpsWebhookUrl(body.webhookUrl);
        if (!safe.ok) return c.json({ error: safe.error }, 400);
        const secret = generateOpaqueToken('whsec_');
        await db
          .prepare('UPDATE policies SET webhook_url = ?, webhook_secret = ?, updated_at = ? WHERE id = ? AND workspace_id = ?')
          .bind(safe.url, secret, nowIso, id, sess.workspaceId)
          .run();
        return c.json({ ok: true, webhookSecret: secret });
      }
    }
    return c.json({ ok: true });
  });

  router.delete('/api/v4/policies/:id', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'developer')) return c.json({ error: 'FORBIDDEN' }, 403);
    const db = getSaasDb(c.env);
    await db.prepare('DELETE FROM policies WHERE id = ? AND workspace_id = ?').bind(c.req.param('id'), sess.workspaceId).run();
    return c.json({ deleted: true });
  });

  router.post('/api/v4/policies/:id/test-webhook', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const pol = await db
      .prepare('SELECT id, webhook_url, webhook_secret FROM policies WHERE id = ? AND workspace_id = ?')
      .bind(c.req.param('id'), sess.workspaceId)
      .first<{ id: string; webhook_url: string | null; webhook_secret: string | null }>();
    if (!pol || !pol.webhook_url || !pol.webhook_secret) {
      return c.json({ error: 'WEBHOOK_NOT_CONFIGURED' }, 400);
    }
    const result = await deliverSignedWebhook(c.env, {
      workspaceId: sess.workspaceId,
      policyId: pol.id,
      targetUrl: pol.webhook_url,
      secret: pol.webhook_secret,
      eventType: 'sentinel.webhook.test',
      payload: { workspaceId: sess.workspaceId, policyId: pol.id, test: true },
    });
    return c.json(result);
  });

  router.get('/api/v4/webhooks/deliveries', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, policy_id, event_type, target_url, status_code, response_snippet, success, attempt, created_at FROM webhook_deliveries WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(sess.workspaceId)
      .all();
    return c.json({ deliveries: results });
  });

  router.post('/api/v4/webhooks/deliveries/:id/retry', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const deliv = await db
      .prepare('SELECT policy_id, event_type, target_url, payload_json, attempt FROM webhook_deliveries WHERE id = ? AND workspace_id = ?')
      .bind(c.req.param('id'), sess.workspaceId)
      .first<{ policy_id: string | null; event_type: string; target_url: string; payload_json: string; attempt: number }>();
    if (!deliv) return c.json({ error: 'DELIVERY_NOT_FOUND' }, 404);
    const pol = deliv.policy_id
      ? await db.prepare('SELECT webhook_secret FROM policies WHERE id = ?').bind(deliv.policy_id).first<{ webhook_secret: string | null }>()
      : null;
    const res = await deliverSignedWebhook(c.env, {
      workspaceId: sess.workspaceId,
      policyId: deliv.policy_id,
      targetUrl: deliv.target_url,
      secret: pol?.webhook_secret || 'whsec_retry_fallback',
      eventType: deliv.event_type,
      payload: JSON.parse(deliv.payload_json) as Record<string, unknown>,
      attempt: Number(deliv.attempt) + 1,
    });
    return c.json(res);
  });

  // USAGE, AUDIT & NOTIFICATIONS
  const handleSaasUsage = async (c: Context<{ Bindings: SaasEnv }>) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const limit = Math.min(Math.max(1, Number(c.req.query('limit') || '50')), 200);
    const db = getSaasDb(c.env);
    const monthStart = currentMonthStartIso();
    const [totalRow, events] = await Promise.all([
      db
        .prepare('SELECT COUNT(*) as cnt FROM usage_events WHERE workspace_id = ? AND created_at >= ?')
        .bind(sess.workspaceId, monthStart)
        .first<{ cnt: number }>(),
      db
        .prepare('SELECT id, endpoint, method, status_code, amount_cents, merchant_id, verdict, error_code, ledger_leaf, latency_ms, created_at FROM usage_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
        .bind(sess.workspaceId, limit)
        .all(),
    ]);
    return c.json({
      monthCalls: Number(totalRow?.cnt ?? 0),
      monthlyQuota: sess.monthlyQuota,
      events: events.results,
    });
  };
  router.get('/api/v4/usage', handleSaasUsage);
  router.get('/api/v4/saas/usage', handleSaasUsage);

  const handleSaasUsageCsv = async (c: Context<{ Bindings: SaasEnv }>) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, endpoint, method, status_code, verdict, error_code, ledger_leaf, latency_ms, created_at FROM usage_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1000')
      .bind(sess.workspaceId)
      .all<Record<string, unknown>>();
    const csv = serializeCsv(
      ['id', 'endpoint', 'method', 'status_code', 'verdict', 'error_code', 'ledger_leaf', 'latency_ms', 'created_at'],
      results.map((r) => [r.id, r.endpoint, r.method, r.status_code, r.verdict, r.error_code, r.ledger_leaf, r.latency_ms, r.created_at])
    );
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8' });
  };
  router.get('/api/v4/usage/export.csv', handleSaasUsageCsv);
  router.get('/api/v4/saas/usage/export.csv', handleSaasUsageCsv);

  router.get('/api/v4/audit', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const limit = Math.min(Math.max(1, Number(c.req.query('limit') || '100')), 500);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, actor_email, action, target_type, target_id, metadata_json, ip_hint, created_at FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
      .bind(sess.workspaceId, limit)
      .all();
    return c.json({ logs: results });
  });

  router.get('/api/v4/audit/export.csv', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, actor_email, action, target_type, target_id, metadata_json, ip_hint, created_at FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1000')
      .bind(sess.workspaceId)
      .all<Record<string, unknown>>();
    const csv = serializeCsv(
      ['id', 'actor_email', 'action', 'target_type', 'target_id', 'metadata_json', 'ip_hint', 'created_at'],
      results.map((r) => [r.id, r.actor_email, r.action, r.target_type, r.target_id, r.metadata_json, r.ip_hint, r.created_at])
    );
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8' });
  });

  router.get('/api/v4/notifications', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, kind, title, body, read_at, created_at FROM notifications WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(sess.workspaceId)
      .all();
    return c.json({ notifications: results });
  });

  router.post('/api/v4/notifications/:id/read', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    await db
      .prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND workspace_id = ?')
      .bind(new Date().toISOString(), c.req.param('id'), sess.workspaceId)
      .run();
    return c.json({ ok: true });
  });

  router.post('/api/v4/notifications/read-all', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    await db
      .prepare('UPDATE notifications SET read_at = ? WHERE workspace_id = ? AND read_at IS NULL')
      .bind(new Date().toISOString(), sess.workspaceId)
      .run();
    return c.json({ ok: true });
  });

  return router;
}
