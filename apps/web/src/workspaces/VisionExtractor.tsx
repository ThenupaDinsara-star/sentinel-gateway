import React, { useEffect, useRef, useState } from 'react';
import { ScanEye, Upload, ShieldAlert, AlertTriangle, CheckCircle2, Cpu } from 'lucide-react';
import { postJson } from '../lib/api';
import { SAMPLE_EXTRACTED_TUPLES } from '../lib/presets';
import { I18N, Ltr, formatMoney, formatNumber, type Locale } from '../i18n/index';
import { Badge, BdiToken, Button, Card, CardHeader, StatTile } from '../components/ui';
import { CONFIDENCE_THRESHOLD } from '../state/workbenchStore';

interface ExtractedTuple {
  field_name: string;
  value: string | number | boolean | null;
  page: number;
  bbox: [number, number, number, number]; // [ymin, xmin, ymax, xmax] 0-1000
  confidence: number;
  source_quote: string;
}

export type VisionDocumentId = 'INV-005' | 'INV-AE-2026-00419';

function syntheticDocumentText(documentId: VisionDocumentId): string {
  return documentId === 'INV-005'
    ? 'SYNTHETIC INVOICE INV-005\nDate: 2026-12-15\nSeller: Sample Components Ltd.\nBuyer: Example Research LLC\nPrecision Components x10: USD 1,500.00\nTax: USD 64.00\nTotal Due: USD 1,564.00'
    : 'SYNTHETIC TAX INVOICE INV-AE-2026-00419\nDate: 2026-12-15T14:30:00+04:00\nSeller: Al Noor Industrial Supplies LLC (TRN: 100234567890003)\nBuyer: Emirates Logistics Hub PJSC (TRN: 100987654321003)\nPrecision Valve Assembly x10 @ AED 1,500 = AED 15,000.00\nVAT 5%: AED 750.00\nTotal Due: AED 15,750.00';
}

export function syntheticTuples(documentId: VisionDocumentId): ExtractedTuple[] {
  if (documentId === 'INV-AE-2026-00419') return SAMPLE_EXTRACTED_TUPLES;
  const substitutions: Record<string, { value: number | string; quote: string }> = {
    invoiceNumber: { value: documentId, quote: `Invoice No: ${documentId}` },
    sellerName: { value: 'Sample Components Ltd.', quote: 'Sample Components Ltd.' },
    sellerTrn15: { value: 'NOT APPLICABLE', quote: 'No UAE TRN in USD sample' },
    buyerTrn15: { value: 'NOT APPLICABLE', quote: 'No UAE TRN in USD sample' },
    lineItemTotal: { value: 1500, quote: 'USD 1,500.00' },
    vatTotal: { value: 64, quote: 'Tax: USD 64.00' },
    grossTotal: { value: 1564, quote: 'Total Due: USD 1,564.00' },
  };
  return SAMPLE_EXTRACTED_TUPLES.map((tuple) => {
    const replacement = substitutions[tuple.field_name];
    return replacement
      ? { ...tuple, value: replacement.value, source_quote: replacement.quote, confidence: 0.98 }
      : { ...tuple, confidence: 0.98, source_quote: tuple.source_quote.replace(/AED/g, 'USD') };
  });
}

