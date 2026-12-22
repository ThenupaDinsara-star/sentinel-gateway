import { constantTimeEqual, isValidTenantUuid } from './auth';
import { buildSupabaseHeaders, type LedgerEnv } from './ledger';

export interface WebhookEndpointPublic {
  id: string;
  tenant_id: string;
  url: string;
  events: string[];
  active: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
}

interface StoredWebhookEndpoint extends WebhookEndpointPublic {
  signing_secret: string;
  signing_secret_hash: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  tenant_id: string;
  endpoint_id: string;
  event_type: string;
  payload_sha256: string;
  signature_header: string;
  attempt_count: number;
  http_status: number | null;
  status: 'DELIVERED' | 'FAILED' | 'BLOCKED_SSRF';
  error_message: string | null;
  delivered_at: string | null;
  created_at: string;
}

export interface RegisterWebhookInput {
  tenantId: string;
  url: string;
  events?: string[];
  description?: string;
}

export interface RegisterWebhookResult {
  ok: boolean;
  endpoint?: WebhookEndpointPublic;
  signing_secret?: string;
  persisted: boolean;
  reason?: 'env_not_bound' | 'http_error' | 'network_error' | 'invalid_input' | 'ssrf_blocked';
  error?: string;
}

export interface ListWebhooksResult {
  ok: boolean;
  items: WebhookEndpointPublic[];
  persisted: boolean;
  reason?: 'env_not_bound' | 'http_error' | 'network_error' | 'invalid_input';
  error?: string;
}

export interface DeleteWebhookResult {
  ok: boolean;
  deleted: boolean;
  persisted: boolean;
  reason?: 'env_not_bound' | 'http_error' | 'network_error' | 'invalid_input' | 'not_found';
  error?: string;
}

export interface DeliverWebhookOptions {
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  timeoutMs?: number;
  retryDelayMs?: number;
  payload?: Record<string, unknown>;
  eventType?: string;
}

export interface DeliverWebhookResult {
  ok: boolean;
  delivery?: WebhookDeliveryRecord;
  persisted: boolean;
  reason?: 'env_not_bound' | 'not_found' | 'invalid_input' | 'ssrf_blocked' | 'delivery_failed' | 'http_error' | 'network_error';
  error?: string;
}

export interface UrlValidationResult {
  ok: boolean;
  normalizedUrl?: string;
  reason?: string;
}

const DEFAULT_EVENTS = ['webhook.test', 'compliance.evaluated', 'approval.created', 'approval.decided'];
const MAX_RETRIES_CAP = 2;
const DEFAULT_TIMEOUT_MS = 5000;
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const inMemoryEndpoints = new Map<string, StoredWebhookEndpoint>();
const inMemoryDeliveries: WebhookDeliveryRecord[] = [];
const MAX_IN_MEMORY_DELIVERIES = 500;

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

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isBlockedIpv4(octets: [number, number, number, number]): string | null {
  const [a, b] = octets;
  if (a === 0) return 'unspecified IPv4 range (0.0.0.0/8)';
  if (a === 10) return 'private RFC1918 range (10.0.0.0/8)';
  if (a === 100 && b >= 64 && b <= 127) return 'carrier-grade NAT range (100.64.0.0/10)';
  if (a === 127) return 'loopback IPv4 range (127.0.0.0/8)';
  if (a === 169 && b === 254) return 'link-local/metadata range (169.254.0.0/16)';
  if (a === 172 && b >= 16 && b <= 31) return 'private RFC1918 range (172.16.0.0/12)';
  if (a === 192 && b === 168) return 'private RFC1918 range (192.168.0.0/16)';
  if (a >= 224) return 'multicast/reserved IPv4 range (224.0.0.0/4+)';
  return null;
}

