import { describe, expect, it } from 'vitest';
import {
  evaluateCorridor,
  routeCorridorPacks,
} from '../corridorRouter';
import {
  FMC541_DRAFT_DISCLAIMER,
  FMC541_EXPOSURE_KEY,
  POLICY_PACK_REGISTRY,
  computeFmc541Clocks,
  fmc541Pack,
  getPolicyPack,
  listPolicyPackMetadata,
  naicMpciPack,
  pintAePack,
  threeWayMatchPack,
  ucp600Pack,
  type Fmc541DisputeDraft,
  type Fmc541Invoice,
  type NaicMpciPayload,
  type PintAePayload,
  type ThreeWayMatchPayload,
  type Ucp600DiscrepancyGraph,
  type Ucp600Packet,
} from '../packs';
import type { PolicyPack } from '../ir';
import { composePolicyPacks, evaluatePolicyPack } from '../solver';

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

function validPintAe(overrides: Partial<PintAePayload> = {}): PintAePayload {
  return {
    docType: 'PINT_AE_INVOICE',
    invoiceNumber: 'AE-2026-1001',
    issueDate: '2026-11-20',
    issueTime: '14:30:00+04:00',
    dueDate: '2026-12-20',
    typeCode: '380',
    currency: 'AED',
    sellerName: 'Emirates Logistics LLC',
    sellerTrn15: '100123456789012',
    buyerName: 'Dubai Retail PJSC',
    buyerTrn15: '100987654321098',
    buyerIsB2B: true,
    lines: [
      {
        description: 'Container Freight Services',
        quantity: 2,
        unitPrice: 500,
        lineTotal: 1000,
        vatRate: 5,
        vatCategory: 'S',
      },
    ],
    netTotal: 1000,
    vatTotal: 50,
    grossTotal: 1050,
    ...overrides,
  };
}

describe('Policy Pack Registry', () => {
  it('exposes all 5 canonical policy packs and metadata', () => {
    expect(Object.keys(POLICY_PACK_REGISTRY).sort()).toEqual([
      'fmc541',
      'naic-mpci',
      'pint-ae',
      'three-way-match',
      'ucp600',
    ]);
    const meta = listPolicyPackMetadata();
    expect(meta).toHaveLength(5);
    for (const m of meta) {
      expect(m.ruleCount).toBeGreaterThan(0);
      expect(getPolicyPack(m.id)?.id).toBe(m.id);
    }
    expect(getPolicyPack('nonexistent')).toBeUndefined();
  });
});

