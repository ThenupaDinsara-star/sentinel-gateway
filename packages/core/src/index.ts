export type DocType = 'PINT_AE_INVOICE' | 'UCP_600_LC' | 'NAIC_MPCI';

export const PINT_AE_SPEC = 'PINT-AE-1.0.5' as const;

export const BTAE02_FLAG_LABELS = [
  'FREE_TRADE_ZONE',
  'DEEMED_SUPPLY',
  'MARGIN_SCHEME',
  'SUMMARY_INVOICE',
  'CONTINUOUS_SUPPLY',
  'AGENT_BILLING',
  'ECOMMERCE',
  'EXPORT',
] as const;

export interface LineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  vatRate: number;
  vatCategory: 'S' | 'Z' | 'E' | 'AE' | 'O';
}

export interface TradeDocument {
  docType: DocType;
  invoiceNumber: string;
  issueDate: string;
  dueDate?: string;
  typeCode: '380' | '480' | string;
  btae02Flag?: string;
  currency: string;
  fxRateToAed?: number;
  fxRateSource?: string;
  sellerName: string;
  sellerTrn15: string;
  buyerName: string;
  buyerTrn15?: string;
  isReverseCharge?: boolean;
  exemptionReasonCode?: string;
  lines: LineItem[];
  netTotal: number;
  vatTotal: number;
  grossTotal: number;
  taxTotalAed?: number;
  monthlyVolume?: number;
  ucp600?: {
    expiryDate: string;
    presentationDate: string;
    latestShipmentDate: string;
    actualShipmentDate: string;
    lcPortOfLoading: string;
    docPortOfLoading: string;
    lcPortOfDischarge: string;
    docPortOfDischarge: string;
    lcAmount: number;
    tolerancePct?: number;
  };
  mpci?: {
    hsCode: string;
    originCountryIso2: string;
    declaredCustomsValue: number;
  };
}

export interface Breach {
  module: string;
  ruleId: string;
  severity: 'CRITICAL' | 'HIGH';
  message: string;
}

export interface ModuleTraceEntry {
  module: string; // 'MOD_01' .. 'MOD_13'
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  rulesChecked: string[];
  breachCount: number;
  duration_ms: number;
  details?: string;
}

export interface ComplianceResult {
  status: 'PASS' | 'FAIL';
  spec: 'PINT-AE-1.0.5';
  cpu_ms: number;
  breaches: Breach[];
  penalty_exposure_aed: number;
  ubl_xml: string | null;
  btae02_flags?: string[];
  module_trace: ModuleTraceEntry[];
}

export interface ManifestRecord {
  algorithm: 'SHA-256';
  hash: string;
  canonical_json: string;
  invoice_number: string;
  doc_type: DocType;
  status: 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED';
  timestamp: string;
  spec: 'PINT-AE-1.0.5';
}

const escXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

function isValidIsoCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Decodes an 8-bit BTAE-02 binary string (left-to-right bit positions 0..7)
 * into semantic UAE MoF transaction flag identifiers.
 * Returns an empty array when omitted, all zeros, or invalid.
 */
export function decodeBtae02Flags(flag?: string): string[] {
  if (!flag || !/^[01]{8}$/.test(flag)) return [];
  const flags: string[] = [];
  for (let i = 0; i < BTAE02_FLAG_LABELS.length; i++) {
    if (flag[i] === '1') {
      flags.push(BTAE02_FLAG_LABELS[i]);
    }
  }
  return flags;
}

export function calculatePenaltyExposureAed(breachCount: number, monthlyVolume = 100): number {
  if (breachCount === 0) return 0;
  const perDocFine = Math.min(monthlyVolume, 500) * 100;
  const statutoryAnnualCap = 50000;
  return Math.min(5000 + perDocFine, statutoryAnnualCap);
}

