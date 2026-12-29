import { Hono, type Context } from 'hono';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateBase32Secret,
  generateOpaqueToken,
  hashPassword,
  sha256HexString,
  verifyPassword,
  verifyTotpCode,
} from './cryptoAuth';
import {
  currentMonthStartIso,
  getSaasDb,
  PLAN_LIMITS,
  SaasDbUnavailableError,
  type PlanTier,
  type SaasEnv,
} from './db';
import { sendTransactionalEmail } from './email';
import { enforceRateLimit, readJsonLimited, saasCredentialCors } from './httpSecurity';

export type WorkspaceRole = 'owner' | 'admin' | 'developer' | 'viewer';

export interface SessionContext {
  tokenHash: string;
  userId: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  userRole: string;
  totpEnabled: boolean;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  plan: PlanTier;
  monthlyQuota: number;
  subscriptionStatus: string;
  currentPeriodEnd: string | null;
  suspended: boolean;
  memberRole: WorkspaceRole;
  isAdmin: boolean;
}

const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  developer: 2,
  admin: 3,
  owner: 4,
};

export function hasMinRole(actual: WorkspaceRole, minRequired: WorkspaceRole): boolean {
  return (ROLE_RANK[actual] ?? 0) >= ROLE_RANK[minRequired];
}

export function isSuperAdminEmail(email: string, env?: SaasEnv, userRole?: string): boolean {
  if (userRole === 'superadmin') return true;
  const list = (env?.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.toLowerCase());
}

function parseSessionToken(req: Request): string | null {
  const explicit = req.headers.get('X-Session-Token')?.trim();
  if (explicit && explicit.startsWith('sg_sess_')) return explicit;
  const cookie = req.headers.get('Cookie') || '';
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'sg_session') {
      const val = decodeURIComponent(rest.join('='));
      if (val.startsWith('sg_sess_')) return val;
    }
  }
  return null;
}

