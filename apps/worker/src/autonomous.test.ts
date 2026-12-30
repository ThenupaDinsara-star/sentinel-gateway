import { beforeEach, describe, expect, it } from 'vitest';
import app from './index';
import { resetTestSaasDb } from './__tests__/vitest.setup';
import {
  computePartnerReferralAnnualUsd,
  computeRail1A,
  computeRail1B,
  computeRail3Amazon1P,
  detectOemPlatformSignature,
  selectBillingRail,
} from '../../../packages/shared/src/dealRails';
import { hashPassword, verifyPassword } from './saas/cryptoAuth';
import { proveZkCap, verifyZkCap } from './zkMandate';
import { recordLoop2VerifierHit, sanitizeDomain } from './autonomousRouter';
import { transformHtmlStringWithSeo } from './edgeSeo';

describe('Sentinel Gateway v6.0.0-autonomous-engine', () => {
  beforeEach(() => {
    resetTestSaasDb();
  });

  it('computes locked commercial deal rails accurately (zero linear SaaS fees)', () => {
    const f10 = computeRail1A(250, 100_000, 'founding_10');
    expect(f10.feePerTx).toBe(0.35);
    expect(f10.sentinelSharePerTx).toBe(0.25);
    expect(f10.pspSharePerTx).toBe(0.1);
    expect(f10.annualSentinelUsd).toBe(300_000);
    expect(f10.annualPspProfitUsd).toBe(120_000);
    expect(f10.founding24MoAdvantageUsd).toBe(96_000);

    const std = computeRail1A(250, 100_000, 'standard');
    expect(std.annualSentinelUsd).toBe(348_000);
    expect(std.annualPspProfitUsd).toBe(72_000);

    const r1b = computeRail1B(100, 100_000);
    expect(r1b.totalFlatPerTx).toBe(0.12);

    const amz = computeRail3Amazon1P(10_000_000, 'agency', 20);
    expect(amz.modeledAnnualSentinelUsd).toBe(398_520);
    expect(amz.modeledAnnualAgencyProfitUsd).toBe(132_840);
    expect(amz.microClaimFlatFeeUsd).toBe(49);

    expect(computePartnerReferralAnnualUsd('agency', 1).annualPartnerProfitUsd).toBe(132_840);
    expect(computePartnerReferralAnnualUsd('psp_referrer', 1).annualPartnerProfitUsd).toBe(60_000);

    expect(selectBillingRail(1_500).recommendedRail).toBe('polar_2026_10');
    const wire = selectBillingRail(25_000, { treasuryWalletBound: false, prepaidAnnualCredit: true });
    expect(wire.recommendedRail).toBe('wire_ach_flat');
    expect(wire.polarApiVersion).toBe('2026-10');
    expect(wire.x402Enabled).toBe(false);
    expect(wire.prepaidAnnualCreditDiscountPct).toBe(15);
    expect(detectOemPlatformSignature('app.chargeflow.io')).toBe('chargeflow');
  });

  it('enforces AUTH_PEPPER HMAC-SHA256 pre-PBKDF2 hook and odd-cent ZK headroom', async () => {
    const { hash } = await hashPassword('MySecurePass!99', 10000, 'pepper-a');
    expect(await verifyPassword('MySecurePass!99', hash, 'pepper-a')).toBe(true);
    expect(await verifyPassword('MySecurePass!99', hash, 'pepper-b')).toBe(false);

    // Odd-cent cap (50037) minus order (12500) with unitScale=100
    const proved = await proveZkCap({
      secretMaxCap: 50037,
      orderAmount: 12500,
      unitScale: 100,
      spendNonce: 'odd-cent-nonce-v6',
    });
    expect(proved.ok).toBe(true);
    if (proved.ok) {
      expect('secretMaxCap' in proved.data).toBe(false);
      const verified = await verifyZkCap(proved.data);
      expect(verified.ok).toBe(true);
    }
  });

  it('runs Loop 1 /grade, opt-out, Loop 6 batch ingest, leaderboard, and Atom feed', async () => {
    const env = { INGEST_API_KEY: 'test-ingest-secret' };

    const unauthBatch = await app.fetch(
      new Request('http://localhost/api/v4/internal/grades/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grades: [] }),
      }),
      env
    );
    expect(unauthBatch.status).toBe(401);

    const batchRes = await app.fetch(
      new Request('http://localhost/api/v4/internal/grades/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-ingest-secret' },
        body: JSON.stringify({
          grades: [
            { domain: 'example.com', cohort: 'priority_psp', score: 85, hasAcp: true, hasAgentJson: true, isUsCaAcquirer: true },
          ],
        }),
      }),
      env
    );
    expect(batchRes.status).toBe(200);

    const gradeRes = await app.fetch(new Request('http://localhost/api/v4/grade/example.com'), env);
    expect(gradeRes.status).toBe(200);
    const gradeJson = (await gradeRes.json()) as { grade: string; score: number };
    expect(gradeJson.grade).toBe('A');
    expect(gradeJson.score).toBe(85);

    const svgRes = await app.fetch(new Request('http://localhost/grade/example.com.svg'), env);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');
    expect(svgRes.headers.get('x-content-type-options')).toBe('nosniff');

    // Opt-out permanently blocks rescans
    const optOut = await app.fetch(new Request('http://localhost/api/v4/grade/example.com/opt-out', { method: 'POST' }), env);
    expect(optOut.status).toBe(200);
    const rescanBlocked = await app.fetch(
      new Request('http://localhost/api/v4/grade/example.com/rescan?dryRun=true', { method: 'POST' }),
      env
    );
    expect(rescanBlocked.status).toBe(403);

    const feedRes = await app.fetch(new Request('http://localhost/index/feed.xml'), env);
    expect(feedRes.status).toBe(200);
    expect(feedRes.headers.get('content-type')).toContain('application/atom+xml');
  });

  it('runs Loop 2 OEM detection, Loop 5 partner portal, States 1-4 flow, and 6-metric pulse', async () => {
    const env = { INGEST_API_KEY: 'pulse-key' };

    const loop2 = await recordLoop2VerifierHit(env, {
      path: '/api/v4/ledger/acr/1',
      referrer: 'https://portal.chargeflow.io/case/123',
      artifactId: '1',
    });
    expect(loop2.oemDetected).toBe('chargeflow');
    expect(loop2.oemCard?.licenseFeeUsd).toBe(0);

    // Zero-gate partner creation + attribution
    const pRes = await app.fetch(
      new Request('http://localhost/api/v4/partners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnerName: 'Apex Agency', contactEmail: 'ops@apex.test', partnerType: 'agency' }),
      }),
      env
    );
    expect(pRes.status).toBe(201);
    const pJson = (await pRes.json()) as { partner: { slug: string } };
    const attrRes = await app.fetch(
      new Request(`http://localhost/api/v4/partners/${pJson.partner.slug}/attribute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referredDomain: 'brand.example' }),
      }),
      env
    );
    expect(attrRes.status).toBe(201);

    // State 1 backtest rejects raw CSV, accepts SHA-256 aggregate hash
    const rawCsvBlocked = await app.fetch(
      new Request('http://localhost/api/v4/backtest/attest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv: 'pan,name\n4111,Test' }),
      }),
      env
    );
    expect(rawCsvBlocked.status).toBe(400);

    const btOk = await app.fetch(
      new Request('http://localhost/api/v4/backtest/attest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aggregateHash: 'a'.repeat(64), aovUsd: 250, monthlyTx: 100000 }),
      }),
      env
    );
    expect(btOk.status).toBe(200);

    // State 2 50-row synthetic replay
    const replay = await app.fetch(new Request('http://localhost/api/v4/sandbox/replay', { method: 'POST' }), env);
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { totalRows: number }).totalRows).toBe(50);

    // State 2 -> 3 Pilot DPA decrements live Founding 10 remaining slots (10 -> 9)
    const dpa = await app.fetch(
      new Request('http://localhost/api/v4/legal/pilot-dpa/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityName: 'Acme PayFac Ltd', signerEmail: 'cfo@acme.test', rail: 'rail_1a_psp_vas' }),
      }),
      env
    );
    expect(dpa.status).toBe(201);
    const f10 = (await (await app.fetch(new Request('http://localhost/api/v4/contracts/founding-10'), env)).json()) as {
      remainingSlots: number;
    };
    expect(f10.remainingSlots).toBe(9);

    // 6-metric pulse
    const pulseRes = await app.fetch(
      new Request('http://localhost/api/v4/pulse', { headers: { Authorization: 'Bearer pulse-key' } }),
      env
    );
    expect(pulseRes.status).toBe(200);
    const pulse = (await pulseRes.json()) as Record<string, number>;
    expect(pulse.stage1_audits).toBeGreaterThanOrEqual(1);
    expect(pulse.stage2_dpas).toBe(1);
    expect(pulse.loop2_hits).toBe(1);
    expect(pulse.loop5_partners).toBe(1);

    // Explicit SCITT-ACR non-CBOR disclosure on /api/v4/ledger/acr/:leafIndex
    const seal = await app.fetch(
      new Request('http://localhost/api/v4/ledger/seal-verdict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType: 'TEST_SEAL', metadata: { ok: true } }),
      }),
      env
    );
    const sealed = (await seal.json()) as { leafIndex: number };
    const acrRes = await app.fetch(new Request(`http://localhost/api/v4/ledger/acr/${sealed.leafIndex}`), env);
    expect(acrRes.status).toBe(200);
    expect(acrRes.headers.get('x-sentinel-acr-format')).toBe('SCITT-ACR JSON draft projection (non-CBOR)');
    const acr = (await acrRes.json()) as { disclosure: string; cborEncoded: boolean };
    expect(acr.disclosure).toBe('SCITT-ACR JSON draft projection (non-CBOR)');
    expect(acr.cborEncoded).toBe(false);
  });

  it('blocks SSRF domains, unsafe partner webhooks, oversized ZK nonces, and JSON-LD script breakout (v6.0.1)', async () => {
    // 1. sanitizeDomain rejects IPv4 literals & reserved hostnames
    expect(sanitizeDomain('127.0.0.1')).toBeNull();
    expect(sanitizeDomain('169.254.169.254')).toBeNull();
    expect(sanitizeDomain('10.0.0.1')).toBeNull();
    expect(sanitizeDomain('192.168.1.1')).toBeNull();
    expect(sanitizeDomain('metadata.google.internal')).toBeNull();
    expect(sanitizeDomain('app.localdomain')).toBeNull();
    expect(sanitizeDomain('internal.arpa')).toBeNull();
    expect(sanitizeDomain('stripe.com')).toBe('stripe.com');

    // 2. Partner webhook SSRF protection actually rejects bad URLs (.ok check)
    for (const badUrl of [
      'http://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/hook',
      'https://metadata.google.internal/hook',
      'https://[::ffff:127.0.0.1]/hook',
    ]) {
      const res = await app.fetch(
        new Request('http://localhost/api/v4/partners', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            partnerName: 'SSRF Test',
            contactEmail: 'sec@test.example',
            partnerType: 'agency',
            webhookUrl: badUrl,
          }),
        }),
        {}
      );
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('UNSAFE_WEBHOOK_URL');
    }

    // 3. Batched /internal/grades/batch handles >50 domains without hitting D1 50-query limit
    const grades = Array.from({ length: 60 }, (_, i) => ({
      domain: `merchant-${i}.example`,
      cohort: 'priority_psp',
      score: 60 + (i % 40),
    }));
    const batchRes = await app.fetch(
      new Request('http://localhost/api/v4/internal/grades/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer batch-secret' },
        body: JSON.stringify({ grades }),
      }),
      { INGEST_API_KEY: 'batch-secret' }
    );
    expect(batchRes.status).toBe(200);
    expect(((await batchRes.json()) as { accepted: number }).accepted).toBe(60);

    // 4. Opted-out domain JSON returns Cache-Control: no-store
    await app.fetch(new Request('http://localhost/api/v4/grade/merchant-0.example/opt-out', { method: 'POST' }), {});
    const optedRes = await app.fetch(new Request('http://localhost/api/v4/grade/merchant-0.example'), {});
    expect(optedRes.headers.get('cache-control')).toBe('no-store');

    // 5. proveZkCap rejects fractional secretMaxCap and >128-char spendNonce
    const frac = await proveZkCap({ secretMaxCap: 500.5, orderAmount: 100, spendNonce: 'n1' });
    expect(frac.ok).toBe(false);
    const longNonce = await proveZkCap({ secretMaxCap: 50000, orderAmount: 1000, spendNonce: 'x'.repeat(129) });
    expect(longNonce.ok).toBe(false);

    // 6. edgeSeo emits softwareVersion 6.0.0 and escapes </script> inside JSON-LD
    const html = transformHtmlStringWithSeo(
      '<!doctype html><html><head><title>Old</title></head><body><div id="root"></div></body></html>',
      '/grade/</script><script>alert(1)</script>',
      'https://sentinel-gateway.acrn-vault.workers.dev'
    );
    expect(html).toContain('"softwareVersion":"6.0.0"');
    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(ldMatch).not.toBeNull();
    expect(ldMatch![1]).not.toContain('</script>');
    expect(ldMatch![1]).toContain('\\u003c/script>');
  });
});