export function compileUblXml(doc: TradeDocument): string {
  const currency = escXml(doc.currency);
  const buyerTrnTrimmed = doc.buyerTrn15?.trim();
  const hasForeignFx = doc.currency !== 'AED' && doc.fxRateToAed !== undefined;

  const linesXml = doc.lines
    .map((l, i) => {
      const exemptionTag =
        (l.vatCategory === 'E' || doc.typeCode === '480') && doc.exemptionReasonCode
          ? `<cbc:TaxExemptionReasonCode>${escXml(doc.exemptionReasonCode)}</cbc:TaxExemptionReasonCode>`
          : '';
      return `  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity>${l.quantity}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${currency}">${l.lineTotal.toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${escXml(l.description)}</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>${l.vatCategory}</cbc:ID><cbc:Percent>${l.vatRate}</cbc:Percent>${exemptionTag}</cac:ClassifiedTaxCategory>
    </cac:Item>
  </cac:InvoiceLine>`;
    })
    .join('\n');

  const headerLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
    '  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1:1.0.5</cbc:CustomizationID>',
    '  <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>',
    doc.btae02Flag ? `  <cbc:ProfileExecutionID>${escXml(doc.btae02Flag)}</cbc:ProfileExecutionID>` : '',
    `  <cbc:ID>${escXml(doc.invoiceNumber)}</cbc:ID>`,
    `  <cbc:IssueDate>${escXml(doc.issueDate)}</cbc:IssueDate>`,
    doc.dueDate ? `  <cbc:DueDate>${escXml(doc.dueDate)}</cbc:DueDate>` : '',
    `  <cbc:InvoiceTypeCode>${escXml(doc.typeCode)}</cbc:InvoiceTypeCode>`,
    `  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>`,
    hasForeignFx ? '  <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>' : '',
    `  <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${escXml(doc.sellerName)}</cbc:RegistrationName></cac:PartyLegalEntity><cac:PartyTaxScheme><cbc:CompanyID>${escXml(doc.sellerTrn15)}</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>`,
    `  <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${escXml(doc.buyerName)}</cbc:RegistrationName></cac:PartyLegalEntity>${buyerTrnTrimmed ? `<cac:PartyTaxScheme><cbc:CompanyID>${escXml(buyerTrnTrimmed)}</cbc:CompanyID></cac:PartyTaxScheme>` : ''}</cac:Party></cac:AccountingCustomerParty>`,
    hasForeignFx
      ? `  <cac:TaxExchangeRate><cbc:SourceCurrencyCode>${currency}</cbc:SourceCurrencyCode><cbc:TargetCurrencyCode>AED</cbc:TargetCurrencyCode><cbc:CalculationRate>${doc.fxRateToAed}</cbc:CalculationRate></cac:TaxExchangeRate>`
      : '',
    `  <cac:TaxTotal><cbc:TaxAmount currencyID="${currency}">${doc.vatTotal.toFixed(2)}</cbc:TaxAmount></cac:TaxTotal>`,
    `  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="${currency}">${doc.netTotal.toFixed(2)}</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="${currency}">${doc.grossTotal.toFixed(2)}</cbc:PayableAmount></cac:LegalMonetaryTotal>`,
  ].filter(Boolean);

  return linesXml ? `${headerLines.join('\n')}\n${linesXml}\n</Invoice>` : `${headerLines.join('\n')}\n</Invoice>`;
}

