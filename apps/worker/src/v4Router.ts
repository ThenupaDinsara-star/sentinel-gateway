/**
 * Sentinel Gateway v4.0 Edge API Router (`apps/worker/src/v4Router.ts`).
 *
 * Mounts:
 * - GET  /.well-known/agent.json
 * - GET  /api/v4/policy-packs
 * - POST /api/v4/agents/register
 * - GET  /api/v4/usage
 * - GET  /api/v4/ledger
 * - POST /api/v4/recover
 * - POST /api/v4/action-gate/verify
 * - POST /api/v4/verify
 * - GET  /api/v4/mcp/tools
 * - POST /api/v4/mcp (5 priced hireable MCP tools)
 */

import { Hono } from 'hono';
import { verifyInclusionProof, type InclusionProof } from '../../../packages/core/src/transparencyLog';
import { listV4PolicyPacks } from './registry/policyPacks';
import {
  checkAndConsumeAuditQuota,
  FREE_UNAUTH_AUDIT_LIMIT,
  getUnauthUsage,
  lookupAgentKey,
  registerAgentKey,
  type AgentPlanTier,
} from './auth/agentKeys';
import {
  appendRecoveryLedgerEntry,
  listRecoveryLedgerEntries,
  summarizeRecoveryLedger,
} from './billing/ledger';
import { runV4AutonomousAgent } from './agent/v4Orchestrator';
import {
  getDriftAuditLog,
  verifyExactEffectExecution,
  type ExactEffectParams,
  type ExactEffectToken,
} from './gateway/actionGate';

export const V4_PRICED_MCP_TOOLS = [
  {
    name: 'list_policy_packs',
    price_usd: 0.0,
    pricing_note: 'Free forever discovery.',
    description: 'Lists Sentinel Gateway v4.0 policy packs (Retail 1P Deductions, VAMP/Agentic Mandates, FMC 541, PINT AE, UCP 600).',
  },
  {
    name: 'audit_recovery_case',
    price_usd: 15.0,
    pricing_note: '3 free unauthenticated audits; $15.00 USD thereafter or $0 upfront under 20% contingency.',
    description: 'Runs CaMeL quarantine + bounded ReAct agent + Zero-LLM Gate 03 recovery audit.',
  },
  {
    name: 'generate_dispute_dossier',
    price_usd: 49.0,
    pricing_note: '$49.00 USD PAYG or $0.00 under 20% contingency / non-recoverable verdict.',
    description: 'Generates submission-ready JSON/CSV, HTML rebuttal, CRLF .eml, .ics alert, and RFC 6962 Merkle proof.',
  },
  {
    name: 'verify_proof',
    price_usd: 0.0,
    pricing_note: 'Free forever offline deterministic verifier.',
    description: 'Verifies an RFC 6962 domain-separated Merkle inclusion proof; fails closed on 1-byte tamper.',
  },
  {
    name: 'get_usage',
    price_usd: 0.0,
    pricing_note: 'Free forever.',
    description: 'Returns free-audit quota counter and live append-only ledger summary.',
  },
] as const;

const SCOPE_DISCLAIMER =
  'Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.';

function getClientFingerprint(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP');
  const xff = req.headers.get('X-Forwarded-For')?.split(',')[0];
  const fp = req.headers.get('X-Client-Fingerprint');
  return (fp || cfIp || xff || 'local-demo').trim();
}