export function VisionExtractor({
  locale,
  documentId = 'INV-AE-2026-00419',
  onDocumentChange,
}: {
  locale: Locale;
  documentId?: VisionDocumentId;
  onDocumentChange?: (documentId: VisionDocumentId) => void;
}) {
  const ar = locale === 'ar';
  const t = I18N[locale];
  const dict = t.t;

  const [rawText, setRawText] = useState(() => syntheticDocumentText(documentId));
  const [tuples, setTuples] = useState<ExtractedTuple[]>(() => syntheticTuples(documentId));
  const [isSampleView, setIsSampleView] = useState(true);
  const [activeIdx, setActiveIdx] = useState<number | null>(3);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ status: number; code?: string; message: string } | null>(null);
  const [telemetry, setTelemetry] = useState<Record<string, unknown> | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [uploadedBase64, setUploadedBase64] = useState<{ base64: string; mimeType: string; filename: string } | null>(null);
  const [overlayWidth, setOverlayWidth] = useState(0);
  const [overlayHeight, setOverlayHeight] = useState(0);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRawText(
      syntheticDocumentText(documentId)
    );
    setTuples(syntheticTuples(documentId));
    setIsSampleView(true);
    setActiveIdx(3);
    setUploadedPreviewUrl(null);
    setUploadedBase64(null);
  }, [documentId]);

  useEffect(() => {
    const node = overlayRef.current;
    if (!node) return;
    const update = () => {
      setOverlayWidth(node.getBoundingClientRect().width);
      setOverlayHeight(node.getBoundingClientRect().height);
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [uploadedPreviewUrl, isSampleView, documentId]);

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

  const minConf = tuples.length > 0
    ? Math.min(...tuples.map((tuple) => Number.isFinite(tuple.confidence) ? tuple.confidence : 0))
    : 0;
  const held = minConf < CONFIDENCE_THRESHOLD;
  const currency = documentId === 'INV-005' ? 'USD' : 'AED';
  const subtotal = documentId === 'INV-005' ? 1_500 : 15_000;
  const tax = documentId === 'INV-005' ? 64 : 750;
  const total = documentId === 'INV-005' ? 1_564 : 15_750;
  const mathDelta = subtotal + tax - total;

  return (
    <div className="space-y-5">
      {/* ZDR & Model Telemetry Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <StatTile
          label={ar ? 'النموذج الأساسي' : 'Primary Model'}
          value={
            <Ltr className="text-[12.5px] font-mono">
              {String(telemetry?.model_used ?? 'gemini-helium')}
            </Ltr>
          }
          sub={telemetry ? (ar ? 'استجابة حية' : 'Live response') : <Ltr>Interactions API</Ltr>}
        />
        <StatTile
          label={ar ? 'عمق التفكير' : 'Thinking Level'}
          value={
            <Ltr className="text-[12.5px] font-mono">
              {String(telemetry?.thinking_level ?? 'minimal')}
            </Ltr>
          }
          sub={ar ? 'إعادة محاولة محدودة' : 'Bounded retry'}
        />
        <StatTile
          label={ar ? 'المحاولات' : 'Attempts'}
          value={<Ltr className="font-mono">{telemetry ? String(telemetry.attempt_count ?? 1) : '--'}</Ltr>}
          sub={ar ? 'سقف التصعيد' : 'Escalation cap'}
        />
        <StatTile
          label={ar ? 'النموذج الاحتياطي' : 'Fallback Model'}
          value={
            <span className="text-[12.5px]">
              {telemetry?.fallback_triggered ? (ar ? 'مُفعّل' : 'Triggered') : ar ? 'جاهز' : 'Standby'}
            </span>
          }
          tone={telemetry?.fallback_triggered ? 'hold' : 'neutral'}
          sub={<Ltr className="font-mono">gemini-3.5-flash-lite</Ltr>}
        />
        <StatTile
          label={dict.latencyCol}
          value={
            <Ltr className="font-mono">
              {telemetry ? `${formatNumber(Number(telemetry.upstream_latency_ms ?? 0), locale, 0)}ms` : '--'}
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

      {/* Input Controls */}
      <Card className="overflow-hidden">
        {loading ? <div className="progress-beam" /> : null}
        <CardHeader
          title={dict.visionTitle}
          subtitle={dict.visionSubtitle}
          icon={<ScanEye className="w-4 h-4" strokeWidth={1.5} />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label className="ease-sentinel cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border-strong bg-elevated hover:bg-subtle text-fg">
                <Upload className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                <span className="max-w-[160px] truncate">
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
                <Cpu className="w-3.5 h-3.5" strokeWidth={1.6} />
                {loading ? dict.scanning : dict.visionExtractBtn}
              </Button>
            </div>
          }
        />
        <div className="p-4 space-y-3">
          <div className="text-[11px] text-fg-dim flex flex-wrap items-center justify-between gap-2">
            <span>{dict.visionDropTitle}</span>
            <Ltr className="font-mono">PDF / PNG / JPEG / WebP &lt;= 10 MiB</Ltr>
          </div>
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
            <div className="px-4 py-3 rounded-md bg-hold/10 border border-hold/25 text-xs flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-hold-ink shrink-0 mt-0.5" strokeWidth={1.5} />
              <div className="min-w-0">
                <div className="font-semibold text-hold-ink">
                  <Ltr className="font-mono">
                    HTTP {error.status} {error.code ? `(${error.code})` : ''}
                  </Ltr>
                </div>
                <p className="text-[11px] text-fg-muted mt-0.5 break-words">
                  {error.code === 'GEMINI_KEY_MISSING' ? dict.visionKeyMissing : <Ltr>{error.message}</Ltr>}{' '}
                  {ar
                    ? 'يتم عرض معاينة العينة الاصطناعية أدناه لاستكشاف إحداثيات التوثيق.'
                    : 'Displaying the labeled synthetic grounding preview below.'}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {held ? (
        <div className="px-4 py-3.5 rounded-lg border border-hold/30 bg-hold/10 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-hold-ink shrink-0 mt-0.5" strokeWidth={1.6} />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-hold-ink">{t.killSwitchTitle}</div>
            <p className="text-xs text-fg-muted mt-0.5 leading-relaxed">
              {ar ? 'أقل درجة ثقة مرصودة هي' : 'Lowest bounding-box confidence is'}{' '}
              <Ltr className="font-mono font-semibold text-hold-ink">{Number.isFinite(minConf) ? minConf.toFixed(4) : '0.0000 · UNVERIFIED'}</Ltr>{' '}
              <Ltr className="font-mono">(&lt; {CONFIDENCE_THRESHOLD.toFixed(2)})</Ltr>.{' '}
              {ar
                ? 'اضغط على البطاقة الكهرمانية لفحص الإحداثيات.'
                : 'Select the amber field card to inspect coordinates.'}
            </p>
          </div>
        </div>
      ) : null}

      {/* Dual Pane: SVG 6-Tuple Overlay <-> Clickable Field Confidence Table */}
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
              <div className="flex items-center gap-2">
                {onDocumentChange ? (
                  <select
                    aria-label={ar ? 'المستند النشط' : 'Active document'}
                    value={documentId}
                    onChange={(event) => onDocumentChange(event.target.value as VisionDocumentId)}
                    className="max-w-[190px] rounded-md border border-border bg-bg px-2 py-1 text-[10px] text-fg"
                  >
                    <option value="INV-005">INV-005 · USD · Synthetic</option>
                    <option value="INV-AE-2026-00419">INV-AE-2026-00419 · AED · Synthetic</option>
                  </select>
                ) : null}
                <Badge tone="neutral"><Ltr>ACTIVE DOC</Ltr> <BdiToken>{documentId}</BdiToken></Badge>
                <Badge tone={isSampleView ? 'neutral' : 'pass'}>
                  {isSampleView ? dict.sampleTag : <Ltr>Live Gemini</Ltr>}
                </Badge>
              </div>
            }
          />
          <div className="p-4">
            {loading ? (
              <div className="w-full aspect-[3/4] max-h-[500px] mx-auto rounded-lg skeleton-shimmer" />
            ) : (
              <div
                ref={overlayRef}
                dir="ltr"
                onLoad={(event) => {
                  const node = event.currentTarget;
                  setOverlayWidth(node.getBoundingClientRect().width);
                  setOverlayHeight(node.getBoundingClientRect().height);
                }}
                className="relative w-full aspect-[3/4] max-h-[500px] mx-auto bg-bg border border-border rounded-lg overflow-hidden"
              >
                {uploadedPreviewUrl ? (
                  <img
                    src={uploadedPreviewUrl}
                    alt={ar ? 'معاينة المستند المرفوع' : 'Uploaded document preview'}
                    onLoad={(event) => {
                      if (event.currentTarget.complete) {
                        setOverlayWidth(overlayRef.current?.getBoundingClientRect().width ?? 0);
                        setOverlayHeight(overlayRef.current?.getBoundingClientRect().height ?? 0);
                      }
                    }}
                    className="absolute inset-0 w-full h-full object-contain opacity-85"
                  />
                ) : (
                  <div
                    dir="ltr"
                    className="absolute inset-0 font-mono text-[9px] sm:text-[10px] leading-tight text-fg-dim select-none pointer-events-none"
                  >
                    <div className="absolute" style={{ top: '5.5%', left: '6.5%' }}>
                      <div className="text-fg font-semibold text-[11px]">TAX INVOICE</div>
                      <div>{documentId === 'INV-005' ? 'Synthetic USD Invoice' : 'UAE Peppol PINT AE v1.0.5'}</div>
                    </div>
                    <div className="absolute text-fg" style={{ top: '6.4%', left: '60%' }}>
                      {documentId}
                    </div>
                    <div className="absolute" style={{ top: '11.4%', left: '60%' }}>
                      2026-12-15
                    </div>
                    <div className="absolute text-fg-muted font-medium" style={{ top: '18.2%', left: '7.5%' }}>
                      {documentId === 'INV-005' ? 'Sample Components Ltd.' : 'Al Noor Industrial Supplies LLC'}
                    </div>
                    {documentId === 'INV-AE-2026-00419' ? (
                      <div className="absolute" style={{ top: '23.5%', left: '7.5%' }}>
                        TRN: 100234567890003
                      </div>
                    ) : null}
                    <div className="absolute text-fg-muted font-medium" style={{ top: '18.2%', left: '54.5%' }}>
                      {documentId === 'INV-005' ? 'Example Research LLC' : 'Emirates Logistics Hub PJSC'}
                    </div>
                    {documentId === 'INV-AE-2026-00419' ? (
                      <div className="absolute" style={{ top: '23.5%', left: '54.5%' }}>
                        TRN: 100987654321003
                      </div>
                    ) : null}
                    <div
                      className="absolute border-t border-b border-border/80"
                      style={{ top: '36%', left: '6.5%', right: '6.5%', height: '18%' }}
                    />
                    <div className="absolute" style={{ top: '44.8%', left: '7.5%' }}>
                      {documentId === 'INV-005' ? 'Precision Components (x10)' : 'Precision Valve Assembly (x10)'}
                    </div>
                    <div className="absolute text-fg" style={{ top: '44.8%', left: '70%' }}>
                      {formatMoney(subtotal, currency, locale, 2)}
                    </div>
                    <div className="absolute" style={{ top: '57.3%', left: '7.5%' }}>
                      VAT 5% (Category S)
                    </div>
                    <div className="absolute text-fg" style={{ top: '57.3%', left: '70%' }}>
                      {formatMoney(tax, currency, locale, 2)}
                    </div>
                    <div className="absolute font-semibold text-fg" style={{ top: '63.6%', left: '7.5%' }}>
                      TOTAL DUE
                    </div>
                    <div className="absolute font-semibold text-fg" style={{ top: '63.6%', left: '70%' }}>
                      {formatMoney(total, currency, locale, 2)}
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
                    const low = tp.confidence < CONFIDENCE_THRESHOLD;
                    const selected = activeIdx === idx;
                    const stroke = low ? '#FFB800' : '#00F0A0';
                    const fill = low
                      ? selected
                        ? 'rgba(255, 184, 0, 0.25)'
                        : 'rgba(255, 184, 0, 0.1)'
                      : selected
                        ? 'rgba(0, 240, 160, 0.22)'
                        : 'rgba(0, 240, 160, 0.07)';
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
                <Ltr className="font-mono">C &gt;= {CONFIDENCE_THRESHOLD.toFixed(2)}</Ltr> {dict.verdictPass}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-hold" />
                <Ltr className="font-mono">C &lt; {CONFIDENCE_THRESHOLD.toFixed(2)}</Ltr> {dict.humanReviewHold}
              </span>
            </div>
            {activeIdx !== null && tuples[activeIdx] ? (
              <div className="mt-2 rounded-md border border-border bg-elevated px-3 py-2 text-[10.5px] text-fg-dim flex flex-wrap justify-between gap-2">
                <BdiToken>
                  [{tuples[activeIdx].bbox.join(', ')}] → px [
                  {Math.round(tuples[activeIdx].bbox[1] * overlayWidth / 1000)},
                  {Math.round(tuples[activeIdx].bbox[0] * overlayHeight / 1000)},
                  {Math.round(tuples[activeIdx].bbox[3] * overlayWidth / 1000)},
                  {Math.round(tuples[activeIdx].bbox[2] * overlayHeight / 1000)}]
                </BdiToken>
                <BdiToken>1000 × 1000 → {Math.round(overlayWidth)} × {Math.round(overlayHeight)} px</BdiToken>
              </div>
            ) : null}
            <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px]">
              <div className="rounded-md border border-border px-2.5 py-2"><span className="text-fg-dim">Subtotal</span><BdiToken className="block text-fg">{formatMoney(subtotal, currency, locale, 2)}</BdiToken></div>
              <div className="rounded-md border border-border px-2.5 py-2"><span className="text-fg-dim">Tax</span><BdiToken className="block text-fg">{formatMoney(tax, currency, locale, 2)}</BdiToken></div>
              <div className="rounded-md border border-border px-2.5 py-2"><span className="text-fg-dim">Total</span><BdiToken className="block text-fg">{formatMoney(total, currency, locale, 2)}</BdiToken></div>
              <div className={`rounded-md border px-2.5 py-2 ${mathDelta === 0 ? 'border-pass/25' : 'border-hold/30'}`}>
                <span className="text-fg-dim">Math delta</span>
                <BdiToken className={`block ${mathDelta === 0 ? 'text-pass-ink' : 'text-hold-ink'}`}>{mathDelta === 0 ? '0.00 PASS' : `${mathDelta.toFixed(2)} HOLD`}</BdiToken>
              </div>
            </div>
            {documentId === 'INV-AE-2026-00419' ? (
              <div className="mt-2 text-[10.5px] text-hold-ink">
                Seller TRN: <BdiToken>100234567890003</BdiToken> — verify smudge before acceptance
              </div>
            ) : null}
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
              <Ltr className="text-[11px] font-mono text-fg-dim">
                min C ={' '}
                <strong className={held ? 'text-hold-ink' : 'text-pass-ink'}>
                  {Number.isFinite(minConf) ? minConf.toFixed(4) : '0.0000 · UNVERIFIED'}
                </strong>
              </Ltr>
            }
          />
          <div className="overflow-x-auto max-h-[540px]">
            {loading ? (
              <div className="p-4 space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-14 rounded-md skeleton-shimmer" />
                ))}
              </div>
            ) : (
              <table className="w-full text-xs min-w-[440px]">
                <thead className="bg-elevated border-b border-border text-[11px] font-medium text-fg-dim sticky top-0">
                  <tr>
                    <th className="px-3.5 py-2 text-start">{dict.visionField}</th>
                    <th className="px-3.5 py-2 text-start">{dict.visionValue}</th>
                    <th className="px-3.5 py-2 text-start">{dict.visionBbox}</th>
                    <th className="px-3.5 py-2 text-end">C</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {tuples.map((tp, idx) => {
                    const low = tp.confidence < CONFIDENCE_THRESHOLD;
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
                        <td className="px-3.5 py-2.5 align-top">
                          <div className="flex items-center gap-1.5">
                            {low ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-hold-ink shrink-0" strokeWidth={1.6} />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 text-pass-ink shrink-0" strokeWidth={1.6} />
                            )}
                            <Ltr className="font-mono font-semibold text-fg">{tp.field_name}</Ltr>
                          </div>
                          <div className="text-[10.5px] text-fg-dim mt-0.5 break-words">
                            <Ltr>{tp.source_quote}</Ltr>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top font-mono text-fg tabular-nums">
                          <BdiToken>
                            {typeof tp.value === 'number'
                              ? tp.field_name.toLowerCase().includes('subtotal')
                                ? formatMoney(tp.value, currency, locale, 2)
                                : tp.field_name.toLowerCase().includes('tax')
                                  ? formatMoney(tp.value, currency, locale, 2)
                                  : tp.field_name.toLowerCase().includes('total')
                                    ? formatMoney(tp.value, currency, locale, 2)
                                    : formatNumber(tp.value, locale, 4)
                              : String(tp.value)}
                          </BdiToken>
                        </td>
                        <td className="px-3.5 py-2.5 align-top font-mono text-[10.5px] text-fg-dim whitespace-nowrap">
                          <Ltr>
                            {dict.visionPage} {tp.page} [{tp.bbox.join(', ')}]
                          </Ltr>
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-end whitespace-nowrap">
                          <Badge tone={low ? 'hold' : 'pass'} mono>
                            <Ltr>{Number.isFinite(tp.confidence) ? tp.confidence.toFixed(4) : '0.0000 · UNVERIFIED'}</Ltr>
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          <div className="px-4 py-2.5 border-t border-border text-[11px] text-fg-dim">
            {dict.disclaimerShort}
          </div>
        </Card>
      </div>
    </div>
  );
}
