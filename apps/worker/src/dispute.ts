import { escapeHtml } from '../../../packages/core/src/offlineCertificate';
import { FMC541_DRAFT_DISCLAIMER } from '../../../packages/core/src/packs/index';
import type { Fmc541DeadlineResult } from '../../../packages/core/src/referenceValidators';

const CLEARING_DISCLAIMER =
  'Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.' as const;

export interface CaseFindingSummary {
  ruleId: string;
  clause: string;
  severity: string;
  message: string;
  remediation?: string;
  exposureAmount?: number;
  exposureCurrency?: string;
}

export interface CaseDisputeData {
  caseId: string;
  runId: string;
  shareToken: string | null;
  invoiceNumber: string;
  packId: string;
  corridor: string;
  verdict: string;
  voidable: boolean;
  currency: string;
  exposureAmount: number;
  counterparty: string | null;
  bolNumber: string | null;
  containerNumber: string | null;
  scacCode: string | null;
  disputeContact: string | null;
  asOfDate: string;
  dueDate: string | null;
  createdAt: string;
  policyIrHash: string | null;
  merkleRoot: string | null;
  leafHash: string | null;
  sha256Manifest: string;
  findings: CaseFindingSummary[];
  advisories: CaseFindingSummary[];
  discrepancies: Array<{ code: string; field: string; message: string; severity: string }>;
  deadlines: Fmc541DeadlineResult | null;
  bundleDocs: Array<{ role: string; filename?: string }>;
  workflowStatus: string;
  caseSource: string;
}

export const DISPUTE_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';";

/**
 * Strips all CR, LF, NUL, and ASCII control characters to prevent RFC 5322 header injection.
 */
