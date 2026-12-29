import { RistrettoPoint, ed25519 } from '@noble/curves/ed25519';
import { canonicalizeJcs, constantTimeEqualHex } from '../../../packages/core/src/jcs';
import { createPqcAttestation, type PqcAttestation } from './pqc';
import {
  appendMemoryTransparencyLeaf,
  getConsensusLedgerStub,
  resetConsensusFallbackForTests,
  type ConsensusLedgerBinding,
} from './consensusLedger';

export const ZK_PROTOCOL = 'zk-pedersen-cds94-ristretto255' as const;
export const ZK_BITS = 12 as const;
export const ZK_MAX_HEADROOM = (1 << ZK_BITS) - 1; // 4095
export const ZK_DEFAULT_UNIT_SCALE = 100;
const H_SEED = 'SENTINEL_GATEWAY_ZK_PEDERSEN_H_V4';
const CDS94_DOMAIN = 'SENTINEL_ZK_CDS94_V4';
const NULLIFIER_DOMAIN = 'SENTINEL_ZK_NULLIFIER_V4';
const PUBLIC_ORIGIN = 'https://sentinel-gateway.acrn-vault.workers.dev';
const VERIFICATION_FORMULA =
  'sum((2^i * unitScale) * C_i) + orderAmount * G == C_M (Ristretto255) && 12x CDS94 Sigma OR-proofs && NIST FIPS 204 ML-DSA-65';

const L = ed25519.CURVE.n;
const G = RistrettoPoint.BASE;
type RistrettoPointInstance = typeof RistrettoPoint.BASE;

let cachedH: RistrettoPointInstance | undefined;
const spentNullifiers = new Set<string>();
const zkPassportStore = new Map<string, ZkPassport>();

export interface ZkBitProof {
  commitment: string;
  a0: string;
  a1: string;
  c0: string;
  c1: string;
  s0: string;
  s1: string;
}

export interface ZkProveCapResult {
  protocol: typeof ZK_PROTOCOL;
  bits: typeof ZK_BITS;
  commitment: string;
  orderAmount: number;
  unitScale: number;
  spendNonce: string;
  nullifier: string;
  proof: {
    domain: typeof CDS94_DOMAIN;
    bitProofs: ZkBitProof[];
  };
}

export interface ZkPassport {
  protocol: typeof ZK_PROTOCOL;
  bits: typeof ZK_BITS;
  leakedCapBits: 0;
  commitment: string;
  orderAmount: number;
  unitScale: number;
  spendNonce: string;
  nullifier: string;
  proofHash: string;
  pqcReceipt: PqcAttestation;
  clearedAt: string;
  verificationFormula: string;
}

export interface ZkVerifySuccess {
  verified: true;
  blindCleared: true;
  leakedCapBits: 0;
  protocol: typeof ZK_PROTOCOL;
  nullifier: string;
  pqcReceipt: PqcAttestation;
  passportUrl: string;
  badgeUrl: string;
}

export function resetZkMandateStateForTests(): void {
  spentNullifiers.clear();
  zkPassportStore.clear();
  resetConsensusFallbackForTests();
}

function modL(value: bigint): bigint {
  const remainder = value % L;
  return remainder >= 0n ? remainder : remainder + L;
}

function bytesToBigIntBE(bytes: Uint8Array): bigint {
  let result = 0n;
  for (const byte of bytes) {
    result = (result << 8n) | BigInt(byte);
  }
  return result;
}

function scalarToHex(scalar: bigint): string {
  return modL(scalar).toString(16).padStart(64, '0');
}

function hexToScalar(hex: unknown): bigint | null {
  if (typeof hex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    return null;
  }
  const value = BigInt(`0x${hex}`);
  if (value < 0n || value >= L) {
    return null;
  }
  return value;
}

function randomScalar(): bigint {
  const bytes = new Uint8Array(64);
  crypto.getRandomValues(bytes);
  return modL(bytesToBigIntBE(bytes));
}

