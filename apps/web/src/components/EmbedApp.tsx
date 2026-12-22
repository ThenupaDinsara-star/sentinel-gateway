import React, { useState, useEffect } from 'react';
import { ShieldAlert, Play, ExternalLink, Lock, Download } from 'lucide-react';
import { APP_VERSION } from '../config/version';
import { postJson, resolveApiUrl, safeHref } from '../lib/api';
import { SYNTHETIC_FMC541_VOIDABLE } from '../lib/presets';
import { I18N, Ltr, formatNumber, formatUsd, type Locale } from '../i18n/index';
import { Badge, Button, Card, Disclosure, HashChip, verdictTone } from './ui';
import { SentinelLogo } from './Icons';

interface TeaserResult {
  ok?: boolean;
  run_id?: string;
  verdict?: string;
  voidable?: boolean;
  total_unenforceable_usd?: number;
  unlock_price_usd?: number;
  roi_multiple?: number;
  sha256_manifest?: string;
  leaf_hash?: string;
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
  const locale: Locale = params.get('lang') === 'ar' ? 'ar' : 'en';
  const ar = locale === 'ar';
  const dict = I18N[locale].t;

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
    root.dir = ar ? 'rtl' : 'ltr';
    root.lang = locale;
  }, [themeParam, ar, locale]);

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
      setErr(ar ? 'حمولة JSON غير صالحة.' : 'Invalid JSON payload.');
      return;
    }
    setLoading(true);
    const res = await postJson<TeaserResult>('/v1/scan/fmc541', {
      mode: modeParam,
      invoice: parsed,
    });
    setLoading(false);
    if (res.error) setErr(res.error);
    setResult(res.data);
  };

  const certHref = result?.certificate_url
    ? safeHref(resolveApiUrl(result.certificate_url))
    : result?.run_id
      ? safeHref(resolveApiUrl(`/v1/runs/${encodeURIComponent(result.run_id)}/certificate.html`))
      : null;

  return (
    <div className="min-h-screen executive-canvas text-fg p-3 sm:p-4">
      <Card hero className="max-w-2xl mx-auto overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <div className="px-4 sm:px-5 py-3.5 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <SentinelLogo className="w-5 h-5 text-fg shrink-0" />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold tracking-[-0.015em] text-fg flex flex-wrap items-center gap-2">
                <span>{ar ? 'فاحص فواتير FMC 46 CFR Part 541' : 'FMC 46 CFR Part 541 Audit Scanner'}</span>
                <Ltr className="text-[11px] font-mono text-fg-dim font-normal">{APP_VERSION}</Ltr>
              </div>
              <div className="text-[11px] text-fg-dim">
                {ar
                  ? `عرض مدمج (${modeParam === 'full' ? 'كامل' : 'مختصر'}) · جاهز للبيانات الاصطناعية`
                  : `Embedded ${modeParam === 'full' ? 'full report' : 'teaser'} · Synthetic Golden Corpus ready`}
              </div>
            </div>
          </div>
          <Badge tone="pass">{ar ? 'دون تسجيل' : 'Zero Signup'}</Badge>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-fg-muted flex flex-wrap items-center gap-1.5">
              <span>{ar ? 'العينة المحمّلة:' : 'Sample case loaded:'}</span>
              <Ltr className="text-fg font-mono font-medium">DND-2026-88412</Ltr>
              <Ltr className="font-mono text-fg-dim tabular-nums">({formatUsd(24200, locale)})</Ltr>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="emerald" size="sm" onClick={runScan} disabled={loading}>
                <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                {loading ? dict.scanning : dict.runScan}
              </Button>
              <a
                href={safeHref('/') ?? '/'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg whitespace-nowrap"
              >
                {ar ? 'المنصة الكاملة' : 'Full workbench'}
                <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
              </a>
            </div>
          </div>

          {err ? (
            <div className="px-3.5 py-2.5 rounded-md bg-block/10 text-block-ink text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              <span>{err}</span>
            </div>
          ) : null}

          {result && result.verdict ? (
            <div className="space-y-3 pt-3 border-t border-border">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="bg-elevated rounded-md p-3 border border-border">
                  <div className="text-[11px] text-fg-dim">{dict.statusCol}</div>
                  <div className="mt-1.5">
                    <Badge tone={verdictTone(result.verdict)} mono>
                      <Ltr>{result.verdict}</Ltr>
                    </Badge>
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3 border border-border">
                  <div className="text-[11px] text-fg-dim">{dict.unenforceableUsd}</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-block-ink mt-1">
                    <Ltr>{formatUsd(Number(result.total_unenforceable_usd ?? 0), locale)}</Ltr>
                  </div>
                </div>
                <div className="bg-elevated rounded-md p-3 border border-border">
                  <div className="text-[11px] text-fg-dim">{dict.roiMultiple}</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-pass-ink mt-1">
                    <Ltr>{formatNumber(Number(result.roi_multiple ?? 0), locale, 1)}x</Ltr>
                  </div>
                </div>
              </div>

              {result.visible_defects && result.visible_defects.length > 0 ? (
                <div className="p-3.5 rounded-md bg-block/10 border border-block/20 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-block-ink">
                    <Ltr>{result.visible_defects[0].ruleId}</Ltr>
                    <span className="text-fg-dim">·</span>
                    <Ltr>{result.visible_defects[0].clause}</Ltr>
                  </div>
                  <p className="text-xs text-fg leading-relaxed">
                    <Ltr>{result.visible_defects[0].message}</Ltr>
                  </p>
                </div>
              ) : null}

              {Number(result.locked_defects_count ?? 0) > 0 ? (
                <div className="px-3.5 py-2.5 rounded-md bg-elevated border border-border flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-hold-ink shrink-0" strokeWidth={1.5} />
                    {ar
                      ? `تم رصد ${result.locked_defects_count} مخالفة إضافية في العرض المختصر`
                      : `${result.locked_defects_count} additional defect(s) detected in teaser mode`}
                  </span>
                  <Ltr className="font-mono text-fg tabular-nums">
                    {ar ? 'تفعيل' : 'Unlock'} {formatUsd(Number(result.unlock_price_usd ?? 149), locale)}
                  </Ltr>
                </div>
              ) : null}

              {result.run_id || certHref || result.leaf_hash || result.sha256_manifest ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {result.run_id ? <HashChip label="run" value={result.run_id} /> : null}
                    {result.leaf_hash || result.sha256_manifest ? (
                      <HashChip label="sha256" value={result.leaf_hash || result.sha256_manifest} />
                    ) : null}
                  </div>
                  {certHref ? (
                    <a
                      href={certHref}
                      download={`sentinel-cert-${result.run_id ?? 'report'}.html`}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-info-ink hover:underline whitespace-nowrap"
                    >
                      <Download className="w-3 h-3" strokeWidth={1.5} />
                      {dict.offlineCertBtn}
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <Disclosure label={ar ? 'معاينة حمولة JSON الخام' : 'Inspect Raw JSON Payload'}>
          <textarea
            value={payloadText}
            onChange={(e) => setPayloadText(e.target.value)}
            rows={7}
            spellCheck={false}
            className="ltr-pin w-full px-3 py-2 text-[11px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
          />
        </Disclosure>

        <div className="px-4 sm:px-5 py-3 border-t border-border text-[11px] text-fg-dim leading-snug">
          {dict.disclaimerBanner}
        </div>
      </Card>
    </div>
  );
}