describe('FMC 46 CFR Part 541 Pack', () => {
  it('passes a fully compliant import invoice with dispute draft disclaimer', async () => {
    const res = await evaluatePolicyPack(fmc541Pack, validFmcInvoice(), { asOfDate: '2026-11-20' });
    expect(res.verdict).toBe('PASS');
    expect(res.voidable).toBe(false);
    expect(res.totalExposure).toBe(0);
    expect(res.artifacts.voidable_count).toBe(0);
    const draft = res.artifacts.dispute_draft as Fmc541DisputeDraft;
    expect(draft.disclaimer).toBe(FMC541_DRAFT_DISCLAIMER);
    expect(draft.body).toContain(FMC541_DRAFT_DISCLAIMER);
  });

  it('does NOT enforce vacated § 541.4 for motor_carrier/drayage/nvocc and emits non-voiding ADVISORY', async () => {
    for (const role of ['motor_carrier', 'drayage', 'nvocc', 'other'] as const) {
      const res = await evaluatePolicyPack(
        fmc541Pack,
        validFmcInvoice({ billed_party_role: role }),
        { asOfDate: '2026-11-20' }
      );
      expect(res.verdict).toBe('ADVISORY');
      expect(res.voidable).toBe(false);
      expect(res.findings).toHaveLength(0);
      expect(res.totalExposure).toBe(0);
      expect(res.advisories.some((a) => a.ruleId === 'FMC-541-4-VACATED-PRIVITY')).toBe(true);
    }
  });

  it('flags missing § 541.6(a)-(e) elements and deduplicates totalExposure to invoice total', async () => {
    const bad = validFmcInvoice({
      bol_number: '',
      container_number: '',
      port_of_discharge: '',
      liability_basis: '',
      due_date: '',
      free_time_days_allowed: undefined,
      free_time_start: '',
      free_time_end: '',
      availability_date: '',
      charged_dates: [],
      rate_reference: '',
      daily_rates: [],
      dispute_contact: 'not-a-contact',
      dispute_url: 'ftp://invalid',
      dispute_timeframe_days: 15,
      cert_fmc_compliance: 'Compliant with rules', // missing 545.5
      cert_performance_did_not_cause: false,
      total_amount_due: 1200,
    });
    const res = await evaluatePolicyPack(fmc541Pack, bad, { asOfDate: '2026-11-20' });
    expect(res.verdict).toBe('FAIL');
    expect(res.voidable).toBe(true);
    expect((res.artifacts.voidable_count as number)).toBeGreaterThanOrEqual(15);
    // Crucial: no double-counting across multiple voidable defects on the same invoice!
    expect(res.totalExposure).toBe(1200);
    expect(res.findings.every((f) => f.exposureKey === FMC541_EXPOSURE_KEY)).toBe(true);
  });

  it('enforces § 541.6(c)(3) arithmetic reconciliation within $0.02 tolerance', async () => {
    const withinTol = validFmcInvoice({
      total_amount_due: 525.02,
      daily_rates: [
        { days: 2, rate_per_day: 150, line_total: 300 },
        { days: 1, rate_per_day: 225, line_total: 225 },
      ],
    });
    const passRes = await evaluatePolicyPack(fmc541Pack, withinTol, { asOfDate: '2026-11-20' });
    expect(passRes.verdict).toBe('PASS');

    const overTol = validFmcInvoice({
      total_amount_due: 525.05,
    });
    const failRes = await evaluatePolicyPack(fmc541Pack, overTol, { asOfDate: '2026-11-20' });
    expect(failRes.verdict).toBe('FAIL');
    expect(failRes.findings.some((f) => f.ruleId === 'FMC-541-6-C3-DAILY-RATES-RECON')).toBe(true);
  });

  it('requires earliest_return_date for export shipments and checks § 541.7 30-day clock for VOCC & NVOCC', async () => {
    const expMissingErd = validFmcInvoice({
      shipment_direction: 'export',
      port_of_discharge: undefined,
      availability_date: undefined,
      earliest_return_date: undefined,
    });
    const res1 = await evaluatePolicyPack(fmc541Pack, expMissingErd, { asOfDate: '2026-11-20' });
    expect(res1.findings.some((f) => f.ruleId === 'FMC-541-6-B6-AVAILABILITY-OR-ERD')).toBe(true);
    expect(res1.findings.some((f) => f.ruleId === 'FMC-541-6-A3-POD')).toBe(false);

    // Late VOCC issuance (31 days after last_charge_date)
    const lateVoc = validFmcInvoice({
      issuer_role: 'ocean_carrier',
      last_charge_date: '2026-10-01',
      invoice_date: '2026-11-01',
      due_date: '2026-12-01',
    });
    const res2 = await evaluatePolicyPack(fmc541Pack, lateVoc, { asOfDate: '2026-11-05' });
    expect(res2.voidable).toBe(true);
    expect(res2.findings.some((f) => f.ruleId === 'FMC-541-7-ISSUANCE-CLOCK')).toBe(true);

    // Timely NVOCC pass-through issuance (10 days after underlying_invoice_received_date)
    const nvoccOk = validFmcInvoice({
      issuer_role: 'nvocc',
      last_charge_date: '2026-09-01',
      underlying_invoice_received_date: '2026-11-05',
      invoice_date: '2026-11-15',
      due_date: '2026-12-15',
    });
    const res3 = await evaluatePolicyPack(fmc541Pack, nvoccOk, { asOfDate: '2026-11-20' });
    expect(res3.verdict).toBe('PASS');
  });

  it('computes § 541.8 request/response deadlines and overdue escalation citing FMC Charge Complaint', async () => {
    const overdue = validFmcInvoice({
      invoice_date: '2026-10-01',
      due_date: '2026-10-31',
      last_charge_date: '2026-09-20',
      dispute_request_date: '2026-10-10',
      dispute_resolved: false,
    });
    const clocks = computeFmc541Clocks(overdue, '2026-11-15');
    expect(clocks.request_deadline).toBe('2026-10-31');
    expect(clocks.response_deadline).toBe('2026-11-09');
    expect(clocks.overdue_escalation).toBe(true);
    expect(clocks.escalation_procedure).toContain('no-fee FMC Charge Complaint');

    const res = await evaluatePolicyPack(fmc541Pack, overdue, { asOfDate: '2026-11-15' });
    expect(res.findings.some((f) => f.ruleId === 'FMC-541-8-DISPUTE-CLOCK')).toBe(true);
  });
});

