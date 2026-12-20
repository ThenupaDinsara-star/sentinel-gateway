import { describe, it, expect, vi } from 'vitest';
import {
  evaluateCompliance,
  calculatePenaltyExposureAed,
  compileUblXml,
  decodeBtae02Flags,
  canonicalizeJson,
  computeSha256Hex,
  createSha256Manifest,
  BTAE02_FLAG_LABELS,
  PINT_AE_SPEC,
  type TradeDocument,
} from './index';

const validDoc = (overrides: Partial<TradeDocument> = {}): TradeDocument => ({
  docType: 'PINT_AE_INVOICE',
  invoiceNumber: 'INV-2026-0001',
  issueDate: '2026-12-20',
  dueDate: '2027-01-19',
  typeCode: '380',
  btae02Flag: '00000000',
  currency: 'AED',
  sellerName: 'Al Noor Trading LLC',
  sellerTrn15: '100123456789012',
  buyerName: 'Emirates Logistics PJSC',
  buyerTrn15: '100987654321098',
  lines: [{ description: 'Industrial Valves', quantity: 10, unitPrice: 100, lineTotal: 1000, vatRate: 5, vatCategory: 'S' }],
  netTotal: 1000,
  vatTotal: 50,
  grossTotal: 1050,
  monthlyVolume: 100,
  ...overrides,
});

