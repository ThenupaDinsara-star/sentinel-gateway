import { describe, it, expect } from 'vitest';
import { evaluateCompliance, calculatePenaltyExposureAed, compileUblXml, type TradeDocument } from './index';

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
});