describe('UCP 600 / ISBP 821 Pack', () => {
  it('passes a clean N-file presentation with fee estimate metadata', async () => {
    const res = await evaluatePolicyPack(ucp600Pack, validUcpPacket(), { asOfDate: '2026-11-24' });
    expect(res.verdict).toBe('PASS');
    expect(res.findings).toHaveLength(0);
    expect(res.artifacts.fee_estimate_usd).toEqual({ min_usd: 75, max_usd: 150 });
    expect(res.artifacts.applicable_fee_usd).toEqual({ min_usd: 0, max_usd: 0 });
    const graph = res.artifacts.discrepancy_graph as Ucp600DiscrepancyGraph;
    expect(graph.nodes.length).toBe(7);
    expect(graph.edges).toHaveLength(0);
  });

  it('detects cross-doc discrepancies, builds discrepancy graph edges, amendment patches, and deduplicates exposure', async () => {
    const pkt = validUcpPacket({
      presentation_date: '2026-12-05', // > 21 days after 2026-11-09
      examination_date: '2026-12-16', // > 5 banking days
      refusal_notice_date: '2026-12-16', // > 5 banking days
    });
    pkt.bill_of_lading!.port_of_discharge = 'AEAUH';
    pkt.bill_of_lading!.on_deck = true;
    pkt.bill_of_lading!.gross_weight_kg = 11500;
    pkt.commercial_invoice!.amount = 115000;
    pkt.insurance!.insured_amount = 100000; // < 110%

    const res = await evaluatePolicyPack(ucp600Pack, pkt, { asOfDate: '2026-12-16' });
    expect(res.verdict).toBe('FAIL');
    expect(res.totalExposure).toBe(115000); // deduplicated via ucp600:lc-draw
    expect(res.artifacts.applicable_fee_usd).toEqual({ min_usd: 75, max_usd: 150 });

    const graph = res.artifacts.discrepancy_graph as Ucp600DiscrepancyGraph;
    expect(graph.edges.length).toBe(res.findings.length);
    const patches = res.artifacts.amendment_patches as unknown[];
    expect(patches.length).toBe(res.findings.length);

    const ruleIds = new Set(res.findings.map((f) => f.ruleId));
    expect(ruleIds.has('UCP600-ART-14B')).toBe(true);
    expect(ruleIds.has('UCP600-ART-14C')).toBe(true);
    expect(ruleIds.has('UCP600-ART-14D')).toBe(true);
    expect(ruleIds.has('UCP600-ART-16')).toBe(true);
    expect(ruleIds.has('UCP600-ART-20')).toBe(true);
    expect(ruleIds.has('UCP600-ART-26')).toBe(true);
    expect(ruleIds.has('UCP600-ART-28')).toBe(true);
    expect(ruleIds.has('UCP600-ART-30')).toBe(true);
  });

  it('extends LC expiry on closed weekend banking day (Art. 29)', async () => {
    const pkt = validUcpPacket({
      presentation_date: '2026-12-07', // Monday
      examination_date: '2026-12-08',
    });
    pkt.mt700.expiry_date = '2026-12-05'; // Saturday -> extends to Monday 2026-12-07
    pkt.mt700.latest_shipment_date = '2026-11-25';
    pkt.bill_of_lading!.on_board_date = '2026-11-25';
    pkt.bill_of_lading!.issue_date = '2026-11-25';
    const res = await evaluatePolicyPack(ucp600Pack, pkt, { asOfDate: '2026-12-08' });
    expect(res.findings.some((f) => f.ruleId === 'UCP600-ART-29')).toBe(false);
  });
});

