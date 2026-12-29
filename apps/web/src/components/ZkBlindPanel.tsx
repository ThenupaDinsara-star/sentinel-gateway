import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from 'lucide-react';
import { type Locale } from '../i18n/index';
import { getApiBaseUrl, resolveApiUrl } from '../lib/api';
import { proveZkCapClient, sha256HexClient } from '../lib/zkClientProver';
import { useSentinelWebMcp } from '../hooks/useSentinelWebMcp';

const PUBLIC_ORIGIN = 'https://sentinel-gateway.acrn-vault.workers.dev';
const HKDF_INFO = 'SENTINEL_ML_KEM_768_AES_GCM_V4';

function zkApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (base) return resolveApiUrl(path);
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    return resolveApiUrl(path);
  }
  return `${PUBLIC_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`;
}

function makeNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `zk-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `zk-${Math.random().toString(36).slice(2, 12)}`;
}

function truncHex(v: string | undefined | null, head = 12, tail = 8): string {
  if (!v) return '—';
  if (v.length <= head + tail + 3) return v;
  return `${v.slice(0, head)}…${v.slice(-tail)}`;
}

function formatUsdUnits(amount: number, unitScale: number): string {
  if (!Number.isFinite(amount) || !Number.isFinite(unitScale) || unitScale <= 0) return '$0.00';
  if (unitScale === 100) return `$${(amount / 100).toFixed(2)}`;
  return `$${amount.toLocaleString('en-US')}`;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

interface BlindPayload {
  commitment: string;
  orderAmount: number;
  unitScale: number;
  spendNonce: string;
  nullifier: string;
  proof: Record<string, unknown>;
}

interface PqcReceipt {
  standard: string;
  algorithm: string;
  implementation: string;
  publicKey: Record<string, unknown>;
  signature: string;
}

interface VerifyResponse {
  verified: boolean;
  blindCleared?: boolean;
  leakedCapBits?: number;
  protocol?: string;
  nullifier?: string;
  pqcReceipt?: PqcReceipt;
  passportUrl?: string;
  badgeUrl?: string;
  error?: string;
}

interface LedgerHead {
  protocol: string;
  consistency: string;
  treeSize: number;
  rootHash: string;
  updatedAt: string;
  pqcReceipt?: PqcReceipt;
}

interface LedgerEntry {
  leafIndex: number;
  eventType: string;
  digest: string;
  prevHash: string;
  entryHash: string;
  createdAt: string;
  nextEntryHash: string | null;
}

interface KemKeyInfo {
  algorithm: string;
  standard: string;
  keyId: string;
  publicKeyJwk: JsonWebKey & Record<string, unknown>;
  mode: string;
}

interface HealthInfo {
  status: string;
  ledgerBound: boolean;
  saasDbBound?: boolean;
  consistency: string;
  pqcDsaMode: string;
  pqcKemMode: string;
  treasuryConfigured: boolean;
  mppVerifierConfigured: boolean;
  polarMode?: string;
}

interface RaceAttempt {
  lane: string;
  status: number;
  ms: number;
  code: string;
}

export function ZkBlindPanel({ locale }: { locale: Locale }) {
  const isAr = locale === 'ar';

  const [proverMode, setProverMode] = useState<'local' | 'sandbox'>('local');
  const [secretMaxCap, setSecretMaxCap] = useState(50000);
  const [orderAmount, setOrderAmount] = useState(12500);
  const [unitScale, setUnitScale] = useState(100);
  const [spendNonce, setSpendNonce] = useState(makeNonce);

  const [savedBlind, setSavedBlind] = useState<BlindPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [proveMs, setProveMs] = useState<number | null>(null);
  const [verifyMs, setVerifyMs] = useState<number | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<number | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [raceResults, setRaceResults] = useState<RaceAttempt[] | null>(null);

  const [passportOpen, setPassportOpen] = useState(false);
  const [passportJson, setPassportJson] = useState<string | null>(null);
  const [passportErr, setPassportErr] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [ledgerHead, setLedgerHead] = useState<LedgerHead | null>(null);
  const [kemKey, setKemKey] = useState<KemKeyInfo | null>(null);
  const [leafInput, setLeafInput] = useState('1');
  const [ledgerEntry, setLedgerEntry] = useState<LedgerEntry | null>(null);
  const [entryErr, setEntryErr] = useState<string | null>(null);
  const [chainAuditMsg, setChainAuditMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [kemNote, setKemNote] = useState<string | null>(null);

  const refreshLedgerAndKem = useCallback(async (): Promise<LedgerHead | null> => {
    try {
      const [healthRes, headRes, kemRes] = await Promise.all([
        fetch(zkApiUrl('/api/v4/health')),
        fetch(zkApiUrl('/api/v4/ledger/head')),
        fetch(zkApiUrl('/api/v4/pqc/kem-key')),
      ]);
      if (healthRes.ok) {
        setHealth((await healthRes.json()) as HealthInfo);
      }
      let latestHead: LedgerHead | null = null;
      if (headRes.ok) {
        latestHead = (await headRes.json()) as LedgerHead;
        setLedgerHead(latestHead);
        if (latestHead.treeSize > 0) {
          setLeafInput(String(latestHead.treeSize));
        }
      }
      if (kemRes.ok) {
        setKemKey((await kemRes.json()) as KemKeyInfo);
      }
      return latestHead;
    } catch {
      return null;
    }
  }, []);

  const inspectEntry = useCallback(async (idx: number): Promise<LedgerEntry | null> => {
    setEntryErr(null);
    const res = await fetch(zkApiUrl(`/api/v4/ledger/entry/${idx}`));
    if (!res.ok) {
      setLedgerEntry(null);
      setEntryErr(`HTTP ${res.status}`);
      return null;
    }
    const entry = (await res.json()) as LedgerEntry;
    setLedgerEntry(entry);
    setLeafInput(String(idx));
    return entry;
  }, []);

  useEffect(() => {
    void refreshLedgerAndKem();
  }, [refreshLedgerAndKem]);

  const submitBlindVerify = useCallback(
    async (payload: BlindPayload): Promise<VerifyResponse> => {
      const t0 = performance.now();
      const res = await fetch(zkApiUrl('/api/v4/zk/verify-cap'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setVerifyMs(Math.round(performance.now() - t0));
      setVerifyStatus(res.status);
      const data = (await res.json()) as VerifyResponse;
      setVerifyResult(data);
      if (res.ok && data.verified) {
        void refreshLedgerAndKem();
      }
      return data;
    },
    [refreshLedgerAndKem]
  );

  const webMcp = useSentinelWebMcp({
    onGetLedgerHead: refreshLedgerAndKem,
    onInspectLedgerEntry: inspectEntry,
    onVerifyZkMandate: submitBlindVerify,
  });

  const headroom = Math.floor((secretMaxCap - orderAmount) / Math.max(1, unitScale));
  const validationError = useMemo(() => {
    if (!Number.isFinite(secretMaxCap) || !Number.isFinite(orderAmount) || unitScale < 1) {
      return isAr ? 'معلمات الإدخال غير صالحة.' : 'Invalid numeric parameters.';
    }
    if (orderAmount > secretMaxCap) {
      return isAr
        ? 'مبلغ الطلب يتجاوز الحد الأقصى السري (orderAmount > secretMaxCap).'
        : 'Order amount exceeds secretMaxCap.';
    }
    if (headroom > 4095) {
      return isAr
        ? `الهامش (${headroom}) يتجاوز حد 12 بت (4095). ارفع unitScale.`
        : `Headroom (${headroom}) exceeds 12-bit max (4095). Increase unitScale.`;
    }
    return null;
  }, [secretMaxCap, orderAmount, unitScale, headroom, isAr]);

  const handleProveAndClear = async () => {
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setRaceResults(null);
    setPassportOpen(false);
    setPassportJson(null);
    setPassportErr(null);
    try {
      const t0 = performance.now();
      let blindOnly: BlindPayload;
      if (proverMode === 'local') {
        const proved = await proveZkCapClient({
          secretMaxCap,
          orderAmount,
          unitScale,
          spendNonce,
        });
        setProveMs(Math.round(performance.now() - t0));
        blindOnly = {
          commitment: proved.commitment,
          orderAmount: proved.orderAmount,
          unitScale: proved.unitScale,
          spendNonce: proved.spendNonce,
          nullifier: proved.nullifier,
          proof: proved.proof,
        };
      } else {
        const proveRes = await fetch(zkApiUrl('/api/v4/zk/prove-cap'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ secretMaxCap, orderAmount, unitScale, spendNonce }),
        });
        setProveMs(Math.round(performance.now() - t0));
        const proved = (await proveRes.json()) as BlindPayload & { error?: string };
        if (!proveRes.ok) {
          setErrorMsg(proved.error || `HTTP ${proveRes.status}`);
          return;
        }
        blindOnly = {
          commitment: proved.commitment,
          orderAmount: proved.orderAmount,
          unitScale: proved.unitScale,
          spendNonce: proved.spendNonce,
          nullifier: proved.nullifier,
          proof: proved.proof,
        };
      }
      setSavedBlind(blindOnly);
      await submitBlindVerify(blindOnly);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZK request failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRace2x = async () => {
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setRaceResults(null);
    try {
      const raceNonce = makeNonce();
      setSpendNonce(raceNonce);
      const proved = await proveZkCapClient({
        secretMaxCap,
        orderAmount,
        unitScale,
        spendNonce: raceNonce,
      });
      const blindOnly: BlindPayload = {
        commitment: proved.commitment,
        orderAmount: proved.orderAmount,
        unitScale: proved.unitScale,
        spendNonce: proved.spendNonce,
        nullifier: proved.nullifier,
        proof: proved.proof,
      };
      setSavedBlind(blindOnly);
      const fire = async (lane: string): Promise<RaceAttempt> => {
        const t0 = performance.now();
        const res = await fetch(zkApiUrl('/api/v4/zk/verify-cap'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(blindOnly),
        });
        const data = (await res.json()) as VerifyResponse;
        return {
          lane,
          status: res.status,
          ms: Math.round(performance.now() - t0),
          code: data.verified ? 'CLEARED' : data.error || 'REJECTED',
        };
      };
      const results = await Promise.all([fire('Req #1'), fire('Req #2')]);
      setRaceResults(results);
      void refreshLedgerAndKem();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Race test failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAuditHashChain = async () => {
    setChainAuditMsg(null);
    try {
      const head = await refreshLedgerAndKem();
      const size = head?.treeSize ?? ledgerHead?.treeSize ?? 0;
      if (size < 1) {
        setChainAuditMsg({ ok: false, text: 'Ledger is empty (treeSize=0).' });
        return;
      }
      const start = Math.max(1, size - 9);
      const indices = Array.from({ length: size - start + 1 }, (_, k) => start + k);
      const entries = await Promise.all(
        indices.map(async (idx) => {
          const r = await fetch(zkApiUrl(`/api/v4/ledger/entry/${idx}`));
          return r.ok ? ((await r.json()) as LedgerEntry) : null;
        })
      );
      for (let i = 0; i < entries.length; i++) {
        const cur = entries[i];
        if (!cur) {
          setChainAuditMsg({ ok: false, text: `Missing leaf #${indices[i]}` });
          return;
        }
        const expectedHash = await sha256HexClient(
          `${cur.prevHash}|${cur.eventType}|${cur.digest}|${cur.leafIndex}`
        );
        if (expectedHash !== cur.entryHash) {
          setChainAuditMsg({ ok: false, text: `Hash mismatch at leaf #${cur.leafIndex}` });
          return;
        }
        if (i === 0 && cur.leafIndex === 1 && cur.prevHash !== '0'.repeat(64)) {
          setChainAuditMsg({ ok: false, text: 'Invalid genesis prevHash at leaf #1' });
          return;
        }
        if (i > 0 && cur.prevHash !== entries[i - 1]!.entryHash) {
          setChainAuditMsg({ ok: false, text: `Broken prevHash link at leaf #${cur.leafIndex}` });
          return;
        }
      }
      setChainAuditMsg({
        ok: true,
        text: `CHAIN VERIFIED (${entries.length} consecutive leaves: #${start}..#${size})`,
      });
    } catch (err) {
      setChainAuditMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Chain audit failed',
      });
    }
  };

  const handleReplay = async () => {
    if (!savedBlind) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await submitBlindVerify(savedBlind);
    } finally {
      setBusy(false);
    }
  };

  const handleTamper = async () => {
    if (!savedBlind) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await submitBlindVerify({
        ...savedBlind,
        orderAmount: savedBlind.orderAmount + savedBlind.unitScale,
      });
    } finally {
      setBusy(false);
    }
  };

  const togglePassport = async () => {
    if (!verifyResult?.passportUrl) return;
    const next = !passportOpen;
    setPassportOpen(next);
    if (!next) return;
    setPassportErr(null);
    try {
      const res = await fetch(zkApiUrl(`/api/v4/zk/passport/${verifyResult.nullifier}`));
      if (!res.ok) {
        setPassportErr(`HTTP ${res.status} — Passport not cached in isolate`);
        setPassportJson(null);
        return;
      }
      setPassportJson(JSON.stringify(await res.json(), null, 2));
    } catch (err) {
      setPassportErr(err instanceof Error ? err.message : 'Fetch failed');
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const testKemEnvelope = async () => {
    setKemNote(null);
    const subtleCtor =
      typeof SubtleCrypto !== 'undefined'
        ? (SubtleCrypto as unknown as { supports?: (op: string, alg: string) => boolean })
        : undefined;
    if (
      !subtleCtor ||
      typeof subtleCtor.supports !== 'function' ||
      !subtleCtor.supports('encapsulateBits', 'ML-KEM-768')
    ) {
      setKemNote(
        isAr
          ? 'المتصفح لا يدعم WebCrypto ML-KEM-768 الخام؛ الخادم نشط بوضع native-webcrypto على /api/v4/pqc/kem-key و /api/v4/pqc/sealed-verify.'
          : 'Browser lacks raw WebCrypto ML-KEM-768; server-side native-webcrypto ML-KEM-768 is active at /api/v4/pqc/kem-key and /api/v4/pqc/sealed-verify.'
      );
      return;
    }
    if (!kemKey) return;
    try {
      const pubKey = await crypto.subtle.importKey(
        'jwk',
        kemKey.publicKeyJwk,
        'ML-KEM-768' as unknown as AlgorithmIdentifier,
        false,
        ['encapsulateBits'] as unknown as KeyUsage[]
      );
      const { sharedKey, ciphertext } = await (
        crypto.subtle as unknown as {
          encapsulateBits: (
            alg: string,
            key: CryptoKey
          ) => Promise<{ sharedKey: ArrayBuffer; ciphertext: ArrayBuffer }>;
        }
      ).encapsulateBits('ML-KEM-768', pubKey);
      const hkdf = await crypto.subtle.importKey('raw', sharedKey, 'HKDF', false, ['deriveKey']);
      const aesKey = await crypto.subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: new Uint8Array(32),
          info: new TextEncoder().encode(HKDF_INFO),
        },
        hkdf,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const payload = savedBlind ?? { ping: 'sentinel-ml-kem-768', ts: Date.now() };
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        new TextEncoder().encode(JSON.stringify(payload))
      );
      const res = await fetch(zkApiUrl('/api/v4/pqc/sealed-verify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyId: kemKey.keyId,
          kemCiphertextB64: toBase64(new Uint8Array(ciphertext)),
          ivB64: toBase64(iv),
          encryptedPayloadB64: toBase64(new Uint8Array(encrypted)),
        }),
      });
      const data = (await res.json()) as {
        decryptedAndVerified?: boolean;
        kemAlgorithm?: string;
        error?: string;
      };
      setKemNote(
        res.ok
          ? `HTTP ${res.status}: decryptedAndVerified=${String(data.decryptedAndVerified)} (${data.kemAlgorithm})`
          : `HTTP ${res.status}: ${data.error}`
      );
    } catch (err) {
      setKemNote(err instanceof Error ? err.message : 'ML-KEM-768 envelope failed');
    }
  };

  const wirePreview = useMemo(() => {
    if (savedBlind) {
      return JSON.stringify(
        {
          commitment: savedBlind.commitment,
          orderAmount: savedBlind.orderAmount,
          unitScale: savedBlind.unitScale,
          spendNonce: savedBlind.spendNonce,
          nullifier: savedBlind.nullifier,
          proof: { domain: 'SENTINEL_ZK_CDS94_V4', bitProofs: '[12x CDS94 Sigma OR-proofs]' },
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        commitment: '<ristretto255-point-hex>',
        orderAmount,
        unitScale,
        spendNonce,
        nullifier: '<sha256-nullifier-hex>',
        proof: { domain: 'SENTINEL_ZK_CDS94_V4', bitProofs: '[12x CDS94 Sigma OR-proofs]' },
      },
      null,
      2
    );
  }, [savedBlind, orderAmount, unitScale, spendNonce]);

  return (
    <section
      id="zk-blind-console"
      aria-label={isAr ? 'وحدة الإثبات الصفري والدفتر الكمومي' : 'ZK-Blind & Quantum Ledger Console'}
      className="rounded-xl border border-border-strong bg-surface p-4 md:p-5 space-y-4 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Lock className="w-4 h-4 text-pass shrink-0" />
          <h2 className="text-sm font-semibold text-fg truncate">
            {isAr
              ? 'التسوية العمياء بدون معرفة + الدفتر الكمومي SQLite'
              : 'ZK-Blind Cap Clearing + Post-Quantum SQLite Ledger'}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]" dir="ltr">
          <span className="px-2 py-0.5 rounded-full bg-pass/10 text-pass border border-pass/30 font-medium">
            {health?.ledgerBound ? 'SQLite DO Bound' : 'Test Memory'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-elevated text-fg-dim border border-border font-medium">
            D1 DB: {health?.saasDbBound ? 'Bound' : 'Standby'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-elevated text-fg-dim border border-border font-medium">
            Polar: {health?.polarMode ?? 'unconfigured'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-pass/10 text-pass border border-pass/30 font-medium">
            ML-DSA-65 {health?.pqcDsaMode ?? 'native'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-pass/10 text-pass border border-pass/30 font-medium">
            ML-KEM-768 {health?.pqcKemMode ?? 'native'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-elevated text-fg-dim border border-border font-medium">
            Base USDC: {health?.treasuryConfigured ? 'Live' : 'Sandbox'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-elevated text-fg-dim border border-border font-medium">
            MPP Verifier: {health?.mppVerifierConfigured ? 'Active' : 'Fail-Closed'}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full border font-medium ${
              webMcp.status === 'active'
                ? 'bg-pass/10 text-pass border-pass/30'
                : 'bg-elevated text-fg-dim border-border'
            }`}
          >
            {webMcp.status === 'active' ? `WebMCP Active (${webMcp.toolCount})` : 'WebMCP Standby'}
          </span>
        </div>
      </div>

      {/* Prover Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-xs">
        <span className="text-fg-muted font-medium">
          {isAr ? 'وضع المُثبِت:' : 'Prover Mode:'}
        </span>
        <div className="inline-flex rounded-md border border-border bg-surface p-0.5 gap-1">
          <button
            type="button"
            onClick={() => setProverMode('local')}
            className={`px-2.5 py-1 rounded text-[11px] font-medium ${
              proverMode === 'local' ? 'bg-pass/15 text-pass' : 'text-fg-muted hover:text-fg'
            }`}
          >
            {isAr
              ? 'المتصفح المحلي (ZK حقيقي — الحد لا يغادر المتصفح)'
              : 'Local Browser (True ZK — Cap Never Sent)'}
          </button>
          <button
            type="button"
            onClick={() => setProverMode('sandbox')}
            className={`px-2.5 py-1 rounded text-[11px] font-medium ${
              proverMode === 'sandbox' ? 'bg-hold/15 text-hold' : 'text-fg-muted hover:text-fg'
            }`}
          >
            {isAr ? 'مساعد الخادم (/prove-cap)' : 'Server Sandbox Helper (/prove-cap)'}
          </button>
        </div>
      </div>

      {/* Inputs + Wire Boundary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block text-xs space-y-1">
              <span className="flex items-center justify-between gap-1 text-fg-muted">
                <span>{isAr ? 'الحد الأقصى السري' : 'Secret Max Cap'}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-hold/15 text-hold">
                  {isAr ? 'مخفي عن المتحقق' : 'hidden from verifier'}
                </span>
              </span>
              <input
                type="number"
                dir="ltr"
                value={secretMaxCap}
                onChange={(e) => setSecretMaxCap(Number(e.target.value))}
                className="w-full rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs text-fg font-mono"
              />
              <span className="block text-[10px] text-fg-dim" dir="ltr">
                {formatUsdUnits(secretMaxCap, unitScale)}
              </span>
            </label>

            <label className="block text-xs space-y-1">
              <span className="text-fg-muted block">{isAr ? 'مبلغ الطلب' : 'Order Amount'}</span>
              <input
                type="number"
                dir="ltr"
                value={orderAmount}
                onChange={(e) => setOrderAmount(Number(e.target.value))}
                className="w-full rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs text-fg font-mono"
              />
              <span className="block text-[10px] text-fg-dim" dir="ltr">
                {formatUsdUnits(orderAmount, unitScale)}
              </span>
            </label>

            <label className="block text-xs space-y-1">
              <span className="text-fg-muted block">{isAr ? 'مقياس الوحدة' : 'Unit Scale'}</span>
              <input
                type="number"
                dir="ltr"
                min={1}
                value={unitScale}
                onChange={(e) => setUnitScale(Math.max(1, Number(e.target.value)))}
                className="w-full rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs text-fg font-mono"
              />
            </label>

            <label className="block text-xs space-y-1">
              <span className="text-fg-muted block">{isAr ? 'رقم الإنفاق العشوائي' : 'Spend Nonce'}</span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  dir="ltr"
                  value={spendNonce}
                  onChange={(e) => setSpendNonce(e.target.value)}
                  className="w-full min-w-0 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs text-fg font-mono"
                />
                <button
                  type="button"
                  onClick={() => setSpendNonce(makeNonce())}
                  className="shrink-0 rounded-lg border border-border bg-elevated px-2 py-1.5 text-[11px] text-fg-muted hover:text-fg"
                >
                  {isAr ? 'تجديد' : 'Regenerate'}
                </button>
              </div>
            </label>
          </div>

          <p className="text-[11px] text-fg-dim">
            {proverMode === 'local'
              ? isAr
                ? 'المتصفح المحلي: يتم حساب Ristretto255 + CDS94 محلياً؛ 0 بايت من secretMaxCap يُرسل للشبكة.'
                : 'Local Browser: Ristretto255 + CDS94 proofs are computed locally; 0 bytes of secretMaxCap leave your tab.'
              : isAr
                ? 'ملاحظة: يعمل /api/v4/zk/prove-cap كمساعد sandbox؛ يتحقق /api/v4/zk/verify-cap من الحقول العمياء فقط.'
                : 'Sandbox Helper: /api/v4/zk/prove-cap generates the proof; /api/v4/zk/verify-cap receives ONLY the blind fields.'}
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleProveAndClear()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-pass/15 hover:bg-pass/25 border border-pass/40 px-3 py-1.5 text-xs font-medium text-pass disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {isAr ? 'إثبات وتسوية عمياء' : 'Prove & Blind-Clear'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRace2x()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-hold/15 hover:bg-hold/25 border border-hold/40 px-3 py-1.5 text-xs font-medium text-hold disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              {isAr ? 'سباق متزامن 2x' : 'Race 2x Simultaneous'}
            </button>
            <button
              type="button"
              disabled={busy || !savedBlind}
              onClick={() => void handleReplay()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-surface border border-border px-3 py-1.5 text-xs font-medium text-fg disabled:opacity-40"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isAr ? 'إعادة الإرسال (409)' : 'Replay Nullifier (409 Test)'}
            </button>
            <button
              type="button"
              disabled={busy || !savedBlind}
              onClick={() => void handleTamper()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-block/10 hover:bg-block/20 border border-block/30 px-3 py-1.5 text-xs font-medium text-block disabled:opacity-40"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              {isAr ? 'تلاعب بالمبلغ +1 (403)' : 'Tamper Amount +1 (403 Test)'}
            </button>
          </div>

          {raceResults && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono" dir="ltr">
              {raceResults.map((r) => (
                <div
                  key={r.lane}
                  className={`rounded border px-2.5 py-1.5 ${
                    r.status === 200
                      ? 'border-pass/40 bg-pass/10 text-pass'
                      : 'border-block/40 bg-block/10 text-block'
                  }`}
                >
                  {r.lane}: HTTP {r.status} · {r.code} ({r.ms}ms)
                </div>
              ))}
            </div>
          )}

          {(validationError || errorMsg) && (
            <div className="rounded-lg border border-block/40 bg-block/10 px-3 py-2 text-xs text-block flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg || validationError}</span>
            </div>
          )}
        </div>

        <div className="space-y-1.5 min-w-0">
          <div className="text-[11px] font-medium text-fg-muted">
            {isAr ? 'حمولة التحقق المرسلة إلى /api/v4/zk/verify-cap' : 'Outgoing /api/v4/zk/verify-cap Wire Payload (Zero secretMaxCap)'}
          </div>
          <pre
            dir="ltr"
            className="rounded-lg border border-border bg-elevated p-2.5 text-[11px] font-mono text-fg-muted overflow-x-auto max-h-48"
          >
            {wirePreview}
          </pre>
        </div>
      </div>

      {/* Live Verification Result + Badge + Passport + Viral Embeds */}
      {verifyResult && (
        <div className="rounded-lg border border-border bg-elevated p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              {verifyResult.verified ? (
                <CheckCircle2 className="w-4 h-4 text-pass shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-block shrink-0" />
              )}
              <span className={verifyResult.verified ? 'font-semibold text-pass' : 'font-semibold text-block'}>
                HTTP {verifyStatus} ·{' '}
                {verifyResult.verified
                  ? `verified=${String(verifyResult.verified)} · blindCleared=${String(verifyResult.blindCleared)} · leakedCapBits=${verifyResult.leakedCapBits ?? 0}`
                  : verifyResult.error || 'REJECTED'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-fg-dim" dir="ltr">
              {proveMs !== null ? `prove ${proveMs}ms · ` : ''}
              {verifyMs !== null ? `verify ${verifyMs}ms` : ''}
            </div>
          </div>

          {verifyResult.verified && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] font-mono" dir="ltr">
                <div className="rounded border border-border bg-surface px-2.5 py-1.5">
                  <span className="text-fg-dim">nullifier: </span>
                  <span className="text-fg">{truncHex(verifyResult.nullifier)}</span>
                </div>
                <div className="rounded border border-border bg-surface px-2.5 py-1.5">
                  <span className="text-fg-dim">ML-DSA-65: </span>
                  <span className="text-pass">{verifyResult.pqcReceipt?.implementation}</span>
                </div>
                <div className="rounded border border-border bg-surface px-2.5 py-1.5">
                  <span className="text-fg-dim">sig: </span>
                  <span className="text-fg">{truncHex(verifyResult.pqcReceipt?.signature, 10, 6)}</span>
                </div>
              </div>

              {verifyResult.badgeUrl && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <img
                    src={verifyResult.badgeUrl}
                    alt="Sentinel Gateway ZK-Blind ML-DSA-65 Verified Badge"
                    className="max-w-full h-auto"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void togglePassport()}
                      className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2.5 py-1 text-[11px] text-fg hover:border-border-strong"
                    >
                      <Eye className="w-3 h-3" />
                      {isAr ? 'عرض جواز السفر JSON' : 'View Passport JSON'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          'html',
                          `<a href="${verifyResult.passportUrl}" target="_blank" rel="noopener noreferrer"><img src="${verifyResult.badgeUrl}" alt="Sentinel Gateway ZK-Blind ML-DSA-65 Verified Badge" /></a>`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-fg-muted hover:text-fg"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedKey === 'html' ? 'Copied' : 'HTML <img>'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          'md',
                          `[![Sentinel ZK-Blind](${verifyResult.badgeUrl})](${verifyResult.passportUrl})`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-fg-muted hover:text-fg"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedKey === 'md' ? 'Copied' : 'Markdown'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          'sdk',
                          `import { SentinelGuard } from "${PUBLIC_ORIGIN}/sdk/sentinel-guard.js";`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-fg-muted hover:text-fg"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedKey === 'sdk' ? 'Copied' : '1-Line SDK'}
                    </button>
                  </div>
                </div>
              )}

              {passportOpen && (
                <div className="space-y-1">
                  {passportErr && <div className="text-xs text-block">{passportErr}</div>}
                  {passportJson && (
                    <pre
                      dir="ltr"
                      className="rounded border border-border bg-surface p-2.5 text-[11px] font-mono text-fg-muted overflow-x-auto max-h-52"
                    >
                      {passportJson}
                    </pre>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Global SQLite Transparency Log & ML-KEM-768 Strip */}
      <div className="rounded-lg border border-border bg-elevated p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-fg flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-pass" />
            {isAr ? 'سجل الشفافية العالمي SQLite ومفتاح ML-KEM-768' : 'Global SQLite Transparency Log & ML-KEM-768 Quantum Key'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshLedgerAndKem()}
              className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] text-fg-muted hover:text-fg"
            >
              <RefreshCw className="w-3 h-3" />
              {isAr ? 'تحديث' : 'Refresh'}
            </button>
            <button
              type="button"
              onClick={() => void handleAuditHashChain()}
              className="inline-flex items-center gap-1 rounded border border-pass/30 bg-pass/10 px-2.5 py-1 text-[11px] font-medium text-pass hover:bg-pass/20"
            >
              <ShieldCheck className="w-3 h-3" />
              {isAr ? 'تدقيق سلسلة التجزئة' : 'Audit Hash Chain'}
            </button>
            <button
              type="button"
              onClick={() => void testKemEnvelope()}
              className="inline-flex items-center gap-1 rounded border border-pass/30 bg-pass/10 px-2.5 py-1 text-[11px] font-medium text-pass hover:bg-pass/20"
            >
              {isAr ? 'اختبار غلاف ML-KEM-768' : 'Test ML-KEM-768 Envelope'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono" dir="ltr">
          <div className="rounded border border-border bg-surface px-2.5 py-2 space-y-0.5">
            <div className="text-fg-dim">
              consistency: <span className="text-fg">{ledgerHead?.consistency ?? '—'}</span> · treeSize:{' '}
              <span className="text-pass">{ledgerHead?.treeSize ?? 0}</span>
            </div>
            <div className="text-fg-dim">
              rootHash: <span className="text-fg">{truncHex(ledgerHead?.rootHash)}</span> · ML-DSA-65:{' '}
              <span className="text-pass">{ledgerHead?.pqcReceipt?.implementation ?? '—'}</span>
            </div>
          </div>

          <div className="rounded border border-border bg-surface px-2.5 py-2 space-y-0.5">
            <div className="text-fg-dim">
              ML-KEM-768 keyId: <span className="text-fg">{kemKey?.keyId ?? '—'}</span> · mode:{' '}
              <span className="text-pass">{kemKey?.mode ?? '—'}</span>
            </div>
            <div className="text-fg-dim">
              jwk: <span className="text-fg">{truncHex(JSON.stringify(kemKey?.publicKeyJwk ?? {}), 28, 8)}</span>
            </div>
          </div>
        </div>

        {chainAuditMsg && (
          <div
            dir="ltr"
            className={`rounded border px-2.5 py-1.5 text-[11px] font-mono ${
              chainAuditMsg.ok
                ? 'border-pass/40 bg-pass/10 text-pass'
                : 'border-block/40 bg-block/10 text-block'
            }`}
          >
            {chainAuditMsg.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-fg-muted">
            <span>{isAr ? 'رقم الورقة:' : 'leafIndex:'}</span>
            <input
              type="number"
              dir="ltr"
              min={1}
              value={leafInput}
              onChange={(e) => setLeafInput(e.target.value)}
              className="w-20 rounded border border-border bg-surface px-2 py-1 text-xs font-mono text-fg"
            />
          </label>
          <button
            type="button"
            onClick={() => void inspectEntry(Number(leafInput))}
            className="rounded border border-border bg-surface px-2.5 py-1 text-[11px] text-fg hover:border-border-strong"
          >
            {isAr ? 'فحص الإدخال' : 'Inspect Entry'}
          </button>
          {entryErr && <span className="text-[11px] text-block">{entryErr}</span>}
        </div>

        {ledgerEntry && (
          <div className="rounded border border-border bg-surface px-2.5 py-2 text-[11px] font-mono text-fg-muted space-y-0.5" dir="ltr">
            <div>
              #{ledgerEntry.leafIndex} · <span className="text-pass">{ledgerEntry.eventType}</span> · {ledgerEntry.createdAt}
            </div>
            <div>
              {truncHex(ledgerEntry.prevHash)} → <span className="text-fg">{truncHex(ledgerEntry.entryHash)}</span>
            </div>
            <div>
              <a
                href={zkApiUrl(`/api/v4/ledger/acr/${ledgerEntry.leafIndex}`)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-pass hover:underline"
              >
                SCITT-ACR JSON (/api/v4/ledger/acr/{ledgerEntry.leafIndex})
              </a>
            </div>
          </div>
        )}

        {kemNote && (
          <div className="rounded border border-border bg-surface px-2.5 py-1.5 text-[11px] text-fg-muted">
            {kemNote}
          </div>
        )}
      </div>
    </section>
  );
}
