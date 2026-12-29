import { beforeEach, describe, expect, it } from 'vitest';
import app from './index';
import { resetPqcStateForTests } from './pqc';

beforeEach(() => {
  resetPqcStateForTests();
});

describe('ML-DSA-65 hybrid attestation', () => {
  it('creates an attestation and verifies it', async () => {
    const attestResponse = await app.request('/api/v4/pqc/attest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merkleRoot: 'a'.repeat(64) }),
    });
    expect(attestResponse.status).toBe(200);
    expect(attestResponse.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const attestation = await attestResponse.json();
    expect(attestation).toMatchObject({
      standard: 'NIST FIPS 204',
      algorithm: 'ML-DSA-65',
      mode: 'hybrid-merkle-attestation',
      subjectType: 'merkleRoot',
      subject: 'a'.repeat(64),
      hmacAlgorithm: 'HMAC-SHA-256',
    });
    expect(attestation.publicKey).toBeTruthy();
    expect(attestation.signature).toBeTruthy();

    const verifyResponse = await app.request('/api/v4/pqc/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attestation }),
    });
    expect(verifyResponse.status).toBe(200);
    expect(await verifyResponse.json()).toMatchObject({ verified: true, algorithm: 'ML-DSA-65' });
  });

  it('fails closed with HTTP 403 when an attested subject is tampered', async () => {
    const attestResponse = await app.request('/api/v4/pqc/attest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mandateHash: 'sha256:mandate-001' }),
    });
    const attestation = await attestResponse.json();
    attestation.subject = 'sha256:mandate-tampered';

    const verifyResponse = await app.request('/api/v4/pqc/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(attestation),
    });
    expect(verifyResponse.status).toBe(403);
    expect(await verifyResponse.json()).toEqual({
      verified: false,
      error: 'PQC_ATTESTATION_INVALID',
    });
  });

  it('advertises and invokes the post-quantum MCP attestation tool', async () => {
    const agentResponse = await app.request('/.well-known/agent.json');
    const agent = await agentResponse.json();
    expect(agent.postQuantum).toEqual({
      standard: 'NIST FIPS 204',
      algorithm: 'ML-DSA-65',
      mode: 'hybrid-merkle-attestation',
      endpoints: ['/api/v4/pqc/attest', '/api/v4/pqc/verify'],
    });

    const toolsResponse = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const tools = await toolsResponse.json();
    expect(tools.result.tools.map((tool: { name: string }) => tool.name)).toContain(
      'attest_post_quantum_mandate'
    );

    const callResponse = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'attest_post_quantum_mandate',
          arguments: { mandateHash: 'sha256:mcp-mandate' },
        },
      }),
    });
    expect(callResponse.status).toBe(200);
    expect((await callResponse.json()).result.algorithm).toBe('ML-DSA-65');
  });
});
