// UCP 600 / ISBP 821 Cross-Document N-File Letter of Credit Policy Pack.
// Supports MT700 <-> BoL / AWB <-> Commercial Invoice <-> Packing List <-> Insurance <-> Origin.

import type { PolicyFinding, PolicyPack, PolicyRule, RuleTraceEntry } from '../ir';

export const UCP600_EXPOSURE_KEY = 'ucp600:lc-draw' as const;

export interface Ucp600Mt700 {
  lc_number: string;
  issue_date?: string;
  expiry_date: string;
  currency: string;
  amount: number;
  about_amount?: boolean;
  tolerance_pct?: number; // e.g., 10 for +/- 10%
  latest_shipment_date?: string;
  presentation_period_days?: number; // defaults to 21 per Art. 14(c)
  port_of_loading?: string;
  port_of_discharge?: string;
  airport_of_departure?: string;
  airport_of_destination?: string;
  applicant_name?: string;
  applicant_country?: string;
  beneficiary_name?: string;
  beneficiary_country?: string;
  goods_description?: string;
  quantity?: number;
  quantity_exact?: boolean;
  incoterm?: string; // e.g., 'CIF', 'CIP', 'FOB'
  allow_charter_party?: boolean;
  allow_on_deck?: boolean;
  insurance_required?: boolean;
  insurance_min_pct?: number; // defaults to 110 per Art. 28(f)(ii)
}

export interface Ucp600CommercialInvoice {
  invoice_number?: string;
  issuer_name?: string;
  billed_to?: string;
  billed_to_country?: string;
  issuer_country?: string;
  issue_date?: string;
  currency?: string;
  amount?: number;
  goods_description?: string;
  quantity?: number;
  gross_weight_kg?: number;
  lc_reference?: string;
}

export interface Ucp600BillOfLading {
  bl_number?: string;
  carrier_name?: string;
  issuer_name?: string;
  issue_date?: string;
  on_board_date?: string;
  shipped_on_board?: boolean;
  clean?: boolean; // false indicates claused / defective packaging
  charter_party?: boolean;
  on_deck?: boolean;
  port_of_loading?: string;
  port_of_discharge?: string;
  consignee_country?: string;
  shipper_country?: string;
  goods_description?: string;
  gross_weight_kg?: number;
  quantity?: number;
  lc_reference?: string;
}

export interface Ucp600AirWaybill {
  awb_number?: string;
  carrier_name?: string;
  issuer_name?: string;
  issue_date?: string;
  dispatch_date?: string;
  airport_of_departure?: string;
  airport_of_destination?: string;
  original_for_shipper?: boolean;
  goods_description?: string;
  gross_weight_kg?: number;
  consignee_country?: string;
  shipper_country?: string;
}

export interface Ucp600PackingList {
  issuer_name?: string;
  issue_date?: string;
  goods_description?: string;
  quantity?: number;
  gross_weight_kg?: number;
  net_weight_kg?: number;
  applicant_country?: string;
  beneficiary_country?: string;
}

export interface Ucp600Insurance {
  issuer_name?: string;
  issue_date?: string;
  effective_date?: string;
  currency?: string;
  insured_amount?: number;
  goods_description?: string;
}

export interface Ucp600CertificateOfOrigin {
  issuer_name?: string;
  issue_date?: string;
  origin_country?: string;
  goods_description?: string;
  consignee_country?: string;
  gross_weight_kg?: number;
}

export interface Ucp600Packet {
  presentation_date: string;
  examination_date?: string;
  refusal_notice_date?: string;
  bank_holidays?: string[];
  mt700: Ucp600Mt700;
  commercial_invoice?: Ucp600CommercialInvoice;
  bill_of_lading?: Ucp600BillOfLading;
  air_waybill?: Ucp600AirWaybill;
  packing_list?: Ucp600PackingList;
  insurance?: Ucp600Insurance;
  certificate_of_origin?: Ucp600CertificateOfOrigin;
}

export interface Ucp600DocumentNode {
  id: string;
  label: string;
  present: boolean;
  issue_date: string | null;
  issuer_name: string | null;
}

export interface Ucp600DiscrepancyEdge {
  from: string;
  to: string;
  ruleId: string;
  clause: string;
  severity: string;
  field: string;
  summary: string;
}

export interface Ucp600DiscrepancyGraph {
  nodes: Ucp600DocumentNode[];
  edges: Ucp600DiscrepancyEdge[];
}

