import React, { useState } from 'react';
import { Plus, Trash2, Upload, CheckCircle2, AlertTriangle, XCircle, ExternalLink, Download, Calendar } from 'lucide-react';
import { postJson, resolveApiUrl, safeHref } from '../lib/api';
import { SYNTHETIC_FMC541_VOIDABLE, type PackId } from '../lib/presets';
import { DICTIONARY, Ltr, Money, type Locale } from '../i18n/index';
import { Badge, Button, Modal, verdictTone } from './ui';

interface DraftDoc {
  id: number;
  role: string;
  filename: string;
  text: string;
}

export interface BundleAuditResponse {
  ok: true;
  case_id: string;
  run_id: string;
  pack_id: string;
  corridor: string;
  verdict: string;
  voidable: boolean;
  currency: string;
  exposure_amount: number;
  cross_doc_checks: Array<{ check: string; status: string; detail: string; values?: string[] }>;
  discrepancies: Array<{ code: string; field: string; severity: string; message: string }>;
  reference_validations: {
    containers: Array<{ normalized: string; valid: boolean; reason?: string }>;
    scac_codes: Array<{ normalized: string; valid: boolean; reason?: string }>;
    trns: Array<{ normalized: string; valid: boolean; reason?: string }>;
    ibans: Array<{ normalized: string; valid: boolean; reason?: string }>;
  };
  deadlines: {
    issuanceDeadline?: string | null;
    disputeDeadline?: string | null;
    carrierResponseDeadline?: string | null;
    daysElapsed?: number | null;
    isIssuanceOverdue?: boolean;
    daysRemaining?: number | null;
  } | null;
  share_url?: string;
  certificate_url?: string;
  dispute_packet_url?: string;
  deadline_ics_url?: string;
  persisted?: boolean;
  merkle_root?: string;
  leaf_hash?: string;
  findings?: Array<Record<string, unknown>>;
}

const ROLE_OPTIONS = [
  'invoice',
  'bill_of_lading',
  'arrival_notice',
  'mt700',
  'tariff',
  'commercial_invoice',
  'insurance',
];

