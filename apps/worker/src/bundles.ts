import {
  computeFmc541Deadlines,
  validateIbanMod97,
  validateIso6346Container,
  validateScacCode,
  validateUaeTrn15,
  type Fmc541DeadlineResult,
  type IbanValidationResult,
  type Iso6346ValidationResult,
  type ScacValidationResult,
  type UaeTrnValidationResult,
} from '../../../packages/core/src/referenceValidators';
import { tryDeterministicFastPathExtract } from './extract';
import { runEdgeFirewall, type FirewallResult } from './index';

export const MAX_BUNDLE_DOCS = 5 as const;
export const MAX_BUNDLE_DOC_BYTES = 512 * 1024; // 512 KiB per document

export interface BundleDocumentInput {
  role: string;
  filename?: string;
  content_type?: string;
  payload?: Record<string, unknown>;
  rawText?: string;
}

export interface CrossDocCheckItem {
  check: string;
  status: 'PASS' | 'FAIL' | 'WARN' | 'SKIPPED';
  detail: string;
  values?: string[];
}

export interface BundleDiscrepancy {
  code: string;
  field: string;
  severity: 'HIGH' | 'MEDIUM' | 'ADVISORY';
  message: string;
  values?: string[];
}

export interface BundleReferenceValidations {
  containers: Iso6346ValidationResult[];
  scac_codes: ScacValidationResult[];
  trns: UaeTrnValidationResult[];
  ibans: IbanValidationResult[];
}

export interface NormalizedBundleDoc {
  index: number;
  role: string;
  filename?: string;
  content_type: string;
  byte_length: number;
  payload: Record<string, unknown>;
  firewall: FirewallResult;
}

export interface BundleReconciliationResult {
  ok: true;
  bundle_docs: Array<{
    index: number;
    role: string;
    filename?: string;
    content_type: string;
    byte_length: number;
    injection_blocked: boolean;
    redacted_count: number;
  }>;
  primary_payload: Record<string, unknown>;
  combined_raw_text: string;
  cross_doc_checks: CrossDocCheckItem[];
  discrepancies: BundleDiscrepancy[];
  reference_validations: BundleReferenceValidations;
  deadlines: Fmc541DeadlineResult | null;
  firewall_summary: {
    injection_blocked: boolean;
    injection_count: number;
    redacted_count: number;
  };
}

function getByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function readStr(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function readNum(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string') {
      const cleaned = val.replace(/[$,€£\s]/g, '').replace(/^(USD|AED|EUR|GBP)/i, '');
      const n = Number(cleaned);
      if (cleaned.length > 0 && Number.isFinite(n)) return n;
    }
  }
  return null;
}

function uniqueNormalized(values: Array<string | null>, upper = true): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!v) continue;
    const norm = upper ? v.trim().toUpperCase().replace(/\s+/g, ' ') : v.trim();
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

function collectStringsByPattern(rawText: string, regex: RegExp): string[] {
  const matches = rawText.match(regex) ?? [];
  return Array.from(new Set(matches.map((m) => m.replace(/[\s-]+/g, '').toUpperCase())));
}

/**
 * Validates and reconciles 1–5 documents for `POST /v1/bundles/audit`.
 * Runs Edge Security Firewall per doc without mutating compliance fields,
 * checks ISO 6346, SCAC, UAE TRN-15, IBAN MOD-97, § 541.7/§ 541.8 dates,
 * and cross-document consistency.
 */
