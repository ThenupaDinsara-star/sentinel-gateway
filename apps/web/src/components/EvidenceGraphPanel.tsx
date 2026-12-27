import React from 'react';
import { DICTIONARY, Ltr, type Locale } from '../i18n/index';
import { Badge } from './ui';

function isEvidenceRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeEvidenceDisplayValue(fieldPath: string, value: unknown): string {
  if (/trn|iban/i.test(fieldPath)) return '[REDACTED]';
  const text =
    typeof value === 'string'
      ? value
      : JSON.stringify(value) ?? String(value);
  return text
    .replace(/\bae\d{2}(?:[\s-]?\d{4}){4}[\s-]?\d{3}\b|\bae\d{21}\b/gi, '[REDACTED_IBAN]')
    .replace(/\b100(?:[\s-]?\d{4}){3}\b|\b100\d{12}\b/g, '[REDACTED_TRN]');
}

export function EvidenceGraphPanel({
  graph,
  locale,
}: {
  graph: unknown;
  locale: Locale;
}) {
  const graphRecord = isEvidenceRecord(graph) ? graph : {};
  const documents = Array.isArray(graphRecord.documents)
    ? graphRecord.documents.filter(isEvidenceRecord)
    : [];
  const findings = Array.isArray(graphRecord.findings)
    ? graphRecord.findings.filter(isEvidenceRecord)
    : [];
  const claimCount = documents.reduce(
    (total, item) =>
      total +
      (Array.isArray(item.claims) ? item.claims.filter(isEvidenceRecord).length : 0),
    0
  );
  const labels =
    locale === 'ar'
      ? {
          title: 'مخطط الأدلة',
          documents: 'المستندات',
          claims: 'المطالبات المستخرجة',
          discrepancies: 'التعارضات',
          empty: 'لم يتم تحميل مستندات مصدر. أضف مستندًا عبر تدقيق الحزمة لعرض أدلته هنا.',
          noClaims: 'لا توجد مطالبات مستخرجة من هذا المستند.',
          reconciliation: 'مطابقة الأدلة — ملاحظات غير تشريعية',
          sourceHash: 'بصمة ملف المصدر',
          original: 'الأصل',
          provenance: 'المصدر',
        }
      : {
          title: 'Evidence Graph',
          documents: 'Source documents',
          claims: 'Extracted claims',
          discrepancies: 'Discrepancies',
          empty: 'No source documents uploaded. Add a source through Custom Intake to see its evidence here.',
          noClaims: 'No extracted claims are available for this document.',
          reconciliation: 'Evidence reconciliation — non-statutory observations',
          sourceHash: 'Source file SHA-256',
          original: 'Original',
          provenance: 'Provenance',
        };

  return (
    <section
      aria-label={labels.title}
      className="rounded-xl border border-border bg-elevated/40 p-4 space-y-3"
      data-testid="evidence-graph"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-fg">{labels.title}</h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge tone="neutral"><Ltr>{documents.length}</Ltr> {labels.documents}</Badge>
          <Badge tone="neutral"><Ltr>{claimCount}</Ltr> {labels.claims}</Badge>
          <Badge tone={findings.length ? 'hold' : 'neutral'}>
            <Ltr>{findings.length}</Ltr> {labels.discrepancies}
          </Badge>
        </div>
      </div>

      {documents.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong px-3.5 py-3 text-[13px] leading-relaxed text-fg-muted">
          {labels.empty}
        </p>
      ) : (
        <div className="space-y-3">
          {documents.map((document, documentIndex) => {
            const metadata = isEvidenceRecord(document.sourceMetadata)
              ? document.sourceMetadata
              : {};
            const claims = Array.isArray(document.claims)
              ? document.claims.filter(isEvidenceRecord)
              : [];
            const documentLabel =
              typeof metadata.fileName === 'string'
                ? metadata.fileName
                : String(document.documentId ?? `document-${documentIndex + 1}`);
            const documentHash =
              typeof document.documentHash === 'string' ? document.documentHash : '';
            return (
              <article
                className="rounded-lg border border-border bg-surface p-3.5 space-y-2.5"
                key={String(document.documentId ?? documentIndex)}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="break-all text-[13px] font-semibold text-fg"><Ltr>{documentLabel}</Ltr></div>
                    <div className="mt-0.5 text-[12px] text-fg-dim">
                      <Ltr>{String(document.role ?? 'other')}</Ltr>
                      {typeof metadata.mediaType === 'string' ? <> · <Ltr>{metadata.mediaType}</Ltr></> : null}
                      {typeof metadata.byteLength === 'number' ? <> · <Ltr>{metadata.byteLength} B</Ltr></> : null}
                    </div>
                  </div>
                  <span className="shrink-0 rounded border border-border px-2 py-0.5 text-[12px] font-mono text-fg-muted">
                    <Ltr>v{String(document.version ?? 1)}</Ltr>
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-dim">
                    SHA-256
                  </div>
                  <code className="block break-all text-[12px] leading-relaxed text-fg-muted" dir="ltr">
                    {documentHash || 'Unavailable'}
                  </code>
                  {typeof metadata.sourceFileHash === 'string' ? (
                    <>
                      <div className="pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-dim">
                        {labels.sourceHash}
                      </div>
                      <code className="block break-all text-[12px] leading-relaxed text-fg-muted" dir="ltr">
                        {metadata.sourceFileHash}
                      </code>
                    </>
                  ) : null}
                </div>
                {claims.length > 0 ? (
                  <ul className="divide-y divide-border rounded-lg border border-border overflow-hidden">
                    {claims.map((claim, claimIndex) => {
                      const fieldPath = String(claim.fieldPath ?? 'unknown field');
                      const originalValue = safeEvidenceDisplayValue(fieldPath, claim.originalValue);
                      const normalizedValue = safeEvidenceDisplayValue(fieldPath, claim.normalizedValue);
                      const provenance = Array.isArray(claim.processingProvenance)
                        ? claim.processingProvenance.filter((item): item is string => typeof item === 'string')
                        : [];
                      return (
                        <li
                          className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-2 px-3 py-2 text-[13px]"
                          key={String(claim.claimId ?? claimIndex)}
                        >
                          <span className="break-all font-mono text-fg-muted"><Ltr>{fieldPath}</Ltr></span>
                          <span className="break-words text-fg">
                            <span className="block"><Ltr>{normalizedValue}</Ltr></span>
                            {originalValue !== normalizedValue ? (
                              <span className="block text-[12px] text-fg-dim">
                                {labels.original}: <Ltr>{originalValue}</Ltr>
                              </span>
                            ) : null}
                            {typeof claim.page === 'number' || typeof claim.confidence === 'number' ? (
                              <span className="block text-[12px] text-fg-dim">
                                <Ltr>
                                  {typeof claim.page === 'number' ? `p.${claim.page}` : ''}
                                  {typeof claim.page === 'number' && typeof claim.confidence === 'number' ? ' · ' : ''}
                                  {typeof claim.confidence === 'number'
                                    ? `${Math.round(claim.confidence * 100)}%`
                                    : ''}
                                </Ltr>
                              </span>
                            ) : null}
                            {provenance.length > 0 ? (
                              <span className="mt-0.5 block break-all text-[12px] text-fg-dim">
                                {labels.provenance}: <Ltr>{provenance.join(' · ')}</Ltr>
                              </span>
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-[13px] text-fg-dim">{labels.noClaims}</p>
                )}
              </article>
            );
          })}
        </div>
      )}

      {findings.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-[12px] font-semibold text-hold-ink">
            {labels.reconciliation}
          </h4>
          {findings.map((finding, index) => {
            const fieldPath = String(finding.fieldPath ?? 'unknown field');
            return (
              <div
                className="rounded-lg border border-hold/25 bg-hold/10 px-3 py-2.5 text-[13px]"
                key={String(finding.findingId ?? index)}
              >
                <div className="font-semibold text-hold-ink">
                  <Ltr>{String(finding.kind ?? 'UNRESOLVED')}</Ltr> · <Ltr>{fieldPath}</Ltr>
                </div>
                <p className="mt-0.5 text-fg-muted">{String(finding.reason ?? '')}</p>
                <p className="mt-1 break-words font-mono text-fg" dir="ltr">
                  {safeEvidenceDisplayValue(fieldPath, finding.leftValue)}
                  {finding.rightValue !== undefined
                    ? ` ↔ ${safeEvidenceDisplayValue(fieldPath, finding.rightValue)}`
                    : ''}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
      <p className="border-t border-border pt-2.5 text-[12px] leading-relaxed text-fg-dim">
        {DICTIONARY.en.disclaimerBanner}
      </p>
    </section>
  );
}
