import React, { useEffect, useState } from 'react';
import { Calendar, Check, Copy, Download, ExternalLink, FileText, Mail } from 'lucide-react';
import { postJson, resolveApiUrl, safeHref } from '../lib/api';
import { DICTIONARY, Ltr, Money, type Locale } from '../i18n/index';
import { Badge, Button, Drawer, HashChip, verdictTone } from './ui';

interface DisputePacketJson {
  ok?: boolean;
  case_id?: string;
  run_id?: string;
  invoice_number?: string;
  pack_id?: string;
  corridor?: string;
  verdict?: string;
  voidable?: boolean;
  currency?: string;
  exposure_amount?: number;
  counterparty?: string | null;
  envelope?: { to?: string | null; from?: string; subject?: string };
  share_url?: string;
  certificate_url?: string;
  deadline_ics_url?: string;
  proof?: {
    sha256_manifest?: string;
    merkle_root?: string | null;
    policy_ir_hash?: string | null;
  };
  violation_matrix?: Array<{ ruleId: string; clause: string; severity: string; message: string }>;
  exhibits?: Array<{ id: string; item: string; status: string }>;
  rebuttal_prep?: Array<{ ruleId: string; clause: string; point: string }>;
  template_notice?: string;
  disclaimer?: string;
}

export function DisputePacketDrawer({
  open,
  caseId,
  onClose,
  locale,
}: {
  open: boolean;
  caseId: string | null;
  onClose: () => void;
  locale: Locale;
}) {
  const dict = DICTIONARY[locale];
  const ar = locale === 'ar';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [packet, setPacket] = useState<DisputePacketJson | null>(null);
  const [emlText, setEmlText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !caseId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPacket(null);
    setEmlText(null);

    Promise.all([
      postJson<DisputePacketJson>(`/v1/cases/${encodeURIComponent(caseId)}/dispute-packet?format=json`, {}),
      fetch(resolveApiUrl(`/v1/cases/${encodeURIComponent(caseId)}/dispute-packet?format=eml`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).then((r) => (r.ok ? r.text() : null)),
    ])
      .then(([jsonRes, eml]) => {
        if (cancelled) return;
        setLoading(false);
        if (jsonRes.error) {
          setError(jsonRes.error);
          return;
        }
        setPacket(jsonRes.data);
        setEmlText(eml);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoading(false);
        setError(e instanceof Error ? e.message : 'Failed to load dispute packet.');
      });

    return () => {
      cancelled = true;
    };
  }, [open, caseId]);

  const downloadEml = () => {
    if (!emlText || !caseId) return;
    const blob = new Blob([emlText], { type: 'message/rfc822;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dispute-${caseId}.eml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openHtmlDossier = async () => {
    if (!caseId) return;
    const res = await fetch(
      resolveApiUrl(`/v1/cases/${encodeURIComponent(caseId)}/dispute-packet?format=html`),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
    );
    if (!res.ok) return;
    const html = await res.text();
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const copyBody = () => {
    if (!emlText) return;
    navigator.clipboard?.writeText(emlText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const icsHref = packet?.deadline_ics_url ? safeHref(resolveApiUrl(packet.deadline_ics_url)) : null;
  const shareHref = packet?.share_url ? safeHref(resolveApiUrl(packet.share_url)) : null;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={dict.disputeDrawerTitle}
      subtitle={dict.disputeDrawerSubtitle}
    >
      {loading ? (
        <div className="space-y-3 py-6">
          <div className="h-16 rounded-lg skeleton-shimmer" />
          <div className="h-28 rounded-lg skeleton-shimmer" />
          <div className="h-28 rounded-lg skeleton-shimmer" />
        </div>
      ) : error ? (
        <div className="px-4 py-3 rounded-lg bg-block/12 text-block-ink text-[13.5px]">
          {error}
        </div>
      ) : packet ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verdictTone(packet.verdict)} mono>
                  <Ltr>{packet.verdict ?? 'FAIL'}</Ltr>
                </Badge>
                <Ltr className="font-mono text-[13px] text-fg">{packet.invoice_number ?? packet.case_id}</Ltr>
              </div>
              {packet.counterparty ? (
                <div className="text-[13px] text-fg-muted">{packet.counterparty}</div>
              ) : null}
            </div>
            <Money
              amount={Number(packet.exposure_amount ?? 0)}
              currency={packet.currency ?? 'USD'}
              className="text-[22px] font-semibold text-fg"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={downloadEml} disabled={!emlText}>
              <Mail className="w-3.5 h-3.5" strokeWidth={1.6} />
              {dict.disputeDownloadEml}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void openHtmlDossier()}>
              <FileText className="w-3.5 h-3.5" strokeWidth={1.6} />
              {dict.disputeOpenHtml}
            </Button>
            {icsHref ? (
              <a
                href={icsHref}
                download={`deadline-${packet.case_id ?? 'case'}.ics`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium rounded-md bg-elevated border border-border-strong text-fg hover:bg-subtle whitespace-nowrap"
              >
                <Calendar className="w-3.5 h-3.5" strokeWidth={1.6} />
                {dict.disputeDownloadIcs}
              </a>
            ) : null}
            <Button variant="ghost" size="sm" onClick={copyBody} disabled={!emlText}>
              {copied ? <Check className="w-3.5 h-3.5 text-pass-ink" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? dict.copied : dict.disputeCopyBody}
            </Button>
            {shareHref ? (
              <a
                href={shareHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-info-ink hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                {dict.openProofLinkBtn}
              </a>
            ) : null}
          </div>

          {packet.exhibits && packet.exhibits.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-[13.5px] font-semibold text-fg">{dict.disputeExhibits}</h3>
              <div className="divide-y divide-border rounded-lg border border-border">
                {packet.exhibits.map((ex) => (
                  <div key={ex.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]">
                    <div className="min-w-0">
                      <Ltr className="font-mono text-[12px] text-fg-dim me-2">{ex.id}</Ltr>
                      <span className="text-fg">{ex.item}</span>
                    </div>
                    <Badge tone={ex.status === 'ATTACHED' || ex.status === 'VERIFIED' || ex.status === 'INCLUDED' ? 'pass' : 'hold'} mono>
                      <Ltr>{ex.status}</Ltr>
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {packet.rebuttal_prep && packet.rebuttal_prep.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-[13.5px] font-semibold text-fg">{dict.disputeRebuttal}</h3>
              <ul className="space-y-2">
                {packet.rebuttal_prep.map((r, i) => (
                  <li key={i} className="text-[13px] text-fg-muted leading-relaxed pb-2 border-b border-border last:border-b-0">
                    <Ltr className="font-mono text-[12px] text-fg me-2">{r.ruleId}</Ltr>
                    <Ltr>{r.point}</Ltr>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {emlText ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13.5px] font-semibold text-fg">
                  {ar ? 'معاينة مسودة البريد الإلكتروني' : 'Email Draft Preview'}
                </h3>
                <button
                  type="button"
                  onClick={downloadEml}
                  className="inline-flex items-center gap-1 text-[12.5px] text-info-ink hover:underline"
                >
                  <Download className="w-3.5 h-3.5" />
                  <Ltr>.eml</Ltr>
                </button>
              </div>
              <pre
                data-code="true"
                className="ltr-pin text-[12px] font-mono leading-relaxed bg-bg border border-border rounded-lg p-4 max-h-64 overflow-auto text-fg-muted whitespace-pre-wrap"
              >
                {emlText}
              </pre>
            </div>
          ) : null}

          {packet.proof?.merkle_root ? (
            <div className="flex flex-wrap gap-2">
              <HashChip label="merkle" value={packet.proof.merkle_root} />
              {packet.proof.sha256_manifest ? <HashChip label="sha256" value={packet.proof.sha256_manifest} /> : null}
            </div>
          ) : null}

          <p className="text-[12.5px] text-fg-dim leading-relaxed pt-3 border-t border-border">
            {packet.disclaimer || dict.disclaimerBanner}
          </p>
        </div>
      ) : null}
    </Drawer>
  );
}