export function reconcileDocumentBundle(params: {
  documents: unknown;
  packId: string;
  asOfDate: string;
}):
  | BundleReconciliationResult
  | { ok: false; status: 400; error: string } {
  const rawDocs = params.documents;
  if (!Array.isArray(rawDocs) || rawDocs.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'documents must be a non-empty array of 1 to 5 documents.',
    };
  }
  if (rawDocs.length > MAX_BUNDLE_DOCS) {
    return {
      ok: false,
      status: 400,
      error: `Bundle exceeds maximum of ${MAX_BUNDLE_DOCS} documents (received ${rawDocs.length}).`,
    };
  }

  const docs: NormalizedBundleDoc[] = [];
  const rawTextParts: string[] = [];
  let totalInjections = 0;
  let totalRedacted = 0;

  for (let i = 0; i < rawDocs.length; i++) {
    const entry = rawDocs[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, status: 400, error: `documents[${i}] must be an object.` };
    }
    const rec = entry as Record<string, unknown>;
    const role =
      typeof rec.role === 'string' && rec.role.trim().length > 0
        ? rec.role.trim().slice(0, 64)
        : `document_${i + 1}`;
    const filename =
      typeof rec.filename === 'string' && rec.filename.trim().length > 0
        ? rec.filename.trim().slice(0, 128)
        : undefined;
    const contentType =
      typeof rec.content_type === 'string' && rec.content_type.trim().length > 0
        ? rec.content_type.trim().slice(0, 100)
        : rec.payload
          ? 'application/json'
          : 'text/plain';

    const hasPayload =
      rec.payload !== undefined &&
      rec.payload !== null &&
      typeof rec.payload === 'object' &&
      !Array.isArray(rec.payload);
    const rawText = typeof rec.rawText === 'string'
      ? rec.rawText
      : typeof rec.raw_text === 'string'
        ? rec.raw_text
        : undefined;

    if (!hasPayload && (!rawText || rawText.trim().length === 0)) {
      return {
        ok: false,
        status: 400,
        error: `documents[${i}] must include either a payload object or non-empty rawText.`,
      };
    }

    const serializedForSize = hasPayload ? JSON.stringify(rec.payload) : rawText!;
    const byteLength = getByteLength(serializedForSize);
    if (byteLength > MAX_BUNDLE_DOC_BYTES) {
      return {
        ok: false,
        status: 400,
        error: `documents[${i}] exceeds maximum size of ${MAX_BUNDLE_DOC_BYTES} bytes (got ${byteLength}).`,
      };
    }

    let payload: Record<string, unknown> = hasPayload
      ? { ...(rec.payload as Record<string, unknown>) }
      : {};

    if (!hasPayload && rawText) {
      const fast = tryDeterministicFastPathExtract(rawText);
      if (fast) {
        payload = {
          ...(fast.document as unknown as Record<string, unknown>),
          ...fast.rawStructured,
        };
      } else {
        payload = { rawText };
      }
    }

    // Run Edge Security Firewall per doc WITHOUT mutating compliance payload.
    const firewall = runEdgeFirewall({
      document: hasPayload ? (rec.payload as Record<string, unknown>) : undefined,
      rawText: rawText ?? serializedForSize,
    } as Record<string, unknown>);
    totalInjections += firewall.injection_count;
    totalRedacted += firewall.redacted_count;
    if (rawText) {
      rawTextParts.push(rawText);
    }

    docs.push({
      index: i,
      role,
      filename,
      content_type: contentType,
      byte_length: byteLength,
      payload,
      firewall,
    });
  }

  // Merge primary payload: prefer invoice-like role first, then fill missing keys from companions.
  const primaryIdx = docs.findIndex((d) =>
    /invoice|bill|dd|demurrage|detention|claim/i.test(d.role)
  );
  const ordered = primaryIdx >= 0 ? [docs[primaryIdx], ...docs.filter((_, idx) => idx !== primaryIdx)] : docs;
  const primaryPayload: Record<string, unknown> = { ...ordered[0].payload };
  for (const d of ordered.slice(1)) {
    for (const [k, v] of Object.entries(d.payload)) {
      if (primaryPayload[k] === undefined && v !== undefined && v !== '') {
        primaryPayload[k] = v;
      }
    }
  }

  // Extract cross-document fields.
  const containersRaw: string[] = [];
  const scacRaw: string[] = [];
  const bolsRaw: Array<string | null> = [];
  const invRefsRaw: Array<string | null> = [];
  const polsRaw: Array<string | null> = [];
  const podsRaw: Array<string | null> = [];
  const currenciesRaw: Array<string | null> = [];
  const totalsRaw: Array<{ role: string; amount: number }> = [];
  const trnsRaw: string[] = [];
  const ibansRaw: string[] = [];

  for (const d of docs) {
    const p = d.payload;
    const container = readStr(p, 'container_number', 'containerNumber', 'container');
    if (container) containersRaw.push(container);
    const scac = readStr(p, 'scac_code', 'scacCode', 'scac');
    if (scac) scacRaw.push(scac);
    bolsRaw.push(readStr(p, 'bol_number', 'bolNumber', 'bol'));
    invRefsRaw.push(readStr(p, 'invoice_number', 'invoiceNumber'));
    polsRaw.push(readStr(p, 'port_of_loading', 'portOfLoading', 'pol'));
    podsRaw.push(readStr(p, 'port_of_discharge', 'portOfDischarge', 'pod'));
    currenciesRaw.push(readStr(p, 'currency'));
    const total = readNum(p, 'total_amount_due', 'grossTotal', 'gross_total', 'total');
    if (total !== null && total > 0) totalsRaw.push({ role: d.role, amount: total });

    const sellerTrn = readStr(p, 'sellerTrn15', 'seller_trn15', 'seller_trn', 'trn');
    const buyerTrn = readStr(p, 'buyerTrn15', 'buyer_trn15', 'buyer_trn');
    if (sellerTrn) trnsRaw.push(sellerTrn);
    if (buyerTrn) trnsRaw.push(buyerTrn);

    const iban = readStr(p, 'iban', 'bank_iban', 'seller_iban');
    if (iban) ibansRaw.push(iban);
    const textForScan = JSON.stringify(p);
    for (const foundIban of collectStringsByPattern(textForScan, /\bAE\d{2}(?:[\s-]?\d{4}){4}[\s-]?\d{3}\b/gi)) {
      ibansRaw.push(foundIban);
    }
  }

  const uniqueContainers = uniqueNormalized(containersRaw, true).map((c) => c.replace(/[\s-]+/g, ''));
  const uniqueScacs = uniqueNormalized(scacRaw, true);
  const uniqueBols = uniqueNormalized(bolsRaw, true);
  const uniqueInvs = uniqueNormalized(invRefsRaw, true);
  const uniquePols = uniqueNormalized(polsRaw, true);
  const uniquePods = uniqueNormalized(podsRaw, true);
  const uniqueCurrencies = uniqueNormalized(currenciesRaw, true);
  const uniqueTrns = uniqueNormalized(trnsRaw, true).map((t) => t.replace(/[\s-]+/g, ''));
  const uniqueIbans = uniqueNormalized(ibansRaw, true).map((i) => i.replace(/[\s-]+/g, ''));

  // Run pure reference validators.
  const containerResults = uniqueContainers.map((c) => validateIso6346Container(c));
  const scacResults = uniqueScacs.map((s) => validateScacCode(s));
  const trnResults = uniqueTrns.map((t) => validateUaeTrn15(t));
  const ibanResults = uniqueIbans.map((i) => validateIbanMod97(i));

  const crossDocChecks: CrossDocCheckItem[] = [];
  const discrepancies: BundleDiscrepancy[] = [];

  // 1. Container IDs + ISO 6346 check digit.
  if (uniqueContainers.length === 0) {
    crossDocChecks.push({ check: 'container_ids', status: 'SKIPPED', detail: 'No container numbers provided.' });
  } else {
    const invalidContainers = containerResults.filter((r) => !r.valid);
    for (const bad of invalidContainers) {
      discrepancies.push({
        code: 'ISO6346_CHECK_DIGIT_INVALID',
        field: 'container_number',
        severity: 'HIGH',
        message: `Container ${bad.normalized} failed ISO 6346 check: ${bad.reason}`,
        values: [bad.normalized],
      });
    }
    if (uniqueContainers.length > 1) {
      discrepancies.push({
        code: 'CROSS_DOC_CONTAINER_MISMATCH',
        field: 'container_number',
        severity: 'HIGH',
        message: `Conflicting container numbers across bundle documents: ${uniqueContainers.join(', ')}.`,
        values: uniqueContainers,
      });
    }
    crossDocChecks.push({
      check: 'container_ids',
      status: invalidContainers.length > 0 || uniqueContainers.length > 1 ? 'FAIL' : 'PASS',
      detail:
        invalidContainers.length > 0
          ? `${invalidContainers.length} container(s) failed ISO 6346 check digit.`
          : uniqueContainers.length > 1
            ? `Conflicting container IDs across docs: ${uniqueContainers.join(', ')}.`
            : `Container ${uniqueContainers[0]} verified across bundle (ISO 6346 valid).`,
      values: uniqueContainers,
    });
  }

  // 2. SCAC carrier codes.
  if (uniqueScacs.length === 0) {
    crossDocChecks.push({ check: 'scac_codes', status: 'SKIPPED', detail: 'No SCAC codes provided.' });
  } else {
    const badScacs = scacResults.filter((r) => !r.valid);
    for (const bad of badScacs) {
      discrepancies.push({
        code: 'SCAC_CODE_INVALID',
        field: 'scac_code',
        severity: 'MEDIUM',
        message: `SCAC code "${bad.normalized}" is invalid: ${bad.reason}`,
        values: [bad.normalized],
      });
    }
    if (uniqueScacs.length > 1) {
      discrepancies.push({
        code: 'CROSS_DOC_SCAC_MISMATCH',
        field: 'scac_code',
        severity: 'HIGH',
        message: `Conflicting SCAC carrier codes across docs: ${uniqueScacs.join(', ')}.`,
        values: uniqueScacs,
      });
    }
    crossDocChecks.push({
      check: 'scac_codes',
      status: badScacs.length > 0 || uniqueScacs.length > 1 ? 'FAIL' : 'PASS',
      detail:
        badScacs.length > 0
          ? `Invalid SCAC code(s): ${badScacs.map((b) => b.normalized).join(', ')}.`
          : uniqueScacs.length > 1
            ? `Conflicting SCAC codes across docs: ${uniqueScacs.join(', ')}.`
            : `SCAC ${uniqueScacs[0]} valid and consistent.`,
      values: uniqueScacs,
    });
  }

  // 3. BoL / invoice reference matching.
  if (uniqueBols.length === 0 && uniqueInvs.length === 0) {
    crossDocChecks.push({ check: 'references_match', status: 'SKIPPED', detail: 'No BoL or invoice references provided.' });
  } else {
    let refFailed = false;
    if (uniqueBols.length > 1) {
      refFailed = true;
      discrepancies.push({
        code: 'CROSS_DOC_BOL_MISMATCH',
        field: 'bol_number',
        severity: 'HIGH',
        message: `Conflicting Bill of Lading references across docs: ${uniqueBols.join(', ')}.`,
        values: uniqueBols,
      });
    }
    if (uniqueInvs.length > 1) {
      refFailed = true;
      discrepancies.push({
        code: 'CROSS_DOC_INVOICE_MISMATCH',
        field: 'invoice_number',
        severity: 'MEDIUM',
        message: `Multiple distinct invoice references across docs: ${uniqueInvs.join(', ')}.`,
        values: uniqueInvs,
      });
    }
    crossDocChecks.push({
      check: 'references_match',
      status: refFailed ? 'FAIL' : 'PASS',
      detail: refFailed
        ? 'Conflicting BoL or invoice references detected across documents.'
        : `References consistent (BoL: ${uniqueBols[0] ?? '—'}, Invoice: ${uniqueInvs[0] ?? '—'}).`,
      values: [...uniqueBols, ...uniqueInvs],
    });
  }

  // 4. Ports (POL / POD) matching.
  if (uniquePols.length === 0 && uniquePods.length === 0) {
    crossDocChecks.push({ check: 'ports_match', status: 'SKIPPED', detail: 'No POL/POD ports provided.' });
  } else {
    let portFailed = false;
    if (uniquePols.length > 1) {
      portFailed = true;
      discrepancies.push({
        code: 'CROSS_DOC_POL_MISMATCH',
        field: 'port_of_loading',
        severity: 'HIGH',
        message: `Conflicting Port of Loading values across docs: ${uniquePols.join(', ')}.`,
        values: uniquePols,
      });
    }
    if (uniquePods.length > 1) {
      portFailed = true;
      discrepancies.push({
        code: 'CROSS_DOC_POD_MISMATCH',
        field: 'port_of_discharge',
        severity: 'HIGH',
        message: `Conflicting Port of Discharge values across docs: ${uniquePods.join(', ')}.`,
        values: uniquePods,
      });
    }
    crossDocChecks.push({
      check: 'ports_match',
      status: portFailed ? 'FAIL' : 'PASS',
      detail: portFailed
        ? 'Conflicting POL/POD values across documents.'
        : `Ports consistent (POL: ${uniquePols[0] ?? '—'}, POD: ${uniquePods[0] ?? '—'}).`,
      values: [...uniquePols, ...uniquePods],
    });
  }

  // 5. Issuance vs arrival / free-time dates & FMC § 541.7 30-day window.
  const invoiceDate = readStr(primaryPayload, 'invoice_date', 'issueDate', 'issue_date');
  const lastChargeDate = readStr(primaryPayload, 'last_charge_date', 'lastChargeDate');
  const underlyingReceived = readStr(primaryPayload, 'underlying_invoice_received_date');
  const disputeRequestDate = readStr(primaryPayload, 'dispute_request_date');
  const arrivalDate = readStr(primaryPayload, 'arrival_date', 'availability_date');
  const freeTimeEnd = readStr(primaryPayload, 'free_time_end', 'freeTimeEnd');
  const issuerRoleRaw = readStr(primaryPayload, 'issuer_role');
  const issuerRole =
    issuerRoleRaw === 'nvocc' || issuerRoleRaw === 'mto' || issuerRoleRaw === 'ocean_carrier'
      ? issuerRoleRaw
      : 'ocean_carrier';

  let deadlines: Fmc541DeadlineResult | null = null;
  if (invoiceDate || lastChargeDate || underlyingReceived || disputeRequestDate) {
    deadlines = computeFmc541Deadlines({
      invoiceDate,
      lastChargeDate,
      underlyingInvoiceReceivedDate: underlyingReceived,
      disputeRequestDate,
      issuerRole,
      asOfDate: params.asOfDate,
    });
  }

  if (!deadlines && !arrivalDate && !freeTimeEnd) {
    crossDocChecks.push({ check: 'dates_and_deadlines', status: 'SKIPPED', detail: 'No date anchors supplied.' });
  } else {
    let dateIssue = false;
    if (deadlines?.isIssuanceOverdue) {
      dateIssue = true;
      discrepancies.push({
        code: 'FMC_541_7_ISSUANCE_OVERDUE',
        field: 'invoice_date',
        severity: 'HIGH',
        message: `Invoice issued after 30-day § 541.7 window (deadline ${deadlines.issuanceDeadline}, elapsed ${deadlines.daysElapsed ?? '?'} days).`,
      });
    }
    if (arrivalDate && freeTimeEnd && freeTimeEnd < arrivalDate) {
      dateIssue = true;
      discrepancies.push({
        code: 'FREE_TIME_BEFORE_ARRIVAL',
        field: 'free_time_end',
        severity: 'HIGH',
        message: `Free time end (${freeTimeEnd}) precedes arrival/availability date (${arrivalDate}).`,
        values: [arrivalDate, freeTimeEnd],
      });
    }
    crossDocChecks.push({
      check: 'dates_and_deadlines',
      status: dateIssue ? 'FAIL' : 'PASS',
      detail: dateIssue
        ? 'Issuance or free-time date conflict detected.'
        : deadlines?.disputeDeadline
          ? `§ 541.8 dispute deadline ${deadlines.disputeDeadline} (${deadlines.daysRemaining}d remaining).`
          : 'Dates consistent.',
    });
  }

  // 6. Currencies & totals matching across docs.
  if (uniqueCurrencies.length === 0 && totalsRaw.length === 0) {
    crossDocChecks.push({ check: 'currency_and_totals', status: 'SKIPPED', detail: 'No currency or total values provided.' });
  } else {
    let moneyIssue = false;
    if (uniqueCurrencies.length > 1) {
      moneyIssue = true;
      discrepancies.push({
        code: 'CROSS_DOC_CURRENCY_MISMATCH',
        field: 'currency',
        severity: 'HIGH',
        message: `Conflicting currencies across bundle documents: ${uniqueCurrencies.join(', ')}.`,
        values: uniqueCurrencies,
      });
    }
    if (totalsRaw.length >= 2) {
      const amounts = totalsRaw.map((t) => t.amount);
      const minAmt = Math.min(...amounts);
      const maxAmt = Math.max(...amounts);
      if (maxAmt - minAmt > 0.01) {
        moneyIssue = true;
        discrepancies.push({
          code: 'CROSS_DOC_TOTAL_MISMATCH',
          field: 'total_amount_due',
          severity: 'HIGH',
          message: `Invoice totals disagree across bundle documents: ${totalsRaw.map((t) => `${t.role}=${t.amount.toFixed(2)}`).join(', ')}.`,
          values: totalsRaw.map((t) => t.amount.toFixed(2)),
        });
      }
    }
    crossDocChecks.push({
      check: 'currency_and_totals',
      status: moneyIssue ? 'FAIL' : 'PASS',
      detail: moneyIssue
        ? 'Currency or total mismatch detected across bundle documents.'
        : `Currency (${uniqueCurrencies[0] ?? '—'}) and totals consistent.`,
      values: totalsRaw.map((t) => t.amount.toFixed(2)),
    });
  }

  // 7. Missing companion docs.
  const rolesLower = docs.map((d) => d.role.toLowerCase());
  const missingCompanions: string[] = [];
  if (params.packId === 'fmc541') {
    const hasBol = rolesLower.some((r) => r.includes('bol') || r.includes('lading') || r.includes('bl'));
    const hasArrival = rolesLower.some((r) => r.includes('arrival') || r.includes('availability') || r.includes('notice'));
    if (!hasBol) missingCompanions.push('bill_of_lading');
    if (!hasArrival) missingCompanions.push('arrival_notice');
  } else if (params.packId === 'ucp600') {
    const hasMt700 = rolesLower.some((r) => r.includes('mt700') || r.includes('lc') || r.includes('credit')) || primaryPayload.mt700 !== undefined;
    if (!hasMt700) missingCompanions.push('mt700');
  }
  if (missingCompanions.length > 0) {
    discrepancies.push({
      code: 'MISSING_COMPANION_DOCS',
      field: 'documents',
      severity: 'ADVISORY',
      message: `Recommended companion document(s) missing from bundle: ${missingCompanions.join(', ')}.`,
      values: missingCompanions,
    });
    crossDocChecks.push({
      check: 'companion_documents',
      status: 'WARN',
      detail: `Missing companion document(s): ${missingCompanions.join(', ')}.`,
      values: missingCompanions,
    });
  } else {
    crossDocChecks.push({
      check: 'companion_documents',
      status: 'PASS',
      detail: 'All expected companion documents present.',
    });
  }

  // 8. UAE TRN 15-digit & IBAN MOD-97 checks when present.
  const badTrns = trnResults.filter((r) => !r.valid);
  const badIbans = ibanResults.filter((r) => !r.valid);
  for (const bad of badTrns) {
    discrepancies.push({
      code: 'UAE_TRN_INVALID',
      field: 'trn',
      severity: 'HIGH',
      message: `UAE TRN "${bad.normalized}" invalid: ${bad.reason}`,
      values: [bad.normalized],
    });
  }
  for (const bad of badIbans) {
    discrepancies.push({
      code: 'IBAN_MOD97_INVALID',
      field: 'iban',
      severity: 'HIGH',
      message: `IBAN "${bad.normalized}" failed MOD-97 check: ${bad.reason}`,
      values: [bad.normalized],
    });
  }
  if (trnResults.length > 0 || ibanResults.length > 0) {
    crossDocChecks.push({
      check: 'trn_and_iban',
      status: badTrns.length > 0 || badIbans.length > 0 ? 'FAIL' : 'PASS',
      detail:
        badTrns.length > 0 || badIbans.length > 0
          ? `${badTrns.length} invalid TRN(s), ${badIbans.length} invalid IBAN(s).`
          : 'TRN and IBAN reference checks passed.',
    });
  }

  return {
    ok: true,
    bundle_docs: docs.map((d) => ({
      index: d.index,
      role: d.role,
      ...(d.filename ? { filename: d.filename } : {}),
      content_type: d.content_type,
      byte_length: d.byte_length,
      injection_blocked: d.firewall.injection_blocked,
      redacted_count: d.firewall.redacted_count,
    })),
    primary_payload: primaryPayload,
    combined_raw_text: rawTextParts.join('\n\n'),
    cross_doc_checks: crossDocChecks,
    discrepancies,
    reference_validations: {
      containers: containerResults,
      scac_codes: scacResults,
      trns: trnResults,
      ibans: ibanResults,
    },
    deadlines,
    firewall_summary: {
      injection_blocked: totalInjections > 0,
      injection_count: totalInjections,
      redacted_count: totalRedacted,
    },
  };
}
