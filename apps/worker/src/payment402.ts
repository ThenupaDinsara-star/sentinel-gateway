import { constantTimeEqual } from './auth';

export interface Payment402Env {
  ENABLE_HTTP_402?: string;
  PAYMENT_HMAC_SECRET?: string;
  STRIPE_MPP_SECRET?: string;
  X402_VERIFIER_SECRET?: string;
}

export type PaymentProtocol = 'mpp' | 'x402';

export interface PaymentRequirement {
  amountMinor: number;
  currency: string;
  resource: string;
  realm?: string;
  ttlSeconds?: number;
}

export interface SignedPaymentTokenPayload {
  protocol: PaymentProtocol;
  nonce: string;
  amount_minor: number;
  currency: string;
  resource: string;
  exp: number;
}

export type PaymentGateResult =
  | {
      enabled: false;
      allowed: true;
      mode: 'disabled';
    }
  | {
      enabled: true;
      allowed: true;
      protocol: PaymentProtocol;
      nonce: string;
      receiptHeaderName: 'Payment-Receipt';
      receiptHeaderValue: string;
    }
  | {
      enabled: true;
      allowed: false;
      status: 402 | 503;
      code:
        | 'PAYMENT_CONFIG_MISSING'
        | 'PAYMENT_REQUIRED'
        | 'PAYMENT_INVALID'
        | 'PAYMENT_EXPIRED'
        | 'PAYMENT_UNDERPAID'
        | 'PAYMENT_RESOURCE_MISMATCH'
        | 'PAYMENT_NONCE_REPLAYED';
      error: string;
      headers: Record<string, string>;
    };

const MAX_NONCE_CACHE = 4096;
const DEFAULT_NONCE_TTL_MS = 15 * 60 * 1000;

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

function base64UrlToString(input: string): string | null {
  try {
    const rem = input.length % 4;
    if (rem === 1) return null;
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + (rem === 0 ? '' : '='.repeat(4 - rem));
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return bytesToHex(new Uint8Array(sig));
}

async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return bytesToHex(new Uint8Array(digest));
}