describe('SENTINEL GATEWAY Core Engine (MOD_01–MOD_13)', () => {
  // Baseline & Performance (1–5)
  it('01. passes a valid UAE PINT AE 1.0.5 invoice', () => {
    const res = evaluateCompliance(validDoc());
    expect(res.status).toBe('PASS');
    expect(res.breaches).toHaveLength(0);
    expect(res.penalty_exposure_aed).toBe(0);
    expect(res.ubl_xml).toContain('urn:peppol:pint:billing-1@ae-1:1.0.5');
  });

  it('02. executes deterministic evaluation in < 6 ms', () => {
    const res = evaluateCompliance(validDoc());
    expect(res.cpu_ms).toBeLessThan(6);
  });

  it('03. executes 100 consecutive evaluations averaging < 6 ms each', () => {
    let total = 0;
    for (let i = 0; i < 100; i++) total += evaluateCompliance(validDoc()).cpu_ms;
    expect(total / 100).toBeLessThan(6);
  });

  it('04. returns null UBL XML when status is FAIL', () => {
    const res = evaluateCompliance(validDoc({ sellerTrn15: '999' }));
    expect(res.status).toBe('FAIL');
    expect(res.ubl_xml).toBeNull();
  });

  it('05. escapes XML special characters in UBL 2.1 output', () => {
    const xml = compileUblXml(validDoc({ sellerName: 'A & B <Trading> "LLC"' }));
    expect(xml).toContain('A &amp; B &lt;Trading&gt; &quot;LLC&quot;');
  });

  // MOD_01: Invoice Type Codes (6–10)
  it('06. accepts typeCode 380 for Standard (S) lines', () => {
    expect(evaluateCompliance(validDoc({ typeCode: '380' })).status).toBe('PASS');
  });

  it('07. accepts typeCode 380 for Zero-rated (Z) lines', () => {
    const doc = validDoc({
      typeCode: '380',
      lines: [{ description: 'Export', quantity: 1, unitPrice: 500, lineTotal: 500, vatRate: 0, vatCategory: 'Z' }],
      netTotal: 500, vatTotal: 0, grossTotal: 500,
    });
    expect(evaluateCompliance(doc).status).toBe('PASS');
  });

  it('08. accepts typeCode 480 for Exempt (E) lines with reason code', () => {
    const doc = validDoc({
      typeCode: '480',
      exemptionReasonCode: 'VATEX-AE-101',
      lines: [{ description: 'Exempt Service', quantity: 1, unitPrice: 500, lineTotal: 500, vatRate: 0, vatCategory: 'E' }],
      netTotal: 500, vatTotal: 0, grossTotal: 500,
    });
    expect(evaluateCompliance(doc).status).toBe('PASS');
  });

  it('09. rejects invalid typeCode (e.g. 381)', () => {
    const res = evaluateCompliance(validDoc({ typeCode: '381' }));
    expect(res.breaches.some((b) => b.ruleId === 'MOF-V21-TYPE')).toBe(true);
  });

  it('10. rejects typeCode 480 containing Standard (S) line', () => {
    const res = evaluateCompliance(validDoc({ typeCode: '480', exemptionReasonCode: 'VATEX-AE-101' }));
    expect(res.breaches.some((b) => b.ruleId === 'MOF-V21-480')).toBe(true);
  });

  // MOD_02: IBR-122-AE Due Date (11–14)
  it('11. rejects missing dueDate when grossTotal > 0', () => {
    const res = evaluateCompliance(validDoc({ dueDate: undefined }));
    expect(res.breaches.some((b) => b.ruleId === 'IBR-122-AE')).toBe(true);
  });

  it('12. rejects malformed dueDate', () => {
    const res = evaluateCompliance(validDoc({ dueDate: '20-12-2026' }));
    expect(res.breaches.some((b) => b.ruleId === 'IBR-122-AE')).toBe(true);
  });

  it('13. rejects dueDate earlier than issueDate', () => {
    const res = evaluateCompliance(validDoc({ issueDate: '2026-12-20', dueDate: '2026-12-19' }));
    expect(res.breaches.some((b) => b.ruleId === 'IBR-122-AE')).toBe(true);
  });

  it('14. allows dueDate equal to issueDate', () => {
    expect(evaluateCompliance(validDoc({ issueDate: '2026-12-20', dueDate: '2026-12-20' })).status).toBe('PASS');
  });

  // MOD_03: BTAE-02 Flag (15–18)
  it('15. accepts valid 8-bit BTAE-02 flag', () => {
    expect(evaluateCompliance(validDoc({ btae02Flag: '01001000' })).status).toBe('PASS');
  });

  it('16. accepts omitted BTAE-02 flag', () => {
    expect(evaluateCompliance(validDoc({ btae02Flag: undefined })).status).toBe('PASS');
  });

  it('17. rejects 7-bit BTAE-02 flag', () => {
    const res = evaluateCompliance(validDoc({ btae02Flag: '0000000' }));
    expect(res.breaches.some((b) => b.ruleId === 'BTAE-02')).toBe(true);
  });

  it('18. rejects non-binary BTAE-02 flag', () => {
    const res = evaluateCompliance(validDoc({ btae02Flag: '00000002' }));
    expect(res.breaches.some((b) => b.ruleId === 'BTAE-02')).toBe(true);
  });

  // MOD_04: ibr-177-ae TRN (19–22)
  it('19. rejects 14-digit seller TRN', () => {
    const res = evaluateCompliance(validDoc({ sellerTrn15: '10012345678901' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-177-ae')).toBe(true);
  });

  it('20. rejects 16-digit seller TRN', () => {
    const res = evaluateCompliance(validDoc({ sellerTrn15: '1001234567890123' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-177-ae')).toBe(true);
  });

  it('21. rejects 15-digit TRN not starting with 100', () => {
    const res = evaluateCompliance(validDoc({ sellerTrn15: '200123456789012' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-177-ae')).toBe(true);
  });

  it('22. rejects alphanumeric seller TRN', () => {
    const res = evaluateCompliance(validDoc({ sellerTrn15: '10012345678901A' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-177-ae')).toBe(true);
  });

  // MOD_05: Legal Names (23–26)
  it('23. rejects empty sellerName', () => {
    const res = evaluateCompliance(validDoc({ sellerName: '' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-tdd-58')).toBe(true);
  });

  it('24. rejects 1-char sellerName', () => {
    const res = evaluateCompliance(validDoc({ sellerName: 'A' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-tdd-58')).toBe(true);
  });

  it('25. rejects empty buyerName', () => {
    const res = evaluateCompliance(validDoc({ buyerName: '   ' }));
    expect(res.breaches.some((b) => b.ruleId === 'ibr-tdd-60')).toBe(true);
  });

  it('26. accepts 2-char legal names', () => {
    expect(evaluateCompliance(validDoc({ sellerName: 'AB', buyerName: 'CD' })).status).toBe('PASS');
  });

  // MOD_06: Non-AED FX Conversion (27–30)
  it('27. rejects USD invoice without fxRateToAed', () => {
    const res = evaluateCompliance(validDoc({ currency: 'USD', fxRateToAed: undefined }));
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-FX')).toBe(true);
  });

  it('28. rejects USD invoice with zero fxRateToAed', () => {
    const res = evaluateCompliance(validDoc({ currency: 'USD', fxRateToAed: 0 }));
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-FX')).toBe(true);
  });

  it('29. passes USD invoice with matching AED VAT conversion', () => {
    const res = evaluateCompliance(validDoc({ currency: 'USD', fxRateToAed: 3.6725, taxTotalAed: 183.63 }));
    expect(res.status).toBe('PASS');
  });

  it('30. rejects USD invoice when taxTotalAed is off by > 0.02 AED', () => {
    const res = evaluateCompliance(validDoc({ currency: 'USD', fxRateToAed: 3.6725, taxTotalAed: 184.00 }));
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-FX-MATH')).toBe(true);
  });

  // MOD_07 & MOD_08: Reverse Charge & Exemption (31–34)
  it('31. rejects reverse-charge invoice with positive VAT', () => {
    const res = evaluateCompliance(validDoc({ isReverseCharge: true, vatTotal: 50 }));
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-RCM')).toBe(true);
  });

  it('32. passes reverse-charge invoice with 0 VAT', () => {
    const doc = validDoc({
      isReverseCharge: true,
      lines: [{ description: 'RCM Service', quantity: 1, unitPrice: 1000, lineTotal: 1000, vatRate: 0, vatCategory: 'AE' }],
      netTotal: 1000, vatTotal: 0, grossTotal: 1000,
    });
    expect(evaluateCompliance(doc).status).toBe('PASS');
  });

  it('33. rejects exempt line without exemptionReasonCode', () => {
    const doc = validDoc({
      lines: [{ description: 'Exempt', quantity: 1, unitPrice: 1000, lineTotal: 1000, vatRate: 0, vatCategory: 'E' }],
      netTotal: 1000, vatTotal: 0, grossTotal: 1000,
    });
    const res = evaluateCompliance(doc);
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-EXEMPT')).toBe(true);
  });

  it('34. rejects short exemptionReasonCode (< 3 chars)', () => {
    const doc = validDoc({
      typeCode: '480',
      exemptionReasonCode: 'EX',
      lines: [{ description: 'Exempt', quantity: 1, unitPrice: 1000, lineTotal: 1000, vatRate: 0, vatCategory: 'E' }],
      netTotal: 1000, vatTotal: 0, grossTotal: 1000,
    });
    expect(evaluateCompliance(doc).breaches.some((b) => b.ruleId === 'PINT-AE-EXEMPT')).toBe(true);
  });

  // MOD_09: Rounding Tolerance Math (35–38)
  it('35. accepts netTotal within 0.02 AED rounding tolerance', () => {
    expect(evaluateCompliance(validDoc({ netTotal: 1000.02, vatTotal: 50, grossTotal: 1050.02 })).status).toBe('PASS');
  });

  it('36. rejects netTotal off by 0.03 AED', () => {
    const res = evaluateCompliance(validDoc({ netTotal: 1000.03, vatTotal: 50, grossTotal: 1050.03 }));
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-MATH-NET')).toBe(true);
  });

  it('37. accepts grossTotal within 0.02 AED tolerance', () => {
    expect(evaluateCompliance(validDoc({ grossTotal: 1050.01 })).status).toBe('PASS');
  });

  it('38. rejects grossTotal off by 0.05 AED', () => {
    const res = evaluateCompliance(validDoc({ grossTotal: 1050.05 }));
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-MATH-GROSS')).toBe(true);
  });

  // MOD_10–MOD_12: UCP 600 Trade Finance (39–45)
  const baseUcp = {
    expiryDate: '2027-01-31',
    presentationDate: '2027-01-15',
    latestShipmentDate: '2027-01-10',
    actualShipmentDate: '2027-01-08',
    lcPortOfLoading: 'Jebel Ali',
    docPortOfLoading: 'JEBEL ALI',
    lcPortOfDischarge: 'Rotterdam',
    docPortOfDischarge: 'rotterdam',
    lcAmount: 1050,
    tolerancePct: 5,
  };

  it('39. passes compliant UCP 600 Letter of Credit', () => {
    expect(evaluateCompliance(validDoc({ docType: 'UCP_600_LC', ucp600: baseUcp })).status).toBe('PASS');
  });

  it('40. rejects presentation after LC expiry date', () => {
    const res = evaluateCompliance(validDoc({ ucp600: { ...baseUcp, presentationDate: '2027-02-01' } }));
    expect(res.breaches.some((b) => b.ruleId === 'UCP600-ART-6')).toBe(true);
  });

  it('41. rejects late shipment after latestShipmentDate', () => {
    const res = evaluateCompliance(validDoc({ ucp600: { ...baseUcp, actualShipmentDate: '2027-01-11' } }));
    expect(res.breaches.some((b) => b.ruleId === 'UCP600-ART-14')).toBe(true);
  });

  it('42. rejects Port of Loading mismatch', () => {
    const res = evaluateCompliance(validDoc({ ucp600: { ...baseUcp, docPortOfLoading: 'Abu Dhabi' } }));
    expect(res.breaches.some((b) => b.ruleId === 'UCP600-ART-20-POL')).toBe(true);
  });

  it('43. rejects Port of Discharge mismatch', () => {
    const res = evaluateCompliance(validDoc({ ucp600: { ...baseUcp, docPortOfDischarge: 'Hamburg' } }));
    expect(res.breaches.some((b) => b.ruleId === 'UCP600-ART-20-POD')).toBe(true);
  });

  it('44. allows LC amount within 5% tolerance', () => {
    const res = evaluateCompliance(validDoc({ ucp600: { ...baseUcp, lcAmount: 1000, tolerancePct: 5 } }));
    expect(res.status).toBe('PASS');
  });

  it('45. rejects invoice exceeding LC amount + tolerance', () => {
    const res = evaluateCompliance(validDoc({ ucp600: { ...baseUcp, lcAmount: 900, tolerancePct: 5 } }));
    expect(res.breaches.some((b) => b.ruleId === 'UCP600-ART-18')).toBe(true);
  });

  // MOD_13: NAIC MPCI & Penalty Calculator (46–52)
  it('46. passes valid NAIC MPCI customs payload', () => {
    const res = evaluateCompliance(validDoc({ docType: 'NAIC_MPCI', mpci: { hsCode: '84818099', originCountryIso2: 'AE', declaredCustomsValue: 1050 } }));
    expect(res.status).toBe('PASS');
  });

  it('47. rejects invalid MPCI HS code', () => {
    const res = evaluateCompliance(validDoc({ mpci: { hsCode: '8481', originCountryIso2: 'AE', declaredCustomsValue: 1050 } }));
    expect(res.breaches.some((b) => b.ruleId === 'NAIC-MPCI-HS')).toBe(true);
  });

  it('48. rejects lowercase MPCI origin country code', () => {
    const res = evaluateCompliance(validDoc({ mpci: { hsCode: '84818099', originCountryIso2: 'ae', declaredCustomsValue: 1050 } }));
    expect(res.breaches.some((b) => b.ruleId === 'NAIC-MPCI-ORIGIN')).toBe(true);
  });

  it('49. rejects zero MPCI declared customs value', () => {
    const res = evaluateCompliance(validDoc({ mpci: { hsCode: '84818099', originCountryIso2: 'AE', declaredCustomsValue: 0 } }));
    expect(res.breaches.some((b) => b.ruleId === 'NAIC-MPCI-VAL')).toBe(true);
  });

  it('50. calculates 0 AED penalty when breachCount is 0', () => {
    expect(calculatePenaltyExposureAed(0, 200)).toBe(0);
  });

  it('51. calculates Cabinet Decision 173/2026 penalty for 100 monthly docs', () => {
    expect(calculatePenaltyExposureAed(1, 100)).toBe(15000);
  });

  it('52. caps statutory AED penalty exposure at 50,000 AED', () => {
    expect(calculatePenaltyExposureAed(3, 5000)).toBe(50000);
  });

  // MOD_02: Real Calendar Date Validation (53–55)
  it('53. rejects impossible calendar dueDate 2026-02-31', () => {
    const res = evaluateCompliance(validDoc({ dueDate: '2026-02-31' }));
    expect(res.status).toBe('FAIL');
    expect(res.breaches.some((b) => b.ruleId === 'IBR-122-AE')).toBe(true);
  });

  it('54. rejects non-leap-year dueDate 2026-02-29', () => {
    const res = evaluateCompliance(validDoc({ dueDate: '2026-02-29' }));
    expect(res.breaches.some((b) => b.ruleId === 'IBR-122-AE')).toBe(true);
  });

  it('55. accepts valid leap-year dueDate 2024-02-29 when issueDate <= dueDate', () => {
    const res = evaluateCompliance(validDoc({ issueDate: '2024-02-01', dueDate: '2024-02-29' }));
    expect(res.status).toBe('PASS');
  });

  // MOD_03: BTAE-02 Flag Decoding (56–59)
  it('56. decodes a single BTAE-02 bit position accurately', () => {
    expect(decodeBtae02Flags('10000000')).toEqual(['FREE_TRADE_ZONE']);
    expect(decodeBtae02Flags('00000001')).toEqual(['EXPORT']);
    expect(decodeBtae02Flags('00000000')).toEqual([]);
  });

  it('57. decodes multiple simultaneous BTAE-02 flags accurately', () => {
    expect(decodeBtae02Flags('11010011')).toEqual([
      'FREE_TRADE_ZONE',
      'DEEMED_SUPPLY',
      'SUMMARY_INVOICE',
      'ECOMMERCE',
      'EXPORT',
    ]);
    expect(decodeBtae02Flags('11111111')).toEqual([...BTAE02_FLAG_LABELS]);
  });

  it('58. returns empty array for omitted or invalid BTAE-02 flag', () => {
    expect(decodeBtae02Flags(undefined)).toEqual([]);
    expect(decodeBtae02Flags('101')).toEqual([]);
    expect(decodeBtae02Flags('00000002')).toEqual([]);
  });

  it('59. attaches decoded btae02_flags to ComplianceResult', () => {
    const res = evaluateCompliance(validDoc({ btae02Flag: '10000011' }));
    expect(res.status).toBe('PASS');
    expect(res.btae02_flags).toEqual(['FREE_TRADE_ZONE', 'ECOMMERCE', 'EXPORT']);
  });

  // MOD_04: Optional Buyer TRN Validation (60–61)
  it('60. allows omitted or empty buyerTrn15 without breach', () => {
    expect(evaluateCompliance(validDoc({ buyerTrn15: undefined })).status).toBe('PASS');
    expect(evaluateCompliance(validDoc({ buyerTrn15: '' })).status).toBe('PASS');
  });

  it('61. rejects malformed non-empty buyerTrn15 with ruleId ibr-177-ae-buyer', () => {
    const res = evaluateCompliance(validDoc({ buyerTrn15: '200123456789012' }));
    expect(res.status).toBe('FAIL');
    expect(res.breaches.some((b) => b.ruleId === 'ibr-177-ae-buyer')).toBe(true);
  });

  // MOD_06 & MOD_09 Extensions (62–63)
  it('62. accepts optional fxRateSource on non-AED invoices', () => {
    const res = evaluateCompliance(
      validDoc({ currency: 'USD', fxRateToAed: 3.6725, fxRateSource: 'CBUAE-2026-12-20', taxTotalAed: 183.63 })
    );
    expect(res.status).toBe('PASS');
    const mod06 = res.module_trace.find((m) => m.module === 'MOD_06');
    expect(mod06?.details).toContain('CBUAE-2026-12-20');
  });

  it('63. rejects empty lines array when netTotal > 0 with PINT-AE-LINES-EMPTY', () => {
    const res = evaluateCompliance(validDoc({ lines: [], netTotal: 100, vatTotal: 5, grossTotal: 105 }));
    expect(res.status).toBe('FAIL');
    expect(res.breaches.some((b) => b.ruleId === 'PINT-AE-LINES-EMPTY')).toBe(true);
  });

  // Module Trace & Spec Metadata (64–66)
  it('64. emits all 13 modules in order with spec PINT-AE-1.0.5 and marks UCP600/MPCI SKIPPED when omitted', () => {
    const res = evaluateCompliance(validDoc());
    expect(res.spec).toBe(PINT_AE_SPEC);
    expect(res.module_trace).toHaveLength(13);
    expect(res.module_trace.map((m) => m.module)).toEqual(
      Array.from({ length: 13 }, (_, i) => `MOD_${String(i + 1).padStart(2, '0')}`)
    );
    for (const id of ['MOD_01', 'MOD_02', 'MOD_03', 'MOD_04', 'MOD_05', 'MOD_06', 'MOD_07', 'MOD_08', 'MOD_09']) {
      expect(res.module_trace.find((m) => m.module === id)?.status).toBe('PASS');
    }
    for (const id of ['MOD_10', 'MOD_11', 'MOD_12', 'MOD_13']) {
      expect(res.module_trace.find((m) => m.module === id)?.status).toBe('SKIPPED');
    }
  });

  it('65. marks MOD_10–MOD_13 as PASS when valid UCP 600 and MPCI payloads are included', () => {
    const res = evaluateCompliance(
      validDoc({
        ucp600: baseUcp,
        mpci: { hsCode: '84818099', originCountryIso2: 'AE', declaredCustomsValue: 1050 },
      })
    );
    expect(res.status).toBe('PASS');
    for (const id of ['MOD_10', 'MOD_11', 'MOD_12', 'MOD_13']) {
      expect(res.module_trace.find((m) => m.module === id)?.status).toBe('PASS');
    }
  });

  it('66. marks failing modules as FAIL with accurate breachCount in module_trace', () => {
    const res = evaluateCompliance(
      validDoc({
        sellerTrn15: 'BAD',
        buyerTrn15: 'BAD',
        ucp600: { ...baseUcp, docPortOfLoading: 'Sharjah' },
        mpci: { hsCode: '12', originCountryIso2: 'ae', declaredCustomsValue: 0 },
      })
    );
    expect(res.status).toBe('FAIL');
    const mod04 = res.module_trace.find((m) => m.module === 'MOD_04');
    const mod11 = res.module_trace.find((m) => m.module === 'MOD_11');
    const mod13 = res.module_trace.find((m) => m.module === 'MOD_13');
    expect(mod04?.status).toBe('FAIL');
    expect(mod04?.breachCount).toBe(2);
    expect(mod11?.status).toBe('FAIL');
    expect(mod11?.breachCount).toBe(1);
    expect(mod13?.status).toBe('FAIL');
    expect(mod13?.breachCount).toBe(3);
  });

  // Enhanced UBL 2.1 XML Compilation (67–70)
  it('67. escapes apostrophes alongside other XML special characters', () => {
    const xml = compileUblXml(validDoc({ sellerName: "O'Connor & Sons <LLC> \"AE\"" }));
    expect(xml).toContain('O&apos;Connor &amp; Sons &lt;LLC&gt; &quot;AE&quot;');
  });

  it('68. includes buyer PartyTaxScheme when buyerTrn15 is provided and omits it when absent', () => {
    const withTrn = compileUblXml(validDoc({ buyerTrn15: '100987654321098' }));
    expect(withTrn).toContain(
      '<cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Emirates Logistics PJSC</cbc:RegistrationName></cac:PartyLegalEntity><cac:PartyTaxScheme><cbc:CompanyID>100987654321098</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingCustomerParty>'
    );
    const withoutTrn = compileUblXml(validDoc({ buyerTrn15: undefined }));
    expect(withoutTrn).toContain(
      '<cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Emirates Logistics PJSC</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>'
    );
  });

  it('69. emits TaxCurrencyCode and TaxExchangeRate for non-AED invoices', () => {
    const xml = compileUblXml(validDoc({ currency: 'USD', fxRateToAed: 3.6725 }));
    expect(xml).toContain('<cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>');
    expect(xml).toContain(
      '<cac:TaxExchangeRate><cbc:SourceCurrencyCode>USD</cbc:SourceCurrencyCode><cbc:TargetCurrencyCode>AED</cbc:TargetCurrencyCode><cbc:CalculationRate>3.6725</cbc:CalculationRate></cac:TaxExchangeRate>'
    );
    const aedXml = compileUblXml(validDoc({ currency: 'AED', fxRateToAed: undefined }));
    expect(aedXml).not.toContain('<cbc:TaxCurrencyCode>');
    expect(aedXml).not.toContain('<cac:TaxExchangeRate>');
  });

  it('70. emits ProfileExecutionID for btae02Flag and TaxExemptionReasonCode for exempt lines', () => {
    const xml = compileUblXml(
      validDoc({
        typeCode: '480',
        btae02Flag: '10000001',
        exemptionReasonCode: 'VATEX-AE-101',
        lines: [{ description: 'Exempt Service', quantity: 1, unitPrice: 500, lineTotal: 500, vatRate: 0, vatCategory: 'E' }],
        netTotal: 500,
        vatTotal: 0,
        grossTotal: 500,
      })
    );
    expect(xml).toContain('<cbc:ProfileExecutionID>10000001</cbc:ProfileExecutionID>');
    expect(xml).toContain('<cbc:TaxExemptionReasonCode>VATEX-AE-101</cbc:TaxExemptionReasonCode>');
  });

  // Web Crypto SHA-256 & Canonical Manifest (71–75)
  it('71. matches NIST SHA-256 test vectors for empty string and "abc"', async () => {
    await expect(computeSha256Hex('')).resolves.toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    await expect(computeSha256Hex('abc')).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('72. canonicalizeJson is invariant to object key order and omits undefined properties', () => {
    const a = canonicalizeJson({ z: 1, a: { d: 4, b: undefined, c: 3 }, arr: [{ y: 2, x: 1 }] });
    const b = canonicalizeJson({ arr: [{ x: 1, y: 2 }], a: { c: 3, d: 4 }, z: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"c":3,"d":4},"arr":[{"x":1,"y":2}],"z":1}');
  });

  it('73. createSha256Manifest is deterministic and invariant to document key ordering', async () => {
    const docA = validDoc();
    const docB: TradeDocument = {
      monthlyVolume: docA.monthlyVolume,
      grossTotal: docA.grossTotal,
      vatTotal: docA.vatTotal,
      netTotal: docA.netTotal,
      lines: docA.lines.map((l) => ({
        vatCategory: l.vatCategory,
        vatRate: l.vatRate,
        lineTotal: l.lineTotal,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        description: l.description,
      })),
      buyerTrn15: docA.buyerTrn15,
      buyerName: docA.buyerName,
      sellerTrn15: docA.sellerTrn15,
      sellerName: docA.sellerName,
      currency: docA.currency,
      btae02Flag: docA.btae02Flag,
      typeCode: docA.typeCode,
      dueDate: docA.dueDate,
      issueDate: docA.issueDate,
      invoiceNumber: docA.invoiceNumber,
      docType: docA.docType,
    };
    const ts = '2026-12-20T14:35:00.000Z';
    const m1 = await createSha256Manifest(docA, 'PASS', ts);
    const m2 = await createSha256Manifest(docB, 'PASS', ts);
    expect(m1.algorithm).toBe('SHA-256');
    expect(m1.spec).toBe(PINT_AE_SPEC);
    expect(m1.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(m1.hash).toBe(m2.hash);
    expect(m1.canonical_json).toBe(m2.canonical_json);
  });

  it('74. createSha256Manifest is tamper-sensitive to a single-digit change', async () => {
    const ts = '2026-12-20T14:35:00.000Z';
    const base = await createSha256Manifest(validDoc({ grossTotal: 1050 }), 'PASS', ts);
    const tampered = await createSha256Manifest(validDoc({ grossTotal: 1051 }), 'PASS', ts);
    const review = await createSha256Manifest(validDoc({ grossTotal: 1050 }), 'HUMAN_REVIEW_REQUIRED', ts);
    expect(base.hash).not.toBe(tampered.hash);
    expect(base.hash).not.toBe(review.hash);
    expect(review.status).toBe('HUMAN_REVIEW_REQUIRED');
  });

  // Zero Network Dependency Guarantee (75)
  it('75. never invokes globalThis.fetch during compliance evaluation, XML compilation, or manifest hashing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected outbound network call in @sentinel/core');
    });
    try {
      const doc = validDoc({
        currency: 'USD',
        fxRateToAed: 3.6725,
        taxTotalAed: 183.63,
        ucp600: baseUcp,
        mpci: { hsCode: '84818099', originCountryIso2: 'AE', declaredCustomsValue: 1050 },
      });
      const res = evaluateCompliance(doc);
      const xml = compileUblXml(doc);
      const manifest = await createSha256Manifest(doc, res.status, '2026-12-20T14:35:00.000Z');
      expect(res.status).toBe('PASS');
      expect(xml).toContain('<Invoice');
      expect(manifest.hash).toHaveLength(64);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});