export function BundleAuditModal({
  open,
  onClose,
  locale,
  defaultPack = 'fmc541',
  onCompleted,
  onOpenDispute,
}: {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  defaultPack?: PackId;
  onCompleted?: (res: BundleAuditResponse) => void;
  onOpenDispute?: (caseId: string) => void;
}) {
  const dict = DICTIONARY[locale];
  const ar = locale === 'ar';

  const [packId, setPackId] = useState<PackId>(defaultPack);
  const [asOfDate, setAsOfDate] = useState('2026-12-21');
  const [docs, setDocs] = useState<DraftDoc[]>([
    {
      id: 1,
      role: 'invoice',
      filename: 'detention-invoice.json',
      text: JSON.stringify(SYNTHETIC_FMC541_VOIDABLE, null, 2),
    },
  ]);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<BundleAuditResponse | null>(null);

  const addDoc = () => {
    if (docs.length >= 5) return;
    const nextRole = ROLE_OPTIONS[docs.length] ?? `document_${docs.length + 1}`;
    setDocs((prev) => [...prev, { id: Date.now(), role: nextRole, filename: '', text: '' }]);
  };

  const removeDoc = (id: number) => {
    if (docs.length <= 1) return;
    setDocs((prev) => prev.filter((d) => d.id !== id));
  };

  const updateDoc = (id: number, patch: Partial<DraftDoc>) => {
    setDocs((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const handleFile = async (id: number, file: File) => {
    const text = await file.text();
    updateDoc(id, { filename: file.name, text });
  };

  const submit = async () => {
    setErr(null);
    setResult(null);
    const documents = docs
      .filter((d) => d.text.trim().length > 0)
      .map((d) => {
        const trimmed = d.text.trim();
        let payload: Record<string, unknown> | undefined;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            payload = parsed as Record<string, unknown>;
          }
        } catch {
          payload = undefined;
        }
        return {
          role: d.role,
          ...(d.filename ? { filename: d.filename } : {}),
          content_type: payload ? 'application/json' : 'text/plain',
          ...(payload ? { payload } : { rawText: trimmed }),
        };
      });

    if (documents.length === 0) {
      setErr(ar ? 'أضف محتوى لمستند واحد على الأقل.' : 'Provide content for at least one document.');
      return;
    }

    setRunning(true);
    const res = await postJson<BundleAuditResponse>('/v1/bundles/audit', {
      pack_id: packId,
      as_of_date: asOfDate,
      documents,
    });
    setRunning(false);

    if (res.error || !res.data?.ok) {
      setErr(res.error || (ar ? 'تعذر تدقيق الحزمة.' : 'Bundle audit failed.'));
      return;
    }
    setResult(res.data);
    onCompleted?.(res.data);
  };

  const certHref = result?.certificate_url ? safeHref(resolveApiUrl(result.certificate_url)) : null;
  const shareHref = result?.share_url ? safeHref(resolveApiUrl(result.share_url)) : null;
  const icsHref = result?.deadline_ics_url ? safeHref(resolveApiUrl(result.deadline_ics_url)) : null;

  const refBadges = result
    ? [
        ...result.reference_validations.containers.map((r) => ({ label: `ISO6346 ${r.normalized}`, valid: r.valid })),
        ...result.reference_validations.scac_codes.map((r) => ({ label: `SCAC ${r.normalized}`, valid: r.valid })),
        ...result.reference_validations.trns.map((r) => ({ label: `TRN ${r.normalized}`, valid: r.valid })),
        ...result.reference_validations.ibans.map((r) => ({ label: `IBAN ${r.normalized.slice(0, 10)}…`, valid: r.valid })),
      ]
    : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={dict.bundleModalTitle}
      subtitle={dict.bundleModalSubtitle}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] font-medium text-fg-muted mb-1.5">{dict.packSelector}</label>
            <select
              value={packId}
              onChange={(e) => setPackId(e.target.value as PackId)}
              className="ltr-pin w-full px-3 py-2 text-[13.5px] font-mono rounded-md bg-bg border border-border-strong text-fg focus:border-info"
            >
              <option value="fmc541">fmc541</option>
              <option value="ucp600">ucp600</option>
              <option value="pint-ae">pint-ae</option>
              <option value="three-way-match">three-way-match</option>
              <option value="naic-mpci">naic-mpci</option>
            </select>
          </div>
          <div>
            <label className="block text-[13px] font-medium text-fg-muted mb-1.5">{dict.asOfDate}</label>
            <input
              type="text"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="ltr-pin w-full px-3 py-2 text-[13.5px] font-mono rounded-md bg-bg border border-border-strong text-fg focus:border-info"
            />
          </div>
        </div>

        <div className="space-y-3">
          {docs.map((doc, idx) => (
            <div key={doc.id} className="rounded-lg bg-elevated/60 border border-border p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Ltr className="text-[12px] font-mono text-fg-dim">#{idx + 1}</Ltr>
                  <select
                    value={doc.role}
                    onChange={(e) => updateDoc(doc.id, { role: e.target.value })}
                    aria-label={dict.bundleRoleLabel}
                    className="ltr-pin px-2.5 py-1 text-[12.5px] font-mono rounded-md bg-bg border border-border-strong text-fg"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {doc.filename ? (
                    <Ltr className="text-[12px] font-mono text-pass-ink">{doc.filename}</Ltr>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-info-ink hover:underline cursor-pointer">
                    <Upload className="w-3.5 h-3.5" strokeWidth={1.6} />
                    {dict.browseFile}
                    <input
                      type="file"
                      accept=".json,.txt,.csv,.xml"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFile(doc.id, f);
                      }}
                    />
                  </label>
                  {docs.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => removeDoc(doc.id)}
                      aria-label="Remove document"
                      className="p-1 text-fg-dim hover:text-block-ink"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </button>
                  ) : null}
                </div>
              </div>
              <textarea
                value={doc.text}
                onChange={(e) => updateDoc(doc.id, { text: e.target.value })}
                rows={4}
                spellCheck={false}
                placeholder={ar ? 'الصق JSON أو نص الفاتورة / بوليصة الشحن...' : 'Paste invoice JSON, BoL text, or arrival notice...'}
                className="ltr-pin w-full px-3 py-2 text-[12.5px] font-mono rounded-md bg-bg border border-border text-fg focus:border-info resize-y"
              />
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              size="xs"
              onClick={addDoc}
              disabled={docs.length >= 5}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.7} />
              {dict.bundleAddDoc} (<Ltr>{docs.length}/5</Ltr>)
            </Button>
            <Button variant="emerald" size="sm" onClick={submit} disabled={running}>
              {running ? dict.bundleAuditing : dict.bundleRunAudit}
            </Button>
          </div>
        </div>

        {err ? (
          <div className="px-4 py-3 rounded-lg bg-block/12 text-block-ink text-[13.5px] flex items-start gap-2">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.6} />
            <span>{err}</span>
          </div>
        ) : null}

        {result ? (
          <div className="pt-4 border-t border-border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verdictTone(result.verdict)} mono>
                  <Ltr>{result.verdict}</Ltr>
                </Badge>
                {result.persisted === false ? (
                  <Badge tone="hold">{ar ? 'غير محفوظ في القاعدة' : 'Not persisted'}</Badge>
                ) : null}
              </div>
              <Money amount={result.exposure_amount} currency={result.currency} className="text-[20px] font-semibold text-fg" />
            </div>

            {refBadges.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[12.5px] font-medium text-fg-dim">{dict.bundleRefChecks}</div>
                <div className="flex flex-wrap gap-1.5">
                  {refBadges.map((b, i) => (
                    <Badge key={i} tone={b.valid ? 'pass' : 'block'} mono>
                      {b.valid ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      <Ltr>{b.label}</Ltr>
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {result.cross_doc_checks.map((chk) => (
                <div key={chk.check} className="px-4 py-2.5 flex items-start justify-between gap-3 text-[13px]">
                  <div className="min-w-0">
                    <Ltr className="font-mono text-[12px] text-fg">{chk.check}</Ltr>
                    <p className="text-fg-muted mt-0.5"><Ltr>{chk.detail}</Ltr></p>
                  </div>
                  <Badge tone={chk.status === 'PASS' ? 'pass' : chk.status === 'FAIL' ? 'block' : chk.status === 'WARN' ? 'hold' : 'neutral'} mono>
                    <Ltr>{chk.status}</Ltr>
                  </Badge>
                </div>
              ))}
            </div>

            {result.discrepancies.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[12.5px] font-medium text-hold-ink flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.6} />
                  {dict.bundleDiscrepancies} (<Ltr>{result.discrepancies.length}</Ltr>)
                </div>
                <div className="space-y-1.5">
                  {result.discrepancies.map((d, idx) => (
                    <div key={idx} className="px-3.5 py-2 rounded-md bg-hold/10 text-[13px] text-fg">
                      <Ltr className="font-mono text-[12px] text-hold-ink me-2">{d.code}</Ltr>
                      <Ltr>{d.message}</Ltr>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {certHref ? (
                <a
                  href={certHref}
                  download={`sentinel-cert-${result.run_id}.html`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium rounded-md bg-fg text-bg hover:opacity-90"
                >
                  <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
                  {dict.downloadCertBtn}
                </a>
              ) : null}
              {shareHref ? (
                <a
                  href={shareHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium rounded-md bg-elevated border border-border-strong text-fg hover:bg-subtle"
                >
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                  {dict.openProofLinkBtn}
                </a>
              ) : null}
              {icsHref ? (
                <a
                  href={icsHref}
                  download={`deadline-${result.case_id}.ics`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium rounded-md bg-elevated border border-border-strong text-fg hover:bg-subtle"
                >
                  <Calendar className="w-3.5 h-3.5" strokeWidth={1.6} />
                  {dict.disputeDownloadIcs}
                </a>
              ) : null}
              {onOpenDispute ? (
                <Button size="sm" variant="secondary" onClick={() => onOpenDispute(result.case_id)}>
                  {dict.disputePacketBtn}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