export function evaluateCompliance(doc: TradeDocument): ComplianceResult {
  const start = performance.now();
  const breaches: Breach[] = [];
  const module_trace: ModuleTraceEntry[] = [];
  const btae02_flags = decodeBtae02Flags(doc.btae02Flag);

  const runModule = (
    module: string,
    name: string,
    rulesChecked: string[],
    skipped: boolean,
    fn: () => string | undefined
  ) => {
    const modStart = performance.now();
    if (skipped) {
      module_trace.push({
        module,
        name,
        status: 'SKIPPED',
        rulesChecked,
        breachCount: 0,
        duration_ms: Number((performance.now() - modStart).toFixed(3)),
        details: 'Not applicable for document payload.',
      });
      return;
    }
    const before = breaches.length;
    const details = fn();
    const breachCount = breaches.length - before;
    module_trace.push({
      module,
      name,
      status: breachCount === 0 ? 'PASS' : 'FAIL',
      rulesChecked,
      breachCount,
      duration_ms: Number((performance.now() - modStart).toFixed(3)),
      ...(details ? { details } : {}),
    });
  };

  // MOD_01: Invoice Type Code (380 taxable/zero-rated vs 480 exempt/out-of-scope)
  runModule('MOD_01', 'Invoice Type Code (MoF v2.1)', ['MOF-V21-TYPE', 'MOF-V21-480'], false, () => {
    if (!['380', '480'].includes(doc.typeCode)) {
      breaches.push({
        module: 'MOD_01',
        ruleId: 'MOF-V21-TYPE',
        severity: 'CRITICAL',
        message: `Invalid invoice type code "${doc.typeCode}". Must be 380 or 480.`,
      });
    } else {
      const hasTaxable = doc.lines.some((l) => l.vatCategory === 'S' || l.vatCategory === 'Z');
      if (doc.typeCode === '480' && hasTaxable) {
        breaches.push({
          module: 'MOD_01',
          ruleId: 'MOF-V21-480',
          severity: 'CRITICAL',
          message: 'Type code 480 (Exempt/Out-of-Scope) cannot contain Standard (S) or Zero-rated (Z) lines.',
        });
      }
    }
    return `typeCode=${doc.typeCode}`;
  });

  // MOD_02: IBR-122-AE Mandatory Valid Calendar Payment Due Date
  runModule('MOD_02', 'Payment Due Date (IBR-122-AE)', ['IBR-122-AE'], false, () => {
    if (doc.grossTotal > 0) {
      if (!doc.dueDate || !isValidIsoCalendarDate(doc.dueDate) || doc.dueDate < doc.issueDate) {
        breaches.push({
          module: 'MOD_02',
          ruleId: 'IBR-122-AE',
          severity: 'CRITICAL',
          message: 'Valid calendar payment due date (YYYY-MM-DD, >= issue date) is mandatory when payable amount > 0.',
        });
      }
      return `issueDate=${doc.issueDate}, dueDate=${doc.dueDate ?? 'missing'}`;
    }
    return 'Payable amount <= 0; due date optional.';
  });

  // MOD_03: BTAE-02 Multi-flag 8-bit Transaction Type Code
  runModule('MOD_03', 'Transaction Type Flags (BTAE-02)', ['BTAE-02'], false, () => {
    if (doc.btae02Flag !== undefined && !/^[01]{8}$/.test(doc.btae02Flag)) {
      breaches.push({
        module: 'MOD_03',
        ruleId: 'BTAE-02',
        severity: 'HIGH',
        message: 'BTAE-02 transaction flag must be an 8-bit binary string (e.g. "00000000").',
      });
      return `Invalid flag "${doc.btae02Flag}"`;
    }
    if (doc.btae02Flag === undefined) return 'Omitted (standard transaction)';
    return btae02_flags.length > 0 ? btae02_flags.join(', ') : 'None set (00000000)';
  });

  // MOD_04: ibr-177-ae Seller & optional Buyer 15-Digit UAE TRN
  runModule('MOD_04', 'UAE 15-Digit TRN (ibr-177-ae)', ['ibr-177-ae', 'ibr-177-ae-buyer'], false, () => {
    if (!/^100\d{12}$/.test(doc.sellerTrn15)) {
      breaches.push({
        module: 'MOD_04',
        ruleId: 'ibr-177-ae',
        severity: 'CRITICAL',
        message: 'Seller Tax Registration Number must be a valid 15-digit UAE TRN starting with 100.',
      });
    }
    const buyerTrnProvided = doc.buyerTrn15 !== undefined && doc.buyerTrn15.trim().length > 0;
    if (buyerTrnProvided && !/^100\d{12}$/.test(doc.buyerTrn15!)) {
      breaches.push({
        module: 'MOD_04',
        ruleId: 'ibr-177-ae-buyer',
        severity: 'CRITICAL',
        message: 'Buyer Tax Registration Number must be a valid 15-digit UAE TRN starting with 100.',
      });
    }
    return buyerTrnProvided ? 'Validated seller & buyer TRN' : 'Validated seller TRN (buyer omitted)';
  });

  // MOD_05: ibr-tdd-58 & ibr-tdd-60 Legal Names
  runModule('MOD_05', 'Legal Registration Names (ibr-tdd-58/60)', ['ibr-tdd-58', 'ibr-tdd-60'], false, () => {
    if (!doc.sellerName || doc.sellerName.trim().length < 2) {
      breaches.push({
        module: 'MOD_05',
        ruleId: 'ibr-tdd-58',
        severity: 'CRITICAL',
        message: 'Seller legal registration name is mandatory.',
      });
    }
    if (!doc.buyerName || doc.buyerName.trim().length < 2) {
      breaches.push({
        module: 'MOD_05',
        ruleId: 'ibr-tdd-60',
        severity: 'CRITICAL',
        message: 'Buyer legal registration name is mandatory.',
      });
    }
    return undefined;
  });

  // MOD_06: Non-AED Central Bank Exchange Rate Conversion
  runModule('MOD_06', 'Central Bank FX Conversion', ['PINT-AE-FX', 'PINT-AE-FX-MATH'], false, () => {
    if (doc.currency !== 'AED') {
      if (!doc.fxRateToAed || doc.fxRateToAed <= 0) {
        breaches.push({
          module: 'MOD_06',
          ruleId: 'PINT-AE-FX',
          severity: 'CRITICAL',
          message: 'Non-AED invoices require a positive UAE Central Bank exchange rate.',
        });
      } else if (doc.taxTotalAed !== undefined && Math.abs(doc.vatTotal * doc.fxRateToAed - doc.taxTotalAed) > 0.02) {
        breaches.push({
          module: 'MOD_06',
          ruleId: 'PINT-AE-FX-MATH',
          severity: 'CRITICAL',
          message: 'AED VAT total does not match VAT * Central Bank FX rate within 0.02 AED.',
        });
      }
      return `currency=${doc.currency}, fxRate=${doc.fxRateToAed ?? 'missing'}${doc.fxRateSource ? ` (${doc.fxRateSource})` : ''}`;
    }
    return 'currency=AED (no FX conversion required)';
  });

  // MOD_07: Reverse-Charge VAT Check
  runModule('MOD_07', 'Reverse-Charge VAT Check', ['PINT-AE-RCM'], false, () => {
    const hasReverseLine = doc.isReverseCharge || doc.lines.some((l) => l.vatCategory === 'AE');
    if (hasReverseLine && doc.vatTotal > 0) {
      breaches.push({
        module: 'MOD_07',
        ruleId: 'PINT-AE-RCM',
        severity: 'CRITICAL',
        message: 'Reverse-charge invoices must not charge positive supplier VAT (vatTotal must be 0).',
      });
    }
    return hasReverseLine ? 'Reverse-charge active' : 'Standard VAT mode';
  });

  // MOD_08: Exemption Reason Codes
  runModule('MOD_08', 'Exemption Reason Codes', ['PINT-AE-EXEMPT'], false, () => {
    const hasExempt = doc.typeCode === '480' || doc.lines.some((l) => l.vatCategory === 'E');
    if (hasExempt && (!doc.exemptionReasonCode || doc.exemptionReasonCode.trim().length < 3)) {
      breaches.push({
        module: 'MOD_08',
        ruleId: 'PINT-AE-EXEMPT',
        severity: 'HIGH',
        message: 'Exempt invoices/lines require a valid UAE FTA exemption reason code.',
      });
    }
    return hasExempt ? `reasonCode=${doc.exemptionReasonCode ?? 'missing'}` : 'No exempt lines';
  });

  // MOD_09: Line-Item & Total Math (0.02 AED Rounding Tolerance)
  runModule(
    'MOD_09',
    'Line-Item & Total Math (0.02 Tolerance)',
    ['PINT-AE-LINES-EMPTY', 'PINT-AE-MATH-NET', 'PINT-AE-MATH-GROSS'],
    false,
    () => {
      if (doc.lines.length === 0 && doc.netTotal > 0) {
        breaches.push({
          module: 'MOD_09',
          ruleId: 'PINT-AE-LINES-EMPTY',
          severity: 'CRITICAL',
          message: 'Invoice lines cannot be empty when netTotal > 0.',
        });
      }
      const calcNet = doc.lines.reduce((sum, l) => sum + l.lineTotal, 0);
      if (Math.abs(calcNet - doc.netTotal) > 0.02) {
        breaches.push({
          module: 'MOD_09',
          ruleId: 'PINT-AE-MATH-NET',
          severity: 'CRITICAL',
          message: `Line sum (${calcNet.toFixed(2)}) differs from netTotal (${doc.netTotal.toFixed(2)}) by > 0.02.`,
        });
      }
      if (Math.abs(doc.netTotal + doc.vatTotal - doc.grossTotal) > 0.02) {
        breaches.push({
          module: 'MOD_09',
          ruleId: 'PINT-AE-MATH-GROSS',
          severity: 'CRITICAL',
          message: `netTotal + vatTotal differs from grossTotal (${doc.grossTotal.toFixed(2)}) by > 0.02.`,
        });
      }
      return `lines=${doc.lines.length}, calcNet=${calcNet.toFixed(2)}`;
    }
  );

  // MOD_10: UCP 600 Art. 6 & Art. 14 Dates
  runModule('MOD_10', 'UCP 600 Dates (Art. 6 & Art. 14)', ['UCP600-ART-6', 'UCP600-ART-14'], !doc.ucp600, () => {
    const u = doc.ucp600!;
    if (u.presentationDate > u.expiryDate) {
      breaches.push({
        module: 'MOD_10',
        ruleId: 'UCP600-ART-6',
        severity: 'CRITICAL',
        message: 'Document presented after Letter of Credit expiry date.',
      });
    }
    if (u.actualShipmentDate > u.latestShipmentDate) {
      breaches.push({
        module: 'MOD_10',
        ruleId: 'UCP600-ART-14',
        severity: 'CRITICAL',
        message: 'Actual shipment date exceeds LC latest shipment date.',
      });
    }
    return undefined;
  });

  // MOD_11: UCP 600 Art. 20 Ports
  runModule('MOD_11', 'UCP 600 Ports (Art. 20)', ['UCP600-ART-20-POL', 'UCP600-ART-20-POD'], !doc.ucp600, () => {
    const u = doc.ucp600!;
    if (u.lcPortOfLoading.trim().toUpperCase() !== u.docPortOfLoading.trim().toUpperCase()) {
      breaches.push({
        module: 'MOD_11',
        ruleId: 'UCP600-ART-20-POL',
        severity: 'CRITICAL',
        message: `Port of Loading mismatch: LC "${u.lcPortOfLoading}" vs Doc "${u.docPortOfLoading}".`,
      });
    }
    if (u.lcPortOfDischarge.trim().toUpperCase() !== u.docPortOfDischarge.trim().toUpperCase()) {
      breaches.push({
        module: 'MOD_11',
        ruleId: 'UCP600-ART-20-POD',
        severity: 'CRITICAL',
        message: `Port of Discharge mismatch: LC "${u.lcPortOfDischarge}" vs Doc "${u.docPortOfDischarge}".`,
      });
    }
    return undefined;
  });

  // MOD_12: UCP 600 Art. 18 Amount Tolerance
  runModule('MOD_12', 'UCP 600 Amount Tolerance (Art. 18)', ['UCP600-ART-18'], !doc.ucp600, () => {
    const u = doc.ucp600!;
    const tol = (u.tolerancePct ?? 0) / 100;
    if (doc.grossTotal > u.lcAmount * (1 + tol) + 0.02) {
      breaches.push({
        module: 'MOD_12',
        ruleId: 'UCP600-ART-18',
        severity: 'CRITICAL',
        message: `Invoice gross (${doc.grossTotal}) exceeds LC amount (${u.lcAmount}) + ${u.tolerancePct ?? 0}% tolerance.`,
      });
    }
    return `lcAmount=${u.lcAmount}, tolerancePct=${u.tolerancePct ?? 0}`;
  });

  // MOD_13: NAIC MPCI Pre-Flight Check
  runModule(
    'MOD_13',
    'NAIC MPCI Customs Pre-Flight',
    ['NAIC-MPCI-HS', 'NAIC-MPCI-ORIGIN', 'NAIC-MPCI-VAL'],
    !doc.mpci,
    () => {
      const m = doc.mpci!;
      if (!/^\d{6,10}$/.test(m.hsCode)) {
        breaches.push({
          module: 'MOD_13',
          ruleId: 'NAIC-MPCI-HS',
          severity: 'HIGH',
          message: 'MPCI HS Code must be 6 to 10 numeric digits.',
        });
      }
      if (!/^[A-Z]{2}$/.test(m.originCountryIso2)) {
        breaches.push({
          module: 'MOD_13',
          ruleId: 'NAIC-MPCI-ORIGIN',
          severity: 'HIGH',
          message: 'MPCI origin country must be a 2-letter uppercase ISO code.',
        });
      }
      if (m.declaredCustomsValue <= 0) {
        breaches.push({
          module: 'MOD_13',
          ruleId: 'NAIC-MPCI-VAL',
          severity: 'CRITICAL',
          message: 'MPCI declared customs value must be > 0.',
        });
      }
      return `hsCode=${m.hsCode}, origin=${m.originCountryIso2}`;
    }
  );

  const status = breaches.length === 0 ? 'PASS' : 'FAIL';
  const cpu_ms = Number((performance.now() - start).toFixed(3));
  return {
    status,
    spec: PINT_AE_SPEC,
    cpu_ms,
    breaches,
    penalty_exposure_aed: calculatePenaltyExposureAed(breaches.length, doc.monthlyVolume),
    ubl_xml: status === 'PASS' ? compileUblXml(doc) : null,
    btae02_flags,
    module_trace,
  };
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
  }
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return normalizeForCanonicalJson((value as { toJSON: () => unknown }).toJSON());
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      const normalized = normalizeForCanonicalJson(item);
      return normalized === undefined ? null : normalized;
    });
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const normalized = normalizeForCanonicalJson(record[key]);
    if (normalized !== undefined) {
      sorted[key] = normalized;
    }
  }
  return sorted;
}