function buildSessionCookie(token: string, maxAgeSec = 2592000): string {
  return `sg_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
}

export async function writeAuditLog(
  env: SaasEnv | undefined,
  params: {
    workspaceId: string;
    actorUserId?: string | null;
    actorEmail?: string | null;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    metadata?: unknown;
    ipHint?: string | null;
  }
): Promise<void> {
  const db = getSaasDb(env);
  await db
    .prepare(
      'INSERT INTO audit_logs (id, workspace_id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, ip_hint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      `aud_${crypto.randomUUID()}`,
      params.workspaceId,
      params.actorUserId ?? null,
      params.actorEmail ?? null,
      params.action,
      params.targetType ?? null,
      params.targetId ?? null,
      params.metadata ? JSON.stringify(params.metadata) : null,
      params.ipHint ?? null,
      new Date().toISOString()
    )
    .run();
}

export async function resolveSession(c: Context<{ Bindings: SaasEnv }>): Promise<SessionContext | null> {
  const token = parseSessionToken(c.req.raw);
  if (!token) return null;
  const db = getSaasDb(c.env);
  const tokenHash = await sha256HexString(token);
  const nowIso = new Date().toISOString();
  const row = await db
    .prepare(
      `SELECT s.token_hash, s.expires_at,
              u.id as user_id, u.email, u.display_name, u.email_verified, u.role as user_role, u.totp_enabled,
              w.id as workspace_id, w.name as workspace_name, w.slug as workspace_slug, w.plan, w.monthly_quota,
              w.subscription_status, w.current_period_end, w.suspended,
              m.role as member_role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN workspaces w ON w.id = s.workspace_id
       JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = u.id
       WHERE s.token_hash = ?`
    )
    .bind(tokenHash)
    .first<Record<string, unknown>>();
  if (!row || String(row.expires_at) <= nowIso) {
    return null;
  }
  await db
    .prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
    .bind(nowIso, tokenHash)
    .run();
  const email = String(row.email);
  const userRole = String(row.user_role || 'user');
  return {
    tokenHash,
    userId: String(row.user_id),
    email,
    displayName: String(row.display_name),
    emailVerified: Number(row.email_verified) === 1,
    userRole,
    totpEnabled: Number(row.totp_enabled) === 1,
    workspaceId: String(row.workspace_id),
    workspaceName: String(row.workspace_name),
    workspaceSlug: String(row.workspace_slug),
    plan: (String(row.plan || 'free') as PlanTier) in PLAN_LIMITS ? (String(row.plan) as PlanTier) : 'free',
    monthlyQuota: Number(row.monthly_quota ?? 1000),
    subscriptionStatus: String(row.subscription_status || 'none'),
    currentPeriodEnd: row.current_period_end ? String(row.current_period_end) : null,
    suspended: Number(row.suspended) === 1,
    memberRole: (String(row.member_role || 'viewer') as WorkspaceRole),
    isAdmin: isSuperAdminEmail(email, c.env, userRole),
  };
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `${base || 'ws'}-${crypto.randomUUID().slice(0, 6)}`;
}

function getAppOrigin(c: Context<{ Bindings: SaasEnv }>): string {
  return c.env?.APP_BASE_URL?.trim() || new URL(c.req.url).origin;
}

export function createAuthRouter() {
  const router = new Hono<{ Bindings: SaasEnv }>();
  router.use('/api/v4/auth/*', saasCredentialCors);
  router.use('/api/v4/account*', saasCredentialCors);
  router.use('/api/v4/team*', saasCredentialCors);

  router.onError((err, c) => {
    if (err instanceof SaasDbUnavailableError) {
      return c.json({ error: err.code }, 503);
    }
    throw err;
  });

  router.post('/api/v4/auth/register', async (c) => {
    const limited = await enforceRateLimit(c, c.env?.AUTH_LIMITER, 'auth_reg');
    if (limited) return limited;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);

    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const displayName =
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 80)
        : email.split('@')[0] || 'Founder';
    const workspaceName =
      typeof body.workspaceName === 'string' && body.workspaceName.trim()
        ? body.workspaceName.trim().slice(0, 80)
        : `${displayName} Workspace`;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || password.length > 256) {
      return c.json({ error: 'INVALID_REGISTRATION_INPUT' }, 400);
    }

    const db = getSaasDb(c.env);
    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
    if (existing) {
      return c.json({ error: 'EMAIL_EXISTS' }, 409);
    }

    const nowIso = new Date().toISOString();
    const userId = `usr_${crypto.randomUUID()}`;
    const workspaceId = `ws_${crypto.randomUUID()}`;
    const slug = slugify(workspaceName);
    const { hash, salt } = await hashPassword(password, c.env?.PBKDF2_ITERATIONS);

    const sessionToken = generateOpaqueToken('sg_sess_');
    const sessionHash = await sha256HexString(sessionToken);
    const sessionExpires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const verifyToken = generateOpaqueToken('sg_tok_');
    const verifyHash = await sha256HexString(verifyToken);
    const verifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const ipHint = c.req.header('CF-Connecting-IP')?.trim() || null;
    const ua = c.req.header('User-Agent')?.slice(0, 120) || null;

    await db.batch([
      db
        .prepare(
          'INSERT INTO users (id, email, password_hash, password_salt, display_name, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)'
        )
        .bind(userId, email, hash, salt, displayName, 'user', nowIso, nowIso),
      db
        .prepare(
          'INSERT INTO workspaces (id, owner_user_id, name, slug, plan, monthly_quota, subscription_status, suspended, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)'
        )
        .bind(workspaceId, userId, workspaceName, slug, 'free', 1000, 'none', nowIso, nowIso),
      db
        .prepare(
          'INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)'
        )
        .bind(workspaceId, userId, 'owner', nowIso),
      db
        .prepare(
          'INSERT INTO policies (id, workspace_id, name, max_order_cents, daily_cap_cents, require_zk_blind, require_pqc_seal, blocked_merchants_json, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1, ?, 1, ?, ?)'
        )
        .bind(`pol_${crypto.randomUUID()}`, workspaceId, 'Starter Default Policy', 500000, 2500000, '[]', nowIso, nowIso),
      db
        .prepare(
          'INSERT INTO sessions (token_hash, user_id, workspace_id, user_agent, ip_hint, expires_at, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(sessionHash, userId, workspaceId, ua, ipHint, sessionExpires, nowIso, nowIso),
      db
        .prepare(
          'INSERT INTO auth_tokens (token_hash, user_id, purpose, payload_json, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(verifyHash, userId, 'verify_email', JSON.stringify({ email }), verifyExpires, nowIso),
      db
        .prepare(
          'INSERT INTO notifications (id, workspace_id, user_id, kind, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          `ntf_${crypto.randomUUID()}`,
          workspaceId,
          userId,
          'welcome',
          'Welcome to Sentinel Gateway',
          'Create an API key and test your first ZK-blind clearing call.',
          nowIso
        ),
      db
        .prepare(
          'INSERT INTO audit_logs (id, workspace_id, actor_user_id, actor_email, action, target_type, target_id, ip_hint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(`aud_${crypto.randomUUID()}`, workspaceId, userId, email, 'user.register', 'workspace', workspaceId, ipHint, nowIso),
    ]);

    const origin = getAppOrigin(c);
    await sendTransactionalEmail(c.env, {
      to: email,
      subject: 'Verify your Sentinel Gateway email',
      text: `Verify your email: ${origin}/verify-email?token=${verifyToken}`,
      template: 'verify_email',
    });

    c.header('Set-Cookie', buildSessionCookie(sessionToken));
    return c.json(
      {
        authenticated: true,
        user: { id: userId, email, displayName, emailVerified: false },
        workspace: { id: workspaceId, name: workspaceName, slug, plan: 'free', monthlyQuota: 1000 },
      },
      201
    );
  });

  router.post('/api/v4/auth/login', async (c) => {
    const limited = await enforceRateLimit(c, c.env?.AUTH_LIMITER, 'auth_login');
    if (limited) return limited;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);

    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      return c.json({ error: 'INVALID_CREDENTIALS' }, 401);
    }

    const db = getSaasDb(c.env);
    const user = await db
      .prepare(
        'SELECT id, email, password_hash, display_name, email_verified, role, totp_enabled, failed_login_count, locked_until FROM users WHERE email = ?'
      )
      .bind(email)
      .first<Record<string, unknown>>();

    if (!user) {
      return c.json({ error: 'INVALID_CREDENTIALS' }, 401);
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    if (user.locked_until && String(user.locked_until) > nowIso) {
      return c.json({ error: 'ACCOUNT_LOCKED', lockedUntil: String(user.locked_until) }, 429);
    }

    const valid = await verifyPassword(password, String(user.password_hash));
    if (!valid) {
      const fails = Number(user.failed_login_count ?? 0) + 1;
      const lockedUntil = fails >= 5 ? new Date(nowMs + 15 * 60 * 1000).toISOString() : null;
      await db
        .prepare('UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?')
        .bind(fails, lockedUntil, nowIso, String(user.id))
        .run();
      if (lockedUntil) {
        return c.json({ error: 'ACCOUNT_LOCKED', lockedUntil }, 429);
      }
      return c.json({ error: 'INVALID_CREDENTIALS' }, 401);
    }

    await db
      .prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
      .bind(nowIso, String(user.id))
      .run();

    if (Number(user.totp_enabled) === 1) {
      const challengeToken = generateOpaqueToken('sg_tok_');
      const challengeHash = await sha256HexString(challengeToken);
      const exp = new Date(nowMs + 5 * 60 * 1000).toISOString();
      await db
        .prepare(
          'INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .bind(challengeHash, String(user.id), 'login_2fa', exp, nowIso)
        .run();
      return c.json({ requires2fa: true, challengeToken }, 200);
    }

    const membership = await db
      .prepare(
        'SELECT w.id, w.name, w.slug, w.plan, w.monthly_quota FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY m.created_at ASC LIMIT 1'
      )
      .bind(String(user.id))
      .first<Record<string, unknown>>();
    if (!membership) {
      return c.json({ error: 'WORKSPACE_NOT_FOUND' }, 403);
    }

    const sessionToken = generateOpaqueToken('sg_sess_');
    const sessionHash = await sha256HexString(sessionToken);
    const expires = new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();
    const ipHint = c.req.header('CF-Connecting-IP')?.trim() || null;
    const ua = c.req.header('User-Agent')?.slice(0, 120) || null;

    await db.batch([
      db
        .prepare(
          'INSERT INTO sessions (token_hash, user_id, workspace_id, user_agent, ip_hint, expires_at, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(sessionHash, String(user.id), String(membership.id), ua, ipHint, expires, nowIso, nowIso),
      db
        .prepare(
          'INSERT INTO audit_logs (id, workspace_id, actor_user_id, actor_email, action, ip_hint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(`aud_${crypto.randomUUID()}`, String(membership.id), String(user.id), email, 'user.login', ipHint, nowIso),
    ]);

    c.header('Set-Cookie', buildSessionCookie(sessionToken));
    return c.json({
      authenticated: true,
      user: {
        id: String(user.id),
        email,
        displayName: String(user.display_name),
        emailVerified: Number(user.email_verified) === 1,
      },
      workspace: {
        id: String(membership.id),
        name: String(membership.name),
        slug: String(membership.slug),
        plan: String(membership.plan),
        monthlyQuota: Number(membership.monthly_quota),
      },
    });
  });

  router.post('/api/v4/auth/login/2fa', async (c) => {
    const limited = await enforceRateLimit(c, c.env?.AUTH_LIMITER, 'auth_2fa');
    if (limited) return limited;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);

    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const challengeToken = typeof body.challengeToken === 'string' ? body.challengeToken.trim() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!challengeToken || !code) return c.json({ error: 'INVALID_2FA_CODE' }, 401);

    const db = getSaasDb(c.env);
    const chHash = await sha256HexString(challengeToken);
    const nowIso = new Date().toISOString();
    const tok = await db
      .prepare('SELECT user_id, expires_at, used_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?')
      .bind(chHash, 'login_2fa')
      .first<{ user_id: string; expires_at: string; used_at: string | null }>();
    if (!tok || tok.used_at || tok.expires_at <= nowIso) {
      return c.json({ error: 'INVALID_2FA_CHALLENGE' }, 401);
    }

    const user = await db
      .prepare('SELECT id, email, display_name, email_verified, totp_secret_enc, recovery_codes_json FROM users WHERE id = ?')
      .bind(tok.user_id)
      .first<Record<string, unknown>>();
    if (!user || !user.totp_secret_enc) {
      return c.json({ error: 'INVALID_2FA_CODE' }, 401);
    }

    const secret = await decryptTotpSecret(String(user.totp_secret_enc), c.env?.TOTP_ENC_KEY);
    let ok = await verifyTotpCode(secret, code);
    let updatedRecovery: string | null = null;

    if (!ok && user.recovery_codes_json) {
      const codeHash = await sha256HexString(code.toUpperCase());
      const hashes = JSON.parse(String(user.recovery_codes_json)) as string[];
      const idx = hashes.indexOf(codeHash);
      if (idx !== -1) {
        ok = true;
        hashes.splice(idx, 1);
        updatedRecovery = JSON.stringify(hashes);
      }
    }
    if (!ok) {
      return c.json({ error: 'INVALID_2FA_CODE' }, 401);
    }

    const membership = await db
      .prepare(
        'SELECT w.id, w.name, w.slug, w.plan, w.monthly_quota FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY m.created_at ASC LIMIT 1'
      )
      .bind(String(user.id))
      .first<Record<string, unknown>>();
    if (!membership) return c.json({ error: 'WORKSPACE_NOT_FOUND' }, 403);

    const sessionToken = generateOpaqueToken('sg_sess_');
    const sessionHash = await sha256HexString(sessionToken);
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const stmts = [
      db.prepare('UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?').bind(nowIso, chHash),
      db
        .prepare(
          'INSERT INTO sessions (token_hash, user_id, workspace_id, user_agent, ip_hint, expires_at, last_seen_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          sessionHash,
          String(user.id),
          String(membership.id),
          c.req.header('User-Agent')?.slice(0, 120) || null,
          c.req.header('CF-Connecting-IP')?.trim() || null,
          expires,
          nowIso,
          nowIso
        ),
    ];
    if (updatedRecovery !== null) {
      stmts.push(
        db.prepare('UPDATE users SET recovery_codes_json = ?, updated_at = ? WHERE id = ?').bind(updatedRecovery, nowIso, String(user.id))
      );
    }
    await db.batch(stmts);

    c.header('Set-Cookie', buildSessionCookie(sessionToken));
    return c.json({ authenticated: true, workspaceId: String(membership.id) });
  });

  router.post('/api/v4/auth/logout', async (c) => {
    const token = parseSessionToken(c.req.raw);
    if (token) {
      const db = getSaasDb(c.env);
      const hash = await sha256HexString(token);
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
    }
    c.header('Set-Cookie', 'sg_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return c.json({ ok: true });
  });

  router.get('/api/v4/auth/sessions', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT token_hash, user_agent, ip_hint, expires_at, last_seen_at, created_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC')
      .bind(sess.userId)
      .all<Record<string, unknown>>();
    return c.json({
      sessions: results.map((r) => ({
        prefix: String(r.token_hash).slice(0, 12),
        current: String(r.token_hash) === sess.tokenHash,
        userAgent: r.user_agent,
        ipHint: r.ip_hint,
        expiresAt: r.expires_at,
        lastSeenAt: r.last_seen_at,
      })),
    });
  });

  router.delete('/api/v4/auth/sessions/:prefix', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const prefix = c.req.param('prefix');
    if (!/^[0-9a-f]{8,24}$/i.test(prefix)) return c.json({ error: 'INVALID_SESSION_PREFIX' }, 400);
    const db = getSaasDb(c.env);
    await db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash LIKE ?')
      .bind(sess.userId, `${prefix.toLowerCase()}%`)
      .run();
    return c.json({ ok: true });
  });

  router.post('/api/v4/auth/sessions/revoke-others', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    await db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
      .bind(sess.userId, sess.tokenHash)
      .run();
    return c.json({ ok: true });
  });

  router.post('/api/v4/auth/verify-email', async (c) => {
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const token = typeof (parsed.data as Record<string, unknown>)?.token === 'string'
      ? String((parsed.data as Record<string, unknown>).token).trim()
      : '';
    if (!token) return c.json({ error: 'INVALID_TOKEN' }, 400);

    const db = getSaasDb(c.env);
    const hash = await sha256HexString(token);
    const nowIso = new Date().toISOString();
    const row = await db
      .prepare('SELECT user_id, expires_at, used_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?')
      .bind(hash, 'verify_email')
      .first<{ user_id: string; expires_at: string; used_at: string | null }>();
    if (!row || row.used_at || row.expires_at <= nowIso) {
      return c.json({ error: 'INVALID_OR_EXPIRED_TOKEN' }, 400);
    }
    await db.batch([
      db.prepare('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?').bind(nowIso, row.user_id),
      db.prepare('UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?').bind(nowIso, hash),
    ]);
    return c.json({ verified: true });
  });

  router.post('/api/v4/auth/resend-verification', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const tok = generateOpaqueToken('sg_tok_');
    const hash = await sha256HexString(tok);
    const nowIso = new Date().toISOString();
    const exp = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await db
      .prepare('INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(hash, sess.userId, 'verify_email', exp, nowIso)
      .run();
    await sendTransactionalEmail(c.env, {
      to: sess.email,
      subject: 'Verify your Sentinel Gateway email',
      text: `Verify your email: ${getAppOrigin(c)}/verify-email?token=${tok}`,
      template: 'verify_email',
    });
    return c.json({ sent: true });
  });

  router.post('/api/v4/auth/forgot-password', async (c) => {
    const limited = await enforceRateLimit(c, c.env?.AUTH_LIMITER, 'auth_forgot');
    if (limited) return limited;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const email = typeof (parsed.data as Record<string, unknown>)?.email === 'string'
      ? String((parsed.data as Record<string, unknown>).email).trim().toLowerCase()
      : '';
    if (email) {
      const db = getSaasDb(c.env);
      const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>();
      if (user) {
        const tok = generateOpaqueToken('sg_tok_');
        const hash = await sha256HexString(tok);
        const nowIso = new Date().toISOString();
        const exp = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        await db
          .prepare('INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(hash, user.id, 'reset_password', exp, nowIso)
          .run();
        await sendTransactionalEmail(c.env, {
          to: email,
          subject: 'Reset your Sentinel Gateway password',
          text: `Reset your password: ${getAppOrigin(c)}/reset-password?token=${tok}`,
          template: 'reset_password',
        });
      }
    }
    // Generic 200 prevents email enumeration
    return c.json({ ok: true, message: 'If that email exists, a reset link has been sent.' });
  });

  router.post('/api/v4/auth/reset-password', async (c) => {
    const limited = await enforceRateLimit(c, c.env?.AUTH_LIMITER, 'auth_reset');
    if (limited) return limited;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!token || newPassword.length < 8 || newPassword.length > 256) {
      return c.json({ error: 'INVALID_RESET_INPUT' }, 400);
    }

    const db = getSaasDb(c.env);
    const hash = await sha256HexString(token);
    const nowIso = new Date().toISOString();
    const row = await db
      .prepare('SELECT user_id, expires_at, used_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?')
      .bind(hash, 'reset_password')
      .first<{ user_id: string; expires_at: string; used_at: string | null }>();
    if (!row || row.used_at || row.expires_at <= nowIso) {
      return c.json({ error: 'INVALID_OR_EXPIRED_TOKEN' }, 400);
    }
    const pw = await hashPassword(newPassword, c.env?.PBKDF2_ITERATIONS);
    await db.batch([
      db
        .prepare('UPDATE users SET password_hash = ?, password_salt = ?, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
        .bind(pw.hash, pw.salt, nowIso, row.user_id),
      db.prepare('UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?').bind(nowIso, hash),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id),
    ]);
    return c.json({ ok: true });
  });

  router.post('/api/v4/auth/2fa/setup', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const secret = generateBase32Secret();
    const encrypted = await encryptTotpSecret(secret, c.env?.TOTP_ENC_KEY);
    const db = getSaasDb(c.env);
    await db
      .prepare('UPDATE users SET totp_secret_enc = ?, updated_at = ? WHERE id = ?')
      .bind(encrypted, new Date().toISOString(), sess.userId)
      .run();
    return c.json({
      secret,
      otpauthUri: buildOtpAuthUri(sess.email, secret),
    });
  });

  router.post('/api/v4/auth/2fa/enable', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const code = typeof (parsed.data as Record<string, unknown>)?.code === 'string'
      ? String((parsed.data as Record<string, unknown>).code).trim()
      : '';
    const db = getSaasDb(c.env);
    const user = await db
      .prepare('SELECT totp_secret_enc FROM users WHERE id = ?')
      .bind(sess.userId)
      .first<{ totp_secret_enc: string | null }>();
    if (!user?.totp_secret_enc) return c.json({ error: 'TOTP_NOT_SETUP' }, 400);
    const secret = await decryptTotpSecret(user.totp_secret_enc, c.env?.TOTP_ENC_KEY);
    if (!(await verifyTotpCode(secret, code))) {
      return c.json({ error: 'INVALID_2FA_CODE' }, 400);
    }

    const recoveryCodes = Array.from({ length: 8 }, () =>
      crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()
    );
    const recoveryHashes = await Promise.all(recoveryCodes.map((rc) => sha256HexString(rc)));
    await db
      .prepare('UPDATE users SET totp_enabled = 1, recovery_codes_json = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(recoveryHashes), new Date().toISOString(), sess.userId)
      .run();
    await writeAuditLog(c.env, {
      workspaceId: sess.workspaceId,
      actorUserId: sess.userId,
      actorEmail: sess.email,
      action: 'auth.2fa_enabled',
    });
    return c.json({ enabled: true, recoveryCodes });
  });

  router.post('/api/v4/auth/2fa/disable', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const password = typeof body.password === 'string' ? body.password : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const db = getSaasDb(c.env);
    const user = await db
      .prepare('SELECT password_hash, totp_secret_enc FROM users WHERE id = ?')
      .bind(sess.userId)
      .first<{ password_hash: string; totp_secret_enc: string | null }>();
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return c.json({ error: 'INVALID_CREDENTIALS' }, 401);
    }
    if (user.totp_secret_enc) {
      const secret = await decryptTotpSecret(user.totp_secret_enc, c.env?.TOTP_ENC_KEY);
      if (!(await verifyTotpCode(secret, code))) {
        return c.json({ error: 'INVALID_2FA_CODE' }, 400);
      }
    }
    await db
      .prepare('UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, recovery_codes_json = NULL, updated_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), sess.userId)
      .run();
    return c.json({ enabled: false });
  });

  router.get('/api/v4/auth/me', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) {
      return c.json({ authenticated: false });
    }
    const db = getSaasDb(c.env);
    const monthStart = currentMonthStartIso();
    const [wsList, usageRow, keysRow, polRow, notifRow] = await Promise.all([
      db
        .prepare('SELECT w.id, w.name, w.slug, w.plan, m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?')
        .bind(sess.userId)
        .all<Record<string, unknown>>(),
      db
        .prepare('SELECT COUNT(*) as cnt FROM usage_events WHERE workspace_id = ? AND created_at >= ?')
        .bind(sess.workspaceId, monthStart)
        .first<{ cnt: number }>(),
      db
        .prepare('SELECT COUNT(*) as cnt FROM api_keys WHERE workspace_id = ? AND status = ?')
        .bind(sess.workspaceId, 'active')
        .first<{ cnt: number }>(),
      db
        .prepare('SELECT COUNT(*) as cnt FROM policies WHERE workspace_id = ?')
        .bind(sess.workspaceId)
        .first<{ cnt: number }>(),
      db
        .prepare('SELECT COUNT(*) as cnt FROM notifications WHERE workspace_id = ? AND read_at IS NULL')
        .bind(sess.workspaceId)
        .first<{ cnt: number }>(),
    ]);

    const usedCalls = Number(usageRow?.cnt ?? 0);
    return c.json({
      authenticated: true,
      user: {
        id: sess.userId,
        email: sess.email,
        displayName: sess.displayName,
        emailVerified: sess.emailVerified,
        totpEnabled: sess.totpEnabled,
      },
      workspace: {
        id: sess.workspaceId,
        name: sess.workspaceName,
        slug: sess.workspaceSlug,
        plan: sess.plan,
        monthlyQuota: sess.monthlyQuota,
        suspended: sess.suspended,
      },
      role: sess.memberRole,
      workspaces: wsList.results,
      usage: { monthCalls: usedCalls, quota: sess.monthlyQuota },
      planLimits: PLAN_LIMITS[sess.plan],
      onboarding: {
        hasApiKey: Number(keysRow?.cnt ?? 0) > 0,
        hasCustomPolicy: Number(polRow?.cnt ?? 0) > 1,
        hasVerifiedCall: usedCalls > 0,
      },
      unreadNotifications: Number(notifRow?.cnt ?? 0),
      billing: {
        status: sess.subscriptionStatus,
        currentPeriodEnd: sess.currentPeriodEnd,
      },
      isAdmin: sess.isAdmin,
    });
  });

  router.patch('/api/v4/account', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const db = getSaasDb(c.env);
    const nowIso = new Date().toISOString();

    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      await db
        .prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?')
        .bind(body.displayName.trim().slice(0, 80), nowIso, sess.userId)
        .run();
    }
    if (typeof body.workspaceName === 'string' && body.workspaceName.trim() && hasMinRole(sess.memberRole, 'admin')) {
      await db
        .prepare('UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?')
        .bind(body.workspaceName.trim().slice(0, 80), nowIso, sess.workspaceId)
        .run();
    }
    if (typeof body.activeWorkspaceId === 'string' && body.activeWorkspaceId.trim()) {
      const targetWs = body.activeWorkspaceId.trim();
      const member = await db
        .prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
        .bind(targetWs, sess.userId)
        .first();
      if (!member) return c.json({ error: 'FORBIDDEN' }, 403);
      await db
        .prepare('UPDATE sessions SET workspace_id = ? WHERE token_hash = ?')
        .bind(targetWs, sess.tokenHash)
        .run();
    }
    if (typeof body.newPassword === 'string' && body.newPassword.length >= 8) {
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const user = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(sess.userId).first<{ password_hash: string }>();
      if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
        return c.json({ error: 'INVALID_CURRENT_PASSWORD' }, 401);
      }
      const pw = await hashPassword(body.newPassword, c.env?.PBKDF2_ITERATIONS);
      await db
        .prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
        .bind(pw.hash, pw.salt, nowIso, sess.userId)
        .run();
    }
    return c.json({ ok: true });
  });

  router.get('/api/v4/account/export.json', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const [ws, members, keys, policies, usage, orders, audits] = await Promise.all([
      db.prepare('SELECT id, name, slug, plan, monthly_quota, subscription_status, created_at FROM workspaces WHERE id = ?').bind(sess.workspaceId).first(),
      db.prepare('SELECT u.email, u.display_name, m.role, m.created_at FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?').bind(sess.workspaceId).all(),
      db.prepare('SELECT id, name, key_prefix, scopes_json, status, created_at, revoked_at FROM api_keys WHERE workspace_id = ?').bind(sess.workspaceId).all(),
      db.prepare('SELECT id, name, max_order_cents, daily_cap_cents, require_zk_blind, require_pqc_seal, blocked_merchants_json, webhook_url, enabled, created_at FROM policies WHERE workspace_id = ?').bind(sess.workspaceId).all(),
      db.prepare('SELECT id, endpoint, method, status_code, verdict, error_code, ledger_leaf, latency_ms, created_at FROM usage_events WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 500').bind(sess.workspaceId).all(),
      db.prepare('SELECT id, polar_order_id, plan, amount_cents, currency, status, created_at FROM billing_orders WHERE workspace_id = ?').bind(sess.workspaceId).all(),
      db.prepare('SELECT id, actor_email, action, target_type, target_id, created_at FROM audit_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 500').bind(sess.workspaceId).all(),
    ]);
    return c.json({
      exportedAt: new Date().toISOString(),
      user: { id: sess.userId, email: sess.email, displayName: sess.displayName },
      workspace: ws,
      members: members.results,
      apiKeys: keys.results,
      policies: policies.results,
      usageEvents: usage.results,
      billingOrders: orders.results,
      auditLogs: audits.results,
    });
  });

  router.delete('/api/v4/account', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const confirmEmail = typeof body.confirmEmail === 'string' ? body.confirmEmail.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (confirmEmail !== sess.email) {
      return c.json({ error: 'EMAIL_CONFIRMATION_MISMATCH' }, 400);
    }
    const db = getSaasDb(c.env);
    const user = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(sess.userId).first<{ password_hash: string }>();
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return c.json({ error: 'INVALID_CREDENTIALS' }, 401);
    }
    const nowIso = new Date().toISOString();
    const owned = await db.prepare('SELECT id FROM workspaces WHERE owner_user_id = ?').bind(sess.userId).all<{ id: string }>();
    const stmts = [
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(sess.userId),
      db.prepare('DELETE FROM auth_tokens WHERE user_id = ?').bind(sess.userId),
      db.prepare('DELETE FROM workspace_members WHERE user_id = ?').bind(sess.userId),
    ];
    for (const w of owned.results) {
      stmts.push(db.prepare('UPDATE api_keys SET status = ?, revoked_at = ? WHERE workspace_id = ?').bind('revoked', nowIso, w.id));
      stmts.push(db.prepare('DELETE FROM policies WHERE workspace_id = ?').bind(w.id));
      stmts.push(db.prepare('DELETE FROM workspaces WHERE id = ?').bind(w.id));
    }
    stmts.push(db.prepare('DELETE FROM users WHERE id = ?').bind(sess.userId));
    await db.batch(stmts);
    c.header('Set-Cookie', 'sg_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return c.json({ deleted: true });
  });

  // Teams & RBAC
  router.get('/api/v4/team', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare(
        'SELECT m.user_id as userId, u.email, u.display_name as displayName, m.role, m.created_at as createdAt FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY m.created_at ASC'
      )
      .bind(sess.workspaceId)
      .all();
    return c.json({ members: results, maxMembers: PLAN_LIMITS[sess.plan].maxMembers });
  });

  router.post('/api/v4/team/invite', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'admin')) return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = (parsed.data ?? {}) as Record<string, unknown>;
    const inviteEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = (typeof body.role === 'string' ? body.role : 'developer') as WorkspaceRole;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail) || !['admin', 'developer', 'viewer'].includes(role)) {
      return c.json({ error: 'INVALID_INVITE_INPUT' }, 400);
    }

    const db = getSaasDb(c.env);
    const cnt = await db
      .prepare('SELECT COUNT(*) as cnt FROM workspace_members WHERE workspace_id = ?')
      .bind(sess.workspaceId)
      .first<{ cnt: number }>();
    if (Number(cnt?.cnt ?? 0) >= PLAN_LIMITS[sess.plan].maxMembers) {
      return c.json({ error: 'TEAM_MEMBER_LIMIT_REACHED' }, 403);
    }

    const tok = generateOpaqueToken('sg_tok_');
    const hash = await sha256HexString(tok);
    const nowIso = new Date().toISOString();
    const exp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db
      .prepare(
        'INSERT INTO auth_tokens (token_hash, user_id, purpose, payload_json, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(hash, sess.userId, 'workspace_invite', JSON.stringify({ workspaceId: sess.workspaceId, email: inviteEmail, role }), exp, nowIso)
      .run();

    await sendTransactionalEmail(c.env, {
      to: inviteEmail,
      subject: `Invited to ${sess.workspaceName} on Sentinel Gateway`,
      text: `Accept invitation: ${getAppOrigin(c)}/accept-invite?token=${tok}`,
      template: 'workspace_invite',
    });
    await writeAuditLog(c.env, {
      workspaceId: sess.workspaceId,
      actorUserId: sess.userId,
      actorEmail: sess.email,
      action: 'team.invite',
      targetType: 'email',
      targetId: inviteEmail,
      metadata: { role },
    });
    return c.json({ invited: true, email: inviteEmail, role }, 201);
  });

  router.post('/api/v4/team/accept-invite', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const token = typeof (parsed.data as Record<string, unknown>)?.token === 'string'
      ? String((parsed.data as Record<string, unknown>).token).trim()
      : '';
    if (!token) return c.json({ error: 'INVALID_TOKEN' }, 400);

    const db = getSaasDb(c.env);
    const hash = await sha256HexString(token);
    const nowIso = new Date().toISOString();
    const row = await db
      .prepare('SELECT payload_json, expires_at, used_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?')
      .bind(hash, 'workspace_invite')
      .first<{ payload_json: string; expires_at: string; used_at: string | null }>();
    if (!row || row.used_at || row.expires_at <= nowIso) {
      return c.json({ error: 'INVALID_OR_EXPIRED_TOKEN' }, 400);
    }
    const payload = JSON.parse(row.payload_json) as { workspaceId: string; email: string; role: WorkspaceRole };
    if (payload.email !== sess.email) {
      return c.json({ error: 'INVITE_EMAIL_MISMATCH' }, 403);
    }
    await db.batch([
      db
        .prepare('INSERT OR REPLACE INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
        .bind(payload.workspaceId, sess.userId, payload.role, nowIso),
      db.prepare('UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?').bind(nowIso, hash),
      db.prepare('UPDATE sessions SET workspace_id = ? WHERE token_hash = ?').bind(payload.workspaceId, sess.tokenHash),
    ]);
    return c.json({ accepted: true, workspaceId: payload.workspaceId, role: payload.role });
  });

  router.patch('/api/v4/team/members/:userId', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'admin')) return c.json({ error: 'FORBIDDEN' }, 403);
    const targetUserId = c.req.param('userId');
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const role = (parsed.data as Record<string, unknown>)?.role;
    if (!['admin', 'developer', 'viewer'].includes(String(role))) {
      return c.json({ error: 'INVALID_ROLE' }, 400);
    }
    const db = getSaasDb(c.env);
    await db
      .prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ? AND role != ?')
      .bind(String(role), sess.workspaceId, targetUserId, 'owner')
      .run();
    return c.json({ ok: true });
  });

  router.delete('/api/v4/team/members/:userId', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (!hasMinRole(sess.memberRole, 'admin')) return c.json({ error: 'FORBIDDEN' }, 403);
    const targetUserId = c.req.param('userId');
    const db = getSaasDb(c.env);
    await db
      .prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND role != ?')
      .bind(sess.workspaceId, targetUserId, 'owner')
      .run();
    return c.json({ ok: true });
  });

  router.post('/api/v4/team/transfer-ownership', async (c) => {
    const sess = await resolveSession(c);
    if (!sess) return c.json({ error: 'UNAUTHORIZED' }, 401);
    if (sess.memberRole !== 'owner') return c.json({ error: 'FORBIDDEN' }, 403);
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const newOwnerUserId = typeof (parsed.data as Record<string, unknown>)?.newOwnerUserId === 'string'
      ? String((parsed.data as Record<string, unknown>).newOwnerUserId).trim()
      : '';
    if (!newOwnerUserId || newOwnerUserId === sess.userId) return c.json({ error: 'INVALID_TARGET' }, 400);
    const db = getSaasDb(c.env);
    const target = await db
      .prepare('SELECT user_id FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .bind(sess.workspaceId, newOwnerUserId)
      .first();
    if (!target) return c.json({ error: 'MEMBER_NOT_FOUND' }, 404);
    await db.batch([
      db.prepare('UPDATE workspaces SET owner_user_id = ?, updated_at = ? WHERE id = ?').bind(newOwnerUserId, new Date().toISOString(), sess.workspaceId),
      db.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?').bind('owner', sess.workspaceId, newOwnerUserId),
      db.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?').bind('admin', sess.workspaceId, sess.userId),
    ]);
    return c.json({ ok: true });
  });

  return router;
}