export function sanitizeHeaderValue(value: string | undefined | null, fallback = ''): string {
  const raw = typeof value === 'string' ? value : fallback;
  return raw
    .replace(/[\r\n\0\x01-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

/**
 * Restricts filenames used in Content-Disposition to safe ASCII tokens.
 */
export function sanitizeFilenameSlug(value: string | undefined | null, fallback = 'case'): string {
  const raw = typeof value === 'string' ? value : '';
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return (cleaned || fallback).slice(0, 64);
}

/**
 * Escapes text strictly for RFC 5545 iCalendar properties (strips CRLF/NUL, escapes \, ;, ,).
 */
export function escapeIcsText(value: string | undefined | null): string {
  const raw = typeof value === 'string' ? value : '';
  return raw
    .replace(/[\r\n\0]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .trim()
    .slice(0, 500);
}

function formatMoney(amount: number, currency: string): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${currency.toUpperCase()} ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function buildExhibitChecklist(data: CaseDisputeData): Array<{ id: string; item: string; status: string }> {
  const hasDoc = (kw: string) => data.bundleDocs.some((d) => d.role.toLowerCase().includes(kw));
  const exhibits: Array<{ id: string; item: string; status: string }> = [
    {
      id: 'EX-01',
      item: `Subject Invoice (${data.invoiceNumber || data.caseId})`,
      status: 'ATTACHED',
    },
    {
      id: 'EX-02',
      item: `Cryptographic Verification Proof (${data.sha256Manifest.slice(0, 16)}...)`,
      status: 'VERIFIED',
    },
  ];
  if (data.packId === 'fmc541' || data.corridor === 'fmc541') {
    exhibits.push(
      {
        id: 'EX-03',
        item: 'Master / House Bill of Lading (BoL)',
        status: hasDoc('bol') || hasDoc('lading') || data.bolNumber ? 'INCLUDED' : 'RECOMMENDED',
      },
      {
        id: 'EX-04',
        item: 'Notice of Arrival / Container Availability Record',
        status: hasDoc('arrival') || hasDoc('availability') ? 'INCLUDED' : 'RECOMMENDED',
      },
      {
        id: 'EX-05',
        item: 'Carrier Tariff / Daily D&D Rate Schedule Snapshot',
        status: hasDoc('tariff') || hasDoc('rate') ? 'INCLUDED' : 'RECOMMENDED',
      }
    );
  } else if (data.packId === 'ucp600') {
    exhibits.push(
      {
        id: 'EX-03',
        item: 'SWIFT MT700 Documentary Credit Text',
        status: hasDoc('mt700') || hasDoc('lc') ? 'INCLUDED' : 'REQUIRED',
      },
      {
        id: 'EX-04',
        item: 'Transport Document / Bill of Lading',
        status: hasDoc('bol') || hasDoc('transport') ? 'INCLUDED' : 'RECOMMENDED',
      }
    );
  } else {
    exhibits.push({
      id: 'EX-03',
      item: 'Supporting Commercial / Tax Record Package',
      status: data.bundleDocs.length > 1 ? 'INCLUDED' : 'RECOMMENDED',
    });
  }
  return exhibits;
}

function buildRebuttalPrep(data: CaseDisputeData): Array<{ ruleId: string; clause: string; point: string }> {
  const items: Array<{ ruleId: string; clause: string; point: string }> = [];
  for (const f of data.findings.slice(0, 8)) {
    items.push({
      ruleId: f.ruleId,
      clause: f.clause,
      point:
        f.remediation && f.remediation.trim().length > 0
          ? f.remediation.trim()
          : `Request written documentary evidence satisfying ${f.clause} before authorizing payment.`,
    });
  }
  for (const d of data.discrepancies.slice(0, 4)) {
    items.push({
      ruleId: d.code,
      clause: `Cross-Doc (${d.field})`,
      point: `Reconcile conflicting "${d.field}" values across submitted bundle documents: ${d.message}`,
    });
  }
  return items;
}

/**
 * Generates structured JSON dispute packet metadata (0 LLM, deterministic).
 */
export function buildDisputePacketJson(
  data: CaseDisputeData,
  options: { to?: string; from?: string; subject?: string; baseUrl?: string } = {}
): Record<string, unknown> {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const sharePath = data.shareToken ? `/r/${data.shareToken}` : `/verify/${data.runId}`;
  const shareUrl = baseUrl ? `${baseUrl}${sharePath}` : sharePath;
  const safeInv = sanitizeHeaderValue(data.invoiceNumber || data.caseId);
  const subject = sanitizeHeaderValue(
    options.subject,
    `Invoice Dispute Notice — ${safeInv} (${formatMoney(data.exposureAmount, data.currency)})`
  );
  const to = sanitizeHeaderValue(options.to ?? data.disputeContact ?? '');
  const from = sanitizeHeaderValue(options.from ?? 'ap-disputes@example.com');

  return {
    ok: true,
    format: 'json',
    case_id: data.caseId,
    run_id: data.runId,
    invoice_number: data.invoiceNumber,
    pack_id: data.packId,
    corridor: data.corridor,
    verdict: data.verdict,
    voidable: data.voidable,
    currency: data.currency,
    exposure_amount: data.exposureAmount,
    counterparty: data.counterparty,
    envelope: {
      to: to || null,
      from,
      subject,
    },
    deadlines: data.deadlines,
    share_url: shareUrl,
    certificate_url: `/v1/runs/${data.runId}/certificate.html`,
    deadline_ics_url: `/v1/cases/${data.caseId}/deadline.ics`,
    proof: {
      sha256_manifest: data.sha256Manifest,
      policy_ir_hash: data.policyIrHash,
      merkle_root: data.merkleRoot,
      leaf_hash: data.leafHash,
    },
    violation_matrix: data.findings,
    advisories: data.advisories,
    cross_doc_discrepancies: data.discrepancies,
    exhibits: buildExhibitChecklist(data),
    rebuttal_prep: buildRebuttalPrep(data),
    template_notice: FMC541_DRAFT_DISCLAIMER,
    disclaimer: CLEARING_DISCLAIMER,
  };
}

/**
 * Generates a standalone print-ready legal-grade HTML dispute dossier aligned to v3.0.0 tokens.
 * Zero scripts, strict CSP, zero inline event handlers, zero purple/violet hex colors.
 */
export function renderDisputePacketHtml(
  data: CaseDisputeData,
  options: { baseUrl?: string } = {}
): string {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const sharePath = data.shareToken ? `/r/${data.shareToken}` : `/verify/${data.runId}`;
  const shareUrl = escapeHtml(baseUrl ? `${baseUrl}${sharePath}` : sharePath);
  const safeTitle = escapeHtml(`Dispute Dossier — ${data.invoiceNumber || data.caseId}`);
  const safeCaseId = escapeHtml(data.caseId);
  const safeInv = escapeHtml(data.invoiceNumber || data.caseId);
  const safePack = escapeHtml(data.packId.toUpperCase());
  const safeCounterparty = escapeHtml(data.counterparty || 'Unlisted Counterparty');
  const safeVerdict = escapeHtml(data.verdict);
  const safeAmount = escapeHtml(formatMoney(data.exposureAmount, data.currency));
  const safeAsOf = escapeHtml(data.asOfDate);
  const safeCreated = escapeHtml(data.createdAt);
  const safeManifest = escapeHtml(data.sha256Manifest);
  const safeRoot = escapeHtml(data.merkleRoot || data.sha256Manifest);
  const safePolicyHash = escapeHtml(data.policyIrHash || '—');
  const safeDisclaimer = escapeHtml(CLEARING_DISCLAIMER);
  const safeTemplateNotice = escapeHtml(FMC541_DRAFT_DISCLAIMER);

  const exhibits = buildExhibitChecklist(data);
  const rebuttals = buildRebuttalPrep(data);

  const findingsRows =
    data.findings.length > 0
      ? data.findings
          .map(
            (f) => `<tr>
              <td class="mono">${escapeHtml(f.ruleId)}</td>
              <td class="mono">${escapeHtml(f.clause)}</td>
              <td><span class="badge badge-fail">${escapeHtml(f.severity)}</span></td>
              <td>${escapeHtml(f.message)}</td>
            </tr>`
          )
          .join('\n')
      : `<tr><td colspan="4" class="empty">No blocking statutory violations recorded.</td></tr>`;

  const advisoryRows =
    data.advisories.length > 0
      ? `<div class="sub-head">Non-Voidable Advisories</div>
         <table class="table">
           <thead><tr><th>Rule</th><th>Clause</th><th>Severity</th><th>Detail</th></tr></thead>
           <tbody>
             ${data.advisories
               .map(
                 (a) => `<tr>
                   <td class="mono">${escapeHtml(a.ruleId)}</td>
                   <td class="mono">${escapeHtml(a.clause)}</td>
                   <td><span class="badge badge-warn">ADVISORY</span></td>
                   <td>${escapeHtml(a.message)}</td>
                 </tr>`
               )
               .join('\n')}
           </tbody>
         </table>`
      : '';

  const discrepancyRows =
    data.discrepancies.length > 0
      ? `<div class="sub-head">Cross-Document Discrepancies</div>
         <table class="table">
           <thead><tr><th>Code</th><th>Field</th><th>Severity</th><th>Finding</th></tr></thead>
           <tbody>
             ${data.discrepancies
               .map(
                 (d) => `<tr>
                   <td class="mono">${escapeHtml(d.code)}</td>
                   <td class="mono">${escapeHtml(d.field)}</td>
                   <td><span class="badge badge-warn">${escapeHtml(d.severity)}</span></td>
                   <td>${escapeHtml(d.message)}</td>
                 </tr>`
               )
               .join('\n')}
           </tbody>
         </table>`
      : '';

  const exhibitRows = exhibits
    .map(
      (ex) => `<tr>
        <td class="mono">${escapeHtml(ex.id)}</td>
        <td>${escapeHtml(ex.item)}</td>
        <td><span class="badge badge-neutral">${escapeHtml(ex.status)}</span></td>
      </tr>`
    )
    .join('\n');

  const rebuttalRows =
    rebuttals.length > 0
      ? rebuttals
          .map(
            (r) => `<li>
              <strong class="mono">${escapeHtml(r.ruleId)}</strong>
              <span class="muted">(${escapeHtml(r.clause)})</span> — ${escapeHtml(r.point)}
            </li>`
          )
          .join('\n')
      : `<li class="muted">No rebuttal action items generated.</li>`;

  const deadlineGrid = data.deadlines
    ? `<div class="grid-3">
         <div class="stat"><div class="stat-label">Issuance Deadline (§ 541.7)</div><div class="stat-val mono">${escapeHtml(data.deadlines.issuanceDeadline || '—')}</div></div>
         <div class="stat"><div class="stat-label">Dispute Deadline (§ 541.8)</div><div class="stat-val mono">${escapeHtml(data.deadlines.disputeDeadline || '—')}</div></div>
         <div class="stat"><div class="stat-label">Response Deadline (§ 541.8)</div><div class="stat-val mono">${escapeHtml(data.deadlines.carrierResponseDeadline || '—')}</div></div>
       </div>`
    : `<p class="muted">No § 541.7 / § 541.8 dates supplied on this record.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${DISPUTE_PAGE_CSP}">
<title>${safeTitle}</title>
<style>
  :root {
    --canvas: #0B0D11;
    --surface: #12151C;
    --elevated: #171B24;
    --line: rgba(255,255,255,0.10);
    --ink: #F4F5F7;
    --muted: #A6AEBC;
    --fail: #F87171;
    --fail-bg: rgba(248,113,113,0.12);
    --warn: #FBBF24;
    --warn-bg: rgba(251,191,36,0.12);
    --pass: #34D399;
    --pass-bg: rgba(52,211,153,0.12);
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --canvas: #F5F6F8;
      --surface: #FFFFFF;
      --elevated: #F1F5F9;
      --line: rgba(15,23,42,0.12);
      --ink: #0F172A;
      --muted: #475569;
      --fail: #B91C1C;
      --fail-bg: rgba(185,28,28,0.08);
      --warn: #B45309;
      --warn-bg: rgba(180,83,9,0.08);
      --pass: #047857;
      --pass-bg: rgba(4,120,87,0.08);
    }
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; max-width: 100%; overflow-x: hidden;
    background: var(--canvas); color: var(--ink);
    font-family: var(--sans); font-size: 14px; line-height: 1.5;
  }
  .shell { max-width: 920px; margin: 0 auto; padding: 28px 16px 40px; }
  .header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .pill { font-family: var(--mono); font-size: 11px; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 2px 9px; background: var(--surface); }
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 18px 20px; margin-bottom: 14px; break-inside: avoid; }
  h1 { margin: 0 0 6px; font-size: 20px; font-weight: 700; }
  h2 { margin: 0 0 12px; font-family: var(--mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
  .sub-head { margin: 16px 0 8px; font-family: var(--mono); font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .muted { color: var(--muted); }
  .mono { font-family: var(--mono); }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .stat { background: var(--elevated); border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; min-width: 0; }
  .stat-label { font-family: var(--mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 4px; }
  .stat-val { font-size: 15px; font-weight: 600; word-break: break-word; font-variant-numeric: tabular-nums; }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .table th, .table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  .table th { font-family: var(--mono); font-size: 10.5px; text-transform: uppercase; color: var(--muted); }
  .badge { display: inline-block; font-family: var(--mono); font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 4px; border: 1px solid var(--line); }
  .badge-fail { color: var(--fail); background: var(--fail-bg); border-color: var(--fail); }
  .badge-warn { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .badge-neutral { color: var(--ink); background: var(--elevated); }
  .hash { font-family: var(--mono); font-size: 11px; word-break: break-all; background: var(--elevated); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; }
  .empty { color: var(--muted); font-style: italic; }
  ul.rebuttal { margin: 0; padding-left: 18px; display: grid; gap: 6px; }
  .notice { border-left: 3px solid var(--warn); padding: 10px 12px; background: var(--warn-bg); font-size: 12.5px; border-radius: 4px; margin-bottom: 14px; }
  footer { margin-top: 20px; padding-top: 14px; border-top: 1px solid var(--line); font-size: 11.5px; color: var(--muted); }
  @media (max-width: 640px) {
    .grid-3 { grid-template-columns: repeat(1, minmax(0, 1fr)); }
    .card { padding: 14px; }
  }
  @media print {
    :root { --canvas: #FFFFFF; --surface: #FFFFFF; --elevated: #F8FAFC; --line: #CBD5E1; --ink: #0F172A; --muted: #475569; --fail: #B91C1C; --fail-bg: #FEF2F2; --warn: #B45309; --warn-bg: #FFFBEB; }
    .shell { max-width: 100%; padding: 0; }
    body { background: #FFFFFF; color: #0F172A; }
  }
</style>
</head>
<body>
<main class="shell">
  <header class="header">
    <div class="brand">
      <strong>Sentinel Gateway</strong>
      <span class="pill">v3.0</span>
      <span class="pill">${safePack}</span>
    </div>
    <span class="mono muted">CASE ${safeCaseId}</span>
  </header>

  <div class="notice">${safeTemplateNotice}</div>

  <section class="card">
    <h1>Dispute &amp; Recovery Dossier — ${safeInv}</h1>
    <p class="muted">Counterparty: ${safeCounterparty} · As of ${safeAsOf} · Recorded ${safeCreated}</p>
    <div class="grid-3">
      <div class="stat"><div class="stat-label">Verdict</div><div class="stat-val mono">${safeVerdict}${data.voidable ? ' (VOIDABLE)' : ''}</div></div>
      <div class="stat"><div class="stat-label">Exposure</div><div class="stat-val">${safeAmount}</div></div>
      <div class="stat"><div class="stat-label">Status</div><div class="stat-val mono">${escapeHtml(data.workflowStatus.toUpperCase())}</div></div>
    </div>
  </section>

  <section class="card">
    <h2>Statutory Deadline Schedule</h2>
    ${deadlineGrid}
  </section>

  <section class="card">
    <h2>Statutory Violation Matrix</h2>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Rule</th><th>Clause</th><th>Severity</th><th>Finding</th></tr></thead>
        <tbody>${findingsRows}</tbody>
      </table>
    </div>
    ${advisoryRows}
    ${discrepancyRows}
  </section>

  <section class="card">
    <h2>Exhibit Checklist</h2>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Ref</th><th>Exhibit</th><th>Status</th></tr></thead>
        <tbody>${exhibitRows}</tbody>
      </table>
    </div>
  </section>

  <section class="card">
    <h2>Carrier Rebuttal Preparation</h2>
    <ul class="rebuttal">${rebuttalRows}</ul>
  </section>

  <section class="card">
    <h2>RFC 8785 &amp; Merkle Evidence Proof</h2>
    <div class="stat-label">SHA-256 Manifest Hash</div>
    <div class="hash">${safeManifest}</div>
    <div class="stat-label">RFC 6962 Merkle Root</div>
    <div class="hash">${safeRoot}</div>
    <div class="stat-label">Policy IR Hash</div>
    <div class="hash">${safePolicyHash}</div>
    <div class="stat-label">Counterparty Proof Reference</div>
    <div class="hash">${shareUrl}</div>
  </section>

  <footer>
    <p>${safeDisclaimer}</p>
  </footer>
</main>
</body>
</html>`;
}

/**
 * Generates a valid RFC 5322 email draft (`.eml`) with `X-Unsent: 1`
 * and strict CRLF header-injection sanitization on all header fields and filename.
 */
export function renderDisputePacketEml(
  data: CaseDisputeData,
  options: {
    to?: string;
    from?: string;
    cc?: string;
    replyTo?: string;
    subject?: string;
    baseUrl?: string;
  } = {}
): { eml: string; filename: string } {
  const safeId = sanitizeFilenameSlug(data.invoiceNumber || data.caseId, 'case');
  const filename = `dispute-${safeId}.eml`;
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const sharePath = data.shareToken ? `/r/${data.shareToken}` : `/verify/${data.runId}`;
  const shareUrl = sanitizeHeaderValue(baseUrl ? `${baseUrl}${sharePath}` : sharePath);

  const toHeader = sanitizeHeaderValue(options.to ?? data.disputeContact ?? '', 'disputes@carrier.example');
  const fromHeader = sanitizeHeaderValue(options.from, 'ap-disputes@company.example');
  const ccHeader = sanitizeHeaderValue(options.cc, '');
  const replyToHeader = sanitizeHeaderValue(options.replyTo, '');
  const subjectHeader = sanitizeHeaderValue(
    options.subject,
    `Formal Billing Inquiry — Invoice ${data.invoiceNumber || data.caseId} (${formatMoney(data.exposureAmount, data.currency)})`
  );
  const dateHeader = new Date().toUTCString().replace(/[\r\n\0]+/g, ' ');

  const headers: string[] = [
    `From: ${fromHeader}`,
    `To: ${toHeader}`,
    ...(ccHeader ? [`Cc: ${ccHeader}`] : []),
    ...(replyToHeader ? [`Reply-To: ${replyToHeader}`] : []),
    `Subject: ${subjectHeader}`,
    `Date: ${dateHeader}`,
    'MIME-Version: 1.0',
    'X-Unsent: 1',
    `X-Sentinel-Case-Id: ${sanitizeHeaderValue(data.caseId)}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
  ];

  const exhibits = buildExhibitChecklist(data);
  const rebuttals = buildRebuttalPrep(data);

  const bodyLines: string[] = [
    FMC541_DRAFT_DISCLAIMER,
    '',
    `Case ID: ${data.caseId}`,
    `Invoice Reference: ${data.invoiceNumber || data.caseId}`,
    `Policy Pack: ${data.packId.toUpperCase()}`,
    `Exposure Amount: ${formatMoney(data.exposureAmount, data.currency)}`,
    `Verdict: ${data.verdict}${data.voidable ? ' (VOIDABLE)' : ''}`,
    `Counterparty: ${data.counterparty || 'Not specified'}`,
    ...(data.bolNumber ? [`Bill of Lading: ${data.bolNumber}`] : []),
    ...(data.containerNumber ? [`Container: ${data.containerNumber}`] : []),
    '',
    'Hello Billing & Dispute Resolution Team,',
    '',
    `We are writing to request a formal review of invoice ${data.invoiceNumber || data.caseId} in the amount of ${formatMoney(data.exposureAmount, data.currency)}.`,
    'Automated deterministic compliance screening identified the following factual items requiring verification or correction:',
    '',
    '--- STATUTORY VIOLATION MATRIX ---',
  ];

  if (data.findings.length > 0) {
    for (const f of data.findings) {
      bodyLines.push(`- [${f.severity}] ${f.ruleId} (${f.clause}): ${f.message}`);
    }
  } else {
    bodyLines.push('- No blocking statutory violations recorded.');
  }

  if (data.discrepancies.length > 0) {
    bodyLines.push('', '--- CROSS-DOCUMENT DISCREPANCIES ---');
    for (const d of data.discrepancies) {
      bodyLines.push(`- [${d.severity}] ${d.code} (${d.field}): ${d.message}`);
    }
  }

  bodyLines.push('', '--- EXHIBIT CHECKLIST ---');
  for (const ex of exhibits) {
    bodyLines.push(`- ${ex.id} [${ex.status}]: ${ex.item}`);
  }

  if (rebuttals.length > 0) {
    bodyLines.push('', '--- REQUESTED CLARIFICATION / REMEDIATION ---');
    for (const r of rebuttals) {
      bodyLines.push(`- ${r.ruleId} (${r.clause}): ${r.point}`);
    }
  }

  if (data.deadlines) {
    bodyLines.push('', '--- STATUTORY DEADLINES (46 CFR PART 541) ---');
    if (data.deadlines.issuanceDeadline) {
      bodyLines.push(`- Issuance Deadline (§ 541.7): ${data.deadlines.issuanceDeadline}`);
    }
    if (data.deadlines.disputeDeadline) {
      bodyLines.push(`- Dispute Request Deadline (§ 541.8): ${data.deadlines.disputeDeadline}`);
    }
    if (data.deadlines.carrierResponseDeadline) {
      bodyLines.push(`- Carrier Response Deadline (§ 541.8): ${data.deadlines.carrierResponseDeadline}`);
    }
  }

  bodyLines.push(
    '',
    '--- CRYPTOGRAPHIC VERIFICATION PROOF ---',
    `SHA-256 Manifest: ${data.sha256Manifest}`,
    `Merkle Root (RFC 6962): ${data.merkleRoot || data.sha256Manifest}`,
    `Zero-PII Proof Link: ${shareUrl}`,
    '',
    'Please provide written confirmation of waiver, corrected invoice issuance, or itemized supporting records.',
    '',
    '---',
    CLEARING_DISCLAIMER
  );

  return {
    eml: `${headers.join('\r\n')}\r\n\r\n${bodyLines.join('\r\n')}\r\n`,
    filename,
  };
}

function toIcsDateCompact(isoDate: string): string {
  const clean = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!clean) {
    const today = new Date().toISOString().slice(0, 10);
    return today.replace(/-/g, '');
  }
  return `${clean[1]}${clean[2]}${clean[3]}`;
}

function nextDayIcsCompact(isoDate: string): string {
  const clean = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const ms = clean
    ? Date.UTC(Number(clean[1]), Number(clean[2]) - 1, Number(clean[3]))
    : Date.now();
  return new Date(ms + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * Generates a valid RFC 5545 `VCALENDAR` (`.ics`) reminder for the § 541.8 dispute deadline.
 * Strictly escapes `\`, `;`, `,` and strips CR/LF/NUL per RFC 5545.
 */
export function renderDeadlineIcs(data: CaseDisputeData): { ics: string; filename: string } {
  const targetDate =
    data.deadlines?.disputeDeadline ??
    data.deadlines?.carrierResponseDeadline ??
    data.deadlines?.issuanceDeadline ??
    data.dueDate ??
    data.asOfDate;

  const dtStart = toIcsDateCompact(targetDate);
  const dtEnd = nextDayIcsCompact(targetDate);
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const safeSlug = sanitizeFilenameSlug(data.invoiceNumber || data.caseId, 'case');
  const uid = `${safeSlug}@sentinel-gateway.local`;

  const summary = escapeIcsText(
    `FMC 541.8 Dispute Deadline: ${data.invoiceNumber || data.caseId} (${formatMoney(data.exposureAmount, data.currency)})`
  );
  const description = escapeIcsText(
    `Sentinel Gateway Case ${data.caseId} | Verdict: ${data.verdict} | Exposure: ${formatMoney(data.exposureAmount, data.currency)} | Manifest: ${data.sha256Manifest.slice(0, 24)} | ${FMC541_DRAFT_DISCLAIMER}`
  );

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Sentinel Gateway//v3.0 Recovery Desk//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return {
    ics: `${lines.join('\r\n')}\r\n`,
    filename: `deadline-${safeSlug}.ics`,
  };
}