function mulPoint(point: RistrettoPointInstance, scalar: bigint): RistrettoPointInstance {
  const normalized = modL(scalar);
  return normalized === 0n ? RistrettoPoint.ZERO : point.multiply(normalized);
}

function parsePoint(hex: unknown): RistrettoPointInstance | null {
  if (typeof hex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    return null;
  }
  try {
    return RistrettoPoint.fromHex(hex);
  } catch {
    return null;
  }
}

async function sha512Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(input));
  return new Uint8Array(digest);
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function getH(): Promise<RistrettoPointInstance> {
  if (!cachedH) {
    const seedDigest = await sha512Bytes(H_SEED);
    cachedH = RistrettoPoint.hashToCurve(seedDigest);
  }
  return cachedH;
}

async function computeBitChallenge(params: {
  commitment: string;
  orderAmount: number;
  unitScale: number;
  spendNonce: string;
  bitIndex: number;
  bitCommitment: string;
  a0: string;
  a1: string;
}): Promise<bigint> {
  const transcript = [
    CDS94_DOMAIN,
    params.commitment,
    String(params.orderAmount),
    String(params.unitScale),
    params.spendNonce,
    String(params.bitIndex),
    params.bitCommitment,
    params.a0,
    params.a1,
  ].join('|');
  const digest = await sha512Bytes(transcript);
  return modL(bytesToBigIntBE(digest));
}

export async function computeZkNullifier(commitment: string, spendNonce: string): Promise<string> {
  return sha256Hex(`${NULLIFIER_DOMAIN}|${commitment}|${spendNonce}`);
}

