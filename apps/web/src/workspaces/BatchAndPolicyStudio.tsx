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
  Disclosure,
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
      setReplayError('Enter a run ID from Clearing Desk first.');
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
    <div className="space-y-6">
      {/* Top Batch Fleet Runner */}
      <Card className="overflow-hidden">
        {batchLoading ? <div className="progress-beam" /> : null}
        <CardHeader
          title="50-document fleet batch audit"
          subtitle="Paste a JSON array or CSV to evaluate deterministically across policy packs with zero LLM cost"
          icon={<Layers className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="xs" variant="ghost" onClick={() => setBatchJson(JSON.stringify(buildBatchFleetPreset(10), null, 2))}>
                10 docs
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setBatchJson(JSON.stringify(buildBatchFleetPreset(50), null, 2))}>
                50 docs
              </Button>
              <Button size="xs" variant="secondary" onClick={() => setReplayOpen(true)}>
                <GitCompare className="w-3.5 h-3.5" strokeWidth={1.5} />
                Replay Diff
              </Button>
              <Button size="xs" variant="emerald" onClick={runBatch} disabled={batchLoading}>
                <Play className="w-3 h-3" strokeWidth={1.75} />
                {batchLoading ? 'Auditing...' : 'Run Fleet Audit'}
              </Button>
            </div>
          }
        />
        <div className="p-5 space-y-4">
          {batchError ? (
            <div className="px-4 py-2.5 rounded-md bg-block/10 text-block text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              <span>{batchError}</span>
            </div>
          ) : null}

          {summary ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <StatTile label="Total documents" value={String(summary.total ?? 0)} />
                <StatTile label="Passed" value={String(summary.passed ?? 0)} tone="pass" />
                <StatTile label="Failed" value={String(summary.failed ?? 0)} tone="block" />
                <StatTile label="Voidable" value={String(summary.voidable_count ?? 0)} tone="hold" />
                <StatTile label="Total CPU" value={`${Number(summary.cpu_ms ?? 0).toFixed(2)} ms`} tone="info" />
              </div>

              <div className="rounded-lg overflow-x-auto border border-border max-h-72">
                <table className="w-full text-xs min-w-[560px]">
                  <thead className="bg-elevated border-b border-border text-[11px] font-medium text-fg-dim sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5 text-start">#</th>
                      <th className="px-4 py-2.5 text-start">Pack</th>
                      <th className="px-4 py-2.5 text-start">Verdict</th>
                      <th className="px-4 py-2.5 text-end">Exposure</th>
                      <th className="px-4 py-2.5 text-end">Findings</th>
                      <th className="px-4 py-2.5 text-end">CPU ms</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {results.map((r, i) => (
                      <tr key={i} className="hover:bg-elevated/40">
                        <td className="px-4 py-2 font-mono tabular-nums text-fg-dim">{String(r.index ?? i)}</td>
                        <td className="px-4 py-2 ltr-pin font-mono text-fg">{String(r.pack_id ?? '--')}</td>
                        <td className="px-4 py-2">
                          <Badge tone={verdictTone(String(r.verdict ?? ''))} mono>{String(r.verdict ?? 'ERR')}</Badge>
                        </td>
                        <td className="px-4 py-2 ltr-pin text-end font-mono tabular-nums text-fg">
                          {String(r.currency ?? '')} {Number(r.total_exposure ?? 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-2 text-end font-mono tabular-nums text-fg-muted">
                          {String(r.findings_count ?? 0)}
                        </td>
                        <td className="px-4 py-2 ltr-pin text-end font-mono tabular-nums text-fg-dim">
                          {Number(r.cpu_ms ?? 0).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-fg-dim">
              Synthetic Golden Corpus batch queue ready. Click <strong className="text-fg">Run Fleet Audit</strong> or inspect the raw batch array below.
            </p>
          )}
        </div>

        <Disclosure label="Inspect Raw Batch JSON / CSV Input">
          <textarea
            value={batchJson}
            onChange={(e) => setBatchJson(e.target.value)}
            rows={8}
            spellCheck={false}
            className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
          />
        </Disclosure>
      </Card>

      {/* Carrier Patterns + Policy IR Compiler */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <Card className="xl:col-span-6">
          <CardHeader
            title="Zero-PII carrier defect history"
            subtitle="Scoped explicitly between current-session runs and Synthetic Golden Corpus"
            icon={<BarChart3 className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <div className="flex items-center gap-2">
                {patterns?.scope ? (
                  <Badge tone={patterns.scope === 'current-session' ? 'pass' : 'hold'}>
                    {String(patterns.scope)}
                  </Badge>
                ) : null}
                <Button size="xs" variant="ghost" onClick={loadPatterns} disabled={patternsLoading} aria-label="Refresh patterns">
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                </Button>
              </div>
            }
          />
          <div className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-fg-muted">Total tracked fingerprints</span>
              <span className="font-mono font-semibold text-fg tabular-nums">
                {patterns ? String(patterns.totalFingerprints ?? patternEntries.length) : '--'}
              </span>
            </div>
            {patternEntries.length > 0 ? (
              <div className="divide-y divide-border rounded-md bg-elevated/50">
                {patternEntries.slice(0, 6).map((item, idx) => (
                  <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-fg font-medium truncate">
                      {String(item.carrier ?? item.name ?? item.pack ?? `Carrier ${idx + 1}`)}
                    </span>
                    <span className="font-mono text-fg-muted tabular-nums shrink-0">
                      {String(item.count ?? item.defects ?? item.total ?? '--')} hit(s)
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-fg-dim">
                {patterns ? 'No carrier defect patterns recorded yet in this isolate.' : 'Loading carrier defect patterns...'}
              </p>
            )}
          </div>
          {patterns ? (
            <Disclosure label="Inspect Raw Pattern Matrix JSON">
              <CodeBlock code={JSON.stringify(patterns, null, 2)} maxHeight="240px" />
            </Disclosure>
          ) : null}
        </Card>

        <Card className="xl:col-span-6">
          <CardHeader
            title="Policy IR compiler"
            subtitle="Compiles selected statutory packs into a canonical RFC 8785 JCS bundle hash"
            icon={<Code2 className="w-4 h-4" strokeWidth={1.5} />}
            action={
              <Button size="xs" variant="primary" onClick={compileIr}>
                Compile Bundle
              </Button>
            }
          />
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap gap-2">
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
                    className={`ltr-pin ease-sentinel px-3 py-1.5 rounded-md text-[11px] font-mono transition-colors ${
                      active
                        ? 'bg-info/15 text-info border border-info/30'
                        : 'bg-elevated text-fg-muted hover:text-fg border border-transparent'
                    }`}
                  >
                    {id}
                  </button>
                );
              })}
            </div>
            {compileResult ? (
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-pass shrink-0" strokeWidth={1.6} />
                <HashChip label="bundleHash" value={String(compileResult.bundleHash ?? '')} />
              </div>
            ) : (
              <p className="text-xs text-fg-dim">
                Select packs above and click <strong className="text-fg">Compile Bundle</strong> to compute the canonical IR snapshot hash.
              </p>
            )}
          </div>
          {compileResult ? (
            <Disclosure label="Inspect Compiled Policy IR JSON">
              <CodeBlock code={JSON.stringify(compileResult, null, 2)} maxHeight="220px" />
            </Disclosure>
          ) : null}
        </Card>
      </div>

      {/* Inbound Email-Forward Webhook Preview */}
      <Card>
        <CardHeader
          title="Inbound email-forward ingestion"
          subtitle="Cloudflare Email Routing forwarder signs payloads with Web Crypto HMAC-SHA256"
          icon={<Mail className="w-4 h-4" strokeWidth={1.5} />}
          action={<Badge tone="info">Idempotent message_id</Badge>}
        />
        <Disclosure label="Inspect Webhook Payload & HMAC Header Contract">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <CodeBlock
              label="Expected webhook request"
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
              label="HMAC verification headers"
              code={`POST /v1/ingest/email HTTP/1.1\nContent-Type: application/json\nx-ingest-signature: sha256=<HMAC_SHA256_HEX_OF_RAW_BODY>\n\n# Returns HTTP 503 if INGEST_WEBHOOK_SECRET is not bound.\n# Deduplicates repeated message_id with { deduplicated: true }.`}
              maxHeight="190px"
            />
          </div>
        </Disclosure>
      </Card>

      {/* Time-Travel Replay & Shadow Policy Diff Drawer */}
      <Drawer
        open={replayOpen}
        onClose={() => setReplayOpen(false)}
        title="Time-Travel Replay & Shadow Policy Diff"
        subtitle="Zero-LLM replay against stored hash-chained run events"
      >
        <div className="space-y-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-fg-muted mb-1">Run ID</label>
              <input
                type="text"
                value={replayRunId}
                onChange={(e) => setReplayRunId(e.target.value)}
                placeholder="run_xxxxxxxx-..."
                className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-fg-muted mb-1">Target policy pack</label>
                <select
                  value={replayTargetPack}
                  onChange={(e) => setReplayTargetPack(e.target.value as PackId)}
                  className="w-full px-3 py-2 text-xs rounded-md bg-bg border border-border text-fg focus:border-info"
                >
                  <option value="fmc541">fmc541</option>
                  <option value="ucp600">ucp600</option>
                  <option value="pint-ae">pint-ae</option>
                  <option value="three-way-match">three-way-match</option>
                  <option value="naic-mpci">naic-mpci</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-fg-muted mb-1">Replay as-of date</label>
                <input
                  type="text"
                  value={replayAsOf}
                  onChange={(e) => setReplayAsOf(e.target.value)}
                  className="ltr-pin w-full px-3 py-2 text-xs font-mono rounded-md bg-bg border border-border text-fg focus:border-info"
                />
              </div>
            </div>
            <Button variant="emerald" size="sm" onClick={runReplay}>
              <GitCompare className="w-3.5 h-3.5" strokeWidth={1.6} />
              Execute Shadow Policy Diff
            </Button>
          </div>
          {replayError ? (
            <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block text-xs">
              {replayError}
            </div>
          ) : null}
          {replayResult ? (
            <CodeBlock
              label="Shadow policy diff output"
              code={JSON.stringify(replayResult, null, 2)}
              maxHeight="420px"
            />
          ) : null}
        </div>
      </Drawer>
    </div>
  );
}