/**
 * Serializes any JSON-compatible value deterministically with lexicographically sorted
 * object keys, omitting undefined object properties like JSON.stringify.
 */
export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(normalizeForCanonicalJson(value)) ?? 'null';
}

/**
 * Computes a lowercase hex SHA-256 digest using Web Crypto (Worker & browser compatible).
 */
export async function computeSha256Hex(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (globalThis.crypto.subtle) is unavailable in this runtime.');
  }
  const data = new TextEncoder().encode(input);
  const digest = await subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Builds a tamper-evident canonical SHA-256 audit manifest record for a TradeDocument.
 */
export async function createSha256Manifest(
  doc: TradeDocument,
  status: 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED',
  timestamp: string = new Date().toISOString()
): Promise<ManifestRecord> {
  const canonical_json = canonicalizeJson({
    spec: PINT_AE_SPEC,
    timestamp,
    status,
    doc_type: doc.docType,
    invoice_number: doc.invoiceNumber,
    document: doc,
  });
  const hash = await computeSha256Hex(canonical_json);
  return {
    algorithm: 'SHA-256',
    hash,
    canonical_json,
    invoice_number: doc.invoiceNumber,
    doc_type: doc.docType,
    status,
    timestamp,
    spec: PINT_AE_SPEC,
  };
}

export * from './evidenceGraph';