import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  GitBranch,
  Download,
  RefreshCw,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { apiRequest, postJson } from '../lib/api';
import { I18N, Ltr, formatNumber, type Locale } from '../i18n/index';
import { Badge, Button, Card, CardHeader, CodeBlock, Disclosure, HashChip, StatTile } from '../components/ui';

interface ProofBundle {
  leafPayload: unknown;
  proof: {
    schema?: string;
    leafIndex: number;
    treeSize: number;
    leafHash: string;
    rootHash: string;
    auditPath: string[];
  };
  checkpoint?: Record<string, unknown>;
}

const DEFAULT_EMPTY_PROOF: ProofBundle = {
  leafPayload: {
    schema: 'sentinel-clearing-leaf/v1',
    note: 'Run an audit in Autonomous Agent or Clearing Desk to load a live RFC 6962 proof bundle.',
  },
  proof: {
    schema: 'rfc6962-inclusion/v1',
    leafIndex: 0,
    treeSize: 1,
    leafHash: '',
    rootHash: '',
    auditPath: [],
  },
};

function useDocumentLocale(propLocale?: Locale): Locale {
  const [domLocale, setDomLocale] = useState<Locale>(() =>
    typeof document !== 'undefined' && (document.documentElement.lang === 'ar' || document.documentElement.dir === 'rtl')
      ? 'ar'
      : 'en'
  );
  useEffect(() => {
    if (propLocale) return;
    const root = document.documentElement;
    const sync = () => setDomLocale(root.lang === 'ar' || root.dir === 'rtl' ? 'ar' : 'en');
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ['lang', 'dir'] });
    return () => obs.disconnect();
  }, [propLocale]);
  return propLocale ?? domLocale;
}