describe('PINT AE v1.0.5 Final (Nov 2026) Pack', () => {
  it('passes valid invoice and emits UBL XML + +04:00 timezone + regulatory context', async () => {
    const res = await evaluatePolicyPack(pintAePack, validPintAe());
    expect(res.verdict).toBe('PASS');
    expect(res.artifacts.timezone).toBe('+04:00');
    expect(typeof res.artifacts.ubl_xml).toBe('string');
    expect(res.artifacts.ubl_xml as string).toContain('urn:peppol:pint:billing-1@ae-1:1.0.5');
    expect(res.artifacts.regulatory).toBeDefined();
  });

  it('enforces ibr-190-ae (+04:00), ibr-178-ae (B2B buyer TRN), BTAE-08 (381/480 reason), and dummy TRN restriction', async () => {
    const bad = validPintAe({
      issueTime: '14:30:00Z',
      typeCode: '381',
      buyerTrn15: undefined,
      buyerIsB2B: true,
      sellerTrn15: '100009900000098',
    });
    const res = await evaluatePolicyPack(pintAePack, bad);
    expect(res.verdict).toBe('FAIL');
    expect(res.artifacts.ubl_xml).toBeNull();
    const ids = new Set(res.findings.map((f) => f.ruleId));
    expect(ids.has('ibr-190-ae')).toBe(true);
    expect(ids.has('ibr-178-ae')).toBe(true);
    expect(ids.has('BTAE-08')).toBe(true);
    expect(ids.has('PINT-AE-DUMMY-TRN')).toBe(true);
  });

  it('allows dummy TRN as ADVISORY when explicitly exempt / non-registered', async () => {
    const exempt = validPintAe({
      typeCode: '480',
      exemptionReasonCode: 'VATEX-AE-LOCAL',
      sellerTrn15: '9900000099',
      buyerTrn15: undefined,
      buyerIsB2B: false,
      isNonRegisteredSeller: true,
      lines: [
        {
          description: 'Exempt financial fee',
          quantity: 1,
          unitPrice: 500,
          lineTotal: 500,
          vatRate: 0,
          vatCategory: 'E',
        },
      ],
      netTotal: 500,
      vatTotal: 0,
      grossTotal: 500,
    });
    const res = await evaluatePolicyPack(pintAePack, exempt);
    expect(res.findings.some((f) => f.ruleId === 'PINT-AE-DUMMY-TRN')).toBe(false);
    expect(res.advisories.some((a) => a.ruleId === 'PINT-AE-DUMMY-TRN')).toBe(true);
  });
});

describe('3-Way Match Pack (Freight & Retail 1P)', () => {
  it('detects freight rate variance, unauthorized accessorial, weight mismatch, and duplicate invoice', async () => {
    const payload: ThreeWayMatchPayload = {
      mode: 'freight',
      invoice_number: 'FRT-77',
      prior_invoice_numbers: ['FRT-77'],
      freight: {
        rate_con: { base_rate: 1200, approved_accessorials: [{ code: 'FSC', amount: 150 }] },
        bol: { bol_number: 'BOL-1', weight_or_units: 10000 },
        invoice: {
          bol_number: 'BOL-1',
          base_rate: 1350,
          weight_or_units: 10500,
          accessorials: [
            { code: 'FSC', amount: 150 },
            { code: 'LUMPER', amount: 250 },
          ],
          total_amount: 1750,
        },
      },
    };
    const res = await evaluatePolicyPack(threeWayMatchPack, payload);
    expect(res.verdict).toBe('FAIL');
    const ids = new Set(res.findings.map((f) => f.ruleId));
    expect(ids.has('3WM-DUPLICATE-INVOICE')).toBe(true);
    expect(ids.has('3WM-FREIGHT-RATE-VARIANCE')).toBe(true);
    expect(ids.has('3WM-FREIGHT-ACCESSORIAL')).toBe(true);
    expect(ids.has('3WM-FREIGHT-WEIGHT')).toBe(true);
  });

  it('detects Retail 1P unsigned POD, price variance, short-ship, and shortage chargeback risk', async () => {
    const payload: ThreeWayMatchPayload = {
      mode: 'retail_1p',
      invoice_number: 'R1P-404',
      retail_1p: {
        po_number: 'PO-991',
        pod: { signed: false },
        lines: [
          {
            sku: 'SKU-A',
            po_qty: 100,
            po_unit_price: 20,
            asn_qty: 95,
            pod_qty: 90,
            invoiced_qty: 100,
            invoiced_unit_price: 22,
          },
        ],
      },
    };
    const res = await evaluatePolicyPack(threeWayMatchPack, payload);
    expect(res.verdict).toBe('FAIL');
    const ids = new Set(res.findings.map((f) => f.ruleId));
    expect(ids.has('3WM-RETAIL-POD-SIGNATURE')).toBe(true);
    expect(ids.has('3WM-RETAIL-PRICE-VARIANCE')).toBe(true);
    expect(ids.has('3WM-RETAIL-QTY-AND-CHARGEBACK')).toBe(true);
    expect(res.artifacts.chargeback_risk_usd).toBe(200); // (100 - 90) * $20
  });
});

