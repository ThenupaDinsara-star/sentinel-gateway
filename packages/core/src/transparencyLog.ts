// RFC 6962-style domain-separated Merkle Transparency Log (pure TypeScript, zero deps, Web Crypto only).

import {
  bytesToHex,
  canonicalizeJcs,
  constantTimeEqualHex,
  hexToBytes,
  jcsBytes,
  jcsSha256Hex,
  sha256Bytes,
} from './jcs';

const LEAF_PREFIX = 0x00;
const NODE_PREFIX = 0x01;

export interface MerkleTreeResult {
  treeSize: number;
  rootHash: string;
  leafHashes: string[];
  layers: string[][];
}

export interface InclusionProof {
  schema: 'rfc6962-inclusion/v1';
  leafIndex: number;
  treeSize: number;
  leafHash: string;
  rootHash: string;
  auditPath: string[];
}

export interface ConsistencyProof {
  schema: 'rfc6962-consistency/v1';
  firstSize: number;
  firstRoot: string;
  secondSize: number;
  secondRoot: string;
  consistencyPath: string[];
}

export type CheckpointSignatureScheme = 'ed25519' | 'unsigned-checkpoint-sha256';

export interface MerkleCheckpointPayload {
  schema: 'sentinel-merkle-checkpoint/v1';
  treeSize: number;
  rootHash: string;
  timestamp: string;
  keyId?: string;
}

export interface MerkleCheckpoint {
  schema: 'sentinel-merkle-checkpoint/v1';
  treeSize: number;
  rootHash: string;
  timestamp: string;
  keyId?: string;
  checkpointHash: string;
  signatureScheme: CheckpointSignatureScheme;
  signature: string | null;
}

export interface CreateCheckpointOptions {
  timestamp?: string;
  privateKeyJwk?: JsonWebKey;
  keyId?: string;
}

export interface CheckpointVerificationResult {
  valid: boolean;
  signatureScheme: CheckpointSignatureScheme;
  verifiedSignature: boolean;
  checkpointHashMatches: boolean;
  reason: string;
}

/**
 * Largest power of two strictly less than `n` (for `n >= 2`).
 * Uses multiplication to avoid 32-bit bitwise signed overflow.
 */
