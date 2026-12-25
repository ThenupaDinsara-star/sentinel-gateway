import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolicyFinding } from '../../../../packages/core/src/ir';
import { bytesToHex } from '../../../../packages/core/src/jcs';
import {
  buildMerkleTree,
  generateConsistencyProof,
} from '../../../../packages/core/src/transparencyLog';
import {
  CLEARING_DISCLAIMER,
  createClearingRouter,
  resetClearingStoreForTests,
  type ClearingEnv,
} from '../clearing';
import { runCounterVerification } from '../counterVerify';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(sig));
}

function makeDefectiveFmcInvoice(overrides: Record<string, unknown> = {}) {
  return {
    invoice_number: 'DEM-2026-0991',
    issuer_name: 'Pacific Container Line',
    issuer_role: 'ocean_carrier',
    billed_party_name: 'Acme Imports LLC',
    billed_party_role: 'consignee',
    currency: 'USD',
    total_amount_due: 4850,
    invoice_date: '2026-12-10',
    last_charge_date: '2026-10-15',
    // Deliberately omit cert_fmc_compliance, cert_performance_did_not_cause,
    // dispute_contact, dispute_url, bol_number, container_number, rate_reference
    ...overrides,
  };
}

function makeCompliantFmcInvoice() {
  return {
    invoice_number: 'DEM-2026-OK01',
    issuer_name: 'Global Line',
    issuer_role: 'ocean_carrier',
    billed_party_name: 'Clean Importer Inc',
    billed_party_role: 'consignee',
    shipment_direction: 'import',
    charge_type: 'demurrage',
    currency: 'USD',
    bol_number: 'BOL123456789',
    container_number: 'MSCU1234567',
    port_of_discharge: 'USLAX',
    liability_basis: 'Consignee under Service Contract SC-2026-01',
    invoice_date: '2026-12-01',
    due_date: '2026-12-31',
    free_time_days_allowed: 4,
    free_time_start: '2026-11-20',
    free_time_end: '2026-11-24',
    availability_date: '2026-11-20',
    charged_dates: ['2026-11-25', '2026-11-26'],
    total_amount_due: 500,
    rate_reference: 'Tariff Rule 12-A https://carrier.example/tariffs/12a',
    daily_rates: [{ date: '2026-11-25', rate_per_day: 250, container_count: 1, line_total: 250 }, { date: '2026-11-26', rate_per_day: 250, container_count: 1, line_total: 250 }],
    dispute_contact: 'disputes@carrier.example',
    dispute_url: 'https://carrier.example/disputes',
    dispute_timeframe_days: 30,
    cert_fmc_compliance: true,
    cert_fmc_compliance_text: 'This invoice complies with 46 CFR Part 541 requirements.',
    cert_performance_did_not_cause: true,
    last_charge_date: '2026-11-26',
  };
}

function makeFinding(overrides: Partial<PolicyFinding> = {}): PolicyFinding {
  return {
    packId: 'fmc541',
    ruleId: 'FMC-541.6(e)(1)',
    clause: '46 CFR § 541.6(e)(1)',
    severity: 'VOIDABLE',
    verdict: 'FAIL',
    message: 'Missing required FMC compliance certification statement.',
    exposureAmount: 4850,
    exposureCurrency: 'USD',
    fieldPath: 'cert_fmc_compliance',
    ...overrides,
  };
}

async function reqJson(
  app: ReturnType<typeof createClearingRouter>,
  path: string,
  init: RequestInit = {},
  env: ClearingEnv = {}
) {
  const res = await app.request(path, init, env);
  const body = await res.json();
  return { res, body: body as Record<string, any> };
}