export interface Ucp600AmendmentPatch {
  ruleId: string;
  clause: string;
  target_doc: string;
  field_path: string;
  current_value: unknown;
  suggested_value: string;
  rationale: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidUtcDate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string' || !ISO_DATE_RE.test(dateStr)) return false;
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseMs(dateStr: string): number {
  return Date.UTC(
    Number(dateStr.slice(0, 4)),
    Number(dateStr.slice(5, 7)) - 1,
    Number(dateStr.slice(8, 10))
  );
}

function formatDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function diffCalendarDays(fromDate: string, toDate: string): number {
  return Math.round((parseMs(toDate) - parseMs(fromDate)) / 86_400_000);
}

function isBankingDay(dateStr: string, holidays: Set<string>): boolean {
  const dow = new Date(parseMs(dateStr)).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !holidays.has(dateStr);
}

function countBankingDaysAfter(fromDate: string, toDate: string, holidays: Set<string>): number {
  if (toDate <= fromDate) return 0;
  let count = 0;
  let cur = parseMs(fromDate) + 86_400_000;
  const end = parseMs(toDate);
  while (cur <= end) {
    if (isBankingDay(formatDate(cur), holidays)) count++;
    cur += 86_400_000;
  }
  return count;
}

function addBankingDays(fromDate: string, n: number, holidays: Set<string>): string {
  let added = 0;
  let cur = parseMs(fromDate);
  while (added < n) {
    cur += 86_400_000;
    if (isBankingDay(formatDate(cur), holidays)) added++;
  }
  return formatDate(cur);
}

function nextBankingDayOnOrAfter(dateStr: string, holidays: Set<string>): string {
  let cur = parseMs(dateStr);
  while (!isBankingDay(formatDate(cur), holidays)) {
    cur += 86_400_000;
  }
  return formatDate(cur);
}

function norm(s?: string): string {
  return (s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function tokensOverlap(a: string, b: string): boolean {
  const ta = new Set(norm(a).split(/[^A-Z0-9]+/).filter((t) => t.length > 2));
  const tb = norm(b).split(/[^A-Z0-9]+/).filter((t) => t.length > 2);
  if (ta.size === 0 || tb.length === 0) return norm(a) === norm(b);
  let hits = 0;
  for (const tok of tb) {
    if (ta.has(tok)) hits++;
  }
  return hits > 0;
}

function drawExposure(packet: Ucp600Packet): number {
  const invAmt = packet.commercial_invoice?.amount;
  if (typeof invAmt === 'number' && Number.isFinite(invAmt) && invAmt > 0) {
    return Math.round(invAmt * 100) / 100;
  }
  const lcAmt = packet.mt700.amount;
  return typeof lcAmt === 'number' && Number.isFinite(lcAmt) && lcAmt > 0
    ? Math.round(lcAmt * 100) / 100
    : 0;
}

function makeFinding(
  packet: Ucp600Packet,
  fieldPath: string,
  message: string,
  remediation: string,
  metadata: {
    from: string;
    to: string;
    field: string;
    current_value?: unknown;
    suggested_value?: string;
  },
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' = 'CRITICAL'
) {
  return {
    severity,
    verdict: 'FAIL' as const,
    fieldPath,
    exposureAmount: drawExposure(packet),
    exposureCurrency: packet.mt700.currency || 'USD',
    exposureKey: UCP600_EXPOSURE_KEY,
    message,
    remediation,
    metadata,
  };
}

function shipmentDateOf(packet: Ucp600Packet): string | null {
  const blDate = packet.bill_of_lading?.on_board_date ?? packet.bill_of_lading?.issue_date;
  if (isValidUtcDate(blDate)) return blDate;
  const awbDate = packet.air_waybill?.dispatch_date ?? packet.air_waybill?.issue_date;
  if (isValidUtcDate(awbDate)) return awbDate;
  return null;
}

const ucp600Rules: PolicyRule<Ucp600Packet>[] = [
  // Art. 14(b) 5-banking-day examination window
  {
    ruleId: 'UCP600-ART-14B',
    clause: 'UCP 600 Art. 14(b)',
    title: '5-Banking-Day Examination Period',
    severity: 'HIGH',
    category: 'examination',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Issuing/confirming bank has a maximum of 5 banking days following presentation to determine compliance.',
    evaluate: ({ payload, asOfDate }) => {
      if (!isValidUtcDate(payload.presentation_date)) {
        return { status: 'SKIPPED', message: 'Invalid presentation_date.' };
      }
      const holidays = new Set(payload.bank_holidays ?? []);
      const examDate = isValidUtcDate(payload.examination_date) ? payload.examination_date : asOfDate;
      const bdays = countBankingDaysAfter(payload.presentation_date, examDate, holidays);
      const deadline = addBankingDays(payload.presentation_date, 5, holidays);
      if (payload.examination_date && bdays > 5) {
        return {
          status: 'FAIL',
          finding: makeFinding(
            payload,
            'examination_date',
            `Examination completed ${bdays} banking days after presentation (${payload.presentation_date}), exceeding the Art. 14(b) 5-banking-day limit (deadline ${deadline}).`,
            `Complete examination on or before ${deadline}.`,
            { from: 'mt700', to: 'commercial_invoice', field: 'examination_date', current_value: examDate, suggested_value: `<= ${deadline}` },
            'HIGH'
          ),
        };
      }
      return { status: 'PASS', message: `banking_days=${bdays}, deadline=${deadline}` };
    },
  },

  // Art. 14(c) 21-day presentation after shipment
  {
    ruleId: 'UCP600-ART-14C',
    clause: 'UCP 600 Art. 14(c)',
    title: '21-Day Presentation Window After Shipment',
    severity: 'CRITICAL',
    category: 'timing',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Original transport document presentation must occur within 21 calendar days after shipment (or LC-stipulated period).',
    evaluate: ({ payload }) => {
      const shipDate = shipmentDateOf(payload);
      if (!shipDate || !isValidUtcDate(payload.presentation_date)) {
        return { status: 'SKIPPED', message: 'Missing shipment or presentation date.' };
      }
      const limitDays = payload.mt700.presentation_period_days ?? 21;
      const elapsed = diffCalendarDays(shipDate, payload.presentation_date);
      if (elapsed > limitDays) {
        const transportNode = payload.bill_of_lading ? 'bill_of_lading' : 'air_waybill';
        return {
          status: 'FAIL',
          finding: makeFinding(
            payload,
            'presentation_date',
            `Presentation (${payload.presentation_date}) is ${elapsed} calendar days after shipment (${shipDate}), exceeding the ${limitDays}-day Art. 14(c) limit.`,
            `Present documents within ${limitDays} days of shipment or obtain beneficiary/applicant amendment.`,
            { from: 'mt700', to: transportNode, field: 'presentation_date', current_value: payload.presentation_date, suggested_value: `<= ${limitDays}d from ${shipDate}` }
          ),
        };
      }
      return { status: 'PASS', message: `elapsed=${elapsed}d, limit=${limitDays}d` };
    },
  },

  // Art. 14(d) Cross-document consistency
  {
    ruleId: 'UCP600-ART-14D',
    clause: 'UCP 600 Art. 14(d)',
    title: 'Cross-Document Data Consistency',
    severity: 'CRITICAL',
    category: 'consistency',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Data across presented documents must not conflict with each other or with the credit.',
    evaluate: ({ payload }) => {
      const list: Array<ReturnType<typeof makeFinding>> = [];
      const lc = payload.mt700;
      const inv = payload.commercial_invoice;
      const bl = payload.bill_of_lading;
      const pl = payload.packing_list;
      const co = payload.certificate_of_origin;

      // Cross-check gross weight between BoL / Packing List / Invoice / Origin
      if (bl?.gross_weight_kg !== undefined && pl?.gross_weight_kg !== undefined) {
        if (Math.abs(bl.gross_weight_kg - pl.gross_weight_kg) > 0.01) {
          list.push(
            makeFinding(
              payload,
              'packing_list.gross_weight_kg',
              `Gross weight conflict: BoL (${bl.gross_weight_kg} kg) vs Packing List (${pl.gross_weight_kg} kg).`,
              'Reconcile gross weight across Packing List and Bill of Lading.',
              { from: 'bill_of_lading', to: 'packing_list', field: 'gross_weight_kg', current_value: pl.gross_weight_kg, suggested_value: String(bl.gross_weight_kg) }
            )
          );
        }
      }
      if (inv?.gross_weight_kg !== undefined && pl?.gross_weight_kg !== undefined) {
        if (Math.abs(inv.gross_weight_kg - pl.gross_weight_kg) > 0.01) {
          list.push(
            makeFinding(
              payload,
              'commercial_invoice.gross_weight_kg',
              `Gross weight conflict: Invoice (${inv.gross_weight_kg} kg) vs Packing List (${pl.gross_weight_kg} kg).`,
              'Align gross weight across Commercial Invoice and Packing List.',
              { from: 'commercial_invoice', to: 'packing_list', field: 'gross_weight_kg', current_value: inv.gross_weight_kg, suggested_value: String(pl.gross_weight_kg) }
            )
          );
        }
      }
      if (co?.gross_weight_kg !== undefined && bl?.gross_weight_kg !== undefined) {
        if (Math.abs(co.gross_weight_kg - bl.gross_weight_kg) > 0.01) {
          list.push(
            makeFinding(
              payload,
              'certificate_of_origin.gross_weight_kg',
              `Gross weight conflict: Certificate of Origin (${co.gross_weight_kg} kg) vs BoL (${bl.gross_weight_kg} kg).`,
              'Align gross weight on Certificate of Origin with Bill of Lading.',
              { from: 'bill_of_lading', to: 'certificate_of_origin', field: 'gross_weight_kg', current_value: co.gross_weight_kg, suggested_value: String(bl.gross_weight_kg) }
            )
          );
        }
      }

      // Cross-check quantity between Invoice / Packing List / BoL
      if (inv?.quantity !== undefined && pl?.quantity !== undefined && inv.quantity !== pl.quantity) {
        list.push(
          makeFinding(
            payload,
            'packing_list.quantity',
            `Quantity conflict: Invoice (${inv.quantity}) vs Packing List (${pl.quantity}).`,
            'Reconcile quantities across Commercial Invoice and Packing List.',
            { from: 'commercial_invoice', to: 'packing_list', field: 'quantity', current_value: pl.quantity, suggested_value: String(inv.quantity) }
          )
        );
      }

      // Cross-check LC reference on invoice / BoL
      if (inv?.lc_reference && norm(inv.lc_reference) !== norm(lc.lc_number)) {
        list.push(
          makeFinding(
            payload,
            'commercial_invoice.lc_reference',
            `Invoice LC reference "${inv.lc_reference}" conflicts with MT700 "${lc.lc_number}".`,
            `Correct invoice LC reference to "${lc.lc_number}".`,
            { from: 'mt700', to: 'commercial_invoice', field: 'lc_reference', current_value: inv.lc_reference, suggested_value: lc.lc_number }
          )
        );
      }
      if (bl?.lc_reference && norm(bl.lc_reference) !== norm(lc.lc_number)) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.lc_reference',
            `BoL LC reference "${bl.lc_reference}" conflicts with MT700 "${lc.lc_number}".`,
            `Correct BoL LC reference to "${lc.lc_number}".`,
            { from: 'mt700', to: 'bill_of_lading', field: 'lc_reference', current_value: bl.lc_reference, suggested_value: lc.lc_number }
          )
        );
      }

      // Cross-check general goods description alignment on Packing List / BoL / Origin
      if (lc.goods_description) {
        const descPairs: Array<[string, string | undefined]> = [
          ['bill_of_lading', bl?.goods_description],
          ['packing_list', pl?.goods_description],
          ['insurance', payload.insurance?.goods_description],
          ['certificate_of_origin', co?.goods_description],
        ];
        for (const [docId, desc] of descPairs) {
          if (desc && !tokensOverlap(lc.goods_description, desc)) {
            list.push(
              makeFinding(
                payload,
                `${docId}.goods_description`,
                `${docId} goods description ("${desc}") conflicts with MT700 ("${lc.goods_description}").`,
                `Align ${docId} goods description in general terms not conflicting with MT700.`,
                { from: 'mt700', to: docId, field: 'goods_description', current_value: desc, suggested_value: lc.goods_description },
                'HIGH'
              )
            );
          }
        }
      }

      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 14(i) Document issuer & date consistency
  {
    ruleId: 'UCP600-ART-14I',
    clause: 'UCP 600 Art. 14(i)',
    title: 'Document Dating Consistency',
    severity: 'HIGH',
    category: 'consistency',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Presented documents may not be dated later than the presentation date.',
    evaluate: ({ payload }) => {
      if (!isValidUtcDate(payload.presentation_date)) {
        return { status: 'SKIPPED', message: 'No valid presentation_date.' };
      }
      const list: Array<ReturnType<typeof makeFinding>> = [];
      const docs: Array<[string, string | undefined]> = [
        ['commercial_invoice', payload.commercial_invoice?.issue_date],
        ['bill_of_lading', payload.bill_of_lading?.issue_date],
        ['air_waybill', payload.air_waybill?.issue_date],
        ['packing_list', payload.packing_list?.issue_date],
        ['insurance', payload.insurance?.issue_date],
        ['certificate_of_origin', payload.certificate_of_origin?.issue_date],
      ];
      for (const [docId, d] of docs) {
        if (isValidUtcDate(d) && d > payload.presentation_date) {
          list.push(
            makeFinding(
              payload,
              `${docId}.issue_date`,
              `${docId} issue date (${d}) is later than presentation_date (${payload.presentation_date}) (Art. 14(i)).`,
              `Re-issue or correct ${docId} date to be on or before ${payload.presentation_date}.`,
              { from: 'mt700', to: docId, field: 'issue_date', current_value: d, suggested_value: `<= ${payload.presentation_date}` },
              'HIGH'
            )
          );
        }
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 14(j) Address / country consistency
  {
    ruleId: 'UCP600-ART-14J',
    clause: 'UCP 600 Art. 14(j)',
    title: 'Address Country Consistency',
    severity: 'HIGH',
    category: 'consistency',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Addresses of applicant and beneficiary need not be identical but must be within the same country stated in the credit.',
    evaluate: ({ payload }) => {
      const list: Array<ReturnType<typeof makeFinding>> = [];
      const lc = payload.mt700;
      const applicantChecks: Array<[string, string | undefined]> = [
        ['commercial_invoice', payload.commercial_invoice?.billed_to_country],
        ['bill_of_lading', payload.bill_of_lading?.consignee_country],
        ['air_waybill', payload.air_waybill?.consignee_country],
        ['packing_list', payload.packing_list?.applicant_country],
        ['certificate_of_origin', payload.certificate_of_origin?.consignee_country],
      ];
      if (lc.applicant_country) {
        for (const [docId, c] of applicantChecks) {
          if (c && norm(c) !== norm(lc.applicant_country)) {
            list.push(
              makeFinding(
                payload,
                `${docId}.country`,
                `${docId} applicant/consignee country (${c}) differs from MT700 (${lc.applicant_country}) (Art. 14(j)).`,
                `Ensure applicant/consignee country matches ${lc.applicant_country}.`,
                { from: 'mt700', to: docId, field: 'applicant_country', current_value: c, suggested_value: lc.applicant_country },
                'HIGH'
              )
            );
          }
        }
      }
      if (lc.beneficiary_country) {
        const benChecks: Array<[string, string | undefined]> = [
          ['commercial_invoice', payload.commercial_invoice?.issuer_country],
          ['bill_of_lading', payload.bill_of_lading?.shipper_country],
          ['packing_list', payload.packing_list?.beneficiary_country],
        ];
        for (const [docId, c] of benChecks) {
          if (c && norm(c) !== norm(lc.beneficiary_country)) {
            list.push(
              makeFinding(
                payload,
                `${docId}.issuer_country`,
                `${docId} beneficiary/shipper country (${c}) differs from MT700 (${lc.beneficiary_country}) (Art. 14(j)).`,
                `Ensure beneficiary/shipper country matches ${lc.beneficiary_country}.`,
                { from: 'mt700', to: docId, field: 'beneficiary_country', current_value: c, suggested_value: lc.beneficiary_country },
                'HIGH'
              )
            );
          }
        }
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 16 Discrepancy refusal notice deadline
  {
    ruleId: 'UCP600-ART-16',
    clause: 'UCP 600 Art. 16(d)',
    title: 'Discrepancy Notice Deadline',
    severity: 'HIGH',
    category: 'notice',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'A notice of refusal must be given no later than close of the 5th banking day following presentation.',
    evaluate: ({ payload }) => {
      if (!isValidUtcDate(payload.refusal_notice_date) || !isValidUtcDate(payload.presentation_date)) {
        return { status: 'SKIPPED', message: 'No refusal notice date supplied.' };
      }
      const holidays = new Set(payload.bank_holidays ?? []);
      const bdays = countBankingDaysAfter(payload.presentation_date, payload.refusal_notice_date, holidays);
      const deadline = addBankingDays(payload.presentation_date, 5, holidays);
      if (bdays > 5) {
        return {
          status: 'FAIL',
          finding: makeFinding(
            payload,
            'refusal_notice_date',
            `Refusal notice sent ${bdays} banking days after presentation (deadline ${deadline}). Under Art. 16(f), bank is precluded from claiming discrepancy.`,
            `Issue Art. 16 notice no later than ${deadline}.`,
            { from: 'mt700', to: 'commercial_invoice', field: 'refusal_notice_date', current_value: payload.refusal_notice_date, suggested_value: `<= ${deadline}` },
            'HIGH'
          ),
        };
      }
      return { status: 'PASS', message: `refusal_banking_days=${bdays}` };
    },
  },

  // Art. 18 Commercial invoice
  {
    ruleId: 'UCP600-ART-18',
    clause: 'UCP 600 Art. 18',
    title: 'Commercial Invoice Currency, Parties & Description',
    severity: 'CRITICAL',
    category: 'invoice',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Commercial invoice must match LC currency, correspond with goods description, and be issued by beneficiary to applicant.',
    evaluate: ({ payload }) => {
      const inv = payload.commercial_invoice;
      if (!inv) {
        return {
          status: 'FAIL',
          finding: makeFinding(
            payload,
            'commercial_invoice',
            'Commercial Invoice is missing from presentation packet (Art. 18).',
            'Include signed/conforming Commercial Invoice.',
            { from: 'mt700', to: 'commercial_invoice', field: 'document', current_value: 'missing', suggested_value: 'present' }
          ),
        };
      }
      const list: Array<ReturnType<typeof makeFinding>> = [];
      const lc = payload.mt700;
      if (inv.currency && norm(inv.currency) !== norm(lc.currency)) {
        list.push(
          makeFinding(
            payload,
            'commercial_invoice.currency',
            `Invoice currency (${inv.currency}) does not match LC currency (${lc.currency}) (Art. 18(a)(iii)).`,
            `Issue invoice in ${lc.currency}.`,
            { from: 'mt700', to: 'commercial_invoice', field: 'currency', current_value: inv.currency, suggested_value: lc.currency }
          )
        );
      }
      if (lc.goods_description && inv.goods_description && !tokensOverlap(lc.goods_description, inv.goods_description)) {
        list.push(
          makeFinding(
            payload,
            'commercial_invoice.goods_description',
            `Invoice goods description ("${inv.goods_description}") does not correspond with LC ("${lc.goods_description}") (Art. 18(c)).`,
            `Revise invoice description to correspond with "${lc.goods_description}".`,
            { from: 'mt700', to: 'commercial_invoice', field: 'goods_description', current_value: inv.goods_description, suggested_value: lc.goods_description }
          )
        );
      }
      if (lc.beneficiary_name && inv.issuer_name && norm(inv.issuer_name) !== norm(lc.beneficiary_name)) {
        list.push(
          makeFinding(
            payload,
            'commercial_invoice.issuer_name',
            `Invoice issuer ("${inv.issuer_name}") differs from LC beneficiary ("${lc.beneficiary_name}") (Art. 18(a)(i)).`,
            `Re-issue invoice in name of beneficiary "${lc.beneficiary_name}".`,
            { from: 'mt700', to: 'commercial_invoice', field: 'issuer_name', current_value: inv.issuer_name, suggested_value: lc.beneficiary_name }
          )
        );
      }
      if (lc.applicant_name && inv.billed_to && norm(inv.billed_to) !== norm(lc.applicant_name)) {
        list.push(
          makeFinding(
            payload,
            'commercial_invoice.billed_to',
            `Invoice billed_to ("${inv.billed_to}") differs from LC applicant ("${lc.applicant_name}") (Art. 18(a)(ii)).`,
            `Address invoice to applicant "${lc.applicant_name}".`,
            { from: 'mt700', to: 'commercial_invoice', field: 'billed_to', current_value: inv.billed_to, suggested_value: lc.applicant_name }
          )
        );
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 20 Bill of Lading
  {
    ruleId: 'UCP600-ART-20',
    clause: 'UCP 600 Art. 20',
    title: 'Ocean Bill of Lading Ports, On-Board & Clean Clause',
    severity: 'CRITICAL',
    category: 'transport',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Bill of Lading must match LC ports, carry shipped-on-board notation/date <= latest shipment, and be clean.',
    evaluate: ({ payload }) => {
      const bl = payload.bill_of_lading;
      if (!bl) return { status: 'SKIPPED', message: 'No ocean Bill of Lading present.' };
      const lc = payload.mt700;
      const list: Array<ReturnType<typeof makeFinding>> = [];

      if (lc.port_of_loading && bl.port_of_loading && norm(bl.port_of_loading) !== norm(lc.port_of_loading)) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.port_of_loading',
            `Port of loading mismatch: LC "${lc.port_of_loading}" vs BoL "${bl.port_of_loading}" (Art. 20(a)(iii)).`,
            `Amend LC or correct BoL port of loading to "${lc.port_of_loading}".`,
            { from: 'mt700', to: 'bill_of_lading', field: 'port_of_loading', current_value: bl.port_of_loading, suggested_value: lc.port_of_loading }
          )
        );
      }
      if (lc.port_of_discharge && bl.port_of_discharge && norm(bl.port_of_discharge) !== norm(lc.port_of_discharge)) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.port_of_discharge',
            `Port of discharge mismatch: LC "${lc.port_of_discharge}" vs BoL "${bl.port_of_discharge}" (Art. 20(a)(iii)).`,
            `Amend LC or correct BoL port of discharge to "${lc.port_of_discharge}".`,
            { from: 'mt700', to: 'bill_of_lading', field: 'port_of_discharge', current_value: bl.port_of_discharge, suggested_value: lc.port_of_discharge }
          )
        );
      }
      if (bl.shipped_on_board === false) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.shipped_on_board',
            'Bill of Lading lacks shipped-on-board notation (Art. 20(a)(ii)).',
            'Obtain dated shipped-on-board endorsement from carrier/agent.',
            { from: 'mt700', to: 'bill_of_lading', field: 'shipped_on_board', current_value: false, suggested_value: 'true' }
          )
        );
      }
      if (bl.clean === false) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.clean',
            'Bill of Lading is claused/unclean (Art. 27 clean transport document rule).',
            'Resolve cargo/packaging defect or obtain applicant waiver.',
            { from: 'mt700', to: 'bill_of_lading', field: 'clean', current_value: false, suggested_value: 'true' }
          )
        );
      }
      const onBoard = bl.on_board_date ?? bl.issue_date;
      if (isValidUtcDate(lc.latest_shipment_date) && isValidUtcDate(onBoard) && onBoard > lc.latest_shipment_date) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.on_board_date',
            `On-board date (${onBoard}) exceeds LC latest shipment date (${lc.latest_shipment_date}).`,
            `Request LC amendment extending latest shipment date to at least ${onBoard}.`,
            { from: 'mt700', to: 'bill_of_lading', field: 'on_board_date', current_value: onBoard, suggested_value: `<= ${lc.latest_shipment_date}` }
          )
        );
      }

      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 26 On deck / charter party / non-negotiable
  {
    ruleId: 'UCP600-ART-26',
    clause: 'UCP 600 Art. 26',
    title: 'On-Deck & Charter Party Restrictions',
    severity: 'CRITICAL',
    category: 'transport',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Transport documents must not indicate goods are/will be loaded on deck or subject to a charter party unless permitted by the LC.',
    evaluate: ({ payload }) => {
      const bl = payload.bill_of_lading;
      if (!bl) return { status: 'SKIPPED', message: 'No Bill of Lading present.' };
      const list: Array<ReturnType<typeof makeFinding>> = [];
      if (bl.charter_party === true && payload.mt700.allow_charter_party !== true) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.charter_party',
            'Charter party Bill of Lading presented without LC authorization (Art. 20/22).',
            'Present liner BoL or amend LC to authorize charter party BoL.',
            { from: 'mt700', to: 'bill_of_lading', field: 'charter_party', current_value: true, suggested_value: 'false (or LC allows)' }
          )
        );
      }
      if (bl.on_deck === true && payload.mt700.allow_on_deck !== true) {
        list.push(
          makeFinding(
            payload,
            'bill_of_lading.on_deck',
            'Bill of Lading indicates goods loaded on deck without LC authorization (Art. 26(a)).',
            'Provide under-deck BoL or obtain LC amendment permitting on-deck stowage.',
            { from: 'mt700', to: 'bill_of_lading', field: 'on_deck', current_value: true, suggested_value: 'false' }
          )
        );
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 27 Air transport document (if applicable)
  {
    ruleId: 'UCP600-ART-27',
    clause: 'UCP 600 Art. 27',
    title: 'Air Transport Document (AWB)',
    severity: 'CRITICAL',
    category: 'transport',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Air waybill must show carrier name, matching airports, and original-for-shipper copy.',
    evaluate: ({ payload }) => {
      const awb = payload.air_waybill;
      if (!awb) return { status: 'SKIPPED', message: 'No air waybill present.' };
      const lc = payload.mt700;
      const list: Array<ReturnType<typeof makeFinding>> = [];
      if (!awb.carrier_name?.trim()) {
        list.push(
          makeFinding(
            payload,
            'air_waybill.carrier_name',
            'Air waybill missing carrier name (Art. 23(a)(i)).',
            'Identify the carrier on the AWB.',
            { from: 'mt700', to: 'air_waybill', field: 'carrier_name', current_value: 'missing', suggested_value: 'carrier name' }
          )
        );
      }
      if (lc.airport_of_departure && awb.airport_of_departure && norm(awb.airport_of_departure) !== norm(lc.airport_of_departure)) {
        list.push(
          makeFinding(
            payload,
            'air_waybill.airport_of_departure',
            `AWB airport of departure (${awb.airport_of_departure}) mismatches LC (${lc.airport_of_departure}).`,
            `Correct airport of departure to ${lc.airport_of_departure}.`,
            { from: 'mt700', to: 'air_waybill', field: 'airport_of_departure', current_value: awb.airport_of_departure, suggested_value: lc.airport_of_departure }
          )
        );
      }
      if (lc.airport_of_destination && awb.airport_of_destination && norm(awb.airport_of_destination) !== norm(lc.airport_of_destination)) {
        list.push(
          makeFinding(
            payload,
            'air_waybill.airport_of_destination',
            `AWB airport of destination (${awb.airport_of_destination}) mismatches LC (${lc.airport_of_destination}).`,
            `Correct airport of destination to ${lc.airport_of_destination}.`,
            { from: 'mt700', to: 'air_waybill', field: 'airport_of_destination', current_value: awb.airport_of_destination, suggested_value: lc.airport_of_destination }
          )
        );
      }
      if (awb.original_for_shipper === false) {
        list.push(
          makeFinding(
            payload,
            'air_waybill.original_for_shipper',
            'AWB is not the original for consignor/shipper copy (Art. 23(a)(v)).',
            'Submit Original 3 (for Shipper) of the AWB.',
            { from: 'mt700', to: 'air_waybill', field: 'original_for_shipper', current_value: false, suggested_value: 'true' }
          )
        );
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 28 Insurance coverage >= 110% CIF/CIP + currency match
  {
    ruleId: 'UCP600-ART-28',
    clause: 'UCP 600 Art. 28',
    title: 'Insurance Coverage (>= 110% CIF/CIP) & Currency',
    severity: 'CRITICAL',
    category: 'insurance',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Insurance document must be in LC currency, cover >= 110% of CIF/CIP (or invoice amount), and take effect on or before shipment.',
    evaluate: ({ payload }) => {
      const lc = payload.mt700;
      const ins = payload.insurance;
      const incoterm = norm(lc.incoterm);
      const mustInsure = lc.insurance_required === true || incoterm === 'CIF' || incoterm === 'CIP';
      if (!ins) {
        if (!mustInsure) return { status: 'SKIPPED', message: 'Insurance not required.' };
        return {
          status: 'FAIL',
          finding: makeFinding(
            payload,
            'insurance',
            `Insurance document missing for ${incoterm || 'LC-required'} presentation (Art. 28).`,
            'Present insurance policy/certificate covering at least 110% of CIF/CIP value.',
            { from: 'mt700', to: 'insurance', field: 'document', current_value: 'missing', suggested_value: 'present' }
          ),
        };
      }
      const list: Array<ReturnType<typeof makeFinding>> = [];
      if (ins.currency && norm(ins.currency) !== norm(lc.currency)) {
        list.push(
          makeFinding(
            payload,
            'insurance.currency',
            `Insurance currency (${ins.currency}) differs from LC currency (${lc.currency}) (Art. 28(f)(i)).`,
            `Issue insurance document in ${lc.currency}.`,
            { from: 'mt700', to: 'insurance', field: 'currency', current_value: ins.currency, suggested_value: lc.currency }
          )
        );
      }
      const minPct = lc.insurance_min_pct ?? 110;
      const baseValue = payload.commercial_invoice?.amount ?? lc.amount;
      const minInsured = Math.round(baseValue * (minPct / 100) * 100) / 100;
      if (ins.insured_amount === undefined || ins.insured_amount + 0.02 < minInsured) {
        list.push(
          makeFinding(
            payload,
            'insurance.insured_amount',
            `Insured amount (${ins.insured_amount ?? 'missing'}) is below ${minPct}% minimum (${minInsured.toFixed(2)} ${lc.currency}) (Art. 28(f)(ii)).`,
            `Endorse insurance coverage to at least ${minInsured.toFixed(2)} ${lc.currency}.`,
            { from: 'commercial_invoice', to: 'insurance', field: 'insured_amount', current_value: ins.insured_amount, suggested_value: `>= ${minInsured.toFixed(2)}` }
          )
        );
      }
      const shipDate = shipmentDateOf(payload);
      const effDate = ins.effective_date ?? ins.issue_date;
      if (shipDate && isValidUtcDate(effDate) && effDate > shipDate) {
        list.push(
          makeFinding(
            payload,
            'insurance.effective_date',
            `Insurance effective/issue date (${effDate}) is after shipment date (${shipDate}) (Art. 28(e)).`,
            `Provide insurance effective on or before ${shipDate}.`,
            { from: 'bill_of_lading', to: 'insurance', field: 'effective_date', current_value: effDate, suggested_value: `<= ${shipDate}` }
          )
        );
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },

  // Art. 29 Expiry extension on closed bank day
  {
    ruleId: 'UCP600-ART-29',
    clause: 'UCP 600 Art. 29(a)',
    title: 'LC Expiry Extension on Closed Bank Day',
    severity: 'CRITICAL',
    category: 'timing',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'If LC expiry falls on a day the bank is closed (weekend/holiday), expiry extends to the first following banking day.',
    evaluate: ({ payload }) => {
      if (!isValidUtcDate(payload.mt700.expiry_date) || !isValidUtcDate(payload.presentation_date)) {
        return { status: 'SKIPPED', message: 'Invalid expiry or presentation date.' };
      }
      const holidays = new Set(payload.bank_holidays ?? []);
      const effectiveExpiry = nextBankingDayOnOrAfter(payload.mt700.expiry_date, holidays);
      if (payload.presentation_date > effectiveExpiry) {
        return {
          status: 'FAIL',
          finding: makeFinding(
            payload,
            'presentation_date',
            `Presentation date (${payload.presentation_date}) is after effective LC expiry (${effectiveExpiry}${effectiveExpiry !== payload.mt700.expiry_date ? `, extended from closed bank day ${payload.mt700.expiry_date}` : ''}) (Art. 29(a)).`,
            `Obtain LC amendment extending expiry date to at least ${payload.presentation_date}.`,
            { from: 'mt700', to: 'commercial_invoice', field: 'expiry_date', current_value: payload.presentation_date, suggested_value: `<= ${effectiveExpiry}` }
          ),
        };
      }
      return { status: 'PASS', message: `effective_expiry=${effectiveExpiry}` };
    },
  },

  // Art. 30 Amount and quantity tolerances
  {
    ruleId: 'UCP600-ART-30',
    clause: 'UCP 600 Art. 30',
    title: 'Amount & Quantity Tolerances',
    severity: 'CRITICAL',
    category: 'amount',
    exposureKey: UCP600_EXPOSURE_KEY,
    description: 'Evaluates "about" (+/-10%), explicit LC tolerance, and Art. 30(b) +/-5% quantity tolerance when not exact.',
    evaluate: ({ payload }) => {
      const lc = payload.mt700;
      const inv = payload.commercial_invoice;
      if (!inv || inv.amount === undefined) return { status: 'SKIPPED', message: 'No invoice amount.' };
      const list: Array<ReturnType<typeof makeFinding>> = [];
      const amtTolPct = lc.tolerance_pct !== undefined ? lc.tolerance_pct : lc.about_amount ? 10 : 0;
      const maxAmt = lc.amount * (1 + amtTolPct / 100);
      if (inv.amount > maxAmt + 0.02) {
        list.push(
          makeFinding(
            payload,
            'commercial_invoice.amount',
            `Invoice amount (${inv.amount.toFixed(2)}) exceeds LC amount (${lc.amount.toFixed(2)}) + ${amtTolPct}% tolerance (max ${maxAmt.toFixed(2)}) (Art. 30).`,
            `Reduce invoice to <= ${maxAmt.toFixed(2)} ${lc.currency} or request LC amount amendment.`,
            { from: 'mt700', to: 'commercial_invoice', field: 'amount', current_value: inv.amount, suggested_value: `<= ${maxAmt.toFixed(2)}` }
          )
        );
      }
      if (lc.quantity !== undefined && inv.quantity !== undefined) {
        const qtyTolPct = lc.quantity_exact ? 0 : 5;
        const minQty = lc.quantity * (1 - qtyTolPct / 100);
        const maxQty = lc.quantity * (1 + qtyTolPct / 100);
        if (inv.quantity < minQty - 0.0001 || inv.quantity > maxQty + 0.0001) {
          list.push(
            makeFinding(
              payload,
              'commercial_invoice.quantity',
              `Invoice quantity (${inv.quantity}) falls outside LC quantity (${lc.quantity}) +/- ${qtyTolPct}% tolerance [${minQty.toFixed(2)}, ${maxQty.toFixed(2)}] (Art. 30(b)).`,
              `Adjust shipped/invoiced quantity within [${minQty.toFixed(2)}, ${maxQty.toFixed(2)}] or amend LC.`,
              { from: 'mt700', to: 'commercial_invoice', field: 'quantity', current_value: inv.quantity, suggested_value: `${minQty.toFixed(2)}..${maxQty.toFixed(2)}` }
            )
          );
        }
      }
      return list.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings: list };
    },
  },
];

function buildDiscrepancyGraph(
  packet: Ucp600Packet,
  findings: PolicyFinding[]
): Ucp600DiscrepancyGraph {
  const nodes: Ucp600DocumentNode[] = [
    {
      id: 'mt700',
      label: 'MT700 Letter of Credit',
      present: true,
      issue_date: packet.mt700.issue_date ?? null,
      issuer_name: null,
    },
    {
      id: 'bill_of_lading',
      label: 'Ocean Bill of Lading',
      present: Boolean(packet.bill_of_lading),
      issue_date: packet.bill_of_lading?.issue_date ?? null,
      issuer_name: packet.bill_of_lading?.issuer_name ?? packet.bill_of_lading?.carrier_name ?? null,
    },
    {
      id: 'air_waybill',
      label: 'Air Waybill',
      present: Boolean(packet.air_waybill),
      issue_date: packet.air_waybill?.issue_date ?? null,
      issuer_name: packet.air_waybill?.issuer_name ?? packet.air_waybill?.carrier_name ?? null,
    },
    {
      id: 'commercial_invoice',
      label: 'Commercial Invoice',
      present: Boolean(packet.commercial_invoice),
      issue_date: packet.commercial_invoice?.issue_date ?? null,
      issuer_name: packet.commercial_invoice?.issuer_name ?? null,
    },
    {
      id: 'packing_list',
      label: 'Packing List',
      present: Boolean(packet.packing_list),
      issue_date: packet.packing_list?.issue_date ?? null,
      issuer_name: packet.packing_list?.issuer_name ?? null,
    },
    {
      id: 'insurance',
      label: 'Insurance Policy/Certificate',
      present: Boolean(packet.insurance),
      issue_date: packet.insurance?.issue_date ?? null,
      issuer_name: packet.insurance?.issuer_name ?? null,
    },
    {
      id: 'certificate_of_origin',
      label: 'Certificate of Origin',
      present: Boolean(packet.certificate_of_origin),
      issue_date: packet.certificate_of_origin?.issue_date ?? null,
      issuer_name: packet.certificate_of_origin?.issuer_name ?? null,
    },
  ];

  const edges: Ucp600DiscrepancyEdge[] = findings.map((f) => {
    const meta = (f.metadata ?? {}) as Record<string, unknown>;
    return {
      from: typeof meta.from === 'string' ? meta.from : 'mt700',
      to: typeof meta.to === 'string' ? meta.to : 'commercial_invoice',
      ruleId: f.ruleId,
      clause: f.clause,
      severity: f.severity,
      field: typeof meta.field === 'string' ? meta.field : f.fieldPath ?? 'document',
      summary: f.message,
    };
  });

  return { nodes, edges };
}

function buildAmendmentPatches(findings: PolicyFinding[]): Ucp600AmendmentPatch[] {
  return findings.map((f) => {
    const meta = (f.metadata ?? {}) as Record<string, unknown>;
    return {
      ruleId: f.ruleId,
      clause: f.clause,
      target_doc: typeof meta.to === 'string' ? meta.to : 'unknown',
      field_path: f.fieldPath ?? (typeof meta.field === 'string' ? meta.field : 'unknown'),
      current_value: meta.current_value ?? null,
      suggested_value: typeof meta.suggested_value === 'string' ? meta.suggested_value : 'review',
      rationale: f.remediation ?? f.message,
    };
  });
}

export const ucp600Pack: PolicyPack<Ucp600Packet> = {
  id: 'ucp600',
  name: 'UCP 600 / ISBP 821 — Documentary Credit Verification',
  version: '2.0.0-isbp821',
  authority: 'ICC UCP 600 & ISBP 821',
  effectiveDate: '2023-07-01',
  defaultCurrency: 'USD',
  disclaimer:
    'Automated cross-document pre-examination only — NOT a bank, NOT a binding compliance determination, and NOT legal advice.',
  rules: ucp600Rules,
  postProcess: (ctx, findings, _trace: RuleTraceEntry[]) => {
    const discrepancy_graph = buildDiscrepancyGraph(ctx.payload, findings);
    const amendment_patches = buildAmendmentPatches(findings);
    return {
      discrepancy_graph,
      fee_estimate_usd: { min_usd: 75, max_usd: 150 },
      applicable_fee_usd:
        findings.length > 0 ? { min_usd: 75, max_usd: 150 } : { min_usd: 0, max_usd: 0 },
      amendment_patches,
    };
  },
};
