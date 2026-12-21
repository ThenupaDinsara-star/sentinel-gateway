// v2.0.0 Golden Multi-Pack Benchmark (69 legacy fixtures + 16 v2.0.0 policy/crypto fixtures = 85 total).
// Synthetic Golden Corpus ONLY — zero external certification or real-world banking accuracy claims.

import { runGoldenBenchmark, type BenchmarkReport } from './benchmark';
import { evaluatePolicyPack } from './solver';
import { fmc541Pack, type Fmc541Invoice } from './packs/fmc541';
import { ucp600Pack, type Ucp600Packet } from './packs/ucp600';
import { pintAePack, type PintAePayload } from './packs/pintAe';
import { threeWayMatchPack, type ThreeWayMatchPayload } from './packs/threeWayMatch';
import { naicMpciPack, type NaicMpciPayload } from './packs/naicMpci';
import {
  buildMerkleTree,
  generateConsistencyProof,
  generateInclusionProof,
  verifyConsistencyProof,
  verifyInclusionProof,
} from './transparencyLog';

export interface MultiPackFixtureResult {
  id: string;
  pack: string;
  name: string;
  expected: string;
  actual: string;
  passed: boolean;
  duration_ms: number;
}

export interface MultiPackBenchmarkReport {
  schema: 'sentinel-golden-benchmark/v2';
  corpus_label: 'Synthetic Golden Corpus';
  disclaimer: string;
  total_fixtures: number;
  passed_fixtures: number;
  failed_fixtures: number;
  pass_rate_pct: number;
  core_benchmark: BenchmarkReport;
  v2_multipack: {
    total: number;
    passed: number;
    failed: number;
    results: MultiPackFixtureResult[];
  };
  generated_at: string;
  node_version: string;
}

function validFmcInvoice(overrides: Partial<Fmc541Invoice> = {}): Fmc541Invoice {
  return {
    invoice_number: 'DND-2026-0001',
    issuer_name: 'Pacific Ocean Carrier LLC',
    issuer_role: 'ocean_carrier',
    billed_party_name: 'Acme Imports Inc.',
    billed_party_role: 'consignee',
    shipment_direction: 'import',
    charge_type: 'demurrage',
    currency: 'USD',
    container_count: 1,
    bol_number: 'COSU6391827361',
    container_number: 'MSCU1234567',
    port_of_discharge: 'USLAX',
    liability_basis: 'Consignee named on B/L under Service Contract SC-2026-44 Section 8.2',
    invoice_date: '2026-11-15',
    due_date: '2026-12-15',
    free_time_days_allowed: 4,
    free_time_start: '2026-11-01',
    free_time_end: '2026-11-04',
    availability_date: '2026-11-01',
    charged_dates: ['2026-11-05', '2026-11-06', '2026-11-07'],
    total_amount_due: 525,
    rate_reference: 'MTO Terminal Schedule Rule 12-A, Tier 1 & Tier 2',
    daily_rates: [
      { days: 2, rate_per_day: 150, line_total: 300, tier: 'Tier 1' },
      { days: 1, rate_per_day: 225, line_total: 225, tier: 'Tier 2' },
    ],
    dispute_contact: 'disputes@carrier.example.com',
    dispute_url: 'https://carrier.example.com/dnd/DND-2026-0001',
    dispute_timeframe_days: 30,
    cert_fmc_compliance:
      'Charges are consistent with all FMC rules regarding demurrage and detention, including 46 CFR 545.5.',
    cert_performance_did_not_cause: true,
    last_charge_date: '2026-11-07',
    ...overrides,
  };
}