beforeEach(() => {
  resetClearingStoreForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('counterVerify bounded second-pass verification', () => {
  it('1. disproves missing-field defect deterministically when verbatim quote exists in rawText', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await runCounterVerification(
      {
        findings: [makeFinding()],
        rawText: 'Footer notice: This invoice complies with 46 CFR Part 541 and all applicable FMC billing regulations.',
        thresholdUsd: 1000,
      },
      { GEMINI_API_KEY: 'test-key' }
    );

    expect(result.ran).toBe(true);
    expect(result.mode).toBe('deterministic-only');
    expect(result.disproved_defects).toHaveLength(1);
    expect(result.disproved_defects[0].disproved_by).toBe('deterministic');
    expect(result.disproved_defects[0].verbatim_quote.toLowerCase()).toContain('complies with 46 cfr part 541');
    expect(result.verified_defects).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('2. disproves defect via mocked Gemini thinking_level=minimal store=false when verbatim quote is grounded', async () => {
    const rawText = 'Special endorsement on page 2: Tariff Rule 88-B applies to all chassis detention.';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    results: [
                      {
                        ruleId: 'FMC-CUSTOM-NOTE',
                        disproved: true,
                        verbatim_quote: 'Special endorsement on page 2: Tariff Rule 88-B',
                        reason: 'Endorsement text found on page 2.',
                      },
                    ],
                  }),
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const result = await runCounterVerification(
      {
        findings: [
          makeFinding({
            ruleId: 'FMC-CUSTOM-NOTE',
            clause: '46 CFR § 541.6(c)',
            fieldPath: 'custom_endorsement',
            message: 'Missing custom endorsement reference.',
            exposureAmount: 2500,
          }),
        ],
        rawText,
        thresholdUsd: 1000,
      },
      { GEMINI_API_KEY: 'test-gemini-key' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    expect(body.model).toBe('gemini-helium');
    expect(body.store).toBe(false);
    expect(body.generation_config).toEqual({ thinking_level: 'minimal' });

    expect(result.ran).toBe(true);
    expect(result.mode).toBe('deterministic+gemini');
    expect(result.disproved_defects).toHaveLength(1);
    expect(result.disproved_defects[0].disproved_by).toBe('gemini');
    expect(result.verified_defects).toHaveLength(0);
  });

  it('3. rejects hallucinated Gemini quote not present verbatim in source text', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            results: [
              {
                ruleId: 'FMC-CUSTOM-MISSING',
                disproved: true,
                verbatim_quote: 'Fabricated quote that does not exist anywhere',
                reason: 'Hallucinated match',
              },
            ],
          }),
        }),
        { status: 200 }
      )
    );

    const result = await runCounterVerification(
      {
        findings: [
          makeFinding({
            ruleId: 'FMC-CUSTOM-MISSING',
            fieldPath: 'custom_missing_field',
            message: 'Missing required attestation.',
            exposureAmount: 3000,
          }),
        ],
        rawText: 'Plain invoice body with zero attestation text.',
        thresholdUsd: 1000,
      },
      { GEMINI_API_KEY: 'test-gemini-key' }
    );

    expect(result.disproved_defects).toHaveLength(0);
    expect(result.verified_defects).toHaveLength(1);
  });

  it('4. skips Gemini when remaining budget < 1000ms and skips entirely below thresholdUsd', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const budgetSkipped = await runCounterVerification(
      {
        findings: [makeFinding({ ruleId: 'FMC-BUDGET', fieldPath: 'some_field', exposureAmount: 2000 })],
        rawText: 'Invoice body without matching phrase.',
        elapsedMs: 29_500,
        totalBudgetMs: 30_000,
      },
      { GEMINI_API_KEY: 'test-gemini-key' }
    );
    expect(budgetSkipped.ran).toBe(true);
    expect(budgetSkipped.mode).toBe('budget-skipped');
    expect(budgetSkipped.verified_defects).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    const belowThreshold = await runCounterVerification(
      {
        findings: [makeFinding({ exposureAmount: 500 })],
        rawText: 'Invoice body',
        thresholdUsd: 1000,
      },
      { GEMINI_API_KEY: 'test-gemini-key' }
    );
    expect(belowThreshold.ran).toBe(false);
    expect(belowThreshold.mode).toBe('skipped');
  });
});

