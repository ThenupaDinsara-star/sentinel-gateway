import { Hono } from 'hono';
import { hasMinRole, resolveSession, writeAuditLog } from './authRouter';
import { verifyStandardWebhookSignature } from './cryptoAuth';
import { getSaasDb, PLAN_LIMITS, SaasDbUnavailableError, type PlanTier, type SaasEnv } from './db';
import { readJsonLimited, saasCredentialCors, withIdempotency } from './httpSecurity';

function getPolarBaseUrl(env?: SaasEnv): string {
  return env?.POLAR_ENV?.trim() === 'production'
    ? 'https://api.polar.sh/v1'
    : 'https://sandbox-api.polar.sh/v1';
}

function getBillingMode(env?: SaasEnv): 'live' | 'sandbox' | 'unconfigured' {
  if (!env?.POLAR_ACCESS_TOKEN?.trim() || !env?.POLAR_PRODUCT_PRO_ID?.trim()) {
    return 'unconfigured';
  }
  return env?.POLAR_ENV?.trim() === 'production' ? 'live' : 'sandbox';
}

export function createBillingRouter() {
  const router = new Hono<{ Bindings: SaasEnv }>();
  router.use('/api/v4/billing/checkout', saasCredentialCors);
  router.use('/api/v4/billing/orders', saasCredentialCors);
  router.use('/api/v4/billing/portal', saasCredentialCors);

  router.onError((err, c) => {
    if (err instanceof SaasDbUnavailableError) {
      return c.json({ error: err.code }, 503);
    }
    throw err;
  });

  router.get('/api/v4/billing/plans', (c) => {
    return c.json({
      billingMode: getBillingMode(c.env),
      x402Available: Boolean(c.env?.TREASURY_WALLET?.trim()),
      payoutNote:
        'Subscriptions billed via Polar.sh Merchant of Record (global tax/VAT handled). Autonomous agents may also settle per-call via x402 v2 when TREASURY_WALLET is configured.',
      plans: [PLAN_LIMITS.free, PLAN_LIMITS.pro, PLAN_LIMITS.scale],
    });
  });

  router.post('/api/v4/billing/checkout', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'admin')) return c.json({ error: 'FORBIDDEN' }, 403);

    const token = c.env?.POLAR_ACCESS_TOKEN?.trim();
    const proId = c.env?.POLAR_PRODUCT_PRO_ID?.trim();
    const scaleId = c.env?.POLAR_PRODUCT_SCALE_ID?.trim();
    if (!token || !proId) {
      return c.json({ error: 'BILLING_NOT_CONFIGURED' }, 503);
    }

    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const plan = String((parsed.data as Record<string, unknown>)?.plan || 'pro') as PlanTier;
    const productId = plan === 'scale' ? scaleId || proId : proId;

    const res = await withIdempotency(c.env, sess.workspaceId, 'POST:/api/v4/billing/checkout', c.req.raw, async () => {
      const origin = c.env?.APP_BASE_URL?.trim() || new URL(c.req.url).origin;
      const db = getSaasDb(c.env);
      const ws = await db
        .prepare('SELECT polar_subscription_id FROM workspaces WHERE id = ?')
        .bind(sess.workspaceId)
        .first<{ polar_subscription_id: string | null }>();

      const payload: Record<string, unknown> = {
        products: [productId],
        external_customer_id: sess.workspaceId,
        customer_email: sess.email,
        customer_ip_address: c.req.header('CF-Connecting-IP')?.trim() || undefined,
        metadata: { workspaceId: sess.workspaceId, plan },
        success_url: `${origin}/billing?checkout_id={CHECKOUT_ID}`,
        return_url: `${origin}/billing`,
      };
      if (ws?.polar_subscription_id) {
        payload.subscription_id = ws.polar_subscription_id;
      }

      const polarRes = await fetch(`${getPolarBaseUrl(c.env)}/checkouts/`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Polar-Version': '2026-10',
        },
        body: JSON.stringify(payload),
      });
      const polarBody = (await polarRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!polarRes.ok) {
        return { status: 502, body: { error: 'POLAR_CHECKOUT_FAILED', detail: polarBody } };
      }
      return { status: 200, body: { checkoutUrl: polarBody.url, id: polarBody.id } };
    });
    return c.json(res.body, res.status as 200);
  });

  router.get('/api/v4/billing/orders', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, polar_order_id, plan, amount_cents, tax_cents, currency, status, invoice_url, created_at FROM billing_orders WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(sess.workspaceId)
      .all();
    return c.json({ orders: results });
  });

  router.post('/api/v4/billing/portal', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'admin')) return c.json({ error: 'FORBIDDEN' }, 403);
    const token = c.env?.POLAR_ACCESS_TOKEN?.trim();
    if (!token) return c.json({ error: 'BILLING_NOT_CONFIGURED' }, 503);

    const db = getSaasDb(c.env);
    const ws = await db
      .prepare('SELECT polar_customer_id FROM workspaces WHERE id = ?')
      .bind(sess.workspaceId)
      .first<{ polar_customer_id: string | null }>();

    const polarRes = await fetch(`${getPolarBaseUrl(c.env)}/customer-sessions/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Polar-Version': '2026-10',
      },
      body: JSON.stringify(
        ws?.polar_customer_id
          ? { customer_id: ws.polar_customer_id }
          : { external_customer_id: sess.workspaceId }
      ),
    });
    const polarBody = (await polarRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!polarRes.ok) {
      return c.json({ error: 'POLAR_PORTAL_FAILED' }, 502);
    }
    return c.json({ portalUrl: polarBody.customer_portal_url || polarBody.url });
  });

  router.post('/api/v4/billing/webhook', async (c) => {
    const secret = c.env?.POLAR_WEBHOOK_SECRET?.trim();
    if (!secret) return c.json({ error: 'WEBHOOK_NOT_CONFIGURED' }, 401);

    const webhookId = c.req.header('webhook-id')?.trim() || '';
    const webhookTimestamp = c.req.header('webhook-timestamp')?.trim() || '';
    const webhookSignature = c.req.header('webhook-signature')?.trim() || '';
    if (!webhookId || !webhookTimestamp || !webhookSignature) {
      return c.json({ error: 'MISSING_WEBHOOK_HEADERS' }, 401);
    }

    const rawBody = await c.req.text();
    const valid = await verifyStandardWebhookSignature({
      webhookId,
      webhookTimestamp,
      webhookSignature,
      rawBody,
      secret,
      format: c.env?.POLAR_WEBHOOK_FORMAT,
    });
    if (!valid) {
      return c.json({ error: 'INVALID_WEBHOOK_SIGNATURE' }, 401);
    }

    let evt: { type?: string; timestamp?: string; data?: Record<string, unknown> };
    try {
      evt = JSON.parse(rawBody) as typeof evt;
    } catch {
      return c.json({ error: 'INVALID_JSON' }, 400);
    }

    const db = getSaasDb(c.env);
    const existing = await db
      .prepare('SELECT webhook_id FROM billing_events WHERE webhook_id = ?')
      .bind(webhookId)
      .first();
    if (existing) {
      return c.json({ ok: true, deduplicated: true });
    }

    const data = evt.data ?? {};
    const metadata = (data.metadata ?? {}) as Record<string, unknown>;
    const workspaceId = String(metadata.workspaceId || data.external_customer_id || '');
    const eventType = String(evt.type || 'unknown');
    const eventTs = String(evt.timestamp || new Date(Number(webhookTimestamp) * 1000).toISOString());
    const nowIso = new Date().toISOString();

    await db
      .prepare(
        'INSERT INTO billing_events (webhook_id, event_type, event_timestamp, workspace_id, payload_json, processed_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(webhookId, eventType, eventTs, workspaceId || null, rawBody, nowIso)
      .run();

    if (!workspaceId) {
      return c.json({ ok: true, ignored: 'no_workspace_id' });
    }

    // Out-of-order guard: ignore stale subscription events older than latest processed subscription event
    const newerEvent = await db
      .prepare(
        "SELECT webhook_id FROM billing_events WHERE workspace_id = ? AND event_type LIKE 'subscription.%' AND event_timestamp > ? LIMIT 1"
      )
      .bind(workspaceId, eventTs)
      .first();

    const planFromMeta = String(metadata.plan || 'pro') as PlanTier;
    const targetPlan: PlanTier = planFromMeta in PLAN_LIMITS && planFromMeta !== 'free' ? planFromMeta : 'pro';
    const targetQuota = PLAN_LIMITS[targetPlan].monthlyQuota;

    if (eventType === 'order.paid') {
      const orderId = String(data.id || webhookId);
      const amountCents = Number(data.amount ?? PLAN_LIMITS[targetPlan].priceUsd * 100);
      const taxCents = Number(data.tax_amount ?? 0);
      await db.batch([
        db
          .prepare(
            'INSERT OR REPLACE INTO billing_orders (id, workspace_id, polar_order_id, plan, amount_cents, tax_cents, currency, status, invoice_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            `ord_${crypto.randomUUID()}`,
            workspaceId,
            orderId,
            targetPlan,
            amountCents,
            taxCents,
            String(data.currency || 'USD').toUpperCase(),
            'paid',
            data.invoice_url ? String(data.invoice_url) : null,
            nowIso
          ),
        db
          .prepare('UPDATE workspaces SET plan = ?, monthly_quota = ?, subscription_status = ?, updated_at = ? WHERE id = ?')
          .bind(targetPlan, targetQuota, 'active', nowIso, workspaceId),
        db
          .prepare('INSERT INTO notifications (id, workspace_id, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(`ntf_${crypto.randomUUID()}`, workspaceId, 'billing', `Upgraded to ${PLAN_LIMITS[targetPlan].name}`, `Your monthly quota is now ${targetQuota.toLocaleString('en-US')} calls.`, nowIso),
      ]);
      await writeAuditLog(c.env, { workspaceId, action: 'billing.order_paid', targetType: 'order', targetId: orderId });
    } else if (eventType === 'order.refunded') {
      const orderId = String(data.id || '');
      if (orderId) {
        await db.prepare('UPDATE billing_orders SET status = ? WHERE polar_order_id = ?').bind('refunded', orderId).run();
      }
    } else if (!newerEvent && (eventType === 'subscription.active' || eventType === 'subscription.updated')) {
      await db
        .prepare(
          'UPDATE workspaces SET plan = ?, monthly_quota = ?, polar_customer_id = COALESCE(?, polar_customer_id), polar_subscription_id = COALESCE(?, polar_subscription_id), subscription_status = ?, current_period_end = ?, updated_at = ? WHERE id = ?'
        )
        .bind(
          targetPlan,
          targetQuota,
          data.customer_id ? String(data.customer_id) : null,
          data.id ? String(data.id) : null,
          String(data.status || 'active'),
          data.current_period_end ? String(data.current_period_end) : null,
          nowIso,
          workspaceId
        )
        .run();
    } else if (!newerEvent && (eventType === 'subscription.canceled' || eventType === 'subscription.revoked')) {
      const isRevoked = eventType === 'subscription.revoked';
      await db.batch([
        db
          .prepare('UPDATE workspaces SET plan = ?, monthly_quota = ?, subscription_status = ?, updated_at = ? WHERE id = ?')
          .bind(
            isRevoked ? 'free' : targetPlan,
            isRevoked ? PLAN_LIMITS.free.monthlyQuota : targetQuota,
            isRevoked ? 'revoked' : 'canceled',
            nowIso,
            workspaceId
          ),
        db
          .prepare('INSERT INTO notifications (id, workspace_id, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(
            `ntf_${crypto.randomUUID()}`,
            workspaceId,
            'billing',
            isRevoked ? 'Subscription Revoked' : 'Subscription Canceled',
            isRevoked ? 'Workspace reverted to Free tier (1,000 calls/mo).' : 'Subscription will remain active until period end.',
            nowIso
          ),
      ]);
    }

    return c.json({ ok: true });
  });

  return router;
}
