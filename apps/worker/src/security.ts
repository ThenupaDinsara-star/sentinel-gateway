export type JsonLimitViolationCode =
  | 'MAX_DEPTH_EXCEEDED'
  | 'MAX_KEYS_EXCEEDED'
  | 'MAX_BYTES_EXCEEDED'
  | 'CIRCULAR_REFERENCE'
  | 'UNSERIALIZABLE';

export const DEFAULT_CSP = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "font-src 'self' data:",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': DEFAULT_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
});

export interface HeaderWriterContext {
  header(name: string, value: string): void;
}

/**
 * Applies Sentinel Gateway baseline HTTP security headers onto a Hono Context
 * (or any minimal context implementing `header(name, value)`).
 */
export function applySecurityHeaders(
  c: HeaderWriterContext,
  overrides?: Readonly<Record<string, string>>
): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    c.header(name, value);
  }
  if (overrides) {
    for (const [name, value] of Object.entries(overrides)) {
      c.header(name, value);
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  key: string;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterMs: number;
}

interface RateLimitBucket {
  timestamps: number[];
  windowMs: number;
  expiresAt: number;
}

const DEFAULT_MAX_RATE_LIMIT_KEYS = 10_000;
const rateLimitBuckets = new Map<string, RateLimitBucket>();

function pruneRateLimitBuckets(nowMs: number, maxKeys: number): void {
  if (rateLimitBuckets.size === 0) return;

  for (const [bucketKey, bucket] of rateLimitBuckets) {
    if (bucket.expiresAt <= nowMs) {
      rateLimitBuckets.delete(bucketKey);
    }
  }

  while (rateLimitBuckets.size >= maxKeys) {
    const oldestKey = rateLimitBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimitBuckets.delete(oldestKey);
  }
}

/**
 * Bounded in-memory sliding-window rate limiter.
 * Evicts expired keys and caps total tracked keys to protect Worker memory.
 */
export function checkRateLimit(
  key: string,
  limit = 60,
  windowMs = 60_000,
  nowMs = Date.now(),
  maxKeys = DEFAULT_MAX_RATE_LIMIT_KEYS
): RateLimitResult {
  const normalizedKey = (key || 'unknown').trim().slice(0, 256) || 'unknown';
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 1;
  const safeWindowMs = Number.isFinite(windowMs) && windowMs > 0 ? Math.trunc(windowMs) : 60_000;
  const safeMaxKeys = Number.isFinite(maxKeys) && maxKeys > 0 ? Math.trunc(maxKeys) : DEFAULT_MAX_RATE_LIMIT_KEYS;
  const windowStart = nowMs - safeWindowMs;

  let bucket = rateLimitBuckets.get(normalizedKey);
  if (!bucket) {
    if (rateLimitBuckets.size >= safeMaxKeys) {
      pruneRateLimitBuckets(nowMs, safeMaxKeys);
    }
    bucket = {
      timestamps: [],
      windowMs: safeWindowMs,
      expiresAt: nowMs + safeWindowMs,
    };
  } else {
    // Refresh insertion order for FIFO/LRU-style eviction.
    rateLimitBuckets.delete(normalizedKey);
    bucket.windowMs = safeWindowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);
  }

  if (bucket.timestamps.length >= safeLimit) {
    const oldestInWindow = bucket.timestamps[0] ?? nowMs;
    const resetAt = oldestInWindow + safeWindowMs;
    bucket.expiresAt = resetAt;
    rateLimitBuckets.set(normalizedKey, bucket);
    return {
      allowed: false,
      key: normalizedKey,
      limit: safeLimit,
      remaining: 0,
      resetAt,
      retryAfterMs: Math.max(0, resetAt - nowMs),
    };
  }

  bucket.timestamps.push(nowMs);
  const oldestInWindow = bucket.timestamps[0] ?? nowMs;
  const resetAt = oldestInWindow + safeWindowMs;
  bucket.expiresAt = nowMs + safeWindowMs;
  rateLimitBuckets.set(normalizedKey, bucket);

  return {
    allowed: true,
    key: normalizedKey,
    limit: safeLimit,
    remaining: Math.max(0, safeLimit - bucket.timestamps.length),
    resetAt,
    retryAfterMs: 0,
  };
}

/**
 * Clears the in-memory rate limit store (primarily for unit tests).
 */
export function resetRateLimitStore(): void {
  rateLimitBuckets.clear();
}

/**
 * Returns the current number of tracked keys in the in-memory rate limiter.
 */
export function getRateLimitStoreSize(): number {
  return rateLimitBuckets.size;
}

/**
 * Best-effort client IP extractor compatible with Cloudflare Workers and standard Fetch headers.
 */