export function MerkleVerifier({
  locale: propLocale,
  latestProof,
}: {
  locale?: Locale;
  latestProof?: { leafPayload?: unknown; proof?: unknown; checkpoint?: unknown } | null;
}) {
  const locale = useDocumentLocale(propLocale);
  const ar = locale === 'ar';
  const dict = I18N[locale].t;

  const [bundleJson, setBundleJson] = useState<string>(
    JSON.stringify(
      latestProof?.leafPayload && latestProof?.proof
        ? { leaf_payload: latestProof.leafPayload, proof: latestProof.proof, checkpoint: latestProof.checkpoint }
        : DEFAULT_EMPTY_PROOF,
      null,
      2
    )
  );
  const [tamperOneByte, setTamperOneByte] = useState(false);
  const [verifyResult, setVerifyResult] = useState<Record<string, unknown> | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [checkpoint, setCheckpoint] = useState<Record<string, unknown> | null>(null);
  const [consistencyFrom, setConsistencyFrom] = useState('1');
  const [consistencyRes, setConsistencyRes] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (latestProof?.leafPayload && latestProof?.proof) {
      setBundleJson(
        JSON.stringify(
          { leaf_payload: latestProof.leafPayload, proof: latestProof.proof, checkpoint: latestProof.checkpoint },
          null,
          2
        )
      );
      setTamperOneByte(false);
      setVerifyResult(null);
    }
  }, [latestProof]);

  const fetchCheckpoint = async (from?: string) => {
    const q = from ? `?consistency_from=${encodeURIComponent(from)}` : '';
    const res = await apiRequest<Record<string, unknown>>(`/v1/transparency/checkpoint${q}`);
    if (res.data) setCheckpoint(res.data);
  };

  useEffect(() => {
    void fetchCheckpoint();
  }, []);

  const verifyInclusion = async () => {
    setVerifyError(null);
    setVerifyResult(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(bundleJson);
    } catch {
      setVerifyError(ar ? 'حزمة الإثبات بصيغة JSON غير صالحة.' : 'Invalid proof bundle JSON.');
      return;
    }
    const rawLeaf = parsed.leaf_payload ?? parsed.leafPayload;
    const rawProof = parsed.proof ?? parsed.merkle_proof;
    if (rawLeaf === undefined || !rawProof) {
      setVerifyError(ar ? 'حقل leaf_payload وحقل proof مطلوبان.' : 'Both leaf_payload and proof are required.');
      return;
    }

    let leafToSend: unknown = rawLeaf;
    if (tamperOneByte) {
      if (rawLeaf && typeof rawLeaf === 'object' && !Array.isArray(rawLeaf)) {
        leafToSend = { ...(rawLeaf as Record<string, unknown>), __tampered: 'X' };
      } else {
        leafToSend = `${String(rawLeaf)}!`;
      }
    }

    const res = await postJson<Record<string, unknown>>('/v1/proofs/verify', {
      leaf_payload: leafToSend,
      proof: rawProof,
      checkpoint: parsed.checkpoint,
    });
    if (res.error) setVerifyError(res.error);
    setVerifyResult(res.data);
  };

  const verifyConsistency = async () => {
    setConsistencyRes(null);
    const cp = await apiRequest<Record<string, unknown>>(
      `/v1/transparency/checkpoint?consistency_from=${encodeURIComponent(consistencyFrom)}`
    );
    if (cp.data) setCheckpoint(cp.data);
    const proof = cp.data?.consistency_proof as Record<string, unknown> | undefined;
    if (!proof) {
      setConsistencyRes({
        ok: false,
        error: ar
          ? 'السجل يحتوي أوراقاً أقل من consistency_from. نفّذ فحصين على الأقل.'
          : 'Log has fewer leaves than consistency_from. Run at least 2 scans in Clearing Desk.',
      });
      return;
    }
    const res = await postJson<Record<string, unknown>>('/v1/transparency/verify-consistency', proof);
    setConsistencyRes(res.data);
  };

  const exportDisclosure = () => {
    const blob = new Blob([bundleJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sentinel-inclusion-proof.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  let parsedProof: { leafHash?: string; rootHash?: string; auditPath?: string[]; treeSize?: number; leafIndex?: number } = {};
  try {
    const p = JSON.parse(bundleJson);
    parsedProof = (p.proof ?? p.merkle_proof ?? {}) as typeof parsedProof;
  } catch {
    // ignore while typing
  }

  const auditPath = Array.isArray(parsedProof.auditPath) ? parsedProof.auditPath : [];
  const validFlag = verifyResult?.valid;
  const scheme = String(checkpoint?.signed_mode ?? 'unsigned-checkpoint-sha256');

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <StatTile
          label={dict.merkleTreeSize}
          value={<Ltr className="font-mono">{formatNumber(Number(checkpoint?.tree_size ?? 0), locale, 0)}</Ltr>}
          tone="info"
          sub={<Ltr>RFC 6962 append-only</Ltr>}
        />
        <StatTile
          label={dict.merkleScheme}
          value={<Ltr className="text-[11.5px] font-mono break-all">{scheme}</Ltr>}
          tone={scheme === 'ed25519' ? 'pass' : 'hold'}
          sub={scheme === 'ed25519' ? (ar ? 'موقّع' : 'Signed') : dict.merkleUnsignedNote}
        />
        <StatTile
          label={dict.merkleVerifyInclusion}
          value={
            verifyResult
              ? validFlag
                ? dict.merkleVerified
                : ar
                  ? 'مرفوض'
                  : 'Rejected'
              : '--'
          }
          tone={verifyResult ? (validFlag ? 'pass' : 'block') : 'neutral'}
          sub={tamperOneByte ? (ar ? 'تم تفعيل التلاعب' : 'Tamper mode ON') : ar ? 'تحقق صفري الثقة' : 'Zero-trust check'}
        />
        <StatTile
          label={dict.merkleVerifyConsistency}
          value={
            consistencyRes
              ? consistencyRes.valid
                ? dict.verdictPass
                : dict.verdictFail
              : '--'
          }
          tone={consistencyRes ? (consistencyRes.valid ? 'pass' : 'block') : 'neutral'}
          sub={ar ? 'تحقق بادئة الجذر' : 'Prior root prefix check'}
        />
      </div>

      {/* Interactive SVG Merkle Tree Visualization (Theme-Adaptive) */}
      <Card hero>
        <CardHeader
          title={dict.merkleTitle}
          subtitle={dict.merkleSubtitle}
          icon={<GitBranch className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {parsedProof.rootHash ? <HashChip label="root" value={parsedProof.rootHash} /> : null}
              <Button size="xs" variant="secondary" onClick={exportDisclosure}>
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                {ar ? 'تصدير الإثبات' : 'Export Proof'}
              </Button>
            </div>
          }
        />
        <div dir="ltr" className="p-4 overflow-x-auto">
          <svg
            viewBox="0 0 760 220"
            className="w-full max-w-3xl mx-auto h-auto min-w-[420px]"
          >
            <rect
              x={270}
              y={14}
              width={220}
              height={44}
              rx={8}
              fill={tamperOneByte ? 'rgba(239,68,68,0.12)' : 'rgba(16,185,129,0.12)'}
              stroke={tamperOneByte ? '#EF4444' : '#10B981'}
              strokeWidth={1.3}
            />
            <text
              x={380}
              y={32}
              textAnchor="middle"
              fill="var(--color-fg-dim)"
              fontSize={10}
              fontFamily="monospace"
            >
              MERKLE ROOT (n={parsedProof.treeSize ?? 1})
            </text>
            <text
              x={380}
              y={48}
              textAnchor="middle"
              fill="var(--color-fg)"
              fontSize={10}
              fontFamily="monospace"
            >
              {parsedProof.rootHash ? `${parsedProof.rootHash.slice(0, 16)}...` : 'awaiting proof'}
            </text>

            <line x1={335} y1={58} x2={190} y2={98} stroke="var(--color-border-strong)" strokeWidth={1.25} />
            <line x1={425} y1={58} x2={570} y2={98} stroke="var(--color-border-strong)" strokeWidth={1.25} />
            <line x1={190} y1={140} x2={190} y2={168} stroke={tamperOneByte ? '#EF4444' : '#10B981'} strokeWidth={1.25} />

            <rect
              x={80}
              y={98}
              width={220}
              height={42}
              rx={8}
              fill={tamperOneByte ? 'rgba(239,68,68,0.12)' : 'rgba(56,189,248,0.12)'}
              stroke={tamperOneByte ? '#EF4444' : '#38BDF8'}
              strokeWidth={1.3}
            />
            <text
              x={190}
              y={116}
              textAnchor="middle"
              fill="var(--color-fg-dim)"
              fontSize={9.5}
              fontFamily="monospace"
            >
              TARGET LEAF (idx={parsedProof.leafIndex ?? 0})
            </text>
            <text
              x={190}
              y={131}
              textAnchor="middle"
              fill="var(--color-fg)"
              fontSize={9.5}
              fontFamily="monospace"
            >
              {parsedProof.leafHash ? `${parsedProof.leafHash.slice(0, 16)}...` : '0x00 || JCS(leaf)'}
            </text>

            <rect
              x={460}
              y={98}
              width={220}
              height={42}
              rx={8}
              fill="var(--color-elevated)"
              stroke="var(--color-border-strong)"
              strokeWidth={1.25}
            />
            <text
              x={570}
              y={116}
              textAnchor="middle"
              fill="var(--color-fg-dim)"
              fontSize={9.5}
              fontFamily="monospace"
            >
              AUDIT PATH ({auditPath.length})
            </text>
            <text
              x={570}
              y={131}
              textAnchor="middle"
              fill="var(--color-fg-muted)"
              fontSize={9.5}
              fontFamily="monospace"
            >
              {auditPath.length > 0 ? `${auditPath[0].slice(0, 16)}...` : '0x01 || interior'}
            </text>

            <rect
              x={95}
              y={168}
              width={190}
              height={34}
              rx={8}
              fill={tamperOneByte ? 'rgba(239,68,68,0.14)' : 'rgba(16,185,129,0.08)'}
              stroke={tamperOneByte ? '#EF4444' : '#10B981'}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <text
              x={190}
              y={189}
              textAnchor="middle"
              fill={tamperOneByte ? 'var(--color-block-ink)' : 'var(--color-pass-ink)'}
              fontSize={10}
              fontFamily="monospace"
            >
              {tamperOneByte ? 'TAMPERED (+1 BYTE)' : 'UNMODIFIED PAYLOAD'}
            </text>
          </svg>
        </div>
      </Card>

      {/* Proof Verifier + Checkpoint Consistency */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Card className="xl:col-span-7">
          <CardHeader
            title={dict.merkleVerifyInclusion}
            subtitle={dict.merkleEmpty}
            icon={<ShieldCheck className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTamperOneByte((v) => !v)}
                  className={`ease-sentinel px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors ${
                    tamperOneByte
                      ? 'bg-block/15 border-block/30 text-block-ink'
                      : 'bg-elevated border-border text-fg-muted hover:text-fg'
                  }`}
                >
                  {dict.merkleTamperTest}: {tamperOneByte ? (ar ? 'مفعّل' : 'On') : ar ? 'متوقف' : 'Off'}
                </button>
                <Button size="xs" variant="emerald" onClick={verifyInclusion}>
                  {dict.merkleVerifyInclusion}
                </Button>
              </div>
            }
          />
          <div className="p-4 space-y-3.5">
            <textarea
              value={bundleJson}
              onChange={(e) => setBundleJson(e.target.value)}
              rows={10}
              spellCheck={false}
              className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info"
            />
            {verifyError ? (
              <div className="px-3.5 py-2.5 rounded-md bg-block/10 border border-block/25 text-block-ink text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>{verifyError}</span>
              </div>
            ) : null}
            {verifyResult ? (
              <div
                className={`p-3.5 rounded-md text-xs flex flex-wrap items-center justify-between gap-2 ${
                  validFlag
                    ? 'bg-pass/10 border border-pass/25 text-pass-ink'
                    : 'bg-block/10 border border-block/25 text-block-ink'
                }`}
              >
                <span className="inline-flex items-center gap-2 font-semibold">
                  {validFlag ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                  )}
                  {validFlag ? dict.merkleVerified : dict.merkleTamperCaught}
                </span>
                <Badge tone={validFlag ? 'pass' : 'block'} mono>
                  <Ltr>{tamperOneByte ? 'TAMPER CAUGHT' : validFlag ? 'VALID' : 'INVALID'}</Ltr>
                </Badge>
              </div>
            ) : null}
          </div>
          <Disclosure label={ar ? 'دليل التحقق دون اتصال (RFC 6962)' : 'Offline Verification Guide (RFC 6962)'}>
            <div className="space-y-2 text-xs text-fg-muted leading-relaxed">
              <p>
                {ar
                  ? 'يمكن التحقق من أي حزمة إثبات دون اتصال عبر تجزئة JSON القياسي (RFC 8785 JCS) مع بادئة 0x00 للورقة و0x01 للعقد الداخلية.'
                  : 'Verify any exported bundle offline by hashing canonical RFC 8785 JCS JSON with 0x00 leaf separation and 0x01 interior node separation.'}
              </p>
              <CodeBlock
                label="RFC 6962 Domain Separation"
                code={`leaf_hash  = SHA-256(0x00 || JCS(leaf_payload))\nnode_hash  = SHA-256(0x01 || left_32bytes || right_32bytes)\n# Unsigned checkpoints report signed_mode: "unsigned-checkpoint-sha256" and signature: null.`}
                maxHeight="140px"
              />
            </div>
          </Disclosure>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader
            title={dict.merkleVerifyConsistency}
            subtitle={ar ? 'تحقق من النمو الإلحاقي من حجم شجرة سابق' : 'Verify append-only growth from an earlier tree size'}
            action={
              <Button size="xs" variant="ghost" onClick={() => fetchCheckpoint()} aria-label={dict.merkleFetchCheckpoint}>
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Button>
            }
          />
          <div className="p-4 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-fg-muted whitespace-nowrap">
                {ar ? 'من عدد الأوراق:' : 'From leaf count:'}
              </label>
              <input
                type="number"
                min={1}
                value={consistencyFrom}
                onChange={(e) => setConsistencyFrom(e.target.value)}
                className="ltr-pin w-20 px-2.5 py-1.5 text-xs font-mono rounded-md bg-bg border border-border text-fg"
              />
              <Button size="xs" variant="secondary" onClick={verifyConsistency}>
                {dict.merkleVerifyConsistency}
              </Button>
            </div>
            {consistencyRes ? (
              <CodeBlock
                label={ar ? 'نتيجة الاتساق' : 'Consistency result'}
                code={JSON.stringify(consistencyRes, null, 2)}
                maxHeight="150px"
              />
            ) : null}
            <div className="rounded-md bg-elevated border border-border p-3.5 text-xs space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-fg-dim">{dict.merkleTreeSize}</span>
                <Ltr className="font-mono text-fg tabular-nums">{String(checkpoint?.tree_size ?? 0)}</Ltr>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-fg-dim">{dict.merkleRoot}</span>
                <HashChip value={typeof checkpoint?.root_hash === 'string' ? checkpoint.root_hash : null} />
              </div>
            </div>
          </div>
          <Disclosure label={ar ? 'معاينة نقطة التحقق الخام JSON' : 'Inspect Raw Checkpoint JSON'}>
            <CodeBlock code={JSON.stringify(checkpoint ?? { loading: true }, null, 2)} maxHeight="240px" />
          </Disclosure>
        </Card>
      </div>
    </div>
  );
}
