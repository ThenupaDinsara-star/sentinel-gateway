import type { Context, Next } from 'hono';
import { getSaasDb, type RateLimiterLike, type SaasEnv } from './db';

export async function readJsonLimited(
  request: Request,
  maxBytes = 65536
): Promise<{ ok: true; data: unknown } | { ok: false; status: 400 | 413; error: string }> {
  const lenHeader = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
  }
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, error: 'INVALID_JSON' };
  }
}

export async function enforceRateLimit(
  c: Context,
  limiter: RateLimiterLike | undefined,
  prefix: string
): Promise<Response | null> {
  if (!limiter) return null;
  const ip = c.req.header('CF-Connecting-IP')?.trim() || 'anon';
  const res = await limiter.limit({ key: `${prefix}:${ip}` });
  if (!res.success) {
    return new Response(JSON.stringify({ error: 'RATE_LIMITED', retryAfterSeconds: 60 }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': '60',
      },
    });
  }
  return null;
}

export function isAllowedCredentialOrigin(
  originHeader: string | undefined,
  requestUrl: string,
  allowedOriginsEnv?: string
): string | null {
  if (!originHeader) return null;
  try {
    const reqOrigin = new URL(requestUrl).origin;
    if (originHeader === reqOrigin) return originHeader;
  } catch {
    // ignore
  }
  if (!allowedOriginsEnv?.trim()) return null;
  const allowed = allowedOriginsEnv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(originHeader) ? originHeader : null;
}

export async function saasCredentialCors(
  c: Context<{ Bindings: SaasEnv }>,
  next: Next
): Promise<Response | void> {
  const origin = c.req.header('Origin');
  const allowed = isAllowedCredentialOrigin(origin, c.req.url, c.env?.ALLOWED_ORIGINS);
  if (c.req.method === 'OPTIONS') {
    const headers: Record<string, string> = {
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':
        'Content-Type, Authorization, X-Session-Token, Idempotency-Key',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
    if (allowed) {
      headers['Access-Control-Allow-Origin'] = allowed;
      headers['Access-Control-Allow-Credentials'] = 'true';
    }
    return new Response(null, { status: 204, headers });
  }
  await next();
  c.res.headers.set('Vary', 'Origin');
  c.res.headers.set('Cache-Control', 'no-store');
  c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  c.res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (allowed) {
    c.res.headers.set('Access-Control-Allow-Origin', allowed);
    c.res.headers.set('Access-Control-Allow-Credentials', 'true');
  } else {
    c.res.headers.delete('Access-Control-Allow-Origin');
    c.res.headers.delete('Access-Control-Allow-Credentials');
  }
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b, c] = nums;
  if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

export function assertSafeHttpsWebhookUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'WEBHOOK_URL_INVALID' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'WEBHOOK_HTTPS_REQUIRED' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'WEBHOOK_URL_CREDENTIALS_FORBIDDEN' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('::ffff:') ||
    host.startsWith('0:0:0:0') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80') ||
    isPrivateIpv4(host)
  ) {
    return { ok: false, error: 'WEBHOOK_SSRF_BLOCKED' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'WEBHOOK_NON_STANDARD_PORT_BLOCKED' };
  }
  return { ok: true, url: parsed.toString() };
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function serializeCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export async function sha256HexString(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function withIdempotency<T>(
  env: SaasEnv | undefined,
  workspaceId: string,
  endpoint: string,
  req: Request,
  handler: () => Promise<{ status: number; body: T }>
): Promise<{ status: number; body: T; replayed?: boolean }> {
  const idemKey = req.headers.get('Idempotency-Key')?.trim();
  if (!idemKey || idemKey.length > 128) {
    return handler();
  }
  const db = getSaasDb(env);
  const keyHash = await sha256HexString(`${workspaceId}|${endpoint}|${idemKey}`);
  const nowIso = new Date().toISOString();
  const existing = await db
    .prepare(
      'SELECT status_code, response_json, expires_at FROM idempotency_keys WHERE key_hash = ?'
    )
    .bind(keyHash)
    .first<{ status_code: number; response_json: string; expires_at: string }>();
  if (existing && existing.expires_at > nowIso) {
    return {
      status: Number(existing.status_code),
      body: JSON.parse(existing.response_json) as T,
      replayed: true,
    };
  }
  const res = await handler();
  if (res.status >= 200 && res.status < 500) {
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await db
      .prepare(
        'INSERT OR REPLACE INTO idempotency_keys (key_hash, workspace_id, endpoint, status_code, response_json, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(keyHash, workspaceId, endpoint, res.status, JSON.stringify(res.body), expiresAt, nowIso)
      .run();
  }
  return res;
}
