/**
 * Sentinel Gateway v4.0.0-final Edge API Router (`apps/worker/src/v4Router.ts`).
 *
 * Mounts:
 * - GET  /.well-known/agent.json
 * - GET  /api/v4/policy-packs
 * - GET  /api/v4/metrics
 * - POST /api/v4/agents/register
 * - GET  /api/v4/usage
 * - GET  /api/v4/ledger
 * - POST /api/v4/mandates/seal          ($0.05 pre-checkout Visa 4.1.23 / AP2 / ACP / EMVCo seal)
 * - POST /api/v4/webhooks/ingest        (HMAC-SHA256 X-Sentinel-Signature fail-closed 401)
 * - POST /api/v4/recover                (alias: POST /api/v4/audit)
 * - POST /api/v4/action-gate/verify     (alias: POST /api/v4/action/execute)
 * - POST /api/v4/verify                 ($0.00 forever RFC 6962 verifier)
 * - POST /api/v4/tap/verify             (Visa TAP / RFC 9421 signature verification)
 * - GET  /verify/:id                    (strict CSP for v4_ sealed proofs; falls through for v3 IDs)
 * - GET  /api/v4/mcp/tools
 * - POST /api/v4/mcp                    (priced MCP tools including TAP verification)
 */

import { Hono, type Context } from 'hono';
import { constantTimeEqualHex } from '../../../packages/core/src/jcs';
import { verifyInclusionProof, type InclusionProof } from '../../../packages/core/src/transparencyLog';
import {
  sealAgenticMandatePreCheckout,
  type PreCheckoutMandateSealInput,
} from '../../../packages/core/src/rules/agenticDisputes';
import { quarantineParseArtifact } from './sandbox/quarantineParser';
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
  getLedgerStorageMode,
  listRecoveryLedgerEntries,
  summarizeRecoveryLedger,
  type LedgerPersistEnv,
} from './billing/ledger';
import { runV4AutonomousAgent } from './agent/v4Orchestrator';
import {
  getDriftAuditLog,
  verifyExactEffectExecution,
  type ExactEffectParams,
  type ExactEffectToken,
} from './gateway/actionGate';
import {
  confirmSettlementIntent,
  createSettlementIntent,
  getSettlementRailsSummary,
  listSettlementIntents,
  type SettlementEnv,
  type SettlementRailId,
} from './settlement/collectionRail';
import { verifyTapSignature, type TapVerificationInput } from './tap';
import { createPqcAttestation, PqcError, verifyPqcAttestation } from './pqc';
import {
  getZkPassport,
  proveZkCap,
  renderZkBadgeSvg,
  resetZkMandateStateForTests,
  verifyZkCap,
} from './zkMandate';
import {
  appendMemoryTransparencyLeaf,
  decapsulateMemorySealedPayload,
  getConsensusLedgerStub,
  getMemoryInclusionEntry,
  getMemoryKemPublicKey,
  getMemoryTransparencyHead,
  LedgerUnavailableError,
  type ConsensusLedgerBinding,
} from './consensusLedger';
import type { SaasEnv } from './saas/db';
import { enforceRateLimit } from './saas/httpSecurity';
import {
  authenticateAndEnforceApiKey,
  recordUsageAndDeliverWebhooks,
  type ApiKeyAuthResult,
} from './saas/keysAndPoliciesRouter';
import {
  buildLlmsFullTxt,
  buildRobotsTxt,
  buildSitemapXml,
  getCanonicalOrigin,
  type SeoEnv,
} from './edgeSeo';
import { recordLoop2VerifierHit } from './autonomousRouter';

export const V4_PRICED_MCP_TOOLS = [
  {
    name: 'list_policy_packs',
    price_usd: 0.0,
    pricing_note: 'Free forever discovery.',
    description:
      'Lists Sentinel Gateway v4.0 policy packs (Agentic Mandates primary hero, Retail 1P secondary hero, FMC 541, PINT AE, UCP 600).',
  },
  {
    name: 'seal_agentic_mandate',
    price_usd: 0.05,
    pricing_note: '$0.05 USD per pre-checkout Visa 4.1.23 / AP2 / ACP / EMVCo Intent Merkle seal.',
    description:
      'Quarantines prompt-injections, validates 4.1.23 consent/expiry/cap/MCC, seals RFC 8785 + RFC 6962 proof, and returns /verify/:id.',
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
    description:
      'Generates submission-ready JSON/CSV, HTML rebuttal, CRLF .eml, .ics alert, and RFC 6962 Merkle proof.',
  },
  {
    name: 'verify_proof',
    price_usd: 0.0,
    pricing_note: 'Free forever offline deterministic verifier.',
    description: 'Verifies an RFC 6962 domain-separated Merkle inclusion proof; fails closed on 1-byte tamper.',
  },
  {
    name: 'verify_tap_signature',
    price_usd: 0.0,
    pricing_note: 'Free Visa Trusted Agent Protocol / Cloudflare Web Bot Auth verification.',
    description: 'Verifies RFC 9421 Ed25519 HTTP Message Signatures tagged for Visa TAP or Web Bot Auth.',
    inputSchema: {
      type: 'object',
      properties: {
        method: { type: 'string' },
        url: { type: 'string' },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
        jwks: { type: 'object' },
      },
      required: ['method', 'url', 'headers'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_usage',
    price_usd: 0.0,
    pricing_note: 'Free forever.',
    description: 'Returns free-audit quota counter, storage_mode, and live append-only ledger summary.',
  },
  {
    name: 'attest_post_quantum_mandate',
    price_usd: 0.0,
    pricing_note: 'Free NIST FIPS 204 ML-DSA-65 hybrid Merkle attestation.',
    description: 'Signs a mandate hash or RFC 6962 Merkle root with ML-DSA-65 and HMAC-SHA-256.',
    inputSchema: {
      type: 'object',
      properties: {
        mandateHash: { type: 'string' },
        merkleRoot: { type: 'string' },
      },
      additionalProperties: false,
      oneOf: [{ required: ['mandateHash'] }, { required: ['merkleRoot'] }],
    },
  },
  {
    name: 'verify_zk_blind_mandate',
    price_usd: 0.0,
    pricing_note: 'Free Zero-Knowledge Ristretto255 Pedersen + CDS94 blind cap clearing with NIST FIPS 204 ML-DSA-65 receipt.',
    description:
      'Verifies a 12-bit Ristretto255 Pedersen commitment and CDS94 Sigma OR-proofs without revealing secretMaxCap, burns the anti-double-spend nullifier, and issues an ML-DSA-65 passport.',
    inputSchema: {
      type: 'object',
      properties: {
        commitment: { type: 'string' },
        orderAmount: { type: 'number' },
        unitScale: { type: 'number' },
        spendNonce: { type: 'string' },
        nullifier: { type: 'string' },
        proof: { type: 'object' },
      },
      required: ['commitment', 'orderAmount', 'spendNonce', 'nullifier', 'proof'],
      additionalProperties: false,
    },
  },
] as const;

const SCOPE_DISCLAIMER =
  'Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.';

const STRICT_VERIFY_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';";

interface V4StoredProof {
  id: string;
  kind: 'PRE_CHECKOUT_MANDATE_SEAL' | 'AUTONOMOUS_RECOVERY_AUDIT';
  verdict: string;
  merkleRoot: string;
  bundleJcsSha256: string;
  sealedAt: string;
  summary: Record<string, unknown>;
}

const v4ProofStore = new Map<string, V4StoredProof>();

function storeV4Proof(record: V4StoredProof): void {
  v4ProofStore.set(record.id, record);
  if (v4ProofStore.size > 500) {
    const oldest = v4ProofStore.keys().next().value;
    if (oldest) v4ProofStore.delete(oldest);
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientFingerprint(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP');
  const xff = req.headers.get('X-Forwarded-For')?.split(',')[0];
  const fp = req.headers.get('X-Client-Fingerprint');
  return (fp || cfIp || xff || 'local-demo').trim();
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

async function computeHmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return bytesToHex(new Uint8Array(sig));
}

function getWebhookSecret(env?: { INGEST_WEBHOOK_SECRET?: string; SENTINEL_WEBHOOK_SECRET?: string }): string {
  return (
    env?.SENTINEL_WEBHOOK_SECRET?.trim() ||
    env?.INGEST_WEBHOOK_SECRET?.trim() ||
    'sentinel-v4-default-webhook-secret'
  );
}

type V4Env = LedgerPersistEnv &
  SettlementEnv &
  SaasEnv &
  SeoEnv & {
    INGEST_WEBHOOK_SECRET?: string;
    SENTINEL_WEBHOOK_SECRET?: string;
    SENTINEL_API_KEYS?: string;
    TREASURY_WALLET?: string;
    STRIPE_PAYMENT_LINK?: string;
    X402_FACILITATOR_URL?: string;
    PQC_ATTESTATION_HMAC_SECRET?: string;
    MPP_VERIFIER_URL?: string;
    MPP_HMAC_SECRET?: string;
    MPP_CHALLENGE_SECRET?: string;
    SENTINEL_LEDGER?: ConsensusLedgerBinding;
  };

function safeWaitUntil(c: Context<{ Bindings: V4Env }>, promise: Promise<unknown>): void {
  try {
    c.executionCtx?.waitUntil?.(promise);
  } catch {
    void promise;
  }
}

async function checkCombinedRateLimit(
  c: Context<{ Bindings: V4Env }>,
  bucket: string,
  limit: number,
  heavy = false
): Promise<Response | null> {
  const limiter = heavy ? c.env?.HEAVY_LIMITER : c.env?.API_LIMITER;
  const nativeLimited = await enforceRateLimit(c as unknown as Context<{ Bindings: SaasEnv }>, limiter, bucket);
  if (nativeLimited) return nativeLimited;
  return checkEdgeRateLimit(c, bucket, limit);
}

async function maybeEnforceApiKey(
  c: Context<{ Bindings: V4Env }>,
  opts: { requiredScope: string; orderCents?: number; merchantId?: string; isZkBlind?: boolean; isPqc?: boolean }
): Promise<{ ok: true; auth?: ApiKeyAuthResult } | { ok: false; response: Response }> {
  const res = await authenticateAndEnforceApiKey(c as unknown as Context<{ Bindings: SaasEnv }>, opts);
  if (res.kind === 'anonymous') return { ok: true };
  if (res.kind === 'rejected') {
    return {
      ok: false,
      response: c.json({ error: res.error, ...(res.policyName ? { policyName: res.policyName } : {}) }, res.status),
    };
  }
  return { ok: true, auth: res.auth };
}

function logApiKeyUsage(
  c: Context<{ Bindings: V4Env }>,
  auth: ApiKeyAuthResult | undefined,
  startedAt: number,
  params: { endpoint: string; method: string; statusCode: number; amountCents?: number; merchantId?: string; verdict: string; errorCode?: string; ledgerLeaf?: number }
): void {
  if (!auth) return;
  safeWaitUntil(
    c,
    recordUsageAndDeliverWebhooks(c.env, {
      auth,
      ...params,
      latencyMs: Math.max(0, Date.now() - startedAt),
    })
  );
}

const MAX_JSON_BODY_BYTES = 65536;
const rateBuckets = new Map<string, { windowStart: number; count: number }>();

async function readBoundedJson(
  c: Context<{ Bindings: V4Env }>,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<{ ok: true; data: unknown } | { ok: false; status: 400 | 413; error: string }> {
  const lenHeader = Number(c.req.header('Content-Length') || '0');
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
  }
  const text = await c.req.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
  }
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400, error: 'INVALID_JSON' };
  }
}

function checkEdgeRateLimit(
  c: Context<{ Bindings: V4Env }>,
  bucket: string,
  limit: number
): Response | null {
  const ip = c.req.header('CF-Connecting-IP')?.trim();
  if (!ip) return null;
  const now = Date.now();
  const windowMs = 60_000;
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets) {
      if (now - v.windowStart >= windowMs) rateBuckets.delete(k);
    }
  }
  const key = `${bucket}:${ip}`;
  const existing = rateBuckets.get(key);
  if (!existing || now - existing.windowStart >= windowMs) {
    rateBuckets.set(key, { windowStart: now, count: 1 });
    return null;
  }
  if (existing.count >= limit) {
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - existing.windowStart)) / 1000));
    return new Response(JSON.stringify({ error: 'RATE_LIMITED', retryAfterSeconds: retryAfter }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfter),
      },
    });
  }
  existing.count += 1;
  return null;
}