describe('Clearing Router v2.0.0', () => {
  it('5. teaser mode exposes Defect #1 FULL, locks #2+, calculates ROI vs $149/$299, and full mode honors ENFORCE_PAID_UNLOCK', async () => {
    const app = createClearingRouter();

    const { res: teaserRes, body: teaser } = await reqJson(app, '/v1/scan/fmc541', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'teaser',
        tier: 'pro',
        tenant_id: TENANT_A,
        invoice: makeDefectiveFmcInvoice(),
      }),
    });
    expect(teaserRes.status).toBe(200);
    expect(teaser.ok).toBe(true);
    expect(teaser.mode).toBe('teaser');
    expect(teaser.access_mode).toBe('teaser');
    expect(teaser.total_unenforceable_usd).toBe(4850);
    expect(teaser.unlock_price_usd).toBe(149);
    expect(teaser.roi_multiple).toBeCloseTo(4850 / 149, 1);
    expect(teaser.visible_defects).toHaveLength(1);
    expect(teaser.locked_defects_count).toBeGreaterThan(0);
    expect(teaser.locked_defects_preview.length).toBe(teaser.locked_defects_count);
    expect(teaser.locked_defects_preview[0].locked).toBe(true);
    expect(teaser.dispute_draft).toBeNull();
    expect(teaser.dispute_draft_locked).toBe(true);
    expect(teaser.disclaimer).toBe(CLEARING_DISCLAIMER);

    // ENFORCE_PAID_UNLOCK default false -> sandbox-open
    const { res: sandboxRes, body: sandbox } = await reqJson(
      app,
      '/v1/clear',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'full',
          invoice: makeDefectiveFmcInvoice(),
        }),
      },
      { ENFORCE_PAID_UNLOCK: 'false' }
    );
    expect(sandboxRes.status).toBe(200);
    expect(sandbox.access_mode).toBe('sandbox-open');
    expect(sandbox.findings.length).toBeGreaterThan(1);
    expect(sandbox.dispute_draft_locked).toBe(false);

    // ENFORCE_PAID_UNLOCK=true -> 402 without unlock token
    const { res: blockedRes, body: blocked } = await reqJson(
      app,
      '/v1/clear/auto',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'full',
          run_id: teaser.run_id,
          invoice: makeDefectiveFmcInvoice(),
        }),
      },
      { ENFORCE_PAID_UNLOCK: 'true' }
    );
    expect(blockedRes.status).toBe(402);
    expect(blocked.access_mode).toBe('paid-required');

    // Non-UUID tenant_id rejected
    const { res: badTenant } = await reqJson(app, '/v1/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenant_id: 'not-a-uuid', invoice: makeDefectiveFmcInvoice() }),
    });
    expect(badTenant.status).toBe(400);
  });

  it('6. Stripe checkout returns honest sandbox-preview without key and real session URL with STRIPE_SECRET_KEY', async () => {
    const app = createClearingRouter();

    const { res: previewRes, body: preview } = await reqJson(app, '/v1/unlock/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ run_id: 'run_123', tier: 'enterprise' }),
    });
    expect(previewRes.status).toBe(200);
    expect(preview.configured).toBe(false);
    expect(preview.mode).toBe('sandbox-preview');
    expect(preview.price_usd).toBe(299);
    expect(preview.checkout_url).toBeNull();

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'cs_test_999', url: 'https://checkout.stripe.com/pay/cs_test_999' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const { res: liveRes, body: live } = await reqJson(
      app,
      '/v1/unlock/checkout',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_id: 'run_123', tier: 'pro' }),
      },
      { STRIPE_SECRET_KEY: 'sk_test_fixture_123' }
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(liveRes.status).toBe(200);
    expect(live.configured).toBe(true);
    expect(live.mode).toBe('stripe-live');
    expect(live.session_id).toBe('cs_test_999');
    expect(live.checkout_url).toBe('https://checkout.stripe.com/pay/cs_test_999');
  });

  it('7. Stripe webhook verifies Web Crypto HMAC-SHA256, rejects expired >300s timestamps, deduplicates replays, and unlocks full report', async () => {
    const app = createClearingRouter();
    const webhookSecret = 'whsec_test_sentinel_secret';
    const env: ClearingEnv = {
      STRIPE_WEBHOOK_SECRET: webhookSecret,
      ENFORCE_PAID_UNLOCK: 'true',
    };

    const { body: teaser } = await reqJson(app, '/v1/scan/fmc541', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'teaser', invoice: makeDefectiveFmcInvoice() }),
    });

    const eventPayload = JSON.stringify({
      id: 'evt_unlock_001',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_unlock_001',
          amount_total: 14900,
          metadata: { run_id: teaser.run_id },
        },
      },
    });

    // Expired timestamp (>300s)
    const oldTs = Math.floor(Date.now() / 1000) - 600;
    const oldSig = await hmacSha256Hex(webhookSecret, `${oldTs}.${eventPayload}`);
    const { res: expiredRes } = await reqJson(
      app,
      '/v1/webhooks/stripe',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${oldTs},v1=${oldSig}`,
        },
        body: eventPayload,
      },
      env
    );
    expect(expiredRes.status).toBe(400);

    // Invalid signature
    const nowTs = Math.floor(Date.now() / 1000);
    const { res: badSigRes } = await reqJson(
      app,
      '/v1/webhooks/stripe',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${nowTs},v1=${'a'.repeat(64)}`,
        },
        body: eventPayload,
      },
      env
    );
    expect(badSigRes.status).toBe(400);

    // Valid signature unlocks run
    const goodSig = await hmacSha256Hex(webhookSecret, `${nowTs}.${eventPayload}`);
    const { res: okRes, body: okBody } = await reqJson(
      app,
      '/v1/webhooks/stripe',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${nowTs},v1=${goodSig}`,
        },
        body: eventPayload,
      },
      env
    );
    expect(okRes.status).toBe(200);
    expect(okBody.unlocked).toBe(true);
    expect(okBody.idempotent_replay).toBe(false);
    expect(typeof okBody.unlock_token).toBe('string');

    // Replay with same event.id is idempotent
    const { res: replayRes, body: replayBody } = await reqJson(
      app,
      '/v1/webhooks/stripe',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${nowTs},v1=${goodSig}`,
        },
        body: eventPayload,
      },
      env
    );
    expect(replayRes.status).toBe(200);
    expect(replayBody.idempotent_replay).toBe(true);

    // Now full mode succeeds with paid-verified!
    const { res: fullRes, body: fullBody } = await reqJson(
      app,
      '/v1/clear',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Unlock-Token': okBody.unlock_token,
        },
        body: JSON.stringify({ mode: 'full', invoice: makeDefectiveFmcInvoice() }),
      },
      env
    );
    expect(fullRes.status).toBe(200);
    expect(fullBody.access_mode).toBe('paid-verified');
  });

  it('8. email ingest enforces HMAC signature and deduplicates by message_id', async () => {
    const app = createClearingRouter();
    const secret = 'ingest_hmac_secret_123';
    const rawBody = JSON.stringify({
      message_id: 'msg-unique-001',
      from: 'ops@shipper.example',
      subject: 'Demurrage Invoice #991',
      invoice: makeDefectiveFmcInvoice(),
    });

    const { res: missingSecretRes } = await reqJson(app, '/v1/ingest/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
    });
    expect(missingSecretRes.status).toBe(503);

    const { res: badSigRes } = await reqJson(
      app,
      '/v1/ingest/email',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ingest-signature': `sha256=${'0'.repeat(64)}`,
        },
        body: rawBody,
      },
      { INGEST_WEBHOOK_SECRET: secret }
    );
    expect(badSigRes.status).toBe(401);

    const sig = await hmacSha256Hex(secret, rawBody);
    const { res: firstRes, body: first } = await reqJson(
      app,
      '/v1/ingest/email',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ingest-signature': `sha256=${sig}`,
        },
        body: rawBody,
      },
      { INGEST_WEBHOOK_SECRET: secret }
    );
    expect(firstRes.status).toBe(200);
    expect(first.deduplicated).toBe(false);
    expect(first.auto_reply_draft.disclaimer).toContain('Not Legal Advice');

    const { res: dupRes, body: dup } = await reqJson(
      app,
      '/v1/ingest/email',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ingest-signature': `sha256=${sig}`,
        },
        body: rawBody,
      },
      { INGEST_WEBHOOK_SECRET: secret }
    );
    expect(dupRes.status).toBe(200);
    expect(dup.deduplicated).toBe(true);
    expect(dup.run_id).toBe(first.run_id);
  });

  it('9. batch evaluates 50 docs cleanly and rejects >50 docs with 400', async () => {
    const app = createClearingRouter();
    const docs = Array.from({ length: 50 }, (_, i) =>
      i % 2 === 0 ? makeCompliantFmcInvoice() : makeDefectiveFmcInvoice({ invoice_number: `INV-${i}` })
    );

    const { res: okRes, body: okBody } = await reqJson(app, '/v1/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pack_id: 'fmc541', documents: docs }),
    });
    expect(okRes.status).toBe(200);
    expect(okBody.summary.total).toBe(50);
    expect(okBody.summary.passed + okBody.summary.failed + okBody.summary.advisory).toBe(50);
    expect(okBody.results).toHaveLength(50);

    const { res: tooManyRes } = await reqJson(app, '/v1/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pack_id: 'fmc541', documents: [...docs, makeCompliantFmcInvoice()] }),
    });
    expect(tooManyRes.status).toBe(400);
  });

  it('10. replay returns zero-LLM Shadow Policy Diff, certificate.html enforces CSP connect-src none, and export/verify/share work', async () => {
    const app = createClearingRouter();
    const { body: created } = await reqJson(app, '/v1/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenant_id: TENANT_A,
        as_of_date: '2026-12-15',
        invoice: makeDefectiveFmcInvoice(),
      }),
    });

    const runId = created.run_id as string;
    const shareToken = created.share_token as string;

    // Replay Shadow Policy Diff
    const { res: replayRes, body: replay } = await reqJson(app, `/v1/runs/${runId}/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payload_override: { cert_fmc_compliance: true, cert_fmc_compliance_text: 'Complies with 46 CFR Part 541.' },
      }),
    });
    expect(replayRes.status).toBe(200);
    expect(replay.diff.llmCallsUsed).toBe(0);
    expect(replay.diff.chainVerified).toBe(true);
    expect(Array.isArray(replay.diff.resolvedFindings)).toBe(true);

    // Offline HTML5 Evidence Certificate
    const certRes = await app.request(`/v1/runs/${runId}/certificate.html`);
    expect(certRes.status).toBe(200);
    expect(certRes.headers.get('content-security-policy')).toContain("connect-src 'none'");
    const certHtml = await certRes.text();
    expect(certHtml).toContain("connect-src 'none'");
    expect(certHtml).toContain(runId);
    expect(certHtml).toContain(created.checkpoint.rootHash);

    // Full JSON export + tenant check
    const { res: expRes, body: exp } = await reqJson(app, `/v1/runs/${runId}/export?tenant_id=${TENANT_A}`);
    expect(expRes.status).toBe(200);
    expect(exp.event_chain_verified).toBe(true);
    const { res: crossTenantRes } = await reqJson(app, `/v1/runs/${runId}/export?tenant_id=${TENANT_B}`);
    expect(crossTenantRes.status).toBe(404);

    // Merkle inclusion proof verification
    const { res: proofRes, body: proofBody } = await reqJson(app, '/v1/proofs/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leaf_payload: exp.leaf_payload,
        proof: exp.merkle_proof,
        checkpoint: exp.checkpoint,
      }),
    });
    expect(proofRes.status).toBe(200);
    expect(proofBody.valid).toBe(true);
    expect(proofBody.proof_valid).toBe(true);
    expect(proofBody.checkpoint_valid).toBe(true);

    // Shareable proof routes
    const { res: verifyRes, body: verifyBody } = await reqJson(app, `/verify/${runId}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyBody.zero_pii_redacted).toBe(true);

    const shareHtmlRes = await app.request(`/r/${shareToken}?format=html`);
    expect(shareHtmlRes.status).toBe(200);
    expect(shareHtmlRes.headers.get('content-security-policy')).toContain("connect-src 'none'");
  });

  it('11. transparency checkpoint, consistency proof verify, patterns honest scope, packs IR, SLA alerts, audit, leads, and OpenAPI 3.1', async () => {
    const app = createClearingRouter();

    // Patterns before any session run -> honestly tagged Synthetic Golden Corpus
    const { body: synPatterns } = await reqJson(app, '/v1/patterns');
    expect(synPatterns.scope).toBe('Synthetic Golden Corpus');
    expect(synPatterns.zeroPiiVerified).toBe(true);

    // Run one clearing evaluation to populate session patterns, audit, transparency log, SLA
    await reqJson(app, '/v1/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenant_id: TENANT_A, invoice: makeDefectiveFmcInvoice() }),
    });

    const { body: sessionPatterns } = await reqJson(app, '/v1/patterns');
    expect(sessionPatterns.scope).toBe('current-session');
    expect(sessionPatterns.zeroPiiVerified).toBe(true);
    expect(JSON.stringify(sessionPatterns)).not.toContain('Pacific Container Line');

    // Packs & IR compile
    const { body: packs } = await reqJson(app, '/v1/packs');
    expect(packs.bundleHash).toMatch(/^[a-f0-9]{64}$/);
    const { body: compiled } = await reqJson(app, '/v1/packs/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packIds: ['fmc541', 'ucp600', 'pint-ae'] }),
    });
    expect(compiled.packCount).toBe(3);
    expect(compiled.bundleHash).toMatch(/^[a-f0-9]{64}$/);

    // Transparency checkpoint + consistency proof verify
    const { body: cp } = await reqJson(app, '/v1/transparency/checkpoint');
    expect(cp.tree_size).toBe(1);
    expect(cp.signed_mode).toBe('unsigned-checkpoint-sha256');

    const leaves = [{ a: 1 }, { a: 2 }, { a: 3 }];
    const tree1 = await buildMerkleTree(leaves.slice(0, 1));
    const tree3 = await buildMerkleTree(leaves);
    const consistency = await generateConsistencyProof(leaves, 1);
    const { body: consRes } = await reqJson(app, '/v1/transparency/verify-consistency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstSize: 1,
        firstRoot: tree1.rootHash,
        secondSize: 3,
        secondRoot: tree3.rootHash,
        proof: consistency,
      }),
    });
    expect(consRes.valid).toBe(true);

    // SLA alerts
    const { body: sla } = await reqJson(app, `/v1/sla/alerts?tenant_id=${TENANT_A}&as_of_date=2026-12-21`);
    expect(sla.summary.total).toBeGreaterThanOrEqual(2);

    // Audit ledger scoped by tenant UUID
    const { body: auditA } = await reqJson(app, `/v1/audit?tenant_id=${TENANT_A}&limit=10&offset=0`);
    expect(auditA.items).toHaveLength(1);
    const { body: auditB } = await reqJson(app, `/v1/audit?tenant_id=${TENANT_B}&limit=10&offset=0`);
    expect(auditB.items).toHaveLength(0);

    // Contingency lead
    const { res: leadRes, body: leadBody } = await reqJson(app, '/v1/leads/contingency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'cfo@importer.example',
        company: 'Importer Corp',
        exposure_usd: 18500,
        tenant_id: TENANT_A,
      }),
    });
    expect(leadRes.status).toBe(201);
    expect(leadBody.persisted).toBe(false);
    expect(leadBody.reason).toBe('env_not_bound');

    // OpenAPI 3.1.0 spec
    const { res: oaRes, body: oa } = await reqJson(app, '/v1/openapi.json');
    expect(oaRes.status).toBe(200);
    expect(oa.openapi).toBe('3.1.0');
    expect(oa.info.version).toBe('v3.0.1');
    expect(oa.paths['/v1/scan/fmc541']).toBeDefined();
    expect(oa.paths['/v1/runs/{id}/certificate.html']).toBeDefined();
    expect(oa.paths['/v1/transparency/verify-consistency']).toBeDefined();
    expect(oa.paths['/mcp']).toBeDefined();
    expect(oa.paths['/a2a']).toBeDefined();
  });

  it('12. contains zero deprecated model identifiers across counterVerify and clearing modules', () => {
    const deprecated25 = 'gemini-' + '2.5';
    const deprecatedArgon = 'gemini-' + '4-argon';
    for (const file of ['../counterVerify.ts', '../clearing.ts']) {
      const src = readFileSync(resolve(__dirname, file), 'utf8').toLowerCase();
      expect(src).not.toContain(deprecated25);
      expect(src).not.toContain(deprecatedArgon);
    }
  });
});
