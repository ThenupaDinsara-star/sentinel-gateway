import React, { useState, useEffect } from 'react';
import { ShieldAlert, Play, ExternalLink, Lock } from 'lucide-react';
import { postJson } from '../lib/api';
import { SYNTHETIC_FMC541_VOIDABLE } from '../lib/presets';
import { Badge, Button, Card, Disclosure, verdictTone } from './ui';
import { SentinelLogo } from './Icons';

interface TeaserResult {
  ok?: boolean;
  run_id?: string;
  verdict?: string;
  voidable?: boolean;
  total_unenforceable_usd?: number;
  unlock_price_usd?: number;
  roi_multiple?: number;
  visible_defects?: Array<{ ruleId?: string; clause?: string; severity?: string; message?: string }>;
  locked_defects_count?: number;
  certificate_url?: string;
  share_url?: string;
  error?: string;
}

export function EmbedApp() {
  const params = new URLSearchParams(window.location.search);
  const themeParam = params.get('theme');
  const modeParam = params.get('mode') === 'full' ? 'full' : 'teaser';

  const [payloadText, setPayloadText] = useState(JSON.stringify(SYNTHETIC_FMC541_VOIDABLE, null, 2));
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<TeaserResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (themeParam === 'light') {
      root.classList.remove('dark');
      root.dataset.theme = 'light';
    } else {
      root.classList.add('dark');
      root.dataset.theme = 'dark';
    }
  }, [themeParam]);

  useEffect(() => {
    const reportHeight = () => {
      try {
        window.parent?.postMessage(
          { type: 'sentinel:embed:resize', height: document.documentElement.scrollHeight },
          '*'
        );
      } catch {
        // Ignore cross-origin restrictions
      }
    };
    reportHeight();
    const timer = setTimeout(reportHeight, 200);
    return () => clearTimeout(timer);
  }, [result, err, loading]);

  const runScan = async () => {
    setErr(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payloadText);
    } catch {
      setErr('Invalid JSON payload.');
      return;
    }
    setLoading(true);
    const res = await postJson<TeaserResult>('/v1/scan/fmc541', {
      mode: modeParam,
      invoice: parsed,
    });
    setLoading(false);
    if (res.error) {
      setErr(res.error);
    }
    setResult(res.data);
  };

  return (
    <div className="min-h-screen executive-canvas text-fg p-4">
      <Card hero className="max-w-2xl mx-auto overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <SentinelLogo className="w-5 h-5 text-fg" />
            <div>
              <div className="text-[13px] font-semibold tracking-[-0.015em] text-fg">
                FMC 46 CFR Part 541 Audit Scanner
              </div>
              <div className="text-[11px] text-fg-dim">
                Embedded {modeParam === 'full' ? 'full report' : 'teaser'} · Synthetic Golden Corpus ready
              </div>
            </div>
          </div>
          <Badge tone="pass">Zero Signup</Badge>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-fg-muted">
              Sample case loaded: <span className="text-fg font-medium">DND-2026-88412</span>{' '}
              <span className="ltr-pin font-mono text-fg-dim tabular-nums">($24,200)</span>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="emerald" size="sm" onClick={runScan} disabled={loading}>
                <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                {loading ? 'Auditing...' : 'Run Statutory Scan'}
              </Button>
              <a
                href="/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg"
              >
                Full workbench
                <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
              </a>
            </div>
          </div>

          {err ? (
            <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              <span>{err}</span>
            </div>
          ) : null}

          {result && result.verdict ? (
            <div className="space-y-3 pt-3 border-t border-border">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Verdict</div>
                  <div className="mt-1.5">
                    <Badge tone={verdictTone(result.verdict)} mono>{result.verdict}</Badge>
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Unenforceable exposure</div>
                  <div className="text-base font-semibold tabular-nums text-block mt-1">
                    ${Number(result.total_unenforceable_usd ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3">
                  <div className="text-[11px] text-fg-dim">Est. unlock ROI</div>
                  <div className="text-base font-semibold tabular-nums text-pass mt-1">
                    {Number(result.roi_multiple ?? 0).toFixed(1)}x
                  </div>
                </div>
              </div>

              {result.visible_defects && result.visible_defects.length > 0 ? (
                <div className="p-3.5 rounded-md bg-block/10 space-y-1">
                  <div className="flex items-center gap-2 text-[11px] font-mono text-block">
                    <span>{result.visible_defects[0].ruleId}</span>
                    <span className="text-fg-dim">·</span>
                    <span>{result.visible_defects[0].clause}</span>
                  </div>
                  <p className="text-xs text-fg leading-relaxed">{result.visible_defects[0].message}</p>
                </div>
              ) : null}

              {Number(result.locked_defects_count ?? 0) > 0 ? (
                <div className="px-3.5 py-2.5 rounded-md bg-elevated flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-hold" strokeWidth={1.5} />
                    {result.locked_defects_count} additional defect(s) detected in teaser mode
                  </span>
                  <span className="font-mono text-fg tabular-nums">
                    Unlock ${result.unlock_price_usd ?? 149}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <Disclosure label="Inspect Raw JSON Payload">
          <textarea
            value={payloadText}
            onChange={(e) => setPayloadText(e.target.value)}
            rows={7}
            spellCheck={false}
            className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
          />
        </Disclosure>

        <div className="px-5 py-3 border-t border-border text-[11px] text-fg-dim leading-snug">
          Automated Invoice Verification, Cryptographic Archiving &amp; Factual Draft Generation — Not Legal Advice, Not a Bank, Not a Customs Broker, Not an FTA-Accredited ASP.
        </div>
      </Card>
    </div>
  );
}
