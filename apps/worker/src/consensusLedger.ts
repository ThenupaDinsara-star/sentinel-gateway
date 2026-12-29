import { DurableObject } from 'cloudflare:workers';

export interface TransparencyEntry {
  leafIndex: number;
  eventType: string;
  digest: string;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface TransparencyHead {
  treeSize: number;
  rootHash: string;
  updatedAt: string;
}

export interface KemPublicKeyInfo {
  algorithm: 'ML-KEM-768';
  standard: 'NIST FIPS 203';
  keyId: string;
  publicKeyJwk: JsonWebKey | Record<string, string>;
  mode: 'native-webcrypto' | 'test-fallback';
}

export interface ConsensusLedgerBinding {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): SentinelConsensusLedgerStub;
}

export interface SentinelConsensusLedgerStub {
  burnNullifierAndAppend(params: {
    nullifier: string;
    commitment: string;
    orderAmount: number;
    unitScale: number;
    passportJson: string;
    digest: string;
  }): Promise<
    | { ok: true; leafIndex: number; entryHash: string; prevHash: string; burnedAt: string }
    | { ok: false; status: 409; error: 'DOUBLE_SPEND_NULLIFIER_REJECTED' }
  >;
  getPassport(nullifier: string): Promise<string | null>;
  consumeTapNonce(
    nonce: string,
    nowMs: number,
    ttlMs: number,
    digest: string
  ): Promise<
    | { ok: true; leafIndex: number; entryHash: string }
    | { ok: false; status: 403; error: 'TAP_NONCE_REPLAY' }
  >;
  incrementQuota(
    quotaKey: string,
    dayUtc: string,
    limit: number
  ): Promise<{ allowed: boolean; count: number }>;
  getTransparencyHead(): Promise<TransparencyHead>;
  getInclusionEntry(
    leafIndex: number
  ): Promise<(TransparencyEntry & { nextEntryHash: string | null }) | null>;
  getKemPublicKey(): Promise<KemPublicKeyInfo>;
  decapsulateAndVerify(params: {
    keyId: string;
    kemCiphertextB64: string;
    ivB64: string;
    encryptedPayloadB64: string;
  }): Promise<
    | { ok: true; payload: unknown; mode: 'native-webcrypto' | 'test-fallback' }
    | {
        ok: false;
        status: 400 | 403 | 409;
        error: string;
        keyId?: string;
        publicKeyJwk?: JsonWebKey | Record<string, string>;
        algorithm?: 'ML-KEM-768';
        mode?: 'native-webcrypto' | 'test-fallback';
      }
  >;
  sealVerdict(
    eventType: string,
    digest: string
  ): Promise<{ leafIndex: number; prevHash: string; entryHash: string; createdAt: string }>;
}

export class LedgerUnavailableError extends Error {
  readonly status = 503 as const;
  readonly code = 'LEDGER_UNAVAILABLE' as const;
  constructor(message = 'SENTINEL_LEDGER Durable Object binding is required in production.') {
    super(message);
    this.name = 'LedgerUnavailableError';
  }
}

const GENESIS_HASH = '0'.repeat(64);
const HKDF_INFO = new TextEncoder().encode('SENTINEL_ML_KEM_768_AES_GCM_V4');
const HKDF_SALT = new Uint8Array(32);

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeTransparencyEntryHash(
  prevHash: string,
  eventType: string,
  digest: string,
  leafIndex: number
): Promise<string> {
  return sha256Hex(`${prevHash}|${eventType}|${digest}|${leafIndex}`);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const pad = (4 - (normalized.length % 4)) % 4;
    const binary = atob(normalized + '='.repeat(pad));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function isVitestRuntime(): boolean {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
    navigator?: { userAgent?: string };
  };
  return (
    runtime.process?.env?.VITEST === 'true' &&
    !runtime.navigator?.userAgent?.includes('Cloudflare-Workers')
  );
}

