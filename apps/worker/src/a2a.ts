/**
 * East-West Agent-to-Agent (A2A v1.0) Protocol router.
 *
 * Mounts:
 * - `GET /.well-known/agent-card.json` (RFC 8785 JCS canonicalized, optional Ed25519 signature)
 * - `POST /a2a` JSON-RPC 2.0 supporting:
 *   - `SendMessage`
 *   - `SendStreamingMessage` (SSE `text/event-stream`)
 *   - `GetTask`
 *   - `ListTasks` (strict UUID `tenant_id` scoped)
 *   - `CancelTask`
 */

import { Hono } from 'hono';
import {
  bytesToHex,
  canonicalizeJcs,
  sha256HexBytes,
} from '../../../packages/core/src/jcs';
import { isValidTenantUuid } from './agent/memory';
import { authenticateRequest, TenantApiKeyStore } from './auth';
import {
  cancelAgentTaskAsync,
  getAgentTask,
  listAgentTasksForTenant,
  runAgentTask,
  streamAgentTask,
  type AgentEnv,
  type AgentRunInput,
  type AgentTaskRecord,
} from './agent/orchestrator';

export const A2A_PROTOCOL_VERSION = '1.0' as const;

export interface A2aEnv extends AgentEnv {
  A2A_SIGNING_KEY_JWK?: string;
  A2A_KEY_ID?: string;
  A2A_PUBLIC_BASE_URL?: string;
}

