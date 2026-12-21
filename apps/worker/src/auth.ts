import { buildSupabaseHeaders, type LedgerEnv } from './ledger';

export const API_KEY_PREFIX_LIVE = 'sg_live_' as const;
export const API_KEY_PREFIX_TEST = 'sg_test_' as const;

export const ALL_API_SCOPES = [
  'scan',
  'clear',
  'extract',
  'approvals:read',
  'approvals:write',
  'webhooks:write',
  'agent:run',
  'admin',
] as const;

export type ApiScope = (typeof ALL_API_SCOPES)[number];
export type ApiKeyEnv = 'live' | 'test';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const API_SCOPE_SET = new Set<string>(ALL_API_SCOPES);
const BASE64URL_SECRET_PATTERN = /^[A-Za-z0-9_-]{24,128}$/;

export interface ApiKeyRecord {
  id: string;
  tenant_id: string;
  key_prefix: string;
  key_env: ApiKeyEnv;
  key_salt: string;
  key_hash: string;
  scopes: ApiScope[];
  label: string;
  revoked_at: string | null;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface GeneratedApiKey {
  plaintextKey: string;
  record: ApiKeyRecord;
}

export interface AuthPrincipal {
  keyId: string;
  tenantId: string;
  keyEnv: ApiKeyEnv;
  keyPrefix: string;
  scopes: ApiScope[];
  label: string;
}

export type AuthFailureCode =
  | 'MISSING_API_KEY'
  | 'INVALID_KEY_FORMAT'
  | 'KEY_NOT_FOUND'
  | 'KEY_REVOKED'
  | 'KEY_EXPIRED'
  | 'INVALID_TENANT_ID'
  | 'INSUFFICIENT_SCOPE';

export type AuthResult =
  | { ok: true; principal: AuthPrincipal }
  | { ok: false; status: 401 | 403; code: AuthFailureCode; error: string };

export interface GenerateTenantApiKeyInput {
  tenantId: string;
  env: ApiKeyEnv;
  scopes: ApiScope[];
  label?: string;
  expiresAt?: string | null;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Validates that a tenant identifier is a strict UUID (prevents PostgREST filter injection
 * and enforces UUID `tenant_id` invariants across tenant-scoped tables).
 */
export function isValidTenantUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

/**
 * Constant-time string comparison using UTF-8 byte XOR accumulation.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bufA.length ? bufA[i] : 0;
    const byteB = i < bufB.length ? bufB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

/**
 * Generates a cryptographically random hex salt using Web Crypto.
 */
export function generateSaltHex(byteLength = 16): string {
  const safeLen = Number.isFinite(byteLength) && byteLength >= 8 ? Math.trunc(byteLength) : 16;
  const buf = new Uint8Array(safeLen);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/**
 * Computes a salted SHA-256 hex digest using Web Crypto (`crypto.subtle.digest`).
 */
export async function hashApiKey(rawKey: string, saltHex: string): Promise<string> {
  const payload = new TextEncoder().encode(`${saltHex}:${rawKey}`);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return bytesToHex(new Uint8Array(digest));
}

export interface ParsedApiKey {
  env: ApiKeyEnv;
  prefix: string;
  secretPart: string;
}

/**
 * Validates API key syntax (`sg_live_<secret>` or `sg_test_<secret>`).
 */
export function parseApiKeyFormat(rawKey: string): ParsedApiKey | null {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();

  let env: ApiKeyEnv;
  let prefixBase: string;
  if (trimmed.startsWith(API_KEY_PREFIX_LIVE)) {
    env = 'live';
    prefixBase = API_KEY_PREFIX_LIVE;
  } else if (trimmed.startsWith(API_KEY_PREFIX_TEST)) {
    env = 'test';
    prefixBase = API_KEY_PREFIX_TEST;
  } else {
    return null;
  }

  const secretPart = trimmed.slice(prefixBase.length);
  if (!BASE64URL_SECRET_PATTERN.test(secretPart)) {
    return null;
  }

  return {
    env,
    prefix: trimmed.slice(0, prefixBase.length + 8),
    secretPart,
  };
}

/**
 * Generates a new tenant API key (`sg_live_` or `sg_test_`) and its salted SHA-256 record.
 * The plaintext key is returned once and must never be persisted directly.
 */
export async function generateTenantApiKey(
  input: GenerateTenantApiKeyInput
): Promise<GeneratedApiKey> {
  if (!isValidTenantUuid(input.tenantId)) {
    throw new Error('tenantId must be a valid UUID');
  }
  if (input.env !== 'live' && input.env !== 'test') {
    throw new Error("env must be 'live' or 'test'");
  }
  const uniqueScopes = Array.from(new Set(input.scopes));
  if (uniqueScopes.length === 0) {
    throw new Error('At least one API scope is required');
  }
  for (const scope of uniqueScopes) {
    if (!API_SCOPE_SET.has(scope)) {
      throw new Error(`Invalid API scope: ${String(scope)}`);
    }
  }

  const randomBytes = new Uint8Array(24);
  crypto.getRandomValues(randomBytes);
  const prefixBase = input.env === 'live' ? API_KEY_PREFIX_LIVE : API_KEY_PREFIX_TEST;
  const plaintextKey = `${prefixBase}${bytesToBase64Url(randomBytes)}`;
  const keyPrefix = plaintextKey.slice(0, prefixBase.length + 8);
  const keySalt = generateSaltHex(16);
  const keyHash = await hashApiKey(plaintextKey, keySalt);
  const nowIso = new Date().toISOString();

  return {
    plaintextKey,
    record: {
      id: crypto.randomUUID(),
      tenant_id: input.tenantId.trim().toLowerCase(),
      key_prefix: keyPrefix,
      key_env: input.env,
      key_salt: keySalt,
      key_hash: keyHash,
      scopes: uniqueScopes,
      label: (input.label ?? '').trim().slice(0, 120),
      revoked_at: null,
      last_used_at: null,
      expires_at: input.expiresAt ?? null,
      created_at: nowIso,
    },
  };
}

/**
 * Checks whether an authenticated principal satisfies a required permission scope.
 * `admin` grants all scopes.
 */
export function hasScope(principal: AuthPrincipal, requiredScope: ApiScope): boolean {
  if (principal.scopes.includes('admin')) {
    return true;
  }
  return principal.scopes.includes(requiredScope);
}

/**
 * Verifies a plaintext key against a stored salted SHA-256 record using constant-time comparison.
 */
export async function verifyApiKeyRecord(
  rawKey: string,
  record: ApiKeyRecord,
  nowMs = Date.now()
): Promise<AuthResult> {
  const parsed = parseApiKeyFormat(rawKey);
  if (!parsed) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_KEY_FORMAT',
      error: 'API key must start with sg_live_ or sg_test_ and meet entropy requirements.',
    };
  }