function generateNonce(): string {
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

/**
 * Bounded in-memory nonce replay guard for MPP and x402 payment credentials.
 */
export class NonceReplayGuard {
  private readonly used = new Map<string, number>();

  private prune(nowMs: number): void {
    for (const [nonce, expiresAt] of this.used) {
      if (expiresAt <= nowMs) {
        this.used.delete(nonce);
      }
    }
    while (this.used.size >= MAX_NONCE_CACHE) {
      const oldest = this.used.keys().next().value;
      if (oldest === undefined) break;
      this.used.delete(oldest);
    }
  }

  /**
   * Returns `true` if the nonce is fresh and records it; returns `false` on replay.
   */
  consume(nonce: string, ttlMs = DEFAULT_NONCE_TTL_MS, nowMs = Date.now()): boolean {
    const key = nonce.trim();
    if (!key || key.length > 256) return false;
    this.prune(nowMs);
    const existing = this.used.get(key);
    if (existing !== undefined && existing > nowMs) {
      return false;
    }
    this.used.set(key, nowMs + Math.max(1000, Math.trunc(ttlMs)));
    return true;
  }

  clear(): void {
    this.used.clear();
  }
}

export const defaultNonceReplayGuard = new NonceReplayGuard();

export function isHttp402Enabled(env: Payment402Env | undefined): boolean {
  return (env?.ENABLE_HTTP_402 ?? 'false').trim().toLowerCase() === 'true';
}

function getSecretForProtocol(
  env: Payment402Env | undefined,
  protocol: PaymentProtocol
): string | null {
  const specific =
    protocol === 'mpp' ? env?.STRIPE_MPP_SECRET?.trim() : env?.X402_VERIFIER_SECRET?.trim();
  if (specific) return specific;
  const shared = env?.PAYMENT_HMAC_SECRET?.trim();
  return shared || null;
}

function hasAnyLivePaymentSecret(env: Payment402Env | undefined): boolean {
  return Boolean(
    env?.PAYMENT_HMAC_SECRET?.trim() ||
      env?.STRIPE_MPP_SECRET?.trim() ||
      env?.X402_VERIFIER_SECRET?.trim()
  );
}

/**
 * Signs a payment token (`<base64url(payload)>.<hmac_sha256_hex>`) for MPP or x402 verification.
 */
export async function signPaymentToken(
  secret: string,
  payload: SignedPaymentTokenPayload
): Promise<string> {
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256Hex(secret, encoded);
  return `${encoded}.${sig}`;
}

export function buildPaymentChallengeHeaders(
  req: PaymentRequirement,
  nonce = generateNonce()
): Record<string, string> {
  const realm = (req.realm ?? 'sentinel-gateway').replace(/["\\\r\n]/g, '');
  const amount = String(Math.max(0, Math.trunc(req.amountMinor)));
  const currency = req.currency.toUpperCase();
  const x402Payload = {
    x402Version: 1,
    scheme: 'exact',
    resource: req.resource,
    amountMinor: Math.max(0, Math.trunc(req.amountMinor)),
    currency,
    nonce,
    expiresAt: Math.floor(Date.now() / 1000) + (req.ttlSeconds ?? 300),
  };
  const x402Encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(x402Payload)));

  return {
    'WWW-Authenticate': `Payment realm="${realm}", method="mpp", amount="${amount}", currency="${currency}", resource="${req.resource}", nonce="${nonce}"`,
    'PAYMENT-REQUIRED': x402Encoded,
  };
}

function readHeader(
  headers: Headers | Readonly<Record<string, string | undefined>>,
  name: string
): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/**
 * Evaluates the feature-flagged HTTP 402 paywall gate supporting Stripe MPP and x402.
 * - Default (`ENABLE_HTTP_402 !== 'true'`): disabled pass-through.
 * - Enabled with missing live verification secrets: fails closed with HTTP `503`.
 * - Enabled with valid credential: checks HMAC-SHA256, expiry, amount, currency, resource,
 *   and nonce replay protection, returning a signed `Payment-Receipt` header.
 */
export async function evaluatePayment402Gate(
  env: Payment402Env | undefined,
  headers: Headers | Readonly<Record<string, string | undefined>>,
  requirement: PaymentRequirement,
  options: { replayGuard?: NonceReplayGuard; nowMs?: number } = {}
): Promise<PaymentGateResult> {
  if (!isHttp402Enabled(env)) {
    return {
      enabled: false,
      allowed: true,
      mode: 'disabled',
    };
  }

  if (!hasAnyLivePaymentSecret(env)) {
    return {
      enabled: true,
      allowed: false,
      status: 503,
      code: 'PAYMENT_CONFIG_MISSING',
      error: 'HTTP 402 payment gate is enabled but live verification secrets are missing.',
      headers: {},
    };
  }

  const authHeader = readHeader(headers, 'authorization')?.trim();
  const x402Header = readHeader(headers, 'payment-signature')?.trim();

  let protocol: PaymentProtocol | null = null;
  let token = '';

  if (authHeader && /^Payment\s+/i.test(authHeader)) {
    protocol = 'mpp';
    token = authHeader.replace(/^Payment\s+/i, '').trim();
  } else if (x402Header) {
    protocol = 'x402';
    token = x402Header;
  }

  if (!protocol || !token) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_REQUIRED',
      error: 'Payment required via Stripe MPP (Authorization: Payment) or x402 (PAYMENT-SIGNATURE).',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  const secret = getSecretForProtocol(env, protocol);
  if (!secret) {
    return {
      enabled: true,
      allowed: false,
      status: 503,
      code: 'PAYMENT_CONFIG_MISSING',
      error: `Missing live verification secret for protocol: ${protocol}`,
      headers: {},
    };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_INVALID',
      error: 'Malformed payment credential token.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = await hmacSha256Hex(secret, encodedPayload);
  if (!constantTimeEqual(expectedSig, providedSig.toLowerCase())) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_INVALID',
      error: 'Invalid payment signature.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  const decodedText = base64UrlToString(encodedPayload);
  if (!decodedText) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_INVALID',
      error: 'Payment payload decoding failed.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  let payload: SignedPaymentTokenPayload;
  try {
    payload = JSON.parse(decodedText) as SignedPaymentTokenPayload;
  } catch {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_INVALID',
      error: 'Payment payload is not valid JSON.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  if (payload.protocol !== protocol || typeof payload.nonce !== 'string' || !payload.nonce.trim()) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_INVALID',
      error: 'Payment token protocol or nonce is invalid.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_EXPIRED',
      error: 'Payment token has expired.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  if (
    typeof payload.amount_minor !== 'number' ||
    !Number.isFinite(payload.amount_minor) ||
    payload.amount_minor < requirement.amountMinor ||
    (payload.currency || '').toUpperCase() !== requirement.currency.toUpperCase()
  ) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_UNDERPAID',
      error: 'Payment amount or currency does not satisfy requirement.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  if (payload.resource !== requirement.resource) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_RESOURCE_MISMATCH',
      error: 'Payment token resource does not match requested resource.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  const guard = options.replayGuard ?? defaultNonceReplayGuard;
  const ttlMs = Math.max(1000, (payload.exp - nowSec) * 1000);
  if (!guard.consume(payload.nonce, ttlMs, nowMs)) {
    return {
      enabled: true,
      allowed: false,
      status: 402,
      code: 'PAYMENT_NONCE_REPLAYED',
      error: 'Payment nonce has already been consumed.',
      headers: buildPaymentChallengeHeaders(requirement),
    };
  }

  const receiptHash = await sha256Hex(`${protocol}:${payload.nonce}:${payload.resource}:${nowSec}`);
  const receiptHeaderValue = `protocol=${protocol};nonce=${payload.nonce};receipt=sha256:${receiptHash}`;

  return {
    enabled: true,
    allowed: true,
    protocol,
    nonce: payload.nonce,
    receiptHeaderName: 'Payment-Receipt',
    receiptHeaderValue,
  };
}