export interface A2aAgentCard {
  protocolVersion: typeof A2A_PROTOCOL_VERSION;
  name: string;
  description: string;
  url: string;
  version: string;
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: Array<{
    id: string;
    name: string;
    description: string;
    tags: string[];
  }>;
  canonicalization: 'RFC8785-JCS';
  cardSha256: string;
  signatureScheme: 'ed25519' | 'unsigned-card-sha256';
  signature: string | null;
  keyId: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function toA2aState(status: AgentTaskRecord['status']): string {
  switch (status) {
    case 'COMPLETED':
      return 'completed';
    case 'HUMAN_REVIEW_REQUIRED':
    case 'INPUT_REQUIRED':
      return 'input-required';
    case 'CANCELED':
      return 'canceled';
    case 'FAILED':
      return 'failed';
    default:
      return 'working';
  }
}

function toA2aTask(record: AgentTaskRecord) {
  return {
    id: record.taskId,
    contextId: record.tenantId ?? 'unscoped',
    status: {
      state: toA2aState(record.status),
      timestamp: record.updatedAt,
      message: {
        role: 'agent',
        parts: [
          {
            kind: 'text',
            text: `Verdict: ${record.verdict} (${record.packId}, ${record.findings.length} finding(s), kill_switch=${record.killSwitchTriggered})`,
          },
        ],
      },
    },
    artifacts: [
      {
        artifactId: `${record.taskId}-decision`,
        name: 'sentinel-compliance-decision',
        parts: [
          {
            kind: 'data',
            data: {
              verdict: record.verdict,
              voidable: record.voidable,
              killSwitchTriggered: record.killSwitchTriggered,
              minConfidence: record.minConfidence,
              totalExposure: record.totalExposure,
              currency: record.currency,
              merkleRoot: record.merkleRoot,
              checkpoint: record.checkpoint,
              findings: record.findings,
              inputRequired: record.inputRequired,
            },
          },
        ],
      },
    ],
    metadata: {
      packId: record.packId,
      stepsExecuted: record.stepsExecuted,
      elapsedMs: record.elapsedMs,
      eventChainValid: record.eventChainValid,
      plannerUsed: record.plannerUsed,
    },
  };
}

/**
 * Builds the canonical A2A v1.0 Agent Card. Signs the RFC 8785 JCS bytes with Ed25519
 * when `env.A2A_SIGNING_KEY_JWK` is bound; otherwise emits honest `unsigned-card-sha256`.
 */
export async function buildSignedAgentCard(
  baseUrl: string,
  env: A2aEnv = {}
): Promise<A2aAgentCard> {
  const unsignedBody = {
    protocolVersion: A2A_PROTOCOL_VERSION,
    name: 'Sentinel Trade-Compliance Clearinghouse',
    description:
      'Deterministic neuro-symbolic verification gateway for 46 CFR Part 541, UCP 600, PINT AE 1.0.5, and 3-way match with RFC 6962 Merkle transparency proofs.',
    url: `${baseUrl.replace(/\/+$/, '')}/a2a`,
    version: '2.0.0',
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    defaultInputModes: ['application/json', 'text/plain'],
    defaultOutputModes: ['application/json', 'text/event-stream'],
    skills: [
      {
        id: 'fmc541-audit',
        name: 'FMC 46 CFR Part 541 Demurrage & Detention Audit',
        description: 'Checks § 541.6(a)-(e) elements, § 541.7 issuance clock, and § 541.8 dispute clocks.',
        tags: ['fmc541', 'maritime', 'detention', 'demurrage'],
      },
      {
        id: 'ucp600-verify',
        name: 'UCP 600 / ISBP 821 Letter of Credit Cross-Document Check',
        description: 'Validates MT700, commercial invoice, BoL/AWB, packing list, insurance, and Art. 14(b) clocks.',
        tags: ['ucp600', 'lc', 'trade-finance'],
      },
      {
        id: 'pint-ae-validate',
        name: 'UAE Peppol PINT AE 1.0.5 Pre-Flight Validation & UBL 2.1 XML',
        description: 'Runs MOD_01-MOD_13 compliance rules and emits canonical UBL 2.1 XML on PASS.',
        tags: ['pint-ae', 'einvoicing', 'ubl'],
      },
      {
        id: 'three-way-match',
        name: 'Freight & Retail 1P Three-Way Match',
        description: 'Matches Rate Con / BoL / Invoice or PO / POD / ASN / Invoice with duplicate guards.',
        tags: ['3wm', 'freight', 'retail'],
      },
      {
        id: 'merkle-transparency',
        name: 'RFC 6962 Merkle Transparency Proofing',
        description: 'Produces verifiable domain-separated inclusion proofs and signed/unsigned checkpoints.',
        tags: ['merkle', 'audit', 'rfc6962'],
      },
    ],
    canonicalization: 'RFC8785-JCS' as const,
  };

  const jcs = canonicalizeJcs(unsignedBody);
  const jcsUint8 = new TextEncoder().encode(jcs);
  const cardSha256 = await sha256HexBytes(jcsUint8);

  const rawKey = env.A2A_SIGNING_KEY_JWK?.trim();
  if (rawKey) {
    try {
      const privateJwk = JSON.parse(rawKey) as JsonWebKey;
      const key = await crypto.subtle.importKey(
        'jwk',
        privateJwk,
        { name: 'Ed25519' },
        false,
        ['sign']
      );
      const sigBuffer = await crypto.subtle.sign('Ed25519', key, jcsUint8);
      return {
        ...unsignedBody,
        cardSha256,
        signatureScheme: 'ed25519',
        signature: bytesToHex(new Uint8Array(sigBuffer)),
        keyId: env.A2A_KEY_ID?.trim() || 'sentinel-a2a-ed25519',
      };
    } catch {
      // Fall through honestly to unsigned digest when signing key is invalid.
    }
  }

  return {
    ...unsignedBody,
    cardSha256,
    signatureScheme: 'unsigned-card-sha256',
    signature: null,
    keyId: null,
  };
}

function extractAgentInputFromParams(params: Record<string, unknown>): AgentRunInput {
  const message = isRecord(params.message) ? params.message : {};
  const parts = Array.isArray(message.parts) ? message.parts : [];
  let dataPayload: Record<string, unknown> = {};
  let textPayload = '';

  for (const p of parts) {
    if (!isRecord(p)) continue;
    if (p.kind === 'data' && isRecord(p.data)) {
      dataPayload = { ...dataPayload, ...p.data };
    } else if (p.kind === 'text' && typeof p.text === 'string') {
      textPayload = textPayload ? `${textPayload}\n${p.text}` : p.text;
    }
  }

  const tenantId =
    typeof params.tenant_id === 'string'
      ? params.tenant_id
      : typeof params.tenantId === 'string'
        ? params.tenantId
        : typeof dataPayload.tenant_id === 'string'
          ? dataPayload.tenant_id
          : typeof dataPayload.tenantId === 'string'
            ? dataPayload.tenantId
            : undefined;

  return {
    ...(dataPayload as AgentRunInput),
    tenantId,
    rawText: textPayload || (typeof dataPayload.rawText === 'string' ? dataPayload.rawText : undefined),
    taskId: typeof params.taskId === 'string' ? params.taskId : undefined,
  };
}

/**
 * Creates a standalone Hono router serving A2A v1.0 Agent Card & JSON-RPC 2.0 endpoints.
 */
export function createA2aRouter(options: { apiKeyStore?: TenantApiKeyStore } = {}) {
  const apiKeyStore = options.apiKeyStore ?? new TenantApiKeyStore();
  const router = new Hono<{ Bindings: A2aEnv }>();

  router.get('/.well-known/agent-card.json', async (c) => {
    const reqUrl = new URL(c.req.url);
    const baseUrl = c.env?.A2A_PUBLIC_BASE_URL?.trim() || `${reqUrl.protocol}//${reqUrl.host}`;
    const card = await buildSignedAgentCard(baseUrl, c.env);
    c.header('X-A2A-Protocol-Version', A2A_PROTOCOL_VERSION);
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(card, 200);
  });

  router.post('/a2a', async (c) => {
    c.header('X-A2A-Protocol-Version', A2A_PROTOCOL_VERSION);

    let rpc: unknown;
    try {
      rpc = await c.req.json();
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }

    if (!isRecord(rpc)) {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }, 400);
    }

    const id =
      typeof rpc.id === 'string' || typeof rpc.id === 'number' || rpc.id === null
        ? rpc.id
        : null;
    if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return c.json({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 envelope' } }, 400);
    }

    const method = rpc.method;
    const params = isRecord(rpc.params) ? rpc.params : {};

    // 1. SendMessage
    if (method === 'SendMessage') {
      const input = extractAgentInputFromParams(params);
      const rawTenant = params.tenant_id ?? params.tenantId;
      if (rawTenant !== undefined && !isValidTenantUuid(rawTenant)) {
        return c.json(
          { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid tenant_id: expected RFC 4122 UUID.' } },
          400
        );
      }
      const record = await runAgentTask(input, c.env);
      return c.json({ jsonrpc: '2.0', id, result: toA2aTask(record) }, 200);
    }

    // 2. SendStreamingMessage (SSE)
    if (method === 'SendStreamingMessage') {
      const input = extractAgentInputFromParams(params);
      const rawTenant = params.tenant_id ?? params.tenantId;
      if (rawTenant !== undefined && !isValidTenantUuid(rawTenant)) {
        return c.json(
          { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid tenant_id: expected RFC 4122 UUID.' } },
          400
        );
      }
      return streamAgentTask(input, c.env);
    }

    // 3. GetTask
    if (method === 'GetTask') {
      const taskId = typeof params.id === 'string' ? params.id : typeof params.taskId === 'string' ? params.taskId : '';
      if (!taskId) {
        return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Missing task id.' } }, 400);
      }
      const tenantId = typeof params.tenant_id === 'string'
        ? params.tenant_id
        : typeof params.tenantId === 'string'
          ? params.tenantId
          : undefined;
      if (tenantId !== undefined && !isValidTenantUuid(tenantId)) {
        return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid tenant_id: expected UUID.' } }, 400);
      }
      const task = getAgentTask(taskId, tenantId);
      if (!task) {
        return c.json({ jsonrpc: '2.0', id, error: { code: -32001, message: 'Task not found.' } }, 404);
      }
      return c.json({ jsonrpc: '2.0', id, result: toA2aTask(task) }, 200);
    }

    // 4. ListTasks (strict UUID tenant_id scoped!)
    if (method === 'ListTasks') {
      const tenantId =
        typeof params.tenant_id === 'string'
          ? params.tenant_id
          : typeof params.tenantId === 'string'
            ? params.tenantId
            : '';
      if (!isValidTenantUuid(tenantId)) {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: 'Strict tenant isolation: ListTasks requires a valid UUID tenant_id.',
            },
          },
          400
        );
      }
      const tasks = listAgentTasksForTenant(tenantId).map(toA2aTask);
      return c.json({ jsonrpc: '2.0', id, result: { tenant_id: tenantId.toLowerCase(), tasks } }, 200);
    }

    // 5. CancelTask
    if (method === 'CancelTask') {
      const taskId = typeof params.id === 'string' ? params.id : typeof params.taskId === 'string' ? params.taskId : '';
      if (!taskId) {
        return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Missing task id.' } }, 400);
      }
      const tenantHint = typeof params.tenant_id === 'string'
        ? params.tenant_id
        : typeof params.tenantId === 'string'
          ? params.tenantId
          : undefined;
      if (tenantHint !== undefined && !isValidTenantUuid(tenantHint)) {
        return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid tenant_id: expected UUID.' } }, 400);
      }
      const auth = await authenticateRequest(c.req.raw.headers, apiKeyStore, {
        env: c.env,
        requiredScope: 'agent:run',
      });
      if (!auth.ok) {
        return c.json(
          { jsonrpc: '2.0', id, error: { code: -32000, message: 'Unauthorized agent task cancellation.' } },
          auth.status
        );
      }
      if (tenantHint && tenantHint.toLowerCase() !== auth.principal.tenantId) {
        return c.json(
          { jsonrpc: '2.0', id, error: { code: -32003, message: 'Tenant hint does not match authenticated tenant.' } },
          403
        );
      }
      const res = await cancelAgentTaskAsync(taskId, auth.principal.tenantId, c.env);
      if (!res.ok) {
        const status =
          res.reason === 'persistence_failed'
            ? 503
            : res.reason === 'forbidden'
              ? 403
              : res.reason === 'already_canceled'
                ? 409
                : 404;
        return c.json(
          { jsonrpc: '2.0', id, error: { code: -32001, message: `CancelTask failed: ${res.reason}` } },
          status
        );
      }
      return c.json({ jsonrpc: '2.0', id, result: toA2aTask(res.task!) }, 200);
    }

    return c.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }, 404);
  });

  return router;
}
