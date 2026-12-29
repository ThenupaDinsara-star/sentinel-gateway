import { sha256HexString } from './httpSecurity';

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function fromBase64(b64: string): Uint8Array {
  const std = b64.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (std.length % 4)) % 4;
  const bin = atob(std + '='.repeat(pad));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function generateOpaqueToken(prefix: 'sg_sess_' | 'sg_live_' | 'sg_tok_' | 'whsec_'): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const b64url = toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${prefix}${b64url}`;
}

async function applyAuthPepper(password: string, pepper?: string): Promise<Uint8Array> {
  const secret = pepper?.trim();
  if (!secret) {
    return new TextEncoder().encode(password);
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(password));
  return new Uint8Array(mac);
}

export async function hashPassword(
  password: string,
  configuredIters?: string | number,
  authPepper?: string
): Promise<{
  hash: string;
  salt: string;
}> {
  const iters = Math.min(Math.max(10000, Number(configuredIters || '100000') || 100000), 100000);
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltB64 = toBase64(saltBytes);
  const peppered = await applyAuthPepper(password, authPepper);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    peppered,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iters },
    keyMaterial,
    256
  );
  const hashB64 = toBase64(new Uint8Array(bits));
  return {
    salt: saltB64,
    hash: `pbkdf2_sha256$${iters}$${saltB64}$${hashB64}`,
  };
}

export async function verifyPassword(
  password: string,
  stored: string,
  authPepper?: string
): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iters = Math.min(Math.max(1, Number(parts[1]) || 0), 100000);
  const saltBytes = fromBase64(parts[2]);
  const expectedBytes = fromBase64(parts[3]);
  const peppered = await applyAuthPepper(password, authPepper);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    peppered,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iters },
    keyMaterial,
    expectedBytes.length * 8
  );
  return constantTimeEqualBytes(new Uint8Array(bits), expectedBytes);
}

// RFC 6238 TOTP (Base32 + HMAC-SHA1)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLength = 20): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function decodeBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function buildOtpAuthUri(email: string, secret: string, issuer = 'Sentinel Gateway'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export async function generateTotpCode(secretBase32: string, stepOffset = 0, nowMs = Date.now()): Promise<string> {
  const keyBytes = decodeBase32(secretBase32);
  const counter = Math.floor(nowMs / 1000 / 30) + stepOffset;
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(0, Math.floor(counter / 0x100000000));
  view.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
  const offset = sig[sig.length - 1] & 0x0f;
  const code =
    (((sig[offset] & 0x7f) << 24) |
      ((sig[offset + 1] & 0xff) << 16) |
      ((sig[offset + 2] & 0xff) << 8) |
      (sig[offset + 3] & 0xff)) %
    1000000;
  return String(code).padStart(6, '0');
}

export async function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now()): Promise<boolean> {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = await generateTotpCode(secretBase32, offset, nowMs);
    if (constantTimeEqualBytes(new TextEncoder().encode(expected), new TextEncoder().encode(clean))) {
      return true;
    }
  }
  return false;
}

async function deriveTotpAesKey(rawKey: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawKey));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptTotpSecret(secret: string, encKey?: string): Promise<string> {
  const keyMaterial = encKey?.trim() || 'sentinel-totp-sandbox-key-only';
  const aesKey = await deriveTotpAesKey(keyMaterial);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new TextEncoder().encode(secret))
  );
  return `v1:${toBase64(iv)}:${toBase64(ct)}`;
}

export async function decryptTotpSecret(stored: string, encKey?: string): Promise<string> {
  const [ver, ivB64, ctB64] = stored.split(':');
  if (ver !== 'v1' || !ivB64 || !ctB64) throw new Error('TOTP_SECRET_CORRUPT');
  const keyMaterial = encKey?.trim() || 'sentinel-totp-sandbox-key-only';
  const aesKey = await deriveTotpAesKey(keyMaterial);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivB64) },
    aesKey,
    fromBase64(ctB64)
  );
  return new TextDecoder().decode(pt);
}

export async function signHmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyStandardWebhookSignature(params: {
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  rawBody: string;
  secret: string;
  format?: string;
  nowSec?: number;
}): Promise<boolean> {
  const ts = Number(params.webhookTimestamp);
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
    return false;
  }
  const keyBytes =
    params.format === 'legacy'
      ? new TextEncoder().encode(params.secret)
      : fromBase64(params.secret.startsWith('whsec_') ? params.secret.slice(6) : params.secret);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signedPayload = `${params.webhookId}.${params.webhookTimestamp}.${params.rawBody}`;
  const expectedBytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload))
  );
  const candidates = params.webhookSignature.split(' ').map((s) => s.trim()).filter(Boolean);
  for (const cand of candidates) {
    const [ver, sigB64] = cand.split(',');
    if (ver === 'v1' && sigB64) {
      try {
        if (constantTimeEqualBytes(fromBase64(sigB64), expectedBytes)) return true;
      } catch {
        // ignore invalid base64
      }
    }
  }
  return false;
}

export { sha256HexString };
