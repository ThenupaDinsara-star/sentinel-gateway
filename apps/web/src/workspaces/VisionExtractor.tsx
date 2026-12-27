import React, { useState } from 'react';
import { ScanEye, Upload, ShieldAlert, AlertTriangle, CheckCircle2, Cpu } from 'lucide-react';
import { postJson } from '../lib/api';
import { SAMPLE_EXTRACTED_TUPLES } from '../lib/presets';
import { DICTIONARY, Ltr, formatNumber, type Locale } from '../i18n/index';
import { Badge, Button, Card, CardHeader, StatTile } from '../components/ui';

interface ExtractedTuple {
  field_name: string;
  value: string | number | boolean | null;
  page: number;
  bbox: [number, number, number, number];
  confidence: number;
  source_quote: string;
}

export function VisionExtractor({ locale }: { locale: Locale }) {
  const ar = locale === 'ar';
  const dict = DICTIONARY[locale];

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

  const extractionMode = telemetry?.extraction_mode ? String(telemetry.extraction_mode) : null;
  const fallbackReason = telemetry?.fallback_reason ? String(telemetry.fallback_reason) : null;
  const primaryHttpStatus =
    typeof telemetry?.primary_http_status === 'number' ? telemetry.primary_http_status : null;
  const stageMs =
    telemetry?.stage_ms && typeof telemetry.stage_ms === 'object'
      ? (telemetry.stage_ms as Record<string, number>)
      : null;

  return (
    <div className="space-y-6">
      {/* ZDR, Extraction Mode & Model Telemetry Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <StatTile
          label={dict.visionModeLabel}
          value={
            <Ltr className="text-[13px] font-mono">
              {extractionMode ?? 'standby'}
            </Ltr>
          }
          tone={
            extractionMode === 'deterministic_fast_path'
              ? 'pass'
              : extractionMode === 'gemini_fallback'
                ? 'hold'
                : 'info'
          }
          sub={
            fallbackReason ? (
              <Ltr className="font-mono">{fallbackReason}</Ltr>
            ) : (
              <Ltr>0-LLM fast path</Ltr>
            )
          }
        />
        <StatTile
          label={ar ? 'النموذج المستخدم' : 'Model Used'}
          value={
            <Ltr className="text-[13px] font-mono">
              {String(telemetry?.model_used ?? 'gemini-helium')}
            </Ltr>
          }
          sub={
            primaryHttpStatus !== null ? (
              <Ltr className="font-mono">HTTP {primaryHttpStatus}</Ltr>
            ) : (
              <Ltr>Interactions API</Ltr>
            )
          }
        />
        <StatTile
          label={ar ? 'عمق التفكير' : 'Thinking Level'}
          value={
            <Ltr className="text-[13px] font-mono">
              {String(telemetry?.thinking_level ?? 'minimal')}
            </Ltr>
          }
          sub={ar ? 'إعادة محاولة محدودة' : 'Bounded retry'}
        />
        <StatTile
          label={ar ? 'المحاولات' : 'Attempts'}
          value={<Ltr className="font-mono">{telemetry ? String(telemetry.attempt_count ?? 1) : '--'}</Ltr>}
          sub={telemetry?.fallback_triggered ? (ar ? 'بديل مفعّل' : 'Fallback active') : ar ? 'أساسي' : 'Primary'}
          tone={telemetry?.fallback_triggered ? 'hold' : 'neutral'}
        />
        <StatTile
          label={dict.latencyCol}
          value={
            <Ltr className="font-mono">
              {telemetry ? `${formatNumber(Number(telemetry.upstream_latency_ms ?? telemetry.cpu_ms ?? 0), locale, 1)}ms` : '--'}
            </Ltr>
          }
          sub={ar ? 'نداء عديم الحالة' : 'Stateless call'}
        />
        <StatTile
          label={dict.visionZdrBadge}
          value={ar ? 'مفعّل' : 'Enforced'}
          tone="pass"
          sub={<Ltr className="font-mono">store: false</Ltr>}
        />
      </div>

      {/* Stage Diagnostics Pills when live telemetry exists */}
      {stageMs ? (
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-fg-dim">
          <span className="font-medium text-fg-muted">{dict.visionStageTimings}:</span>
          {Object.entries(stageMs).map(([k, v]) => (
            <Badge key={k} tone="neutral" mono>
              <Ltr>
                {k}: {Number(v).toFixed(1)}ms
              </Ltr>
            </Badge>
          ))}
        </div>
      ) : null}

      {/* Input Controls */}
      <Card className="overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <CardHeader
          title={dict.visionTitle}
          subtitle={dict.visionSubtitle}
          icon={<ScanEye className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label className="ease-sentinel cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium rounded-md border border-border-strong bg-elevated hover:bg-subtle text-fg">
                <Upload className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                <span className="max-w-[180px] truncate">
                  {uploadedBase64 ? <Ltr>{uploadedBase64.filename}</Ltr> : dict.browseFile}
                </span>
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleFile}
                  className="hidden"
                />
              </label>
              <Button variant="emerald" size="sm" onClick={runExtract} disabled={loading}>
                <Cpu className="w-4 h-4" strokeWidth={1.6} />
                {loading ? dict.scanning : dict.visionExtractBtn}
              </Button>
            </div>
          }
        />
        <div className="p-5 space-y-3.5">
          <div className="text-[12.5px] text-fg-dim flex flex-wrap items-center justify-between gap-2">
            <span>{dict.visionDropTitle}</span>
            <Ltr className="font-mono">PDF / PNG / JPEG / WebP &lt;= 10 MiB</Ltr>
          </div>
          <textarea
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setUploadedBase64(null);
            }}
            rows={5}
            spellCheck={false}
            className="ltr-pin w-full px-4 py-3 text-[12.5px] font-mono leading-relaxed rounded-md bg-bg border border-border text-fg focus:border-info"
          />

          {error ? (
            <div className="px-4 py-3 rounded-lg bg-hold/12 text-[13px] flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-hold-ink shrink-0 mt-0.5" strokeWidth={1.6} />
              <div className="min-w-0">
                <div className="font-semibold text-hold-ink">
                  <Ltr className="font-mono">
                    HTTP {error.status} {error.code ? `(${error.code})` : ''}
                  </Ltr>
                </div>
                <p className="text-[12.5px] text-fg-muted mt-0.5 break-words">
                  {error.code === 'GEMINI_KEY_MISSING' ? dict.visionKeyMissing : <Ltr>{error.message}</Ltr>}{' '}
                  {ar
                    ? 'يتم عرض معاينة العينة أدناه لاستكشاف إحداثيات التوثيق.'
                    : 'Displaying the labeled sample grounding preview below.'}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {held ? (
        <div className="px-4 py-3.5 rounded-xl bg-hold/12 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-hold-ink shrink-0 mt-0.5" strokeWidth={1.6} />
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-hold-ink">{dict.killSwitchTitle}</div>
            <p className="text-[13px] text-fg-muted mt-0.5 leading-relaxed">
              {ar ? 'أقل درجة ثقة مرصودة هي' : 'Lowest bounding-box confidence is'}{' '}
              <Ltr className="font-mono font-semibold text-hold-ink">{minConf.toFixed(2)}</Ltr>{' '}
              <Ltr className="font-mono">(&lt; 0.88)</Ltr>.
            </p>
          </div>
        </div>
      ) : null}

      {/* Dual Pane: SVG 6-Tuple Overlay <-> Confidence Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6">
          <CardHeader
            title={ar ? 'طبقة الإحداثيات التفاعلية (0-1000)' : 'Interactive 6-Tuple Grounding Overlay'}
            subtitle={
              isSampleView
                ? dict.visionEmpty
                : ar
                  ? 'نتيجة استخراج مباشرة من بوابة الحافة'
                  : 'Live extracted grounding overlay'
            }
            action={
              <Badge tone={isSampleView ? 'neutral' : 'pass'}>
                {isSampleView ? dict.sampleTag : <Ltr>{extractionMode ?? 'Live'}</Ltr>}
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
                    alt={ar ? 'معاينة المستند المرفوع' : 'Uploaded document preview'}
                    className="absolute inset-0 w-full h-full object-contain opacity-85"
                  />
                ) : (
                  <div
                    dir="ltr"
                    className="absolute inset-0 font-mono text-[10px] leading-tight text-fg-dim select-none pointer-events-none"
                  >
                    <div className="absolute" style={{ top: '5.5%', left: '6.5%' }}>
                      <div className="text-fg font-semibold text-[11px]">TAX INVOICE</div>
                      <div>UAE Peppol PINT AE v1.0.5</div>
                    </div>
                    <div className="absolute text-fg" style={{ top: '6.4%', left: '60%' }}>
                      INV-AE-2026-00419
                    </div>
                    <div className="absolute" style={{ top: '11.4%', left: '60%' }}>
                      2026-12-15
                    </div>
                    <div className="absolute text-fg-muted font-medium" style={{ top: '18.2%', left: '7.5%' }}>
                      Al Noor Industrial Supplies LLC
                    </div>
                    <div className="absolute" style={{ top: '23.5%', left: '7.5%' }}>
                      TRN: 100234567890003
                    </div>
                    <div className="absolute text-fg-muted font-medium" style={{ top: '18.2%', left: '54.5%' }}>
                      Emirates Logistics Hub PJSC
                    </div>
                    <div className="absolute" style={{ top: '23.5%', left: '54.5%' }}>
                      TRN: 100987654321003
                    </div>
                    <div
                      className="absolute border-t border-b border-border/80"
                      style={{ top: '36%', left: '6.5%', right: '6.5%', height: '18%' }}
                    />
                    <div className="absolute" style={{ top: '44.8%', left: '7.5%' }}>
                      Precision Valve Assembly (x10)
                    </div>
                    <div className="absolute text-fg" style={{ top: '44.8%', left: '70%' }}>
                      AED 15,000.00
                    </div>
                    <div className="absolute" style={{ top: '57.3%', left: '7.5%' }}>
                      VAT 5% (Category S)
                    </div>
                    <div className="absolute text-fg" style={{ top: '57.3%', left: '70%' }}>
                      AED 750.00
                    </div>
                    <div className="absolute font-semibold text-fg" style={{ top: '63.6%', left: '7.5%' }}>
                      TOTAL DUE
                    </div>
                    <div className="absolute font-semibold text-fg" style={{ top: '63.6%', left: '70%' }}>
                      AED 15,750.00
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
                      <g key={idx} onClick={() => setActiveIdx(idx)} style={{ cursor: 'pointer' }}>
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

            <div className="mt-4 flex flex-wrap items-center justify-center gap-5 text-[12.5px] text-fg-dim">
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-pass" />
                <Ltr className="font-mono">C &gt;= 0.88</Ltr> {dict.verdictPass}
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-hold" />
                <Ltr className="font-mono">C &lt; 0.88</Ltr> {dict.humanReviewHold}
              </span>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader
            title={dict.visionExtractedFields}
            subtitle={
              ar
                ? 'اضغط على أي حقل لتمييز إحداثياته على المستند'
                : 'Select any row to highlight its bounding box on the overlay'
            }
            action={
              <Ltr className="text-[12.5px] font-mono text-fg-dim">
                min C ={' '}
                <strong className={held ? 'text-hold-ink' : 'text-pass-ink'}>
                  {minConf.toFixed(2)}
                </strong>
              </Ltr>
            }
          />
          <div className="overflow-x-auto max-h-[560px]">
            {loading ? (
              <div className="p-5 space-y-2.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-14 rounded-md skeleton-shimmer" />
                ))}
              </div>
            ) : (
              <table className="w-full text-[13.5px] min-w-[460px]">
                <thead className="bg-elevated border-b border-border text-[12px] font-medium text-fg-dim sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5 text-start">{dict.visionField}</th>
                    <th className="px-4 py-2.5 text-start">{dict.visionValue}</th>
                    <th className="px-4 py-2.5 text-start">{dict.visionBbox}</th>
                    <th className="px-4 py-2.5 text-end">C</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {tuples.map((tp, idx) => {
                    const low = tp.confidence < 0.88;
                    const selected = activeIdx === idx;
                    return (
                      <tr
                        key={idx}
                        onClick={() => setActiveIdx(idx)}
                        className={`cursor-pointer transition-colors ${
                          selected
                            ? low
                              ? 'bg-hold/15'
                              : 'bg-pass/15'
                            : 'hover:bg-elevated/50'
                        }`}
                      >
                        <td className="px-4 py-3 align-top">
                          <div className="flex items-center gap-1.5">
                            {low ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-hold-ink shrink-0" strokeWidth={1.6} />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 text-pass-ink shrink-0" strokeWidth={1.6} />
                            )}
                            <Ltr className="font-mono text-[13px] font-medium text-fg">{tp.field_name}</Ltr>
                          </div>
                          <div className="text-[12px] text-fg-dim mt-0.5 break-words">
                            <Ltr>{tp.source_quote}</Ltr>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top text-fg">
                          <Ltr className="font-mono text-[13px]">{String(tp.value)}</Ltr>
                        </td>
                        <td className="px-4 py-3 align-top font-mono text-[12px] text-fg-dim whitespace-nowrap">
                          <Ltr>
                            {dict.visionPage} {tp.page} [{tp.bbox.join(', ')}]
                          </Ltr>
                        </td>
                        <td className="px-4 py-3 align-top text-end whitespace-nowrap">
                          <Badge tone={low ? 'hold' : 'pass'} mono>
                            <Ltr>{tp.confidence.toFixed(2)}</Ltr>
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          <div className="px-5 py-3 border-t border-border text-[12px] text-fg-dim">
            {dict.disclaimerShort}
          </div>
        </Card>
      </div>
    </div>
  );
}