  if (!isValidTenantUuid(record.tenant_id)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TENANT_ID',
      error: 'API key record has an invalid tenant UUID.',
    };
  }

  if (record.key_env !== parsed.env) {
    return {
      ok: false,
      status: 401,
      code: 'KEY_NOT_FOUND',
      error: 'API key environment mismatch.',
    };
  }

  const computedHash = await hashApiKey(rawKey.trim(), record.key_salt);
  if (!constantTimeEqual(computedHash, record.key_hash)) {
    return {
      ok: false,
      status: 401,
      code: 'KEY_NOT_FOUND',
      error: 'Invalid API key.',
    };
  }

  if (record.revoked_at) {
    return {
      ok: false,
      status: 401,
      code: 'KEY_REVOKED',
      error: 'API key has been revoked.',
    };
  }

  if (record.expires_at) {
    const expiresMs = Date.parse(record.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      return {
        ok: false,
        status: 401,
        code: 'KEY_EXPIRED',
        error: 'API key has expired.',
      };
    }
  }

  return {
    ok: true,
    principal: {
      keyId: record.id,
      tenantId: record.tenant_id.trim().toLowerCase(),
      keyEnv: record.key_env,
      keyPrefix: record.key_prefix,
      scopes: record.scopes.filter((s): s is ApiScope => API_SCOPE_SET.has(s)),
      label: record.label,
    },
  };
}

/**
 * Extracts a tenant API key from `X-Sentinel-API-Key` or `Authorization: Bearer <key>`.
 */
