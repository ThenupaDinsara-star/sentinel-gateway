import { RistrettoPoint, ed25519 } from '@noble/curves/ed25519';

const ZK_PROTOCOL = 'zk-pedersen-cds94-ristretto255' as const;
const ZK_BITS = 12 as const;
const ZK_MAX_HEADROOM = (1 << ZK_BITS) - 1;
const H_SEED = 'SENTINEL_GATEWAY_ZK_PEDERSEN_H_V4';
const CDS94_DOMAIN = 'SENTINEL_ZK_CDS94_V4';
const NULLIFIER_DOMAIN = 'SENTINEL_ZK_NULLIFIER_V4';

const L = ed25519.CURVE.n;
const G = RistrettoPoint.BASE;
type RistrettoPointInstance = typeof RistrettoPoint.BASE;

let cachedH: RistrettoPointInstance | undefined;

function modL(value: bigint): bigint {
  const r = value % L;
  return r >= 0n ? r : r + L;
}

function bytesToBigIntBE(bytes: Uint8Array): bigint {
  let result = 0n;
  for (const byte of bytes) result = (result << 8n) | BigInt(byte);
  return result;
}

function scalarToHex(scalar: bigint): string {
  return modL(scalar).toString(16).padStart(64, '0');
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

async function sha512Bytes(input: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-512', new TextEncoder().encode(input)));
}

export async function sha256HexClient(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function getH(): Promise<RistrettoPointInstance> {
  if (!cachedH) {
    cachedH = RistrettoPoint.hashToCurve(await sha512Bytes(H_SEED));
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
  return modL(bytesToBigIntBE(await sha512Bytes(transcript)));
}

export interface ClientZkBlindPayload {
  protocol: typeof ZK_PROTOCOL;
  bits: typeof ZK_BITS;
  commitment: string;
  orderAmount: number;
  unitScale: number;
  spendNonce: string;
  nullifier: string;
  proof: {
    domain: typeof CDS94_DOMAIN;
    bitProofs: Array<{
      commitment: string;
      a0: string;
      a1: string;
      c0: string;
      c1: string;
      s0: string;
      s1: string;
    }>;
  };
}

export async function proveZkCapClient(input: {
  secretMaxCap: number;
  orderAmount: number;
  unitScale?: number;
  spendNonce: string;
}): Promise<ClientZkBlindPayload> {
  const unitScale = input.unitScale ?? 100;
  const spendNonce = input.spendNonce.trim();
  if (
    !Number.isFinite(input.secretMaxCap) ||
    input.secretMaxCap < 0 ||
    !Number.isSafeInteger(input.orderAmount) ||
    input.orderAmount < 0 ||
    !Number.isSafeInteger(unitScale) ||
    unitScale < 1 ||
    !spendNonce ||
    spendNonce.length > 128
  ) {
    throw new Error('ZK_PROVE_INPUT_INVALID');
  }
  if (input.orderAmount > input.secretMaxCap) {
    throw new Error('ORDER_EXCEEDS_SECRET_CAP');
  }
  const headroom = Math.floor((input.secretMaxCap - input.orderAmount) / unitScale);
  if (headroom < 0 || headroom > ZK_MAX_HEADROOM) {
    throw new Error('ZK_HEADROOM_OUT_OF_RANGE');
  }

  const H = await getH();
  const orderBig = BigInt(input.orderAmount);
  const scaleBig = BigInt(unitScale);

  const bitBlindings: bigint[] = [];
  const bitValues: bigint[] = [];
  const bitCommitments: RistrettoPointInstance[] = [];
  let rM = 0n;

  for (let i = 0; i < ZK_BITS; i++) {
    const bit = BigInt((headroom >> i) & 1);
    const rI = randomScalar();
    rM = modL(rM + (1n << BigInt(i)) * scaleBig * rI);
    bitValues.push(bit);
    bitBlindings.push(rI);
    bitCommitments.push((bit === 1n ? G : RistrettoPoint.ZERO).add(mulPoint(H, rI)));
  }

  const cM = mulPoint(G, orderBig + BigInt(headroom) * scaleBig).add(mulPoint(H, rM));
  const commitmentHex = cM.toHex();

  const bitProofs = [];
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
        orderAmount: input.orderAmount,
        unitScale,
        spendNonce,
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
        orderAmount: input.orderAmount,
        unitScale,
        spendNonce,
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

  const nullifier = await sha256HexClient(`${NULLIFIER_DOMAIN}|${commitmentHex}|${spendNonce}`);

  return {
    protocol: ZK_PROTOCOL,
    bits: ZK_BITS,
    commitment: commitmentHex,
    orderAmount: input.orderAmount,
    unitScale,
    spendNonce,
    nullifier,
    proof: { domain: CDS94_DOMAIN, bitProofs },
  };
}
