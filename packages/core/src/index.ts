export type DocType = 'PINT_AE_INVOICE' | 'UCP_600_LC' | 'NAIC_MPCI';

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

export interface ComplianceResult {
  status: 'PASS' | 'FAIL';
  cpu_ms: number;
  breaches: Breach[];
  penalty_exposure_aed: number;
  ubl_xml: string | null;
}

const escXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function calculatePenaltyExposureAed(breachCount: number, monthlyVolume = 100): number {
  if (breachCount === 0) return 0;
  const perDocFine = Math.min(monthlyVolume, 500) * 100;
  const statutoryAnnualCap = 50000;
  return Math.min(5000 + perDocFine, statutoryAnnualCap);
}

export function compileUblXml(doc: TradeDocument): string {
  const linesXml = doc.lines
    .map(
      (l, i) => `  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity>${l.quantity}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${escXml(doc.currency)}">${l.lineTotal.toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${escXml(l.description)}</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>${l.vatCategory}</cbc:ID><cbc:Percent>${l.vatRate}</cbc:Percent></cac:ClassifiedTaxCategory>
    </cac:Item>
  </cac:InvoiceLine>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1:1.0.5</cbc:CustomizationID>
  <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>
  <cbc:ID>${escXml(doc.invoiceNumber)}</cbc:ID>
  <cbc:IssueDate>${escXml(doc.issueDate)}</cbc:IssueDate>
  ${doc.dueDate ? `<cbc:DueDate>${escXml(doc.dueDate)}</cbc:DueDate>` : ''}
  <cbc:InvoiceTypeCode>${escXml(doc.typeCode)}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${escXml(doc.currency)}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${escXml(doc.sellerName)}</cbc:RegistrationName></cac:PartyLegalEntity><cac:PartyTaxScheme><cbc:CompanyID>${escXml(doc.sellerTrn15)}</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${escXml(doc.buyerName)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="${escXml(doc.currency)}">${doc.vatTotal.toFixed(2)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="${escXml(doc.currency)}">${doc.netTotal.toFixed(2)}</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="${escXml(doc.currency)}">${doc.grossTotal.toFixed(2)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
${linesXml}
</Invoice>`;
}

export function evaluateCompliance(doc: TradeDocument): ComplianceResult {
  const start = performance.now();
  const breaches: Breach[] = [];

  // MOD_01: Invoice Type Code (380 taxable/zero-rated vs 480 exempt/out-of-scope)
  if (!['380', '480'].includes(doc.typeCode)) {
    breaches.push({ module: 'MOD_01', ruleId: 'MOF-V21-TYPE', severity: 'CRITICAL', message: `Invalid invoice type code "${doc.typeCode}". Must be 380 or 480.` });
  } else {
    const hasTaxable = doc.lines.some((l) => l.vatCategory === 'S' || l.vatCategory === 'Z');
    if (doc.typeCode === '480' && hasTaxable) {
      breaches.push({ module: 'MOD_01', ruleId: 'MOF-V21-480', severity: 'CRITICAL', message: 'Type code 480 (Exempt/Out-of-Scope) cannot contain Standard (S) or Zero-rated (Z) lines.' });
    }
  }

  // MOD_02: IBR-122-AE Mandatory Payment Due Date
  if (doc.grossTotal > 0 && (!doc.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(doc.dueDate) || doc.dueDate < doc.issueDate)) {
    breaches.push({ module: 'MOD_02', ruleId: 'IBR-122-AE', severity: 'CRITICAL', message: 'Valid payment due date (>= issue date) is mandatory when payable amount > 0.' });
  }

  // MOD_03: BTAE-02 Multi-flag Transaction Type Code
  if (doc.btae02Flag !== undefined && !/^[01]{8}$/.test(doc.btae02Flag)) {
    breaches.push({ module: 'MOD_03', ruleId: 'BTAE-02', severity: 'HIGH', message: 'BTAE-02 transaction flag must be an 8-bit binary string (e.g. "00000000").' });
  }

  // MOD_04: ibr-177-ae Seller 15-Digit UAE TRN
  if (!/^100\d{12}$/.test(doc.sellerTrn15)) {
    breaches.push({ module: 'MOD_04', ruleId: 'ibr-177-ae', severity: 'CRITICAL', message: 'Seller Tax Registration Number must be a valid 15-digit UAE TRN starting with 100.' });
  }

  // MOD_05: ibr-tdd-58 & ibr-tdd-60 Legal Names
  if (!doc.sellerName || doc.sellerName.trim().length < 2) {
    breaches.push({ module: 'MOD_05', ruleId: 'ibr-tdd-58', severity: 'CRITICAL', message: 'Seller legal registration name is mandatory.' });
  }
  if (!doc.buyerName || doc.buyerName.trim().length < 2) {
    breaches.push({ module: 'MOD_05', ruleId: 'ibr-tdd-60', severity: 'CRITICAL', message: 'Buyer legal registration name is mandatory.' });
  }

  // MOD_06: Non-AED Central Bank Exchange Rate Conversion
  if (doc.currency !== 'AED') {
    if (!doc.fxRateToAed || doc.fxRateToAed <= 0) {
      breaches.push({ module: 'MOD_06', ruleId: 'PINT-AE-FX', severity: 'CRITICAL', message: 'Non-AED invoices require a positive UAE Central Bank exchange rate.' });
    } else if (doc.taxTotalAed !== undefined && Math.abs(doc.vatTotal * doc.fxRateToAed - doc.taxTotalAed) > 0.02) {
      breaches.push({ module: 'MOD_06', ruleId: 'PINT-AE-FX-MATH', severity: 'CRITICAL', message: 'AED VAT total does not match VAT * Central Bank FX rate within 0.02 AED.' });
    }
  }

  // MOD_07: Reverse-Charge VAT Check
  const hasReverseLine = doc.isReverseCharge || doc.lines.some((l) => l.vatCategory === 'AE');
  if (hasReverseLine && doc.vatTotal > 0) {
    breaches.push({ module: 'MOD_07', ruleId: 'PINT-AE-RCM', severity: 'CRITICAL', message: 'Reverse-charge invoices must not charge positive supplier VAT (vatTotal must be 0).' });
  }

  // MOD_08: Exemption Reason Codes
  const hasExempt = doc.typeCode === '480' || doc.lines.some((l) => l.vatCategory === 'E');
  if (hasExempt && (!doc.exemptionReasonCode || doc.exemptionReasonCode.trim().length < 3)) {
    breaches.push({ module: 'MOD_08', ruleId: 'PINT-AE-EXEMPT', severity: 'HIGH', message: 'Exempt invoices/lines require a valid UAE FTA exemption reason code.' });
  }

  // MOD_09: Line-Item & Total Math (0.02 AED Rounding Tolerance)
  const calcNet = doc.lines.reduce((sum, l) => sum + l.lineTotal, 0);
  if (Math.abs(calcNet - doc.netTotal) > 0.02) {
    breaches.push({ module: 'MOD_09', ruleId: 'PINT-AE-MATH-NET', severity: 'CRITICAL', message: `Line sum (${calcNet.toFixed(2)}) differs from netTotal (${doc.netTotal.toFixed(2)}) by > 0.02.` });
  }
  if (Math.abs(doc.netTotal + doc.vatTotal - doc.grossTotal) > 0.02) {
    breaches.push({ module: 'MOD_09', ruleId: 'PINT-AE-MATH-GROSS', severity: 'CRITICAL', message: `netTotal + vatTotal differs from grossTotal (${doc.grossTotal.toFixed(2)}) by > 0.02.` });
  }

  // MOD_10, MOD_11, MOD_12: UCP 600 Trade Finance Rules
  if (doc.ucp600) {
    const u = doc.ucp600;
    if (u.presentationDate > u.expiryDate) {
      breaches.push({ module: 'MOD_10', ruleId: 'UCP600-ART-6', severity: 'CRITICAL', message: 'Document presented after Letter of Credit expiry date.' });
    }
    if (u.actualShipmentDate > u.latestShipmentDate) {
      breaches.push({ module: 'MOD_10', ruleId: 'UCP600-ART-14', severity: 'CRITICAL', message: 'Actual shipment date exceeds LC latest shipment date.' });
    }
    if (u.lcPortOfLoading.trim().toUpperCase() !== u.docPortOfLoading.trim().toUpperCase()) {
      breaches.push({ module: 'MOD_11', ruleId: 'UCP600-ART-20-POL', severity: 'CRITICAL', message: `Port of Loading mismatch: LC "${u.lcPortOfLoading}" vs Doc "${u.docPortOfLoading}".` });
    }
    if (u.lcPortOfDischarge.trim().toUpperCase() !== u.docPortOfDischarge.trim().toUpperCase()) {
      breaches.push({ module: 'MOD_11', ruleId: 'UCP600-ART-20-POD', severity: 'CRITICAL', message: `Port of Discharge mismatch: LC "${u.lcPortOfDischarge}" vs Doc "${u.docPortOfDischarge}".` });
    }
    const tol = (u.tolerancePct ?? 0) / 100;
    if (doc.grossTotal > u.lcAmount * (1 + tol) + 0.02) {
      breaches.push({ module: 'MOD_12', ruleId: 'UCP600-ART-18', severity: 'CRITICAL', message: `Invoice gross (${doc.grossTotal}) exceeds LC amount (${u.lcAmount}) + ${u.tolerancePct ?? 0}% tolerance.` });
    }
  }

  // MOD_13: NAIC MPCI Pre-Flight Check
  if (doc.mpci) {
    if (!/^\d{6,10}$/.test(doc.mpci.hsCode)) {
      breaches.push({ module: 'MOD_13', ruleId: 'NAIC-MPCI-HS', severity: 'HIGH', message: 'MPCI HS Code must be 6 to 10 numeric digits.' });
    }
    if (!/^[A-Z]{2}$/.test(doc.mpci.originCountryIso2)) {
      breaches.push({ module: 'MOD_13', ruleId: 'NAIC-MPCI-ORIGIN', severity: 'HIGH', message: 'MPCI origin country must be a 2-letter uppercase ISO code.' });
    }
    if (doc.mpci.declaredCustomsValue <= 0) {
      breaches.push({ module: 'MOD_13', ruleId: 'NAIC-MPCI-VAL', severity: 'CRITICAL', message: 'MPCI declared customs value must be > 0.' });
    }
  }

  const status = breaches.length === 0 ? 'PASS' : 'FAIL';
  const cpu_ms = Number((performance.now() - start).toFixed(3));
  return {
    status,
    cpu_ms,
    breaches,
    penalty_exposure_aed: calculatePenaltyExposureAed(breaches.length, doc.monthlyVolume),
    ubl_xml: status === 'PASS' ? compileUblXml(doc) : null,
  };
}