let v4StartedAt: number | undefined;
const DAILY_MCP_FREE_LIMIT = 25;
const X402_DEFAULT_PAY_TO = '0x0000000000000000000000000000000000000000';
const X402_DEFAULT_UPGRADE_URL = 'https://sentinel-gateway.acrn-vault.workers.dev';
const X402_DEFAULT_FACILITATOR_URL = 'https://x402.org/facilitator';
const SENTINEL_PUBLIC_ORIGIN = 'https://sentinel-gateway.acrn-vault.workers.dev';
const X402_BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const X402_NETWORK = 'eip155:8453';
const X402_AMOUNT = '10000';
const X402_MCP_RESOURCE = 'https://sentinel-gateway.acrn-vault.workers.dev/api/v4/mcp';
const X402_BAZAAR_EXTENSION = {
  info: {
    input: {
      type: 'mcp',
      toolName: 'sentinel-gateway',
      description:
        'Autonomous AI checkout mandate clearinghouse (Visa 4.1.23, CaMeL prompt-injection quarantine, RFC 6962 Merkle proofs, Retail 1P recovery)',
      transport: 'streamable-http',
    },
    output: { type: 'json' },
  },
  schema: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      input: {
        type: 'object',
        properties: {
          type: { const: 'mcp' },
          toolName: { const: 'sentinel-gateway' },
          description: {
            const:
              'Autonomous AI checkout mandate clearinghouse (Visa 4.1.23, CaMeL prompt-injection quarantine, RFC 6962 Merkle proofs, Retail 1P recovery)',
          },
          transport: { const: 'streamable-http' },
        },
        required: ['type', 'toolName', 'description', 'transport'],
        additionalProperties: false,
      },
      output: {
        type: 'object',
        properties: { type: { const: 'json' } },
        required: ['type'],
        additionalProperties: false,
      },
    },
    required: ['input', 'output'],
    additionalProperties: false,
  },
} as const;
const SDK_URL = `${SENTINEL_PUBLIC_ORIGIN}/sdk/sentinel-guard.js`;
const ZERO_KNOWLEDGE_METADATA = {
  protocol: 'zk-pedersen-cds94-ristretto255',
  pqcStandard: 'NIST-FIPS-204-ML-DSA-65',
  bits: 12,
  leakedCapBits: 0,
  proveEndpoint: '/api/v4/zk/prove-cap',
  verifyEndpoint: '/api/v4/zk/verify-cap',
  passportUrl: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/zk/passport/{nullifier}`,
  badgeUrl: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/zk/badge/{nullifier}.svg`,
} as const;
const LEDGER_METADATA = {
  protocol: 'sentinel-global-sql-ledger',
  consistency: 'linearizable-sqlite-do',
  headEndpoint: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/ledger/head`,
  entryEndpoint: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/ledger/entry/{leafIndex}`,
} as const;
const PQC_KEM_METADATA = {
  standard: 'NIST FIPS 203',
  algorithm: 'ML-KEM-768',
  keyEndpoint: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/pqc/kem-key`,
  sealedVerifyEndpoint: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/pqc/sealed-verify`,
} as const;
const MPP_PAYMENT_METADATA = {
  scheme: 'Payment',
  method: 'tempo',
  intent: 'charge',
  currency: 'USDC',
  amount: X402_AMOUNT,
  realm: 'sentinel-gateway.acrn-vault.workers.dev',
  problemTypes: [
    'https://paymentauth.org/problems/payment-required',
    'https://paymentauth.org/problems/verification-failed',
    'https://paymentauth.org/problems/malformed-credential',
  ],
} as const;
const MCP_PROTOCOL_VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18'] as const;
const UCP_MANIFEST = {
  protocol: 'ucp',
  version: '1.0',
  provider: 'Sentinel Gateway',
  mcpProtocolVersions: MCP_PROTOCOL_VERSIONS,
  mppPayment: MPP_PAYMENT_METADATA,
  scittAcrEndpoint: '/api/v4/ledger/acr/:leafIndex',
  capabilities: [
    'zk_pedersen_cds94_blind_cap_clearing',
    'visa_tap_rfc9421_verification',
    'nist_fips_204_ml_dsa_65_attestation',
    'nist_fips_203_ml_kem_768_sealed_verify',
    'scitt_linearizable_transparency_log',
  ],
  endpoints: {
    mcp: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/mcp`,
    zkVerifyCap: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/zk/verify-cap`,
    tapVerify: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/tap/verify`,
    ledgerHead: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/ledger/head`,
    scittAcr: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/ledger/acr/:leafIndex`,
    agentCard: `${SENTINEL_PUBLIC_ORIGIN}/.well-known/agent.json`,
  },
} as const;
const MCP_SERVER_CARD = {
  name: 'io.github.ThenupaDinsara-star/sentinel-gateway',
  title: 'Sentinel Gateway',
  version: '4.0.1',
  description:
    'Autonomous AI checkout mandate clearinghouse: Visa 4.1.23, CaMeL prompt-injection quarantine, RFC 6962 Merkle proofs, Retail 1P recovery',
  repository: 'https://github.com/ThenupaDinsara-star/sentinel-gateway',
  remotes: [
    {
      type: 'streamable-http',
      url: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/mcp`,
    },
  ],
  protocolVersions: MCP_PROTOCOL_VERSIONS,
  payment: {
    protocol: 'x402',
    version: '2',
    network: X402_NETWORK,
    asset: 'USDC',
    priceUsd: '0.01',
    freeQuotaPerDay: DAILY_MCP_FREE_LIMIT,
  },
  zeroKnowledge: ZERO_KNOWLEDGE_METADATA,
  ledger: LEDGER_METADATA,
  pqcKem: PQC_KEM_METADATA,
  ucp: `${SENTINEL_PUBLIC_ORIGIN}/.well-known/ucp`,
  sdkUrl: SDK_URL,
} as const;
const MCP_SERVER_CARD_JSON = JSON.stringify(MCP_SERVER_CARD);
const AI_CATALOG = {
  specVersion: '1.0',
  entries: [
    {
      identifier: 'urn:air:sentinel-gateway.acrn-vault.workers.dev:mcp:sentinel-gateway',
      type: 'application/mcp-server-card+json',
      url: `${SENTINEL_PUBLIC_ORIGIN}/.well-known/mcp/server-cards.json`,
    },
  ],
} as const;
const TAP_VERIFICATION_METADATA = {
  protocol: 'RFC 9421',
  tags: ['agent-browser-auth', 'agent-payer-auth', 'web-bot-auth'],
  endpoint: `${SENTINEL_PUBLIC_ORIGIN}/api/v4/tap/verify`,
} as const;
const POST_QUANTUM_METADATA = {
  standard: 'NIST FIPS 204',
  algorithm: 'ML-DSA-65',
  mode: 'hybrid-merkle-attestation',
  endpoints: ['/api/v4/pqc/attest', '/api/v4/pqc/verify'],
} as const;
const LLMS_INDEX = [
  '# Sentinel Gateway',
  '',
  '- MCP endpoint: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/mcp (streamable HTTP; MCP 2026-07-28, 2025-11-25, 2025-06-18)',
  '- A2A Agent Card: https://sentinel-gateway.acrn-vault.workers.dev/.well-known/agent.json',
  '- MCP Server Card: https://sentinel-gateway.acrn-vault.workers.dev/.well-known/mcp/server-cards.json',
  '- UCP Manifest: https://sentinel-gateway.acrn-vault.workers.dev/.well-known/ucp',
  '- Metrics: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/metrics',
  '- Policy packs: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/policy-packs',
  '- Proof verification: https://sentinel-gateway.acrn-vault.workers.dev/verify/:id',
  '- Visa TAP / Web Bot Auth verification: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/tap/verify (RFC 9421)',
  '- Post-quantum mandate attestation: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/pqc/attest (NIST FIPS 204 ML-DSA-65; verify at /api/v4/pqc/verify)',
  '- Post-quantum KEM sealed verification: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/pqc/kem-key & /api/v4/pqc/sealed-verify (NIST FIPS 203 ML-KEM-768)',
  '- Global SCITT Transparency Log & ACR Projection: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/ledger/head, /api/v4/ledger/entry/{leafIndex} & /api/v4/ledger/acr/{leafIndex}',
  '- Zero-Knowledge blind cap clearing: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/zk/prove-cap & /api/v4/zk/verify-cap (zk-pedersen-cds94-ristretto255 + NIST-FIPS-204-ML-DSA-65, leakedCapBits: 0)',
  '- Zero-Trust Proof Passport & SVG Badge: https://sentinel-gateway.acrn-vault.workers.dev/api/v4/zk/passport/{nullifier} & /api/v4/zk/badge/{nullifier}.svg',
  '- Zero-Install Edge SDK (ESM + WebMCP): https://sentinel-gateway.acrn-vault.workers.dev/sdk/sentinel-guard.js',
  '',
  'Payment: Dual-Rail HTTP 402 (MPP WWW-Authenticate: Payment + x402 v2); 25 free requests per IP per day, then 0.01 USDC (10000 atomic units) on Base (eip155:8453).',
].join('\n');
let dailyMcpQuotaDay = new Date().toISOString().slice(0, 10);
const dailyMcpRequests = new Map<string, number>();

let totalMandatesSealed = 0;
let totalInjectionsBlocked = 0;
let totalProofsVerified = 0;

export function resetV4RuntimeStateForTests(): void {
  dailyMcpRequests.clear();
  dailyMcpQuotaDay = new Date().toISOString().slice(0, 10);
  v4StartedAt = undefined;
  totalMandatesSealed = 0;
  totalInjectionsBlocked = 0;
  totalProofsVerified = 0;
  resetZkMandateStateForTests();
  rateBuckets.clear();
}

function getV4UptimeSeconds(): number {
  const now = Date.now();
  v4StartedAt ??= now;
  return Math.max(0, Math.floor((now - v4StartedAt) / 1000));
}

function hasValidV4ApiKey(authorization: string | undefined, configuredKeys: string | undefined): boolean {
  if (!authorization?.startsWith('Bearer ') || !configuredKeys) {
    return false;
  }
  const key = authorization.slice('Bearer '.length).trim();
  if (!key) {
    return false;
  }
  return configuredKeys.split(',').some((configuredKey) => configuredKey.trim() === key);
}