function validUcpPacket(overrides: Partial<Ucp600Packet> = {}): Ucp600Packet {
  return {
    presentation_date: '2026-11-20',
    examination_date: '2026-11-24',
    mt700: {
      lc_number: 'LC-DXB-2026-991',
      issue_date: '2026-10-15',
      expiry_date: '2026-12-15',
      currency: 'USD',
      amount: 100000,
      latest_shipment_date: '2026-11-10',
      port_of_loading: 'CNSHA',
      port_of_discharge: 'AEJEA',
      applicant_name: 'Gulf Trading LLC',
      applicant_country: 'AE',
      beneficiary_name: 'Shenzhen Solar Co Ltd',
      beneficiary_country: 'CN',
      goods_description: 'Photovoltaic Solar Panels 550W',
      quantity: 1000,
      incoterm: 'CIF',
      insurance_required: true,
    },
    commercial_invoice: {
      invoice_number: 'INV-9001',
      issuer_name: 'Shenzhen Solar Co Ltd',
      issuer_country: 'CN',
      billed_to: 'Gulf Trading LLC',
      billed_to_country: 'AE',
      issue_date: '2026-11-08',
      currency: 'USD',
      amount: 100000,
      goods_description: 'Photovoltaic Solar Panels 550W',
      quantity: 1000,
      gross_weight_kg: 12000,
      lc_reference: 'LC-DXB-2026-991',
    },
    bill_of_lading: {
      bl_number: 'MAEU123456789',
      carrier_name: 'Maersk',
      issue_date: '2026-11-09',
      on_board_date: '2026-11-09',
      shipped_on_board: true,
      clean: true,
      charter_party: false,
      on_deck: false,
      port_of_loading: 'CNSHA',
      port_of_discharge: 'AEJEA',
      consignee_country: 'AE',
      shipper_country: 'CN',
      goods_description: 'Photovoltaic Solar Panels',
      gross_weight_kg: 12000,
      lc_reference: 'LC-DXB-2026-991',
    },
    packing_list: {
      issuer_name: 'Shenzhen Solar Co Ltd',
      issue_date: '2026-11-08',
      goods_description: 'Photovoltaic Solar Panels 550W',
      quantity: 1000,
      gross_weight_kg: 12000,
      applicant_country: 'AE',
      beneficiary_country: 'CN',
    },
    insurance: {
      issuer_name: 'Ping An Marine',
      issue_date: '2026-11-07',
      effective_date: '2026-11-07',
      currency: 'USD',
      insured_amount: 110000,
      goods_description: 'Photovoltaic Solar Panels',
    },
    certificate_of_origin: {
      issuer_name: 'CCPIT',
      issue_date: '2026-11-08',
      origin_country: 'CN',
      goods_description: 'Photovoltaic Solar Panels',
      consignee_country: 'AE',
      gross_weight_kg: 12000,
    },
    ...overrides,
  };
}

