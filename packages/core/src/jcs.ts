// RFC 8785 JSON Canonicalization Scheme (JCS) — pure TypeScript, zero deps, Web Crypto only.

const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB guard

export interface JcsOptions {
  maxDepth?: number;
  maxBytes?: number;
}

/**
 * UTF-16 code unit string comparison as required by RFC 8785 §3.2.3.
 */
export function compareUtf16CodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = a.charCodeAt(i) - b.charCodeAt(i);
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

function serializeJcsValue(value: unknown, depth: number, maxDepth: number): string {
  if (depth > maxDepth) {
    throw new RangeError(`JCS depth limit exceeded (${maxDepth})`);
  }

  if (value === null || value === undefined) {
    return 'null';
  }

  const t = typeof value;
  if (t === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (t === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) {
      throw new TypeError(`JCS forbids non-finite number: ${String(n)}`);
    }
    if (Object.is(n, -0)) {
      return '0';
    }
    // ES2015+ Number.prototype.toString() matches ECMAScript/RFC 8785 §3.2.2.3 serialization.
    return JSON.stringify(n);
  }

  if (t === 'string') {
    return JSON.stringify(value);
  }

  if (t === 'bigint') {
    throw new TypeError('JCS forbids bigint values');
  }

  if (Array.isArray(value)) {
    const parts: string[] = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const elem = value[i];
      if (elem === undefined || typeof elem === 'function' || typeof elem === 'symbol') {
        parts[i] = 'null';
      } else {
        parts[i] = serializeJcsValue(elem, depth + 1, maxDepth);
      }
    }
    return '[' + parts.join(',') + ']';
  }

  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toJSON === 'function') {
      return serializeJcsValue(obj.toJSON(), depth, maxDepth);
    }
    const keys = Object.keys(obj)
      .filter((k) => {
        const v = obj[k];
        return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
      })
      .sort(compareUtf16CodeUnits);

    const pairs: string[] = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      pairs.push(JSON.stringify(k) + ':' + serializeJcsValue(obj[k], depth + 1, maxDepth));
    }
    return '{' + pairs.join(',') + '}';
  }

  throw new TypeError(`JCS unsupported type: ${t}`);
}

/**
 * Serializes any JSON-compatible value per RFC 8785 JCS.
 */
export function canonicalizeJcs(value: unknown, options: JcsOptions = {}): string {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const serialized = serializeJcsValue(value, 0, maxDepth);
  if (serialized.length * 3 > maxBytes) {
    const byteLen = new TextEncoder().encode(serialized).byteLength;
    if (byteLen > maxBytes) {
      throw new RangeError(`JCS output exceeds maxBytes (${byteLen} > ${maxBytes})`);
    }
  }
  return serialized;
}

export function jcsBytes(value: unknown, options?: JcsOptions): Uint8Array {
  return new TextEncoder().encode(canonicalizeJcs(value, options));
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new TypeError('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto subtle API is unavailable');
  }
  const buf = new ArrayBuffer(data.byteLength);
  new Uint8Array(buf).set(data);
  const digest = await subtle.digest('SHA-256', buf);
  return new Uint8Array(digest);
}

export async function sha256HexBytes(data: Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(data));
}

export async function jcsSha256Hex(value: unknown, options?: JcsOptions): Promise<string> {
  return sha256HexBytes(jcsBytes(value, options));
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left.length !== right.length || left.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}