export function createV4Router() {
  const router = new Hono();

  // A2A v4.0 Agent Card
  router.get('/.well-known/agent.json', async (c) => {
    const origin = new URL(c.req.url).origin;
    const packs = await listV4PolicyPacks();
    return c.json({
      schema: 'sentinel-a2a-agent-card/v4',
      name: 'Sentinel Gateway v4.0 — Autonomous Commercial Cash-Recovery & Cryptographic Dispute Agent',
      version: '4.0.0',
      identity: 'autonomous_cash_recovery_agent',
      positioning: 'Profit-Center Autonomous Cash Recovery ($0 Upfront / 20% Performance Recovery Fee)',
      commercial_model: {
        contingency_upfront_usd: 0,
        contingency_fee_pct: 20,
        discovery_and_verify_usd: 0,
        free_unauth_audits: FREE_UNAUTH_AUDIT_LIMIT,
        payg_audit_usd: 15.0,
        payg_dossier_usd: 49.0,
        dossier_under_contingency_usd: 0.0,
      },
      endpoints: {
        agent_card: `${origin}/.well-known/agent.json`,
        a2a_jsonrpc: `${origin}/a2a`,
        mcp_stateless: `${origin}/mcp`,
        mcp_v4_priced: `${origin}/api/v4/mcp`,
        policy_packs: `${origin}/api/v4/policy-packs`,
        register_agent: `${origin}/api/v4/agents/register`,
        recover: `${origin}/api/v4/recover`,
        action_gate_verify: `${origin}/api/v4/action-gate/verify`,
        verify_proof: `${origin}/verify/:id`,
      },
      capabilities: [
        'camel_dual_llm_quarantine',
        'bounded_react_orchestrator',
        'autonomous_evidence_hunter',
        'taint_guarded_memory',
        'exact_effect_approval_gate_403',
        'retail_1p_line_by_line_shortage_otif',
        'visa_vamp_rule_4_1_23_mandate_verifier',
        'rfc8785_jcs_rfc6962_merkle_proofs',
      ],
      mcp_tools: V4_PRICED_MCP_TOOLS,
      policy_packs: packs.map((p) => ({
        pack_id: p.pack_id,
        version: p.version,
        tier: p.tier,
        rule_count: p.rule_count,
      })),
      disclosures: {
        arr_usd: 0,
        paying_clients: 0,
        fixtures: 'synthetic test fixtures',
        disclaimer: SCOPE_DISCLAIMER,
      },
    });
  });

  // Policy Pack Registry
  router.get('/api/v4/policy-packs', async (c) => {
    const packs = await listV4PolicyPacks();
    return c.json({ ok: true, count: packs.length, packs, disclaimer: SCOPE_DISCLAIMER });
  });

  // Self-serve agent registration (zero sales call)
  router.post('/api/v4/agents/register', async (c) => {
    let body: { agentName?: string; planTier?: AgentPlanTier; mode?: 'live' | 'test' } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      body = {};
    }
    const issued = await registerAgentKey({
      agentName: body.agentName,
      planTier: body.planTier,
      mode: body.mode,
    });
    return c.json({ ok: true, ...issued }, 201);
  });

  // Live free-audit quota counter
  router.get('/api/v4/usage', async (c) => {
    const apiKey = c.req.header('X-Sentinel-Key') || c.req.header('Authorization');
    const keyRecord = await lookupAgentKey(apiKey);
    const unauth = getUnauthUsage(getClientFingerprint(c.req.raw));
    return c.json({
      ok: true,
      authenticated: Boolean(keyRecord),
      plan_tier: keyRecord?.plan_tier ?? 'free_unauth',
      free_audits: unauth,
      ledger_summary: summarizeRecoveryLedger({ excludeQaSmoke: true }),
    });
  });

  // Append-only Recovery & Toll Ledger
  router.get('/api/v4/ledger', (c) => {
    const limit = Number(c.req.query('limit') ?? '50') || 50;
    const entries = listRecoveryLedgerEntries({ limit, excludeQaSmoke: true });
    const summary = summarizeRecoveryLedger({ excludeQaSmoke: true });
    return c.json({
      ok: true,
      append_only: true,
      excludes_qa_smoke: true,
      summary,
      entries,
      drift_blocks: getDriftAuditLog().slice(-20).reverse(),
    });
  });

  // Autonomous Recovery Run (3-free-audit HTTP 402 gate)
  router.post('/api/v4/recover', async (c) => {
    const apiKey = c.req.header('X-Sentinel-Key') || c.req.header('Authorization');
    const gate = await checkAndConsumeAuditQuota({
      apiKey,
      clientFingerprint: getClientFingerprint(c.req.raw),
    });
    if (!gate.allowed) {
      return c.json(gate, 402);
    }

    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const rawBundle =
      body.bundle && typeof body.bundle === 'object'
        ? (body.bundle as Record<string, unknown>)
        : body;
    const caseId =
      typeof body.caseId === 'string' && body.caseId.trim()
        ? body.caseId.trim()
        : typeof rawBundle.claimId === 'string'
          ? rawBundle.claimId
          : `CASE-${Date.now()}`;

    const result = await runV4AutonomousAgent({
      caseId,
      origin: typeof body.origin === 'string' ? body.origin : 'api_v4_recover',
      rawBundle,
      availableEvidence: Array.isArray(body.availableEvidence) ? (body.availableEvidence as any) : undefined,
      visionConfidence: typeof body.visionConfidence === 'number' ? body.visionConfidence : undefined,
      schemaConfidence: typeof body.schemaConfidence === 'number' ? body.schemaConfidence : undefined,
      laneHint: body.laneHint === 'AGENTIC_COMMERCE_DISPUTE' || body.laneHint === 'RETAIL_1P_DEDUCTION' ? body.laneHint : undefined,
    });

    const tollFee = gate.mode === 'API_KEY' && gate.plan_tier === 'payg_agent' ? 15.0 : 0.0;
    const ledgerEntry = await appendRecoveryLedgerEntry({
      agent_id: gate.agent_id,
      api_key_id: gate.api_key_id,
      pack_id: result.retailAudit?.packId ?? result.agenticAudit?.packId ?? 'retail-1p-deductions-v4',
      tool_name: 'audit_recovery_case',
      verdict: result.verdict,
      recoverable_usd: result.recoverableUsd,
      compute_cost_usd: null, // deterministic Zero-LLM fast-path; external LLM cost UNKNOWN
      toll_fee_usd: tollFee,
      latency_ms: result.elapsedMs,
      source: typeof body.source === 'string' ? body.source : 'live',
    });

    return c.json({
      ok: true,
      quota: gate,
      ledger_entry: ledgerEntry,
      ...result,
    });
  });

  // Exact-Effect Action Gate verification (1-byte parameter drift -> HTTP 403)
  router.post('/api/v4/action-gate/verify', async (c) => {
    let body: { token?: ExactEffectToken; executionParams?: ExactEffectParams };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    if (!body.token || !body.executionParams) {
      return c.json({ ok: false, error: 'Missing token or executionParams' }, 400);
    }
    const result = await verifyExactEffectExecution({
      token: body.token,
      executionParams: body.executionParams,
    });
    return c.json({ ok: result.allowed, ...result }, result.httpStatus);
  });

  // Free forever offline deterministic RFC 6962 verifier
  router.post('/api/v4/verify', async (c) => {
    let body: { leafPayload?: unknown; proof?: InclusionProof };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ ok: false, valid: false, error: 'Invalid JSON body' }, 400);
    }
    if (!body.proof) {
      return c.json({ ok: false, valid: false, error: 'Missing proof' }, 400);
    }
    const valid = await verifyInclusionProof(body.leafPayload, body.proof);
    return c.json({
      ok: true,
      valid,
      status: valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED',
      price_usd: 0.0,
    });
  });

  // Priced MCP tools metadata
  router.get('/api/v4/mcp/tools', (c) => {
    return c.json({
      ok: true,
      protocol: 'MCP',
      pricing_model: '$0 free discovery & verify | 3 free audits | $15 audit | $49 dossier ($0 under 20% contingency)',
      tools: V4_PRICED_MCP_TOOLS,
    });
  });

  // 5 priced hireable MCP tools JSON-RPC handler
  router.post('/api/v4/mcp', async (c) => {
    let rpc: { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
    try {
      rpc = (await c.req.json()) as typeof rpc;
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    const id = rpc.id ?? null;

    if (rpc.method === 'tools/list') {
      return c.json({ jsonrpc: '2.0', id, result: { tools: V4_PRICED_MCP_TOOLS } });
    }
    if (rpc.method !== 'tools/call') {
      return c.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported method: ${String(rpc.method)}` } }, 400);
    }

    const toolName = rpc.params?.name ?? '';
    const args = rpc.params?.arguments ?? {};

    if (toolName === 'list_policy_packs') {
      const packs = await listV4PolicyPacks();
      return c.json({ jsonrpc: '2.0', id, result: { price_usd: 0.0, packs } });
    }
    if (toolName === 'get_usage') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          price_usd: 0.0,
          free_audits: getUnauthUsage(getClientFingerprint(c.req.raw)),
          ledger_summary: summarizeRecoveryLedger({ excludeQaSmoke: true }),
        },
      });
    }
    if (toolName === 'verify_proof') {
      const valid = await verifyInclusionProof(args.leafPayload, args.proof as InclusionProof);
      return c.json({
        jsonrpc: '2.0',
        id,
        result: { price_usd: 0.0, valid, status: valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED' },
      });
    }
    if (toolName === 'audit_recovery_case' || toolName === 'generate_dispute_dossier') {
      const apiKey = c.req.header('X-Sentinel-Key') || c.req.header('Authorization');
      const gate = await checkAndConsumeAuditQuota({
        apiKey,
        clientFingerprint: getClientFingerprint(c.req.raw),
      });
      if (!gate.allowed) {
        return c.json({ jsonrpc: '2.0', id, error: { code: 402, message: gate.message, data: gate } }, 402);
      }
      const bundle = (args.bundle as Record<string, unknown>) ?? args;
      const runRes = await runV4AutonomousAgent({
        caseId: String(bundle.claimId ?? args.caseId ?? `MCP-${Date.now()}`),
        origin: `mcp:${toolName}`,
        rawBundle: bundle,
      });
      const isContingency = gate.plan_tier === 'contingency_20pct';
      const isRecoverable = runRes.recoverableUsd > 0;
      const priceUsd =
        toolName === 'audit_recovery_case'
          ? gate.mode === 'FREE_TRIAL' || isContingency
            ? 0.0
            : 15.0
          : isContingency || !isRecoverable
            ? 0.0
            : 49.0;
      await appendRecoveryLedgerEntry({
        agent_id: gate.agent_id,
        api_key_id: gate.api_key_id,
        pack_id: runRes.retailAudit?.packId ?? runRes.agenticAudit?.packId ?? 'retail-1p-deductions-v4',
        tool_name: toolName,
        verdict: runRes.verdict,
        recoverable_usd: runRes.recoverableUsd,
        compute_cost_usd: null,
        toll_fee_usd: priceUsd,
        latency_ms: runRes.elapsedMs,
        source: typeof args.source === 'string' ? args.source : 'mcp',
      });
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          tool: toolName,
          price_usd: priceUsd,
          quota: gate,
          run: runRes,
        },
      });
    }

    return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } }, 400);
  });

  return router;
}
