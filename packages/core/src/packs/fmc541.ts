// 46 CFR Part 541 (Demurrage and Detention Billing Requirements) Policy Pack.
// Reflects eCFR current through Dec 2026, including the Sept 23, 2025
// World Shipping Council v. FMC vacatur of § 541.4 consignee-only billing restriction.

import type { PolicyFinding, PolicyPack, PolicyRule, RuleTraceEntry } from '../ir';

export const FMC541_DRAFT_DISCLAIMER =
  'Factual Template — Not Legal Advice; Review Before Sending' as const;

export const FMC541_EXPOSURE_KEY = 'fmc541:invoice-total' as const;

export type Fmc541BilledPartyRole =
  | 'consignee'
  | 'shipper'
  | 'motor_carrier'
  | 'drayage'
  | 'nvocc'
  | 'other';

export type Fmc541IssuerRole = 'ocean_carrier' | 'mto' | 'nvocc';

export interface Fmc541DailyRateLine {
  date?: string;
  start_date?: string;
  end_date?: string;
  days?: number;
  rate_per_day: number;
  container_count?: number;
  line_total?: number;
  tier?: string;
  description?: string;
}

export interface Fmc541Invoice {
  invoice_number?: string;
  issuer_name?: string;
  issuer_role?: Fmc541IssuerRole;
  billed_party_name?: string;
  billed_party_role?: Fmc541BilledPartyRole;
  shipment_direction?: 'import' | 'export';
  charge_type?: 'demurrage' | 'detention' | 'both';
  currency?: string;
  container_count?: number;

  // § 541.6(a) Identifying Information
  bol_number?: string;
  container_number?: string;
  port_of_discharge?: string;
  liability_basis?: string;

  // § 541.6(b) Timing Information
  invoice_date?: string;
  due_date?: string;
  free_time_days_allowed?: number;
  free_time_start?: string;
  free_time_end?: string;
  availability_date?: string;
  earliest_return_date?: string;
  charged_dates?: string[];

  // § 541.6(c) Rate Information
  total_amount_due?: number;
  rate_reference?: string;
  daily_rates?: Fmc541DailyRateLine[];

  // § 541.6(d) Dispute Information
  dispute_contact?: string;
  dispute_url?: string;
  dispute_timeframe_days?: number;

  // § 541.6(e) Certifications
  cert_fmc_compliance?: boolean | string;
  cert_fmc_compliance_text?: string;
  cert_performance_did_not_cause?: boolean | string;

  // § 541.7 Issuance Timing
  last_charge_date?: string;
  underlying_invoice_received_date?: string;

  // § 541.8 Dispute Resolution Clocks
  dispute_request_date?: string;
  dispute_resolved?: boolean;
}

export interface Fmc541Clocks {
  as_of_date: string;
  issuer_role: Fmc541IssuerRole;
  issuance_anchor_field: 'last_charge_date' | 'underlying_invoice_received_date';
  issuance_anchor_date: string | null;
  issuance_deadline: string | null;
  issuance_days_elapsed: number | null;
  issuance_limit_days: 30;
  issuance_overdue: boolean;
  request_deadline: string | null;
  days_until_request_deadline: number | null;
  response_deadline: string | null;
  days_until_response_deadline: number | null;
  overdue_escalation: boolean;
  escalation_procedure: string;
}

