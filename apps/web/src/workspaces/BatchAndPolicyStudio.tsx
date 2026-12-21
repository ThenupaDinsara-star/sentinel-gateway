import React, { useState, useEffect } from 'react';
import {
  Layers,
  Play,
  RefreshCw,
  Mail,
  Code2,
  GitCompare,
  BarChart3,
  ShieldAlert,
  CheckCircle2,
} from 'lucide-react';
import { apiRequest, postJson } from '../lib/api';
import { buildBatchFleetPreset, type PackId } from '../lib/presets';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CodeBlock,
  Drawer,
  HashChip,
  StatTile,
  verdictTone,
} from '../components/ui';

export function BatchAndPolicyStudio({
  latestRunId,
}: {
  latestRunId?: string | null;
}) {
  const [batchJson, setBatchJson] = useState<string>(JSON.stringify(buildBatchFleetPreset(10), null, 2));
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<Record<string, unknown> | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const [patterns, setPatterns] = useState<Record<string, unknown> | null>(null);
  const [patternsLoading, setPatternsLoading] = useState(false);

  const [packs, setPacks] = useState<Array<{ id: string; name: string; version: string; ruleCount: number; authority: string }>>([]);
  const [selectedPackIds, setSelectedPackIds] = useState<string[]>(['fmc541', 'ucp600', 'pint-ae', 'three-way-match']);
  const [compileResult, setCompileResult] = useState<Record<string, unknown> | null>(null);

  const [replayOpen, setReplayOpen] = useState(false);
  const [replayRunId, setReplayRunId] = useState(latestRunId || '');
  const [replayTargetPack, setReplayTargetPack] = useState<PackId>('fmc541');
  const [replayAsOf, setReplayAsOf] = useState('2026-12-21');
  const [replayResult, setReplayResult] = useState<Record<string, unknown> | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  useEffect(() => {
    if (latestRunId) setReplayRunId(latestRunId);
  }, [latestRunId]);

  const loadPatterns = async () => {
    setPatternsLoading(true);
    const res = await apiRequest<Record<string, unknown>>('/v1/patterns');
    setPatternsLoading(false);
    if (res.data) setPatterns(res.data);
  };

  const loadPacks = async () => {
    const res = await apiRequest<{ packs?: Array<{ id: string; name: string; version: string; ruleCount: number; authority: string }> }>('/v1/packs');
    if (Array.isArray(res.data?.packs)) {
      setPacks(res.data.packs);
    }
  };

  useEffect(() => {
    void loadPatterns();
    void loadPacks();
  }, []);

  const parseCsvOrJson = (raw: string): Array<Record<string, unknown>> => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    }
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error('CSV must include a header row and at least one data row.');
    const headers = lines[0].split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const vals = line.split(',').map((v) => v.trim());
      const obj: Record<string, unknown> = {};
      headers.forEach((h, i) => {
        const num = Number(vals[i]);
        obj[h] = vals[i] !== '' && Number.isFinite(num) && /^-?\d+(\.\d+)?$/.test(vals[i]) ? num : vals[i];
      });
      return obj;
    });
  };

  const runBatch = async () => {
    setBatchError(null);
    let docs: Array<Record<string, unknown>>;
    try {
      docs = parseCsvOrJson(batchJson);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Invalid JSON/CSV input.');
      return;
    }
    if (docs.length > 50) {
      setBatchError(`Maximum batch size is 50 documents (received ${docs.length}).`);
      return;
    }
    setBatchLoading(true);
    const res = await postJson<Record<string, unknown>>('/v1/batch', {
      pack_id: 'fmc541',
      as_of_date: '2026-12-21',
      documents: docs,
    });
    setBatchLoading(false);
    if (res.error) setBatchError(res.error);
    setBatchResult(res.data);
  };

  const compileIr = async () => {
    const res = await postJson<Record<string, unknown>>('/v1/packs/compile', {
      packIds: selectedPackIds,
    });
    setCompileResult(res.data);
  };

  const togglePack = (id: string) => {
    setSelectedPackIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const runReplay = async () => {
    setReplayError(null);
    setReplayResult(null);
    if (!replayRunId.trim()) {
      setReplayError('Enter a run_id from Clearing Desk first.');
      return;
    }
    const res = await postJson<Record<string, unknown>>(
      `/v1/runs/${encodeURIComponent(replayRunId.trim())}/replay`,
      {
        target_pack_id: replayTargetPack,
        as_of_date: replayAsOf,
      }
    );
    if (res.error) setReplayError(res.error);
    else setReplayResult(res.data);
  };

  const summary = (batchResult?.summary ?? null) as Record<string, unknown> | null;
  const results = Array.isArray(batchResult?.results) ? (batchResult.results as Array<Record<string, unknown>>) : [];
  const patternEntries = Array.isArray(patterns?.carriers)
    ? (patterns.carriers as Array<Record<string, unknown>>)
    : Array.isArray(patterns?.matrix)
      ? (patterns.matrix as Array<Record<string, unknown>>)
      : [];

  return (
    <div className="space-y-4">
      {/* Top Batch Fleet Runner */}
      <Card>
        <CardHeader
          title="50-Document Fleet Batch Runner (POST /v1/batch)"
          subtitle="Paste JSON array or simple CSV; evaluates deterministically across policy packs with zero LLM cost"
          icon={<Layers className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => setBatchJson(JSON.stringify(buildBatchFleetPreset(10), null, 2))}>
                Load 10 Docs
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setBatchJson(JSON.stringify(buildBatchFleetPreset(50), null, 2))}>
                Load 50 Docs
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setReplayOpen(true)}>
                <GitCompare className="w-3 h-3" strokeWidth={1.5} />
                Replay Diff
              </Button>
              <Button size="xs" variant="primary" onClick={runBatch} disabled={batchLoading}>
                <Play className="w-3 h-3" strokeWidth={1.5} />
                {batchLoading ? 'Running...' : 'Run Fleet Audit'}
              </Button>
            </div>
          }
        />
        <div className="p-4 space-y-3">
          <textarea
            value={batchJson}
            onChange={(e) => setBatchJson(e.target.value)}
            rows={7}
            spellCheck={false}
            className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info resize-y"
          />
          {batchError ? (
            <div className="px-3 py-2 rounded-md border border-block/30 bg-block/10 text-block text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              <span>{batchError}</span>
            </div>
          ) : null}

          {summary ? (
            <div className="space-y-3 pt-2">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                <StatTile label="Total Docs" value={String(summary.total ?? 0)} />
                <StatTile label="Passed" value={String(summary.passed ?? 0)} tone="pass" />
                <StatTile label="Failed" value={String(summary.failed ?? 0)} tone="block" />
                <StatTile label="Voidable" value={String(summary.voidable_count ?? 0)} tone="hold" />
                <StatTile label="Total CPU" value={`${Number(summary.cpu_ms ?? 0).toFixed(2)} ms`} tone="info" />
              </div>

              <div className="border border-border rounded-md overflow-auto max-h-64">
                <table className="w-full text-xs">
                  <thead className="bg-elevated border-b border-border text-[10px] font-mono uppercase text-fg-dim sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-start">#</th>
                      <th className="px-3 py-2 text-start">Pack</th>
                      <th className="px-3 py-2 text-start">Verdict</th>
                      <th className="px-3 py-2 text-end">Exposure</th>
                      <th className="px-3 py-2 text-end">Findings</th>
                      <th className="px-3 py-2 text-end">CPU ms</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {results.map((r, i) => (
                      <tr key={i} className="hover:bg-elevated/40">
                        <td className="px-3 py-1.5 font-mono tabular-nums text-fg-dim">{String(r.index ?? i)}</td>
                        <td className="px-3 py-1.5 ltr-pin font-mono text-fg">{String(r.pack_id ?? '--')}</td>
                        <td className="px-3 py-1.5">
                          <Badge tone={verdictTone(String(r.verdict ?? ''))}>{String(r.verdict ?? 'ERR')}</Badge>
                        </td>
                        <td className="px-3 py-1.5 ltr-pin text-end font-mono tabular-nums text-fg">
                          {String(r.currency ?? '')} {Number(r.total_exposure ?? 0).toLocaleString()}
                        </td>
                        <td className="px-3 py-1.5 text-end font-mono tabular-nums text-fg-muted">
                          {String(r.findings_count ?? 0)}
                        </td>
                        <td className="px-3 py-1.5 ltr-pin text-end font-mono tabular-nums text-fg-dim">
                          {Number(r.cpu_ms ?? 0).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* Carrier Patterns + Policy IR Compiler */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card className="xl:col-span-6">
          <CardHeader
            title="Zero-PII Carrier Defect Patterns (GET /v1/patterns)"
            subtitle="Honestly scoped between current-session runs and Synthetic Golden Corpus"
            icon={<BarChart3 className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <div className="flex items-center gap-2">
                {patterns?.scope ? (
                  <Badge tone={patterns.scope === 'current-session' ? 'pass' : 'hold'}>
                    {String(patterns.scope)}
                  </Badge>
                ) : null}
                <Button size="xs" variant="ghost" onClick={loadPatterns} disabled={patternsLoading}>
                  <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
                </Button>
              </div>
            }
          />
          <div className="p-4 space-y-3">
            {patterns ? (
              <CodeBlock
                label={`Pattern Matrix (total=${String(patterns.totalFingerprints ?? patternEntries.length)})`}
                code={JSON.stringify(patterns, null, 2)}
                maxHeight="260px"
              />
            ) : (
              <p className="text-xs text-fg-dim">Loading carrier defect patterns...</p>
            )}
          </div>
        </Card>

        <Card className="xl:col-span-6">
          <CardHeader
            title="Policy IR Compiler (POST /v1/packs/compile)"
            subtitle="Compiles selected policy packs into canonical RFC 8785 JCS bundleHash"
            icon={<Code2 className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <Button size="xs" variant="primary" onClick={compileIr}>
                Compile Bundle
              </Button>
            }
          />
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(packs.length > 0
                ? packs.map((p) => p.id)
                : ['fmc541', 'ucp600', 'pint-ae', 'three-way-match', 'naic-mpci']
              ).map((id) => {
                const active = selectedPackIds.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => togglePack(id)}
                    className={`ltr-pin px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors ${
                      active
                        ? 'bg-info/15 border-info/50 text-info'
                        : 'bg-bg border-border text-fg-muted'
                    }`}
                  >
                    {id}
                  </button>
                );
              })}
            </div>
            {compileResult ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-pass" strokeWidth={1.5} />
                  <HashChip label="bundleHash" value={String(compileResult.bundleHash ?? '')} />
                </div>
                <CodeBlock
                  label="Compiled Policy IR Snapshots"
                  code={JSON.stringify(compileResult, null, 2)}
                  maxHeight="210px"
                />
              </div>
            ) : (
              <p className="text-xs text-fg-dim">Select packs and click Compile Bundle to inspect canonical IR hashes.</p>
            )}
          </div>
        </Card>
      </div>

      {/* Email Forward Webhook Preview */}
      <Card>
        <CardHeader
          title="Inbound Email-Forward Webhook Preview (POST /v1/ingest/email)"
          subtitle="Cloudflare Email Routing forwarder signs raw JSON with Web Crypto HMAC-SHA256 in x-ingest-signature"
          icon={<Mail className="w-4 h-4" strokeWidth={1.5} />}
          action={<Badge tone="info">Idempotent message_id</Badge>}
        />
        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
          <CodeBlock
            label="Expected Webhook Request"
            code={JSON.stringify(
              {
                message_id: '<msg-20261221-001@shipper.example>',
                from: 'ap@shipper.example',
                subject: 'Carrier Detention Bill DND-2026-88412',
                as_of_date: '2026-12-21',
                invoice: { invoice_number: 'DND-2026-88412', total_amount_due: 24200 },
              },
              null,
              2
            )}
            maxHeight="190px"
          />
          <CodeBlock
            label="HMAC Verification Headers"
            code={`POST /v1/ingest/email HTTP/1.1\nContent-Type: application/json\nx-ingest-signature: sha256=<HMAC_SHA256_HEX_OF_RAW_BODY>\n\n# Returns HTTP 503 if INGEST_WEBHOOK_SECRET is not bound.\n# Deduplicates repeated message_id with { deduplicated: true }.`}
            maxHeight="190px"
          />
        </div>
      </Card>

      {/* Time-Travel Replay & Shadow Policy Diff Drawer */}
      <Drawer
        open={replayOpen}
        onClose={() => setReplayOpen(false)}
        title="Time-Travel Replay & Shadow Policy Diff"
        subtitle="Zero-LLM replay against stored hash-chained run events (POST /v1/runs/:id/replay)"
      >
        <div className="space-y-4">
          <div className="space-y-2.5">
            <div>
              <label className="block text-[11px] font-medium text-fg-muted mb-1">Run ID</label>
              <input
                type="text"
                value={replayRunId}
                onChange={(e) => setReplayRunId(e.target.value)}
                placeholder="run_xxxxxxxx-..."
                className="ltr-pin w-full px-3 py-1.5 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-fg-muted mb-1">Target Policy Pack</label>
                <select
                  value={replayTargetPack}
                  onChange={(e) => setReplayTargetPack(e.target.value as PackId)}
                  className="w-full px-3 py-1.5 text-xs rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
                >
                  <option value="fmc541">fmc541</option>
                  <option value="ucp600">ucp600</option>
                  <option value="pint-ae">pint-ae</option>
                  <option value="three-way-match">three-way-match</option>
                  <option value="naic-mpci">naic-mpci</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-fg-muted mb-1">Replay As-Of Date</label>
                <input
                  type="text"
                  value={replayAsOf}
                  onChange={(e) => setReplayAsOf(e.target.value)}
                  className="ltr-pin w-full px-3 py-1.5 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:outline-none focus:border-info"
                />
              </div>
            </div>
            <Button variant="primary" size="sm" onClick={runReplay}>
              <GitCompare className="w-3.5 h-3.5" strokeWidth={1.5} />
              Execute Shadow Policy Diff
            </Button>
          </div>
          {replayError ? (
            <div className="px-3 py-2 rounded border border-block/30 bg-block/10 text-block text-xs">
              {replayError}
            </div>
          ) : null}
          {replayResult ? (
            <CodeBlock
              label="Shadow Policy Diff Output"
              code={JSON.stringify(replayResult, null, 2)}
              maxHeight="420px"
            />
          ) : null}
        </div>
      </Drawer>
    </div>
  );
}
