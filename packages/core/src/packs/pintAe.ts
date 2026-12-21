// PINT AE v1.0.5 Final (Nov 2026 deltas) Policy Pack.
// Wraps evaluateCompliance + compileUblXml + evaluateRegulatoryContext with zero duplication.

import {
  compileUblXml,
  evaluateCompliance,
  type TradeDocument,
} from '../index';
import type { PolicyPack, PolicyRule, RuleTraceEntry } from '../ir';
import { evaluateRegulatoryContext } from '../regulatory';

export const PINT_AE_EXPOSURE_KEY = 'pint-ae:statutory-penalty' as const;

const DUMMY_TRNS = new Set(['9900000098', '9900000099']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UAE_TIME_OFFSET_RE = /^(?:\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\+04:00$/;

export interface PintAePayload extends TradeDocument {
  issueTime?: string; // e.g. '14:30:00+04:00' or '2026-11-20T14:30:00+04:00'
  buyerIsB2B?: boolean;
  creditNoteReasonCode?: string;
  invoiceLineReasonCode?: string;
  isNonRegisteredSeller?: boolean;
  isExemptSupply?: boolean;
  // Optional regulatory context inputs (MD 197/2026 & CD 173/2026)
  annualRevenueAed?: number;
  isB2G?: boolean;
  vat_tax_group_intra_group?: boolean;
  missingAsp?: boolean;
  missingAspMonths?: number;
  lateDataUpdateDays?: number;
  rejectedOrMissingDocs?: number;
}

function isValidIsoCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function hasDummyTrn(trn?: string): string | null {
  if (!trn) return null;
  const digits = trn.trim();
  for (const dummy of DUMMY_TRNS) {
    if (digits === dummy || digits.includes(dummy)) return dummy;
  }
  return null;
}

function statutoryExposure(payload: PintAePayload, breachCount = 1): number {
  const reg = evaluateRegulatoryContext(payload, breachCount);
  const core = evaluateCompliance(payload);
  return Math.max(reg.penalty_risk.estimate_total_aed, core.penalty_exposure_aed);
}

const OVERLAPPING_CORE_RULE_IDS = new Set([
  'IBR-122-AE',
  'ibr-177-ae',
  'ibr-177-ae-buyer',
]);

const pintAeRules: PolicyRule<PintAePayload>[] = [
  {
    ruleId: 'ibr-122-ae',
    clause: 'PINT AE v1.0.5 / ibr-122-ae',
    title: 'Mandatory Payment Due Date',
    severity: 'CRITICAL',
    category: 'timing',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description: 'Valid calendar payment due date (YYYY-MM-DD, >= issue date) is mandatory when payable amount > 0.',
    evaluate: ({ payload }) => {
      if (payload.grossTotal > 0) {
        if (
          !payload.dueDate ||
          !isValidIsoCalendarDate(payload.dueDate) ||
          payload.dueDate < payload.issueDate
        ) {
          return {
            status: 'FAIL',
            finding: {
              severity: 'CRITICAL',
              verdict: 'FAIL',
              fieldPath: 'dueDate',
              exposureAmount: statutoryExposure(payload),
              exposureCurrency: 'AED',
              exposureKey: PINT_AE_EXPOSURE_KEY,
              message:
                'Valid calendar payment due date (YYYY-MM-DD, >= issue date) is mandatory when payable amount > 0 (ibr-122-ae).',
              remediation: 'Supply a valid dueDate on or after issueDate.',
            },
          };
        }
      }
      return { status: 'PASS', message: `dueDate=${payload.dueDate ?? 'optional'}` };
    },
  },
  {
    ruleId: 'ibr-177-ae',
    clause: 'PINT AE v1.0.5 / ibr-177-ae',
    title: 'Seller 15-Digit UAE TRN',
    severity: 'CRITICAL',
    category: 'identity',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description: 'Seller Tax Registration Number must be a valid 15-digit UAE TRN starting with 100.',
    evaluate: ({ payload }) => {
      if (!/^100\d{12}$/.test(payload.sellerTrn15)) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'CRITICAL',
            verdict: 'FAIL',
            fieldPath: 'sellerTrn15',
            exposureAmount: statutoryExposure(payload),
            exposureCurrency: 'AED',
            exposureKey: PINT_AE_EXPOSURE_KEY,
            message:
              'Seller TRN must be a valid 15-digit UAE TRN starting with 100 (ibr-177-ae).',
            remediation: 'Provide the seller’s 15-digit FTA-issued TRN.',
          },
        };
      }
      return { status: 'PASS' };
    },
  },
  {
    ruleId: 'ibr-178-ae',
    clause: 'PINT AE v1.0.5 / ibr-178-ae',
    title: 'Buyer TRN Format (B2B / Present)',
    severity: 'CRITICAL',
    category: 'identity',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description: 'Buyer TRN must be a valid 15-digit UAE TRN starting with 100 when buyerIsB2B or buyerTrn15 is provided.',
    evaluate: ({ payload }) => {
      const provided = payload.buyerTrn15 !== undefined && payload.buyerTrn15.trim().length > 0;
      if (payload.buyerIsB2B === true && !provided) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'CRITICAL',
            verdict: 'FAIL',
            fieldPath: 'buyerTrn15',
            exposureAmount: statutoryExposure(payload),
            exposureCurrency: 'AED',
            exposureKey: PINT_AE_EXPOSURE_KEY,
            message: 'Buyer TRN is required for B2B e-invoices (ibr-178-ae).',
            remediation: 'Provide a valid 15-digit buyer TRN starting with 100.',
          },
        };
      }
      if (provided && !/^100\d{12}$/.test(payload.buyerTrn15!.trim())) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'CRITICAL',
            verdict: 'FAIL',
            fieldPath: 'buyerTrn15',
            exposureAmount: statutoryExposure(payload),
            exposureCurrency: 'AED',
            exposureKey: PINT_AE_EXPOSURE_KEY,
            message: 'Buyer TRN format invalid; must be 15 digits starting with 100 (ibr-178-ae).',
            remediation: 'Correct buyerTrn15 to 15 digits starting with 100.',
          },
        };
      }
      return { status: 'PASS' };
    },
  },
  {
    ruleId: 'ibr-190-ae',
    clause: 'PINT AE v1.0.5 / ibr-190-ae',
    title: 'UAE +04:00 Issue Time / Timezone Consistency',
    severity: 'HIGH',
    category: 'timing',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description: 'When issueTime is provided, it must carry the UAE +04:00 timezone offset.',
    evaluate: ({ payload }) => {
      if (payload.issueTime === undefined || payload.issueTime.trim() === '') {
        return { status: 'SKIPPED', message: 'issueTime omitted.' };
      }
      const trimmed = payload.issueTime.trim();
      if (!UAE_TIME_OFFSET_RE.test(trimmed)) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'HIGH',
            verdict: 'FAIL',
            fieldPath: 'issueTime',
            exposureAmount: statutoryExposure(payload),
            exposureCurrency: 'AED',
            exposureKey: PINT_AE_EXPOSURE_KEY,
            message: `issueTime "${trimmed}" must use UAE +04:00 timezone offset (ibr-190-ae).`,
            remediation: 'Format issueTime with explicit +04:00 offset (e.g., 14:30:00+04:00).',
          },
        };
      }
      return { status: 'PASS', message: `issueTime=${trimmed}` };
    },
  },
  {
    ruleId: 'BTAE-08',
    clause: 'PINT AE v1.0.5 / BTAE-08',
    title: 'Credit Note / Exempt Invoice Reason Code',
    severity: 'HIGH',
    category: 'reason_code',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description: 'Type code 381 (credit note) or 480 (exempt/out-of-scope) requires an explicit reason code.',
    evaluate: ({ payload }) => {
      if (payload.typeCode !== '381' && payload.typeCode !== '480') {
        return { status: 'SKIPPED', message: `typeCode=${payload.typeCode}` };
      }
      const reason =
        payload.creditNoteReasonCode?.trim() ||
        payload.invoiceLineReasonCode?.trim() ||
        payload.exemptionReasonCode?.trim() ||
        '';
      if (reason.length < 3) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'HIGH',
            verdict: 'FAIL',
            fieldPath: payload.typeCode === '381' ? 'creditNoteReasonCode' : 'invoiceLineReasonCode',
            exposureAmount: statutoryExposure(payload),
            exposureCurrency: 'AED',
            exposureKey: PINT_AE_EXPOSURE_KEY,
            message: `Type code ${payload.typeCode} requires a valid credit note / invoice line reason code (BTAE-08).`,
            remediation: 'Supply creditNoteReasonCode, invoiceLineReasonCode, or exemptionReasonCode.',
          },
        };
      }
      return { status: 'PASS', message: `reason=${reason}` };
    },
  },
  {
    ruleId: 'PINT-AE-DUMMY-TRN',
    clause: 'PINT AE v1.0.5 / FTA Registration Rule',
    title: 'Placeholder/Dummy TRN Restriction (9900000098 / 9900000099)',
    severity: 'CRITICAL',
    category: 'identity',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description:
      'Dummy/placeholder TRNs 9900000098 and 9900000099 are prohibited for live taxable VAT invoicing unless explicitly marked non-registered or exempt.',
    evaluate: ({ payload }) => {
      const sellerDummy = hasDummyTrn(payload.sellerTrn15);
      const buyerDummy = hasDummyTrn(payload.buyerTrn15);
      const flagged = sellerDummy ?? buyerDummy;
      if (!flagged) return { status: 'PASS' };

      const hasTaxableLines = payload.lines.some((l) => l.vatCategory === 'S');
      const explicitlyExemptOrNonReg =
        payload.isNonRegisteredSeller === true ||
        payload.isExemptSupply === true ||
        (payload.typeCode === '480' && !hasTaxableLines);

      if (explicitlyExemptOrNonReg) {
        return {
          status: 'ADVISORY',
          finding: {
            severity: 'ADVISORY',
            verdict: 'ADVISORY',
            fieldPath: sellerDummy ? 'sellerTrn15' : 'buyerTrn15',
            message: `Placeholder TRN ${flagged} permitted under explicit non-registered/exempt declaration.`,
          },
        };
      }

      return {
        status: 'FAIL',
        finding: {
          severity: 'CRITICAL',
          verdict: 'FAIL',
          fieldPath: sellerDummy ? 'sellerTrn15' : 'buyerTrn15',
          exposureAmount: statutoryExposure(payload),
          exposureCurrency: 'AED',
          exposureKey: PINT_AE_EXPOSURE_KEY,
          message: `Placeholder/dummy TRN "${flagged}" is disallowed for live taxable VAT invoicing unless explicitly marked non-registered or exempt.`,
          remediation: 'Replace with an active 15-digit FTA TRN or explicitly set isNonRegisteredSeller/isExemptSupply.',
        },
      };
    },
  },
  {
    ruleId: 'PINT-AE-CORE',
    clause: 'PINT AE v1.0.5 (MOD_01–MOD_13)',
    title: 'Core Deterministic Engine Wrapper',
    severity: 'CRITICAL',
    category: 'core_engine',
    exposureKey: PINT_AE_EXPOSURE_KEY,
    description:
      'Runs core evaluateCompliance (MOD_01–MOD_13) for math, FX, reverse-charge, exempt, type code, and cross-checks.',
    evaluate: ({ payload }) => {
      const core = evaluateCompliance(payload);
      const extraBreaches = core.breaches.filter(
        (b) => !OVERLAPPING_CORE_RULE_IDS.has(b.ruleId) && !(payload.typeCode === '381' && b.ruleId === 'MOF-V21-TYPE')
      );
      if (extraBreaches.length === 0) {
        return { status: 'PASS', message: `core_modules=${core.module_trace.length}` };
      }
      const reg = evaluateRegulatoryContext(payload, extraBreaches.length);
      const exposure = Math.max(reg.penalty_risk.estimate_total_aed, core.penalty_exposure_aed);
      return {
        status: 'FAIL',
        findings: extraBreaches.map((b) => ({
          severity: b.severity,
          verdict: 'FAIL' as const,
          subsection: b.module,
          fieldPath: b.ruleId,
          exposureAmount: exposure,
          exposureCurrency: 'AED',
          exposureKey: PINT_AE_EXPOSURE_KEY,
          message: `[${b.module}/${b.ruleId}] ${b.message}`,
        })),
      };
    },
  },
];

export const pintAePack: PolicyPack<PintAePayload> = {
  id: 'pint-ae',
  name: 'UAE PINT AE v1.0.5 Final (Nov 2026)',
  version: '1.0.5-nov2026',
  authority: 'UAE Ministry of Finance / FTA (PINT AE v1.0.5, MD 197/2026, CD 173/2026)',
  effectiveDate: '2026-11-01',
  defaultCurrency: 'AED',
  disclaimer:
    'Pre-submission compliance check only — NOT an FTA-accredited ASP and NOT legal or tax advice.',
  rules: pintAeRules,
  postProcess: (ctx, findings, _trace: RuleTraceEntry[]) => {
    const core = evaluateCompliance(ctx.payload);
    const regulatory = evaluateRegulatoryContext(ctx.payload, findings.length);
    const ubl_xml = findings.length === 0 ? compileUblXml(ctx.payload) : null;
    return {
      ubl_xml,
      timezone: '+04:00',
      regulatory,
      core_status: core.status,
      btae02_flags: core.btae02_flags ?? [],
      module_trace: core.module_trace,
    };
  },
};
