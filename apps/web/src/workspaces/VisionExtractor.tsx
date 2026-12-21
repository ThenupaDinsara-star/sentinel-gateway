import React, { useState } from 'react';
import { ScanEye, Upload, ShieldAlert, AlertTriangle, CheckCircle2, Cpu } from 'lucide-react';
import { postJson } from '../lib/api';
import { SAMPLE_EXTRACTED_TUPLES } from '../lib/presets';
import { I18N, type Locale } from '../lib/i18n';
import { Badge, Button, Card, CardHeader, StatTile } from '../components/ui';

interface ExtractedTuple {
  field_name: string;
  value: string | number | boolean | null;
  page: number;
  bbox: [number, number, number, number]; // [ymin, xmin, ymax, xmax] 0-1000
  confidence: number;
  source_quote: string;
}

export function VisionExtractor({ locale }: { locale: Locale }) {
  const t = I18N[locale];
  const [rawText, setRawText] = useState(
    'TAX INVOICE INV-AE-2026-00419\nDate: 2026-12-15T14:30:00+04:00\nSeller: Al Noor Industrial Supplies LLC (TRN: 100234567890003)\nBuyer: Emirates Logistics Hub PJSC (TRN: 100987654321003)\nPrecision Valve Assembly x10 @ AED 1,500 = AED 15,000.00\nVAT 5%: AED 750.00\nTotal Due: AED 15,750.00'
  );
  const [tuples, setTuples] = useState<ExtractedTuple[]>(SAMPLE_EXTRACTED_TUPLES);
  const [isSampleView, setIsSampleView] = useState(true);
  const [activeIdx, setActiveIdx] = useState<number | null>(3);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ status: number; code?: string; message: string } | null>(null);
  const [telemetry, setTelemetry] = useState<Record<string, unknown> | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [uploadedBase64, setUploadedBase64] = useState<{ base64: string; mimeType: string; filename: string } | null>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/')) {
      setUploadedPreviewUrl(URL.createObjectURL(file));
    } else {
      setUploadedPreviewUrl(null);
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      setUploadedBase64({ base64, mimeType: file.type || 'application/pdf', filename: file.name });
    };
    reader.readAsDataURL(file);
  };

  const runExtract = async () => {
    setLoading(true);
    setError(null);
    const body = uploadedBase64
      ? {
          base64: uploadedBase64.base64,
          mimeType: uploadedBase64.mimeType,
          filename: uploadedBase64.filename,
          docType: 'PINT_AE_INVOICE',
        }
      : {
          rawText,
          docType: 'PINT_AE_INVOICE',
        };
    const res = await postJson<Record<string, unknown>>('/v1/extract', body);
    setLoading(false);

    if (res.error) {
      setError({
        status: res.meta.status,
        code: typeof res.data?.code === 'string' ? res.data.code : undefined,
        message: res.error,
      });
      return;
    }

    if (Array.isArray(res.data.extracted_tuples) && res.data.extracted_tuples.length > 0) {
      setTuples(res.data.extracted_tuples as ExtractedTuple[]);
      setIsSampleView(false);
    }
    setTelemetry(res.data);
  };

  const minConf = tuples.length > 0 ? Math.min(...tuples.map((x) => x.confidence)) : 0;
  const held = minConf < 0.88;

  return (
    <div className="space-y-6">
      {/* ZDR Telemetry Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <StatTile
          label="Primary model"
          value={<span className="text-[13px] font-mono ltr-pin">{String(telemetry?.model_used ?? 'gemini-helium')}</span>}
          sub={telemetry ? 'Live response' : 'Interactions API'}
        />
        <StatTile
          label="Thinking depth"
          value={<span className="text-[13px] font-mono ltr-pin">{String(telemetry?.thinking_level ?? 'minimal')}</span>}
          sub="Bounded retry"
        />
        <StatTile
          label="Attempts"
          value={telemetry ? String(telemetry.attempt_count ?? 1) : 'Ready'}
          sub="Escalation cap"
        />
        <StatTile
          label="Fallback model"
          value={<span className="text-[13px] font-mono ltr-pin">{telemetry?.fallback_triggered ? 'Triggered' : 'Standby'}</span>}
          tone={telemetry?.fallback_triggered ? 'hold' : 'neutral'}
          sub="gemini-3.5-flash-lite"
        />
        <StatTile
          label="Upstream latency"
          value={telemetry ? `${Number(telemetry.upstream_latency_ms ?? 0)} ms` : '--'}
          sub="Stateless call"
        />
        <StatTile
          label="Privacy mode"
          value="ZDR Enforced"
          tone="pass"
          sub="store: false"
        />
      </div>

      {/* Input Controls */}
      <Card className="overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <CardHeader
          title="Multimodal document intake"
          subtitle="Upload PDF, PNG, JPEG, or WebP (≤ 10 MiB) or paste invoice text for 6-tuple bounding-box grounding"
          icon={<ScanEye className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label className="ease-sentinel cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border-strong bg-elevated hover:bg-subtle text-fg">
                <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span className="max-w-[160px] truncate">
                  {uploadedBase64 ? uploadedBase64.filename : 'Upload File'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleFile}
                  className="hidden"
                />
              </label>
              <Button variant="emerald" size="sm" onClick={runExtract} disabled={loading}>
                <Cpu className="w-3.5 h-3.5" strokeWidth={1.6} />
                {loading ? 'Extracting...' : 'Extract 6-Tuples'}
              </Button>
            </div>
          }
        />
        <div className="p-5 space-y-3">
          <textarea
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setUploadedBase64(null);
            }}
            rows={4}
            spellCheck={false}
            className="ltr-pin w-full px-3.5 py-2.5 text-[11px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info"
          />

          {error ? (
            <div className="px-4 py-3 rounded-md bg-hold/10 text-xs flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-hold shrink-0 mt-0.5" strokeWidth={1.5} />
              <div>
                <div className="font-semibold text-hold">
                  HTTP {error.status} {error.code ? `(${error.code})` : ''}
                </div>
                <p className="text-[11px] text-fg-muted mt-0.5">
                  {error.message}. Displaying the labeled Synthetic Golden Corpus preview below so you can inspect coordinate grounding.
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {held ? (
        <div className="px-5 py-4 rounded-lg border border-hold/30 bg-hold/10 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-hold shrink-0 mt-0.5" strokeWidth={1.6} />
          <div>
            <div className="text-xs font-semibold text-hold">{t.killSwitchTitle}</div>
            <p className="text-xs text-fg-muted mt-0.5 leading-relaxed">
              Lowest bounding-box confidence is <span className="ltr-pin font-mono text-hold">{minConf.toFixed(2)}</span> (&lt; 0.88). Select the amber field card to inspect coordinates.
            </p>
          </div>
        </div>
      ) : null}

      {/* Dual Pane: SVG 6-Tuple Overlay <-> Clickable Field Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6">
          <CardHeader
            title="Interactive 6-tuple grounding overlay"
            subtitle={isSampleView ? 'Synthetic Golden Corpus preview (normalized 0–1000)' : 'Live extracted grounding overlay'}
            action={
              <Badge tone={isSampleView ? 'neutral' : 'pass'}>
                {isSampleView ? 'Synthetic Preview' : 'Live Gemini'}
              </Badge>
            }
          />
          <div className="p-5">
            {loading ? (
              <div className="w-full aspect-[3/4] max-h-[500px] mx-auto rounded-lg skeleton-shimmer" />
            ) : (
              <div className="relative w-full aspect-[3/4] max-h-[500px] mx-auto bg-bg border border-border rounded-lg overflow-hidden">
                {uploadedPreviewUrl ? (
                  <img
                    src={uploadedPreviewUrl}
                    alt="Uploaded document preview"
                    className="absolute inset-0 w-full h-full object-contain opacity-85"
                  />
                ) : (
                  <div className="absolute inset-0 p-6 flex flex-col justify-between text-[10px] font-mono text-fg-dim select-none pointer-events-none">
                    <div className="flex justify-between">
                      <div>
                        <div className="text-fg-muted font-semibold">TAX INVOICE</div>
                        <div>UAE Peppol PINT AE v1.0.5</div>
                      </div>
                      <div className="text-end">
                        <div>INV-AE-2026-00419</div>
                        <div>2026-12-15</div>
                      </div>
                    </div>
                    <div className="border-t border-b border-border py-10 space-y-2">
                      <div className="flex justify-between">
                        <span>Precision Valve Assembly (x10)</span>
                        <span>AED 15,000.00</span>
                      </div>
                      <div className="flex justify-between text-fg-dim">
                        <span>VAT 5% (Category S)</span>
                        <span>AED 750.00</span>
                      </div>
                    </div>
                    <div className="flex justify-end font-semibold text-fg-muted">
                      TOTAL DUE: AED 15,750.00
                    </div>
                  </div>
                )}

                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full"
                >
                  {tuples.map((tp, idx) => {
                    const [ymin, xmin, ymax, xmax] = tp.bbox;
                    const low = tp.confidence < 0.88;
                    const selected = activeIdx === idx;
                    const stroke = low ? '#F59E0B' : '#10B981';
                    const fill = low
                      ? selected
                        ? 'rgba(245, 158, 11, 0.25)'
                        : 'rgba(245, 158, 11, 0.1)'
                      : selected
                        ? 'rgba(16, 185, 129, 0.22)'
                        : 'rgba(16, 185, 129, 0.07)';
                    return (
                      <g
                        key={idx}
                        onClick={() => setActiveIdx(idx)}
                        style={{ cursor: 'pointer' }}
                      >
                        <rect
                          x={xmin}
                          y={ymin}
                          width={Math.max(8, xmax - xmin)}
                          height={Math.max(8, ymax - ymin)}
                          rx={6}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={selected ? 5 : 2.5}
                        />
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-[11px] text-fg-dim">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-pass" />
                C ≥ 0.88 Pass
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-hold" />
                C &lt; 0.88 Kill-Switch Hold
              </span>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader
            title="Extracted field confidence cards"
            subtitle="Click any field to focus its coordinates on the document overlay"
            action={
              <span className="ltr-pin text-[11px] font-mono text-fg-dim">
                min C = <strong className={held ? 'text-hold' : 'text-pass'}>{minConf.toFixed(2)}</strong>
              </span>
            }
          />
          <div className="p-4 space-y-2 max-h-[540px] overflow-auto">
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-16 rounded-md skeleton-shimmer" />
              ))
            ) : (
              tuples.map((tp, idx) => {
                const low = tp.confidence < 0.88;
                const selected = activeIdx === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className={`ease-sentinel w-full text-start p-3.5 rounded-md transition-colors ${
                      selected
                        ? low
                          ? 'bg-hold/15'
                          : 'bg-pass/15'
                        : 'bg-elevated/60 hover:bg-elevated'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {low ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-hold shrink-0" strokeWidth={1.6} />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-pass shrink-0" strokeWidth={1.6} />
                        )}
                        <span className="ltr-pin text-xs font-mono font-semibold text-fg truncate">
                          {tp.field_name}
                        </span>
                      </div>
                      <Badge tone={low ? 'hold' : 'pass'} mono>C = {tp.confidence.toFixed(2)}</Badge>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="ltr-pin text-xs font-mono text-fg">{String(tp.value)}</span>
                      <span className="ltr-pin text-[10px] font-mono text-fg-dim">
                        p{tp.page} [{tp.bbox.join(', ')}]
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-dim mt-1 truncate">
                      {tp.source_quote}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