describe('NAIC MPCI Pack', () => {
  it('passes valid customs declaration and fails invalid HS / origin / value / parties', async () => {
    const ok: NaicMpciPayload = {
      hsCode: '85414300',
      originCountryIso2: 'CN',
      declaredCustomsValue: 50000,
      shipperName: 'Shenzhen Solar Co',
      consigneeName: 'Gulf Trading LLC',
    };
    expect((await evaluatePolicyPack(naicMpciPack, ok)).verdict).toBe('PASS');

    const bad: NaicMpciPayload = {
      hsCode: '85AB',
      originCountryIso2: 'cn',
      declaredCustomsValue: 0,
      shipperName: '',
      consigneeName: 'X',
    };
    const res = await evaluatePolicyPack(naicMpciPack, bad);
    expect(res.verdict).toBe('FAIL');
    expect(res.findings.length).toBeGreaterThanOrEqual(5);
  });
});

describe('Corridor Router & Multi-Pack Exposure Deduplication', () => {
  it('auto-selects applicable packs based on corridor metadata', () => {
    expect(
      routeCorridorPacks({
        origin_country: 'CN',
        destination_country: 'AE',
        port_of_discharge: 'AEJEA',
        has_lc: true,
        has_demurrage_detention: true,
        has_retail_po: true,
        has_customs_mpci: true,
      })
    ).toEqual(['fmc541', 'ucp600', 'pint-ae', 'three-way-match', 'naic-mpci']);
  });

  it('evaluates routed corridor and deduplicates shared exposure keys across packs', async () => {
    const res = await evaluateCorridor(
      {
        origin_country: 'CN',
        destination_country: 'AE',
        has_demurrage_detention: true,
        has_lc: true,
      },
      {
        fmc541: validFmcInvoice({ bol_number: '', total_amount_due: 500 }),
        ucp600: validUcpPacket(),
        'pint-ae': validPintAe(),
      },
      { asOfDate: '2026-11-20' }
    );
    expect(res.selectedPacks).toEqual(['fmc541', 'ucp600', 'pint-ae']);
    expect(res.skippedPacks).toEqual([]);
    expect(res.verdict).toBe('FAIL');
    expect(res.deduplicatedExposureByCurrency.USD).toBe(500);

    // Explicit cross-pack same-key deduplication verification
    const p1: PolicyPack<null> = {
      id: 'fmc541',
      name: 'P1',
      version: '1',
      authority: 'Test',
      effectiveDate: '2026-01-01',
      defaultCurrency: 'USD',
      disclaimer: 'Test',
      rules: [
        {
          ruleId: 'R1',
          clause: 'C1',
          title: 'T1',
          severity: 'CRITICAL',
          category: 'test',
          exposureKey: 'shipment:INV-1',
          description: 'd1',
          evaluate: () => ({
            status: 'FAIL',
            finding: { verdict: 'FAIL', message: 'm1', exposureAmount: 1000, exposureCurrency: 'USD' },
          }),
        },
      ],
    };
    const p2: PolicyPack<null> = {
      id: 'three-way-match',
      name: 'P2',
      version: '1',
      authority: 'Test',
      effectiveDate: '2026-01-01',
      defaultCurrency: 'USD',
      disclaimer: 'Test',
      rules: [
        {
          ruleId: 'R2',
          clause: 'C2',
          title: 'T2',
          severity: 'CRITICAL',
          category: 'test',
          exposureKey: 'shipment:INV-1',
          description: 'd2',
          evaluate: () => ({
            status: 'FAIL',
            finding: { verdict: 'FAIL', message: 'm2', exposureAmount: 1500, exposureCurrency: 'USD' },
          }),
        },
      ],
    };
    const composed = await composePolicyPacks([
      { pack: p1, payload: null },
      { pack: p2, payload: null },
    ]);
    expect(composed.deduplicatedExposureByCurrency.USD).toBe(1500);
    expect(composed.deduplicatedExposureKeys).toEqual(['USD:shipment:INV-1']);
  });
});
