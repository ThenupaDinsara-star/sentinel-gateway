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

export function MerkleVerifier({
  latestProof,
}: {
  latestProof?: { leafPayload?: unknown; proof?: unknown; checkpoint?: unknown } | null;
}) {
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
      setVerifyError('Invalid proof bundle JSON.');
      return;
    }
    const rawLeaf = parsed.leaf_payload ?? parsed.leafPayload;
    const rawProof = parsed.proof ?? parsed.merkle_proof;
    if (rawLeaf === undefined || !rawProof) {
      setVerifyError('Both leaf_payload and proof are required.');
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
        error: 'Log has fewer leaves than consistency_from or no consistency proof available yet. Run at least 2 scans in Clearing Desk.',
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

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile
          label="Log tree size"
          value={String(checkpoint?.tree_size ?? 0)}
          tone="info"
          sub="Append-only RFC 6962 log"
        />
        <StatTile
          label="Checkpoint scheme"
          value={<span className="text-[12px] font-mono ltr-pin">{String(checkpoint?.signed_mode ?? 'unsigned-checkpoint-sha256')}</span>}
          tone={checkpoint?.signed_mode === 'ed25519' ? 'pass' : 'hold'}
          sub="Honest signing disclosure"
        />
        <StatTile
          label="Inclusion verdict"
          value={verifyResult ? (validFlag ? 'Verified' : 'Rejected') : 'Unchecked'}
          tone={verifyResult ? (validFlag ? 'pass' : 'block') : 'neutral'}
          sub={tamperOneByte ? 'Tamper test enabled' : 'Zero-trust verification'}
        />
        <StatTile
          label="Consistency proof"
          value={consistencyRes ? (consistencyRes.valid ? 'Append-Only OK' : 'Failed') : '--'}
          tone={consistencyRes ? (consistencyRes.valid ? 'pass' : 'block') : 'neutral'}
          sub="Prior root prefix check"
        />
      </div>

      {/* Interactive SVG Merkle Tree Visualization */}
      <Card hero>
        <CardHeader
          title="RFC 6962 inclusion path visualizer"
          subtitle="Domain-separated SHA-256 tree (0x00 leaf prefix, 0x01 interior node prefix)"
          icon={<GitBranch className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {parsedProof.rootHash ? <HashChip label="root" value={parsedProof.rootHash} /> : null}
              <Button size="xs" variant="secondary" onClick={exportDisclosure}>
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                Export Proof
              </Button>
            </div>
          }
        />
        <div className="p-5 overflow-x-auto">
          <svg viewBox="0 0 760 216" className="w-full max-w-3xl mx-auto h-auto min-w-[460px]">
            <rect
              x={280}
              y={14}
              width={200}
              height={42}
              rx={8}
              fill={tamperOneByte ? 'rgba(239,68,68,0.12)' : 'rgba(16,185,129,0.12)'}
              stroke={tamperOneByte ? '#EF4444' : '#10B981'}
              strokeWidth={1.25}
            />
            <text x={380} y={32} textAnchor="middle" fill="#94A3B8" fontSize={10} fontFamily="monospace">
              MERKLE ROOT (n={parsedProof.treeSize ?? 1})
            </text>
            <text x={380} y={47} textAnchor="middle" fill="#F1F5F9" fontSize={10} fontFamily="monospace">
              {parsedProof.rootHash ? `${parsedProof.rootHash.slice(0, 14)}...` : 'awaiting proof'}
            </text>

            <line x1={335} y1={56} x2={190} y2={98} stroke="#475569" strokeWidth={1.25} />
            <line x1={425} y1={56} x2={570} y2={98} stroke="#475569" strokeWidth={1.25} />
            <line x1={190} y1={138} x2={190} y2={166} stroke={tamperOneByte ? '#EF4444' : '#10B981'} strokeWidth={1.25} />

            <rect
              x={90}
              y={98}
              width={200}
              height={40}
              rx={8}
              fill={tamperOneByte ? 'rgba(239,68,68,0.12)' : 'rgba(56,189,248,0.12)'}
              stroke={tamperOneByte ? '#EF4444' : '#38BDF8'}
              strokeWidth={1.25}
            />
            <text x={190} y={115} textAnchor="middle" fill="#94A3B8" fontSize={9.5} fontFamily="monospace">
              TARGET LEAF (idx={parsedProof.leafIndex ?? 0})
            </text>
            <text x={190} y={129} textAnchor="middle" fill="#F1F5F9" fontSize={9.5} fontFamily="monospace">
              {parsedProof.leafHash ? `${parsedProof.leafHash.slice(0, 14)}...` : '0x00 || JCS(leaf)'}
            </text>

            <rect
              x={470}
              y={98}
              width={200}
              height={40}
              rx={8}
              fill="rgba(19,26,36,0.9)"
              stroke="#475569"
              strokeWidth={1.25}
            />
            <text x={570} y={115} textAnchor="middle" fill="#94A3B8" fontSize={9.5} fontFamily="monospace">
              AUDIT PATH ({auditPath.length})
            </text>
            <text x={570} y={129} textAnchor="middle" fill="#CBD5E1" fontSize={9.5} fontFamily="monospace">
              {auditPath.length > 0 ? `${auditPath[0].slice(0, 14)}...` : 'single-leaf tree'}
            </text>

            <rect
              x={105}
              y={166}
              width={170}
              height={32}
              rx={8}
              fill={tamperOneByte ? 'rgba(239,68,68,0.14)' : 'rgba(16,185,129,0.08)'}
              stroke={tamperOneByte ? '#EF4444' : '#10B981'}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <text
              x={190}
              y={186}
              textAnchor="middle"
              fill={tamperOneByte ? '#EF4444' : '#10B981'}
              fontSize={10}
              fontFamily="monospace"
            >
              {tamperOneByte ? 'TAMPERED (+1 BYTE)' : 'UNMODIFIED PAYLOAD'}
            </text>
          </svg>
        </div>
      </Card>

      {/* Proof Verifier + Checkpoint Consistency */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-7">
          <CardHeader
            title="Selective-disclosure inclusion verifier"
            subtitle="Runs live verification with an optional 1-byte tamper simulation"
            icon={<ShieldCheck className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTamperOneByte((v) => !v)}
                  className={`ease-sentinel px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors ${
                    tamperOneByte
                      ? 'bg-block/15 text-block'
                      : 'bg-elevated text-fg-muted hover:text-fg'
                  }`}
                >
                  Tamper 1 Byte: {tamperOneByte ? 'On' : 'Off'}
                </button>
                <Button size="xs" variant="emerald" onClick={verifyInclusion}>
                  Verify Proof
                </Button>
              </div>
            }
          />
          <div className="p-5 space-y-4">
            <textarea
              value={bundleJson}
              onChange={(e) => setBundleJson(e.target.value)}
              rows={10}
              spellCheck={false}
              className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info"
            />
            {verifyError ? (
              <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>{verifyError}</span>
              </div>
            ) : null}
            {verifyResult ? (
              <div
                className={`p-3.5 rounded-md text-xs flex flex-wrap items-center justify-between gap-2 ${
                  validFlag ? 'bg-pass/10 text-pass' : 'bg-block/10 text-block'
                }`}
              >
                <span className="inline-flex items-center gap-2 font-semibold">
                  {validFlag ? (
                    <CheckCircle2 className="w-4 h-4" strokeWidth={1.6} />
                  ) : (
                    <XCircle className="w-4 h-4" strokeWidth={1.6} />
                  )}
                  {validFlag
                    ? 'Cryptographic inclusion verified'
                    : 'Cryptographic verification rejected'}
                </span>
                <Badge tone={validFlag ? 'pass' : 'block'} mono>
                  {tamperOneByte ? 'TAMPER CAUGHT' : validFlag ? 'VALID' : 'INVALID'}
                </Badge>
              </div>
            ) : null}
          </div>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader
            title="Checkpoint & consistency log"
            subtitle="Verify append-only growth from an earlier tree size"
            action={
              <Button size="xs" variant="ghost" onClick={() => fetchCheckpoint()} aria-label="Refresh checkpoint">
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Button>
            }
          />
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-fg-muted whitespace-nowrap">From leaf count:</label>
              <input
                type="number"
                min={1}
                value={consistencyFrom}
                onChange={(e) => setConsistencyFrom(e.target.value)}
                className="ltr-pin w-20 px-2.5 py-1.5 text-xs font-mono rounded-md bg-bg border border-border text-fg"
              />
              <Button size="xs" variant="secondary" onClick={verifyConsistency}>
                Verify Consistency
              </Button>
            </div>
            {consistencyRes ? (
              <CodeBlock
                label="Consistency result"
                code={JSON.stringify(consistencyRes, null, 2)}
                maxHeight="150px"
              />
            ) : null}
            <div className="rounded-md bg-elevated/60 p-3.5 text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-fg-dim">Tree size</span>
                <span className="font-mono text-fg tabular-nums">{String(checkpoint?.tree_size ?? 0)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-fg-dim">Root</span>
                <HashChip value={typeof checkpoint?.root_hash === 'string' ? checkpoint.root_hash : null} />
              </div>
            </div>
          </div>
          <Disclosure label="Inspect Raw Checkpoint JSON">
            <CodeBlock code={JSON.stringify(checkpoint ?? { loading: true }, null, 2)} maxHeight="240px" />
          </Disclosure>
        </Card>
      </div>
    </div>
  );
}
