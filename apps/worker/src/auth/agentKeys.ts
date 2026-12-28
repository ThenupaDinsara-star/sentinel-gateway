/**
 * Self-Serve Agent Keys & 3-Free-Audit Anti-Abuse Gate (`apps/worker/src/auth/agentKeys.ts`).
 *
 * - Zero-sales-call registration issuing scoped hashed API keys (`sg_live_...` / `sg_test_...`).
 * - Plan tiers: `"contingency_20pct" | "payg_agent"`.
 * - Enforces a strict 3-free-audit limit for unauthenticated traffic (IP/fingerprint bucket),
 *   returning HTTP 402 Payment Required with $0-upfront 20% contingency onboarding and
 *   $15.00 / $49.00 agent toll instructions once exhausted.
 */

import { jcsSha256Hex } from '../../../../packages/core/src/jcs';

export const FREE_UNAUTH_AUDIT_LIMIT = 3 as const;

export type AgentPlanTier = 'contingency_20pct' | 'payg_agent';

export interface AgentKeyRecord {
  agent_id: string;
  api_key_id: string;
  key_hash: string;
  prefix: 'sg_live_' | 'sg_test_';
  plan_tier: AgentPlanTier;
  agent_name: string;
  scopes: string[];
  created_at: string;
  audits_used: number;
}

export interface RegisterAgentKeyResult {
  agent_id: string;
  api_key_id: string;
  api_key: string; // returned ONCE at issuance
  plan_tier: AgentPlanTier;
  scopes: string[];
  created_at: string;
  commercial_terms: {
    upfront_usd: 0;
    contingency_fee_pct: 20;
    payg_audit_usd: 15;
    payg_dossier_usd: 49;
    verify_proof_usd: 0;
  };
}

export type AuditGateDecision =
  | {
      allowed: true;
      mode: 'API_KEY' | 'FREE_TRIAL';
      agent_id: string;
      api_key_id: string | null;
      plan_tier: AgentPlanTier | 'free_unauth';
      free_audits_used: number;
      free_audits_remaining: number;
    }
  | {
      allowed: false;
      http_status: 402;
      code: 'PAYMENT_REQUIRED';
      free_audits_used: number;
      free_audits_limit: typeof FREE_UNAUTH_AUDIT_LIMIT;
      free_audits_remaining: 0;
      message: string;
      onboarding: {
        contingency_option: string;
        register_endpoint: '/api/v4/agents/register';
        payg_audit_usd: 15.0;
        payg_dossier_usd: 49.0;
        free_forever: ['/verify/:id', '/api/v4/policy-packs', '/.well-known/agent.json'];
      };
    };

const keyStoreByHash = new Map<string, AgentKeyRecord>();
const unauthBuckets = new Map<string, { count: number; updatedAt: number }>();

function randomHex(bytesLen: number): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function hashApiKey(rawKey: string): Promise<string> {
  return jcsSha256Hex({ kind: 'sentinel-v4-key', key: rawKey.trim() });
}

export async function registerAgentKey(input: {
  agentName?: string;
  planTier?: AgentPlanTier;
  mode?: 'live' | 'test';
}): Promise<RegisterAgentKeyResult> {
  const plan_tier: AgentPlanTier =
    input.planTier === 'payg_agent' ? 'payg_agent' : 'contingency_20pct';
  const prefix: 'sg_live_' | 'sg_test_' = input.mode === 'test' ? 'sg_test_' : 'sg_live_';
  const secret = randomHex(20);
  const api_key = `${prefix}${secret}`;
  const key_hash = await hashApiKey(api_key);
  const agent_id = `agt_${randomHex(6)}`;
  const api_key_id = `key_${randomHex(6)}`;
  const created_at = new Date().toISOString();
  const scopes = [
    'policy_packs:read',
    'recovery:audit',
    'dispute:dossier',
    'proof:verify',
    'usage:read',
  ];

  const record: AgentKeyRecord = {
    agent_id,
    api_key_id,
    key_hash,
    prefix,
    plan_tier,
    agent_name: (input.agentName ?? 'autonomous-agent').slice(0, 80),
    scopes,
    created_at,
    audits_used: 0,
  };
  keyStoreByHash.set(key_hash, record);

  return {
    agent_id,
    api_key_id,
    api_key,
    plan_tier,
    scopes,
    created_at,
    commercial_terms: {
      upfront_usd: 0,
      contingency_fee_pct: 20,
      payg_audit_usd: 15,
      payg_dossier_usd: 49,
      verify_proof_usd: 0,
    },
  };
}