function isBlockedIpv6(rawHost: string): string | null {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host.includes(':')) return null;

  if (host === '::' || host === '0:0:0:0:0:0:0:0') {
    return 'unspecified IPv6 address (::)';
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return 'loopback IPv6 address (::1)';
  }
  if (/^f[cd][0-9a-f]{0,2}:/i.test(host)) {
    return 'unique-local IPv6 range (fc00::/7)';
  }
  if (/^fe[89ab][0-9a-f]?:/i.test(host)) {
    return 'link-local IPv6 range (fe80::/10)';
  }

  const mappedMatch = host.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mappedMatch) {
    const ipv4 = parseIpv4(mappedMatch[1]);
    if (ipv4) {
      const reason = isBlockedIpv4(ipv4);
      if (reason) return `IPv4-mapped ${reason}`;
    }
  }

  // Also block hex-encoded IPv4-mapped IPv6 like ::ffff:7f00:1 or ::ffff:a9fe:a9fe.
  const mappedHexMatch = host.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHexMatch) {
    const hi = parseInt(mappedHexMatch[1], 16);
    const lo = parseInt(mappedHexMatch[2], 16);
    const octets: [number, number, number, number] = [
      (hi >> 8) & 0xff,
      hi & 0xff,
      (lo >> 8) & 0xff,
      lo & 0xff,
    ];
    const reason = isBlockedIpv4(octets);
    if (reason) return `IPv4-mapped hex ${reason}`;
  }

  return null;
}

/**
 * SSRF guard for outbound webhook destination URLs.
 * Enforces HTTPS, forbids embedded credentials, and blocks localhost, private networks,
 * link-local / cloud metadata IPs, and internal hostnames.
 */
export function validateWebhookUrl(rawUrl: string): UrlValidationResult {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, reason: 'Webhook URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Webhook URL is malformed.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Webhook URL must use https://.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Webhook URL must not embed credentials.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    return { ok: false, reason: 'Webhook URL must include a hostname.' };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { ok: false, reason: `Blocked hostname: ${hostname}` };
  }

  const ipv4 = parseIpv4(hostname);
  if (ipv4) {
    const blocked = isBlockedIpv4(ipv4);
    if (blocked) return { ok: false, reason: `Blocked IPv4 target: ${blocked}` };
  }

  const blockedV6 = isBlockedIpv6(hostname);
  if (blockedV6) {
    return { ok: false, reason: `Blocked IPv6 target: ${blockedV6}` };
  }

  // Reject decimal/hex single-integer IPv4 obfuscation (e.g. https://2130706433 or https://0x7f000001).
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return { ok: false, reason: 'Blocked numeric/obfuscated host literal.' };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

/**
 * Signs `<timestamp>.<body>` with HMAC-SHA256 using Web Crypto and returns `sha256=<hex>`.
 */