export function extractApiKeyFromHeaders(
  headers: Headers | Readonly<Record<string, string | undefined>>
): string | null {
  const read = (name: string): string | undefined => {
    if (headers instanceof Headers) return headers.get(name) ?? undefined;
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const direct = read('x-sentinel-api-key')?.trim();
  if (direct) return direct;

  const auth = read('authorization')?.trim();
  if (auth && /^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;
  }

  return null;
}

/**
 * In-memory tenant API key registry with optional Supabase fallback lookup
 * using `buildSupabaseHeaders` (`sb_secret_*` sent only in `apikey`).
 */
export class TenantApiKeyStore {
  private readonly records = new Map<string, ApiKeyRecord>();

  add(record: ApiKeyRecord): void {
    if (!isValidTenantUuid(record.tenant_id)) {
      throw new Error('tenant_id must be a valid UUID');
    }
    this.records.set(record.id, { ...record, scopes: [...record.scopes] });
  }

  revoke(keyId: string, revokedAt = new Date().toISOString()): boolean {
    const existing = this.records.get(keyId);
    if (!existing) return false;
    existing.revoked_at = revokedAt;
    return true;
  }

  listByTenant(tenantId: string): ApiKeyRecord[] {
    if (!isValidTenantUuid(tenantId)) return [];
    const target = tenantId.trim().toLowerCase();
    const results: ApiKeyRecord[] = [];
    for (const record of this.records.values()) {
      if (record.tenant_id.toLowerCase() === target) {
        results.push({ ...record, scopes: [...record.scopes] });
      }
    }
    return results;
  }

  async findByPrefix(prefix: string, env?: LedgerEnv): Promise<ApiKeyRecord[]> {
    const local: ApiKeyRecord[] = [];
    for (const record of this.records.values()) {
      if (record.key_prefix === prefix) {
        local.push(record);
      }
    }
    if (local.length > 0) return local;

    const baseUrl = env?.SUPABASE_URL?.trim().replace(/\/+$/, '');
    const apiKey = env?.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!baseUrl || !apiKey) return [];

    try {
      const params = new URLSearchParams({
        key_prefix: `eq.${prefix}`,
        select:
          'id,tenant_id,key_prefix,key_env,key_salt,key_hash,scopes,label,revoked_at,last_used_at,expires_at,created_at',
        limit: '10',
      });
      const res = await fetch(`${baseUrl}/rest/v1/tenant_api_keys?${params.toString()}`, {
        method: 'GET',
        headers: buildSupabaseHeaders(apiKey),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return [];
      const rows = (await res.json()) as unknown;
      return Array.isArray(rows) ? (rows as ApiKeyRecord[]) : [];
    } catch {
      return [];
    }
  }
}

export interface AuthenticateOptions {
  requiredScope?: ApiScope;
  env?: LedgerEnv;
  nowMs?: number;
}

/**
 * Authenticates an incoming request's API key against a `TenantApiKeyStore`,
 * enforcing format validation, salted SHA-256 constant-time verification,
 * strict UUID `tenant_id`, expiry/revocation, and optional scope authorization.
 */
export async function authenticateRequest(
  headers: Headers | Readonly<Record<string, string | undefined>>,
  store: TenantApiKeyStore,
  options: AuthenticateOptions = {}
): Promise<AuthResult> {
  const rawKey = extractApiKeyFromHeaders(headers);
  if (!rawKey) {
    return {
      ok: false,
      status: 401,
      code: 'MISSING_API_KEY',
      error: 'Missing API key header (X-Sentinel-API-Key or Authorization: Bearer).',
    };
  }

  const parsed = parseApiKeyFormat(rawKey);
  if (!parsed) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_KEY_FORMAT',
      error: 'API key must start with sg_live_ or sg_test_ and meet entropy requirements.',
    };
  }

  const candidates = await store.findByPrefix(parsed.prefix, options.env);
  if (candidates.length === 0) {
    return {
      ok: false,
      status: 401,
      code: 'KEY_NOT_FOUND',
      error: 'API key not recognized.',
    };
  }

  let lastFailure: AuthResult | null = null;
  for (const record of candidates) {
    const result = await verifyApiKeyRecord(rawKey, record, options.nowMs);
    if (result.ok) {
      if (options.requiredScope && !hasScope(result.principal, options.requiredScope)) {
        return {
          ok: false,
          status: 403,
          code: 'INSUFFICIENT_SCOPE',
          error: `Missing required scope: ${options.requiredScope}`,
        };
      }
      return result;
    }
    lastFailure = result;
  }

  return (
    lastFailure ?? {
      ok: false,
      status: 401,
      code: 'KEY_NOT_FOUND',
      error: 'Invalid API key.',
    }
  );
}
