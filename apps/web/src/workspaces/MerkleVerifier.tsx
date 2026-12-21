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
import { Badge, Button, Card, CardHeader, CodeBlock, HashChip, StatTile } from '../components/ui';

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
    note: 'Run a scan in Clearing Desk to load a live RFC 6962 proof bundle.',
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
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile
          label="Log Tree Size"
          value={String(checkpoint?.tree_size ?? 0)}
          tone="info"
          sub="Live RFC 6962 append-only log"
        />
        <StatTile
          label="Checkpoint Scheme"
          value={<span className="text-xs font-mono ltr-pin">{String(checkpoint?.signed_mode ?? 'unsigned-checkpoint-sha256')}</span>}
          tone={checkpoint?.signed_mode === 'ed25519' ? 'pass' : 'hold'}
          sub="Honest signing disclosure"
        />
        <StatTile
          label="Inclusion Verdict"
          value={
            verifyResult
              ? validFlag
                ? 'VERIFIED'
                : 'REJECTED'
              : 'UNCHECKED'
          }
          tone={verifyResult ? (validFlag ? 'pass' : 'block') : 'neutral'}
          sub={tamperOneByte ? 'Tamper 1 Byte active' : 'Zero-trust proof check'}
        />
        <StatTile
          label="Consistency Proof"
          value={
            consistencyRes
              ? consistencyRes.valid
                ? 'APPEND-ONLY OK'
                : 'FAILED'
              : '--'
          }
          tone={consistencyRes ? (consistencyRes.valid ? 'pass' : 'block') : 'neutral'}
          sub="Old root prefix check"
        />
      </div>

      {/* Interactive SVG Merkle Tree Visualization */}
      <Card>
        <CardHeader
          title="Interactive RFC 6962 Inclusion Path Visualizer"
          subtitle="Domain-separated SHA-256 tree (0x00 leaf prefix, 0x01 internal node prefix)"
          icon={<GitBranch className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex items-center gap-2">
              {parsedProof.rootHash ? <HashChip label="root" value={parsedProof.rootHash} /> : null}
              <Button size="xs" variant="secondary" onClick={exportDisclosure}>
                <Download className="w-3 h-3" strokeWidth={1.5} />
                Export Proof
              </Button>
            </div>
          }
        />
        <div className="p-4 overflow-auto">
          <svg viewBox="0 0 760 220" className="w-full max-w-3xl mx-auto h-auto">
            {/* Root */}
            <rect
              x={290}
              y={14}
              width={180}
              height={40}
              rx={6}
              fill={tamperOneByte ? 'rgba(239,68,68,0.16)' : 'rgba(16,185,129,0.14)'}
              stroke={tamperOneByte ? '#EF4444' : '#10B981'}
              strokeWidth={1.5}
            />
            <text x={380} y={31} textAnchor="middle" fill="#9AA6B2" fontSize={10} fontFamily="monospace">
              MERKLE ROOT (n={parsedProof.treeSize ?? 1})
            </text>
            <text x={380} y={46} textAnchor="middle" fill="#E6EDF3" fontSize={10} fontFamily="monospace">
              {parsedProof.rootHash ? `${parsedProof.rootHash.slice(0, 14)}...` : 'awaiting proof'}
            </text>

            {/* Connector lines */}
            <line x1={340} y1={54} x2={190} y2={98} stroke="#303A48" strokeWidth={1.5} />
            <line x1={420} y1={54} x2={570} y2={98} stroke="#303A48" strokeWidth={1.5} />
            <line x1={190} y1={134} x2={190} y2={164} stroke={tamperOneByte ? '#EF4444' : '#10B981'} strokeWidth={1.5} />

            {/* Active Leaf Node */}
            <rect
              x={95}
              y={98}
              width={190}
              height={36}
              rx={6}
              fill={tamperOneByte ? 'rgba(239,68,68,0.18)' : 'rgba(59,130,246,0.16)'}
              stroke={tamperOneByte ? '#EF4444' : '#3B82F6'}
              strokeWidth={1.5}
            />
            <text x={190} y={113} textAnchor="middle" fill="#9AA6B2" fontSize={9.5} fontFamily="monospace">
              TARGET LEAF (idx={parsedProof.leafIndex ?? 0})
            </text>
            <text x={190} y={127} textAnchor="middle" fill="#E6EDF3" fontSize={9.5} fontFamily="monospace">
              {parsedProof.leafHash ? `${parsedProof.leafHash.slice(0, 14)}...` : '0x00 || JCS(leaf)'}
            </text>

            {/* Sibling / Audit Path */}
            <rect
              x={475}
              y={98}
              width={190}
              height={36}
              rx={6}
              fill="rgba(22,27,34,0.9)"
              stroke="#303A48"
              strokeWidth={1.5}
            />
            <text x={570} y={113} textAnchor="middle" fill="#9AA6B2" fontSize={9.5} fontFamily="monospace">
              AUDIT PATH SIBLINGS ({auditPath.length})
            </text>
            <text x={570} y={127} textAnchor="middle" fill="#9AA6B2" fontSize={9.5} fontFamily="monospace">
              {auditPath.length > 0 ? `${auditPath[0].slice(0, 14)}...` : 'single-leaf tree'}
            </text>

            {/* Tamper indicator */}
            <rect
              x={110}
              y={164}
              width={160}
              height={32}
              rx={6}
              fill={tamperOneByte ? 'rgba(239,68,68,0.2)' : 'rgba(16,185,129,0.1)'}
              stroke={tamperOneByte ? '#EF4444' : '#10B981'}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <text
              x={190}
              y={184}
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
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card className="xl:col-span-7">
          <CardHeader
            title="Selective-Disclosure Inclusion Proof Verifier"
            subtitle="Runs live POST /v1/proofs/verify with optional 1-byte tamper simulation"
            icon={<ShieldCheck className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTamperOneByte((v) => !v)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                    tamperOneByte
                      ? 'bg-block/15 border-block/50 text-block'
                      : 'bg-elevated border-border text-fg-muted'
                  }`}
                >
                  Tamper 1 Byte: {tamperOneByte ? 'ON' : 'OFF'}
                </button>
                <Button size="xs" variant="primary" onClick={verifyInclusion}>
                  Verify Proof
                </Button>
              </div>
            }
          />
          <div className="p-4 space-y-3">
            <textarea
              value={bundleJson}
              onChange={(e) => setBundleJson(e.target.value)}
              rows={11}
              spellCheck={false}
              className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
            />
            {verifyError ? (
              <div className="px-3 py-2 rounded border border-block/30 bg-block/10 text-block text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>{verifyError}</span>
              </div>
            ) : null}
            {verifyResult ? (
              <div
                className={`p-3 rounded-md border text-xs flex items-center justify-between gap-2 ${
                  validFlag
                    ? 'border-pass/40 bg-pass/10 text-pass'
                    : 'border-block/40 bg-block/10 text-block'
                }`}
              >
                <span className="inline-flex items-center gap-2 font-semibold">
                  {validFlag ? (
                    <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
                  ) : (
                    <XCircle className="w-4 h-4" strokeWidth={1.5} />
                  )}
                  {validFlag
                    ? 'Cryptographic Inclusion Verified (proof_valid: true)'
                    : 'Cryptographic Verification Rejected (proof_valid: false)'}
                </span>
                <Badge tone={validFlag ? 'pass' : 'block'}>
                  {tamperOneByte ? 'TAMPER CAUGHT' : validFlag ? 'VALID' : 'INVALID'}
                </Badge>
              </div>
            ) : null}
          </div>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader
            title="Checkpoint & Consistency Proof"
            subtitle="GET /v1/transparency/checkpoint + POST /v1/transparency/verify-consistency"
            action={
              <Button size="xs" variant="ghost" onClick={() => fetchCheckpoint()}>
                <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
              </Button>
            }
          />
          <div className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-fg-muted whitespace-nowrap">consistency_from:</label>
              <input
                type="number"
                min={1}
                value={consistencyFrom}
                onChange={(e) => setConsistencyFrom(e.target.value)}
                className="ltr-pin w-20 px-2 py-1 text-xs font-mono rounded bg-bg border border-border text-fg"
              />
              <Button size="xs" variant="secondary" onClick={verifyConsistency}>
                Verify Consistency
              </Button>
            </div>
            {consistencyRes ? (
              <CodeBlock
                label="Consistency Verification Result"
                code={JSON.stringify(consistencyRes, null, 2)}
                maxHeight="140px"
              />
            ) : null}
            <CodeBlock
              label="Latest Checkpoint"
              code={JSON.stringify(checkpoint ?? { loading: true }, null, 2)}
              maxHeight="260px"
            />
          </div>
        </Card>
      </div>
    </div>
  );
}