export async function lookupAgentKey(rawKey?: string | null): Promise<AgentKeyRecord | null> {
  if (!rawKey || !rawKey.trim()) return null;
  const cleaned = rawKey.trim().replace(/^Bearer\s+/i, '');
  const hash = await hashApiKey(cleaned);
  return keyStoreByHash.get(hash) ?? null;
}

export async function checkAndConsumeAuditQuota(input: {
  apiKey?: string | null;
  clientFingerprint: string;
}): Promise<AuditGateDecision> {
  const keyRecord = await lookupAgentKey(input.apiKey);
  if (keyRecord) {
    keyRecord.audits_used += 1;
    return {
      allowed: true,
      mode: 'API_KEY',
      agent_id: keyRecord.agent_id,
      api_key_id: keyRecord.api_key_id,
      plan_tier: keyRecord.plan_tier,
      free_audits_used: 0,
      free_audits_remaining: FREE_UNAUTH_AUDIT_LIMIT,
    };
  }

  const bucketKey = input.clientFingerprint.trim().toLowerCase() || 'anonymous';
  const existing = unauthBuckets.get(bucketKey) ?? { count: 0, updatedAt: Date.now() };
  if (existing.count >= FREE_UNAUTH_AUDIT_LIMIT) {
    return {
      allowed: false,
      http_status: 402,
      code: 'PAYMENT_REQUIRED',
      free_audits_used: existing.count,
      free_audits_limit: FREE_UNAUTH_AUDIT_LIMIT,
      free_audits_remaining: 0,
      message:
        '3 free unauthenticated recovery audits exhausted. Register a $0-upfront 20% contingency key or pay $15.00 USD per automated audit ($49.00 per dossier; $0.00 under contingency).',
      onboarding: {
        contingency_option: '$0 Upfront / 20% Performance Recovery Fee on verified recovered cash',
        register_endpoint: '/api/v4/agents/register',
        payg_audit_usd: 15.0,
        payg_dossier_usd: 49.0,
        free_forever: ['/verify/:id', '/api/v4/policy-packs', '/.well-known/agent.json'],
      },
    };
  }

  existing.count += 1;
  existing.updatedAt = Date.now();
  unauthBuckets.set(bucketKey, existing);

  return {
    allowed: true,
    mode: 'FREE_TRIAL',
    agent_id: `anon_${bucketKey.slice(0, 12).replace(/[^a-z0-9_-]/g, '') || 'guest'}`,
    api_key_id: null,
    plan_tier: 'free_unauth',
    free_audits_used: existing.count,
    free_audits_remaining: Math.max(0, FREE_UNAUTH_AUDIT_LIMIT - existing.count),
  };
}

export function getUnauthUsage(clientFingerprint: string): {
  used: number;
  limit: number;
  remaining: number;
} {
  const bucketKey = clientFingerprint.trim().toLowerCase() || 'anonymous';
  const used = unauthBuckets.get(bucketKey)?.count ?? 0;
  return {
    used,
    limit: FREE_UNAUTH_AUDIT_LIMIT,
    remaining: Math.max(0, FREE_UNAUTH_AUDIT_LIMIT - used),
  };
}

export function resetAgentKeyStoresForTests(): void {
  keyStoreByHash.clear();
  unauthBuckets.clear();
}