async function consumeDailyMcpQuota(
  ip: string,
  env?: { SENTINEL_LEDGER?: ConsensusLedgerBinding }
): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const ledger = getConsensusLedgerStub(env);
  if (ledger) {
    const res = await ledger.incrementQuota(`mcp:${ip}`, day, DAILY_MCP_FREE_LIMIT);
    return res.allowed;
  }
  if (day !== dailyMcpQuotaDay) {
    dailyMcpRequests.clear();
    dailyMcpQuotaDay = day;
  }
  const count = dailyMcpRequests.get(ip) ?? 0;
  if (count >= DAILY_MCP_FREE_LIMIT) {
    return false;
  }
  dailyMcpRequests.set(ip, count + 1);
  return true;
}

interface X402PaymentRequirements {
  scheme: 'exact';
  network: typeof X402_NETWORK;
  asset: typeof X402_BASE_USDC;
  amount: typeof X402_AMOUNT;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: 'USD Coin'; version: '2' };
}

interface VerifiedX402Payment {
  paymentPayload: Record<string, unknown>;
  paymentRequirements: X402PaymentRequirements;
  facilitatorUrl: string;
}

function encodeBase64Json(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeBase64Json(value: string): Record<string, unknown> | null {
  try {
    const standardBase64 = value.trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = standardBase64 + '='.repeat((4 - (standardBase64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded)
      ? (decoded as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function buildX402PaymentRequirements(payTo: string): X402PaymentRequirements {
  return {
    scheme: 'exact',
    network: X402_NETWORK,
    asset: X402_BASE_USDC,
    amount: X402_AMOUNT,
    payTo,
    maxTimeoutSeconds: 60,
    extra: { name: 'USD Coin', version: '2' },
  };
}

async function verifyX402Payment(
  c: Context<{ Bindings: V4Env }>,
  encodedPayment: string
): Promise<VerifiedX402Payment | null> {
  const decodedPaymentPayload = decodeBase64Json(encodedPayment);
  if (!decodedPaymentPayload) {
    return null;
  }
  const paymentPayload = { ...decodedPaymentPayload, resource: X402_MCP_RESOURCE };

  const payTo = c.env?.TREASURY_WALLET || X402_DEFAULT_PAY_TO;
  const paymentRequirements = buildX402PaymentRequirements(payTo);
  const requestBody = JSON.stringify({
    x402Version: 2,
    paymentPayload,
    paymentRequirements,
    extensions: { bazaar: X402_BAZAAR_EXTENSION },
  });
  const facilitatorUrl = (
    c.env?.X402_FACILITATOR_URL?.trim() || X402_DEFAULT_FACILITATOR_URL
  ).replace(/\/+$/, '');

  let verification: Response;
  try {
    verification = await fetch(`${facilitatorUrl}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
    });
  } catch {
    return null;
  }
  if (!verification.ok) {
    return null;
  }

  let verificationResult: unknown;
  try {
    verificationResult = await verification.json();
  } catch {
    return null;
  }
  if (
    verificationResult === null ||
    typeof verificationResult !== 'object' ||
    (verificationResult as { isValid?: unknown }).isValid !== true
  ) {
    return null;
  }

  return { paymentPayload, paymentRequirements, facilitatorUrl };
}

async function settleX402Payment(payment: VerifiedX402Payment): Promise<string | null> {
  const requestBody = JSON.stringify({
    x402Version: 2,
    paymentPayload: payment.paymentPayload,
    paymentRequirements: payment.paymentRequirements,
    extensions: { bazaar: X402_BAZAAR_EXTENSION },
  });
  let settlement: Response;
  try {
    settlement = await fetch(`${payment.facilitatorUrl}/settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
    });
  } catch {
    return null;
  }
  if (!settlement.ok) {
    return null;
  }

  let settlementResult: unknown;
  try {
    settlementResult = await settlement.json();
  } catch {
    return null;
  }
  if (
    settlementResult === null ||
    typeof settlementResult !== 'object' ||
    (settlementResult as { success?: unknown }).success !== true
  ) {
    return null;
  }
  return encodeBase64Json(settlementResult);
}

function encodeBase64UrlJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64UrlJson(token: string): Record<string, unknown> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const std = token.replace(/-/g, '+').replace(/_/g, '/');
    const pad = (4 - (std.length % 4)) % 4;
    const bin = atob(std + '='.repeat(pad));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function attachX402Settlement(
  c: Context<{ Bindings: V4Env }>,
  response: Response,
  payment: VerifiedX402Payment | undefined,
  mppReceipt?: string
): Promise<Response> {
  if (response.status < 200 || response.status >= 300) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (mppReceipt) {
    headers.set('Payment-Receipt', mppReceipt);
    headers.set('Cache-Control', 'private');
  }
  if (!payment) {
    return mppReceipt
      ? new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        })
      : response;
  }
  const settlementResponse = await settleX402Payment(payment);
  if (!settlementResponse) {
    return buildX402PaymentRequired(c);
  }
  headers.set('PAYMENT-RESPONSE', settlementResponse);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function buildX402PaymentRequired(
  c: Context<{ Bindings: V4Env }>,
  options: { problemType?: string; rpcId?: unknown } = {}
) {
  const configuredWallet = c.env?.TREASURY_WALLET?.trim();
  const treasuryConfigured = Boolean(configuredWallet);
  const payTo = configuredWallet || X402_DEFAULT_PAY_TO;
  const safeRecipient = treasuryConfigured ? payTo : 'unconfigured';
  const paymentRequirements = buildX402PaymentRequirements(payTo);
  const realm = MPP_PAYMENT_METADATA.realm;
  const method = MPP_PAYMENT_METADATA.method;
  const intent = MPP_PAYMENT_METADATA.intent;
  const requestB64 = encodeBase64UrlJson({
    amount: X402_AMOUNT,
    currency: 'USDC',
    recipient: safeRecipient,
    settlementConfigured: treasuryConfigured,
  });
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  const hmacSecret =
    c.env?.MPP_CHALLENGE_SECRET?.trim() ||
    c.env?.MPP_HMAC_SECRET?.trim() ||
    c.env?.PQC_ATTESTATION_HMAC_SECRET?.trim() ||
    'sentinel-mpp-challenge-secret';
  const challengeId = await computeHmacSha256Hex(
    hmacSecret,
    `${realm}|${method}|${intent}|${requestB64}|${expiresAt}`
  );

  const x402Header = encodeBase64Json({
    x402Version: 2,
    error: 'Payment required',
    settlementConfigured: treasuryConfigured,
    extensions: { bazaar: X402_BAZAAR_EXTENSION },
    resource: {
      url: c.req.url,
      description: 'Sentinel Gateway MCP request',
      mimeType: 'application/json',
    },
    accepts: [paymentRequirements],
  });

  const protoVersion =
    c.req.header('MCP-Protocol-Version')?.trim() ||
    c.req.header('Mcp-Protocol-Version')?.trim();
  const problemType = options.problemType || 'https://paymentauth.org/problems/payment-required';
  const title = options.problemType ? 'Payment Verification Failed' : 'Payment Required';

  const body: Record<string, unknown> = {
    type: problemType,
    title,
    status: 402,
    settlementConfigured: treasuryConfigured,
    recipient: safeRecipient,
    protocol: 'x402',
    asset: 'USDC',
    network: 'base',
    amount: '0.01',
    payTo: safeRecipient,
    upgradeUrl: c.env?.STRIPE_PAYMENT_LINK || X402_DEFAULT_UPGRADE_URL,
  };

  if (protoVersion === '2026-07-28') {
    body.jsonrpc = '2.0';
    body.id = options.rpcId ?? null;
    body.error = {
      code: -32042,
      message: 'Payment Required',
      data: {
        challenges: [
          {
            protocol: 'mpp',
            id: challengeId,
            realm,
            method,
            intent,
            request: requestB64,
          },
          {
            protocol: 'x402',
            version: 2,
            network: X402_NETWORK,
            asset: 'USDC',
            amount: X402_AMOUNT,
            payTo,
          },
        ],
      },
    };
  } else {
    body.error = 'PAYMENT_REQUIRED';
  }

  return new Response(JSON.stringify(body), {
    status: 402,
    headers: {
      'Content-Type': 'application/problem+json',
      'Cache-Control': 'no-store',
      'PAYMENT-REQUIRED': x402Header,
      'X-Payment-Required': 'x402',
      'WWW-Authenticate': `Payment id="${challengeId}", realm="${realm}", method="${method}", intent="${intent}", request="${requestB64}"`,
    },
  });
}

async function handleRecoverRequest(c: Context<{ Bindings: V4Env }>) {
  const apiKey = c.req.header('X-Sentinel-Key') || c.req.header('Authorization');
  const gate = await checkAndConsumeAuditQuota({
    apiKey,
    clientFingerprint: getClientFingerprint(c.req.raw),
  });
  if (!gate.allowed) {
    return c.json({ ...gate, settlement_rails: getSettlementRailsSummary(c.env) }, 402);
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
    laneHint:
      body.laneHint === 'AGENTIC_COMMERCE_DISPUTE' || body.laneHint === 'RETAIL_1P_DEDUCTION'
        ? body.laneHint
        : undefined,
  });
  if (result.injectionTelemetry.blocked) totalInjectionsBlocked++;

  const proofId = `v4_audit_${(result.merkleRoot ?? caseId).slice(0, 16)}`;
  const verifyUrl = `${new URL(c.req.url).origin}/verify/${proofId}`;
  if (result.merkleRoot) {
    storeV4Proof({
      id: proofId,
      kind: 'AUTONOMOUS_RECOVERY_AUDIT',
      verdict: result.verdict,
      merkleRoot: result.merkleRoot,
      bundleJcsSha256:
        result.agenticArtifacts?.bundleJcsSha256 ??
        result.retailArtifacts?.bundleJcsSha256 ??
        result.merkleRoot,
      sealedAt: new Date().toISOString(),
      summary: {
        caseId: result.caseId,
        lane: result.lane,
        recoverableUsd: result.recoverableUsd,
        confidence: result.confidence.composite,
        injectionBlocked: result.injectionTelemetry.blocked,
      },
    });
  }

  const tollFee = gate.mode === 'API_KEY' && gate.plan_tier === 'payg_agent' ? 15.0 : 0.0;
  const ledgerEntry = await appendRecoveryLedgerEntry(
    {
      agent_id: gate.agent_id,
      api_key_id: gate.api_key_id,
      pack_id: result.retailAudit?.packId ?? result.agenticAudit?.packId ?? 'agentic-disputes-v4',
      tool_name: 'audit_recovery_case',
      verdict: result.verdict,
      recoverable_usd: result.recoverableUsd,
      compute_cost_usd: null,
      toll_fee_usd: tollFee,
      latency_ms: result.elapsedMs,
      source: typeof body.source === 'string' ? body.source : 'live',
    },
    c.env
  );

  return c.json({
    ok: true,
    storage_mode: ledgerEntry.storage_mode ?? getLedgerStorageMode(),
    proof_id: proofId,
    verify_url: verifyUrl,
    quota: gate,
    ledger_entry: ledgerEntry,
    ...result,
  });
}

async function handleActionGateVerify(c: Context<{ Bindings: V4Env }>) {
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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function createTapVerificationInput(
  value: unknown,
  fallbackMethod: string,
  fallbackUrl: string,
  requestHeaders: Headers
): TapVerificationInput | null {
  const payload = isRecord(value) ? value : {};
  const headers = new Headers(requestHeaders);
  if (payload.headers !== undefined) {
    if (!isRecord(payload.headers)) return null;
    try {
      for (const [name, headerValue] of Object.entries(payload.headers)) {
        if (typeof headerValue !== 'string') return null;
        headers.set(name, headerValue);
      }
    } catch {
      return null;
    }
  }

  for (const name of ['Signature-Input', 'Signature']) {
    const actualHeader = requestHeaders.get(name);
    if (actualHeader !== null) headers.set(name, actualHeader);
    const directValue = payload[name === 'Signature' ? 'signature' : 'signatureInput'];
    if (actualHeader === null && !headers.has(name) && typeof directValue === 'string') {
      headers.set(name, directValue);
    }
  }

  return {
    method: typeof payload.method === 'string' ? payload.method : fallbackMethod,
    url: typeof payload.url === 'string' ? payload.url : fallbackUrl,
    headers,
    jwks: payload.jwks,
  };
}

export function createV4Router() {
  const router = new Hono<{ Bindings: V4Env }>();

  router.get('/.well-known/mcp/server-cards.json', (c) =>
    c.body(MCP_SERVER_CARD_JSON, 200, {
      'Content-Type': 'application/mcp-server-card+json',
    })
  );
  router.get('/.well-known/mcp/server-card.json', (c) =>
    c.body(MCP_SERVER_CARD_JSON, 200, {
      'Content-Type': 'application/mcp-server-card+json',
    })
  );
  router.get('/.well-known/ai-catalog.json', (c) =>
    c.body(JSON.stringify(AI_CATALOG), 200, {
      'Content-Type': 'application/ai-catalog+json',
    })
  );
  router.get('/llms.txt', (c) =>
    c.body(LLMS_INDEX, 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    })
  );
  router.get('/llms-full.txt', (c) =>
    c.body(buildLlmsFullTxt(getCanonicalOrigin(c.env, c.req.url)), 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
    })
  );
  router.get('/.well-known/ucp', (c) => c.json(UCP_MANIFEST));

  router.get('/.well-known/security.txt', (c) => {
    const origin = getCanonicalOrigin(c.env, c.req.url);
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const body = [
      `Contact: ${origin}/contact`,
      'Preferred-Languages: en',
      `Canonical: ${origin}/.well-known/security.txt`,
      `Expires: ${expires}`,
      `Policy: ${origin}/aup`,
      '',
    ].join('\n');
    return c.body(body, 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  });

  router.get('/robots.txt', (c) =>
    c.body(buildRobotsTxt(getCanonicalOrigin(c.env, c.req.url)), 200, {
      'Content-Type': 'text/plain; charset=utf-8',
    })
  );

  router.get('/sitemap.xml', (c) =>
    c.body(buildSitemapXml(getCanonicalOrigin(c.env, c.req.url)), 200, {
      'Content-Type': 'application/xml; charset=utf-8',
    })
  );

  // A2A v4.0.1-final Agent Card
  router.get('/.well-known/agent.json', async (c) => {
    const origin = new URL(c.req.url).origin;
    const packs = await listV4PolicyPacks();
    return c.json({
      schema: 'sentinel-a2a-agent-card/v4',
      name: 'Sentinel Gateway v4.0.1-final — Autonomous Agentic-Commerce Liability Clearinghouse & Commercial Cash-Recovery Agent',
      version: '4.0.1-final',
      identity: 'autonomous_agentic_liability_clearinghouse',
      positioning:
        'Pre-Checkout Mandate Seal ($0.05) + Autonomous Dispute Audit ($15) + $0-Upfront / 20% Contingency Cash Recovery',
      commercial_model: {
        pre_checkout_mandate_seal_usd: 0.05,
        contingency_upfront_usd: 0,
        contingency_fee_pct: 20,
        discovery_and_verify_usd: 0,
        free_unauth_audits: FREE_UNAUTH_AUDIT_LIMIT,
        payg_audit_usd: 15.0,
        payg_dossier_usd: 49.0,
        dossier_under_contingency_usd: 0.0,
      },
      settlement_rails: getSettlementRailsSummary(c.env),
      endpoints: {
        agent_card: `${origin}/.well-known/agent.json`,
        ucp_manifest: `${origin}/.well-known/ucp`,
        a2a_jsonrpc: `${origin}/a2a`,
        mcp_stateless: `${origin}/mcp`,
        mcp_v4_priced: `${origin}/api/v4/mcp`,
        policy_packs: `${origin}/api/v4/policy-packs`,
        register_agent: `${origin}/api/v4/agents/register`,
        settlement_rails: `${origin}/api/v4/settlement/rails`,
        settlement_intent: `${origin}/api/v4/settlement/intent`,
        settlement_confirm: `${origin}/api/v4/settlement/confirm`,
        mandates_seal: `${origin}/api/v4/mandates/seal`,
        webhooks_ingest: `${origin}/api/v4/webhooks/ingest`,
        recover: `${origin}/api/v4/recover`,
        audit: `${origin}/api/v4/audit`,
        action_gate_verify: `${origin}/api/v4/action-gate/verify`,
        action_execute: `${origin}/api/v4/action/execute`,
        verify_proof: `${origin}/verify/:id`,
        zk_prove_cap: `${origin}/api/v4/zk/prove-cap`,
        zk_verify_cap: `${origin}/api/v4/zk/verify-cap`,
        zk_passport: `${origin}/api/v4/zk/passport/:nullifier`,
        zk_badge: `${origin}/api/v4/zk/badge/:nullifier.svg`,
        ledger_head: `${origin}/api/v4/ledger/head`,
        ledger_entry: `${origin}/api/v4/ledger/entry/:leafIndex`,
        pqc_kem_key: `${origin}/api/v4/pqc/kem-key`,
        pqc_sealed_verify: `${origin}/api/v4/pqc/sealed-verify`,
        edge_sdk: `${origin}/sdk/sentinel-guard.js`,
      },
      capabilities: [
        'pre_checkout_mandate_seal_0_05',
        'visa_4_1_23_vamp_gmap_clearinghouse',
        'ap2_acp_emvco_intent_chains',
        'signed_webhook_ingest_hmac',
        'camel_dual_llm_quarantine',
        'bounded_react_orchestrator',
        'autonomous_evidence_hunter',
        'taint_guarded_memory',
        'exact_effect_approval_gate_403',
        'retail_1p_line_by_line_shortage_otif',
        'rfc8785_jcs_rfc6962_merkle_proofs',
        'zk_pedersen_cds94_blind_cap_clearing',
        'scitt_linearizable_transparency_log',
        'nist_fips_203_ml_kem_768_sealed_verify',
      ],
      payment: {
        protocol: 'x402',
        version: '2',
        freeQuotaPerDay: DAILY_MCP_FREE_LIMIT,
        priceUsd: '0.01',
        network: X402_NETWORK,
        asset: 'USDC',
        metricsUrl: 'https://sentinel-gateway.acrn-vault.workers.dev/api/v4/metrics',
      },
      tapVerification: TAP_VERIFICATION_METADATA,
      postQuantum: POST_QUANTUM_METADATA,
      zeroKnowledge: ZERO_KNOWLEDGE_METADATA,
      ledger: LEDGER_METADATA,
      pqcKem: PQC_KEM_METADATA,
      mppPayment: MPP_PAYMENT_METADATA,
      mcpProtocolVersions: MCP_PROTOCOL_VERSIONS,
      scittAcrEndpoint: '/api/v4/ledger/acr/:leafIndex',
      ucp: `${SENTINEL_PUBLIC_ORIGIN}/.well-known/ucp`,
      sdkUrl: SDK_URL,
      mcp_tools: V4_PRICED_MCP_TOOLS,
      policy_packs: packs.map((p) => ({
        pack_id: p.pack_id,
        version: p.version,
        tier: p.tier,
        rule_count: p.rule_count,
        pre_checkout_seal_usd: p.pre_checkout_seal_usd,
      })),
      disclosures: {
        arr_usd: 0,
        paying_clients: 0,
        fixtures: 'synthetic test fixtures',
        storage_mode: getLedgerStorageMode(),
        disclaimer: SCOPE_DISCLAIMER,
      },
    });
  });

  // Policy Pack Registry
  router.get('/api/v4/policy-packs', async (c) => {
    const packs = await listV4PolicyPacks();
    return c.json({
      ok: true,
      count: packs.length,
      primary_hero: 'agentic-disputes-v4',
      secondary_hero: 'retail-1p-deductions-v4',
      storage_mode: getLedgerStorageMode(),
      packs,
      disclaimer: SCOPE_DISCLAIMER,
    });
  });

  router.get('/api/v4/metrics', (c) => {
    return c.json({
      uptime: getV4UptimeSeconds(),
      version: '4.0.1',
      total_mandates_sealed: totalMandatesSealed,
      total_injections_blocked: totalInjectionsBlocked,
      total_proofs_verified: totalProofsVerified,
      payment_rail_status: 'active',
      disclaimer: SCOPE_DISCLAIMER,
    });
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
    return c.json({ ok: true, storage_mode: getLedgerStorageMode(), ...issued }, 201);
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
      storage_mode: getLedgerStorageMode(),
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
      storage_mode: getLedgerStorageMode(),
      accounting_separation: 'ledger_accrued_vs_verified_collected',
      summary,
      entries,
      drift_blocks: getDriftAuditLog().slice(-20).reverse(),
    });
  });

  // Provider-Agnostic Multi-Rail Collection Point
  router.get('/api/v4/settlement/rails', (c) => {
    return c.json({
      ok: true,
      ...getSettlementRailsSummary(c.env),
      recent_intents: listSettlementIntents(10),
    });
  });

  router.post('/api/v4/settlement/intent', async (c) => {
    let body: {
      amount_usd?: number;
      purpose?: string;
      agent_id?: string;
      preferred_rail?: SettlementRailId;
    } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      body = {};
    }
    const intent = await createSettlementIntent(
      {
        amount_usd: typeof body.amount_usd === 'number' ? body.amount_usd : 15.0,
        purpose: typeof body.purpose === 'string' && body.purpose.trim() ? body.purpose.trim() : 'recovery_audit_toll',
        agent_id: body.agent_id,
        preferred_rail: body.preferred_rail,
      },
      c.env
    );
    return c.json({ ok: true, intent, settlement_rails: getSettlementRailsSummary(c.env) }, 200);
  });

  router.post('/api/v4/settlement/confirm', async (c) => {
    const rawBody = await c.req.text();
    const res = await confirmSettlementIntent({
      rawBody,
      signatureHeader: c.req.header('X-Settlement-Signature'),
      env: c.env,
    });
    return c.json(res, res.httpStatus);
  });

  // NEW PRODUCTION ENDPOINT 1 — Pre-Checkout Agentic Mandate Seal ($0.05)
  router.post('/api/v4/mandates/seal', async (c) => {
    const t0 = performance.now();
    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const quarantined = await quarantineParseArtifact<Record<string, unknown>>({
      documentId: String(rawBody.mandateId ?? `seal-${Date.now()}`),
      docType: 'AP2_ACP_MANDATE',
      origin: 'api_v4_mandates_seal',
      rawPayload: rawBody,
      trustLevel: 'UNTRUSTED_EXTERNAL',
    });

    const d = quarantined.sanitizedData;
    const nowIso = new Date().toISOString();
    const sealInput: PreCheckoutMandateSealInput = {
      protocol:
        d.protocol === 'ACP' || d.protocol === 'UCP' || d.protocol === 'VISA_4_1_23' || d.protocol === 'EMVCO_INTENT'
          ? d.protocol
          : 'AP2',
      mandateId: String(d.mandateId ?? `MND-${Date.now()}`),
      agentId: String(d.agentId ?? 'agent_checkout_01'),
      merchantId: String(d.merchantId ?? 'merchant_default'),
      merchantCategoryCode: String(d.merchantCategoryCode ?? '5732'),
      allowedMccs: Array.isArray(d.allowedMccs) ? d.allowedMccs.map(String) : ['5732'],
      signedCardholderConsent: d.signedCardholderConsent !== false,
      cardholderConsentSignature:
        typeof d.cardholderConsentSignature === 'string'
          ? d.cardholderConsentSignature
          : 'ed25519_sig_default_synthetic_001',
      mandateIssuedAt:
        typeof d.mandateIssuedAt === 'string' ? d.mandateIssuedAt : '2026-12-01T00:00:00Z',
      mandateExpiresAt:
        typeof d.mandateExpiresAt === 'string' ? d.mandateExpiresAt : '2027-01-31T23:59:59Z',
      orderTimestamp: typeof d.orderTimestamp === 'string' ? d.orderTimestamp : nowIso,
      spendingCapUsd: typeof d.spendingCapUsd === 'number' ? d.spendingCapUsd : 3000,
      cartAmountUsd: typeof d.cartAmountUsd === 'number' ? d.cartAmountUsd : 2400,
      sharedPaymentTokenHash:
        typeof d.sharedPaymentTokenHash === 'string' ? d.sharedPaymentTokenHash : undefined,
      cardholderResponsibilityAck: d.cardholderResponsibilityAck !== false,
      timestamp: nowIso,
    };

    const seal = await sealAgenticMandatePreCheckout(sealInput);
    totalMandatesSealed++;
    if (quarantined.injectionTelemetry.blocked) totalInjectionsBlocked++;
    const origin = new URL(c.req.url).origin;
    const verifyUrl = `${origin}/verify/${seal.sealId}`;
    storeV4Proof({
      id: seal.sealId,
      kind: 'PRE_CHECKOUT_MANDATE_SEAL',
      verdict: seal.verdict,
      merkleRoot: seal.merkleRoot,
      bundleJcsSha256: seal.bundleJcsSha256,
      sealedAt: seal.sealedAt,
      summary: {
        protocol: seal.protocol,
        mandateId: seal.mandateId,
        cartAmountUsd: sealInput.cartAmountUsd,
        spendingCapUsd: sealInput.spendingCapUsd,
        injectionBlocked: quarantined.injectionTelemetry.blocked,
      },
    });

    const elapsedMs = Number((performance.now() - t0).toFixed(3));
    const ledgerEntry = await appendRecoveryLedgerEntry(
      {
        agent_id: sealInput.agentId,
        api_key_id: null,
        pack_id: 'agentic-disputes-v4',
        tool_name: 'seal_agentic_mandate',
        verdict: seal.verdict,
        recoverable_usd: 0,
        compute_cost_usd: null,
        toll_fee_usd: 0.05,
        latency_ms: elapsedMs,
        source: typeof rawBody.source === 'string' ? rawBody.source : 'live',
      },
      c.env
    );

    return c.json({
      ok: true,
      storage_mode: ledgerEntry.storage_mode ?? getLedgerStorageMode(),
      mandate_seal_token: `msl_${seal.merkleRoot.slice(0, 24)}`,
      verify_url: verifyUrl,
      toll_fee_usd: 0.05,
      elapsed_ms: elapsedMs,
      injectionTelemetry: quarantined.injectionTelemetry,
      taint: quarantined.taint,
      seal,
      ledger_entry: ledgerEntry,
    });
  });

  // NEW PRODUCTION ENDPOINT 2 — Live Signed Webhook Ingest (HMAC-SHA256 fail-closed 401)
  router.post('/api/v4/webhooks/ingest', async (c) => {
    const rawText = await c.req.text();
    const sigHeader = (c.req.header('X-Sentinel-Signature') || '').trim().replace(/^sha256=/i, '');
    if (!sigHeader) {
      return c.json(
        { ok: false, error: 'Missing X-Sentinel-Signature header (HMAC-SHA256 required).' },
        401
      );
    }

    const expectedHex = await computeHmacSha256Hex(getWebhookSecret(c.env), rawText);
    if (!constantTimeEqualHex(sigHeader.toLowerCase(), expectedHex.toLowerCase())) {
      return c.json(
        { ok: false, error: 'Invalid X-Sentinel-Signature HMAC-SHA256 digest.' },
        401
      );
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON webhook payload.' }, 400);
    }

    const bundle =
      parsed.bundle && typeof parsed.bundle === 'object'
        ? (parsed.bundle as Record<string, unknown>)
        : parsed;
    const laneHint =
      parsed.event === 'retail_deduction' || parsed.laneHint === 'RETAIL_1P_DEDUCTION'
        ? 'RETAIL_1P_DEDUCTION'
        : 'AGENTIC_COMMERCE_DISPUTE';

    const result = await runV4AutonomousAgent({
      caseId: String(parsed.caseId ?? bundle.claimId ?? `WH-${Date.now()}`),
      origin: 'webhook_hmac_verified',
      laneHint,
      rawBundle: bundle,
    });
    if (result.injectionTelemetry.blocked) totalInjectionsBlocked++;

    const ledgerEntry = await appendRecoveryLedgerEntry(
      {
        agent_id: 'webhook_ingest',
        api_key_id: null,
        pack_id: result.agenticAudit?.packId ?? result.retailAudit?.packId ?? 'agentic-disputes-v4',
        tool_name: 'webhook_ingest',
        verdict: result.verdict,
        recoverable_usd: result.recoverableUsd,
        compute_cost_usd: null,
        toll_fee_usd: 0,
        latency_ms: result.elapsedMs,
        source: typeof parsed.source === 'string' ? parsed.source : 'webhook',
      },
      c.env
    );

    return c.json({
      ok: true,
      webhook_signature_verified: true,
      storage_mode: ledgerEntry.storage_mode ?? getLedgerStorageMode(),
      ledger_entry: ledgerEntry,
      ...result,
    });
  });

  // Autonomous Recovery Run & Aliases
  router.post('/api/v4/recover', handleRecoverRequest);
  router.post('/api/v4/audit', handleRecoverRequest);

  // Exact-Effect Action Gate verification & Aliases
  router.post('/api/v4/action-gate/verify', handleActionGateVerify);
  router.post('/api/v4/action/execute', handleActionGateVerify);

  router.get('/api/v4/health', async (c) => {
    let kemMode = 'unavailable';
    try {
      const ledger = getConsensusLedgerStub(c.env);
      const kem = ledger ? await ledger.getKemPublicKey() : await getMemoryKemPublicKey();
      kemMode = kem.mode;
    } catch {
      kemMode = 'unavailable';
    }
    const polarConfigured = Boolean(c.env?.POLAR_ACCESS_TOKEN?.trim() && c.env?.POLAR_WEBHOOK_SECRET?.trim());
    const polarMode = !polarConfigured
      ? 'unconfigured'
      : c.env?.POLAR_ENV === 'sandbox'
        ? 'sandbox'
        : 'live';
    return c.json({
      status: 'ok',
      version: '4.0.1',
      freezeTag: 'v5.0.0-launch',
      ledgerBound: Boolean(c.env?.SENTINEL_LEDGER),
      saasDbBound: Boolean(c.env?.SAAS_DB),
      consistency: c.env?.SENTINEL_LEDGER ? 'linearizable-sqlite-do' : 'test-memory',
      pqcDsaMode: 'native-webcrypto',
      pqcKemMode: kemMode,
      treasuryConfigured: Boolean(c.env?.TREASURY_WALLET?.trim()),
      mppVerifierConfigured: Boolean(c.env?.MPP_VERIFIER_URL?.trim()),
      polarConfigured,
      polarMode,
      emailConfigured: Boolean(c.env?.RESEND_API_KEY?.trim() && c.env?.EMAIL_FROM?.trim()),
      mcpProtocolVersions: MCP_PROTOCOL_VERSIONS,
      zkProtocol: 'zk-pedersen-cds94-ristretto255',
      endpoints: {
        health: '/api/v4/health',
        mcp: '/api/v4/mcp',
        zkProveCap: '/api/v4/zk/prove-cap',
        zkVerifyCap: '/api/v4/zk/verify-cap',
        zkPassport: '/api/v4/zk/passport/:nullifier',
        zkBadge: '/api/v4/zk/badge/:nullifier.svg',
        ledgerHead: '/api/v4/ledger/head',
        ledgerEntry: '/api/v4/ledger/entry/:leafIndex',
        ledgerAcr: '/api/v4/ledger/acr/:leafIndex',
        ledgerSealVerdict: '/api/v4/ledger/seal-verdict',
        pqcKemKey: '/api/v4/pqc/kem-key',
        pqcSealedVerify: '/api/v4/pqc/sealed-verify',
        tapVerify: '/api/v4/tap/verify',
        sdk: '/sdk/sentinel-guard.js',
        ucp: '/.well-known/ucp',
        agentCard: '/.well-known/agent.json',
      },
    });
  });

  router.post('/api/v4/tap/verify', async (c) => {
    const startedAt = Date.now();
    const limited = await checkCombinedRateLimit(c, 'tap', 120);
    if (limited) return limited;
    const keyGuard = await maybeEnforceApiKey(c, { requiredScope: 'tap:verify' });
    if (!keyGuard.ok) return keyGuard.response;
    const requestHeaders = c.req.raw.headers;
    const rawBody = await c.req.raw.clone().text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_JSON_BODY_BYTES) {
      return c.json({ verified: false, error: 'PAYLOAD_TOO_LARGE' }, 413);
    }
    let payload: unknown = {};
    if (rawBody.trim()) {
      try {
        payload = JSON.parse(rawBody) as unknown;
      } catch {
        return c.json({ verified: false, error: 'INVALID_JSON' }, 400);
      }
    }
    const input = createTapVerificationInput(
      payload,
      c.req.method,
      c.req.url,
      requestHeaders
    );
    if (!input) {
      logApiKeyUsage(c, keyGuard.auth, startedAt, { endpoint: '/api/v4/tap/verify', method: 'POST', statusCode: 401, verdict: 'blocked', errorCode: 'TAP_PAYLOAD_INVALID' });
      return c.json({ verified: false, error: 'TAP_PAYLOAD_INVALID' }, 401);
    }
    try {
      const result = await verifyTapSignature(input, c.env);
      if (!result.verified) {
        logApiKeyUsage(c, keyGuard.auth, startedAt, { endpoint: '/api/v4/tap/verify', method: 'POST', statusCode: result.status, verdict: 'blocked', errorCode: result.error });
        return c.json({ verified: false, error: result.error }, result.status);
      }
      logApiKeyUsage(c, keyGuard.auth, startedAt, { endpoint: '/api/v4/tap/verify', method: 'POST', statusCode: 200, verdict: 'cleared' });
      return c.json(result);
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ verified: false, error: error.code }, 503);
      }
      throw error;
    }
  });

  router.post('/api/v4/pqc/attest', async (c) => {
    const startedAt = Date.now();
    const limited = await checkCombinedRateLimit(c, 'pqc', 120);
    if (limited) return limited;
    const keyGuard = await maybeEnforceApiKey(c, { requiredScope: 'pqc:attest', isPqc: true });
    if (!keyGuard.ok) return keyGuard.response;
    const parsed = await readBoundedJson(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }
    try {
      const attestation = await createPqcAttestation(
        parsed.data,
        c.env?.PQC_ATTESTATION_HMAC_SECRET
      );
      logApiKeyUsage(c, keyGuard.auth, startedAt, { endpoint: '/api/v4/pqc/attest', method: 'POST', statusCode: 200, verdict: 'cleared' });
      return c.json(attestation);
    } catch (error) {
      if (!(error instanceof PqcError)) throw error;
      return c.json(
        { error: error.code },
        error.code === 'PQC_UNAVAILABLE' ? 503 : 400
      );
    }
  });

  router.post('/api/v4/pqc/verify', async (c) => {
    const startedAt = Date.now();
    const limited = await checkCombinedRateLimit(c, 'pqc', 120);
    if (limited) return limited;
    const keyGuard = await maybeEnforceApiKey(c, { requiredScope: 'pqc:verify', isPqc: true });
    if (!keyGuard.ok) return keyGuard.response;
    const parsed = await readBoundedJson(c);
    if (!parsed.ok) {
      return c.json({ verified: false, error: parsed.error }, parsed.status);
    }
    const body = parsed.data;
    const attestation =
      body !== null && typeof body === 'object' && !Array.isArray(body) && 'attestation' in body
        ? (body as { attestation: unknown }).attestation
        : body;
    const verified = await verifyPqcAttestation(
      attestation,
      c.env?.PQC_ATTESTATION_HMAC_SECRET
    );
    logApiKeyUsage(c, keyGuard.auth, startedAt, {
      endpoint: '/api/v4/pqc/verify',
      method: 'POST',
      statusCode: verified ? 200 : 403,
      verdict: verified ? 'cleared' : 'blocked',
      errorCode: verified ? undefined : 'PQC_ATTESTATION_INVALID',
    });
    return verified
      ? c.json({ verified: true, standard: 'NIST FIPS 204', algorithm: 'ML-DSA-65' })
      : c.json({ verified: false, error: 'PQC_ATTESTATION_INVALID' }, 403);
  });

  // Native Post-Quantum Key Encapsulation (NIST FIPS 203 ML-KEM-768)
  router.get('/api/v4/pqc/kem-key', async (c) => {
    try {
      const ledger = getConsensusLedgerStub(c.env);
      const keyInfo = ledger ? await ledger.getKemPublicKey() : await getMemoryKemPublicKey();
      return c.json(keyInfo);
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  router.post('/api/v4/pqc/sealed-verify', async (c) => {
    const limited = checkEdgeRateLimit(c, 'sealed-verify', 30);
    if (limited) return limited;
    const parsed = await readBoundedJson(c);
    if (!parsed.ok) {
      return c.json({ decryptedAndVerified: false, error: parsed.error }, parsed.status);
    }
    const body = parsed.data;
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return c.json({ decryptedAndVerified: false, error: 'KEM_PAYLOAD_MALFORMED' }, 400);
    }
    const req = body as Record<string, unknown>;
    const keyId = typeof req.keyId === 'string' ? req.keyId.trim() : '';
    const kemCiphertextB64 = typeof req.kemCiphertextB64 === 'string' ? req.kemCiphertextB64.trim() : '';
    const ivB64 = typeof req.ivB64 === 'string' ? req.ivB64.trim() : '';
    const encryptedPayloadB64 = typeof req.encryptedPayloadB64 === 'string' ? req.encryptedPayloadB64.trim() : '';
    if (!keyId || !kemCiphertextB64 || !ivB64 || !encryptedPayloadB64) {
      return c.json({ decryptedAndVerified: false, error: 'KEM_PAYLOAD_MALFORMED' }, 400);
    }

    try {
      const ledger = getConsensusLedgerStub(c.env);
      const decaps = ledger
        ? await ledger.decapsulateAndVerify({ keyId, kemCiphertextB64, ivB64, encryptedPayloadB64 })
        : await decapsulateMemorySealedPayload({ keyId, kemCiphertextB64, ivB64, encryptedPayloadB64 });

      if (!decaps.ok) {
        if (decaps.status === 409) {
          return c.json(
            {
              decryptedAndVerified: false,
              error: decaps.error,
              keyId: decaps.keyId,
              publicKeyJwk: decaps.publicKeyJwk,
              algorithm: decaps.algorithm,
              mode: decaps.mode,
            },
            409
          );
        }
        return c.json({ decryptedAndVerified: false, error: decaps.error }, decaps.status);
      }

      const payload = decaps.payload;
      if (
        payload !== null &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        'commitment' in payload &&
        'proof' in payload &&
        'nullifier' in payload
      ) {
        const zkResult = await verifyZkCap(payload, {
          pqcHmacSecret: c.env?.PQC_ATTESTATION_HMAC_SECRET,
          ledgerEnv: c.env,
        });
        if (!zkResult.ok) {
          return c.json({ decryptedAndVerified: false, error: zkResult.error }, zkResult.status);
        }
        return c.json({
          decryptedAndVerified: true,
          kemAlgorithm: 'ML-KEM-768',
          kemMode: decaps.mode,
          ...zkResult.data,
        });
      }

      const payloadDigest = await sha256Hex(JSON.stringify(payload));
      const pqcReceipt = await createPqcAttestation(
        { mandateHash: payloadDigest },
        c.env?.PQC_ATTESTATION_HMAC_SECRET
      );
      return c.json({
        decryptedAndVerified: true,
        kemAlgorithm: 'ML-KEM-768',
        kemMode: decaps.mode,
        payloadDigest,
        pqcReceipt,
      });
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ decryptedAndVerified: false, error: error.code }, 503);
      }
      throw error;
    }
  });

  // Append-Only SCITT-Style Global Transparency Log
  router.get('/api/v4/ledger/head', async (c) => {
    try {
      const ledger = getConsensusLedgerStub(c.env);
      const head = ledger ? await ledger.getTransparencyHead() : getMemoryTransparencyHead();
      const pqcReceipt = await createPqcAttestation(
        { merkleRoot: head.rootHash },
        c.env?.PQC_ATTESTATION_HMAC_SECRET
      );
      return c.json({
        protocol: 'sentinel-global-sql-ledger',
        consistency: 'linearizable-sqlite-do',
        ...head,
        pqcReceipt,
      });
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  router.get('/api/v4/ledger/entry/:leafIndex', async (c) => {
    const rawIndex = Number(c.req.param('leafIndex'));
    if (!Number.isSafeInteger(rawIndex) || rawIndex < 1) {
      return c.json({ error: 'LEDGER_ENTRY_NOT_FOUND' }, 404);
    }
    try {
      const ledger = getConsensusLedgerStub(c.env);
      const entry = ledger
        ? await ledger.getInclusionEntry(rawIndex)
        : getMemoryInclusionEntry(rawIndex);
      if (!entry) {
        return c.json({ error: 'LEDGER_ENTRY_NOT_FOUND', leafIndex: rawIndex }, 404);
      }
      return c.json(entry);
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  // SCITT-ACR Draft Profile Projection (draft-romo-scitt-agentic-commerce-receipts-01)
  router.get('/api/v4/ledger/acr/:leafIndex', async (c) => {
    const rawIndex = Number(c.req.param('leafIndex'));
    if (!Number.isSafeInteger(rawIndex) || rawIndex < 1) {
      return c.json({ error: 'LEDGER_ENTRY_NOT_FOUND' }, 404);
    }
    try {
      const ledger = getConsensusLedgerStub(c.env);
      const entry = ledger
        ? await ledger.getInclusionEntry(rawIndex)
        : getMemoryInclusionEntry(rawIndex);
      if (!entry) {
        return c.json({ error: 'LEDGER_ENTRY_NOT_FOUND', leafIndex: rawIndex }, 404);
      }
      const pqcReceipt = await createPqcAttestation(
        { merkleRoot: entry.entryHash },
        c.env?.PQC_ATTESTATION_HMAC_SECRET
      );
      c.header('X-Sentinel-ACR-Format', 'SCITT-ACR JSON draft projection (non-CBOR)');
      return c.json({
        format: 'json-projection',
        disclosure: 'SCITT-ACR JSON draft projection (non-CBOR)',
        cborEncoded: false,
        draft: 'draft-romo-scitt-agentic-commerce-receipts-01',
        acrClaims: {
          v: 1,
          iss: SENTINEL_PUBLIC_ORIGIN,
          sub: entry.eventType,
          sequenceFloor: entry.leafIndex,
          digest: entry.digest,
          prevHash: entry.prevHash,
          entryHash: entry.entryHash,
          createdAt: entry.createdAt,
        },
        transparencyBinding: {
          standard: 'RFC 9943 / RFC 9942 profile projection',
          treeConsistency: 'linearizable-sqlite-do',
          leafIndex: entry.leafIndex,
        },
        pqcReceipt,
      });
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  router.post('/api/v4/ledger/seal-verdict', async (c) => {
    const startedAt = Date.now();
    const limited = await checkCombinedRateLimit(c, 'seal-verdict', 30, true);
    if (limited) return limited;
    const keyGuard = await maybeEnforceApiKey(c, { requiredScope: 'ledger:seal', isPqc: true });
    if (!keyGuard.ok) return keyGuard.response;
    const parsed = await readBoundedJson(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }
    if (parsed.data === null || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      return c.json({ error: 'SEAL_INPUT_INVALID' }, 400);
    }
    const body = parsed.data as Record<string, unknown>;
    const eventType =
      typeof body.eventType === 'string' && /^[A-Z0-9_]{3,48}$/.test(body.eventType.trim())
        ? body.eventType.trim()
        : 'SCENARIO_VERDICT_SEAL';
    const digest =
      typeof body.digest === 'string' && /^[0-9a-f]{64}$/i.test(body.digest.trim())
        ? body.digest.trim().toLowerCase()
        : await sha256Hex(JSON.stringify(body.metadata ?? body));
    try {
      const ledger = getConsensusLedgerStub(c.env);
      const entry = ledger
        ? await ledger.sealVerdict(eventType, digest)
        : await appendMemoryTransparencyLeaf(eventType, digest);
      const pqcReceipt = await createPqcAttestation(
        { merkleRoot: entry.entryHash },
        c.env?.PQC_ATTESTATION_HMAC_SECRET
      );
      logApiKeyUsage(c, keyGuard.auth, startedAt, {
        endpoint: '/api/v4/ledger/seal-verdict',
        method: 'POST',
        statusCode: 200,
        verdict: 'cleared',
        ledgerLeaf: entry.leafIndex,
      });
      return c.json({
        leafIndex: entry.leafIndex,
        prevHash: entry.prevHash,
        entryHash: entry.entryHash,
        acrUrl: `/api/v4/ledger/acr/${entry.leafIndex}`,
        pqcReceipt,
      });
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  // Zero-Knowledge Blind Cap Clearing (Ristretto255 Pedersen + 12-bit CDS94 + ML-DSA-65)
  router.post('/api/v4/zk/prove-cap', async (c) => {
    const limited = await checkCombinedRateLimit(c, 'prove-cap', 30, true);
    if (limited) return limited;
    const parsed = await readBoundedJson(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }
    const result = await proveZkCap(parsed.data);
    if (!result.ok) {
      return c.json({ error: result.error }, result.status);
    }
    return c.json(result.data);
  });

  router.post('/api/v4/zk/verify-cap', async (c) => {
    const startedAt = Date.now();
    const limited = await checkCombinedRateLimit(c, 'verify-cap', 120);
    if (limited) return limited;
    const parsed = await readBoundedJson(c);
    if (!parsed.ok) {
      return c.json({ verified: false, error: parsed.error }, parsed.status);
    }
    const rawBody = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : {};
    const orderAmount = typeof rawBody.orderAmount === 'number' && Number.isFinite(rawBody.orderAmount)
      ? rawBody.orderAmount
      : undefined;
    const merchantId = typeof rawBody.merchantId === 'string' ? rawBody.merchantId : undefined;
    const keyGuard = await maybeEnforceApiKey(c, {
      requiredScope: 'zk:verify',
      orderCents: orderAmount,
      merchantId,
      isZkBlind: true,
      isPqc: true,
    });
    if (!keyGuard.ok) return keyGuard.response;
    try {
      const result = await verifyZkCap(parsed.data, {
        pqcHmacSecret: c.env?.PQC_ATTESTATION_HMAC_SECRET,
        ledgerEnv: c.env,
      });
      if (!result.ok) {
        logApiKeyUsage(c, keyGuard.auth, startedAt, {
          endpoint: '/api/v4/zk/verify-cap',
          method: 'POST',
          statusCode: result.status,
          amountCents: orderAmount,
          merchantId,
          verdict: 'blocked',
          errorCode: result.error,
        });
        return c.json({ verified: false, error: result.error }, result.status);
      }
      logApiKeyUsage(c, keyGuard.auth, startedAt, {
        endpoint: '/api/v4/zk/verify-cap',
        method: 'POST',
        statusCode: 200,
        amountCents: orderAmount,
        merchantId,
        verdict: 'cleared',
      });
      return c.json(result.data);
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ verified: false, error: error.code }, 503);
      }
      if (error instanceof PqcError) {
        return c.json(
          { verified: false, error: error.code },
          error.code === 'PQC_UNAVAILABLE' ? 503 : 400
        );
      }
      throw error;
    }
  });

  router.get('/api/v4/zk/passport/:nullifier', async (c) => {
    const nullifier = c.req.param('nullifier');
    try {
      const passport = await getZkPassport(nullifier, c.env);
      if (!passport) {
        return c.json({ error: 'ZK_PASSPORT_NOT_FOUND', nullifier }, 404);
      }
      const loop2 = await recordLoop2VerifierHit(c.env, {
        path: `/api/v4/zk/passport/${nullifier}`,
        referrer: c.req.header('Referer') || c.req.header('Origin'),
        artifactId: nullifier,
      });
      return c.json({ ...passport, loop2 });
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  router.get('/api/v4/zk/badge/:nullifier', async (c) => {
    const nullifier = c.req.param('nullifier');
    try {
      const rendered = await renderZkBadgeSvg(nullifier, c.env);
      if (!rendered.ok) {
        return c.json({ error: rendered.error }, rendered.status);
      }
      return c.body(rendered.svg, 200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'Cache-Control': 'no-store',
      });
    } catch (error) {
      if (error instanceof LedgerUnavailableError) {
        return c.json({ error: error.code }, 503);
      }
      throw error;
    }
  });

  // Zero-Install 1-Line Global Edge SDK (ES Module + WebMCP bridge)
  router.get('/sdk/sentinel-guard.js', (c) => {
    const sdkJs = `const DEFAULT_BASE_URL = ${JSON.stringify(SENTINEL_PUBLIC_ORIGIN)};

export class SentinelGuard {
  constructor(options = {}) {
    this.baseUrl = String(options.baseUrl || DEFAULT_BASE_URL).replace(/\\/+$/, '');
    this.authorization = options.authorization || (options.apiKey ? ('Bearer ' + options.apiKey) : null);
    this.paymentSignature = options.paymentSignature || null;
    this.fetchImpl = options.fetch || globalThis.fetch.bind(globalThis);
  }

  setApiKey(key) {
    this.authorization = key ? ('Bearer ' + String(key).trim()) : null;
    return this;
  }

  _headers(extra = {}) {
    const headers = { 'Content-Type': 'application/json', ...extra };
    if (this.authorization) headers['Authorization'] = this.authorization;
    if (this.paymentSignature) headers['PAYMENT-SIGNATURE'] = this.paymentSignature;
    return headers;
  }

  async _request(path, init = {}) {
    const response = await this.fetchImpl(this.baseUrl + path, {
      ...init,
      headers: this._headers(init.headers || {}),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const err = new Error((data && data.error) || ('HTTP_' + response.status));
      err.status = response.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  getHealth() {
    return this._request('/api/v4/health', { method: 'GET' });
  }

  discoverMcp() {
    return this._request('/api/v4/mcp', {
      method: 'POST',
      headers: { 'MCP-Protocol-Version': '2026-07-28' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover' }),
    });
  }

  proveCap(payload) {
    return this._request('/api/v4/zk/prove-cap', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  verifyBlindMandate(payload) {
    return this._request('/api/v4/zk/verify-cap', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  verifyTapSignature(payload) {
    return this._request('/api/v4/tap/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  attestPostQuantum(payload) {
    return this._request('/api/v4/pqc/attest', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getMetrics() {
    return this._request('/api/v4/metrics', { method: 'GET' });
  }

  getLedgerHead() {
    return this._request('/api/v4/ledger/head', { method: 'GET' });
  }

  getAcrProjection(leafIndex) {
    return this._request('/api/v4/ledger/acr/' + Number(leafIndex), { method: 'GET' });
  }

  getKemPublicKey() {
    return this._request('/api/v4/pqc/kem-key', { method: 'GET' });
  }

  sealedVerify(payload) {
    return this._request('/api/v4/pqc/sealed-verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  registerWebMcpTools() {
    if (typeof document === 'undefined' || !document.modelContext) {
      return false;
    }
    const ctx = document.modelContext;
    if (typeof ctx.provideContext === 'function') {
      ctx.provideContext({
        tools: [
          {
            name: 'verify_zk_blind_mandate',
            description: 'Verify a 12-bit Ristretto255 Pedersen + CDS94 blind spending cap mandate with ML-DSA-65 receipt.',
            execute: (args) => this.verifyBlindMandate(args),
          },
          {
            name: 'get_ledger_head',
            description: 'Fetch the linearizable SCITT global transparency log head signed by ML-DSA-65.',
            execute: () => this.getLedgerHead(),
          },
        ],
      });
      return true;
    }
    return false;
  }

  badgeHtml(nullifier) {
    const safe = String(nullifier || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const passportUrl = this.baseUrl + '/api/v4/zk/passport/' + safe;
    const badgeUrl = this.baseUrl + '/api/v4/zk/badge/' + safe + '.svg';
    return '<a href="' + passportUrl + '" target="_blank" rel="noopener noreferrer"><img src="' + badgeUrl + '" alt="Sentinel Gateway ZK-Blind Cleared" /></a>';
  }
}

export default SentinelGuard;
`;
    return c.body(sdkJs, 200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    });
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
    if (valid) totalProofsVerified++;
    return c.json({
      ok: true,
      valid,
      status: valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED',
      price_usd: 0.0,
    });
  });

  // Strict CSP public proof view for v4_ IDs (falls through for v3 IDs)
  router.get('/verify/:id', async (c, next) => {
    const id = c.req.param('id');
    if (!id.startsWith('v4_')) {
      return next();
    }
    const record = v4ProofStore.get(id);
    if (!record) {
      c.header('Content-Security-Policy', STRICT_VERIFY_CSP);
      return c.html(
        `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Sentinel Proof Not Found</title></head><body style="font-family:monospace;background:#0b0d11;color:#f4f5f7;padding:24px"><h1>Proof ID: ${escapeHtml(id)}</h1><p>Not cached in this edge isolate (ephemeral memory fallback). Verify offline via POST /api/v4/verify.</p><p>${escapeHtml(SCOPE_DISCLAIMER)}</p></body></html>`,
        200
      );
    }
    const wantsJson = (c.req.header('Accept') || '').includes('application/json') && c.req.query('format') !== 'html';
    if (wantsJson) {
      c.header('Content-Security-Policy', STRICT_VERIFY_CSP);
      return c.json({ ok: true, zero_pii_redacted: true, ...record }, 200);
    }
    c.header('Content-Security-Policy', STRICT_VERIFY_CSP);
    return c.html(
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sentinel Proof ${escapeHtml(record.id)}</title><style>body{font-family:ui-monospace,monospace;background:#0b0d11;color:#f4f5f7;margin:0;padding:24px}.card{max-width:720px;margin:0 auto;border:1px solid #262c38;border-radius:10px;background:#12151c;padding:20px}.ok{color:#34d399;font-weight:700}</style></head><body><div class="card"><div class="ok">VERIFIED — RFC 6962 MERKLE PROOF</div><h2>${escapeHtml(record.kind)}</h2><p><strong>ID:</strong> ${escapeHtml(record.id)}</p><p><strong>Verdict:</strong> ${escapeHtml(record.verdict)}</p><p><strong>Merkle Root:</strong> ${escapeHtml(record.merkleRoot)}</p><p><strong>JCS SHA-256:</strong> ${escapeHtml(record.bundleJcsSha256)}</p><p><strong>Sealed At:</strong> ${escapeHtml(record.sealedAt)}</p><p style="font-size:11px;color:#8f98a8">${escapeHtml(SCOPE_DISCLAIMER)}</p></div></body></html>`,
      200
    );
  });

  // Priced MCP tools metadata
  router.get('/api/v4/mcp/tools', (c) => {
    return c.json({
      ok: true,
      protocol: 'MCP',
      pricing_model:
        '$0 discovery & verify | $0.05 mandate seal | 3 free audits | $15 audit | $49 dossier ($0 under 20% contingency)',
      tools: V4_PRICED_MCP_TOOLS,
    });
  });

  // Priced hireable MCP tools JSON-RPC handler
  router.post('/api/v4/mcp', async (c) => {
    const startedAt = Date.now();
    const protoVersion =
      c.req.header('MCP-Protocol-Version')?.trim() ||
      c.req.header('Mcp-Protocol-Version')?.trim();
    if (protoVersion) {
      c.header('MCP-Protocol-Version', protoVersion);
    }

    const authorization = c.req.header('Authorization');
    const keyGuard = await maybeEnforceApiKey(c, { requiredScope: 'mcp:call' });
    if (!keyGuard.ok) return keyGuard.response;
    const hasValidApiKey =
      Boolean(keyGuard.auth) || hasValidV4ApiKey(authorization, c.env?.SENTINEL_API_KEYS);
    const mppCredentialToken = authorization?.startsWith('Payment ')
      ? authorization.slice('Payment '.length).trim()
      : '';
    const paymentProof =
      c.req.header('PAYMENT-SIGNATURE')?.trim() || c.req.header('X-PAYMENT')?.trim();
    let verifiedPayment: VerifiedX402Payment | undefined;
    let mppReceipt: string | undefined;

    if (!hasValidApiKey && mppCredentialToken) {
      const parsedCred = decodeBase64UrlJson(mppCredentialToken);
      if (!parsedCred) {
        return buildX402PaymentRequired(c, {
          problemType: 'https://paymentauth.org/problems/malformed-credential',
        });
      }
      const verifierUrl = c.env?.MPP_VERIFIER_URL?.trim();
      if (!verifierUrl) {
        return buildX402PaymentRequired(c, {
          problemType: 'https://paymentauth.org/problems/verification-failed',
        });
      }
      try {
        const verifyRes = await fetch(verifierUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            credential: parsedCred,
            realm: MPP_PAYMENT_METADATA.realm,
            amount: X402_AMOUNT,
            currency: 'USDC',
          }),
        });
        const verifyBody = (await verifyRes.json().catch(() => null)) as { verified?: boolean } | null;
        if (!verifyRes.ok || verifyBody?.verified !== true) {
          return buildX402PaymentRequired(c, {
            problemType: 'https://paymentauth.org/problems/verification-failed',
          });
        }
      } catch {
        return buildX402PaymentRequired(c, {
          problemType: 'https://paymentauth.org/problems/verification-failed',
        });
      }
      mppReceipt = encodeBase64UrlJson({
        status: 'settled',
        method: MPP_PAYMENT_METADATA.method,
        intent: MPP_PAYMENT_METADATA.intent,
        amount: X402_AMOUNT,
        currency: 'USDC',
        settledAt: new Date().toISOString(),
      });
    } else if (!hasValidApiKey && paymentProof) {
      const verification = await verifyX402Payment(c, paymentProof);
      if (!verification) {
        return buildX402PaymentRequired(c);
      }
      verifiedPayment = verification;
    } else if (!hasValidApiKey) {
      const ip = c.req.header('CF-Connecting-IP')?.trim() || 'unknown';
      if (!(await consumeDailyMcpQuota(ip, c.env))) return buildX402PaymentRequired(c);
    }

    logApiKeyUsage(c, keyGuard.auth, startedAt, {
      endpoint: '/api/v4/mcp',
      method: 'POST',
      statusCode: 200,
      verdict: 'cleared',
    });

    const parsedRpc = await readBoundedJson(c);
    if (!parsedRpc.ok) {
      if (parsedRpc.status === 413) {
        return c.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: parsedRpc.error } }, 413);
      }
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    const rpc = parsedRpc.data as {
      id?: unknown;
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
    };
    const id = rpc.id ?? null;
    const rpcMethod = rpc.method || c.req.header('Mcp-Method')?.trim();

    if (rpcMethod === 'server/discover') {
      return attachX402Settlement(
        c,
        c.json({
          jsonrpc: '2.0',
          id,
          result: {
            resultType: 'complete',
            supportedVersions: MCP_PROTOCOL_VERSIONS,
            capabilities: { tools: {} },
            _meta: {
              'io.modelcontextprotocol/serverInfo': {
                name: 'io.github.ThenupaDinsara-star/sentinel-gateway',
                version: '4.0.1',
              },
            },
            ttlMs: 3600000,
            cacheScope: 'public',
          },
        }),
        verifiedPayment,
        mppReceipt
      );
    }

    if (rpcMethod === 'tools/list') {
      return attachX402Settlement(
        c,
        c.json({
          jsonrpc: '2.0',
          id,
          result: {
            resultType: 'complete',
            ttlMs: 300000,
            cacheScope: 'public',
            tools: V4_PRICED_MCP_TOOLS,
          },
        }),
        verifiedPayment,
        mppReceipt
      );
    }
    if (rpcMethod !== 'tools/call') {
      return c.json(
        { jsonrpc: '2.0', id, error: { code: -32601, message: `Unsupported method: ${String(rpcMethod)}` } },
        400
      );
    }

    const toolName = rpc.params?.name || c.req.header('Mcp-Name')?.trim() || '';
    const args = rpc.params?.arguments ?? {};
    const mcp2026Meta = protoVersion === '2026-07-28' ? { resultType: 'complete' as const } : {};

    if (toolName === 'verify_tap_signature') {
      const tapInput = createTapVerificationInput(
        args,
        c.req.method,
        c.req.url,
        c.req.raw.headers
      );
      if (!tapInput) {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: { code: 401, message: 'TAP_PAYLOAD_INVALID' },
          },
          401
        );
      }
      const verification = await verifyTapSignature(tapInput, c.env);
      if (!verification.verified) {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: {
              code: verification.status,
              message: verification.error,
              data: { reason: verification.error },
            },
          },
          verification.status
        );
      }
      return c.json({
        jsonrpc: '2.0',
        id,
        result: { ...mcp2026Meta, tool: toolName, price_usd: 0, ...verification },
      });
    }

    if (toolName === 'attest_post_quantum_mandate') {
      try {
        const attestation = await createPqcAttestation(
          args,
          c.env?.PQC_ATTESTATION_HMAC_SECRET
        );
        return c.json({
          jsonrpc: '2.0',
          id,
          result: { ...mcp2026Meta, tool: toolName, price_usd: 0, ...attestation },
        });
      } catch (error) {
        if (!(error instanceof PqcError)) throw error;
        return c.json(
          { jsonrpc: '2.0', id, error: { code: error.code, message: error.message } },
          error.code === 'PQC_UNAVAILABLE' ? 503 : 400
        );
      }
    }

    if (toolName === 'verify_zk_blind_mandate') {
      try {
        const verification = await verifyZkCap(args, {
          pqcHmacSecret: c.env?.PQC_ATTESTATION_HMAC_SECRET,
          ledgerEnv: c.env,
        });
        if (!verification.ok) {
          return c.json(
            {
              jsonrpc: '2.0',
              id,
              error: {
                code: verification.status,
                message: verification.error,
                data: { reason: verification.error },
              },
            },
            verification.status
          );
        }
        return attachX402Settlement(
          c,
          c.json({
            jsonrpc: '2.0',
            id,
            result: { ...mcp2026Meta, tool: toolName, price_usd: 0, ...verification.data },
          }),
          verifiedPayment
        );
      } catch (error) {
        if (!(error instanceof PqcError)) throw error;
        return c.json(
          { jsonrpc: '2.0', id, error: { code: error.code, message: error.message } },
          error.code === 'PQC_UNAVAILABLE' ? 503 : 400
        );
      }
    }

    if (toolName === 'list_policy_packs') {
      const packs = await listV4PolicyPacks();
      return attachX402Settlement(
        c,
        c.json({ jsonrpc: '2.0', id, result: { price_usd: 0.0, packs } }),
        verifiedPayment,
        mppReceipt
      );
    }
    if (toolName === 'get_usage') {
      return attachX402Settlement(
        c,
        c.json({
          jsonrpc: '2.0',
          id,
          result: {
            price_usd: 0.0,
            storage_mode: getLedgerStorageMode(),
            free_audits: getUnauthUsage(getClientFingerprint(c.req.raw)),
            ledger_summary: summarizeRecoveryLedger({ excludeQaSmoke: true }),
          },
        }),
        verifiedPayment,
        mppReceipt
      );
    }
    if (toolName === 'verify_proof') {
      const valid = await verifyInclusionProof(args.leafPayload, args.proof as InclusionProof);
      if (valid) totalProofsVerified++;
      return attachX402Settlement(
        c,
        c.json({
          jsonrpc: '2.0',
          id,
          result: {
            price_usd: 0.0,
            valid,
            status: valid ? 'VERIFIED' : 'TAMPER DETECTED — FAILED',
          },
        }),
        verifiedPayment,
        mppReceipt
      );
    }
    if (toolName === 'seal_agentic_mandate') {
      const seal = await sealAgenticMandatePreCheckout({
        protocol:
          args.protocol === 'ACP' || args.protocol === 'UCP' || args.protocol === 'VISA_4_1_23' || args.protocol === 'EMVCO_INTENT'
            ? args.protocol
            : 'AP2',
        mandateId: String(args.mandateId ?? `MND-MCP-${Date.now()}`),
        agentId: String(args.agentId ?? 'mcp_agent'),
        merchantId: String(args.merchantId ?? 'merchant_default'),
        merchantCategoryCode: String(args.merchantCategoryCode ?? '5732'),
        allowedMccs: Array.isArray(args.allowedMccs) ? args.allowedMccs.map(String) : ['5732'],
        signedCardholderConsent: args.signedCardholderConsent !== false,
        cardholderConsentSignature:
          typeof args.cardholderConsentSignature === 'string'
            ? args.cardholderConsentSignature
            : 'ed25519_sig_mcp_synthetic_001',
        mandateIssuedAt:
          typeof args.mandateIssuedAt === 'string' ? args.mandateIssuedAt : '2026-12-01T00:00:00Z',
        mandateExpiresAt:
          typeof args.mandateExpiresAt === 'string' ? args.mandateExpiresAt : '2027-01-31T23:59:59Z',
        orderTimestamp:
          typeof args.orderTimestamp === 'string' ? args.orderTimestamp : new Date().toISOString(),
        spendingCapUsd: typeof args.spendingCapUsd === 'number' ? args.spendingCapUsd : 3000,
        cartAmountUsd: typeof args.cartAmountUsd === 'number' ? args.cartAmountUsd : 2400,
        cardholderResponsibilityAck: args.cardholderResponsibilityAck !== false,
      });
      totalMandatesSealed++;
      await appendRecoveryLedgerEntry(
        {
          agent_id: String(args.agentId ?? 'mcp_agent'),
          api_key_id: null,
          pack_id: 'agentic-disputes-v4',
          tool_name: 'seal_agentic_mandate',
          verdict: seal.verdict,
          recoverable_usd: 0,
          compute_cost_usd: null,
          toll_fee_usd: 0.05,
          latency_ms: 1,
          source: typeof args.source === 'string' ? args.source : 'mcp',
        },
        c.env
      );
      return attachX402Settlement(
        c,
        c.json({
          jsonrpc: '2.0',
          id,
          result: {
            tool: toolName,
            price_usd: 0.05,
            verify_url: `${new URL(c.req.url).origin}/verify/${seal.sealId}`,
            seal,
          },
        }),
        verifiedPayment,
        mppReceipt
      );
    }
    if (toolName === 'audit_recovery_case' || toolName === 'generate_dispute_dossier') {
      const apiKey = c.req.header('X-Sentinel-Key') || c.req.header('Authorization');
      const gate = await checkAndConsumeAuditQuota({
        apiKey,
        clientFingerprint: getClientFingerprint(c.req.raw),
      });
      if (!gate.allowed) {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: {
              code: 402,
              message: gate.message,
              data: { ...gate, settlement_rails: getSettlementRailsSummary(c.env) },
            },
          },
          402
        );
      }
      const bundle = (args.bundle as Record<string, unknown>) ?? args;
      const runRes = await runV4AutonomousAgent({
        caseId: String(bundle.claimId ?? args.caseId ?? `MCP-${Date.now()}`),
        origin: `mcp:${toolName}`,
        rawBundle: bundle,
      });
      if (runRes.injectionTelemetry.blocked) totalInjectionsBlocked++;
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
      await appendRecoveryLedgerEntry(
        {
          agent_id: gate.agent_id,
          api_key_id: gate.api_key_id,
          pack_id: runRes.retailAudit?.packId ?? runRes.agenticAudit?.packId ?? 'agentic-disputes-v4',
          tool_name: toolName,
          verdict: runRes.verdict,
          recoverable_usd: runRes.recoverableUsd,
          compute_cost_usd: null,
          toll_fee_usd: priceUsd,
          latency_ms: runRes.elapsedMs,
          source: typeof args.source === 'string' ? args.source : 'mcp',
        },
        c.env
      );
      return attachX402Settlement(
        c,
        c.json({
          jsonrpc: '2.0',
          id,
          result: { ...mcp2026Meta, tool: toolName, price_usd: priceUsd, quota: gate, run: runRes },
        }),
        verifiedPayment,
        mppReceipt
      );
    }

    return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } }, 400);
  });

  return router;
}
