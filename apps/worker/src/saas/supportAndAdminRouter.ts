import { Hono } from 'hono';
import { resolveSession, writeAuditLog } from './authRouter';
import { getSaasDb, PLAN_LIMITS, SaasDbUnavailableError, type PlanTier, type SaasEnv } from './db';
import { sendTransactionalEmail } from './email';
import { enforceRateLimit, readJsonLimited, saasCredentialCors } from './httpSecurity';

export function createSupportAndAdminRouter() {
  const router = new Hono<{ Bindings: SaasEnv }>();
  router.use('/api/v4/admin/*', saasCredentialCors);

  router.onError((err, c) => {
    if (err instanceof SaasDbUnavailableError) {
      return c.json({ error: err.code }, 503);
    }
    throw err;
  });

  router.post('/api/v4/support/contact', async (c) => {
    const limited = await enforceRateLimit(c, c.env?.AUTH_LIMITER, 'support_contact');
    if (limited) return limited;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);

    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 80) : 'general';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || !message) {
      return c.json({ error: 'INVALID_SUPPORT_INPUT' }, 400);
    }

    const sess = await resolveSession(c).catch(() => null);
    const db = getSaasDb(c.env);
    const id = `tkt_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        'INSERT INTO support_tickets (id, workspace_id, user_email, name, topic, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(id, sess?.workspaceId ?? null, email, name, topic, message, 'open', nowIso)
      .run();

    const adminEmail = (c.env?.ADMIN_EMAILS || '').split(',')[0]?.trim();
    if (adminEmail) {
      await sendTransactionalEmail(c.env, {
        to: adminEmail,
        subject: `[Sentinel Support] ${topic} from ${email}`,
        text: `Ticket ${id}\nFrom: ${name} <${email}>\nTopic: ${topic}\n\n${message}`,
        template: 'support_ticket',
      });
    }
    return c.json({ ok: true, id, status: 'open' }, 201);
  });

  // Founder Superadmin Console (/api/v4/admin/*)
  router.get('/api/v4/admin/overview', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!sess.isAdmin) return c.json({ error: 'FORBIDDEN' }, 403);

    const db = getSaasDb(c.env);
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [usersRow, wsRow, proRow, scaleRow, mrrRow, calls24h, failedWh, openTkt] = await Promise.all([
      db.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>(),
      db.prepare('SELECT COUNT(*) as cnt FROM workspaces').first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) as cnt FROM workspaces WHERE plan = 'pro'").first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) as cnt FROM workspaces WHERE plan = 'scale'").first<{ cnt: number }>(),
      db.prepare("SELECT COALESCE(SUM(amount_cents), 0) as total FROM billing_orders WHERE status = 'paid'").first<{ total: number }>(),
      db.prepare('SELECT COUNT(*) as cnt FROM usage_events WHERE created_at >= ?').bind(dayAgo).first<{ cnt: number }>(),
      db.prepare('SELECT COUNT(*) as cnt FROM webhook_deliveries WHERE success = 0').first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) as cnt FROM support_tickets WHERE status = 'open'").first<{ cnt: number }>(),
    ]);

    return c.json({
      totalUsers: Number(usersRow?.cnt ?? 0),
      totalWorkspaces: Number(wsRow?.cnt ?? 0),
      activePlans: {
        pro: Number(proRow?.cnt ?? 0),
        scale: Number(scaleRow?.cnt ?? 0),
      },
      totalPaidRevenueCents: Number(mrrRow?.total ?? 0),
      calls24h: Number(calls24h?.cnt ?? 0),
      failedWebhooks: Number(failedWh?.cnt ?? 0),
      openTickets: Number(openTkt?.cnt ?? 0),
    });
  });

  router.get('/api/v4/admin/workspaces', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!sess.isAdmin) return c.json({ error: 'FORBIDDEN' }, 403);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT w.id, w.name, w.slug, w.plan, w.monthly_quota, w.subscription_status, w.suspended, w.created_at, u.email as owner_email FROM workspaces w JOIN users u ON u.id = w.owner_user_id ORDER BY w.created_at DESC LIMIT 100')
      .all();
    return c.json({ workspaces: results });
  });

  router.patch('/api/v4/admin/workspaces/:id', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!sess.isAdmin) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const targetId = c.req.param('id');
    const db = getSaasDb(c.env);
    const nowIso = new Date().toISOString();

    if (typeof body.plan === 'string' && body.plan in PLAN_LIMITS) {
      const tier = body.plan as PlanTier;
      const quota = typeof body.monthlyQuota === 'number' ? Math.trunc(body.monthlyQuota) : PLAN_LIMITS[tier].monthlyQuota;
      await db
        .prepare('UPDATE workspaces SET plan = ?, monthly_quota = ?, updated_at = ? WHERE id = ?')
        .bind(tier, quota, nowIso, targetId)
        .run();
    }
    if (typeof body.suspended === 'boolean') {
      await db
        .prepare('UPDATE workspaces SET suspended = ?, updated_at = ? WHERE id = ?')
        .bind(body.suspended ? 1 : 0, nowIso, targetId)
        .run();
    }
    await writeAuditLog(c.env, {
      workspaceId: targetId,
      actorUserId: sess.userId,
      actorEmail: sess.email,
      action: 'admin.workspace_update',
      targetType: 'workspace',
      targetId,
      metadata: body,
    });
    return c.json({ ok: true });
  });

  router.get('/api/v4/admin/tickets', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!sess.isAdmin) return c.json({ error: 'FORBIDDEN' }, 403);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, workspace_id, user_email, name, topic, message, status, created_at FROM support_tickets ORDER BY created_at DESC LIMIT 100')
      .all();
    return c.json({ tickets: results });
  });

  router.patch('/api/v4/admin/tickets/:id', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!sess.isAdmin) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const status = String((parsed.data as Record<string, unknown>)?.status || 'closed');
    if (!['open', 'in_progress', 'closed'].includes(status)) {
      return c.json({ error: 'INVALID_STATUS' }, 400);
    }
    const db = getSaasDb(c.env);
    await db.prepare('UPDATE support_tickets SET status = ? WHERE id = ?').bind(status, c.req.param('id')).run();
    return c.json({ ok: true });
  });

  router.get('/api/v4/admin/outbox', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!sess.isAdmin) return c.json({ error: 'FORBIDDEN' }, 403);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, to_email, subject, body_text, template, provider, status, error_text, created_at FROM email_outbox ORDER BY created_at DESC LIMIT 100')
      .all();
    return c.json({ outbox: results });
  });

  return router;
}