export interface Fmc541DisputeDraft {
  disclaimer: typeof FMC541_DRAFT_DISCLAIMER;
  subject: string;
  invoice_number: string;
  bol_number: string;
  container_number: string;
  total_amount_due_usd: number;
  voidable_defect_count: number;
  cited_clauses: string[];
  dispute_contact: string;
  dispute_url: string;
  request_deadline: string | null;
  response_deadline: string | null;
  body: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /(?:\+?\d[\d\s().-]{6,}\d)/;
const PUBLIC_REF_RE = /^(?:https?:\/\/\S+|qr:\S+|watermark:\S+)/i;

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isValidUtcDate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string' || !ISO_DATE_RE.test(dateStr)) return false;
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseUtcMidnightMs(dateStr: string): number {
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  return Date.UTC(y, m - 1, d);
}

function diffUtcCalendarDays(fromDate: string, toDate: string): number {
  return Math.round((parseUtcMidnightMs(toDate) - parseUtcMidnightMs(fromDate)) / 86_400_000);
}

function addUtcCalendarDays(dateStr: string, days: number): string {
  const ms = parseUtcMidnightMs(dateStr) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function invoiceExposure(invoice: Fmc541Invoice): number {
  const amt = invoice.total_amount_due;
  return typeof amt === 'number' && Number.isFinite(amt) && amt > 0 ? roundMoney(amt) : 0;
}

function voidableFail(
  invoice: Fmc541Invoice,
  subsection: string,
  fieldPath: string,
  message: string,
  remediation: string
) {
  return {
    status: 'FAIL' as const,
    finding: {
      subsection,
      severity: 'VOIDABLE' as const,
      verdict: 'FAIL' as const,
      message,
      exposureAmount: invoiceExposure(invoice),
      exposureCurrency: invoice.currency || 'USD',
      exposureKey: FMC541_EXPOSURE_KEY,
      fieldPath,
      remediation,
    },
    message,
  };
}

/**
 * Computes § 541.7 issuance clock and § 541.8 dispute request/response deadlines
 * using strict UTC calendar-day arithmetic.
 */
export function computeFmc541Clocks(
  invoice: Fmc541Invoice,
  asOfDate: string = new Date().toISOString().slice(0, 10)
): Fmc541Clocks {
  const safeAsOf = isValidUtcDate(asOfDate) ? asOfDate : new Date().toISOString().slice(0, 10);
  const issuerRole: Fmc541IssuerRole = invoice.issuer_role ?? 'ocean_carrier';
  const anchorField: 'last_charge_date' | 'underlying_invoice_received_date' =
    issuerRole === 'nvocc' ? 'underlying_invoice_received_date' : 'last_charge_date';
  const rawAnchor = invoice[anchorField];
  const anchorDate = isValidUtcDate(rawAnchor) ? rawAnchor : null;
  const invoiceDate = isValidUtcDate(invoice.invoice_date) ? invoice.invoice_date : null;
  const disputeReqDate = isValidUtcDate(invoice.dispute_request_date)
    ? invoice.dispute_request_date
    : null;

  const issuanceDaysElapsed =
    anchorDate && invoiceDate ? diffUtcCalendarDays(anchorDate, invoiceDate) : null;
  const issuanceDeadline = anchorDate ? addUtcCalendarDays(anchorDate, 30) : null;
  const issuanceOverdue = issuanceDaysElapsed !== null && issuanceDaysElapsed > 30;

  const requestDeadline = invoiceDate ? addUtcCalendarDays(invoiceDate, 30) : null;
  const daysUntilRequestDeadline = requestDeadline
    ? diffUtcCalendarDays(safeAsOf, requestDeadline)
    : null;

  const responseDeadline = disputeReqDate ? addUtcCalendarDays(disputeReqDate, 30) : null;
  const daysUntilResponseDeadline = responseDeadline
    ? diffUtcCalendarDays(safeAsOf, responseDeadline)
    : null;

  const overdueEscalation =
    responseDeadline !== null &&
    invoice.dispute_resolved !== true &&
    safeAsOf > responseDeadline;

  return {
    as_of_date: safeAsOf,
    issuer_role: issuerRole,
    issuance_anchor_field: anchorField,
    issuance_anchor_date: anchorDate,
    issuance_deadline: issuanceDeadline,
    issuance_days_elapsed: issuanceDaysElapsed,
    issuance_limit_days: 30,
    issuance_overdue: issuanceOverdue,
    request_deadline: requestDeadline,
    days_until_request_deadline: daysUntilRequestDeadline,
    response_deadline: responseDeadline,
    days_until_response_deadline: daysUntilResponseDeadline,
    overdue_escalation: overdueEscalation,
    escalation_procedure:
      'If a billing party fails to resolve a timely dispute within 30 calendar days under 46 CFR § 541.8, the billed party may submit a no-fee FMC Charge Complaint (46 U.S.C. § 41310 / FMC Office of Enforcement, Bureau of Enforcement, Investigations, and Compliance).',
  };
}

/**
 * Generates a factual dispute request template citing only verified rule defects.
 */
export function buildFmc541DisputeDraft(
  invoice: Fmc541Invoice,
  findings: PolicyFinding[],
  clocks: Fmc541Clocks
): Fmc541DisputeDraft {
  const voidable = findings.filter((f) => f.severity === 'VOIDABLE');
  const citedClauses = [...new Set(findings.map((f) => f.clause))].sort();
  const invNum = invoice.invoice_number?.trim() || 'UNKNOWN';
  const bol = invoice.bol_number?.trim() || 'MISSING';
  const container = invoice.container_number?.trim() || 'MISSING';
  const total = invoiceExposure(invoice);
  const contact = invoice.dispute_contact?.trim() || 'UNSPECIFIED';
  const url = invoice.dispute_url?.trim() || 'UNSPECIFIED';

  const lines: string[] = [
    `NOTICE: ${FMC541_DRAFT_DISCLAIMER}`,
    '',
    `To: ${invoice.issuer_name?.trim() || 'Billing Party'} (${contact})`,
    `Re: Request for Mitigation / Refund / Waiver — Demurrage/Detention Invoice ${invNum}`,
    `Bill of Lading: ${bol} | Container: ${container} | Amount: USD ${total.toFixed(2)}`,
    `Reference URL / Docs: ${url}`,
    '',
  ];

  if (findings.length === 0) {
    lines.push(
      'No mandatory element omissions or timing defects were flagged against 46 CFR §§ 541.6–541.7 on the submitted invoice payload.'
    );
  } else {
    lines.push(
      `The invoice contains ${voidable.length} voidable defect(s) under 46 CFR Part 541:`
    );
    for (const f of findings) {
      lines.push(`- [${f.clause}${f.subsection ? ` ${f.subsection}` : ''}] ${f.message}`);
    }
    lines.push('');
    lines.push(
      'Pursuant to 46 CFR §§ 541.5 and 541.8, please review the cited omissions/timing defects and respond within 30 calendar days of receipt of this request.'
    );
  }

  if (clocks.request_deadline) {
    lines.push(`30-day § 541.8 Request Deadline: ${clocks.request_deadline}`);
  }
  if (clocks.response_deadline) {
    lines.push(`30-day § 541.8 Response Deadline: ${clocks.response_deadline}`);
  }
  if (clocks.overdue_escalation) {
    lines.push('');
    lines.push(`Escalation Note: ${clocks.escalation_procedure}`);
  }

  return {
    disclaimer: FMC541_DRAFT_DISCLAIMER,
    subject: `46 CFR Part 541 Dispute — Invoice ${invNum} / BoL ${bol}`,
    invoice_number: invNum,
    bol_number: bol,
    container_number: container,
    total_amount_due_usd: total,
    voidable_defect_count: voidable.length,
    cited_clauses: citedClauses,
    dispute_contact: contact,
    dispute_url: url,
    request_deadline: clocks.request_deadline,
    response_deadline: clocks.response_deadline,
    body: lines.join('\n'),
  };
}

const fmc541Rules: PolicyRule<Fmc541Invoice>[] = [
  // Post-Sept 23, 2025 WSC v. FMC vacatur: § 541.4 is advisory ONLY, never voidable.
  {
    ruleId: 'FMC-541-4-VACATED-PRIVITY',
    clause: '46 CFR § 541.4 (vacated)',
    title: 'Post-Vacatur Billed-Party Privity Advisory',
    severity: 'ADVISORY',
    category: 'privity',
    voidableOnFail: false,
    description:
      'Following World Shipping Council v. FMC (Sept 23, 2025), § 541.4 consignee-only restriction is vacated and NOT enforced. Flags non-consignee/shipper billing roles for contractual privity review.',
    evaluate: ({ payload }) => {
      const role = payload.billed_party_role;
      if (role === 'motor_carrier' || role === 'drayage' || role === 'nvocc' || role === 'other') {
        return {
          status: 'ADVISORY',
          finding: {
            severity: 'ADVISORY',
            verdict: 'ADVISORY',
            fieldPath: 'billed_party_role',
            message: `Invoice billed to role "${role}". Per Sept 23, 2025 World Shipping Council v. FMC vacatur, § 541.4 consignee-only restriction is NOT enforced (non-voiding). Review contractual privity and § 541.6(a)(4) basis-of-liability.`,
            remediation:
              'Verify contractual privity with the billing party and inspect the § 541.6(a)(4) stated basis of liability.',
          },
          message: `Advisory only for billed_party_role=${role} (§ 541.4 vacated)`,
        };
      }
      return { status: 'PASS', message: `billed_party_role=${role ?? 'unspecified'}` };
    },
  },

  // § 541.6(a) Identifying Information
  {
    ruleId: 'FMC-541-6-A1-BOL',
    clause: '46 CFR § 541.6(a)(1)',
    title: 'Bill of Lading Number',
    severity: 'VOIDABLE',
    category: 'identifying',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must identify the Bill of Lading number(s).',
    evaluate: ({ payload }) =>
      isNonEmptyString(payload.bol_number)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(a)(1)',
            'bol_number',
            'Missing mandatory Bill of Lading number (§ 541.6(a)(1)).',
            'Include the applicable Bill of Lading number.'
          ),
  },
  {
    ruleId: 'FMC-541-6-A2-CONTAINER',
    clause: '46 CFR § 541.6(a)(2)',
    title: 'Container Number',
    severity: 'VOIDABLE',
    category: 'identifying',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must identify the container number(s).',
    evaluate: ({ payload }) =>
      isNonEmptyString(payload.container_number)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(a)(2)',
            'container_number',
            'Missing mandatory container number (§ 541.6(a)(2)).',
            'Include the specific container number(s) billed.'
          ),
  },
  {
    ruleId: 'FMC-541-6-A3-POD',
    clause: '46 CFR § 541.6(a)(3)',
    title: 'Port of Discharge (Imports)',
    severity: 'VOIDABLE',
    category: 'identifying',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'For imported shipments, invoice must state the port of discharge.',
    evaluate: ({ payload }) => {
      const direction = payload.shipment_direction ?? 'import';
      if (direction !== 'import') {
        return { status: 'SKIPPED', message: 'Not an import shipment.' };
      }
      return isNonEmptyString(payload.port_of_discharge)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(a)(3)',
            'port_of_discharge',
            'Missing mandatory port of discharge for import shipment (§ 541.6(a)(3)).',
            'State the port of discharge on the import invoice.'
          );
    },
  },
  {
    ruleId: 'FMC-541-6-A4-LIABILITY',
    clause: '46 CFR § 541.6(a)(4)',
    title: 'Basis for Why Billed Party Is Liable',
    severity: 'VOIDABLE',
    category: 'identifying',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Invoice must state the explicit basis for why the billed party is the proper party of interest liable for the charge.',
    evaluate: ({ payload }) =>
      isNonEmptyString(payload.liability_basis)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(a)(4)',
            'liability_basis',
            'Missing mandatory explicit basis of liability explaining why the billed party is responsible (§ 541.6(a)(4)).',
            'State the contractual or tariff basis establishing billed-party liability.'
          ),
  },

  // § 541.6(b) Timing Information
  {
    ruleId: 'FMC-541-6-B1-INVOICE-DATE',
    clause: '46 CFR § 541.6(b)(1)',
    title: 'Invoice Date',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must contain a valid invoice date (YYYY-MM-DD).',
    evaluate: ({ payload }) =>
      isValidUtcDate(payload.invoice_date)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(b)(1)',
            'invoice_date',
            'Missing or invalid invoice_date (§ 541.6(b)(1)). Expected YYYY-MM-DD.',
            'Provide a valid calendar invoice date.'
          ),
  },
  {
    ruleId: 'FMC-541-6-B2-DUE-DATE',
    clause: '46 CFR § 541.6(b)(2)',
    title: 'Invoice Due Date',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must contain a valid payment due date on or after invoice date.',
    evaluate: ({ payload }) => {
      if (!isValidUtcDate(payload.due_date)) {
        return voidableFail(
          payload,
          '(b)(2)',
          'due_date',
          'Missing or invalid due_date (§ 541.6(b)(2)). Expected YYYY-MM-DD.',
          'Provide a valid payment due date.'
        );
      }
      if (isValidUtcDate(payload.invoice_date) && payload.due_date < payload.invoice_date) {
        return voidableFail(
          payload,
          '(b)(2)',
          'due_date',
          `due_date (${payload.due_date}) precedes invoice_date (${payload.invoice_date}) (§ 541.6(b)(2)).`,
          'Correct due_date to be on or after invoice_date.'
        );
      }
      return { status: 'PASS' };
    },
  },
  {
    ruleId: 'FMC-541-6-B3-FREE-TIME-DAYS',
    clause: '46 CFR § 541.6(b)(3)',
    title: 'Allowed Free Time (Days)',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must state the free time allowed in days (>= 0).',
    evaluate: ({ payload }) =>
      typeof payload.free_time_days_allowed === 'number' &&
      Number.isFinite(payload.free_time_days_allowed) &&
      payload.free_time_days_allowed >= 0
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(b)(3)',
            'free_time_days_allowed',
            'Missing or invalid free_time_days_allowed (§ 541.6(b)(3)); must be a number >= 0.',
            'State the number of free time days allowed.'
          ),
  },
  {
    ruleId: 'FMC-541-6-B4-FREE-TIME-START',
    clause: '46 CFR § 541.6(b)(4)',
    title: 'Free Time Start Date',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must state the date free time started.',
    evaluate: ({ payload }) =>
      isValidUtcDate(payload.free_time_start)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(b)(4)',
            'free_time_start',
            'Missing or invalid free_time_start date (§ 541.6(b)(4)).',
            'Provide the free time start date (YYYY-MM-DD).'
          ),
  },
  {
    ruleId: 'FMC-541-6-B5-FREE-TIME-END',
    clause: '46 CFR § 541.6(b)(5)',
    title: 'Free Time End Date',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must state the date free time ended (>= free_time_start).',
    evaluate: ({ payload }) => {
      if (!isValidUtcDate(payload.free_time_end)) {
        return voidableFail(
          payload,
          '(b)(5)',
          'free_time_end',
          'Missing or invalid free_time_end date (§ 541.6(b)(5)).',
          'Provide the free time end date (YYYY-MM-DD).'
        );
      }
      if (isValidUtcDate(payload.free_time_start) && payload.free_time_end < payload.free_time_start) {
        return voidableFail(
          payload,
          '(b)(5)',
          'free_time_end',
          `free_time_end (${payload.free_time_end}) precedes free_time_start (${payload.free_time_start}) (§ 541.6(b)(5)).`,
          'Ensure free_time_end is on or after free_time_start.'
        );
      }
      return { status: 'PASS' };
    },
  },
  {
    ruleId: 'FMC-541-6-B6-AVAILABILITY-OR-ERD',
    clause: '46 CFR § 541.6(b)(6)',
    title: 'Container Availability Date (Imports) / Earliest Return Date (Exports)',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Imports require availability_date; exports require earliest_return_date.',
    evaluate: ({ payload }) => {
      const direction = payload.shipment_direction ?? 'import';
      if (direction === 'export') {
        return isValidUtcDate(payload.earliest_return_date)
          ? { status: 'PASS' }
          : voidableFail(
              payload,
              '(b)(6)',
              'earliest_return_date',
              'Missing or invalid earliest_return_date for export shipment (§ 541.6(b)(6)).',
              'Provide the earliest return date (ERD) in YYYY-MM-DD format.'
            );
      }
      return isValidUtcDate(payload.availability_date)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(b)(6)',
            'availability_date',
            'Missing or invalid container availability_date for import shipment (§ 541.6(b)(6)).',
            'Provide the container availability date in YYYY-MM-DD format.'
          );
    },
  },
  {
    ruleId: 'FMC-541-6-B7-CHARGED-DATES',
    clause: '46 CFR § 541.6(b)(7)',
    title: 'Specific Date(s) Charged',
    severity: 'VOIDABLE',
    category: 'timing',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must list a non-empty array of valid YYYY-MM-DD charged dates.',
    evaluate: ({ payload }) => {
      const dates = payload.charged_dates;
      if (!Array.isArray(dates) || dates.length === 0) {
        return voidableFail(
          payload,
          '(b)(7)',
          'charged_dates',
          'Missing or empty charged_dates array (§ 541.6(b)(7)).',
          'List each specific calendar date for which demurrage/detention is charged.'
        );
      }
      const bad = dates.filter((d) => !isValidUtcDate(d));
      if (bad.length > 0) {
        return voidableFail(
          payload,
          '(b)(7)',
          'charged_dates',
          `Invalid date(s) in charged_dates: ${bad.join(', ')} (§ 541.6(b)(7)).`,
          'Format every charged date as a valid YYYY-MM-DD calendar date.'
        );
      }
      return { status: 'PASS', message: `charged_days=${dates.length}` };
    },
  },

  // § 541.6(c) Rate Information
  {
    ruleId: 'FMC-541-6-C1-TOTAL-DUE',
    clause: '46 CFR § 541.6(c)(1)',
    title: 'Total Amount Due',
    severity: 'VOIDABLE',
    category: 'rate',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must state a positive total amount due.',
    evaluate: ({ payload }) =>
      typeof payload.total_amount_due === 'number' &&
      Number.isFinite(payload.total_amount_due) &&
      payload.total_amount_due > 0
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(c)(1)',
            'total_amount_due',
            'Missing or non-positive total_amount_due (§ 541.6(c)(1)).',
            'Provide the exact positive total amount due.'
          ),
  },
  {
    ruleId: 'FMC-541-6-C2-RATE-REF',
    clause: '46 CFR § 541.6(c)(2)',
    title: 'Specific Applicable Rate Reference',
    severity: 'VOIDABLE',
    category: 'rate',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Invoice must cite the specific tariff, rule, terminal schedule, or service contract section.',
    evaluate: ({ payload }) =>
      isNonEmptyString(payload.rate_reference)
        ? { status: 'PASS' }
        : voidableFail(
            payload,
            '(c)(2)',
            'rate_reference',
            'Missing specific applicable rate reference (tariff/rule/terminal schedule/contract section) (§ 541.6(c)(2)).',
            'Cite the exact tariff, rule, marine terminal schedule, or service contract section.'
          ),
  },
  {
    ruleId: 'FMC-541-6-C3-DAILY-RATES-RECON',
    clause: '46 CFR § 541.6(c)(3)',
    title: 'Daily Rates & Arithmetic Reconciliation',
    severity: 'VOIDABLE',
    category: 'rate',
    dependsOn: ['FMC-541-6-B7-CHARGED-DATES', 'FMC-541-6-C1-TOTAL-DUE'],
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Daily rate line items must deterministically reconcile against charged days, container count, and total_amount_due within $0.02.',
    evaluate: ({ payload }) => {
      const rates = payload.daily_rates;
      if (!Array.isArray(rates) || rates.length === 0) {
        return voidableFail(
          payload,
          '(c)(3)',
          'daily_rates',
          'Missing daily_rates / rate line items for § 541.6(c)(3) reconciliation.',
          'Provide itemized daily rates covering every charged day and container.'
        );
      }

      const invoiceContainerCount =
        typeof payload.container_count === 'number' &&
        Number.isFinite(payload.container_count) &&
        payload.container_count > 0
          ? Math.floor(payload.container_count)
          : 1;

      let calcTotal = 0;
      let weightedDays = 0;

      for (let i = 0; i < rates.length; i++) {
        const line = rates[i];
        if (typeof line.rate_per_day !== 'number' || !Number.isFinite(line.rate_per_day) || line.rate_per_day < 0) {
          return voidableFail(
            payload,
            '(c)(3)',
            `daily_rates[${i}].rate_per_day`,
            `Invalid rate_per_day at daily_rates[${i}] (§ 541.6(c)(3)).`,
            'Provide a valid non-negative daily rate.'
          );
        }

        let qtyDays = 1;
        if (line.days !== undefined) {
          if (typeof line.days !== 'number' || !Number.isFinite(line.days) || line.days < 0) {
            return voidableFail(
              payload,
              '(c)(3)',
              `daily_rates[${i}].days`,
              `Invalid day count at daily_rates[${i}] (§ 541.6(c)(3)).`,
              'Provide a valid non-negative day count.'
            );
          }
          qtyDays = line.days;
        } else if (isValidUtcDate(line.start_date) && isValidUtcDate(line.end_date)) {
          const span = diffUtcCalendarDays(line.start_date, line.end_date) + 1;
          if (span < 0) {
            return voidableFail(
              payload,
              '(c)(3)',
              `daily_rates[${i}]`,
              `end_date (${line.end_date}) precedes start_date (${line.start_date}) at daily_rates[${i}] (§ 541.6(c)(3)).`,
              'Fix the daily rate date range.'
            );
          }
          qtyDays = span;
        }

        const qtyContainers =
          typeof line.container_count === 'number' &&
          Number.isFinite(line.container_count) &&
          line.container_count > 0
            ? Math.floor(line.container_count)
            : invoiceContainerCount;

        const expectedLine = roundMoney(qtyDays * line.rate_per_day * qtyContainers);
        if (line.line_total !== undefined) {
          if (typeof line.line_total !== 'number' || !Number.isFinite(line.line_total)) {
            return voidableFail(
              payload,
              '(c)(3)',
              `daily_rates[${i}].line_total`,
              `Invalid line_total at daily_rates[${i}] (§ 541.6(c)(3)).`,
              'Provide a valid numeric line_total.'
            );
          }
          if (Math.abs(line.line_total - expectedLine) > 0.02) {
            return voidableFail(
              payload,
              '(c)(3)',
              `daily_rates[${i}].line_total`,
              `Line ${i} total ($${line.line_total.toFixed(2)}) does not match ${qtyDays} day(s) x $${line.rate_per_day.toFixed(2)} x ${qtyContainers} container(s) = $${expectedLine.toFixed(2)} within $0.02 tolerance (§ 541.6(c)(3)).`,
              'Reconcile line item arithmetic to match daily rates, days, and containers.'
            );
          }
        }

        calcTotal += expectedLine;
        weightedDays += qtyDays * qtyContainers;
      }

      calcTotal = roundMoney(calcTotal);

      if (Array.isArray(payload.charged_dates) && payload.charged_dates.length > 0) {
        const expectedContainerDays = payload.charged_dates.length * invoiceContainerCount;
        if (weightedDays !== expectedContainerDays) {
          return voidableFail(
            payload,
            '(c)(3)',
            'daily_rates',
            `Daily rate schedule covers ${weightedDays} container-day(s) but charged_dates x containers equals ${expectedContainerDays} (§ 541.6(c)(3)).`,
            'Ensure itemized daily rate days match the billed charged_dates and container count.'
          );
        }
      }

      if (typeof payload.total_amount_due === 'number' && Number.isFinite(payload.total_amount_due)) {
        if (Math.abs(calcTotal - payload.total_amount_due) > 0.02) {
          return voidableFail(
            payload,
            '(c)(3)',
            'total_amount_due',
            `Calculated daily rate total ($${calcTotal.toFixed(2)}) differs from total_amount_due ($${payload.total_amount_due.toFixed(2)}) by more than $0.02 (§ 541.6(c)(3)).`,
            'Reconcile total_amount_due with itemized daily rates within $0.02.'
          );
        }
      }

      return { status: 'PASS', message: `reconciled_total=${calcTotal.toFixed(2)}, container_days=${weightedDays}` };
    },
  },

  // § 541.6(d) Dispute Information
  {
    ruleId: 'FMC-541-6-D1-CONTACT',
    clause: '46 CFR § 541.6(d)(1)',
    title: 'Dispute Contact Email or Telephone',
    severity: 'VOIDABLE',
    category: 'dispute',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must provide an email address or phone number for dispute inquiries.',
    evaluate: ({ payload }) => {
      const contact = payload.dispute_contact?.trim() ?? '';
      if (contact && (EMAIL_RE.test(contact) || PHONE_RE.test(contact))) {
        return { status: 'PASS' };
      }
      return voidableFail(
        payload,
        '(d)(1)',
        'dispute_contact',
        'Missing or invalid dispute_contact email or telephone number (§ 541.6(d)(1)).',
        'Provide a valid email address or telephone number for dispute questions/requests.'
      );
    },
  },
  {
    ruleId: 'FMC-541-6-D2-URL',
    clause: '46 CFR § 541.6(d)(2)',
    title: 'Public Dispute URL / Supporting Docs Reference',
    severity: 'VOIDABLE',
    category: 'dispute',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Invoice must include a publicly accessible URL, QR code, or watermark reference to supporting fee/dispute documentation.',
    evaluate: ({ payload }) => {
      const url = payload.dispute_url?.trim() ?? '';
      if (url && PUBLIC_REF_RE.test(url)) {
        return { status: 'PASS' };
      }
      return voidableFail(
        payload,
        '(d)(2)',
        'dispute_url',
        'Missing or invalid dispute_url (public URL, qr:, or watermark: reference) (§ 541.6(d)(2)).',
        'Include a publicly accessible URL (http/https), QR code, or watermark reference to supporting documentation.'
      );
    },
  },
  {
    ruleId: 'FMC-541-6-D3-TIMEFRAME',
    clause: '46 CFR § 541.6(d)(3)',
    title: 'Minimum 30-Day Dispute Timeframe',
    severity: 'VOIDABLE',
    category: 'dispute',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description: 'Invoice must allow at least 30 calendar days to request fee mitigation/refund/waiver.',
    evaluate: ({ payload }) => {
      const days = payload.dispute_timeframe_days;
      if (typeof days === 'number' && Number.isFinite(days) && days >= 30) {
        return { status: 'PASS' };
      }
      return voidableFail(
        payload,
        '(d)(3)',
        'dispute_timeframe_days',
        `Dispute timeframe (${days ?? 'missing'} days) is less than the mandatory 30 calendar days (§ 541.6(d)(3) & § 541.8).`,
        'Allow at least 30 calendar days from invoice date to submit a dispute request.'
      );
    },
  },

  // § 541.6(e) Certifications
  {
    ruleId: 'FMC-541-6-E1-CERT-COMPLIANCE',
    clause: '46 CFR § 541.6(e)(1)',
    title: 'FMC Rule Compliance Certification (incl. 46 CFR 545.5)',
    severity: 'VOIDABLE',
    category: 'certification',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Invoice must include certification that charges are consistent with all FMC demurrage/detention rules including 46 CFR § 545.5.',
    evaluate: ({ payload }) => {
      const cert = payload.cert_fmc_compliance;
      const text = payload.cert_fmc_compliance_text;

      if (typeof cert === 'string') {
        if (!cert.trim() || !/545\.5/.test(cert)) {
          return voidableFail(
            payload,
            '(e)(1)',
            'cert_fmc_compliance',
            'Certification text must explicitly reference compliance with FMC rules including 46 CFR 545.5 (§ 541.6(e)(1)).',
            'Include the full § 541.6(e)(1) certification referencing 46 CFR 545.5.'
          );
        }
        return { status: 'PASS' };
      }

      if (cert !== true) {
        return voidableFail(
          payload,
          '(e)(1)',
          'cert_fmc_compliance',
          'Missing mandatory certification that charges comply with FMC rules including 46 CFR 545.5 (§ 541.6(e)(1)).',
          'Include the § 541.6(e)(1) compliance certification referencing 46 CFR 545.5.'
        );
      }

      if (text !== undefined && !/545\.5/.test(text)) {
        return voidableFail(
          payload,
          '(e)(1)',
          'cert_fmc_compliance_text',
          'cert_fmc_compliance_text is missing required reference to 46 CFR 545.5 (§ 541.6(e)(1)).',
          'Reference 46 CFR 545.5 in the § 541.6(e)(1) compliance certification text.'
        );
      }

      return { status: 'PASS' };
    },
  },
  {
    ruleId: 'FMC-541-6-E2-CERT-PERFORMANCE',
    clause: '46 CFR § 541.6(e)(2)',
    title: 'Issuer Performance Did Not Cause Charge Certification',
    severity: 'VOIDABLE',
    category: 'certification',
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Invoice must certify that the billing party’s own performance did not cause or contribute to the underlying charge.',
    evaluate: ({ payload }) => {
      const cert = payload.cert_performance_did_not_cause;
      const valid = cert === true || (typeof cert === 'string' && cert.trim().length > 0);
      if (valid) return { status: 'PASS' };
      return voidableFail(
        payload,
        '(e)(2)',
        'cert_performance_did_not_cause',
        'Missing mandatory certification that issuer performance did not cause or contribute to the charge (§ 541.6(e)(2)).',
        'Include the § 541.6(e)(2) non-causation certification.'
      );
    },
  },

  // § 541.7 30-Calendar-Day Issuance Clock
  {
    ruleId: 'FMC-541-7-ISSUANCE-CLOCK',
    clause: '46 CFR § 541.7',
    title: '30-Calendar-Day Issuance Clock',
    severity: 'VOIDABLE',
    category: 'issuance_clock',
    dependsOn: ['FMC-541-6-B1-INVOICE-DATE'],
    voidableOnFail: true,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'VOCC/MTO must issue within 30 calendar days of last_charge_date; NVOCC pass-through must issue within 30 calendar days of underlying_invoice_received_date.',
    evaluate: ({ payload, asOfDate }) => {
      const clocks = computeFmc541Clocks(payload, asOfDate);
      if (!clocks.issuance_anchor_date) {
        return voidableFail(
          payload,
          '§ 541.7',
          clocks.issuance_anchor_field,
          `Missing or invalid ${clocks.issuance_anchor_field} required to verify the 30-calendar-day issuance clock (§ 541.7).`,
          `Provide ${clocks.issuance_anchor_field} in YYYY-MM-DD format.`
        );
      }
      if (clocks.issuance_days_elapsed === null) {
        return voidableFail(
          payload,
          '§ 541.7',
          'invoice_date',
          'Cannot compute § 541.7 issuance clock without a valid invoice_date.',
          'Provide a valid invoice_date.'
        );
      }
      if (clocks.issuance_days_elapsed < 0) {
        return voidableFail(
          payload,
          '§ 541.7',
          'invoice_date',
          `invoice_date (${payload.invoice_date}) precedes ${clocks.issuance_anchor_field} (${clocks.issuance_anchor_date}) by ${Math.abs(clocks.issuance_days_elapsed)} day(s) (§ 541.7).`,
          'Correct invoice_date or issuance anchor date.'
        );
      }
      if (clocks.issuance_overdue) {
        return voidableFail(
          payload,
          '§ 541.7',
          'invoice_date',
          `Invoice issued ${clocks.issuance_days_elapsed} calendar days after ${clocks.issuance_anchor_field} (${clocks.issuance_anchor_date}), exceeding the 30-day statutory deadline (${clocks.issuance_deadline}) (§ 541.7).`,
          'Request full waiver/cancellation under 46 CFR § 541.5 / § 541.7.'
        );
      }
      return {
        status: 'PASS',
        message: `${clocks.issuance_anchor_field}->invoice_date=${clocks.issuance_days_elapsed}d (<=30d)`,
      };
    },
  },

  // § 541.8 Dispute Resolution Clock Escalation
  {
    ruleId: 'FMC-541-8-DISPUTE-CLOCK',
    clause: '46 CFR § 541.8',
    title: 'Dispute Resolution Response Clock & FMC Charge Complaint',
    severity: 'HIGH',
    category: 'dispute_clock',
    dependsOn: ['FMC-541-6-B1-INVOICE-DATE'],
    voidableOnFail: false,
    exposureKey: FMC541_EXPOSURE_KEY,
    description:
      'Computes § 541.8 request deadline (+30d) and response deadline (+30d from request); flags overdue escalation citing the no-fee FMC Charge Complaint procedure.',
    evaluate: ({ payload, asOfDate }) => {
      const clocks = computeFmc541Clocks(payload, asOfDate);
      if (clocks.overdue_escalation) {
        return {
          status: 'FAIL',
          finding: {
            subsection: '§ 541.8',
            severity: 'HIGH',
            verdict: 'FAIL',
            fieldPath: 'dispute_request_date',
            exposureAmount: invoiceExposure(payload),
            exposureCurrency: payload.currency || 'USD',
            exposureKey: FMC541_EXPOSURE_KEY,
            message: `Billing party response deadline (${clocks.response_deadline}) passed as of ${clocks.as_of_date}. ${clocks.escalation_procedure}`,
            remediation: clocks.escalation_procedure,
          },
          message: `Overdue response escalation (deadline ${clocks.response_deadline})`,
        };
      }
      return {
        status: 'PASS',
        message: `request_deadline=${clocks.request_deadline ?? 'n/a'}, response_deadline=${clocks.response_deadline ?? 'n/a'}`,
      };
    },
  },
];

export const fmc541Pack: PolicyPack<Fmc541Invoice> = {
  id: 'fmc541',
  name: 'FMC 46 CFR Part 541 — Demurrage & Detention Billing',
  version: '2.0.0-ecfr-2026-12',
  authority: 'U.S. Federal Maritime Commission (46 CFR Part 541, post-WSC v. FMC Sept 23, 2025)',
  effectiveDate: '2025-09-23',
  defaultCurrency: 'USD',
  disclaimer: FMC541_DRAFT_DISCLAIMER,
  rules: fmc541Rules,
  postProcess: (ctx, findings, _trace: RuleTraceEntry[]) => {
    const clocks = computeFmc541Clocks(ctx.payload, ctx.asOfDate);
    const dispute_draft = buildFmc541DisputeDraft(ctx.payload, findings, clocks);
    const voidable_count = findings.filter((f) => f.severity === 'VOIDABLE').length;
    return {
      clocks,
      dispute_draft,
      voidable_count,
    };
  },
};
