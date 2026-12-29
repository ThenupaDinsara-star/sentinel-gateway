import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import app from './index';
import { resetTapVerificationStateForTests } from './tap';

const TAP_URL = 'https://visa-agent.example.test/v1/orders';
let tapKeyPair: CryptoKeyPair;
let tapPublicJwk: JsonWebKey & { kid: string; alg: string; use: string };

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function signedTapPayload(options: {
  nonce?: string;
  created?: number;
  expires?: number;
  tag?: string;
  method?: string;
  url?: string;
} = {}) {
  const now = Math.floor(Date.now() / 1000);
  const method = options.method ?? 'POST';
  const url = options.url ?? TAP_URL;
  const created = options.created ?? now - 5;
  const expires = options.expires ?? now + 120;
  const nonce = options.nonce ?? 'nonce-valid-001';
  const tag = options.tag ?? 'agent-payer-auth';
  const signatureInput =
    `sig1=("@method" "@target-uri");created=${created};expires=${expires};` +
    `keyid="tap-test-key";nonce="${nonce}";tag="${tag}"`;
  const signatureBase =
    `"@method": ${method}\n` +
    `"@target-uri": ${url}\n` +
    `"@signature-params": ("@method" "@target-uri");created=${created};expires=${expires};` +
    `keyid="tap-test-key";nonce="${nonce}";tag="${tag}"`;
  const signature = await crypto.subtle.sign(
    { name: 'Ed25519' },
    tapKeyPair.privateKey,
    new TextEncoder().encode(signatureBase)
  );

  return {
    method,
    url,
    headers: {
      'Signature-Input': signatureInput,
      Signature: `sig1=:${base64(new Uint8Array(signature))}:`,
    },
    jwks: { keys: [tapPublicJwk] },
  };
}

async function postTapVerification(payload: unknown) {
  return app.request('/api/v4/tap/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

beforeAll(async () => {
  tapKeyPair = (await crypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const publicJwk = await crypto.subtle.exportKey('jwk', tapKeyPair.publicKey);
  tapPublicJwk = {
    ...publicJwk,
    kid: 'tap-test-key',
    alg: 'EdDSA',
    use: 'sig',
  };
});

beforeEach(() => {
  resetTapVerificationStateForTests();
});

describe('Visa TAP and Web Bot Auth RFC 9421 verification', () => {
  it('verifies an agent-payer-auth Ed25519 signature with open CORS', async () => {
    const payload = await signedTapPayload();
    const response = await postTapVerification(payload);

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await response.json()).toMatchObject({
      verified: true,
      protocol: 'visa-tap-rfc9421',
      tag: 'agent-payer-auth',
      keyid: 'tap-test-key',
      nonce: 'nonce-valid-001',
    });

    const preflight = await app.request('/api/v4/tap/verify', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://agent.example.test',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,signature-input,signature',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('signature-input');
    expect(preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('signature');
  });

  it('accepts RFC 9421 signature headers on the HTTP request', async () => {
    const url = new URL('/api/v4/tap/verify', 'http://localhost').href;
    const payload = await signedTapPayload({ nonce: 'nonce-request-headers', url });
    const response = await app.request('/api/v4/tap/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Signature-Input': payload.headers['Signature-Input'],
        Signature: payload.headers.Signature,
      },
      body: JSON.stringify({ method: payload.method, url, jwks: payload.jwks }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      verified: true,
      tag: 'agent-payer-auth',
      nonce: 'nonce-request-headers',
    });
  });

  it('verifies a web-bot-auth signature over an RFC 9421 structured-field component', async () => {
    const now = Math.floor(Date.now() / 1000);
    const created = now - 5;
    const expires = now + 120;
    const nonce = 'nonce-web-bot-auth';
    const tag = 'web-bot-auth';
    const signatureParams =
      `;created=${created};expires=${expires};keyid="tap-test-key";nonce="${nonce}";tag="${tag}"`;
    const signatureInput = `sig1=("signature-agent";sf "@method" "@target-uri")${signatureParams}`;
    const signatureBase =
      `"signature-agent";sf: "Cloudflare Web Bot Auth"\n` +
      `"@method": POST\n` +
      `"@target-uri": ${TAP_URL}\n` +
      `"@signature-params": ("signature-agent";sf "@method" "@target-uri")${signatureParams}`;
    const signature = await crypto.subtle.sign(
      { name: 'Ed25519' },
      tapKeyPair.privateKey,
      new TextEncoder().encode(signatureBase)
    );
    const response = await postTapVerification({
      method: 'POST',
      url: TAP_URL,
      headers: {
        'Signature-Input': signatureInput,
        Signature: `sig1=:${base64(new Uint8Array(signature))}:`,
        'Signature-Agent': '"Cloudflare Web Bot Auth"',
      },
      jwks: { keys: [tapPublicJwk] },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      verified: true,
      tag: 'web-bot-auth',
      nonce,
    });
  });

  it('rejects a replayed nonce with TAP_NONCE_REPLAY', async () => {
    const payload = await signedTapPayload({ nonce: 'nonce-replayed-001' });
    expect((await postTapVerification(payload)).status).toBe(200);

    const replay = await postTapVerification(payload);
    expect(replay.status).toBe(403);
    expect(await replay.json()).toEqual({
      verified: false,
      error: 'TAP_NONCE_REPLAY',
    });
  });

  it('rejects signatures with a window longer than eight minutes', async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = await signedTapPayload({
      nonce: 'nonce-too-long-window',
      created: now - 500,
      expires: now + 10,
    });
    const response = await postTapVerification(payload);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      verified: false,
      error: 'TAP_SIGNATURE_WINDOW_INVALID',
    });
  });

  it('rejects a tampered Ed25519 signature', async () => {
    const payload = await signedTapPayload({ nonce: 'nonce-tampered-signature' });
    const signatureValue = payload.headers.Signature.match(/^sig1=:([^:]+):$/)?.[1];
    expect(signatureValue).toBeTruthy();
    const signatureBytes = Uint8Array.from(atob(signatureValue!), (char) => char.charCodeAt(0));
    signatureBytes[0] ^= 1;
    payload.headers.Signature = `sig1=:${base64(signatureBytes)}:`;

    const response = await postTapVerification(payload);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      verified: false,
      error: 'TAP_SIGNATURE_INVALID',
    });
  });

  it('advertises verify_tap_signature via MCP tools/list and invokes it via tools/call', async () => {
    const listResponse = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const list = (await listResponse.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(list.result.tools.map((tool) => tool.name)).toContain('verify_tap_signature');

    const payload = await signedTapPayload({ nonce: 'nonce-mcp-tool-001' });
    const callResponse = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'verify_tap_signature', arguments: payload },
      }),
    });
    expect(callResponse.status).toBe(200);
    expect(((await callResponse.json()) as { result: { protocol: string; verified: boolean } }).result)
      .toMatchObject({ verified: true, protocol: 'visa-tap-rfc9421' });
  });
});