export function largestPowerOf2LessThan(n: number): number {
  if (!Number.isInteger(n) || n < 2) {
    throw new RangeError(`largestPowerOf2LessThan requires an integer >= 2, got ${String(n)}`);
  }
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

function isPowerOfTwo(n: number): boolean {
  if (!Number.isInteger(n) || n < 1) return false;
  let k = 1;
  while (k < n) k *= 2;
  return k === n;
}

function concatBytes(prefix: number, a: Uint8Array, b?: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + a.byteLength + (b ? b.byteLength : 0));
  out[0] = prefix;
  out.set(a, 1);
  if (b) out.set(b, 1 + a.byteLength);
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof globalThis.btoa !== 'function') {
    throw new Error('Base64 encoder (btoa) is unavailable in this runtime');
  }
  return globalThis.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  if (typeof globalThis.atob !== 'function') {
    throw new Error('Base64 decoder (atob) is unavailable in this runtime');
  }
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (b64.length % 4)) % 4;
  const binary = globalThis.atob(b64 + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

function isValidHex64(value: string): boolean {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

/**
 * Domain-separated RFC 6962 leaf hash: SHA-256(0x00 || JCS(leafPayload)).
 */
export async function hashLeafBytes(leafPayload: unknown): Promise<Uint8Array> {
  return sha256Bytes(concatBytes(LEAF_PREFIX, jcsBytes(leafPayload)));
}

export async function hashLeaf(leafPayload: unknown): Promise<string> {
  return bytesToHex(await hashLeafBytes(leafPayload));
}

/**
 * Domain-separated RFC 6962 interior node hash: SHA-256(0x01 || left || right).
 */
export async function hashNodeBytes(left: Uint8Array, right: Uint8Array): Promise<Uint8Array> {
  return sha256Bytes(concatBytes(NODE_PREFIX, left, right));
}

export async function hashNode(leftHex: string, rightHex: string): Promise<string> {
  return bytesToHex(await hashNodeBytes(hexToBytes(leftHex), hexToBytes(rightHex)));
}

async function computeSubtreeRoot(leafBytes: Uint8Array[], start: number, end: number): Promise<Uint8Array> {
  const n = end - start;
  if (n === 0) {
    return sha256Bytes(new Uint8Array(0));
  }
  if (n === 1) {
    return leafBytes[start];
  }
  const k = largestPowerOf2LessThan(n);
  const left = await computeSubtreeRoot(leafBytes, start, start + k);
  const right = await computeSubtreeRoot(leafBytes, start + k, end);
  return hashNodeBytes(left, right);
}

async function hashAllLeaves(leaves: unknown[]): Promise<Uint8Array[]> {
  const out: Uint8Array[] = new Array(leaves.length);
  for (let i = 0; i < leaves.length; i++) {
    out[i] = await hashLeafBytes(leaves[i]);
  }
  return out;
}

/**
 * Builds an RFC 6962 binary-split Merkle tree from arbitrary JSON-compatible leaves.
 * Handles tree sizes 0, 1, 2, 3, 4, 5, 7, 8, 13, and larger cleanly.
 */
export async function buildMerkleTree(leaves: unknown[]): Promise<MerkleTreeResult> {
  const treeSize = leaves.length;
  if (treeSize === 0) {
    const emptyRoot = bytesToHex(await sha256Bytes(new Uint8Array(0)));
    return {
      treeSize: 0,
      rootHash: emptyRoot,
      leafHashes: [],
      layers: [[]],
    };
  }

  const leafBytes = await hashAllLeaves(leaves);
  const leafHashes = leafBytes.map(bytesToHex);

  // Bottom-up construction promoting an odd trailing node directly (identical to RFC 6962 split).
  const layersBytes: Uint8Array[][] = [leafBytes];
  let current = leafBytes;
  while (current.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < current.length; i += 2) {
      if (i + 1 < current.length) {
        next.push(await hashNodeBytes(current[i], current[i + 1]));
      } else {
        next.push(current[i]);
      }
    }
    layersBytes.push(next);
    current = next;
  }

  const rootHash = bytesToHex(current[0]);
  const layers = layersBytes.map((level) => level.map(bytesToHex));

  return {
    treeSize,
    rootHash,
    leafHashes,
    layers,
  };
}

async function buildInclusionPath(
  leafBytes: Uint8Array[],
  index: number,
  start: number,
  end: number
): Promise<string[]> {
  const n = end - start;
  if (n <= 1) {
    return [];
  }
  const k = largestPowerOf2LessThan(n);
  if (index < k) {
    const sub = await buildInclusionPath(leafBytes, index, start, start + k);
    const sibling = await computeSubtreeRoot(leafBytes, start + k, end);
    sub.push(bytesToHex(sibling));
    return sub;
  }
  const sub = await buildInclusionPath(leafBytes, index - k, start + k, end);
  const sibling = await computeSubtreeRoot(leafBytes, start, start + k);
  sub.push(bytesToHex(sibling));
  return sub;
}

/**
 * Generates an RFC 6962 §2.1.1 selective-disclosure inclusion proof for `leaves[index]`.
 */
export async function generateInclusionProof(
  leaves: unknown[],
  index: number
): Promise<InclusionProof> {
  const treeSize = leaves.length;
  if (treeSize === 0) {
    throw new RangeError('Cannot generate inclusion proof for an empty tree');
  }
  if (!Number.isInteger(index) || index < 0 || index >= treeSize) {
    throw new RangeError(`Leaf index ${String(index)} out of bounds for treeSize ${treeSize}`);
  }

  const leafBytes = await hashAllLeaves(leaves);
  const rootBytes = await computeSubtreeRoot(leafBytes, 0, treeSize);
  const auditPath = await buildInclusionPath(leafBytes, index, 0, treeSize);

  return {
    schema: 'rfc6962-inclusion/v1',
    leafIndex: index,
    treeSize,
    leafHash: bytesToHex(leafBytes[index]),
    rootHash: bytesToHex(rootBytes),
    auditPath,
  };
}

/**
 * Verifies an RFC 6962 inclusion proof given only the single leaf payload and proof metadata.
 */
export async function verifyInclusionProof(
  leafPayload: unknown,
  proof: InclusionProof
): Promise<boolean> {
  if (!proof || typeof proof !== 'object') return false;
  const { leafIndex, treeSize, rootHash, auditPath } = proof;
  if (
    !Number.isInteger(treeSize) ||
    treeSize < 1 ||
    !Number.isInteger(leafIndex) ||
    leafIndex < 0 ||
    leafIndex >= treeSize ||
    !isValidHex64(rootHash) ||
    !Array.isArray(auditPath)
  ) {
    return false;
  }

  for (const h of auditPath) {
    if (!isValidHex64(h)) return false;
  }

  let r = await hashLeafBytes(leafPayload);
  if (proof.leafHash !== undefined && (!isValidHex64(proof.leafHash) || !constantTimeEqualHex(bytesToHex(r), proof.leafHash))) {
    return false;
  }

  let fn = leafIndex;
  let sn = treeSize - 1;

  for (const stepHex of auditPath) {
    if (sn === 0) return false;
    const stepBytes = hexToBytes(stepHex);
    if ((fn & 1) === 1 || fn === sn) {
      r = await hashNodeBytes(stepBytes, r);
      while ((fn & 1) === 0 && fn !== 0) {
        fn = Math.floor(fn / 2);
        sn = Math.floor(sn / 2);
      }
    } else {
      r = await hashNodeBytes(r, stepBytes);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }

  return sn === 0 && constantTimeEqualHex(bytesToHex(r), rootHash);
}

async function buildConsistencySubproof(
  leafBytes: Uint8Array[],
  m: number,
  start: number,
  end: number,
  b: boolean
): Promise<string[]> {
  const n = end - start;
  if (m === n) {
    if (b) return [];
    return [bytesToHex(await computeSubtreeRoot(leafBytes, start, end))];
  }
  const k = largestPowerOf2LessThan(n);
  if (m <= k) {
    const sub = await buildConsistencySubproof(leafBytes, m, start, start + k, b);
    const right = await computeSubtreeRoot(leafBytes, start + k, end);
    sub.push(bytesToHex(right));
    return sub;
  }
  const sub = await buildConsistencySubproof(leafBytes, m - k, start + k, end, false);
  const left = await computeSubtreeRoot(leafBytes, start, start + k);
  sub.push(bytesToHex(left));
  return sub;
}

/**
 * Generates an RFC 6962 §2.1.2 append-only consistency proof showing that the first `firstSize`
 * leaves form an unmodified prefix of `leaves`.
 */
export async function generateConsistencyProof(
  leaves: unknown[],
  firstSize: number
): Promise<ConsistencyProof> {
  const secondSize = leaves.length;
  if (
    !Number.isInteger(firstSize) ||
    !Number.isInteger(secondSize) ||
    firstSize < 1 ||
    firstSize > secondSize
  ) {
    throw new RangeError(
      `Invalid consistency proof sizes: firstSize=${String(firstSize)}, secondSize=${String(secondSize)}`
    );
  }

  const leafBytes = await hashAllLeaves(leaves);
  const firstRoot = bytesToHex(await computeSubtreeRoot(leafBytes, 0, firstSize));
  const secondRoot = bytesToHex(await computeSubtreeRoot(leafBytes, 0, secondSize));
  const consistencyPath = await buildConsistencySubproof(leafBytes, firstSize, 0, secondSize, true);

  return {
    schema: 'rfc6962-consistency/v1',
    firstSize,
    firstRoot,
    secondSize,
    secondRoot,
    consistencyPath,
  };
}

/**
 * Verifies an RFC 6962 §2.1.2 / RFC 9162 §2.1.4.2 append-only consistency proof.
 */
export async function verifyConsistencyProof(
  firstSize: number,
  firstRoot: string,
  secondSize: number,
  secondRoot: string,
  proof: string[] | ConsistencyProof
): Promise<boolean> {
  if (
    !Number.isInteger(firstSize) ||
    !Number.isInteger(secondSize) ||
    firstSize < 1 ||
    secondSize < firstSize ||
    !isValidHex64(firstRoot) ||
    !isValidHex64(secondRoot)
  ) {
    return false;
  }

  const path = Array.isArray(proof) ? proof : proof?.consistencyPath;
  if (!Array.isArray(path)) return false;

  if (firstSize === secondSize) {
    return path.length === 0 && constantTimeEqualHex(firstRoot, secondRoot);
  }

  if (path.length === 0) return false;
  for (const h of path) {
    if (!isValidHex64(h)) return false;
  }

  const working: string[] = isPowerOfTwo(firstSize) ? [firstRoot, ...path] : [...path];

  let fn = firstSize - 1;
  let sn = secondSize - 1;
  while ((fn & 1) === 1) {
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }

  let fr = hexToBytes(working[0]);
  let sr = hexToBytes(working[0]);

  for (let i = 1; i < working.length; i++) {
    if (sn === 0) return false;
    const c = hexToBytes(working[i]);
    if ((fn & 1) === 1 || fn === sn) {
      fr = await hashNodeBytes(c, fr);
      sr = await hashNodeBytes(c, sr);
      if ((fn & 1) === 0) {
        while ((fn & 1) === 0 && fn !== 0) {
          fn = Math.floor(fn / 2);
          sn = Math.floor(sn / 2);
        }
      }
    } else {
      sr = await hashNodeBytes(sr, c);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }

  return (
    sn === 0 &&
    constantTimeEqualHex(bytesToHex(fr), firstRoot) &&
    constantTimeEqualHex(bytesToHex(sr), secondRoot)
  );
}

/**
 * Generates an Ed25519 key pair in JWK format via Web Crypto API.
 */
export async function generateEd25519KeyPairJwk(): Promise<{
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto subtle API is unavailable');
  }
  const keyPair = (await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publicKeyJwk = (await subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  const privateKeyJwk = (await subtle.exportKey('jwk', keyPair.privateKey)) as JsonWebKey;
  return { publicKeyJwk, privateKeyJwk };
}

function buildCheckpointPayload(
  treeSize: number,
  rootHash: string,
  timestamp: string,
  keyId?: string
): MerkleCheckpointPayload {
  return {
    schema: 'sentinel-merkle-checkpoint/v1',
    treeSize,
    rootHash: rootHash.trim().toLowerCase(),
    timestamp,
    ...(keyId ? { keyId } : {}),
  };
}

/**
 * Creates a Merkle checkpoint (signed tree head when Ed25519 privateKeyJwk is provided,
 * otherwise honestly marked `unsigned-checkpoint-sha256` with `signature: null`).
 */
export async function createCheckpoint(
  treeSize: number,
  rootHash: string,
  opts: CreateCheckpointOptions = {}
): Promise<MerkleCheckpoint> {
  if (!Number.isInteger(treeSize) || treeSize < 0) {
    throw new RangeError(`Invalid treeSize for checkpoint: ${String(treeSize)}`);
  }
  if (!isValidHex64(rootHash)) {
    throw new TypeError('Checkpoint rootHash must be a 64-character SHA-256 hex digest');
  }

  const timestamp = opts.timestamp ?? new Date().toISOString();
  const payload = buildCheckpointPayload(treeSize, rootHash, timestamp, opts.keyId);
  const checkpointHash = await jcsSha256Hex(payload);

  if (opts.privateKeyJwk) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      throw new Error('Web Crypto subtle API is unavailable for Ed25519 signing');
    }
    const key = await subtle.importKey(
      'jwk',
      opts.privateKeyJwk,
      { name: 'Ed25519' },
      false,
      ['sign']
    );
    const sigBuf = await subtle.sign(
      { name: 'Ed25519' },
      key,
      copyToArrayBuffer(jcsBytes(payload))
    );
    return {
      ...payload,
      checkpointHash,
      signatureScheme: 'ed25519',
      signature: bytesToBase64Url(new Uint8Array(sigBuf)),
    };
  }

  return {
    ...payload,
    checkpointHash,
    signatureScheme: 'unsigned-checkpoint-sha256',
    signature: null,
  };
}

/**
 * Verifies a Merkle checkpoint's canonical SHA-256 hash and, for Ed25519-signed checkpoints,
 * validates the signature against the provided publicKeyJwk.
 */
export async function verifyCheckpoint(
  checkpoint: MerkleCheckpoint,
  publicKeyJwk?: JsonWebKey
): Promise<CheckpointVerificationResult> {
  if (!checkpoint || typeof checkpoint !== 'object') {
    return {
      valid: false,
      signatureScheme: 'unsigned-checkpoint-sha256',
      verifiedSignature: false,
      checkpointHashMatches: false,
      reason: 'Checkpoint is missing or malformed.',
    };
  }

  if (!isValidHex64(checkpoint.rootHash) || !isValidHex64(checkpoint.checkpointHash)) {
    return {
      valid: false,
      signatureScheme: checkpoint.signatureScheme,
      verifiedSignature: false,
      checkpointHashMatches: false,
      reason: 'Checkpoint rootHash or checkpointHash is not valid SHA-256 hex.',
    };
  }

  const payload = buildCheckpointPayload(
    checkpoint.treeSize,
    checkpoint.rootHash,
    checkpoint.timestamp,
    checkpoint.keyId
  );
  // Ensure canonical serialization succeeds deterministically.
  const payloadBytes = new TextEncoder().encode(canonicalizeJcs(payload));
  const recomputedHash = await jcsSha256Hex(payload);
  const checkpointHashMatches = constantTimeEqualHex(recomputedHash, checkpoint.checkpointHash);

  if (!checkpointHashMatches) {
    return {
      valid: false,
      signatureScheme: checkpoint.signatureScheme,
      verifiedSignature: false,
      checkpointHashMatches: false,
      reason: 'Checkpoint canonical SHA-256 hash mismatch (possible tampering).',
    };
  }

  if (checkpoint.signatureScheme === 'unsigned-checkpoint-sha256') {
    if (checkpoint.signature !== null) {
      return {
        valid: false,
        signatureScheme: 'unsigned-checkpoint-sha256',
        verifiedSignature: false,
        checkpointHashMatches: true,
        reason: 'Unsigned checkpoint unexpectedly contains a non-null signature.',
      };
    }
    return {
      valid: true,
      signatureScheme: 'unsigned-checkpoint-sha256',
      verifiedSignature: false,
      checkpointHashMatches: true,
      reason: 'Unsigned checkpoint SHA-256 integrity verified (no cryptographic signature present).',
    };
  }

  if (checkpoint.signatureScheme === 'ed25519') {
    if (!publicKeyJwk) {
      return {
        valid: false,
        signatureScheme: 'ed25519',
        verifiedSignature: false,
        checkpointHashMatches: true,
        reason: 'Public key JWK is required to verify an Ed25519-signed checkpoint.',
      };
    }
    if (typeof checkpoint.signature !== 'string' || checkpoint.signature.length === 0) {
      return {
        valid: false,
        signatureScheme: 'ed25519',
        verifiedSignature: false,
        checkpointHashMatches: true,
        reason: 'Ed25519 checkpoint is missing signature bytes.',
      };
    }
    try {
      const subtle = globalThis.crypto?.subtle;
      if (!subtle) {
        return {
          valid: false,
          signatureScheme: 'ed25519',
          verifiedSignature: false,
          checkpointHashMatches: true,
          reason: 'Web Crypto subtle API is unavailable for Ed25519 verification.',
        };
      }
      const pubKey = await subtle.importKey(
        'jwk',
        publicKeyJwk,
        { name: 'Ed25519' },
        false,
        ['verify']
      );
      const sigBytes = base64UrlToBytes(checkpoint.signature);
      const ok = await subtle.verify(
        { name: 'Ed25519' },
        pubKey,
        copyToArrayBuffer(sigBytes),
        copyToArrayBuffer(payloadBytes)
      );
      return {
        valid: ok,
        signatureScheme: 'ed25519',
        verifiedSignature: ok,
        checkpointHashMatches: true,
        reason: ok
          ? 'Ed25519 checkpoint signature verified.'
          : 'Ed25519 checkpoint signature verification failed.',
      };
    } catch (err) {
      return {
        valid: false,
        signatureScheme: 'ed25519',
        verifiedSignature: false,
        checkpointHashMatches: true,
        reason: `Ed25519 verification error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return {
    valid: false,
    signatureScheme: checkpoint.signatureScheme,
    verifiedSignature: false,
    checkpointHashMatches: true,
    reason: `Unsupported checkpoint signatureScheme: ${String(checkpoint.signatureScheme)}`,
  };
}