async function deriveAesGcmKey(sharedSecret: ArrayBuffer | Uint8Array): Promise<CryptoKey> {
  const rawBytes = sharedSecret instanceof Uint8Array ? sharedSecret : new Uint8Array(sharedSecret);
  const hkdfKey = await crypto.subtle.importKey('raw', rawBytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: HKDF_SALT,
      info: HKDF_INFO,
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

interface ActiveKemState {
  keyId: string;
  publicKeyJwk: JsonWebKey | Record<string, string>;
  privateKey?: CryptoKey;
  fallbackPubBytes?: Uint8Array;
  mode: 'native-webcrypto' | 'test-fallback';
}

async function createKemState(): Promise<ActiveKemState> {
  const keyId = `kem-${crypto.randomUUID().slice(0, 12)}`;
  try {
    let keyPair: CryptoKeyPair;
    try {
      keyPair = (await crypto.subtle.generateKey(
        'ML-KEM-768' as unknown as AlgorithmIdentifier,
        true,
        ['encapsulateBits', 'decapsulateBits'] as unknown as KeyUsage[]
      )) as CryptoKeyPair;
    } catch {
      keyPair = (await crypto.subtle.generateKey(
        'ML-KEM-768' as unknown as AlgorithmIdentifier,
        false,
        ['encapsulateBits', 'decapsulateBits'] as unknown as KeyUsage[]
      )) as CryptoKeyPair;
    }
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    return {
      keyId,
      publicKeyJwk,
      privateKey: keyPair.privateKey,
      mode: 'native-webcrypto',
    };
  } catch (error) {
    if (!isVitestRuntime()) {
      throw error;
    }
    const pubBytes = new Uint8Array(32);
    crypto.getRandomValues(pubBytes);
    return {
      keyId,
      publicKeyJwk: {
        kty: 'AKP',
        alg: 'ML-KEM-768',
        pub: toBase64Url(pubBytes),
      },
      fallbackPubBytes: pubBytes,
      mode: 'test-fallback',
    };
  }
}

async function decapsulatePayloadWithState(
  state: ActiveKemState,
  params: {
    keyId: string;
    kemCiphertextB64: string;
    ivB64: string;
    encryptedPayloadB64: string;
  }
): Promise<
  | { ok: true; payload: unknown; mode: 'native-webcrypto' | 'test-fallback' }
  | {
      ok: false;
      status: 400 | 403 | 409;
      error: string;
      keyId?: string;
      publicKeyJwk?: JsonWebKey | Record<string, string>;
      algorithm?: 'ML-KEM-768';
      mode?: 'native-webcrypto' | 'test-fallback';
    }
> {
  if (!params.keyId || params.keyId !== state.keyId) {
    return {
      ok: false,
      status: 409,
      error: 'KEM_KEY_ROTATED',
      keyId: state.keyId,
      publicKeyJwk: state.publicKeyJwk,
      algorithm: 'ML-KEM-768',
      mode: state.mode,
    };
  }
  const kemCt = fromBase64(params.kemCiphertextB64);
  const iv = fromBase64(params.ivB64);
  const encrypted = fromBase64(params.encryptedPayloadB64);
  if (!kemCt || !iv || !encrypted || iv.length !== 12) {
    return { ok: false, status: 400, error: 'KEM_PAYLOAD_MALFORMED' };
  }

  try {
    let sharedSecret: ArrayBuffer;
    if (state.mode === 'native-webcrypto' && state.privateKey) {
      sharedSecret = await (
        crypto.subtle as unknown as {
          decapsulateBits: (
            alg: string,
            key: CryptoKey,
            ct: Uint8Array
          ) => Promise<ArrayBuffer>;
        }
      ).decapsulateBits('ML-KEM-768', state.privateKey, kemCt);
    } else if (state.fallbackPubBytes) {
      const combined = new Uint8Array(state.fallbackPubBytes.length + kemCt.length);
      combined.set(state.fallbackPubBytes, 0);
      combined.set(kemCt, state.fallbackPubBytes.length);
      sharedSecret = await crypto.subtle.digest('SHA-256', combined);
    } else {
      return { ok: false, status: 403, error: 'KEM_KEY_EXPIRED' };
    }

    const aesKey = await deriveAesGcmKey(sharedSecret);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, encrypted);
    const payload = JSON.parse(new TextDecoder().decode(decrypted)) as unknown;
    return { ok: true, payload, mode: state.mode };
  } catch {
    return { ok: false, status: 403, error: 'KEM_DECAPSULATION_FAILED' };
  }
}

export class SentinelConsensusLedger extends DurableObject<Record<string, unknown>> {
  private kemState: ActiveKemState | undefined;

  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS nullifiers (
          nullifier TEXT PRIMARY KEY,
          commitment TEXT NOT NULL,
          order_amount INTEGER NOT NULL,
          unit_scale INTEGER NOT NULL,
          burned_at TEXT NOT NULL,
          leaf_index INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tap_nonces (
          nonce TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS passports (
          nullifier TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS transparency_log (
          leaf_index INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL,
          digest TEXT NOT NULL,
          prev_hash TEXT NOT NULL,
          entry_hash TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS daily_quotas (
          quota_key TEXT PRIMARY KEY,
          day_utc TEXT NOT NULL,
          count INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kem_keys (
          key_id TEXT PRIMARY KEY,
          public_jwk TEXT NOT NULL,
          private_jwk TEXT,
          created_at TEXT NOT NULL
        );
      `);
    });
  }

  private async prepareNextLogEntry(eventType: string, digest: string): Promise<{
    leafIndex: number;
    prevHash: string;
    entryHash: string;
    createdAt: string;
  }> {
    const headRows = this.ctx.storage.sql
      .exec<{ leaf_index: number; entry_hash: string }>(
        'SELECT leaf_index, entry_hash FROM transparency_log ORDER BY leaf_index DESC LIMIT 1'
      )
      .toArray();
    const prevHash = headRows.length > 0 ? String(headRows[0].entry_hash) : GENESIS_HASH;
    const leafIndex = headRows.length > 0 ? Number(headRows[0].leaf_index) + 1 : 1;
    const entryHash = await computeTransparencyEntryHash(prevHash, eventType, digest, leafIndex);
    const createdAt = new Date().toISOString();
    return { leafIndex, prevHash, entryHash, createdAt };
  }

  private insertPreparedLogEntry(
    eventType: string,
    digest: string,
    log: { leafIndex: number; prevHash: string; entryHash: string; createdAt: string }
  ): void {
    this.ctx.storage.sql.exec(
      'INSERT INTO transparency_log (leaf_index, event_type, digest, prev_hash, entry_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      log.leafIndex,
      eventType,
      digest,
      log.prevHash,
      log.entryHash,
      log.createdAt
    );
  }

  async sealVerdict(
    eventType: string,
    digest: string
  ): Promise<{ leafIndex: number; prevHash: string; entryHash: string; createdAt: string }> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const log = await this.prepareNextLogEntry(eventType, digest);
      this.ctx.storage.transactionSync(() => {
        this.insertPreparedLogEntry(eventType, digest, log);
      });
      return log;
    });
  }

  async burnNullifierAndAppend(params: {
    nullifier: string;
    commitment: string;
    orderAmount: number;
    unitScale: number;
    passportJson: string;
    digest: string;
  }): Promise<
    | { ok: true; leafIndex: number; entryHash: string; prevHash: string; burnedAt: string }
    | { ok: false; status: 409; error: 'DOUBLE_SPEND_NULLIFIER_REJECTED' }
  > {
    return this.ctx.blockConcurrencyWhile(async () => {
      const preCheck = this.ctx.storage.sql
        .exec<{ nullifier: string }>('SELECT nullifier FROM nullifiers WHERE nullifier = ?', params.nullifier)
        .toArray();
      if (preCheck.length > 0) {
        return { ok: false, status: 409, error: 'DOUBLE_SPEND_NULLIFIER_REJECTED' };
      }
      const log = await this.prepareNextLogEntry('ZK_BLIND_CLEAR', params.digest);
      const result = this.ctx.storage.transactionSync(() => {
        const existing = this.ctx.storage.sql
          .exec<{ nullifier: string }>('SELECT nullifier FROM nullifiers WHERE nullifier = ?', params.nullifier)
          .toArray();
        if (existing.length > 0) {
          return { ok: false as const, status: 409 as const, error: 'DOUBLE_SPEND_NULLIFIER_REJECTED' as const };
        }
        this.insertPreparedLogEntry('ZK_BLIND_CLEAR', params.digest, log);
        this.ctx.storage.sql.exec(
          'INSERT INTO nullifiers (nullifier, commitment, order_amount, unit_scale, burned_at, leaf_index) VALUES (?, ?, ?, ?, ?, ?)',
          params.nullifier,
          params.commitment,
          params.orderAmount,
          params.unitScale,
          log.createdAt,
          log.leafIndex
        );
        this.ctx.storage.sql.exec(
          'INSERT INTO passports (nullifier, payload_json, created_at) VALUES (?, ?, ?)',
          params.nullifier,
          params.passportJson,
          log.createdAt
        );
        return {
          ok: true as const,
          leafIndex: log.leafIndex,
          entryHash: log.entryHash,
          prevHash: log.prevHash,
          burnedAt: log.createdAt,
        };
      });
      return result;
    });
  }

  async getPassport(nullifier: string): Promise<string | null> {
    const rows = this.ctx.storage.sql
      .exec<{ payload_json: string }>('SELECT payload_json FROM passports WHERE nullifier = ?', nullifier)
      .toArray();
    return rows.length > 0 ? String(rows[0].payload_json) : null;
  }

  async consumeTapNonce(
    nonce: string,
    nowMs: number,
    ttlMs: number,
    digest: string
  ): Promise<
    | { ok: true; leafIndex: number; entryHash: string }
    | { ok: false; status: 403; error: 'TAP_NONCE_REPLAY' }
  > {
    return this.ctx.blockConcurrencyWhile(async () => {
      const log = await this.prepareNextLogEntry('TAP_VERIFIED', digest);
      return this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec('DELETE FROM tap_nonces WHERE expires_at <= ?', nowMs);
        const existing = this.ctx.storage.sql
          .exec<{ nonce: string }>('SELECT nonce FROM tap_nonces WHERE nonce = ?', nonce)
          .toArray();
        if (existing.length > 0) {
          return { ok: false as const, status: 403 as const, error: 'TAP_NONCE_REPLAY' as const };
        }
        this.ctx.storage.sql.exec(
          'INSERT INTO tap_nonces (nonce, expires_at) VALUES (?, ?)',
          nonce,
          nowMs + ttlMs
        );
        this.insertPreparedLogEntry('TAP_VERIFIED', digest, log);
        return { ok: true as const, leafIndex: log.leafIndex, entryHash: log.entryHash };
      });
    });
  }

  async incrementQuota(
    quotaKey: string,
    dayUtc: string,
    limit: number
  ): Promise<{ allowed: boolean; count: number }> {
    return this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql
        .exec<{ day_utc: string; count: number }>(
          'SELECT day_utc, count FROM daily_quotas WHERE quota_key = ?',
          quotaKey
        )
        .toArray();
      if (rows.length === 0 || String(rows[0].day_utc) !== dayUtc) {
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO daily_quotas (quota_key, day_utc, count) VALUES (?, ?, 1)',
          quotaKey,
          dayUtc
        );
        return { allowed: true, count: 1 };
      }
      const current = Number(rows[0].count);
      if (current >= limit) {
        return { allowed: false, count: current };
      }
      const next = current + 1;
      this.ctx.storage.sql.exec(
        'UPDATE daily_quotas SET count = ? WHERE quota_key = ?',
        next,
        quotaKey
      );
      return { allowed: true, count: next };
    });
  }

  async getTransparencyHead(): Promise<TransparencyHead> {
    const rows = this.ctx.storage.sql
      .exec<{ leaf_index: number; entry_hash: string; created_at: string }>(
        'SELECT leaf_index, entry_hash, created_at FROM transparency_log ORDER BY leaf_index DESC LIMIT 1'
      )
      .toArray();
    if (rows.length === 0) {
      return { treeSize: 0, rootHash: GENESIS_HASH, updatedAt: new Date(0).toISOString() };
    }
    return {
      treeSize: Number(rows[0].leaf_index),
      rootHash: String(rows[0].entry_hash),
      updatedAt: String(rows[0].created_at),
    };
  }

  async getInclusionEntry(
    leafIndex: number
  ): Promise<(TransparencyEntry & { nextEntryHash: string | null }) | null> {
    const rows = this.ctx.storage.sql
      .exec<{
        leaf_index: number;
        event_type: string;
        digest: string;
        prev_hash: string;
        entry_hash: string;
        created_at: string;
      }>(
        'SELECT leaf_index, event_type, digest, prev_hash, entry_hash, created_at FROM transparency_log WHERE leaf_index = ?',
        leafIndex
      )
      .toArray();
    if (rows.length === 0) return null;
    const nextRows = this.ctx.storage.sql
      .exec<{ entry_hash: string }>(
        'SELECT entry_hash FROM transparency_log WHERE leaf_index = ?',
        leafIndex + 1
      )
      .toArray();
    const row = rows[0];
    return {
      leafIndex: Number(row.leaf_index),
      eventType: String(row.event_type),
      digest: String(row.digest),
      prevHash: String(row.prev_hash),
      entryHash: String(row.entry_hash),
      createdAt: String(row.created_at),
      nextEntryHash: nextRows.length > 0 ? String(nextRows[0].entry_hash) : null,
    };
  }

  private async ensureKemState(): Promise<ActiveKemState> {
    if (!this.kemState) {
      this.kemState = await createKemState();
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO kem_keys (key_id, public_jwk, private_jwk, created_at) VALUES (?, ?, ?, ?)',
        this.kemState.keyId,
        JSON.stringify(this.kemState.publicKeyJwk),
        null,
        new Date().toISOString()
      );
    }
    return this.kemState;
  }

  async getKemPublicKey(): Promise<KemPublicKeyInfo> {
    const state = await this.ensureKemState();
    return {
      algorithm: 'ML-KEM-768',
      standard: 'NIST FIPS 203',
      keyId: state.keyId,
      publicKeyJwk: state.publicKeyJwk,
      mode: state.mode,
    };
  }

  async decapsulateAndVerify(params: {
    keyId: string;
    kemCiphertextB64: string;
    ivB64: string;
    encryptedPayloadB64: string;
  }): Promise<
    | { ok: true; payload: unknown; mode: 'native-webcrypto' | 'test-fallback' }
    | {
        ok: false;
        status: 400 | 403 | 409;
        error: string;
        keyId?: string;
        publicKeyJwk?: JsonWebKey | Record<string, string>;
        algorithm?: 'ML-KEM-768';
        mode?: 'native-webcrypto' | 'test-fallback';
      }
  > {
    const state = await this.ensureKemState();
    return decapsulatePayloadWithState(state, params);
  }
}

// In-memory fallbacks strictly for local Vitest unit tests where SENTINEL_LEDGER is undefined
const memoryLog: TransparencyEntry[] = [];
let memoryKemState: ActiveKemState | undefined;

export function resetConsensusFallbackForTests(): void {
  memoryLog.length = 0;
  memoryKemState = undefined;
}

export async function appendMemoryTransparencyLeaf(
  eventType: string,
  digest: string
): Promise<TransparencyEntry> {
  const prevHash = memoryLog.length > 0 ? memoryLog[memoryLog.length - 1].entryHash : GENESIS_HASH;
  const leafIndex = memoryLog.length + 1;
  const entryHash = await computeTransparencyEntryHash(prevHash, eventType, digest, leafIndex);
  const entry: TransparencyEntry = {
    leafIndex,
    eventType,
    digest,
    prevHash,
    entryHash,
    createdAt: new Date().toISOString(),
  };
  memoryLog.push(entry);
  return entry;
}

export function getMemoryTransparencyHead(): TransparencyHead {
  if (memoryLog.length === 0) {
    return { treeSize: 0, rootHash: GENESIS_HASH, updatedAt: new Date(0).toISOString() };
  }
  const last = memoryLog[memoryLog.length - 1];
  return {
    treeSize: last.leafIndex,
    rootHash: last.entryHash,
    updatedAt: last.createdAt,
  };
}

export function getMemoryInclusionEntry(
  leafIndex: number
): (TransparencyEntry & { nextEntryHash: string | null }) | null {
  const idx = leafIndex - 1;
  if (idx < 0 || idx >= memoryLog.length) return null;
  const entry = memoryLog[idx];
  const next = idx + 1 < memoryLog.length ? memoryLog[idx + 1].entryHash : null;
  return { ...entry, nextEntryHash: next };
}

export async function getMemoryKemPublicKey(): Promise<KemPublicKeyInfo> {
  if (!memoryKemState) {
    memoryKemState = await createKemState();
  }
  return {
    algorithm: 'ML-KEM-768',
    standard: 'NIST FIPS 203',
    keyId: memoryKemState.keyId,
    publicKeyJwk: memoryKemState.publicKeyJwk,
    mode: memoryKemState.mode,
  };
}

export async function decapsulateMemorySealedPayload(params: {
  keyId: string;
  kemCiphertextB64: string;
  ivB64: string;
  encryptedPayloadB64: string;
}) {
  if (!memoryKemState) {
    memoryKemState = await createKemState();
  }
  return decapsulatePayloadWithState(memoryKemState, params);
}

export function getConsensusLedgerStub(env?: {
  SENTINEL_LEDGER?: ConsensusLedgerBinding;
}): SentinelConsensusLedgerStub | null {
  if (env?.SENTINEL_LEDGER) {
    const id = env.SENTINEL_LEDGER.idFromName('global');
    return env.SENTINEL_LEDGER.get(id);
  }
  if (isVitestRuntime()) {
    return null;
  }
  throw new LedgerUnavailableError();
}
