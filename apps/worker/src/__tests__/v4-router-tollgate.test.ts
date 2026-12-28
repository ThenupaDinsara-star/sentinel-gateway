import { describe, expect, it, beforeEach } from 'vitest';
import app from '../index';
import { resetAgentKeyStoresForTests } from '../auth/agentKeys';
import { resetRecoveryLedgerForTests } from '../billing/ledger';

const AMAZON_PAYLOAD = {
  caseId: 'AMZ-SC-V4-001',
  bundle: {
    claimId: 'AMZ-SC-V4-001',
    retailer: 'AMAZON_1P',
    vendorName: 'Apex Synthetic Goods',
    remittanceId: 'REM-V4-001',
    deductionDate: '2026-11-15',
    asOfDate: '2026-12-28',
    synthetic: true,
    lines: [
      {
        sku: 'SKU-PRO-100',
        poNumber: 'PO-AMZ-1',
        invoiceNumber: 'INV-1',
        proOrTrackingNumber: 'PRO-1',
        deductionType: 'SHORTAGE_SC',
        poQty: 100,
        invoicedQty: 100,
        asnShippedQty: 100,
        deliveredPodQty: 100,
        poUnitCostUsd: 184.5,
        invoicedUnitCostUsd: 184.5,
        deductedAmountUsd: 18450,
        hasSignedPod: true,
        podReceiverStamp: true,
        asnTimestamp: '2026-11-10T10:00:00Z',
        vendorNameMatches: true,
        vendorAddressMatches: true,
      },
    ],
  },
};

describe('Sentinel Gateway v4.0 Router, Toll-Gate, Ledger, MCP & A2A Card', () => {
  beforeEach(() => {
    resetAgentKeyStoresForTests();
    resetRecoveryLedgerForTests();
  });

  it('serves Policy Pack Registry and A2A /.well-known/agent.json with 5 priced MCP tools', async () => {
    const packsRes = await app.request('/api/v4/policy-packs');
    expect(packsRes.status).toBe(200);
    const packsJson = (await packsRes.json()) as any;
    expect(packsJson.count).toBe(5);
    expect(packsJson.packs[0].pack_id).toBe('retail-1p-deductions-v4');
    expect(packsJson.packs[1].pack_id).toBe('agentic-disputes-v4');

    const cardRes = await app.request('/.well-known/agent.json');
    expect(cardRes.status).toBe(200);
    const card = (await cardRes.json()) as any;
    expect(card.version).toBe('4.0.0');
    expect(card.commercial_model.contingency_fee_pct).toBe(20);
    expect(card.commercial_model.free_unauth_audits).toBe(3);
    expect(card.mcp_tools).toHaveLength(5);
  });

  it('enforces 3-free-audit HTTP 402 gate and unlocks with self-serve API key', async () => {
    const headers = { 'Content-Type': 'application/json', 'X-Client-Fingerprint': 'ip-test-402' };

    for (let i = 1; i <= 3; i++) {
      const r = await app.request('/api/v4/recover', {
        method: 'POST',
        headers,
        body: JSON.stringify(AMAZON_PAYLOAD),
      });
      expect(r.status).toBe(200);
      const data = (await r.json()) as any;
      expect(data.quota.free_audits_used).toBe(i);
      expect(data.quota.free_audits_remaining).toBe(3 - i);
      expect(data.recoverableUsd).toBe(18450);
    }

    // 4th unauthenticated call MUST return HTTP 402
    const r4 = await app.request('/api/v4/recover', {
      method: 'POST',
      headers,
      body: JSON.stringify(AMAZON_PAYLOAD),
    });
    expect(r4.status).toBe(402);
    const data4 = (await r4.json()) as any;
    expect(data4.code).toBe('PAYMENT_REQUIRED');
    expect(data4.onboarding.payg_audit_usd).toBe(15);
    expect(data4.onboarding.payg_dossier_usd).toBe(49);

    // Self-serve API key issuance bypasses 402
    const regRes = await app.request('/api/v4/agents/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentName: 'buyer-bot', planTier: 'contingency_20pct', mode: 'test' }),
    });
    expect(regRes.status).toBe(201);
    const reg = (await regRes.json()) as any;
    expect(reg.api_key).toMatch(/^sg_test_/);

    const r5 = await app.request('/api/v4/recover', {
      method: 'POST',
      headers: { ...headers, 'X-Sentinel-Key': reg.api_key },
      body: JSON.stringify(AMAZON_PAYLOAD),
    });
    expect(r5.status).toBe(200);
    const data5 = (await r5.json()) as any;
    expect(data5.quota.mode).toBe('API_KEY');
  });

  it('excludes qa_smoke from live append-only ledger KPIs', async () => {
    await app.request('/api/v4/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Fingerprint': 'ip-ledger-1' },
      body: JSON.stringify({ ...AMAZON_PAYLOAD, source: 'live' }),
    });
    await app.request('/api/v4/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Fingerprint': 'ip-ledger-2' },
      body: JSON.stringify({ ...AMAZON_PAYLOAD, source: 'qa_smoke' }),
    });

    const ledgerRes = await app.request('/api/v4/ledger');
    const ledger = (await ledgerRes.json()) as any;
    expect(ledger.append_only).toBe(true);
    expect(ledger.excludes_qa_smoke).toBe(true);
    expect(ledger.summary.total_entries).toBe(1);
    expect(ledger.summary.total_recoverable_usd).toBe(18450);
    expect(ledger.summary.total_contingency_fee_usd).toBe(3690);
  });

  it('handles 5 priced MCP tools, 1-byte Action Gate 403 drift, and free /api/v4/verify tamper check', async () => {
    const listRes = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as any;
    expect(listJson.result.tools.map((t: any) => t.name)).toEqual([
      'list_policy_packs',
      'audit_recovery_case',
      'generate_dispute_dossier',
      'verify_proof',
      'get_usage',
    ]);

    const auditRes = await app.request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Fingerprint': 'ip-mcp-1' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'audit_recovery_case', arguments: AMAZON_PAYLOAD },
      }),
    });
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as any;
    const token = auditJson.result.run.exactEffectToken;
    expect(token).toBeTruthy();

    // 1-byte drift on Exact-Effect Token -> HTTP 403
    const driftRes = await app.request('/api/v4/action-gate/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        executionParams: { ...token.params, recoverable_usd: token.params.recoverable_usd + 1 },
      }),
    });
    expect(driftRes.status).toBe(403);
    const driftJson = (await driftRes.json()) as any;
    expect(driftJson.state).toBe('HALTED_APPROVAL');

    // Exact match -> 200 SEALED
    const sealRes = await app.request('/api/v4/action-gate/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, executionParams: token.params }),
    });
    expect(sealRes.status).toBe(200);
    const sealJson = (await sealRes.json()) as any;
    expect(sealJson.state).toBe('SEALED');

    // Free forever Merkle verifier: valid vs 1-byte tamper
    const proof = auditJson.result.run.retailArtifacts.inclusionProof;
    const leafPayload = {
      kind: 'audit_summary',
      verdict: auditJson.result.run.verdict,
      recoverableUsd: auditJson.result.run.recoverableUsd,
      bundleJcsSha256: auditJson.result.run.retailArtifacts.bundleJcsSha256,
    };
    const vOk = await app.request('/api/v4/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leafPayload, proof }),
    });
    expect(((await vOk.json()) as any).status).toBe('VERIFIED');

    const vBad = await app.request('/api/v4/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leafPayload: { ...leafPayload, recoverableUsd: 18451 }, proof }),
    });
    expect(((await vBad.json()) as any).status).toBe('TAMPER DETECTED — FAILED');
  });
});