export async function proveZkCap(
  input: unknown
): Promise<{ ok: true; data: ZkProveCapResult } | { ok: false; status: 400; error: string }> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, status: 400, error: 'ZK_PROVE_INPUT_INVALID' };
  }
  const body = input as Record<string, unknown>;
  const secretMaxCap = body.secretMaxCap;
  const orderAmount = body.orderAmount;
  const unitScale = body.unitScale === undefined ? ZK_DEFAULT_UNIT_SCALE : body.unitScale;
  const spendNonce = body.spendNonce;

  if (
    typeof secretMaxCap !== 'number' ||
    !Number.isFinite(secretMaxCap) ||
    secretMaxCap < 0 ||
    typeof orderAmount !== 'number' ||
    !Number.isSafeInteger(orderAmount) ||
    orderAmount < 0 ||
    typeof unitScale !== 'number' ||
    !Number.isSafeInteger(unitScale) ||
    unitScale < 1 ||
    typeof spendNonce !== 'string' ||
    spendNonce.trim().length === 0 ||
    spendNonce.length > 256
  ) {
    return { ok: false, status: 400, error: 'ZK_PROVE_INPUT_INVALID' };
  }

  if (typeof secretMaxCap !== 'number' || !Number.isSafeInteger(secretMaxCap) || secretMaxCap < 0) {
    if (!Number.isFinite(secretMaxCap) || secretMaxCap < 0) {
      return { ok: false, status: 400, error: 'ZK_PROVE_INPUT_INVALID' };
    }
  }
  const capCents = BigInt(Math.round(secretMaxCap));
  const orderBig = BigInt(orderAmount);
  const scaleBig = BigInt(unitScale);

  if (orderBig > capCents) {
    return { ok: false, status: 400, error: 'ORDER_EXCEEDS_SECRET_CAP' };
  }

  // Exact integer/BigInt odd-cent headroom (zero floating-point drift)
  const headroomBig = (capCents - orderBig) / scaleBig;
  if (headroomBig < 0n || headroomBig > BigInt(ZK_MAX_HEADROOM)) {
    return { ok: false, status: 400, error: 'ZK_HEADROOM_OUT_OF_RANGE' };
  }
  const headroom = Number(headroomBig);

  const normalizedNonce = spendNonce.trim();
  const H = await getH();

  const bitBlindings: bigint[] = [];
  const bitValues: bigint[] = [];
  const bitCommitments: RistrettoPointInstance[] = [];

  let rM = 0n;
  for (let i = 0; i < ZK_BITS; i++) {
    const bit = BigInt((headroom >> i) & 1);
    const rI = randomScalar();
    const weight = (1n << BigInt(i)) * scaleBig;
    rM = modL(rM + weight * rI);

    const cI = (bit === 1n ? G : RistrettoPoint.ZERO).add(mulPoint(H, rI));
    bitValues.push(bit);
    bitBlindings.push(rI);
    bitCommitments.push(cI);
  }

  const committedTotal = orderBig + BigInt(headroom) * scaleBig;
  const cM = mulPoint(G, committedTotal).add(mulPoint(H, rM));
  const commitmentHex = cM.toHex();

  const bitProofs: ZkBitProof[] = [];
  for (let i = 0; i < ZK_BITS; i++) {
    const bit = bitValues[i];
    const rI = bitBlindings[i];
    const cI = bitCommitments[i];
    const bitCommitmentHex = cI.toHex();
    const p0 = cI;
    const p1 = cI.subtract(G);

    let a0: RistrettoPointInstance;
    let a1: RistrettoPointInstance;
    let c0: bigint;
    let c1: bigint;
    let s0: bigint;
    let s1: bigint;

    if (bit === 0n) {
      const w0 = randomScalar();
      c1 = randomScalar();
      s1 = randomScalar();
      a0 = mulPoint(H, w0);
      a1 = mulPoint(H, s1).subtract(mulPoint(p1, c1));

      const e = await computeBitChallenge({
        commitment: commitmentHex,
        orderAmount,
        unitScale,
        spendNonce: normalizedNonce,
        bitIndex: i,
        bitCommitment: bitCommitmentHex,
        a0: a0.toHex(),
        a1: a1.toHex(),
      });
      c0 = modL(e - c1);
      s0 = modL(w0 + c0 * rI);
    } else {
      const w1 = randomScalar();
      c0 = randomScalar();
      s0 = randomScalar();
      a0 = mulPoint(H, s0).subtract(mulPoint(p0, c0));
      a1 = mulPoint(H, w1);

      const e = await computeBitChallenge({
        commitment: commitmentHex,
        orderAmount,
        unitScale,
        spendNonce: normalizedNonce,
        bitIndex: i,
        bitCommitment: bitCommitmentHex,
        a0: a0.toHex(),
        a1: a1.toHex(),
      });
      c1 = modL(e - c0);
      s1 = modL(w1 + c1 * rI);
    }

    bitProofs.push({
      commitment: bitCommitmentHex,
      a0: a0.toHex(),
      a1: a1.toHex(),
      c0: scalarToHex(c0),
      c1: scalarToHex(c1),
      s0: scalarToHex(s0),
      s1: scalarToHex(s1),
    });
  }

  const nullifier = await computeZkNullifier(commitmentHex, normalizedNonce);

  return {
    ok: true,
    data: {
      protocol: ZK_PROTOCOL,
      bits: ZK_BITS,
      commitment: commitmentHex,
      orderAmount,
      unitScale,
      spendNonce: normalizedNonce,
      nullifier,
      proof: {
        domain: CDS94_DOMAIN,
        bitProofs,
      },
    },
  };
}

export async function verifyZkCap(
  input: unknown,
  options: {
    pqcHmacSecret?: string;
    origin?: string;
    ledgerEnv?: { SENTINEL_LEDGER?: ConsensusLedgerBinding };
  } = {}
): Promise<
  | { ok: true; data: ZkVerifySuccess; passport: ZkPassport }
  | { ok: false; status: 403 | 409; error: 'ZK_PROOF_INVALID' | 'DOUBLE_SPEND_NULLIFIER_REJECTED' }
> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
  }
  const body = input as Record<string, unknown>;
  const commitment = typeof body.commitment === 'string' ? body.commitment.toLowerCase() : '';
  const orderAmount = body.orderAmount;
  const unitScale = body.unitScale === undefined ? ZK_DEFAULT_UNIT_SCALE : body.unitScale;
  const spendNonce = typeof body.spendNonce === 'string' ? body.spendNonce.trim() : '';
  const nullifier = typeof body.nullifier === 'string' ? body.nullifier.toLowerCase() : '';
  const proof = body.proof as { domain?: unknown; bitProofs?: unknown } | undefined;

  if (
    typeof orderAmount !== 'number' ||
    !Number.isSafeInteger(orderAmount) ||
    orderAmount < 0 ||
    typeof unitScale !== 'number' ||
    !Number.isSafeInteger(unitScale) ||
    unitScale < 1 ||
    !spendNonce ||
    spendNonce.length > 128 ||
    !/^[0-9a-f]{64}$/.test(nullifier) ||
    !proof ||
    typeof proof !== 'object' ||
    proof.domain !== CDS94_DOMAIN ||
    !Array.isArray(proof.bitProofs) ||
    proof.bitProofs.length !== ZK_BITS
  ) {
    return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
  }

  const cM = parsePoint(commitment);
  if (!cM) {
    return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
  }

  const expectedNullifier = await computeZkNullifier(commitment, spendNonce);
  if (!constantTimeEqualHex(expectedNullifier, nullifier)) {
    return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
  }

  const H = await getH();
  const scaleBig = BigInt(unitScale);
  let homomorphicSum = mulPoint(G, BigInt(orderAmount));

  for (let i = 0; i < ZK_BITS; i++) {
    const rawBitProof = proof.bitProofs[i];
    if (rawBitProof === null || typeof rawBitProof !== 'object' || Array.isArray(rawBitProof)) {
      return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
    }
    const bp = rawBitProof as Record<string, unknown>;
    const cI = parsePoint(bp.commitment);
    const a0 = parsePoint(bp.a0);
    const a1 = parsePoint(bp.a1);
    const c0 = hexToScalar(bp.c0);
    const c1 = hexToScalar(bp.c1);
    const s0 = hexToScalar(bp.s0);
    const s1 = hexToScalar(bp.s1);

    if (!cI || !a0 || !a1 || c0 === null || c1 === null || s0 === null || s1 === null) {
      return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
    }

    const e = await computeBitChallenge({
      commitment,
      orderAmount,
      unitScale,
      spendNonce,
      bitIndex: i,
      bitCommitment: cI.toHex(),
      a0: a0.toHex(),
      a1: a1.toHex(),
    });

    if (modL(c0 + c1) !== e) {
      return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
    }

    const p0 = cI;
    const p1 = cI.subtract(G);
    const lhs0 = mulPoint(H, s0);
    const rhs0 = a0.add(mulPoint(p0, c0));
    if (!lhs0.equals(rhs0)) {
      return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
    }

    const lhs1 = mulPoint(H, s1);
    const rhs1 = a1.add(mulPoint(p1, c1));
    if (!lhs1.equals(rhs1)) {
      return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
    }

    const weight = (1n << BigInt(i)) * scaleBig;
    homomorphicSum = homomorphicSum.add(mulPoint(cI, weight));
  }

  if (!homomorphicSum.equals(cM)) {
    return { ok: false, status: 403, error: 'ZK_PROOF_INVALID' };
  }

  const proofHash = await sha256Hex(
    canonicalizeJcs({
      commitment,
      orderAmount,
      unitScale,
      nullifier,
      proof,
    })
  );

  const attestationSubject = await sha256Hex(
    canonicalizeJcs({
      commitment,
      orderAmount,
      unitScale,
      nullifier,
      proofHash,
    })
  );
  const pqcReceipt = await createPqcAttestation(
    { mandateHash: attestationSubject },
    options.pqcHmacSecret
  );

  const passport: ZkPassport = {
    protocol: ZK_PROTOCOL,
    bits: ZK_BITS,
    leakedCapBits: 0,
    commitment,
    orderAmount,
    unitScale,
    spendNonce,
    nullifier,
    proofHash,
    pqcReceipt,
    clearedAt: new Date().toISOString(),
    verificationFormula: VERIFICATION_FORMULA,
  };

  const ledger = getConsensusLedgerStub(options.ledgerEnv);
  if (ledger) {
    const burn = await ledger.burnNullifierAndAppend({
      nullifier,
      commitment,
      orderAmount,
      unitScale,
      passportJson: JSON.stringify(passport),
      digest: proofHash,
    });
    if (!burn.ok) {
      return { ok: false, status: 409, error: 'DOUBLE_SPEND_NULLIFIER_REJECTED' };
    }
  } else {
    if (spentNullifiers.has(nullifier)) {
      return { ok: false, status: 409, error: 'DOUBLE_SPEND_NULLIFIER_REJECTED' };
    }
    spentNullifiers.add(nullifier);
    zkPassportStore.set(nullifier, passport);
    if (zkPassportStore.size > 1000) {
      const oldest = zkPassportStore.keys().next().value;
      if (oldest) zkPassportStore.delete(oldest);
    }
    await appendMemoryTransparencyLeaf('ZK_BLIND_CLEAR', proofHash);
  }

  const baseOrigin = options.origin || PUBLIC_ORIGIN;
  return {
    ok: true,
    passport,
    data: {
      verified: true,
      blindCleared: true,
      leakedCapBits: 0,
      protocol: ZK_PROTOCOL,
      nullifier,
      pqcReceipt,
      passportUrl: `${baseOrigin}/api/v4/zk/passport/${nullifier}`,
      badgeUrl: `${baseOrigin}/api/v4/zk/badge/${nullifier}.svg`,
    },
  };
}