export function getClientIp(headers: Headers | Readonly<Record<string, string | undefined>>): string {
  const read = (name: string): string | undefined => {
    if (headers instanceof Headers) {
      return headers.get(name) ?? undefined;
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const cfIp = read('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const forwarded = read('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;

  return read('x-real-ip')?.trim() || 'unknown';
}

export interface IdempotencyRecord<T = unknown> {
  value: T;
  createdAt: number;
  expiresAt: number;
}

export interface IdempotencyStoreOptions {
  defaultTtlMs?: number;
  maxSize?: number;
}

const DEFAULT_IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;
const DEFAULT_IDEMPOTENCY_MAX_SIZE = 2048;

/**
 * Bounded TTL-evicting in-memory store for `Idempotency-Key` responses.
 */
export class IdempotencyStore<T = unknown> {
  private readonly entries = new Map<string, IdempotencyRecord<T>>();
  private readonly defaultTtlMs: number;
  private readonly maxSize: number;

  constructor(options: IdempotencyStoreOptions = {}) {
    this.defaultTtlMs =
      typeof options.defaultTtlMs === 'number' &&
      Number.isFinite(options.defaultTtlMs) &&
      options.defaultTtlMs > 0
        ? Math.trunc(options.defaultTtlMs)
        : DEFAULT_IDEMPOTENCY_TTL_MS;
    this.maxSize =
      typeof options.maxSize === 'number' &&
      Number.isFinite(options.maxSize) &&
      options.maxSize > 0
        ? Math.trunc(options.maxSize)
        : DEFAULT_IDEMPOTENCY_MAX_SIZE;
  }

  get size(): number {
    return this.entries.size;
  }

  private prune(nowMs: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= nowMs) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size >= this.maxSize) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const normalized = key.trim();
    if (!normalized) return undefined;
    const entry = this.entries.get(normalized);
    if (!entry) return undefined;
    if (entry.expiresAt <= nowMs) {
      this.entries.delete(normalized);
      return undefined;
    }
    return entry.value;
  }

  has(key: string, nowMs = Date.now()): boolean {
    return this.get(key, nowMs) !== undefined;
  }

  set(key: string, value: T, ttlMs?: number, nowMs = Date.now()): boolean {
    const normalized = key.trim();
    if (!normalized || normalized.length > 256) return false;
    const effectiveTtl =
      typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0
        ? Math.trunc(ttlMs)
        : this.defaultTtlMs;

    if (this.entries.has(normalized)) {
      this.entries.delete(normalized);
    } else if (this.entries.size >= this.maxSize) {
      this.prune(nowMs);
    }

    this.entries.set(normalized, {
      value,
      createdAt: nowMs,
      expiresAt: nowMs + effectiveTtl,
    });
    return true;
  }

  delete(key: string): boolean {
    return this.entries.delete(key.trim());
  }

  clear(): void {
    this.entries.clear();
  }
}

export function buildScopedIdempotencyKey(tenantId: string | undefined, key: string): string {
  const scope = tenantId?.trim() || 'anon';
  return `${scope}:${key.trim()}`;
}

export const defaultIdempotencyStore = new IdempotencyStore<unknown>();

/**
 * Generates a unique request correlation ID using Web Crypto.
 */
export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `req_${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `req_${hex}`;
}

export interface ServerTimingEntry {
  name: string;
  durationMs: number;
  description?: string;
}

function sanitizeTimingToken(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : 'stage';
}

/**
 * Accumulates stage timings and serializes them into a W3C `Server-Timing` header.
 */
export class ServerTiming {
  private readonly entries: ServerTimingEntry[] = [];

  mark(name: string, durationMs: number, description?: string): void {
    const safeName = sanitizeTimingToken(name);
    const safeDuration =
      typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
        ? durationMs
        : 0;
    const entry: ServerTimingEntry = {
      name: safeName,
      durationMs: Math.round(safeDuration * 1000) / 1000,
    };
    if (description) {
      entry.description = description.replace(/["\\\r\n]/g, '').trim().slice(0, 100);
    }
    this.entries.push(entry);
  }

  start(name: string, description?: string): () => number {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return () => {
      const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(0, endedAt - startedAt);
      this.mark(name, elapsed, description);
      return elapsed;
    };
  }

  getEntries(): ReadonlyArray<ServerTimingEntry> {
    return this.entries.slice();
  }

  toHeader(): string {
    return this.entries
      .map((entry) => {
        const dur = entry.durationMs.toFixed(3);
        if (entry.description) {
          return `${entry.name};desc="${entry.description}";dur=${dur}`;
        }
        return `${entry.name};dur=${dur}`;
      })
      .join(', ');
  }
}

export class JsonRequestLimitError extends RangeError {
  readonly code: JsonLimitViolationCode | 'INVALID_JSON';
  readonly httpStatus: 400 | 413;
  readonly bytes: number;

  constructor(
    code: JsonLimitViolationCode | 'INVALID_JSON',
    message: string,
    httpStatus: 400 | 413,
    bytes: number
  ) {
    super(message);
    this.name = 'JsonRequestLimitError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.bytes = bytes;
  }
}

const DEFAULT_REQ_MAX_BYTES = 256 * 1024;
const DEFAULT_REQ_MAX_DEPTH = 32;
const DEFAULT_REQ_MAX_KEYS = 2000;

function checkJsonLimitsIterative(
  root: unknown,
  maxBytes: number,
  maxDepth: number,
  maxKeys: number,
  knownByteLength?: number
): void {
  let maxSeenDepth = 0;
  let totalKeys = 0;
  const ancestors = new Set<object>();

  type Frame =
    | { kind: 'enter'; value: object; depth: number }
    | { kind: 'exit'; value: object };

  if (root !== null && typeof root === 'object') {
    const stack: Frame[] = [{ kind: 'enter', value: root, depth: 1 }];
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.kind === 'exit') {
        ancestors.delete(frame.value);
        continue;
      }

      const { value, depth } = frame;
      if (ancestors.has(value)) {
        throw new JsonRequestLimitError(
          'CIRCULAR_REFERENCE',
          'Circular reference detected in JSON payload.',
          400,
          knownByteLength ?? 0
        );
      }
      if (depth > maxSeenDepth) maxSeenDepth = depth;
      if (depth > maxDepth) {
        throw new JsonRequestLimitError(
          'MAX_DEPTH_EXCEEDED',
          `JSON nesting depth ${depth} exceeds maxDepth ${maxDepth}.`,
          400,
          knownByteLength ?? 0
        );
      }

      ancestors.add(value);
      stack.push({ kind: 'exit', value });

      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) {
          totalKeys += 1;
          if (totalKeys > maxKeys) {
            throw new JsonRequestLimitError(
              'MAX_KEYS_EXCEEDED',
              `JSON entry count exceeds maxKeys ${maxKeys}.`,
              400,
              knownByteLength ?? 0
            );
          }
          const child = value[i];
          if (child !== null && typeof child === 'object') {
            stack.push({ kind: 'enter', value: child, depth: depth + 1 });
          }
        }
      } else {
        const keys = Object.keys(value as Record<string, unknown>);
        for (let i = keys.length - 1; i >= 0; i--) {
          totalKeys += 1;
          if (totalKeys > maxKeys) {
            throw new JsonRequestLimitError(
              'MAX_KEYS_EXCEEDED',
              `JSON entry count exceeds maxKeys ${maxKeys}.`,
              400,
              knownByteLength ?? 0
            );
          }
          const child = (value as Record<string, unknown>)[keys[i]];
          if (child !== null && typeof child === 'object') {
            stack.push({ kind: 'enter', value: child, depth: depth + 1 });
          }
        }
      }
    }
  }

  let byteLength = knownByteLength;
  if (byteLength === undefined) {
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(root);
    } catch {
      throw new JsonRequestLimitError('UNSERIALIZABLE', 'JSON payload could not be serialized.', 400, 0);
    }
    if (serialized === undefined) {
      throw new JsonRequestLimitError('UNSERIALIZABLE', 'JSON payload serialized to undefined.', 400, 0);
    }
    byteLength = new TextEncoder().encode(serialized).byteLength;
  }

  if (byteLength > maxBytes) {
    throw new JsonRequestLimitError(
      'MAX_BYTES_EXCEEDED',
      `JSON request size ${byteLength} bytes exceeds maxBytes ${maxBytes}.`,
      413,
      byteLength
    );
  }
}

/**
 * Validates raw JSON string (byte limit enforced before `JSON.parse`) or parsed object
 * against byte-size, nesting-depth, circular-reference, and key-count limits.
 * Returns the parsed value.
 */
export function assertJsonRequestLimits(
  raw: string | unknown,
  maxBytes = DEFAULT_REQ_MAX_BYTES,
  maxDepth = DEFAULT_REQ_MAX_DEPTH,
  maxKeys = DEFAULT_REQ_MAX_KEYS
): unknown {
  const safeMaxBytes = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.trunc(maxBytes) : DEFAULT_REQ_MAX_BYTES;
  const safeMaxDepth = Number.isFinite(maxDepth) && maxDepth > 0 ? Math.trunc(maxDepth) : DEFAULT_REQ_MAX_DEPTH;
  const safeMaxKeys = Number.isFinite(maxKeys) && maxKeys > 0 ? Math.trunc(maxKeys) : DEFAULT_REQ_MAX_KEYS;

  if (typeof raw === 'string') {
    const byteLength = new TextEncoder().encode(raw).byteLength;
    if (byteLength > safeMaxBytes) {
      throw new JsonRequestLimitError(
        'MAX_BYTES_EXCEEDED',
        `JSON request size ${byteLength} bytes exceeds maxBytes ${safeMaxBytes}.`,
        413,
        byteLength
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new JsonRequestLimitError('INVALID_JSON', 'Malformed JSON payload.', 400, byteLength);
    }

    checkJsonLimitsIterative(parsed, safeMaxBytes, safeMaxDepth, safeMaxKeys, byteLength);
    return parsed;
  }

  checkJsonLimitsIterative(raw, safeMaxBytes, safeMaxDepth, safeMaxKeys);
  return raw;
}