export async function runMultiPackBenchmark(
  options: { generatedAt?: string; nodeVersion?: string } = {}
): Promise<MultiPackBenchmarkReport> {
  const coreReport = runGoldenBenchmark({
    generatedAt: options.generatedAt,
    nodeVersion: options.nodeVersion,
  });

  const v2Results: MultiPackFixtureResult[] = [];
  const check = async (
    id: string,
    pack: string,
    name: string,
    expected: string,
    fn: () => Promise<string>
  ) => {
    const start = performance.now();
    const actual = await fn();
    v2Results.push({
      id,
      pack,
      name,
      expected,
      actual,
      passed: actual === expected,
      duration_ms: Number((performance.now() - start).toFixed(3)),
    });
  };

  // FMC 541 (5 fixtures)
  await check('V2-FMC-01', 'fmc541', 'Valid compliant import D&D invoice', 'PASS', async () =>
    (await evaluatePolicyPack(fmc541Pack, validFmcInvoice(), { asOfDate: '2026-11-20' })).verdict
  );
  await check('V2-FMC-02', 'fmc541', 'Missing § 541.6(e) certification -> voidable FAIL', 'FAIL:VOIDABLE', async () => {
    const r = await evaluatePolicyPack(
      fmc541Pack,
      validFmcInvoice({ cert_fmc_compliance: '' }),
      { asOfDate: '2026-11-20' }
    );
    return `${r.verdict}:${r.voidable ? 'VOIDABLE' : 'NON_VOIDABLE'}`;
  });
  await check('V2-FMC-03', 'fmc541', 'Post-vacatur § 541.4 motor carrier billed -> ADVISORY only', 'ADVISORY:NON_VOIDABLE', async () => {
    const r = await evaluatePolicyPack(
      fmc541Pack,
      validFmcInvoice({ billed_party_role: 'motor_carrier' }),
      { asOfDate: '2026-11-20' }
    );
    return `${r.verdict}:${r.voidable ? 'VOIDABLE' : 'NON_VOIDABLE'}`;
  });
  await check('V2-FMC-04', 'fmc541', '§ 541.7 late VOCC issuance (>30 days) -> voidable FAIL', 'FAIL:VOIDABLE', async () => {
    const r = await evaluatePolicyPack(
      fmc541Pack,
      validFmcInvoice({ last_charge_date: '2026-10-01', invoice_date: '2026-11-15' }),
      { asOfDate: '2026-11-20' }
    );
    return `${r.verdict}:${r.voidable ? 'VOIDABLE' : 'NON_VOIDABLE'}`;
  });
  await check('V2-FMC-05', 'fmc541', '§ 541.6(c)(3) arithmetic mismatch -> voidable FAIL', 'FAIL:VOIDABLE', async () => {
    const r = await evaluatePolicyPack(
      fmc541Pack,
      validFmcInvoice({ total_amount_due: 999 }),
      { asOfDate: '2026-11-20' }
    );
    return `${r.verdict}:${r.voidable ? 'VOIDABLE' : 'NON_VOIDABLE'}`;
  });

  // UCP 600 (3 fixtures)
  await check('V2-UCP-01', 'ucp600', 'Compliant N-file LC bundle', 'PASS', async () =>
    (await evaluatePolicyPack(ucp600Pack, validUcpPacket())).verdict
  );
  await check('V2-UCP-02', 'ucp600', 'Art. 28 under-insured CIF (<110%)', 'FAIL', async () =>
    (
      await evaluatePolicyPack(
        ucp600Pack,
        validUcpPacket({
          insurance: {
            issuer_name: 'Ping An Marine',
            issue_date: '2026-11-07',
            effective_date: '2026-11-07',
            currency: 'USD',
            insured_amount: 100000,
            goods_description: 'Photovoltaic Solar Panels',
          },
        })
      )
    ).verdict
  );
  await check('V2-UCP-03', 'ucp600', 'Art. 14(c) late presentation (>21 days)', 'FAIL', async () =>
    (
      await evaluatePolicyPack(
        ucp600Pack,
        validUcpPacket({ presentation_date: '2026-12-05' })
      )
    ).verdict
  );

  // PINT AE v1.0.5 Nov 2026 deltas (3 fixtures)
  const basePint: PintAePayload = {
    docType: 'PINT_AE_INVOICE',
    invoiceNumber: 'AE-2026-1001',
    issueDate: '2026-11-20',
    issueTime: '14:30:00+04:00',
    dueDate: '2026-12-20',
    typeCode: '380',
    btae02Flag: '00000000',
    currency: 'AED',
    sellerName: 'Emirates Logistics LLC',
    sellerTrn15: '100123456789012',
    buyerName: 'Dubai Retail PJSC',
    buyerTrn15: '100987654321098',
    buyerIsB2B: true,
    lines: [
      { description: 'Container Freight Services', quantity: 2, unitPrice: 500, lineTotal: 1000, vatRate: 5, vatCategory: 'S' },
    ],
    netTotal: 1000,
    vatTotal: 50,
    grossTotal: 1050,
  };
  await check('V2-PINT-01', 'pint-ae', 'Valid PINT AE v1.0.5 + +04:00 issueTime', 'PASS', async () =>
    (await evaluatePolicyPack(pintAePack, basePint)).verdict
  );
  await check('V2-PINT-02', 'pint-ae', 'Dummy TRN 9900000098 rejected on taxable invoice', 'FAIL', async () =>
    (await evaluatePolicyPack(pintAePack, { ...basePint, sellerTrn15: '100009900000098' })).verdict
  );
  await check('V2-PINT-03', 'pint-ae', 'Non-UAE timezone issueTime rejected (ibr-190-ae)', 'FAIL', async () =>
    (await evaluatePolicyPack(pintAePack, { ...basePint, issueTime: '14:30:00Z' })).verdict
  );

  // Three-Way Match (2 fixtures)
  const freightOk: ThreeWayMatchPayload = {
    mode: 'freight',
    currency: 'USD',
    invoice_number: 'FRT-2026-01',
    freight: {
      rate_con: { base_rate: 2400, weight_or_units: 12000, approved_accessorials: [] },
      bol: { bol_number: 'BL-9001', weight_or_units: 12000 },
      invoice: { bol_number: 'BL-9001', base_rate: 2400, weight_or_units: 12000, accessorials: [], total_amount: 2400 },
    },
  };
  await check('V2-3WM-01', 'three-way-match', 'Matching freight RateCon/BoL/Invoice', 'PASS', async () =>
    (await evaluatePolicyPack(threeWayMatchPack, freightOk)).verdict
  );
  const retailBad: ThreeWayMatchPayload = {
    mode: 'retail_1p',
    currency: 'USD',
    invoice_number: 'RET-1P-99',
    retail_1p: {
      po_number: 'PO-1P-99',
      pod: { signed: false },
      lines: [
        { sku: 'SKU-1', po_qty: 100, po_unit_price: 50, asn_qty: 90, pod_qty: 90, invoiced_qty: 100, invoiced_unit_price: 50 },
      ],
    },
  };
  await check('V2-3WM-02', 'three-way-match', 'Retail 1P missing POD signature & shortage', 'FAIL', async () =>
    (await evaluatePolicyPack(threeWayMatchPack, retailBad)).verdict
  );

  // NAIC MPCI (1 fixture)
  const mpciOk: NaicMpciPayload = {
    hsCode: '84818099',
    originCountryIso2: 'AE',
    declaredCustomsValue: 25000,
    shipperName: 'Al Noor Exports',
    consigneeName: 'Rotterdam Imports BV',
  };
  await check('V2-MPCI-01', 'naic-mpci', 'Valid NAIC MPCI customs filing', 'PASS', async () =>
    (await evaluatePolicyPack(naicMpciPack, mpciOk)).verdict
  );

  // RFC 6962 Transparency Log (2 fixtures)
  await check('V2-MERKLE-01', 'transparency-log', 'RFC 6962 inclusion proof verify (n=7, idx=4)', 'PASS', async () => {
    const leaves = Array.from({ length: 7 }, (_, i) => ({ seq: i, hash: `leaf-${i}` }));
    const proof = await generateInclusionProof(leaves, 4);
    const ok = await verifyInclusionProof(leaves[4], proof);
    return ok ? 'PASS' : 'FAIL';
  });
  await check('V2-MERKLE-02', 'transparency-log', 'RFC 6962 consistency proof verify (m=3 -> n=7)', 'PASS', async () => {
    const leaves = Array.from({ length: 7 }, (_, i) => ({ seq: i, hash: `leaf-${i}` }));
    const t3 = await buildMerkleTree(leaves.slice(0, 3));
    const t7 = await buildMerkleTree(leaves);
    const proof = await generateConsistencyProof(leaves, 3);
    const ok = await verifyConsistencyProof(3, t3.rootHash, 7, t7.rootHash, proof);
    return ok ? 'PASS' : 'FAIL';
  });

  const v2Passed = v2Results.filter((r) => r.passed).length;
  const v2Failed = v2Results.length - v2Passed;
  const corePassed = coreReport.results.filter((r) => r.passed).length;
  const coreFailed = coreReport.results.length - corePassed;
  const totalFixtures = coreReport.fixture_count + v2Results.length;
  const passedFixtures = corePassed + v2Passed;
  const failedFixtures = coreFailed + v2Failed;

  return {
    schema: 'sentinel-golden-benchmark/v2',
    corpus_label: 'Synthetic Golden Corpus',
    disclaimer:
      'Measured on deterministic synthetic fixtures only. Not an external FTA certification, third-party audit, legal advice, or real-world banking accuracy claim.',
    total_fixtures: totalFixtures,
    passed_fixtures: passedFixtures,
    failed_fixtures: failedFixtures,
    pass_rate_pct: Math.round((passedFixtures / totalFixtures) * 10000) / 100,
    core_benchmark: coreReport,
    v2_multipack: {
      total: v2Results.length,
      passed: v2Passed,
      failed: v2Failed,
      results: v2Results,
    },
    generated_at: options.generatedAt ?? new Date().toISOString(),
    node_version: options.nodeVersion ?? 'unknown',
  };
}
