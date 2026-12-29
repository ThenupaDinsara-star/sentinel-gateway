import { beforeEach, describe, expect, it } from 'vitest';
import app from './index';
import { resetV4RuntimeStateForTests } from './v4Router';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(pad));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sealWithTestKem(publicKeyJwk: { pub: string }, payload: unknown) {
  const pubBytes = fromBase64Url(publicKeyJwk.pub);
  const kemCt = new Uint8Array(32);
  crypto.getRandomValues(kemCt);
  const combined = new Uint8Array(pubBytes.length + kemCt.length);
  combined.set(pubBytes, 0);
  combined.set(kemCt, pubBytes.length);
  const sharedSecret = await crypto.subtle.digest('SHA-256', combined);

  const hkdfKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode('SENTINEL_ML_KEM_768_AES_GCM_V4'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext)
  );

  return {
    kemCiphertextB64: toBase64Url(kemCt),
    ivB64: toBase64Url(iv),
    encryptedPayloadB64: toBase64Url(encrypted),
  };
}

beforeEach(() => {
  resetV4RuntimeStateForTests();
});

describe('Global SQLite Consensus Ledger, SCITT Log, ML-KEM-768, UCP & WebMCP', () => {
  it('enforces atomic nullifier double-spend rejection and hash-chained transparency_log continuity', async () => {
    const prove1 = await (
      await app.request('/api/v4/zk/prove-cap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretMaxCap: 25000, orderAmount: 5000, spendNonce: 'scitt-1' }),
      })
    ).json();

    const verify1 = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prove1),
    });
    expect(verify1.status).toBe(200);

    // Replay must fail closed with 409
    const replay = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prove1),
    });
    expect(replay.status).toBe(409);

    // Second distinct blind proof appends leaf 2 chained to leaf 1
    const prove2 = await (
      await app.request('/api/v4/zk/prove-cap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretMaxCap: 40000, orderAmount: 8000, spendNonce: 'scitt-2' }),
      })
    ).json();
    const verify2 = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prove2),
    });
    expect(verify2.status).toBe(200);

    const headRes = await app.request('/api/v4/ledger/head');
    expect(headRes.status).toBe(200);
    const head = await headRes.json();
    expect(head).toMatchObject({
      protocol: 'sentinel-global-sql-ledger',
      consistency: 'linearizable-sqlite-do',
      treeSize: 2,
    });
    expect(head.pqcReceipt.algorithm).toBe('ML-DSA-65');

    const entry1 = await (await app.request('/api/v4/ledger/entry/1')).json();
    const entry2 = await (await app.request('/api/v4/ledger/entry/2')).json();
    expect(entry1.prevHash).toBe('0'.repeat(64));
    expect(entry2.prevHash).toBe(entry1.entryHash);
    expect(entry1.nextEntryHash).toBe(entry2.entryHash);
    expect(entry2.entryHash).toBe(head.rootHash);

    const expectedHash2 = await sha256Hex(
      `${entry2.prevHash}|${entry2.eventType}|${entry2.digest}|2`
    );
    expect(entry2.entryHash).toBe(expectedHash2);

    const missing = await app.request('/api/v4/ledger/entry/99');
    expect(missing.status).toBe(404);
  });

  it('serves ML-KEM-768 key, decrypts+verifies sealed ZK proof, and fails closed on tamper or bad keyId', async () => {
    const kemRes = await app.request('/api/v4/pqc/kem-key');
    expect(kemRes.status).toBe(200);
    const kemKey = await kemRes.json();
    expect(kemKey).toMatchObject({
      algorithm: 'ML-KEM-768',
      standard: 'NIST FIPS 203',
    });
    expect(kemKey.keyId).toBeTruthy();

    const proved = await (
      await app.request('/api/v4/zk/prove-cap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretMaxCap: 30000, orderAmount: 6000, spendNonce: 'kem-zk-1' }),
      })
    ).json();

    const sealed = await sealWithTestKem(kemKey.publicKeyJwk, proved);
    const okRes = await app.request('/api/v4/pqc/sealed-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyId: kemKey.keyId, ...sealed }),
    });
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson).toMatchObject({
      decryptedAndVerified: true,
      kemAlgorithm: 'ML-KEM-768',
      verified: true,
      blindCleared: true,
      leakedCapBits: 0,
    });

    // Tamper ciphertext -> fail closed 403
    const tamperedCt = `${sealed.encryptedPayloadB64.slice(0, -2)}AA`;
    const tamperRes = await app.request('/api/v4/pqc/sealed-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyId: kemKey.keyId,
        kemCiphertextB64: sealed.kemCiphertextB64,
        ivB64: sealed.ivB64,
        encryptedPayloadB64: tamperedCt,
      }),
    });
    expect(tamperRes.status).toBe(403);
    expect(await tamperRes.json()).toMatchObject({
      decryptedAndVerified: false,
      error: 'KEM_DECAPSULATION_FAILED',
    });

    // Unknown keyId -> structured 409 KEM_KEY_ROTATED with new keyId + publicKeyJwk
    const badKeyRes = await app.request('/api/v4/pqc/sealed-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyId: 'kem-expired-000', ...sealed }),
    });
    expect(badKeyRes.status).toBe(409);
    expect(await badKeyRes.json()).toMatchObject({
      decryptedAndVerified: false,
      error: 'KEM_KEY_ROTATED',
      keyId: kemKey.keyId,
      algorithm: 'ML-KEM-768',
      publicKeyJwk: kemKey.publicKeyJwk,
    });
  });

  it('serves GET /.well-known/ucp with HTTP 200 and open CORS', async () => {
    const res = await app.request('/.well-known/ucp');
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const ucp = await res.json();
    expect(ucp).toMatchObject({
      protocol: 'ucp',
      endpoints: {
        mcp: 'https://sentinel-gateway.acrn-vault.workers.dev/api/v4/mcp',
        zkVerifyCap: 'https://sentinel-gateway.acrn-vault.workers.dev/api/v4/zk/verify-cap',
        tapVerify: 'https://sentinel-gateway.acrn-vault.workers.dev/api/v4/tap/verify',
        ledgerHead: 'https://sentinel-gateway.acrn-vault.workers.dev/api/v4/ledger/head',
        agentCard: 'https://sentinel-gateway.acrn-vault.workers.dev/.well-known/agent.json',
      },
    });
  });

  it('serves /sdk/sentinel-guard.js with document.modelContext and never navigator.modelContext', async () => {
    const res = await app.request('/sdk/sentinel-guard.js');
    expect(res.status).toBe(200);
    const js = await res.text();
    expect(js).toContain('document.modelContext');
    expect(js).not.toContain('navigator.modelContext');
    expect(js).toContain('registerWebMcpTools');
    expect(js).toContain('getLedgerHead');
    expect(js).toContain('getKemPublicKey');
    expect(js).toContain('sealedVerify');
  });

  it('supports MCP 2026-07-28 server/discover and tools/list metadata', async () => {
    const discoverRes = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'server/discover' }),
    });
    expect(discoverRes.status).toBe(200);
    expect(discoverRes.headers.get('MCP-Protocol-Version')).toBe('2026-07-28');
    const discoverJson = await discoverRes.json();
    expect(discoverJson.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: ['2026-07-28', '2025-11-25', '2025-06-18'],
      capabilities: { tools: {} },
      ttlMs: 3600000,
      cacheScope: 'public',
    });

    const listRes = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/list' }),
    });
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 300000,
      cacheScope: 'public',
    });
  });

  it('emits dual-rail HTTP 402 (PAYMENT-REQUIRED + WWW-Authenticate: Payment + -32042) and verifies MPP credentials fail-closed', async () => {
    // Exhaust 25 free quota
    for (let i = 0; i < 25; i++) {
      const ok = await app.request('/api/v4/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'server/discover' }),
      });
      expect(ok.status).toBe(200);
    }

    const res402 = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.77',
        'MCP-Protocol-Version': '2026-07-28',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
    });
    expect(res402.status).toBe(402);
    expect(res402.headers.get('Cache-Control')).toBe('no-store');
    expect(res402.headers.get('Content-Type')).toBe('application/problem+json');
    expect(res402.headers.get('PAYMENT-REQUIRED')).toBeTruthy();
    const wwwAuth = res402.headers.get('WWW-Authenticate') || '';
    expect(wwwAuth).toContain('Payment id=');
    expect(wwwAuth).toContain('realm="sentinel-gateway.acrn-vault.workers.dev"');
    expect(wwwAuth).toContain('method="tempo"');
    expect(wwwAuth).toContain('intent="charge"');
    const body402 = await res402.json();
    expect(body402.type).toBe('https://paymentauth.org/problems/payment-required');
    expect(body402.error.code).toBe(-32042);

    // Unverified Authorization: Payment fails closed when MPP_VERIFIER_URL is unset
    const credB64 = toBase64Url(new TextEncoder().encode(JSON.stringify({ proof: 'tempo-tx-1' })));
    const failClosed = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Payment ${credB64}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 100, method: 'tools/list' }),
    });
    expect(failClosed.status).toBe(402);
    expect((await failClosed.json()).type).toBe('https://paymentauth.org/problems/verification-failed');

    // Mocked MPP_VERIFIER_URL succeeds and returns Payment-Receipt + Cache-Control: private
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ verified: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    try {
      const mppOk = await app.request(
        '/api/v4/mcp',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Payment ${credB64}`,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'tools/list' }),
        },
        { MPP_VERIFIER_URL: 'https://verifier.example.test/mpp' }
      );
      expect(mppOk.status).toBe(200);
      expect(mppOk.headers.get('Payment-Receipt')).toBeTruthy();
      expect(mppOk.headers.get('Cache-Control')).toBe('private');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('serves SCITT-ACR draft profile projection at GET /api/v4/ledger/acr/:leafIndex', async () => {
    const proved = await (
      await app.request('/api/v4/zk/prove-cap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretMaxCap: 20000, orderAmount: 4000, spendNonce: 'acr-1' }),
      })
    ).json();
    expect(
      (
        await app.request('/api/v4/zk/verify-cap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(proved),
        })
      ).status
    ).toBe(200);

    const acrRes = await app.request('/api/v4/ledger/acr/1');
    expect(acrRes.status).toBe(200);
    const acr = await acrRes.json();
    expect(acr).toMatchObject({
      format: 'json-projection',
      draft: 'draft-romo-scitt-agentic-commerce-receipts-01',
      acrClaims: {
        v: 1,
        iss: 'https://sentinel-gateway.acrn-vault.workers.dev',
        sub: 'ZK_BLIND_CLEAR',
        sequenceFloor: 1,
      },
      transparencyBinding: {
        standard: 'RFC 9943 / RFC 9942 profile projection',
        treeConsistency: 'linearizable-sqlite-do',
        leafIndex: 1,
      },
    });
    expect(acr.pqcReceipt.algorithm).toBe('ML-DSA-65');
    expect((await app.request('/api/v4/ledger/acr/999')).status).toBe(404);
  });

  it('enforces 403 on tampered proof even with spent nullifier, 413 body cap, 400 SVG XSS, CORS expose, and 503 fail-closed', async () => {
    const { proveZkCapClient } = await import('../../web/src/lib/zkClientProver');
    const clientProof = await proveZkCapClient({
      secretMaxCap: 50000,
      orderAmount: 12500,
      unitScale: 100,
      spendNonce: 'client-parity-1',
    });

    // Client-side prover proof clears cleanly against server verify-cap
    const clearRes = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(clientProof),
    });
    expect(clearRes.status).toBe(200);

    // Invalid proof with already-spent nullifier must return 403 (not 409)
    const tamperedSpent = { ...clientProof, orderAmount: clientProof.orderAmount + 100 };
    const tamperSpentRes = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tamperedSpent),
    });
    expect(tamperSpentRes.status).toBe(403);
    expect(await tamperSpentRes.json()).toEqual({ verified: false, error: 'ZK_PROOF_INVALID' });

    // > 64 KiB body returns 413
    const bigRes = await app.request('/api/v4/zk/verify-cap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'a'.repeat(70000) }),
    });
    expect(bigRes.status).toBe(413);

    // SVG XSS path returns 400; valid SVG carries nosniff + CSP
    expect((await app.request('/api/v4/zk/badge/<script>.svg')).status).toBe(400);
    const badgeOk = await app.request(`/api/v4/zk/badge/${clientProof.nullifier}.svg`);
    expect(badgeOk.status).toBe(200);
    expect(badgeOk.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(badgeOk.headers.get('Content-Security-Policy')).toContain("default-src 'none'");

    // CORS expose-headers
    const preflight = await app.request('/api/v4/mcp', {
      method: 'OPTIONS',
      headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'POST' },
    });
    const expose = (preflight.headers.get('Access-Control-Expose-Headers') || '').toLowerCase();
    for (const h of ['payment-required', 'www-authenticate', 'payment-receipt', 'mcp-protocol-version', 'x-sentinel-request-id', 'retry-after']) {
      expect(expose).toContain(h);
    }

    // GET /api/v4/health
    const healthRes = await app.request('/api/v4/health');
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health).toMatchObject({
      status: 'ok',
      version: '4.0.1',
      freezeTag: 'v4.2.0-freeze',
      ledgerBound: false,
      consistency: 'test-memory',
      treasuryConfigured: false,
      mppVerifierConfigured: false,
    });

    // POST /api/v4/ledger/seal-verdict -> ACR projection
    const sealRes = await app.request('/api/v4/ledger/seal-verdict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'SCENARIO_VERDICT_SEAL', metadata: { caseId: 'CASE-1' } }),
    });
    expect(sealRes.status).toBe(200);
    const sealed = await sealRes.json();
    expect(sealed.leafIndex).toBeGreaterThanOrEqual(2);
    expect((await app.request(sealed.acrUrl)).status).toBe(200);

    // 503 LEDGER_UNAVAILABLE when VITEST is unset and SENTINEL_LEDGER is missing
    const prevVitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      const unavail = await app.request('/api/v4/ledger/head');
      expect(unavail.status).toBe(503);
      expect(await unavail.json()).toEqual({ error: 'LEDGER_UNAVAILABLE' });
    } finally {
      process.env.VITEST = prevVitest;
    }
  });
});