export async function signWebhookPayload(
  secret: string,
  timestampSec: string | number,
  body: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestampSec}.${body}`));
  return `sha256=${bytesToHex(new Uint8Array(sig))}`;
}

/**
 * Constant-time verification of `X-Sentinel-Signature-256` against `<timestamp>.<body>`.
 */
export async function verifyWebhookSignature(
  secret: string,
  timestampSec: string | number,
  body: string,
  signatureHeader: string
): Promise<boolean> {
  if (!secret || !signatureHeader) return false;
  const expected = await signWebhookPayload(secret, timestampSec, body);
  return constantTimeEqual(expected, signatureHeader.trim());
}

function getBoundEnv(env: LedgerEnv | undefined): { baseUrl: string; apiKey: string } | null {
  const rawUrl = env?.SUPABASE_URL?.trim();
  const rawKey = env?.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !rawKey) return null;
  return { baseUrl: rawUrl.replace(/\/+$/, ''), apiKey: rawKey };
}

function toPublicEndpoint(record: StoredWebhookEndpoint): WebhookEndpointPublic {
  return {
    id: record.id,
    tenant_id: record.tenant_id,
    url: record.url,
    events: [...record.events],
    active: record.active,
    description: record.description,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

function sanitizeError(raw: string, secret?: string): string {
  let out = raw;
  if (secret) out = out.split(secret).join('[REDACTED_SECRET]');
  out = out.replace(/sb_secret_[A-Za-z0-9_-]+/g, '[REDACTED_SECRET]');
  out = out.replace(/whsec_[A-Za-z0-9_-]+/g, '[REDACTED_SECRET]');
  return out.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function recordDeliveryInMemory(delivery: WebhookDeliveryRecord): void {
  inMemoryDeliveries.unshift(delivery);
  if (inMemoryDeliveries.length > MAX_IN_MEMORY_DELIVERIES) {
    inMemoryDeliveries.length = MAX_IN_MEMORY_DELIVERIES;
  }
}

export function resetWebhookStore(): void {
  inMemoryEndpoints.clear();
  inMemoryDeliveries.length = 0;
}

/**
 * Registers a tenant-scoped outbound webhook endpoint with SSRF validation.
 * Persists to Supabase `webhook_endpoints` when bound (`sb_secret_*` header rule);
 * otherwise returns `{ persisted: false, reason: 'env_not_bound' }` backed by memory.
 */
export async function registerWebhook(
  env: LedgerEnv | undefined,
  input: RegisterWebhookInput
): Promise<RegisterWebhookResult> {
  if (!isValidTenantUuid(input.tenantId)) {
    return {
      ok: false,
      persisted: false,
      reason: 'invalid_input',
      error: 'tenantId must be a valid UUID.',
    };
  }

  const check = validateWebhookUrl(input.url);
  if (!check.ok || !check.normalizedUrl) {
    return {
      ok: false,
      persisted: false,
      reason: 'ssrf_blocked',
      error: check.reason ?? 'Blocked webhook URL.',
    };
  }

  const tenantId = input.tenantId.trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const secretBytes = new Uint8Array(24);
  crypto.getRandomValues(secretBytes);
  const signingSecret = `whsec_${bytesToBase64Url(secretBytes)}`;
  const signingSecretHash = await sha256Hex(signingSecret);

  const events =
    Array.isArray(input.events) && input.events.length > 0
      ? Array.from(new Set(input.events.map((e) => e.trim()).filter(Boolean))).slice(0, 20)
      : [...DEFAULT_EVENTS];

  const record: StoredWebhookEndpoint = {
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    url: check.normalizedUrl,
    signing_secret: signingSecret,
    signing_secret_hash: signingSecretHash,
    events,
    active: true,
    description: input.description?.trim().slice(0, 200) || null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  inMemoryEndpoints.set(record.id, record);

  const bound = getBoundEnv(env);
  if (!bound) {
    return {
      ok: true,
      endpoint: toPublicEndpoint(record),
      signing_secret: signingSecret,
      persisted: false,
      reason: 'env_not_bound',
    };
  }

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/webhook_endpoints`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }),
      body: JSON.stringify({
        id: record.id,
        tenant_id: record.tenant_id,
        url: record.url,
        signing_secret_hash: record.signing_secret_hash,
        events: record.events,
        active: record.active,
        description: record.description,
        created_at: record.created_at,
        updated_at: record.updated_at,
      }),
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return {
        ok: true,
        endpoint: toPublicEndpoint(record),
        signing_secret: signingSecret,
        persisted: false,
        reason: 'http_error',
        error: sanitizeError(errText, bound.apiKey),
      };
    }

    return {
      ok: true,
      endpoint: toPublicEndpoint(record),
      signing_secret: signingSecret,
      persisted: true,
    };
  } catch (err) {
    return {
      ok: true,
      endpoint: toPublicEndpoint(record),
      signing_secret: signingSecret,
      persisted: false,
      reason: 'network_error',
      error: sanitizeError(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Lists outbound webhook endpoints strictly scoped to `tenantId`.
 * Never returns raw signing secrets.
 */
export async function listWebhooks(
  env: LedgerEnv | undefined,
  tenantId: string
): Promise<ListWebhooksResult> {
  if (!isValidTenantUuid(tenantId)) {
    return {
      ok: false,
      items: [],
      persisted: false,
      reason: 'invalid_input',
      error: 'tenantId must be a valid UUID.',
    };
  }

  const normalizedTenant = tenantId.trim().toLowerCase();
  const localItems = Array.from(inMemoryEndpoints.values())
    .filter((ep) => ep.tenant_id === normalizedTenant)
    .map(toPublicEndpoint)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const bound = getBoundEnv(env);
  if (!bound) {
    return {
      ok: true,
      items: localItems,
      persisted: false,
      reason: 'env_not_bound',
    };
  }

  try {
    const params = new URLSearchParams({
      tenant_id: `eq.${normalizedTenant}`,
      select: 'id,tenant_id,url,events,active,description,created_at,updated_at',
      order: 'created_at.desc',
      limit: '100',
    });
    const res = await fetch(`${bound.baseUrl}/rest/v1/webhook_endpoints?${params.toString()}`, {
      method: 'GET',
      headers: buildSupabaseHeaders(bound.apiKey),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return {
        ok: true,
        items: localItems,
        persisted: false,
        reason: 'http_error',
        error: sanitizeError(errText, bound.apiKey),
      };
    }

    const rows = (await res.json()) as unknown;
    const remoteItems = Array.isArray(rows) ? (rows as WebhookEndpointPublic[]) : [];
    return {
      ok: true,
      items: remoteItems.length > 0 ? remoteItems : localItems,
      persisted: true,
    };
  } catch (err) {
    return {
      ok: true,
      items: localItems,
      persisted: false,
      reason: 'network_error',
      error: sanitizeError(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Deletes a webhook endpoint strictly owned by `tenantId`.
 */
export async function deleteWebhook(
  env: LedgerEnv | undefined,
  tenantId: string,
  endpointId: string
): Promise<DeleteWebhookResult> {
  if (!isValidTenantUuid(tenantId) || !isValidTenantUuid(endpointId)) {
    return {
      ok: false,
      deleted: false,
      persisted: false,
      reason: 'invalid_input',
      error: 'tenantId and endpointId must be valid UUIDs.',
    };
  }

  const normalizedTenant = tenantId.trim().toLowerCase();
  const normalizedId = endpointId.trim().toLowerCase();
  const existing = inMemoryEndpoints.get(normalizedId);
  let deletedLocal = false;
  if (existing && existing.tenant_id === normalizedTenant) {
    inMemoryEndpoints.delete(normalizedId);
    deletedLocal = true;
  }

  const bound = getBoundEnv(env);
  if (!bound) {
    if (!deletedLocal) {
      return {
        ok: false,
        deleted: false,
        persisted: false,
        reason: 'not_found',
        error: 'Webhook endpoint not found for tenant.',
      };
    }
    return { ok: true, deleted: true, persisted: false, reason: 'env_not_bound' };
  }

  try {
    const params = new URLSearchParams({
      id: `eq.${normalizedId}`,
      tenant_id: `eq.${normalizedTenant}`,
    });
    const res = await fetch(`${bound.baseUrl}/rest/v1/webhook_endpoints?${params.toString()}`, {
      method: 'DELETE',
      headers: buildSupabaseHeaders(bound.apiKey, { Prefer: 'return=representation' }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return {
        ok: deletedLocal,
        deleted: deletedLocal,
        persisted: false,
        reason: 'http_error',
        error: sanitizeError(errText, bound.apiKey),
      };
    }
    const rows = (await res.json().catch(() => [])) as unknown;
    const deletedRemote = Array.isArray(rows) && rows.length > 0;
    const deleted = deletedLocal || deletedRemote;
    return {
      ok: deleted,
      deleted,
      persisted: true,
      ...(deleted ? {} : { reason: 'not_found' as const, error: 'Webhook endpoint not found.' }),
    };
  } catch (err) {
    return {
      ok: deletedLocal,
      deleted: deletedLocal,
      persisted: false,
      reason: 'network_error',
      error: sanitizeError(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function persistDeliveryLog(
  env: LedgerEnv | undefined,
  delivery: WebhookDeliveryRecord
): Promise<{ persisted: boolean; reason?: 'env_not_bound' | 'http_error' | 'network_error'; error?: string }> {
  const bound = getBoundEnv(env);
  if (!bound) return { persisted: false, reason: 'env_not_bound' };

  try {
    const res = await fetch(`${bound.baseUrl}/rest/v1/webhook_deliveries`, {
      method: 'POST',
      headers: buildSupabaseHeaders(bound.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(delivery),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return {
        persisted: false,
        reason: 'http_error',
        error: sanitizeError(errText, bound.apiKey),
      };
    }
    return { persisted: true };
  } catch (err) {
    return {
      persisted: false,
      reason: 'network_error',
      error: sanitizeError(err instanceof Error ? err.message : String(err), bound.apiKey),
    };
  }
}

/**
 * Delivers a signed `webhook.test` (or custom event) payload with SSRF re-validation,
 * HMAC-SHA256 `X-Sentinel-Signature-256`, per-attempt timeout, and bounded retries (max 2).
 */
export async function deliverWebhookTest(
  env: LedgerEnv | undefined,
  tenantId: string,
  endpointId: string,
  options: DeliverWebhookOptions = {}
): Promise<DeliverWebhookResult> {
  if (!isValidTenantUuid(tenantId) || !isValidTenantUuid(endpointId)) {
    return {
      ok: false,
      persisted: false,
      reason: 'invalid_input',
      error: 'tenantId and endpointId must be valid UUIDs.',
    };
  }

  const normalizedTenant = tenantId.trim().toLowerCase();
  const normalizedId = endpointId.trim().toLowerCase();
  const endpoint = inMemoryEndpoints.get(normalizedId);
  if (!endpoint || endpoint.tenant_id !== normalizedTenant) {
    return {
      ok: false,
      persisted: false,
      reason: 'not_found',
      error: 'Webhook endpoint not found for tenant.',
    };
  }

  const eventType = options.eventType?.trim() || 'webhook.test';
  const createdAt = new Date().toISOString();
  const deliveryId = crypto.randomUUID();
  const body = JSON.stringify({
    id: deliveryId,
    event: eventType,
    tenant_id: normalizedTenant,
    created_at: createdAt,
    data: options.payload ?? { test: true, message: 'Sentinel Gateway webhook verification' },
  });
  const payloadSha256 = await sha256Hex(body);
  const timestampSec = Math.floor(Date.now() / 1000);
  const signatureHeader = await signWebhookPayload(endpoint.signing_secret, timestampSec, body);

  const ssrfCheck = validateWebhookUrl(endpoint.url);
  if (!ssrfCheck.ok || !ssrfCheck.normalizedUrl) {
    const blockedRecord: WebhookDeliveryRecord = {
      id: deliveryId,
      tenant_id: normalizedTenant,
      endpoint_id: endpoint.id,
      event_type: eventType,
      payload_sha256: payloadSha256,
      signature_header: signatureHeader,
      attempt_count: 0,
      http_status: null,
      status: 'BLOCKED_SSRF',
      error_message: ssrfCheck.reason ?? 'Blocked webhook URL.',
      delivered_at: null,
      created_at: createdAt,
    };
    recordDeliveryInMemory(blockedRecord);
    const persist = await persistDeliveryLog(env, blockedRecord);
    return {
      ok: false,
      delivery: blockedRecord,
      persisted: persist.persisted,
      reason: 'ssrf_blocked',
      error: blockedRecord.error_message ?? 'Blocked webhook URL.',
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRetries = Math.min(
    MAX_RETRIES_CAP,
    Math.max(0, Math.trunc(options.maxRetries ?? MAX_RETRIES_CAP))
  );
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? Math.trunc(options.timeoutMs)
      : DEFAULT_TIMEOUT_MS;
  const retryDelayMs =
    typeof options.retryDelayMs === 'number' && options.retryDelayMs >= 0
      ? Math.trunc(options.retryDelayMs)
      : 50;

  let attempts = 0;
  let lastHttpStatus: number | null = null;
  let lastError: string | null = null;
  let deliveredAt: string | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    attempts = attempt + 1;
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        ssrfCheck.normalizedUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sentinel-Event': eventType,
            'X-Sentinel-Delivery-Id': deliveryId,
            'X-Sentinel-Timestamp': String(timestampSec),
            'X-Sentinel-Signature-256': signatureHeader,
          },
          body,
        },
        timeoutMs
      );
      lastHttpStatus = res.status;
      if (res.ok) {
        deliveredAt = new Date().toISOString();
        lastError = null;
        break;
      }
      lastError = `Webhook responded with HTTP ${res.status}`;
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastError = isAbort
        ? `Webhook timed out after ${timeoutMs}ms`
        : sanitizeError(err instanceof Error ? err.message : String(err), endpoint.signing_secret);
    }

    if (attempt < maxRetries) {
      await sleep(retryDelayMs * (attempt + 1));
    }
  }

  const delivered = deliveredAt !== null;
  const delivery: WebhookDeliveryRecord = {
    id: deliveryId,
    tenant_id: normalizedTenant,
    endpoint_id: endpoint.id,
    event_type: eventType,
    payload_sha256: payloadSha256,
    signature_header: signatureHeader,
    attempt_count: attempts,
    http_status: lastHttpStatus,
    status: delivered ? 'DELIVERED' : 'FAILED',
    error_message: delivered ? null : lastError,
    delivered_at: deliveredAt,
    created_at: createdAt,
  };
  recordDeliveryInMemory(delivery);
  const persist = await persistDeliveryLog(env, delivery);

  return {
    ok: delivered,
    delivery,
    persisted: persist.persisted,
    ...(delivered
      ? {}
      : {
          reason: 'delivery_failed' as const,
          error: lastError ?? 'Webhook delivery failed.',
        }),
    ...(persist.reason ? { ...(delivered ? { reason: persist.reason } : {}) } : {}),
  };
}

/**
 * Best-effort outbound webhook dispatch for domain events (e.g. `case.status_changed`, `inbound.audited`).
 * Uses HMAC-SHA256 `X-Sentinel-Signature-256`, SSRF guard, and a strict 4000ms per-delivery timeout.
 */
export async function triggerTenantWebhooks(
  env: LedgerEnv | undefined,
  tenantId: string | null | undefined,
  eventType: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<{ triggered: number; delivered: number; failed: number }> {
  if (!tenantId || !isValidTenantUuid(tenantId)) {
    return { triggered: 0, delivered: 0, failed: 0 };
  }
  const normalizedTenant = tenantId.trim().toLowerCase();
  const matching = Array.from(inMemoryEndpoints.values()).filter(
    (ep) =>
      ep.tenant_id === normalizedTenant &&
      ep.active &&
      (ep.events.length === 0 || ep.events.includes(eventType) || ep.events.includes('*'))
  );
  if (matching.length === 0) {
    return { triggered: 0, delivered: 0, failed: 0 };
  }

  let delivered = 0;
  let failed = 0;
  await Promise.allSettled(
    matching.map(async (ep) => {
      const res = await deliverWebhookTest(env, normalizedTenant, ep.id, {
        fetchImpl,
        eventType,
        payload,
        maxRetries: 0,
        timeoutMs: 4000,
      });
      if (res.ok) delivered++;
      else failed++;
    })
  );

  return { triggered: matching.length, delivered, failed };
}

