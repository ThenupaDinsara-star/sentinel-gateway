import { beforeEach, describe, expect, it } from 'vitest';
import app from './index';
import { resetV4RuntimeStateForTests } from './v4Router';

beforeEach(() => {
  resetV4RuntimeStateForTests();
});

describe('Zero-Knowledge Blind Cap Clearing + Trust Passport + Edge SDK', () => {
  it('clears a valid blind proof with leakedCapBits: 0, PQC receipt, live passport JSON, and SVG badge', async () => {
    const proveRes = await app.request('/api/v4/zk/prove-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secretMaxCap: 50000,
        orderAmount: 12500,
        unitScale: 100,
        spendNonce: 'nonce-zk-valid-001',
      }),
    });
    expect(proveRes.status).toBe(200);
    expect(proveRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const proved = await proveRes.json();
    expect(proved).toMatchObject({
      protocol: 'zk-pedersen-cds94-ristretto255',
      bits: 12,
      orderAmount: 12500,
      unitScale: 100,
      spendNonce: 'nonce-zk-valid-001',
    });
    expect(proved).not.toHaveProperty('secretMaxCap');
    expect(proved.proof.bitProofs).toHaveLength(12);

    const verifyRes = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(proved),
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const verified = await verifyRes.json();
    expect(verified).toMatchObject({
      verified: true,
      blindCleared: true,
      leakedCapBits: 0,
      protocol: 'zk-pedersen-cds94-ristretto255',
      nullifier: proved.nullifier,
      passportUrl: `https://sentinel-gateway.acrn-vault.workers.dev/api/v4/zk/passport/${proved.nullifier}`,
      badgeUrl: `https://sentinel-gateway.acrn-vault.workers.dev/api/v4/zk/badge/${proved.nullifier}.svg`,
    });
    expect(verified.pqcReceipt).toMatchObject({
      standard: 'NIST FIPS 204',
      algorithm: 'ML-DSA-65',
    });
    expect(['native-webcrypto', 'test-fallback']).toContain(verified.pqcReceipt.implementation);

    const passportRes = await app.request(`/api/v4/zk/passport/${proved.nullifier}`);
    expect(passportRes.status).toBe(200);
    const passport = await passportRes.json();
    expect(passport).toMatchObject({
      protocol: 'zk-pedersen-cds94-ristretto255',
      bits: 12,
      leakedCapBits: 0,
      commitment: proved.commitment,
      orderAmount: 12500,
      unitScale: 100,
      nullifier: proved.nullifier,
    });
    expect(passport.proofHash).toMatch(/^[0-9a-f]{64}$/);
    expect(passport.pqcReceipt.signature).toBeTruthy();

    const badgeRes = await app.request(`/api/v4/zk/badge/${proved.nullifier}.svg`);
    expect(badgeRes.status).toBe(200);
    expect(badgeRes.headers.get('Content-Type')).toContain('image/svg+xml');
    const svg = await badgeRes.text();
    expect(svg).toContain('SENTINEL GATEWAY · ZK-BLIND CLEARED · ML-DSA-65 · 0 BITS LEAKED');
    expect(svg).toContain(proved.nullifier.slice(0, 12));

    const missingBadgeRes = await app.request('/api/v4/zk/badge/0000000000000000.svg');
    expect(missingBadgeRes.status).toBe(200);
    expect(await missingBadgeRes.text()).toContain('UNVERIFIED');
  });

  it('fails closed with HTTP 403 when orderAmount or a proof bit is tampered', async () => {
    const proveRes = await app.request('/api/v4/zk/prove-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secretMaxCap: 20000,
        orderAmount: 5000,
        spendNonce: 'nonce-zk-tamper-001',
      }),
    });
    const proved = await proveRes.json();

    const tamperedOrder = { ...proved, orderAmount: 5100 };
    const orderTamperRes = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tamperedOrder),
    });
    expect(orderTamperRes.status).toBe(403);
    expect(await orderTamperRes.json()).toEqual({ verified: false, error: 'ZK_PROOF_INVALID' });

    const tamperedProof = structuredClone(proved);
    const firstC0 = tamperedProof.proof.bitProofs[0].c0;
    const flippedLast = firstC0.endsWith('0') ? '1' : '0';
    tamperedProof.proof.bitProofs[0].c0 = `${firstC0.slice(0, -1)}${flippedLast}`;
    const bitTamperRes = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tamperedProof),
    });
    expect(bitTamperRes.status).toBe(403);
    expect(await bitTamperRes.json()).toEqual({ verified: false, error: 'ZK_PROOF_INVALID' });
  });

  it('fails closed with HTTP 409 when replaying the same nullifier', async () => {
    const proveRes = await app.request('/api/v4/zk/prove-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secretMaxCap: 10000,
        orderAmount: 2500,
        spendNonce: 'nonce-zk-replay-001',
      }),
    });
    const proved = await proveRes.json();

    const firstVerify = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(proved),
    });
    expect(firstVerify.status).toBe(200);

    const replayVerify = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(proved),
    });
    expect(replayVerify.status).toBe(409);
    expect(await replayVerify.json()).toEqual({
      verified: false,
      error: 'DOUBLE_SPEND_NULLIFIER_REJECTED',
    });
  });

  it('serves valid JavaScript ESM at GET /sdk/sentinel-guard.js and wires MCP + discovery', async () => {
    const sdkRes = await app.request('/sdk/sentinel-guard.js');
    expect(sdkRes.status).toBe(200);
    expect(sdkRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(sdkRes.headers.get('Content-Type')).toContain('application/javascript');
    const sdkText = await sdkRes.text();
    expect(sdkText).toContain('export class SentinelGuard');
    expect(sdkText).toContain('verifyBlindMandate');
    expect(sdkText).toContain('PAYMENT-SIGNATURE');

    // Verify syntactically valid ESM
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(sdkText, 'utf8').toString('base64')}`;
    const mod = await import(moduleUrl);
    expect(typeof mod.SentinelGuard).toBe('function');

    const agentRes = await app.request('/.well-known/agent.json');
    const agent = await agentRes.json();
    expect(agent.zeroKnowledge).toMatchObject({
      protocol: 'zk-pedersen-cds94-ristretto255',
      pqcStandard: 'NIST-FIPS-204-ML-DSA-65',
      leakedCapBits: 0,
    });
    expect(agent.sdkUrl).toBe('https://sentinel-gateway.acrn-vault.workers.dev/sdk/sentinel-guard.js');

    const proveRes = await app.request('/api/v4/zk/prove-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secretMaxCap: 30000,
        orderAmount: 4000,
        spendNonce: 'nonce-zk-mcp-001',
      }),
    });
    const proved = await proveRes.json();

    const mcpRes = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 42,
        method: 'tools/call',
        params: {
          name: 'verify_zk_blind_mandate',
          arguments: proved,
        },
      }),
    });
    expect(mcpRes.status).toBe(200);
    const mcpJson = await mcpRes.json();
    expect(mcpJson.result).toMatchObject({
      tool: 'verify_zk_blind_mandate',
      verified: true,
      blindCleared: true,
      leakedCapBits: 0,
    });
  });
});
