import { constantTimeEqualHex } from '../../../packages/core/src/jcs';

const STANDARD = 'NIST FIPS 204';
const ALGORITHM = 'ML-DSA-65';
const MODE = 'hybrid-merkle-attestation';
const TEST_FALLBACK_SECRET = 'sentinel-pqc-vitest-fallback-only';

export interface PqcAttestation {
  standard: typeof STANDARD;
  algorithm: typeof ALGORITHM;
  mode: typeof MODE;
  subjectType: 'mandateHash' | 'merkleRoot';
  subject: string;
  publicKey: JsonWebKey | Record<string, string>;
  signature: string;
  hmacAlgorithm: 'HMAC-SHA-256';
  hmacSha256: string;
  implementation: 'native-webcrypto' | 'test-fallback';
}

export class PqcError extends Error {
  constructor(
    message: string,
    readonly code: 'PQC_INPUT_INVALID' | 'PQC_UNAVAILABLE' | 'PQC_ATTESTATION_INVALID'
  ) {
    super(message);
    this.name = 'PqcError';
  }
}

let ephemeralHmacKey: CryptoKey | undefined;
let configuredHmacKey: { secret: string; key: CryptoKey } | undefined;

export function resetPqcStateForTests(): void {
  ephemeralHmacKey = undefined;
  configuredHmacKey = undefined;
}

function isVitestRuntime(): boolean {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
    navigator?: { userAgent?: string };
  };
  return runtime.process?.env?.VITEST === 'true' && !runtime.navigator?.userAgent?.includes('Cloudflare-Workers');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return null;
  try {
    const standard = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(standard + '='.repeat((4 - (standard.length % 4)) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function getAttestationMessage(subjectType: PqcAttestation['subjectType'], subject: string): string {
  return JSON.stringify({
    standard: STANDARD,
    algorithm: ALGORITHM,
    mode: MODE,
    subjectType,
    subject,
  });
}

async function getHmacKey(secret?: string): Promise<CryptoKey> {
  if (secret?.trim()) {
    if (configuredHmacKey?.secret === secret) return configuredHmacKey.key;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify']
    );
    configuredHmacKey = { secret, key };
    return key;
  }
  if (!ephemeralHmacKey) {
    ephemeralHmacKey = await crypto.subtle.generateKey(
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign', 'verify']
    );
  }
  return ephemeralHmacKey;
}

async function signHmac(message: string, secret?: string): Promise<string> {
  const key = isVitestRuntime() && !secret
    ? await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(TEST_FALLBACK_SECRET),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      )
    : await getHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function verifyHmac(message: string, signature: string, secret?: string): Promise<boolean> {
  const expected = await signHmac(message, secret);
  return constantTimeEqualHex(expected, signature);
}

function normalizeSubject(input: unknown): {
  subjectType: PqcAttestation['subjectType'];
  subject: string;
} {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new PqcError('Provide exactly one mandateHash or merkleRoot.', 'PQC_INPUT_INVALID');
  }
  const body = input as Record<string, unknown>;
  const hasMandateHash = typeof body.mandateHash === 'string' && body.mandateHash.trim().length > 0;
  const hasMerkleRoot = typeof body.merkleRoot === 'string' && body.merkleRoot.trim().length > 0;
  if (hasMandateHash === hasMerkleRoot) {
    throw new PqcError('Provide exactly one mandateHash or merkleRoot.', 'PQC_INPUT_INVALID');
  }
  const subjectType = hasMandateHash ? 'mandateHash' : 'merkleRoot';
  const subject = String(hasMandateHash ? body.mandateHash : body.merkleRoot).trim();
  if (subject.length > 4096) {
    throw new PqcError('Attestation subject exceeds the maximum length.', 'PQC_INPUT_INVALID');
  }
  return { subjectType, subject };
}

async function testFallbackSign(message: string): Promise<{ publicKey: Record<string, string>; signature: string }> {
  const secret = new TextEncoder().encode(TEST_FALLBACK_SECRET);
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
  return {
    publicKey: {
      kty: 'AKP',
      alg: ALGORITHM,
      use: 'sig',
      x: toBase64Url(new TextEncoder().encode('test-only-not-a-real-ML-DSA-public-key')),
    },
    signature: toBase64Url(signature),
  };
}

export async function createPqcAttestation(
  input: unknown,
  hmacSecret?: string
): Promise<PqcAttestation> {
  const { subjectType, subject } = normalizeSubject(input);
  const message = getAttestationMessage(subjectType, subject);
  let publicKey: JsonWebKey | Record<string, string>;
  let signature: string;
  let implementation: PqcAttestation['implementation'];

  try {
    const keyPair = (await crypto.subtle.generateKey(
      'ML-DSA-65',
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;
    const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const signed = await crypto.subtle.sign(
      'ML-DSA-65',
      keyPair.privateKey,
      new TextEncoder().encode(message)
    );
    publicKey = publicJwk;
    signature = toBase64Url(new Uint8Array(signed));
    implementation = 'native-webcrypto';
  } catch (error) {
    if (!isVitestRuntime()) {
      throw new PqcError(
        error instanceof Error ? `Native ML-DSA-65 is unavailable: ${error.message}` : 'Native ML-DSA-65 is unavailable.',
        'PQC_UNAVAILABLE'
      );
    }
    const fallback = await testFallbackSign(message);
    publicKey = fallback.publicKey;
    signature = fallback.signature;
    implementation = 'test-fallback';
  }

  return {
    standard: STANDARD,
    algorithm: ALGORITHM,
    mode: MODE,
    subjectType,
    subject,
    publicKey,
    signature,
    hmacAlgorithm: 'HMAC-SHA-256',
    hmacSha256: await signHmac(message, hmacSecret),
    implementation,
  };
}

export async function verifyPqcAttestation(
  input: unknown,
  hmacSecret?: string
): Promise<boolean> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return false;
  const attestation = input as Partial<PqcAttestation>;
  if (
    attestation.standard !== STANDARD ||
    attestation.algorithm !== ALGORITHM ||
    attestation.mode !== MODE ||
    (attestation.subjectType !== 'mandateHash' && attestation.subjectType !== 'merkleRoot') ||
    typeof attestation.subject !== 'string' ||
    typeof attestation.signature !== 'string' ||
    typeof attestation.hmacSha256 !== 'string' ||
    attestation.hmacAlgorithm !== 'HMAC-SHA-256' ||
    attestation.publicKey === null ||
    typeof attestation.publicKey !== 'object'
  ) {
    return false;
  }

  const message = getAttestationMessage(attestation.subjectType, attestation.subject);
  if (hmacSecret?.trim() || attestation.implementation === 'test-fallback') {
    if (!(await verifyHmac(message, attestation.hmacSha256, hmacSecret))) return false;
  }
  const signature = fromBase64Url(attestation.signature);
  if (!signature) return false;

  if (attestation.implementation === 'test-fallback' && isVitestRuntime()) {
    const fallback = await testFallbackSign(message);
    return (
      attestation.publicKey.x === fallback.publicKey.x &&
      constantTimeEqualHex(
        Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join(''),
        Array.from(fromBase64Url(fallback.signature) ?? [], (byte) => byte.toString(16).padStart(2, '0')).join('')
      )
    );
  }
  if (attestation.implementation !== 'native-webcrypto') return false;

  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      attestation.publicKey as JsonWebKey,
      'ML-DSA-65',
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      'ML-DSA-65',
      publicKey,
      copyToArrayBuffer(signature),
      new TextEncoder().encode(message)
    );
  } catch {
    return false;
  }
}