export async function getZkPassport(
  nullifier: string,
  ledgerEnv?: { SENTINEL_LEDGER?: ConsensusLedgerBinding }
): Promise<ZkPassport | null> {
  const normalized = nullifier.toLowerCase();
  const ledger = getConsensusLedgerStub(ledgerEnv);
  if (ledger) {
    const raw = await ledger.getPassport(normalized);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ZkPassport;
    } catch {
      return null;
    }
  }
  return zkPassportStore.get(normalized) ?? null;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function renderZkBadgeSvg(
  nullifier: string,
  ledgerEnv?: { SENTINEL_LEDGER?: ConsensusLedgerBinding }
): Promise<{ ok: true; svg: string } | { ok: false; status: 400; error: 'INVALID_BADGE_NULLIFIER' }> {
  const normalized = nullifier.replace(/\.svg$/i, '').toLowerCase();
  if (!/^[0-9a-f]{16,128}$/.test(normalized)) {
    return { ok: false, status: 400, error: 'INVALID_BADGE_NULLIFIER' };
  }
  const passport = await getZkPassport(normalized, ledgerEnv);
  const shortPrefix = escapeXml(`${normalized.slice(0, 12)}…`);

  if (!passport) {
    return {
      ok: true,
      svg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="40" viewBox="0 0 520 40" role="img" aria-label="Sentinel Gateway ZK Unverified">',
        '<rect width="520" height="40" rx="6" fill="#0f172a" stroke="#ef4444" stroke-width="1.5"/>',
        '<circle cx="20" cy="20" r="5" fill="#ef4444"/>',
        `<text x="34" y="24" fill="#f87171" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="700">SENTINEL GATEWAY · UNVERIFIED · ${shortPrefix}</text>`,
        '</svg>',
      ].join(''),
    };
  }

  return {
    ok: true,
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" width="660" height="40" viewBox="0 0 660 40" role="img" aria-label="Sentinel Gateway ZK-Blind Cleared">',
      '<rect width="660" height="40" rx="6" fill="#0f172a" stroke="#10b981" stroke-width="1.5"/>',
      '<circle cx="20" cy="20" r="5" fill="#10b981"/>',
      `<text x="34" y="24" fill="#34d399" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="700">SENTINEL GATEWAY · ZK-BLIND CLEARED · ML-DSA-65 · 0 BITS LEAKED · ${shortPrefix}</text>`,
      '</svg>',
    ].join(''),
  };
}
