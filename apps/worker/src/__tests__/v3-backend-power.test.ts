import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateTenantApiKey, TenantApiKeyStore } from '../auth';
import { resetCasesStoreForTests } from '../cases';
import { createClearingRouter, resetClearingStoreForTests } from '../clearing';
import { executeExtraction } from '../extract';
import app, { type Env } from '../index';
import { bytesToHex } from '../../../../packages/core/src/jcs';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const INGEST_SECRET = 'whsec_test_ingest_secret_v3_0001';
const SUPABASE_SECRET = 'sb_secret_test_non_jwt_key_never_bearer';

async function hmacSha256Header(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return `sha256=${bytesToHex(new Uint8Array(sig))}`;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    GEMINI_API_KEY: 'test-gemini-key-v3',
    INGEST_WEBHOOK_SECRET: INGEST_SECRET,
    ...overrides,
  };
}

beforeEach(() => {
  resetClearingStoreForTests();
  resetCasesStoreForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Sentinel Gateway v3.0.0 Backend Recovery Power', () => {
  describe('1. Zero-LLM deterministic fast path on /v1/extract', () => {
    it('parses JSON, CSV, XML/UBL, and key:value bills with zero LLM calls', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch');

      // JSON trade doc
      const jsonInput = JSON.stringify({
        docType: 'PINT_AE_INVOICE',
        invoiceNumber: 'INV-JSON-001',
        issueDate: '2026-12-01',
        dueDate: '2026-12-31',
        typeCode: '380',
        currency: 'AED',
        sellerName: 'Acme Trade LLC',
        sellerTrn15: '100123456789012',
        buyerName: 'Dubai Imports PJSC',
        lines: [
          {
            description: 'Advisory',
            quantity: 1,
            unitPrice: 1000,
            lineTotal: 1000,
            vatRate: 5,
            vatCategory: 'S',
          },
        ],
        netTotal: 1000,
        vatTotal: 50,
        grossTotal: 1050,
      });
      const jsonRes = await executeExtraction({ rawText: jsonInput }, makeEnv());
      expect(jsonRes.ok).toBe(true);
      if (jsonRes.ok) {
        expect(jsonRes.extraction_mode).toBe('deterministic_fast_path');
        expect(jsonRes.parsed_format).toBe('json');
        expect(jsonRes.attempt_count).toBe(0);
        expect(jsonRes.fallback_triggered).toBe(false);
        expect(jsonRes.fallback_reason).toBeNull();
        expect(jsonRes.primary_http_status).toBeNull();
        expect(jsonRes.status).toBe('PASS');
        expect(jsonRes.ubl_xml).toContain('<Invoice');
      }

      // CSV invoice row
      const csvInput = [
        'invoice_number,issue_date,currency,seller_name,seller_trn15,buyer_name,net_total,vat_total,gross_total,due_date',
        'INV-CSV-002,2026-12-05,AED,Gulf Corp,100123456789012,Emirates Buyer,2000,100,2100,2026-12-20',
      ].join('\n');
      const csvRes = await executeExtraction({ rawText: csvInput }, makeEnv());
      expect(csvRes.ok).toBe(true);
      if (csvRes.ok) {
        expect(csvRes.extraction_mode).toBe('deterministic_fast_path');
        expect(csvRes.parsed_format).toBe('csv');
        expect(csvRes.attempt_count).toBe(0);
        expect(csvRes.status).toBe('PASS');
      }

      // XML/UBL snippet
      const xmlInput = `<Invoice>
        <cbc:ID>INV-XML-003</cbc:ID>
        <cbc:IssueDate>2026-12-10</cbc:IssueDate>
<cbc:DueDate>2026-12-30</cbc:DueDate>
        <cbc:DocumentCurrencyCode>AED</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty>
          <cac:PartyName><cbc:Name>XML Supplier LLC</cbc:Name></cac:PartyName>
          <cac:PartyTaxScheme><cbc:CompanyID>100123456789012</cbc:CompanyID></cac:PartyTaxScheme>
        </cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty>
          <cac:PartyName><cbc:Name>XML Buyer PJSC</cbc:Name></cac:PartyName>
        </cac:AccountingCustomerParty>
        <cac:TaxTotal><cbc:TaxAmount>25.00</cbc:TaxAmount></cac:TaxTotal>
        <cac:LegalMonetaryTotal>
          <cbc:TaxExclusiveAmount>500.00</cbc:TaxExclusiveAmount>
          <cbc:TaxInclusiveAmount>525.00</cbc:TaxInclusiveAmount>
        </cac:LegalMonetaryTotal>
      </Invoice>`;
      const xmlRes = await executeExtraction({ rawText: xmlInput }, makeEnv());
      expect(xmlRes.ok).toBe(true);
      if (xmlRes.ok) {
        expect(xmlRes.extraction_mode).toBe('deterministic_fast_path');
        expect(xmlRes.parsed_format).toBe('xml');
        expect(xmlRes.attempt_count).toBe(0);
        expect(xmlRes.status).toBe('PASS');
      }

      // Key:value plain-text carrier bill
      const kvInput = [
        'Invoice Number: DD-2026-9910',
        'BoL: MAEU987654321',
        'Container: CSQU3054383',
        'Total Due: USD 4250.00',
        'Last Charge Date: 2026-10-10',
        'Invoice Date: 2026-11-20',
      ].join('\n');
      const kvRes = await executeExtraction({ rawText: kvInput }, makeEnv());
      expect(kvRes.ok).toBe(true);
      if (kvRes.ok) {
        expect(kvRes.extraction_mode).toBe('deterministic_fast_path');
        expect(kvRes.parsed_format).toBe('key_value');
        expect(kvRes.attempt_count).toBe(0);
      }

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('exposes fallback_reason, primary_http_status, stage_ms, and Server-Timing when Gemini primary falls back', async () => {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('not found', { status: 404 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        document: {
                          docType: 'PINT_AE_INVOICE',
                          invoiceNumber: 'INV-FB-1',
                          issueDate: '2026-12-01',
                          typeCode: '380',
                          currency: 'AED',
                          sellerName: 'Test Seller',
                          sellerTrn15: '100123456789012',
                          buyerName: 'Test Buyer',
                          lines: [
                            { description: 'Svc', quantity: 1, unitPrice: 100, lineTotal: 100, vatRate: 5, vatCategory: 'S' },
                          ],
                          netTotal: 100,
                          vatTotal: 5,
                          grossTotal: 105,
                        },
                        extracted_tuples: [
                          { field_name: 'invoiceNumber', value: 'INV-FB-1', page: 1, bbox: [10, 10, 30, 80], confidence: 0.95, source_quote: 'INV-FB-1' },
                        ],
                      }),
                    },
                  ],
                },
              ],
            }),
            { status: 200 }
          )
        );

      const res = await app.request(
        'https://sentinel.test/v1/extract',
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: 'Unstructured invoice scan needing LLM fallback',
        },
        makeEnv()
      );
      expect(res.status).toBe(200);
      const timing = res.headers.get('Server-Timing') ?? '';
      expect(timing).toContain('firewall;dur=');
      expect(timing).toContain('dedupe_check;dur=');
      expect(timing).toContain('fast_path;dur=');
      expect(timing).toContain('llm_extract;dur=');
      expect(timing).toContain('normalize;dur=');

      const json = (await res.json()) as Record<string, unknown>;
      expect(json.extraction_mode).toBe('gemini_fallback');
      expect(json.model).toBe('gemini-3.5-flash-lite');
      expect(json.model_used).toBe('gemini-3.5-flash-lite');
      expect(json.fallback).toBe(true);
      expect(json.fallback_triggered).toBe(true);
      expect(json.fallback_reason).toBe('http_404');
      expect(json.primary_http_status).toBe(404);
      expect(typeof json.stage_ms).toBe('object');
    });

    it('emits real SSE frames when ?stream=1 is requested on /v1/extract', async () => {
      const res = await app.request(
        'https://sentinel.test/v1/extract?stream=1',
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: [
            'Invoice Number: INV-SSE-001',
            'BoL: MAEU001',
            'Container: CSQU3054383',
            'Total Due: USD 950.00',
          ].join('\n'),
        },
        makeEnv()
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('text/event-stream');
      const body = await res.text();
      expect(body).toContain('event: firewall');
      expect(body).toContain('event: dedupe_check');
      expect(body).toContain('event: fast_path');
      expect(body).toContain('event: llm_extract');
      expect(body).toContain('event: normalize');
      expect(body).toContain('event: complete');
    });
  });

  describe('2. Multi-document bundle cross-check (POST /v1/bundles/audit)', () => {
    it('rejects empty or > 5 document bundles with HTTP 400', async () => {
      const emptyRes = await app.request(
        'https://sentinel.test/v1/bundles/audit',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documents: [] }),
        },
        makeEnv()
      );
      expect(emptyRes.status).toBe(400);

      const sixDocs = Array.from({ length: 6 }, (_, i) => ({
        role: `doc_${i}`,
        payload: { invoice_number: `INV-${i}` },
      }));
      const tooManyRes = await app.request(
        'https://sentinel.test/v1/bundles/audit',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documents: sixDocs }),
        },
        makeEnv()
      );
      expect(tooManyRes.status).toBe(400);
    });

    it('detects ISO 6346 bad check digit, conflicting container/BoL/SCAC/total, § 541.7 overdue, and invalid TRN/IBAN', async () => {
      const res = await app.request(
        'https://sentinel.test/v1/bundles/audit',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pack_id: 'fmc541',
            tenant_id: TENANT_A,
            as_of_date: '2026-12-20',
            documents: [
              {
                role: 'invoice',
                filename: 'dd-inv.json',
                payload: {
                  invoice_number: 'DD-5001',
                  issuer_name: 'Ocean Line A',
                  bol_number: 'BOL-AAA',
                  container_number: 'CSQU3054384', // bad check digit (expected 3)
                  scac_code: 'MA12', // invalid SCAC
                  port_of_loading: 'CNSHA',
                  port_of_discharge: 'USLAX',
                  currency: 'USD',
                  total_amount_due: 5200,
                  last_charge_date: '2026-10-01',
                  invoice_date: '2026-11-20', // 50 days > 30 days § 541.7
                  sellerTrn15: '20012345678901', // invalid TRN
                  iban: 'AE080331234567890123456', // invalid MOD-97
                },
              },
              {
                role: 'bill_of_lading',
                filename: 'bol.json',
                payload: {
                  bol_number: 'BOL-BBB',
                  container_number: 'CSQU3054383',
                  scac_code: 'MAEU',
                  port_of_loading: 'CNSHA',
                  port_of_discharge: 'USLGB',
                  currency: 'USD',
                  total_amount_due: 4800,
                },
              },
            ],
          }),
        },
        makeEnv()
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        ok: boolean;
        case_id: string;
        discrepancies: Array<{ code: string }>;
        reference_validations: {
          containers: Array<{ valid: boolean }>;
          scac_codes: Array<{ valid: boolean }>;
          trns: Array<{ valid: boolean }>;
          ibans: Array<{ valid: boolean }>;
        };
        deadlines: { isIssuanceOverdue: boolean };
        dispute_packet_url: string;
        deadline_ics_url: string;
      };
      expect(json.ok).toBe(true);
      const codes = json.discrepancies.map((d) => d.code);
      expect(codes).toContain('ISO6346_CHECK_DIGIT_INVALID');
      expect(codes).toContain('CROSS_DOC_CONTAINER_MISMATCH');
      expect(codes).toContain('SCAC_CODE_INVALID');
      expect(codes).toContain('CROSS_DOC_SCAC_MISMATCH');
      expect(codes).toContain('CROSS_DOC_BOL_MISMATCH');
      expect(codes).toContain('CROSS_DOC_POD_MISMATCH');
      expect(codes).toContain('FMC_541_7_ISSUANCE_OVERDUE');
      expect(codes).toContain('CROSS_DOC_TOTAL_MISMATCH');
      expect(codes).toContain('MISSING_COMPANION_DOCS');
      expect(codes).toContain('UAE_TRN_INVALID');
      expect(codes).toContain('IBAN_MOD97_INVALID');
      expect(json.deadlines.isIssuanceOverdue).toBe(true);
      expect(json.dispute_packet_url).toContain(json.case_id);
      expect(json.deadline_ics_url).toContain(json.case_id);
    });
  });

  describe('3. Dispute packet (JSON, HTML, CRLF-sanitized .eml) and RFC 5545 .ics', () => {
    it('renders CSP-hardened HTML, CRLF-sanitized .eml with X-Unsent: 1, and valid .ics', async () => {
      const createRes = await app.request(
        'https://sentinel.test/v1/cases',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenant_id: TENANT_A,
            invoice_number: 'INV-DISPUTE-77',
            pack_id: 'fmc541',
            currency: 'USD',
            exposure_amount: 3450,
            counterparty: 'Example Ocean Carrier',
            verdict: 'FAIL',
            voidable: true,
            deadlines: {
              issuanceDeadline: '2026-11-15',
              disputeDeadline: '2026-12-28',
              carrierResponseDeadline: null,
              daysElapsed: 35,
              daysRemaining: 8,
              isIssuanceOverdue: true,
              isDisputeOverdue: false,
              isResponseOverdue: false,
            },
            findings: [
              {
                ruleId: 'FMC-541.6(e)(1)',
                clause: '46 CFR § 541.6(e)(1)',
                severity: 'VOIDABLE',
                message: 'Missing required compliance certification.',
              },
            ],
          }),
        },
        makeEnv()
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { case: { case_id: string } };
      const caseId = created.case.case_id;

      // HTML dossier
      const htmlRes = await app.request(
        `https://sentinel.test/v1/cases/${caseId}/dispute-packet?format=html`,
        { method: 'POST' },
        makeEnv()
      );
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
      const html = await htmlRes.text();
      expect(html).toContain('v3.0');
      expect(html).toContain('#0B0D11');
      expect(html).toContain('#F5F6F8');
      expect(html).toContain('NOT legal advice');
      expect(html.toLowerCase()).not.toContain('onclick=');

      // EML with CRLF injection attempt
      const emlRes = await app.request(
        `https://sentinel.test/v1/cases/${caseId}/dispute-packet?format=eml`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: 'disputes@carrier.test\r\nBcc: evil@attacker.test',
            subject: 'Inquiry\r\nInjected-Header: pwned',
            cc: 'team@company.test\nX-Evil: 1',
            reply_to: 'ap@company.test\0\r\nCc: bad@bad.test',
          }),
        },
        makeEnv()
      );
      expect(emlRes.status).toBe(200);
      expect(emlRes.headers.get('Content-Type')).toBe('message/rfc822; charset=utf-8');
      expect(emlRes.headers.get('Content-Disposition')).toContain('.eml');
      const eml = await emlRes.text();
      expect(eml).toContain('X-Unsent: 1');
      expect(eml).not.toContain('\r\nBcc:');
      expect(eml).not.toContain('\r\nInjected-Header:');
      expect(eml).not.toContain('\r\nX-Evil:');
      expect(eml).not.toContain('\0');

      // RFC 5545 .ics
      const icsRes = await app.request(
        `https://sentinel.test/v1/cases/${caseId}/deadline.ics`,
        { method: 'GET' },
        makeEnv()
      );
      expect(icsRes.status).toBe(200);
      expect(icsRes.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
      const ics = await icsRes.text();
      expect(ics).toContain('BEGIN:VCALENDAR');
      expect(ics).toContain('VERSION:2.0');
      expect(ics).toContain('BEGIN:VEVENT');
      expect(ics).toContain('DTSTART;VALUE=DATE:20261228');
      expect(ics).toContain('END:VEVENT');
      expect(ics).toContain('END:VCALENDAR');
    });
  });

  describe('4. Cases Portfolio CRUD, currency honesty, qa_smoke exclusion, transitions & L1-miss hydration', () => {
    it('never stores USD in penalty_exposure_aed, enforces sb_secret_ apikey-only, isolates tenants, excludes qa_smoke, and validates state machine', async () => {
      const capturedBodies: Array<Record<string, unknown>> = [];
      const capturedAuthHeaders: Array<string | null> = [];
      const capturedApiKeys: Array<string | null> = [];

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        capturedAuthHeaders.push(headers.get('Authorization'));
        capturedApiKeys.push(headers.get('apikey'));

        if (init?.method === 'POST' && url.includes('/rest/v1/compliance_passports')) {
          const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
          capturedBodies.push(parsed);
          return new Response(JSON.stringify([{ id: parsed.id ?? '33333333-3333-4333-8333-333333333333' }]), { status: 201 });
        }
        if (init?.method === 'PATCH' && url.includes('/rest/v1/compliance_passports')) {
          return new Response(JSON.stringify([{ id: '33333333-3333-4333-8333-333333333333' }]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      });

      const dbEnv = makeEnv({
        SUPABASE_URL: 'https://supabase.test',
        SUPABASE_SERVICE_ROLE_KEY: SUPABASE_SECRET,
      });

      // Save USD case (Tenant A)
      const usdRes = await app.request(
        'https://sentinel.test/v1/cases',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenant_id: TENANT_A,
            invoice_number: 'INV-USD-100',
            currency: 'USD',
            exposure_amount: 4000,
            case_source: 'live',
          }),
        },
        dbEnv
      );
      expect(usdRes.status).toBe(201);
      const usdCaseId = ((await usdRes.json()) as { case: { case_id: string } }).case.case_id;

      // Save AED case (Tenant A)
      await app.request(
        'https://sentinel.test/v1/cases',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenant_id: TENANT_A,
            invoice_number: 'INV-AED-200',
            currency: 'AED',
            exposure_amount: 10000,
            case_source: 'live',
          }),
        },
        dbEnv
      );

      // Save qa_smoke case (must be excluded by default)
      await app.request(
        'https://sentinel.test/v1/cases',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenant_id: TENANT_A,
            invoice_number: 'INV-QA-999',
            currency: 'USD',
            exposure_amount: 99999,
            case_source: 'qa_smoke',
          }),
        },
        dbEnv
      );

      // Save Tenant B case (must be isolated)
      await app.request(
        'https://sentinel.test/v1/cases',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenant_id: TENANT_B,
            invoice_number: 'INV-OTHER-TENANT',
            currency: 'USD',
            exposure_amount: 5555,
            case_source: 'live',
          }),
        },
        dbEnv
      );

      // Verify ZERO USD stored in penalty_exposure_aed AND sb_secret_ strictly in apikey header!
      const usdInsert = capturedBodies.find((b) => b.invoice_number === 'INV-USD-100');
      const aedInsert = capturedBodies.find((b) => b.invoice_number === 'INV-AED-200');
      expect(usdInsert?.penalty_exposure_aed).toBe(0);
      expect(aedInsert?.penalty_exposure_aed).toBe(10000);
      expect(capturedApiKeys.every((k) => k === SUPABASE_SECRET)).toBe(true);
      expect(capturedAuthHeaders.every((a) => a === null)).toBe(true);

      // List Tenant A (qa_smoke excluded by default)
      const listRes = await app.request(
        `https://sentinel.test/v1/cases?tenant_id=${TENANT_A}`,
        { method: 'GET' },
        dbEnv
      );
      const listJson = (await listRes.json()) as {
        rollups: {
          total_cases: number;
          total_audited_exposure_usd: number;
          total_audited_exposure_aed: number;
          empty: boolean;
        };
      };
      expect(listJson.rollups.total_cases).toBe(2);
      expect(listJson.rollups.total_audited_exposure_usd).toBe(4000);
      expect(listJson.rollups.total_audited_exposure_aed).toBe(10000);
      expect(listJson.rollups.empty).toBe(false);

      // With include_qa=true
      const listQaRes = await app.request(
        `https://sentinel.test/v1/cases?tenant_id=${TENANT_A}&include_qa=true`,
        { method: 'GET' },
        dbEnv
      );
      const listQaJson = (await listQaRes.json()) as { rollups: { total_cases: number } };
      expect(listQaJson.rollups.total_cases).toBe(3);

      // Valid transition: audited -> disputed -> settled
      const toDisputed = await app.request(
        `https://sentinel.test/v1/cases/${usdCaseId}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'disputed', tenant_id: TENANT_A, notes: 'Sent packet' }),
        },
        dbEnv
      );
      expect(toDisputed.status).toBe(200);

      const toSettled = await app.request(
        `https://sentinel.test/v1/cases/${usdCaseId}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'settled', tenant_id: TENANT_A, recovered_amount: 3800 }),
        },
        dbEnv
      );
      expect(toSettled.status).toBe(200);

      // Invalid transition from terminal state -> 409
      const badTransition = await app.request(
        `https://sentinel.test/v1/cases/${usdCaseId}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'disputed', tenant_id: TENANT_A }),
        },
        dbEnv
      );
      expect(badTransition.status).toBe(409);

      // Bogus status -> 400
      const bogusStatus = await app.request(
        `https://sentinel.test/v1/cases/${usdCaseId}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'invented_state', tenant_id: TENANT_A }),
        },
        dbEnv
      );
      expect(bogusStatus.status).toBe(400);
    });

    it('hydrates case on L1 cache miss across isolates from Supabase', async () => {
      resetCasesStoreForTests();
      const fakeRow = {
        id: '44444444-4444-4444-8444-444444444444',
        tenant_id: TENANT_A,
        invoice_number: 'INV-HYDRATED-01',
        doc_type: 'fmc541',
        status: 'FAIL',
        penalty_exposure_aed: 0,
        cpu_ms: 1.2,
        source: 'workflow',
        sha256_manifest: 'a'.repeat(64),
        manifest_payload: {
          case_id: 'case_remote_01',
          runId: 'run_remote_01',
          currency: 'USD',
          exposure_amount: 7200,
          workflow_status: 'audited',
          case_source: 'live',
          findings: [
            { ruleId: 'FMC-541.6(d)', clause: '46 CFR § 541.6(d)', severity: 'VOIDABLE', message: 'Missing dispute contact.' },
          ],
        },
        created_at: '2026-12-20T00:00:00.000Z',
      };

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/rest/v1/compliance_passports') && url.includes('case_remote_01')) {
          return new Response(JSON.stringify([fakeRow]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      });

      const dbEnv = makeEnv({
        SUPABASE_URL: 'https://supabase.test',
        SUPABASE_SERVICE_ROLE_KEY: SUPABASE_SECRET,
      });
      const detailRes = await app.request(
        `https://sentinel.test/v1/cases/case_remote_01?tenant_id=${TENANT_A}`,
        { method: 'GET' },
        dbEnv
      );
      expect(detailRes.status).toBe(200);
      const detailJson = (await detailRes.json()) as { case: { invoice_number: string; exposure_amount: number; currency: string } };
      expect(detailJson.case.invoice_number).toBe('INV-HYDRATED-01');
      expect(detailJson.case.exposure_amount).toBe(7200);
      expect(detailJson.case.currency).toBe('USD');
    });
  });

  describe('5. Signed inbound auto-audit (POST /v1/ingest/inbound)', () => {
    it('fails closed 401 without valid HMAC or API key, and succeeds with valid HMAC or tenant x-api-key', async () => {
      const payload = JSON.stringify({
        message_id: 'msg-v3-001',
        from: 'carrier@oceanline.test',
        subject: 'Demurrage Invoice DD-8801',
        text: [
          'Invoice Number: DD-8801',
          'BoL: MAEU555666',
          'Container: CSQU3054383',
          'Total Due: USD 2100.00',
          'Last Charge Date: 2026-10-01',
          'Invoice Date: 2026-11-15',
        ].join('\n'),
      });

      // Missing auth -> 401
      const unauthRes = await app.request(
        'https://sentinel.test/v1/ingest/inbound',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        },
        makeEnv()
      );
      expect(unauthRes.status).toBe(401);

      // Bad HMAC -> 401
      const badHmacRes = await app.request(
        'https://sentinel.test/v1/ingest/inbound',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Ingest-Signature': 'sha256=' + '0'.repeat(64),
          },
          body: payload,
        },
        makeEnv()
      );
      expect(badHmacRes.status).toBe(401);

      // Valid HMAC -> 200
      const sig = await hmacSha256Header(INGEST_SECRET, payload);
      const hmacRes = await app.request(
        'https://sentinel.test/v1/ingest/inbound',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Ingest-Signature': sig,
          },
          body: payload,
        },
        makeEnv()
      );
      expect(hmacRes.status).toBe(200);
      const hmacJson = (await hmacRes.json()) as {
        ok: boolean;
        case_id: string;
        extraction_mode: string;
        dispute_packet_url: string;
        deadline_ics_url: string;
      };
      expect(hmacJson.ok).toBe(true);
      expect(hmacJson.extraction_mode).toBe('deterministic_fast_path');
      expect(hmacJson.dispute_packet_url).toContain(hmacJson.case_id);
      expect(hmacJson.deadline_ics_url).toContain(hmacJson.case_id);

      // Valid tenant x-api-key via injected TenantApiKeyStore -> 200
      const keyStore = new TenantApiKeyStore();
      const generated = await generateTenantApiKey({
        tenantId: TENANT_A,
        env: 'live',
        scopes: ['scan'],
        label: 'inbound-test',
      });
      keyStore.add(generated.record);

      const testApp = new Hono<{ Bindings: Env }>();
      testApp.route('/', createClearingRouter({ apiKeyStore: keyStore }) as unknown as Hono<{ Bindings: Env }>);

      const apiKeyRes = await testApp.request(
        'https://sentinel.test/v1/ingest/inbound',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': generated.plaintextKey,
          },
          body: payload,
        },
        makeEnv()
      );
      expect(apiKeyRes.status).toBe(200);
      const apiKeyJson = (await apiKeyRes.json()) as { ok: boolean; case_id: string };
      expect(apiKeyJson.ok).toBe(true);
    });
  });

  describe('6. Shareable proof page v3.0.0 tokens', () => {
    it('serves /r/:token HTML with v3.0 neutral tokens and strict CSP', async () => {
      const scanRes = await app.request(
        'https://sentinel.test/v1/scan/fmc541',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'full',
            invoice: {
              invoice_number: 'FMC-TOKEN-V3',
              total_amount_due: 1500,
              currency: 'USD',
              last_charge_date: '2026-10-01',
              invoice_date: '2026-11-15',
            },
          }),
        },
        makeEnv()
      );
      expect(scanRes.status).toBe(200);
      const scanJson = (await scanRes.json()) as { share_url: string };

      const htmlRes = await app.request(
        `https://sentinel.test${scanJson.share_url}?format=html`,
        { method: 'GET' },
        makeEnv()
      );
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
      const html = await htmlRes.text();
      expect(html).toContain('v3.0');
      expect(html).toContain('#0B0D11');
      expect(html).toContain('#12151C');
      expect(html).toContain('#F5F6F8');
      expect(html).toContain('#FFFFFF');
    });
  });
});
