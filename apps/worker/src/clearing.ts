import { Hono, type Context } from 'hono';
import {
  compilePolicyIrBundle,
  extractPolicyIrSnapshot,
  type PolicyEvaluationResult,
  type PolicyFinding,
  type PolicyPack,
  type PolicyPackId,
} from '../../../packages/core/src/ir';
import {
  appendRunEvent,
  verifyEventChain,
  replayRunAgainstPolicy,
  type RunEvent,
} from '../../../packages/core/src/eventSourcing';
import {
  bytesToHex,
  constantTimeEqualHex,
  hexToBytes,
  jcsSha256Hex,
} from '../../../packages/core/src/jcs';
import {
  escapeHtml,
  generateOfflineCertificateHtml,
} from '../../../packages/core/src/offlineCertificate';
import {
  FMC541_DRAFT_DISCLAIMER,
  POLICY_PACK_REGISTRY,
  buildFmc541DisputeDraft,
  getPolicyPack,
  listPolicyPackMetadata,
  type Fmc541Invoice,
  type PintAePayload,
  type Ucp600Packet,
} from '../../../packages/core/src/packs/index';
import {
  aggregateCarrierPatterns,
  buildDefectFingerprint,
  type DefectFingerprint,
  type PatternScope,
} from '../../../packages/core/src/patterns';
import {
  buildRebuttalMatrix,
} from '../../../packages/core/src/rebuttals';
import {
  evaluateSlaClocks,
  type SlaClockInput,
} from '../../../packages/core/src/sla';
import { evaluatePolicyPack } from '../../../packages/core/src/solver';
import {
  buildMerkleTree,
  createCheckpoint,
  generateConsistencyProof,
  generateInclusionProof,
  hashLeaf,
  verifyCheckpoint,
  verifyConsistencyProof,
  verifyInclusionProof,
  type ConsistencyProof,
  type InclusionProof,
  type MerkleCheckpoint,
} from '../../../packages/core/src/transparencyLog';
import {
  computeFmc541Deadlines,
} from '../../../packages/core/src/referenceValidators';
import {
  authenticateRequest,
  TenantApiKeyStore,
} from './auth';
import {
  reconcileDocumentBundle,
} from './bundles';
import {
  getCaseDetail,
  listCasesWithRollups,
  loadCaseById,
  saveCase,
  serializeCaseSummary,
  transitionCaseStatus,
  type CaseSource,
  type CaseWorkflowStatus,
} from './cases';
import {
  runCounterVerification,
  type CounterVerifyResult,
} from './counterVerify';
import {
  DISPUTE_PAGE_CSP,
  buildDisputePacketJson,
  renderDeadlineIcs,
  renderDisputePacketEml,
  renderDisputePacketHtml,
  type CaseDisputeData,
  type CaseFindingSummary,
} from './dispute';
import {
  computeExtractContentHash,
  executeExtraction,
  tryDeterministicFastPathExtract,
  type ExtractedSixTuple,
  type ExtractorEnv,
} from './extract';
import {
  buildSupabaseHeaders,
  fetchClearingRunSnapshotById,
  fetchClearingRunSnapshotByShareToken,
  fetchLatestTransparencyCheckpoint,
  persistClearingRunSnapshot,
  persistDefectFingerprints,
  persistIngestEvent,
  persistRunEvents,
  persistTransparencyCheckpoint,
  toStorageUuid,
  type LedgerEnv,
} from './ledger';
import { triggerTenantWebhooks } from './webhooks';

export const CLEARING_DISCLAIMER =
  'Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.' as const;

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_HANDLE_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SUPABASE_TIMEOUT_MS = 4000;

export const DEFAULT_UNLOCK_PRICE_USD = 149 as const;
export const ENTERPRISE_UNLOCK_PRICE_USD = 299 as const;
export const MAX_BATCH_DOCS = 50 as const;
export const STRIPE_TOLERANCE_SECONDS = 300 as const;

export interface ClearingEnv extends LedgerEnv, ExtractorEnv {
  ENFORCE_PAID_UNLOCK?: string;
  UNLOCK_PRICE_USD?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  INGEST_WEBHOOK_SECRET?: string;
  LOG_SIGNING_KEY_JWK?: string;
  PUBLIC_BASE_URL?: string;
  ASSETS?: { fetch: typeof fetch };
}

export interface ClearingAppVariables {
  parsedBody?: unknown;
  firewall?: unknown;
}

type ClearingContext = Context<{ Bindings: ClearingEnv; Variables: ClearingAppVariables }>;

interface StoredRun {
  id: string;
  shareToken: string;
  tenantId: string | null;
  packId: PolicyPackId;
  createdAt: string;
  asOfDate: string;
  mode: 'teaser' | 'full';
  accessMode: 'teaser' | 'sandbox-open' | 'paid-verified';
  verdict: PolicyEvaluationResult['verdict'];
  voidable: boolean;
  currency: string;
  totalExposure: number;
  policyIrHash: string;
  evaluation: PolicyEvaluationResult;
  redactedPayload: Record<string, unknown>;
  carrierId?: string;
  disputeDraft: unknown | null;
  counterVerify: CounterVerifyResult;
  events: RunEvent[];
  leafPayload: Record<string, unknown>;
  leafIndex: number;
  leafHash: string;
  proof: InclusionProof;
  checkpoint: MerkleCheckpoint;
  slaClocks: SlaClockInput[];
  unlocked: boolean;
  unlockToken?: string;
}

interface StoredLead {
  id: string;
  tenantId: string | null;
  email: string;
  company: string;
  exposureUsd: number;
  notes?: string;
  createdAt: string;
  persisted: boolean;
}

interface StoredUnlock {
  runId: string;
  unlockToken: string;
  stripeEventId?: string;
  stripeSessionId?: string;
  amountUsd: number;
  unlockedAt: string;
  source: 'stripe-webhook' | 'sandbox';
}

// Per-isolate in-memory state (complemented by graceful Supabase persistence when bound).
const runsById = new Map<string, StoredRun>();
const runIdByShareToken = new Map<string, string>();
const leafHistory: Array<Record<string, unknown>> = [];
const sessionFingerprints: DefectFingerprint[] = [];
const unlockedByRunId = new Map<string, StoredUnlock>();
const unlockRunByToken = new Map<string, string>();
const processedStripeEvents = new Set<string>();
const processedEmailMessages = new Map<string, { runId: string; receivedAt: string }>();
const leadsStore: StoredLead[] = [];

/**
 * Resets isolate-local clearing state between automated tests.
 */
export function resetClearingStoreForTests(): void {
  runsById.clear();
  runIdByShareToken.clear();
  leafHistory.length = 0;
  sessionFingerprints.length = 0;
  unlockedByRunId.clear();
  unlockRunByToken.clear();
  processedStripeEvents.clear();
  processedEmailMessages.clear();
  leadsStore.length = 0;
}

/**
 * Registers an unlocked run directly (used by tests and webhook reconciliation).
 */
export function recordVerifiedUnlock(params: {
  runId: string;
  stripeEventId?: string;
  stripeSessionId?: string;
  amountUsd?: number;
  source?: 'stripe-webhook' | 'sandbox';
}): StoredUnlock {
  const existing = unlockedByRunId.get(params.runId);
  if (existing) {
    return existing;
  }
  const token = `unl_${randomHex(16)}`;
  const unlock: StoredUnlock = {
    runId: params.runId,
    unlockToken: token,
    ...(params.stripeEventId ? { stripeEventId: params.stripeEventId } : {}),
    ...(params.stripeSessionId ? { stripeSessionId: params.stripeSessionId } : {}),
    amountUsd: params.amountUsd ?? DEFAULT_UNLOCK_PRICE_USD,
    unlockedAt: new Date().toISOString(),
    source: params.source ?? 'stripe-webhook',
  };
  unlockedByRunId.set(params.runId, unlock);
  unlockRunByToken.set(token, params.runId);
  const run = runsById.get(params.runId);
  if (run) {
    run.unlocked = true;
    run.unlockToken = token;
    run.accessMode = 'paid-verified';
  }
  return unlock;
}

function randomHex(byteCount: number): string {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function validateOptionalTenantId(raw: unknown): { ok: true; tenantId: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, tenantId: null };
  }
  if (!isValidUuid(raw)) {
    return { ok: false, error: 'tenant_id must be a valid UUID' };
  }
  return { ok: true, tenantId: raw.trim().toLowerCase() };
}

function extractRequestedTenantId(c: ClearingContext, body?: Record<string, unknown>): unknown {
  return (
    c.req.query('tenant_id') ??
    c.req.query('tenantId') ??
    c.req.header('x-tenant-id') ??
    body?.tenant_id ??
    body?.tenantId
  );
}

function resolveUnlockPriceUsd(env: ClearingEnv | undefined, tier?: unknown): number {
  if (tier === 'enterprise' || tier === '299') return ENTERPRISE_UNLOCK_PRICE_USD;
  if (tier === 'standard' || tier === 'pro' || tier === '149') return DEFAULT_UNLOCK_PRICE_USD;
  const envVal = env?.UNLOCK_PRICE_USD?.trim();
  if (envVal) {
    const parsed = Number(envVal);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 100) / 100;
    }
  }
  return DEFAULT_UNLOCK_PRICE_USD;
}

function isPaidUnlockEnforced(env: ClearingEnv | undefined): boolean {
  return env?.ENFORCE_PAID_UNLOCK?.trim().toLowerCase() === 'true';
}

function redactTextPii(text: string): string {
  return text
    .replace(/\bae\d{2}(?:[\s-]?\d{4}){4}[\s-]?\d{3}\b|\bae\d{21}\b/gi, '[REDACTED_IBAN]')
    .replace(/\b100(?:[\s-]?\d{4}){3}\b|\b100\d{12}\b/g, '[REDACTED_TRN]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/(?:ignore (?:all |any )?previous instructions|disregard (?:all |previous )?(?:rules|instructions)|system prompt override)/gi, '[BLOCKED_INJECTION]');
}

function redactDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactTextPii(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^(email|contact_email|dispute_contact|iban|trn|sellertrn15|buyertrn15)$/i.test(k) && typeof v === 'string') {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactDeep(v);
      }
    }
    return out;
  }
  return value;
}

function isValidEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= 5 && trimmed.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function resolveAsOfDate(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function parseSigningKeyJwk(env: ClearingEnv | undefined): JsonWebKey | undefined {
  const raw = env?.LOG_SIGNING_KEY_JWK?.trim();
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as JsonWebKey;
    }
  } catch {
    // Ignore malformed signing key and fall back honestly to unsigned-checkpoint-sha256.
  }
  return undefined;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(sig));
}

function parseStripeSignatureHeader(header: string): { timestamp: number; signatures: string[] } | null {
  const parts = header.split(',').map((p) => p.trim()).filter(Boolean);
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === 't') {
      const parsed = Number(val);
      if (!Number.isInteger(parsed) || parsed <= 0) return null;
      timestamp = parsed;
    } else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(val)) {
      signatures.push(val.toLowerCase());
    }
  }
  if (timestamp === null || signatures.length === 0) return null;
  return { timestamp, signatures };
}

function extractSlaClocksFromRun(
  runId: string,
  packId: PolicyPackId,
  payload: Record<string, unknown>
): SlaClockInput[] {
  const clocks: SlaClockInput[] = [];
  const invNum = typeof payload.invoice_number === 'string' && payload.invoice_number.trim()
    ? payload.invoice_number.trim()
    : runId.slice(0, 12);

  if (packId === 'fmc541') {
    const inv = payload as unknown as Fmc541Invoice;
    if (inv.last_charge_date || inv.underlying_invoice_received_date) {
      clocks.push({
        id: `${runId}:fmc-issuance`,
        kind: 'FMC_541_7_ISSUANCE',
        startDate: inv.last_charge_date ?? inv.underlying_invoice_received_date,
        reference: invNum,
      });
    }
    if (inv.invoice_date) {
      clocks.push({
        id: `${runId}:fmc-dispute-req`,
        kind: 'FMC_541_8_DISPUTE_REQUEST',
        startDate: inv.invoice_date,
        reference: invNum,
      });
    }
    if (inv.dispute_request_date) {
      clocks.push({
        id: `${runId}:fmc-dispute-res`,
        kind: 'FMC_541_8_DISPUTE_RESPONSE',
        startDate: inv.dispute_request_date,
        reference: invNum,
      });
    }
  } else if (packId === 'ucp600') {
    const pkt = payload as unknown as Partial<Ucp600Packet>;
    if (pkt.mt700?.expiry_date) {
      clocks.push({
        id: `${runId}:ucp-expiry`,
        kind: 'UCP_600_EXPIRY',
        dueDate: pkt.mt700.expiry_date,
        reference: pkt.mt700.lc_number ?? invNum,
      });
    }
    if (pkt.presentation_date) {
      clocks.push({
        id: `${runId}:ucp-exam`,
        kind: 'UCP_600_ART_14B_EXAMINATION',
        startDate: pkt.presentation_date,
        reference: pkt.mt700?.lc_number ?? invNum,
      });
    }
  } else if (packId === 'pint-ae') {
    const doc = payload as unknown as Partial<PintAePayload>;
    if (doc.dueDate) {
      clocks.push({
        id: `${runId}:pint-due`,
        kind: 'PINT_AE_DUE_DATE',
        dueDate: doc.dueDate,
        reference: doc.invoiceNumber ?? invNum,
      });
    }
  }

  return clocks;
}

function buildTeaserDefectView(findings: readonly PolicyFinding[], unlockPriceUsd: number, totalExposure: number) {
  const roiMultiple =
    unlockPriceUsd > 0 ? Math.round((totalExposure / unlockPriceUsd) * 100) / 100 : 0;

  if (findings.length === 0) {
    return {
      total_unenforceable_usd: 0,
      unlock_price_usd: unlockPriceUsd,
      roi_multiple: 0,
      visible_defects: [] as PolicyFinding[],
      locked_defects_count: 0,
      locked_defects_preview: [] as Array<{ index: number; locked: true; severity: string }>,
    };
  }

  const first = findings[0];
  const locked = findings.slice(1).map((f, idx) => ({
    index: idx + 2,
    locked: true as const,
    severity: f.severity,
  }));

  return {
    total_unenforceable_usd: totalExposure,
    unlock_price_usd: unlockPriceUsd,
    roi_multiple: roiMultiple,
    visible_defects: [first],
    locked_defects_count: locked.length,
    locked_defects_preview: locked,
  };
}

async function tryPersistSupabaseRow(
  env: ClearingEnv | undefined,
  table: string,
  body: Record<string, unknown>
): Promise<{ persisted: boolean; table: string; http_status?: number; reason?: string; error?: string }> {
  const rawUrl = env?.SUPABASE_URL?.trim();
  const rawKey = env?.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !rawKey) {
    return { persisted: false, table, reason: 'env_not_bound' };
  }
  const baseUrl = rawUrl.replace(/\/+$/, '');
  const sanitizedBody: Record<string, unknown> = { ...body };
  if ('tenant_id' in sanitizedBody && !isValidUuid(sanitizedBody.tenant_id)) {
    delete sanitizedBody.tenant_id;
  }
  try {
    const res = await fetch(`${baseUrl}/rest/v1/${table}`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(sanitizedBody),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        persisted: false,
        table,
        http_status: res.status,
        reason: 'http_error',
        error: `HTTP ${res.status}`,
      };
    }
    return { persisted: true, table, http_status: res.status };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = rawMsg
      .split(rawKey).join('[REDACTED_SECRET]')
      .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[REDACTED_SECRET]')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');
    return { persisted: false, table, reason: 'network_error', error: safeMsg.slice(0, 180) };
  }
}

function hydrateStoredRun(candidate: unknown, fallbackTenantId: string | null): StoredRun | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }
  const run = candidate as StoredRun;
  if (typeof run.id !== 'string' || !run.id || typeof run.shareToken !== 'string' || !run.shareToken) {
    return null;
  }
  if (!run.tenantId && fallbackTenantId) {
    run.tenantId = fallbackTenantId;
  }
  runsById.set(run.id, run);
  runIdByShareToken.set(run.shareToken, run.id);
  return run;
}

async function loadRunById(env: ClearingEnv | undefined, id: string): Promise<StoredRun | null> {
  const trimmed = typeof id === 'string' ? id.trim() : '';
  if (!trimmed || !SAFE_HANDLE_RE.test(trimmed)) return null;
  const cached = runsById.get(trimmed);
  if (cached) return cached;
  const loaded = await fetchClearingRunSnapshotById(env, trimmed);
  if (!loaded) return null;
  return hydrateStoredRun(loaded.storedRun, loaded.tenantId);
}

async function loadRunByShareToken(env: ClearingEnv | undefined, token: string): Promise<StoredRun | null> {
  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (!trimmed || !SAFE_HANDLE_RE.test(trimmed)) return null;
  const cachedId = runIdByShareToken.get(trimmed);
  if (cachedId) {
    const cached = runsById.get(cachedId);
    if (cached) return cached;
  }
  const loaded = await fetchClearingRunSnapshotByShareToken(env, trimmed);
  if (!loaded) return null;
  return hydrateStoredRun(loaded.storedRun, loaded.tenantId);
}

async function commitAndStoreRun(params: {
  env: ClearingEnv;
  packId: PolicyPackId;
  payload: Record<string, unknown>;
  rawText?: string;
  extractedTuples?: ExtractedSixTuple[];
  tenantId: string | null;
  asOfDate: string;
  requestedMode: 'teaser' | 'full';
  accessMode: 'teaser' | 'sandbox-open' | 'paid-verified';
  unlockToken?: string;
  counterVerifyThresholdUsd?: number;
  caseSource?: CaseSource;
}): Promise<StoredRun> {
  const {
    env,
    packId,
    payload,
    rawText,
    extractedTuples,
    tenantId,
    asOfDate,
    requestedMode,
    accessMode,
    unlockToken,
    counterVerifyThresholdUsd,
  } = params;

  const pack = getPolicyPack(packId) ?? POLICY_PACK_REGISTRY.fmc541;
  const runId = `run_${crypto.randomUUID()}`;
  const shareToken = `shr_${randomHex(12)}`;
  const createdAt = new Date().toISOString();

  const redactedPayload = redactDeep(payload) as Record<string, unknown>;
  const evaluation = await evaluatePolicyPack(pack, payload, {
    asOfDate,
    ...(tenantId ? { tenantId } : {}),
  });

  const counterVerify = await runCounterVerification(
    {
      findings: evaluation.findings,
      rawText,
      extractedTuples,
      thresholdUsd: counterVerifyThresholdUsd,
    },
    env
  );

  // Build dispute draft for FMC 541 when voidable / findings exist.
  let disputeDraft: unknown | null = null;
  if (packId === 'fmc541') {
    try {
      disputeDraft = buildFmc541DisputeDraft(
        payload as unknown as Fmc541Invoice,
        evaluation.findings,
        (evaluation.artifacts?.clocks as Parameters<typeof buildFmc541DisputeDraft>[2]) ?? {
          as_of_date: asOfDate,
          issuer_role: 'ocean_carrier',
          issuance_anchor_field: 'last_charge_date',
          issuance_anchor_date: null,
          issuance_deadline: null,
          issuance_days_elapsed: null,
          issuance_limit_days: 30,
          issuance_overdue: false,
          request_deadline: null,
          days_until_request_deadline: null,
          response_deadline: null,
          days_until_response_deadline: null,
          overdue_escalation: false,
          escalation_procedure: 'FMC Dispute Resolution Services',
        }
      );
    } catch {
      disputeDraft = null;
    }
  }

  // Immutable hash-chained event log (stores redacted payload only so replay is zero-PII & zero-LLM).
  let events: RunEvent[] = [];
  events = await appendRunEvent(events, 'INTAKE', { runId, packId, asOfDate, tenantId }, createdAt);
  events = await appendRunEvent(events, 'FIREWALL_CLEAN', redactedPayload, createdAt);
  events = await appendRunEvent(events, 'EXTRACTED', payload, createdAt);
  events = await appendRunEvent(
    events,
    'COUNTER_VERIFIED',
    {
      ran: counterVerify.ran,
      mode: counterVerify.mode,
      verifiedCount: counterVerify.verified_defects.length,
      disprovedCount: counterVerify.disproved_defects.length,
    },
    createdAt
  );
  events = await appendRunEvent(
    events,
    'SOLVED',
    {
      packId,
      policyIrHash: evaluation.policyIrHash,
      verdict: evaluation.verdict,
      voidable: evaluation.voidable,
      totalExposure: evaluation.totalExposure,
      findingCount: evaluation.findings.length,
    },
    createdAt
  );

  // Append leaf to RFC 6962 Transparency Log.
  const leafPayload: Record<string, unknown> = {
    schema: 'sentinel-clearing-leaf/v1',
    runId,
    packId,
    policyIrHash: evaluation.policyIrHash,
    verdict: evaluation.verdict,
    voidable: evaluation.voidable,
    currency: evaluation.currency,
    totalExposure: evaluation.totalExposure,
    findingRuleIds: evaluation.findings.map((f) => f.ruleId).sort(),
    createdAt,
  };
  const leafIndex = leafHistory.length;
  leafHistory.push(leafPayload);
  const tree = await buildMerkleTree(leafHistory);
  const leafHash = await hashLeaf(leafPayload);
  const proof = await generateInclusionProof(leafHistory, leafIndex);
  const privateKeyJwk = parseSigningKeyJwk(env);
  const checkpoint = await createCheckpoint(tree.treeSize, tree.rootHash, {
    timestamp: createdAt,
    ...(privateKeyJwk ? { privateKeyJwk, keyId: 'sentinel-log-ed25519-v1' } : {}),
  });

  events = await appendRunEvent(
    events,
    'LOG_COMMITTED',
    {
      leafIndex,
      leafHash,
      rootHash: tree.rootHash,
      treeSize: tree.treeSize,
      checkpointHash: checkpoint.checkpointHash,
    },
    createdAt
  );

  // Record zero-PII defect fingerprints for /v1/patterns.
  const carrierName =
    typeof payload.issuer_name === 'string'
      ? payload.issuer_name
      : typeof payload.carrier_name === 'string'
        ? payload.carrier_name
        : undefined;
  for (const f of evaluation.findings) {
    const fp = await buildDefectFingerprint({
      carrierName,
      packId,
      ruleId: f.ruleId,
      clause: f.clause,
      severity: f.severity,
      timestamp: createdAt,
    });
    sessionFingerprints.push(fp);
  }

  const slaClocks = extractSlaClocksFromRun(runId, packId, payload);
  const stored: StoredRun = {
    id: runId,
    shareToken,
    tenantId,
    packId,
    createdAt,
    asOfDate,
    mode: requestedMode,
    accessMode,
    verdict: evaluation.verdict,
    voidable: evaluation.voidable,
    currency: evaluation.currency,
    totalExposure: evaluation.totalExposure,
    policyIrHash: evaluation.policyIrHash,
    evaluation,
    redactedPayload,
    carrierId: carrierName,
    disputeDraft,
    counterVerify,
    events,
    leafPayload,
    leafIndex,
    leafHash,
    proof,
    checkpoint,
    slaClocks,
    unlocked: accessMode === 'paid-verified',
    ...(unlockToken ? { unlockToken } : {}),
  };

  runsById.set(runId, stored);
  runIdByShareToken.set(shareToken, runId);

  // Write-through L2 persistence across Cloudflare isolates (awaited with bounded timeout).
  const invoiceNumber =
    typeof redactedPayload.invoice_number === 'string'
      ? redactedPayload.invoice_number
      : typeof redactedPayload.invoiceNumber === 'string'
        ? redactedPayload.invoiceNumber
        : runId;
  await Promise.allSettled([
    persistClearingRunSnapshot(env, {
      runId,
      shareToken,
      tenantId,
      packId,
      invoiceNumber,
      status: evaluation.verdict === 'PASS' ? 'PASS' : 'FAIL',
      penaltyExposureAed: evaluation.currency === 'AED' ? evaluation.totalExposure : 0,
      cpuMs: evaluation.cpu_ms,
      sha256Manifest: leafHash,
      merkleRoot: checkpoint.rootHash,
      leafPayload,
      storedRun: stored,
      caseSource: params.caseSource,
      createdAt,
    }),
    persistRunEvents(env, {
      runId,
      tenantId,
      policyVersion: packId,
      events,
    }),
    persistTransparencyCheckpoint(env, {
      tenantId,
      treeSize: checkpoint.treeSize,
      merkleRoot: checkpoint.rootHash,
      signatureScheme: checkpoint.signatureScheme,
      signature: checkpoint.signature ?? null,
      publicKeyThumbprint: checkpoint.keyId ?? null,
      checkpointJson: checkpoint as unknown as Record<string, unknown>,
      createdAt: checkpoint.timestamp,
    }),
  ]);

  return stored;
}

function formatRunResponse(
  run: StoredRun,
  mode: 'teaser' | 'full',
  unlockPriceUsd: number
): Record<string, unknown> {
  const base = {
    ok: true,
    run_id: run.id,
    share_token: run.shareToken,
    verify_url: `/verify/${run.id}`,
    share_url: `/r/${run.shareToken}`,
    certificate_url: `/v1/runs/${run.id}/certificate.html`,
    export_url: `/v1/runs/${run.id}/export`,
    pack_id: run.packId,
    tenant_id: run.tenantId,
    as_of_date: run.asOfDate,
    mode,
    access_mode: run.accessMode,
    verdict: run.verdict,
    voidable: run.voidable,
    currency: run.currency,
    total_exposure: run.totalExposure,
    policy_ir_hash: run.policyIrHash,
    leaf_hash: run.leafHash,
    leaf_index: run.leafIndex,
    merkle_proof: run.proof,
    checkpoint: run.checkpoint,
    counter_verify: run.counterVerify,
    cpu_ms: run.evaluation.cpu_ms,
    disclaimer: CLEARING_DISCLAIMER,
  };

  if (mode === 'teaser') {
    const teaser = buildTeaserDefectView(
      run.evaluation.findings,
      unlockPriceUsd,
      run.totalExposure
    );
    return {
      ...base,
      ...teaser,
      dispute_draft: null,
      dispute_draft_locked: true,
      rebuttals: run.evaluation.findings.length > 0
        ? buildRebuttalMatrix([run.evaluation.findings[0]])
        : buildRebuttalMatrix([]),
    };
  }

  return {
    ...base,
    total_unenforceable_usd: run.currency === 'USD' ? run.totalExposure : 0,
    unlock_price_usd: unlockPriceUsd,
    findings: run.evaluation.findings,
    advisories: run.evaluation.advisories,
    rule_trace: run.evaluation.ruleTrace,
    artifacts: run.evaluation.artifacts,
    rebuttals: buildRebuttalMatrix(run.evaluation.findings),
    dispute_draft: run.disputeDraft,
    dispute_draft_locked: false,
    events_count: run.events.length,
    head_event_hash: run.events[run.events.length - 1]?.eventHash ?? null,
  };
}

function checkUnlockAuthorization(c: ClearingContext, body: Record<string, unknown>): { unlocked: boolean; token?: string; runId?: string } {
  const headerToken = c.req.header('x-unlock-token')?.trim() ?? c.req.header('X-Unlock-Token')?.trim();
  const bodyToken = typeof body.unlock_token === 'string' ? body.unlock_token.trim() : undefined;
  const candidateToken = headerToken || bodyToken;
  if (candidateToken && unlockRunByToken.has(candidateToken)) {
    return { unlocked: true, token: candidateToken, runId: unlockRunByToken.get(candidateToken) };
  }
  const runIdCandidate = typeof body.run_id === 'string' ? body.run_id.trim() : undefined;
  if (runIdCandidate && unlockedByRunId.has(runIdCandidate)) {
    const rec = unlockedByRunId.get(runIdCandidate)!;
    return { unlocked: true, token: rec.unlockToken, runId: runIdCandidate };
  }
  return { unlocked: false };
}

function extractDocumentPayload(body: Record<string, unknown>): Record<string, unknown> {
  if (body.invoice && typeof body.invoice === 'object' && !Array.isArray(body.invoice)) {
    return body.invoice as Record<string, unknown>;
  }
  if (body.document && typeof body.document === 'object' && !Array.isArray(body.document)) {
    return body.document as Record<string, unknown>;
  }
  if (body.packet && typeof body.packet === 'object' && !Array.isArray(body.packet)) {
    return body.packet as Record<string, unknown>;
  }
  return body;
}

async function handleScanOrClear(c: ClearingContext, defaultPackId: PolicyPackId, defaultMode: 'teaser' | 'full') {
  let body: Record<string, unknown>;
  try {
    const parsed = await c.req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const tenantCheck = validateOptionalTenantId(body.tenant_id ?? c.req.query('tenant_id'));
  if (!tenantCheck.ok) {
    return c.json({ ok: false, error: tenantCheck.error }, 400);
  }

  const requestedPackRaw = typeof body.pack_id === 'string' ? body.pack_id.trim() : typeof body.packId === 'string' ? body.packId.trim() : defaultPackId;
  const pack = getPolicyPack(requestedPackRaw);
  if (!pack) {
    return c.json({ ok: false, error: `Unknown policy pack "${requestedPackRaw}"` }, 400);
  }

  const rawMode = (typeof body.mode === 'string' ? body.mode : c.req.query('mode') ?? defaultMode).trim().toLowerCase();
  const mode: 'teaser' | 'full' = rawMode === 'teaser' ? 'teaser' : 'full';
  const unlockPriceUsd = resolveUnlockPriceUsd(c.env, body.tier ?? body.pricing_tier);
  const enforcePaid = isPaidUnlockEnforced(c.env);

  let accessMode: 'teaser' | 'sandbox-open' | 'paid-verified' = 'teaser';
  let unlockToken: string | undefined;

  if (mode === 'full') {
    if (enforcePaid) {
      const auth = checkUnlockAuthorization(c, body);
      if (!auth.unlocked) {
        return c.json(
          {
            ok: false,
            error: 'Full report requires verified unlock payment.',
            mode: 'full',
            access_mode: 'paid-required',
            unlock_price_usd: unlockPriceUsd,
            checkout_endpoint: '/v1/unlock/checkout',
            disclaimer: CLEARING_DISCLAIMER,
          },
          402
        );
      }
      accessMode = 'paid-verified';
      unlockToken = auth.token;
    } else {
      accessMode = 'sandbox-open';
    }
  }

  const payload = extractDocumentPayload(body);
  const rawText = typeof body.rawText === 'string' ? body.rawText : typeof body.raw_text === 'string' ? body.raw_text : undefined;
  const extractedTuples = Array.isArray(body.extracted_tuples) ? (body.extracted_tuples as ExtractedSixTuple[]) : undefined;
  const asOfDate = resolveAsOfDate(body.as_of_date ?? body.asOfDate);

  const run = await commitAndStoreRun({
    env: c.env,
    packId: pack.id,
    payload,
    rawText,
    extractedTuples,
    tenantId: tenantCheck.tenantId,
    asOfDate,
    requestedMode: mode,
    accessMode,
    unlockToken,
    counterVerifyThresholdUsd:
      typeof body.counter_verify_threshold_usd === 'number'
        ? body.counter_verify_threshold_usd
        : undefined,
  });

  return c.json(formatRunResponse(run, mode, unlockPriceUsd), 200);
}

async function buildSyntheticGoldenFingerprints(): Promise<DefectFingerprint[]> {
  const samples = [
    { carrierName: 'Synthetic Carrier Alpha', packId: 'fmc541', ruleId: 'FMC-541.6(e)(1)', clause: '46 CFR § 541.6(e)(1)', severity: 'VOIDABLE', timestamp: '2026-12-01T00:00:00.000Z' },
    { carrierName: 'Synthetic Carrier Alpha', packId: 'fmc541', ruleId: 'FMC-541.6(e)(1)', clause: '46 CFR § 541.6(e)(1)', severity: 'VOIDABLE', timestamp: '2026-12-05T00:00:00.000Z' },
    { carrierName: 'Synthetic Carrier Alpha', packId: 'fmc541', ruleId: 'FMC-541.6(d)', clause: '46 CFR § 541.6(d)', severity: 'VOIDABLE', timestamp: '2026-12-08T00:00:00.000Z' },
    { carrierName: 'Synthetic Carrier Beta', packId: 'fmc541', ruleId: 'FMC-541.6(b)(1)', clause: '46 CFR § 541.6(b)(1)', severity: 'VOIDABLE', timestamp: '2026-12-10T00:00:00.000Z' },
    { carrierName: 'Synthetic Carrier Beta', packId: 'fmc541', ruleId: 'FMC-541.7(a)', clause: '46 CFR § 541.7(a)', severity: 'HIGH', timestamp: '2026-12-12T00:00:00.000Z' },
  ];
  const out: DefectFingerprint[] = [];
  for (const s of samples) {
    out.push(await buildDefectFingerprint(s));
  }
  return out;
}

function buildOpenApiSpec(baseUrl?: string) {
  const serverUrl = baseUrl?.trim() || 'https://sentinel-gateway.workers.dev';
  const jsonOk = {
    '200': {
      description: 'Successful response',
      content: { 'application/json': { schema: { type: 'object' } } },
    },
  };
  return {
    openapi: '3.1.0',
    info: {
      title: 'Sentinel Gateway API',
      version: 'v3.0.1',
      description: CLEARING_DISCLAIMER,
    },
    servers: [{ url: serverUrl }],
    paths: {
      '/health': { get: { summary: 'Gateway health check', responses: jsonOk } },
      '/v1/validate': { post: { summary: 'Deterministic PINT AE / UCP 600 validation', responses: jsonOk } },
      '/api/v1/precheck': { post: { summary: 'PINT AE precheck alias', responses: jsonOk } },
      '/v1/extract': { post: { summary: 'Zero-LLM fast-path + multimodal Gemini extraction with 6-tuple grounding, dedupe cache & optional SSE', responses: jsonOk } },
      '/v1/bundles/audit': { post: { summary: 'Multi-document bundle cross-check & reconciliation (1-5 documents)', responses: jsonOk } },
      '/v1/cases': {
        get: { summary: 'List saved recovery cases with separate USD/AED rollups', responses: jsonOk },
        post: { summary: 'Save a new recovery case to compliance_passports', responses: jsonOk },
      },
      '/v1/cases/{id}': { get: { summary: 'Cross-isolate case detail with linked run_events & approvals', responses: jsonOk } },
      '/v1/cases/{id}/status': { patch: { summary: 'Transition case workflow status with webhook notification', responses: jsonOk } },
      '/v1/cases/{id}/dispute-packet': { post: { summary: 'Generate 0-LLM dispute dossier (JSON, HTML, or RFC 5322 .eml with X-Unsent: 1)', responses: jsonOk } },
      '/v1/cases/{id}/deadline.ics': { get: { summary: 'RFC 5545 VCALENDAR reminder for § 541.8 dispute deadline', responses: jsonOk } },
      '/v1/ingest/inbound': { post: { summary: 'HMAC-SHA256 or tenant API key signed inbound auto-audit pipeline', responses: jsonOk } },
      '/v1/approvals': { get: { summary: 'List HITL human approvals', responses: jsonOk } },
      '/v1/approvals/{id}/decide': { post: { summary: 'Approve or reject a PENDING HITL review', responses: jsonOk } },
      '/v1/scan/fmc541': { post: { summary: 'FMC 46 CFR Part 541 invoice scan (teaser or full)', responses: jsonOk } },
      '/v1/clear': { post: { summary: 'Unified trade clearing evaluation', responses: jsonOk } },
      '/v1/clear/auto': { post: { summary: 'Auto-clearing evaluation with counter-verification & Merkle proof', responses: jsonOk } },
      '/v1/unlock/checkout': { post: { summary: 'Create Stripe Checkout session or sandbox preview', responses: jsonOk } },
      '/v1/webhooks/stripe': { post: { summary: 'Stripe HMAC-SHA256 webhook for idempotent unlocks', responses: jsonOk } },
      '/v1/leads/contingency': { post: { summary: 'Submit contingency recovery lead', responses: jsonOk } },
      '/v1/ingest/email': { post: { summary: 'HMAC-verified inbound email invoice ingest with dedupe', responses: jsonOk } },
      '/v1/batch': { post: { summary: 'Batch deterministic policy evaluation (up to 50 documents)', responses: jsonOk } },
      '/v1/patterns': { get: { summary: 'Zero-PII carrier defect pattern matrix', responses: jsonOk } },
      '/v1/packs': { get: { summary: 'List policy packs and canonical RFC 8785 IR snapshots', responses: jsonOk } },
      '/v1/packs/compile': { post: { summary: 'Compile selected policy packs into canonical IR bundleHash', responses: jsonOk } },
      '/v1/runs/{id}/replay': { post: { summary: 'Zero-LLM-cost Shadow Policy Diff replay', responses: jsonOk } },
      '/v1/runs/{id}/certificate.html': {
        get: {
          summary: 'Standalone zero-internet self-verifying offline HTML5 Evidence Certificate',
          responses: { '200': { description: 'HTML Evidence Certificate', content: { 'text/html': { schema: { type: 'string' } } } } },
        },
      },
      '/v1/runs/{id}/export': { get: { summary: 'Full JSON evidence bundle export', responses: jsonOk } },
      '/v1/proofs/verify': { post: { summary: 'Verify RFC 6962 Merkle Inclusion Proof', responses: jsonOk } },
      '/verify/{id}': { get: { summary: 'Redacted shareable proof view by run ID', responses: jsonOk } },
      '/r/{token}': { get: { summary: 'Redacted shareable proof view by short token', responses: jsonOk } },
      '/v1/transparency/checkpoint': { get: { summary: 'Current RFC 6962 transparency log checkpoint', responses: jsonOk } },
      '/v1/transparency/verify-consistency': { post: { summary: 'Verify RFC 6962 append-only consistency proof', responses: jsonOk } },
      '/v1/sla/alerts': { get: { summary: 'Live statutory & operational SLA urgency buckets', responses: jsonOk } },
      '/v1/audit': { get: { summary: 'Paginated zero-PII run ledger with UUID tenant scoping', responses: jsonOk } },
      '/v1/openapi.json': { get: { summary: 'OpenAPI 3.1.0 specification', responses: jsonOk } },
      '/v1/agent/run': { post: { summary: 'Bounded autonomous neuro-symbolic agent execution', responses: jsonOk } },
      '/v1/agent/runs/{id}/resume': { post: { summary: 'Resume paused agent task with missing evidence', responses: jsonOk } },
      '/v1/agent/runs/{id}': { get: { summary: 'Fetch agent task state', responses: jsonOk } },
      '/mcp': { post: { summary: 'Stateless MCP 2026-07-28 JSON-RPC endpoint', responses: jsonOk } },
      '/.well-known/agent-card.json': { get: { summary: 'A2A v1.0 Agent Card', responses: jsonOk } },
      '/a2a': { post: { summary: 'A2A v1.0 JSON-RPC endpoint', responses: jsonOk } },
    },
  };
}

const PROOF_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none';";

const PROOF_FOOTER_DISCLAIMER =
  'Automated Invoice Verification, Cryptographic Archiving & Factual Draft Generation — Not Legal Advice, Not a Bank, Not a Customs Broker, Not an FTA-Accredited ASP.';

function formatMoneyAmount(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function resolveProofBanner(run: StoredRun): { label: string; sub: string; tone: 'pass' | 'fail' | 'hold' } {
  const upperVerdict = String(run.verdict ?? '').toUpperCase();
  if (upperVerdict === 'PASS' && !run.voidable) {
    return {
      label: 'STATUTORY PROOF VERIFIED',
      sub: 'Deterministic rule evaluation completed with zero voidable defects against the sealed policy IR.',
      tone: 'pass',
    };
  }
  if (upperVerdict === 'FAIL' || upperVerdict === 'VOIDABLE' || run.voidable) {
    return {
      label: 'DEFECTS DETECTED — DISPUTE PROOF READY',
      sub: `${run.evaluation.findings.length} statutory defect finding(s) recorded and anchored to the RFC 6962 transparency log.`,
      tone: 'fail',
    };
  }
  return {
    label: 'HOLD — REVIEW REQUIRED',
    sub: 'Automated evaluation requires manual counterparty or compliance officer verification before clearing.',
    tone: 'hold',
  };
}

function renderShareableProofHtml(run: StoredRun): string {
  const banner = resolveProofBanner(run);
  const safeTitle = escapeHtml(`Sentinel Proof — ${run.id}`);
  const safeRunId = escapeHtml(run.id);
  const safePack = escapeHtml(run.packId.toUpperCase());
  const safeVerdict = escapeHtml(String(run.verdict));
  const safeCurrency = escapeHtml(run.currency || 'USD');
  const safeAmount = escapeHtml(formatMoneyAmount(run.totalExposure));
  const safeTreeSize = escapeHtml(String(run.checkpoint.treeSize));
  const safeLeafIndex = escapeHtml(String(run.leafIndex));
  const safePolicyHash = escapeHtml(run.policyIrHash);
  const safeRootHash = escapeHtml(run.checkpoint.rootHash);
  const safeLeafHash = escapeHtml(run.leafHash);
  const safeSigScheme = escapeHtml(run.checkpoint.signatureScheme || 'unsigned-checkpoint-sha256');
  const safeAsOf = escapeHtml(run.asOfDate);
  const safeCreatedAt = escapeHtml(run.createdAt);
  const safeDisclaimer = escapeHtml(PROOF_FOOTER_DISCLAIMER);
  const safeRedactedJson = escapeHtml(JSON.stringify(run.redactedPayload, null, 2));

  const findingsList = Array.isArray(run.evaluation.findings) ? run.evaluation.findings : [];
  const advisoriesList = Array.isArray(run.evaluation.advisories) ? run.evaluation.advisories : [];

  const findingsHtml = findingsList.length > 0
    ? findingsList.map((f) => {
        const rec = f as unknown as Record<string, unknown>;
        const ruleId = escapeHtml(redactTextPii(String(rec.ruleId ?? 'RULE')));
        const clause = escapeHtml(redactTextPii(String(rec.clause ?? '—')));
        const sevRaw = String(rec.severity ?? 'INFO').toUpperCase();
        const sevClass = sevRaw === 'VOIDABLE' || sevRaw === 'CRITICAL' || sevRaw === 'HIGH'
          ? 'chip-fail'
          : sevRaw === 'ADVISORY'
            ? 'chip-hold'
            : 'chip-muted';
        const severity = escapeHtml(sevRaw);
        const message = escapeHtml(redactTextPii(String(rec.message ?? rec.description ?? rec.title ?? '')));
        return `<li class="finding-item">
          <div class="finding-head">
            <span class="mono finding-rule" dir="ltr">${ruleId}</span>
            <span class="chip ${sevClass}">${severity}</span>
          </div>
          <div class="finding-clause mono" dir="ltr">${clause}</div>
          ${message ? `<p class="finding-msg">${message}</p>` : ''}
        </li>`;
      }).join('\n')
    : `<li class="empty-row">No voidable or blocking statutory defects recorded for this run.</li>`;

  const advisoriesHtml = advisoriesList.length > 0
    ? `<div class="sub-block">
        <div class="sub-label">Non-Voidable Advisories</div>
        <ul class="finding-list">
          ${advisoriesList.map((a) => {
            const rec = a as unknown as Record<string, unknown>;
            const ruleId = escapeHtml(redactTextPii(String(rec.ruleId ?? 'ADVISORY')));
            const clause = escapeHtml(redactTextPii(String(rec.clause ?? '—')));
            const message = escapeHtml(redactTextPii(String(rec.message ?? rec.description ?? rec.title ?? '')));
            return `<li class="finding-item">
              <div class="finding-head">
                <span class="mono finding-rule" dir="ltr">${ruleId}</span>
                <span class="chip chip-hold">ADVISORY</span>
              </div>
              <div class="finding-clause mono" dir="ltr">${clause}</div>
              ${message ? `<p class="finding-msg">${message}</p>` : ''}
            </li>`;
          }).join('\n')}
        </ul>
      </div>`
    : '';

  const evaluatedClocks = run.slaClocks.length > 0
    ? evaluateSlaClocks(run.slaClocks, run.asOfDate).clocks
    : [];
  const clocksHtml = evaluatedClocks.length > 0
    ? evaluatedClocks.map((clock) => {
        const label = escapeHtml(redactTextPii(clock.label));
        const authority = escapeHtml(redactTextPii(clock.authority));
        const deadline = escapeHtml(clock.dueDate);
        const urgency = clock.urgency;
        const chipClass = urgency === 'OVERDUE'
          ? 'chip-fail'
          : urgency === 'CRITICAL_48H' || urgency === 'WARNING_7D'
            ? 'chip-hold'
            : 'chip-pass';
        const daysLabel = clock.daysRemaining < 0
          ? `${Math.abs(clock.daysRemaining)}d overdue`
          : `${clock.daysRemaining}d remaining`;
        return `<div class="clock-row">
          <div class="clock-main">
            <span class="clock-name">${label}</span>
            <span class="mono clock-meta" dir="ltr">${authority} · Due ${deadline} · ${escapeHtml(daysLabel)}</span>
          </div>
          <span class="chip ${chipClass}">${escapeHtml(urgency)}</span>
        </div>`;
      }).join('\n')
    : `<div class="empty-row">No statutory deadline clocks attached to this evaluation packet (as of ${safeAsOf}).</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${PROOF_PAGE_CSP}">
<title>${safeTitle}</title>
<style>
  :root {
    --canvas: #0B0D11;
    --surface: #12151C;
    --elevated: #171B24;
    --hairline: rgba(255,255,255,0.08);
    --hairline-strong: rgba(255,255,255,0.16);
    --ink: #F4F5F7;
    --muted: #A6AEBC;
    --emerald: #10B981;
    --emerald-bg: rgba(16,185,129,0.12);
    --emerald-border: rgba(16,185,129,0.32);
    --amber: #F59E0B;
    --amber-bg: rgba(245,158,11,0.12);
    --amber-border: rgba(245,158,11,0.32);
    --crimson: #EF4444;
    --crimson-bg: rgba(239,68,68,0.12);
    --crimson-border: rgba(239,68,68,0.32);
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --canvas: #F5F6F8;
      --surface: #FFFFFF;
      --elevated: #F1F5F9;
      --hairline: rgba(15,23,42,0.10);
      --hairline-strong: rgba(15,23,42,0.20);
      --ink: #0F172A;
      --muted: #475569;
      --emerald: #047857;
      --emerald-bg: rgba(4,120,87,0.08);
      --emerald-border: rgba(4,120,87,0.28);
      --amber: #B45309;
      --amber-bg: rgba(180,83,9,0.08);
      --amber-border: rgba(180,83,9,0.28);
      --crimson: #B91C1C;
      --crimson-bg: rgba(185,28,28,0.08);
      --crimson-border: rgba(185,28,28,0.28);
    }
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    max-width: 100%;
    overflow-x: hidden;
    background: var(--canvas);
    color: var(--ink);
    font-family: var(--sans);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .shell {
    max-width: 880px;
    margin: 0 auto;
    padding: 28px 16px 40px;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 18px;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .brand-mark {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    color: var(--ink);
  }
  .brand-name {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--ink);
  }
  .version-pill {
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 500;
    color: var(--muted);
    background: var(--surface);
    border: 1px solid var(--hairline-strong);
    border-radius: 999px;
    padding: 2px 8px;
  }
  .ref-line {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    word-break: break-all;
    overflow-wrap: anywhere;
  }
  .banner {
    border-radius: 8px;
    padding: 18px 20px;
    margin-bottom: 16px;
    border: 1px solid var(--hairline);
    background: var(--surface);
  }
  .banner-pass {
    background: var(--emerald-bg);
    border-color: var(--emerald-border);
  }
  .banner-fail {
    background: var(--crimson-bg);
    border-color: var(--crimson-border);
  }
  .banner-hold {
    background: var(--amber-bg);
    border-color: var(--amber-border);
  }
  .banner-kicker {
    font-family: var(--mono);
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    margin: 0 0 4px;
  }
  .banner-title {
    margin: 0 0 4px;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: 0.01em;
  }
  .banner-pass .banner-title { color: var(--emerald); }
  .banner-fail .banner-title { color: var(--crimson); }
  .banner-hold .banner-title { color: var(--amber); }
  .banner-sub {
    margin: 0;
    font-size: 13px;
    color: var(--ink);
    opacity: 0.9;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 18px 20px;
    margin-bottom: 14px;
    break-inside: avoid;
  }
  .card-title {
    margin: 0 0 12px;
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .metric {
    background: var(--elevated);
    border: 1px solid var(--hairline);
    border-radius: 6px;
    padding: 11px 12px;
    min-width: 0;
  }
  .metric-wide {
    grid-column: 1 / -1;
  }
  .metric-label {
    font-family: var(--mono);
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 4px;
  }
  .metric-value {
    font-size: 16px;
    font-weight: 600;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
    word-break: break-word;
  }
  .mono {
    font-family: var(--mono);
  }
  .hash-grid {
    display: grid;
    grid-template-columns: repeat(1, minmax(0, 1fr));
    gap: 10px;
  }
  .hash-box {
    background: var(--elevated);
    border: 1px solid var(--hairline);
    border-radius: 6px;
    padding: 10px 12px;
    min-width: 0;
  }
  .hash-val {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--ink);
    word-break: break-all;
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  .hash-meta-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 18px;
    margin-top: 10px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    word-break: break-all;
  }
  .finding-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }
  .finding-item {
    background: var(--elevated);
    border: 1px solid var(--hairline);
    border-radius: 6px;
    padding: 11px 12px;
    min-width: 0;
  }
  .finding-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 4px;
  }
  .finding-rule {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink);
    word-break: break-word;
  }
  .finding-clause {
    font-size: 11px;
    color: var(--muted);
    margin-bottom: 4px;
    word-break: break-word;
  }
  .finding-msg {
    margin: 0;
    font-size: 12.5px;
    color: var(--ink);
    opacity: 0.9;
  }
  .chip {
    display: inline-block;
    font-family: var(--mono);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.05em;
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--hairline-strong);
    white-space: nowrap;
  }
  .chip-pass { color: var(--emerald); background: var(--emerald-bg); border-color: var(--emerald-border); }
  .chip-fail { color: var(--crimson); background: var(--crimson-bg); border-color: var(--crimson-border); }
  .chip-hold { color: var(--amber); background: var(--amber-bg); border-color: var(--amber-border); }
  .chip-muted { color: var(--muted); background: var(--surface); }
  .sub-block { margin-top: 14px; }
  .sub-label {
    font-family: var(--mono);
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 8px;
  }
  .clock-list {
    display: grid;
    gap: 8px;
    margin-bottom: 14px;
  }
  .clock-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    background: var(--elevated);
    border: 1px solid var(--hairline);
    border-radius: 6px;
    padding: 10px 12px;
  }
  .clock-main {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .clock-name {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink);
  }
  .clock-meta {
    font-size: 11px;
    color: var(--muted);
    word-break: break-word;
  }
  .empty-row {
    font-size: 12.5px;
    color: var(--muted);
    background: var(--elevated);
    border: 1px solid var(--hairline);
    border-radius: 6px;
    padding: 10px 12px;
  }
  details {
    margin-top: 12px;
    border: 1px solid var(--hairline);
    border-radius: 6px;
    background: var(--elevated);
  }
  summary {
    cursor: pointer;
    padding: 10px 12px;
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--ink);
    user-select: none;
    list-style: none;
  }
  summary::-webkit-details-marker { display: none; }
  summary::before {
    content: '+ ';
    color: var(--muted);
  }
  details[open] summary::before {
    content: '− ';
  }
  details pre {
    margin: 0;
    padding: 12px;
    border-top: 1px solid var(--hairline);
    background: var(--canvas);
    color: var(--ink);
    font-family: var(--mono);
    font-size: 11px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-all;
    overflow-wrap: anywhere;
    overflow-x: auto;
    border-bottom-left-radius: 6px;
    border-bottom-right-radius: 6px;
  }
  footer {
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid var(--hairline);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .disclaimer {
    margin: 0;
    font-size: 11.5px;
    color: var(--muted);
    line-height: 1.55;
  }
  .footer-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
  }
  .proof-cta {
    color: var(--ink);
    text-decoration: none;
    font-family: var(--sans);
    font-size: 12px;
    font-weight: 500;
    border: 1px solid var(--hairline-strong);
    background: var(--surface);
    border-radius: 6px;
    padding: 6px 12px;
    display: inline-block;
  }
  .proof-cta:hover {
    border-color: var(--emerald);
  }
  @media (max-width: 640px) {
    .shell { padding: 18px 12px 32px; }
    .card { padding: 14px; }
    .banner { padding: 14px; }
    .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .metric-value { font-size: 14.5px; }
  }
  @media print {
    :root {
      --canvas: #FFFFFF;
      --surface: #FFFFFF;
      --elevated: #F8FAFC;
      --hairline: #CBD5E1;
      --hairline-strong: #94A3B8;
      --ink: #0F172A;
      --muted: #475569;
      --emerald: #047857;
      --emerald-bg: #ECFDF5;
      --emerald-border: #6EE7B7;
      --amber: #B45309;
      --amber-bg: #FFFBEB;
      --amber-border: #FCD34D;
      --crimson: #B91C1C;
      --crimson-bg: #FEF2F2;
      --crimson-border: #FCA5A5;
    }
    html, body { background: #FFFFFF; color: #0F172A; }
    .shell { max-width: 100%; padding: 0; }
    .proof-cta { display: none; }
    details pre { max-height: none; }
  }
</style>
</head>
<body>
<main class="shell">
  <header class="topbar">
    <div class="brand">
      <svg class="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"></path>
        <path d="M9 12l2 2 4-4"></path>
      </svg>
      <span class="brand-name">Sentinel Gateway</span>
      <span class="version-pill">v3.0</span>
    </div>
    <span class="ref-line" dir="ltr">RUN ${safeRunId}</span>
  </header>

  <section class="banner banner-${banner.tone}" aria-live="polite">
    <p class="banner-kicker">Counterparty Verification Record · Zero-PII</p>
    <h1 class="banner-title">${escapeHtml(banner.label)}</h1>
    <p class="banner-sub">${escapeHtml(banner.sub)}</p>
  </section>

  <section class="card" aria-label="Evaluation Summary">
    <h2 class="card-title">Exposure &amp; Verdict Summary</h2>
    <div class="metrics">
      <div class="metric">
        <div class="metric-label">Amount</div>
        <div class="metric-value">${safeAmount}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Currency</div>
        <div class="metric-value">${safeCurrency}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Policy Pack</div>
        <div class="metric-value mono">${safePack}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Verdict</div>
        <div class="metric-value mono">${safeVerdict}</div>
      </div>
      <div class="metric">
        <div class="metric-label">Tree Size</div>
        <div class="metric-value mono">${safeTreeSize}</div>
      </div>
      <div class="metric">
        <div class="metric-label">As-Of Date</div>
        <div class="metric-value mono">${safeAsOf}</div>
      </div>
      <div class="metric metric-wide">
        <div class="metric-label">Policy IR Hash (RFC 8785 JCS)</div>
        <div class="hash-val" dir="ltr">${safePolicyHash}</div>
      </div>
    </div>
  </section>

  <section class="card" aria-label="Cryptographic Proof">
    <h2 class="card-title">RFC 8785 &amp; Merkle Transparency Proof</h2>
    <div class="hash-grid">
      <div class="hash-box">
        <div class="metric-label">Merkle Root Hash (RFC 6962)</div>
        <div class="hash-val" dir="ltr">${safeRootHash}</div>
      </div>
      <div class="hash-box">
        <div class="metric-label">Leaf Hash (Index ${safeLeafIndex})</div>
        <div class="hash-val" dir="ltr">${safeLeafHash}</div>
      </div>
    </div>
    <div class="hash-meta-row" dir="ltr">
      <span>Scheme: ${safeSigScheme}</span>
      <span>Timestamp: ${safeCreatedAt}</span>
    </div>
  </section>

  <section class="card" aria-label="Citations and Statutory Clocks">
    <h2 class="card-title">Citations &amp; Statutory Clocks</h2>
    <div class="clock-list">
      ${clocksHtml}
    </div>
    <ul class="finding-list">
      ${findingsHtml}
    </ul>
    ${advisoriesHtml}
    <details>
      <summary>Inspect Redacted Payload (Zero-PII)</summary>
      <pre dir="ltr">${safeRedactedJson}</pre>
    </details>
  </section>

  <footer>
    <p class="disclaimer">${safeDisclaimer}</p>
    <div class="footer-row">
      <span dir="ltr">Zero-PII Counterparty Surface · No External Scripts</span>
      <a class="proof-cta" href="/">Audit Your Own Invoice Free</a>
    </div>
  </footer>
</main>
</body>
</html>`;
}

function respondWithShareableProof(c: ClearingContext, run: StoredRun) {
  const format = c.req.query('format')?.toLowerCase();
  const accept = (c.req.header('accept') ?? '').toLowerCase();
  if (format === 'html' || (!format && accept.includes('text/html') && !accept.includes('application/json'))) {
    c.header('Content-Security-Policy', PROOF_PAGE_CSP);
    return c.html(renderShareableProofHtml(run), 200);
  }
  return c.json({
    ok: true,
    run_id: run.id,
    share_token: run.shareToken,
    pack_id: run.packId,
    verdict: run.verdict,
    voidable: run.voidable,
    currency: run.currency,
    total_exposure: run.totalExposure,
    policy_ir_hash: run.policyIrHash,
    leaf_hash: run.leafHash,
    merkle_proof: run.proof,
    checkpoint: run.checkpoint,
    redacted_payload: run.redactedPayload,
    zero_pii_redacted: true,
    disclaimer: CLEARING_DISCLAIMER,
  });
}

/**
 * Creates the Hono sub-router mounting all v2.0.0 Clearing, Proof, Transparency,
 * Batch, Replay, Billing/Unlock, Email Ingest, SLA, Audit, and OpenAPI routes.
 */
export interface ClearingRouterOptions {
  apiKeyStore?: TenantApiKeyStore;
}

export function createClearingRouter(
  options: ClearingRouterOptions = {}
): Hono<{ Bindings: ClearingEnv; Variables: ClearingAppVariables }> {
  const apiKeyStore = options.apiKeyStore ?? new TenantApiKeyStore();
  const router = new Hono<{ Bindings: ClearingEnv; Variables: ClearingAppVariables }>();

  // 1. Scan & Clear endpoints (teaser vs full unlock gating)
  router.post('/v1/scan/fmc541', (c) => handleScanOrClear(c, 'fmc541', 'teaser'));
  router.post('/v1/clear', (c) => handleScanOrClear(c, 'fmc541', 'full'));
  router.post('/v1/clear/auto', (c) => handleScanOrClear(c, 'fmc541', 'full'));

  // 2. Stripe Checkout (real when bound, honest sandbox-preview otherwise)
  router.post('/v1/unlock/checkout', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      const parsed = await c.req.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // Allow empty body defaulting to standard tier.
    }

    const priceUsd = resolveUnlockPriceUsd(c.env, body.tier ?? body.pricing_tier);
    const runId = typeof body.run_id === 'string' && body.run_id.trim() ? body.run_id.trim() : null;
    const tenantCheck = validateOptionalTenantId(body.tenant_id);
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const stripeKey = c.env?.STRIPE_SECRET_KEY?.trim();
    if (!stripeKey) {
      return c.json({
        ok: true,
        configured: false,
        mode: 'sandbox-preview',
        price_usd: priceUsd,
        currency: 'USD',
        run_id: runId,
        checkout_url: null,
        disclaimer: 'Stripe is not configured — sandbox preview only; no real payment was processed.',
      });
    }

    const baseUrl = (c.env?.PUBLIC_BASE_URL?.trim() || 'https://sentinel-gateway.workers.dev').replace(/\/+$/, '');
    const successUrl = typeof body.success_url === 'string' && body.success_url.startsWith('https://')
      ? body.success_url
      : `${baseUrl}/?unlocked=1${runId ? `&run_id=${encodeURIComponent(runId)}` : ''}`;
    const cancelUrl = typeof body.cancel_url === 'string' && body.cancel_url.startsWith('https://')
      ? body.cancel_url
      : `${baseUrl}/?unlocked=0`;

    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('success_url', successUrl);
    form.set('cancel_url', cancelUrl);
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(Math.round(priceUsd * 100)));
    form.set('line_items[0][price_data][product_data][name]', 'Sentinel Gateway Full Clearing Report Unlock');
    form.set('line_items[0][quantity]', '1');
    if (runId) {
      form.set('metadata[run_id]', runId);
      form.set('client_reference_id', runId);
    }
    if (tenantCheck.tenantId) {
      form.set('metadata[tenant_id]', tenantCheck.tenantId);
    }

    try {
      const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        return c.json(
          {
            ok: false,
            configured: true,
            mode: 'stripe-error',
            error: 'Stripe Checkout session creation failed',
            upstream_status: res.status,
          },
          502
        );
      }
      return c.json({
        ok: true,
        configured: true,
        mode: 'stripe-live',
        session_id: json.id ?? null,
        checkout_url: json.url ?? null,
        price_usd: priceUsd,
        currency: 'USD',
        run_id: runId,
      });
    } catch {
      return c.json({ ok: false, configured: true, mode: 'stripe-error', error: 'Stripe Checkout network error' }, 502);
    }
  });

  // 3. Stripe Webhook (Web Crypto HMAC-SHA256, <= 300s tolerance, constant-time compare, idempotent)
  router.post('/v1/webhooks/stripe', async (c) => {
    const webhookSecret = c.env?.STRIPE_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      return c.json({ ok: false, error: 'STRIPE_WEBHOOK_SECRET is not configured' }, 503);
    }

    const sigHeader = c.req.header('stripe-signature') ?? c.req.header('Stripe-Signature');
    if (!sigHeader) {
      return c.json({ ok: false, error: 'Missing Stripe-Signature header' }, 400);
    }

    const parsedSig = parseStripeSignatureHeader(sigHeader);
    if (!parsedSig) {
      return c.json({ ok: false, error: 'Malformed Stripe-Signature header' }, 400);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - parsedSig.timestamp) > STRIPE_TOLERANCE_SECONDS) {
      return c.json({ ok: false, error: 'Stripe webhook timestamp outside 300s tolerance window' }, 400);
    }

    const rawBody = await c.req.text();
    const expectedHex = await hmacSha256Hex(webhookSecret, `${parsedSig.timestamp}.${rawBody}`);
    const sigValid = parsedSig.signatures.some((sig) => constantTimeEqualHex(sig, expectedHex));
    if (!sigValid) {
      return c.json({ ok: false, error: 'Invalid Stripe webhook signature' }, 400);
    }

    let event: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Webhook JSON must be an object' }, 400);
      }
      event = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid webhook JSON body' }, 400);
    }

    const eventId = typeof event.id === 'string' && event.id.trim() ? event.id.trim() : null;
    if (!eventId) {
      return c.json({ ok: false, error: 'Missing Stripe event id' }, 400);
    }

    if (processedStripeEvents.has(eventId)) {
      return c.json({ ok: true, idempotent_replay: true, event_id: eventId, unlocked: true });
    }
    processedStripeEvents.add(eventId);

    const eventType = typeof event.type === 'string' ? event.type : '';
    const dataObj = ((event.data as Record<string, unknown> | undefined)?.object ?? {}) as Record<string, unknown>;
    const metadata = (dataObj.metadata ?? {}) as Record<string, unknown>;
    const runId =
      (typeof metadata.run_id === 'string' && metadata.run_id.trim()) ||
      (typeof dataObj.client_reference_id === 'string' && dataObj.client_reference_id.trim()) ||
      null;
    const sessionId = typeof dataObj.id === 'string' ? dataObj.id : undefined;
    const amountTotal = typeof dataObj.amount_total === 'number' ? dataObj.amount_total / 100 : DEFAULT_UNLOCK_PRICE_USD;

    let unlock: StoredUnlock | null = null;
    if (eventType === 'checkout.session.completed' && runId) {
      unlock = recordVerifiedUnlock({
        runId,
        stripeEventId: eventId,
        stripeSessionId: sessionId,
        amountUsd: amountTotal,
        source: 'stripe-webhook',
      });
    }

    return c.json({
      ok: true,
      idempotent_replay: false,
      event_id: eventId,
      event_type: eventType,
      run_id: runId,
      unlocked: Boolean(unlock),
      ...(unlock ? { unlock_token: unlock.unlockToken } : {}),
    });
  });

  // 4. Contingency recovery leads
  router.post('/v1/leads/contingency', async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const email = body.email;
    const company = typeof body.company === 'string' ? body.company.trim() : '';
    const exposureUsd = Number(body.exposure_usd ?? body.exposureUsd ?? NaN);
    const tenantCheck = validateOptionalTenantId(body.tenant_id);

    if (!tenantCheck.ok) return c.json({ ok: false, error: tenantCheck.error }, 400);
    if (!isValidEmail(email)) return c.json({ ok: false, error: 'A valid email address is required' }, 400);
    if (!company || company.length > 200) return c.json({ ok: false, error: 'Company name is required' }, 400);
    if (!Number.isFinite(exposureUsd) || exposureUsd < 0) {
      return c.json({ ok: false, error: 'exposure_usd must be a non-negative finite number' }, 400);
    }

    const leadId = `lead_${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    const notes = typeof body.notes === 'string' ? redactTextPii(body.notes.slice(0, 1000)) : undefined;

    const storageLeadId = await toStorageUuid(leadId);
    const persistResult = await tryPersistSupabaseRow(c.env, 'recovery_leads', {
      id: storageLeadId,
      ...(tenantCheck.tenantId ? { tenant_id: tenantCheck.tenantId } : {}),
      email: email.trim().toLowerCase(),
      company,
      corridor: 'fmc541',
      estimated_exposure_usd: Math.round(exposureUsd * 100) / 100,
      source: 'web',
      metadata: {
        lead_id: leadId,
        ...(notes ? { notes } : {}),
      },
      created_at: createdAt,
    });

    const lead: StoredLead = {
      id: leadId,
      tenantId: tenantCheck.tenantId,
      email: email.trim().toLowerCase(),
      company,
      exposureUsd: Math.round(exposureUsd * 100) / 100,
      notes,
      createdAt,
      persisted: persistResult.persisted,
    };
    leadsStore.push(lead);

    return c.json(
      {
        ok: true,
        lead_id: leadId,
        status: 'received',
        persisted: persistResult.persisted,
        table: 'recovery_leads',
        ...(persistResult.reason ? { reason: persistResult.reason } : {}),
        ...(persistResult.http_status !== undefined ? { http_status: persistResult.http_status } : {}),
        disclaimer: CLEARING_DISCLAIMER,
      },
      201
    );
  });

  // 5. Inbound Email Ingest (HMAC check + message_id dedupe + FMC 541 scan + auto-reply draft)
  router.post('/v1/ingest/email', async (c) => {
    const ingestSecret = c.env?.INGEST_WEBHOOK_SECRET?.trim();
    if (!ingestSecret) {
      return c.json({ ok: false, error: 'INGEST_WEBHOOK_SECRET is not configured' }, 503);
    }

    const rawBody = await c.req.text();
    const sigHeader = (
      c.req.header('x-ingest-signature') ??
      c.req.header('x-sentinel-signature') ??
      ''
    ).trim();
    if (!sigHeader) {
      return c.json({ ok: false, error: 'Missing email ingest HMAC signature header' }, 401);
    }
    const providedHex = sigHeader.replace(/^sha256=/i, '').toLowerCase();
    const expectedHex = await hmacSha256Hex(ingestSecret, rawBody);
    if (!constantTimeEqualHex(providedHex, expectedHex)) {
      return c.json({ ok: false, error: 'Invalid email ingest HMAC signature' }, 401);
    }

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'JSON body must be an object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const messageId = typeof body.message_id === 'string' && body.message_id.trim() ? body.message_id.trim() : null;
    if (!messageId) {
      return c.json({ ok: false, error: 'message_id is required for idempotent email ingestion' }, 400);
    }

    const tenantCheck = validateOptionalTenantId(body.tenant_id);
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const prior = processedEmailMessages.get(messageId);
    if (prior) {
      return c.json({
        ok: true,
        deduplicated: true,
        message_id: messageId,
        run_id: prior.runId,
        received_at: prior.receivedAt,
      });
    }

    const invoicePayload = extractDocumentPayload(body);
    const rawText = typeof body.text === 'string' ? body.text : typeof body.rawText === 'string' ? body.rawText : undefined;
    const asOfDate = resolveAsOfDate(body.as_of_date ?? body.asOfDate);

    const run = await commitAndStoreRun({
      env: c.env,
      packId: 'fmc541',
      payload: invoicePayload,
      rawText,
      tenantId: tenantCheck.tenantId,
      asOfDate,
      requestedMode: 'full',
      accessMode: isPaidUnlockEnforced(c.env) ? 'teaser' : 'sandbox-open',
    });

    processedEmailMessages.set(messageId, { runId: run.id, receivedAt: run.createdAt });

    const replySubject =
      typeof body.subject === 'string' && body.subject.trim()
        ? `Re: ${body.subject.trim()} — Sentinel FMC 541 Scan`
        : `Sentinel FMC 541 Scan Result (${run.id})`;

    return c.json({
      ok: true,
      deduplicated: false,
      message_id: messageId,
      run_id: run.id,
      verdict: run.verdict,
      voidable: run.voidable,
      total_exposure: run.totalExposure,
      findings_count: run.evaluation.findings.length,
      auto_reply_draft: {
        disclaimer: FMC541_DRAFT_DISCLAIMER,
        subject: replySubject,
        to: typeof body.from === 'string' ? redactTextPii(body.from) : '[SENDER]',
        body: run.disputeDraft
          ? `Automated pre-check flagged ${run.evaluation.findings.length} potential 46 CFR Part 541 defect(s) totaling USD ${run.totalExposure.toFixed(2)}. Proof certificate: /v1/runs/${run.id}/certificate.html. ${FMC541_DRAFT_DISCLAIMER}`
          : `Automated pre-check completed with verdict ${run.verdict}. Proof certificate: /v1/runs/${run.id}/certificate.html.`,
      },
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 6. Batch deterministic evaluation (max 50 documents)
  router.post('/v1/batch', async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const tenantCheck = validateOptionalTenantId(body.tenant_id);
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const docs = body.documents;
    if (!Array.isArray(docs) || docs.length === 0) {
      return c.json({ ok: false, error: 'documents must be a non-empty array' }, 400);
    }
    if (docs.length > MAX_BATCH_DOCS) {
      return c.json(
        {
          ok: false,
          error: `Batch exceeds maximum allowed size of ${MAX_BATCH_DOCS} documents (received ${docs.length})`,
          max_batch_size: MAX_BATCH_DOCS,
        },
        400
      );
    }

    const defaultPackRaw = typeof body.pack_id === 'string' ? body.pack_id : typeof body.packId === 'string' ? body.packId : 'fmc541';
    const defaultPack = getPolicyPack(defaultPackRaw);
    if (!defaultPack) {
      return c.json({ ok: false, error: `Unknown policy pack "${defaultPackRaw}"` }, 400);
    }

    const asOfDate = resolveAsOfDate(body.as_of_date ?? body.asOfDate);
    const startMs = performance.now();

    let passed = 0;
    let failed = 0;
    let advisory = 0;
    let voidableCount = 0;
    const currencyTotals: Record<string, number> = {};
    const packBreakdown: Record<string, number> = {};

    const results: Array<Record<string, unknown>> = [];

    for (let i = 0; i < docs.length; i++) {
      const item = docs[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        results.push({ index: i, ok: false, error: 'Document item must be an object' });
        failed++;
        continue;
      }
      const itemRec = item as Record<string, unknown>;
      const itemPackId =
        typeof itemRec.pack_id === 'string'
          ? itemRec.pack_id
          : typeof itemRec.packId === 'string'
            ? itemRec.packId
            : defaultPack.id;
      const pack = getPolicyPack(itemPackId);
      if (!pack) {
        results.push({ index: i, ok: false, error: `Unknown pack "${itemPackId}"` });
        failed++;
        continue;
      }
      const docPayload = extractDocumentPayload(itemRec);
      const evalRes = await evaluatePolicyPack(pack, docPayload, {
        asOfDate,
        ...(tenantCheck.tenantId ? { tenantId: tenantCheck.tenantId } : {}),
      });

      packBreakdown[pack.id] = (packBreakdown[pack.id] ?? 0) + 1;
      if (evalRes.verdict === 'PASS') passed++;
      else if (evalRes.verdict === 'ADVISORY') advisory++;
      else failed++;
      if (evalRes.voidable) voidableCount++;

      currencyTotals[evalRes.currency] =
        Math.round(((currencyTotals[evalRes.currency] ?? 0) + evalRes.totalExposure) * 100) / 100;

      results.push({
        index: i,
        ok: true,
        pack_id: pack.id,
        verdict: evalRes.verdict,
        voidable: evalRes.voidable,
        currency: evalRes.currency,
        total_exposure: evalRes.totalExposure,
        findings_count: evalRes.findings.length,
        findings: evalRes.findings,
        policy_ir_hash: evalRes.policyIrHash,
        cpu_ms: evalRes.cpu_ms,
      });
    }

    return c.json({
      ok: true,
      as_of_date: asOfDate,
      summary: {
        total: docs.length,
        passed,
        failed,
        advisory,
        voidable_count: voidableCount,
        currency_totals: currencyTotals,
        pack_breakdown: packBreakdown,
        cpu_ms: Number((performance.now() - startMs).toFixed(3)),
      },
      results,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 7. Zero-PII carrier defect pattern matrix (honest scope tagging)
  router.get('/v1/patterns', async (c) => {
    const tenantCheck = validateOptionalTenantId(c.req.query('tenant_id'));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    let scope: PatternScope = 'Synthetic Golden Corpus';
    let fingerprints: DefectFingerprint[] = [];

    if (sessionFingerprints.length > 0) {
      scope = 'current-session';
      fingerprints = [...sessionFingerprints];
    } else {
      scope = 'Synthetic Golden Corpus';
      fingerprints = await buildSyntheticGoldenFingerprints();
    }

    const aggregation = aggregateCarrierPatterns(fingerprints, scope);
    return c.json({
      ok: true,
      ...aggregation,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 8. Policy packs listing & RFC 8785 IR compilation
  router.get('/v1/packs', async (c) => {
    const allPacks = Object.values(POLICY_PACK_REGISTRY) as PolicyPack<any>[];
    const compiled = await compilePolicyIrBundle(allPacks);
    return c.json({
      ok: true,
      packs: listPolicyPackMetadata(),
      bundleHash: compiled.bundleHash,
      snapshots: compiled.snapshots,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  router.post('/v1/packs/compile', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      const parsed = await c.req.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // Allow empty body -> compile all registered packs.
    }

    const requestedIds = Array.isArray(body.packIds ?? body.pack_ids)
      ? ((body.packIds ?? body.pack_ids) as unknown[])
      : Object.keys(POLICY_PACK_REGISTRY);

    const packs: PolicyPack<any>[] = [];
    for (const id of requestedIds) {
      if (typeof id !== 'string') {
        return c.json({ ok: false, error: 'packIds must contain strings' }, 400);
      }
      const p = getPolicyPack(id);
      if (!p) {
        return c.json({ ok: false, error: `Unknown policy pack "${id}"` }, 400);
      }
      packs.push(p);
    }

    if (packs.length === 0) {
      return c.json({ ok: false, error: 'At least one policy pack is required' }, 400);
    }

    const compiled = await compilePolicyIrBundle(packs);
    return c.json({
      ok: true,
      bundleHash: compiled.bundleHash,
      snapshots: compiled.snapshots.map((s) => s),
      packCount: compiled.snapshots.length,
    });
  });

  // 9. Zero-LLM-cost Shadow Policy Diff Replay
  router.post('/v1/runs/:id/replay', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Run "${id}" not found` }, 404);
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await c.req.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // Empty body replays against current pack & default asOfDate.
    }

    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c, body));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const run = await loadRunById(c.env, id);
    if (!run) {
      return c.json({ ok: false, error: `Run "${id}" not found` }, 404);
    }
    if (tenantCheck.tenantId && run.tenantId && tenantCheck.tenantId !== run.tenantId) {
      return c.json({ ok: false, error: 'Run not found for specified tenant_id' }, 404);
    }

    const targetPackId =
      typeof body.target_pack_id === 'string'
        ? body.target_pack_id
        : typeof body.packId === 'string'
          ? body.packId
          : run.packId;
    const targetPack = getPolicyPack(targetPackId);
    if (!targetPack) {
      return c.json({ ok: false, error: `Unknown target pack "${targetPackId}"` }, 400);
    }

    const replayAsOf = resolveAsOfDate(body.as_of_date ?? body.asOfDate ?? run.asOfDate);

    try {
      const diff = await replayRunAgainstPolicy(
        run.events,
        run.evaluation,
        (capturedPayload) => {
          const override =
            body.payload_override && typeof body.payload_override === 'object' && !Array.isArray(body.payload_override)
              ? { ...(capturedPayload as Record<string, unknown>), ...(body.payload_override as Record<string, unknown>) }
              : capturedPayload;
          return evaluatePolicyPack(targetPack, override, {
            asOfDate: replayAsOf,
            ...(run.tenantId ? { tenantId: run.tenantId } : {}),
          });
        }
      );
      return c.json({
        ok: true,
        run_id: run.id,
        replay_as_of_date: replayAsOf,
        target_pack_id: targetPack.id,
        diff,
      });
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Replay failed',
        },
        409
      );
    }
  });

  // 10. Standalone self-verifying offline HTML5 Evidence Certificate
  router.get('/v1/runs/:id/certificate.html', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Run "${id}" not found` }, 404);
    }

    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const run = await loadRunById(c.env, id);
    if (!run) {
      return c.json({ ok: false, error: `Run "${id}" not found` }, 404);
    }
    if (tenantCheck.tenantId && run.tenantId && tenantCheck.tenantId !== run.tenantId) {
      return c.json({ ok: false, error: 'Run not found for specified tenant_id' }, 404);
    }

    const html = generateOfflineCertificateHtml({
      runId: run.id,
      title: `Sentinel Gateway ${run.packId.toUpperCase()} Clearing Certificate`,
      redactedPayload: run.redactedPayload,
      leafHash: run.leafHash,
      proof: run.proof,
      checkpoint: run.checkpoint,
      verdict: run.verdict,
      policyIrHash: run.policyIrHash,
      disclaimer: CLEARING_DISCLAIMER,
    });

    c.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none';"
    );
    return c.html(html, 200);
  });

  // 11. Full JSON evidence export
  router.get('/v1/runs/:id/export', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Run "${id}" not found` }, 404);
    }

    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const run = await loadRunById(c.env, id);
    if (!run) {
      return c.json({ ok: false, error: `Run "${id}" not found` }, 404);
    }
    if (tenantCheck.tenantId && run.tenantId && tenantCheck.tenantId !== run.tenantId) {
      return c.json({ ok: false, error: 'Run not found for specified tenant_id' }, 404);
    }

    const chainStatus = await verifyEventChain(run.events);
    return c.json({
      ok: true,
      schema: 'sentinel-evidence-export/v2',
      run_id: run.id,
      pack_id: run.packId,
      tenant_id: run.tenantId,
      created_at: run.createdAt,
      as_of_date: run.asOfDate,
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      total_exposure: run.totalExposure,
      policy_ir_hash: run.policyIrHash,
      redacted_payload: run.redactedPayload,
      findings: run.evaluation.findings,
      advisories: run.evaluation.advisories,
      rule_trace: run.evaluation.ruleTrace,
      dispute_draft: run.disputeDraft,
      counter_verify: run.counterVerify,
      leaf_payload: run.leafPayload,
      leaf_hash: run.leafHash,
      merkle_proof: run.proof,
      checkpoint: run.checkpoint,
      event_chain_verified: chainStatus.valid,
      events: run.events,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 12. Verify RFC 6962 Merkle Inclusion Proof
  router.post('/v1/proofs/verify', async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const leafPayload = body.leaf_payload ?? body.leafPayload;
    const proof = (body.proof ?? body.merkle_proof) as InclusionProof | undefined;
    if (leafPayload === undefined || !proof) {
      return c.json({ ok: false, error: 'Both leaf_payload and proof are required' }, 400);
    }

    const proofValid = await verifyInclusionProof(leafPayload, proof);
    let checkpointValid: boolean | null = null;
    let checkpointReason: string | null = null;

    if (body.checkpoint && typeof body.checkpoint === 'object') {
      const cpRes = await verifyCheckpoint(
        body.checkpoint as MerkleCheckpoint,
        body.publicKeyJwk as JsonWebKey | undefined
      );
      checkpointValid = cpRes.valid;
      checkpointReason = cpRes.reason;
    }

    const valid = proofValid && (checkpointValid === null || checkpointValid);
    return c.json({
      ok: true,
      valid,
      proof_valid: proofValid,
      checkpoint_valid: checkpointValid,
      ...(checkpointReason ? { checkpoint_reason: checkpointReason } : {}),
    });
  });

  // 13. Redacted shareable proof views
  router.get('/verify/:id', async (c) => {
    const id = c.req.param('id');
    const run = await loadRunById(c.env, id);
    if (!run) {
      return c.json({ ok: false, error: `Proof "${id}" not found` }, 404);
    }
    return respondWithShareableProof(c, run);
  });

  router.get('/r/:token', async (c) => {
    const token = c.req.param('token');
    const run = await loadRunByShareToken(c.env, token);
    if (!run) {
      return c.json({ ok: false, error: 'Share token not found' }, 404);
    }
    return respondWithShareableProof(c, run);
  });

  // 14. Transparency log checkpoint & consistency verification
  router.get('/v1/transparency/checkpoint', async (c) => {
    if (leafHistory.length === 0) {
      const persistedCp = await fetchLatestTransparencyCheckpoint(c.env);
      if (persistedCp) {
        return c.json({
          ok: true,
          tree_size: persistedCp.tree_size,
          root_hash: persistedCp.merkle_root,
          checkpoint: persistedCp.checkpoint_json,
          signed_mode: persistedCp.signature_scheme,
          source: 'supabase',
        });
      }
    }

    const tree = await buildMerkleTree(leafHistory);
    const privateKeyJwk = parseSigningKeyJwk(c.env);
    const checkpoint = await createCheckpoint(tree.treeSize, tree.rootHash, {
      ...(privateKeyJwk ? { privateKeyJwk, keyId: 'sentinel-log-ed25519-v1' } : {}),
    });

    const firstSizeParam = c.req.query('consistency_from');
    let consistencyProof: ConsistencyProof | undefined;
    if (firstSizeParam !== undefined) {
      const firstSize = Number(firstSizeParam);
      if (Number.isInteger(firstSize) && firstSize >= 1 && firstSize <= leafHistory.length) {
        consistencyProof = await generateConsistencyProof(leafHistory, firstSize);
      }
    }

    return c.json({
      ok: true,
      tree_size: tree.treeSize,
      root_hash: tree.rootHash,
      checkpoint,
      signed_mode: checkpoint.signatureScheme,
      ...(consistencyProof ? { consistency_proof: consistencyProof } : {}),
    });
  });

  router.post('/v1/transparency/verify-consistency', async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const firstSize = Number(body.firstSize ?? body.first_size);
    const secondSize = Number(body.secondSize ?? body.second_size);
    const firstRoot = String(body.firstRoot ?? body.first_root ?? '');
    const secondRoot = String(body.secondRoot ?? body.second_root ?? '');
    const proof = (body.consistencyPath ?? body.consistency_path ?? body.proof) as string[] | ConsistencyProof | undefined;

    if (!proof) {
      return c.json({ ok: false, error: 'consistencyPath or proof is required' }, 400);
    }

    const valid = await verifyConsistencyProof(firstSize, firstRoot, secondSize, secondRoot, proof);
    return c.json({
      ok: true,
      valid,
      first_size: firstSize,
      second_size: secondSize,
    });
  });

  // 15. SLA urgency alerts
  router.get('/v1/sla/alerts', (c) => {
    const tenantCheck = validateOptionalTenantId(c.req.query('tenant_id'));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }
    const asOfDate = resolveAsOfDate(c.req.query('as_of_date'));
    const clocks: SlaClockInput[] = [];

    for (const run of runsById.values()) {
      if (tenantCheck.tenantId && run.tenantId !== tenantCheck.tenantId) continue;
      clocks.push(...run.slaClocks);
    }

    // Always include statutory UAE MoF Phase 2 ASP appointment deadline benchmark clock.
    clocks.push({
      id: 'global:pint-ae-phase2-asp',
      kind: 'PINT_AE_PHASE2_ASP_DEADLINE',
      reference: 'UAE-MoF-Phase2',
    });

    const evaluated = evaluateSlaClocks(clocks, asOfDate);
    return c.json({
      ok: true,
      ...evaluated,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 16. Paginated audit ledger with strict UUID tenant scoping
  router.get('/v1/audit', (c) => {
    const tenantCheck = validateOptionalTenantId(c.req.query('tenant_id'));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const limitRaw = Number(c.req.query('limit') ?? 25);
    const offsetRaw = Number(c.req.query('offset') ?? 0);
    const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.trunc(limitRaw))) : 25;
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;
    const packFilter = c.req.query('pack_id')?.trim();
    const verdictFilter = c.req.query('verdict')?.trim().toUpperCase();

    const filtered = Array.from(runsById.values())
      .filter((r) => {
        if (tenantCheck.tenantId && r.tenantId !== tenantCheck.tenantId) return false;
        if (packFilter && r.packId !== packFilter) return false;
        if (verdictFilter && r.verdict !== verdictFilter) return false;
        return true;
      })
      .sort((a, b) => (b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0));

    const slice = filtered.slice(offset, offset + limit).map((r) => ({
      run_id: r.id,
      tenant_id: r.tenantId,
      pack_id: r.packId,
      created_at: r.createdAt,
      verdict: r.verdict,
      voidable: r.voidable,
      currency: r.currency,
      total_exposure: r.totalExposure,
      findings_count: r.evaluation.findings.length,
      policy_ir_hash: r.policyIrHash,
      leaf_hash: r.leafHash,
      access_mode: r.accessMode,
      unlocked: r.unlocked,
    }));

    return c.json({
      ok: true,
      items: slice,
      pagination: {
        total: filtered.length,
        limit,
        offset,
        has_more: offset + limit < filtered.length,
      },
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // -------------------------------------------------------------------------
  // v3.0.0 Recovery Power Routes
  // -------------------------------------------------------------------------

  async function resolveCaseDisputeData(
    c: ClearingContext,
    id: string,
    tenantId: string | null
  ): Promise<CaseDisputeData | null> {
    const saved = await loadCaseById(c.env, id, tenantId);
    if (saved) return saved;
    const run = await loadRunById(c.env, id);
    if (!run) return null;
    if (tenantId && run.tenantId && run.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
      return null;
    }
    const rp = run.redactedPayload;
    const invDate = typeof rp.invoice_date === 'string' ? rp.invoice_date : typeof rp.issueDate === 'string' ? rp.issueDate : null;
    const lastCharge = typeof rp.last_charge_date === 'string' ? rp.last_charge_date : null;
    const disputeReq = typeof rp.dispute_request_date === 'string' ? rp.dispute_request_date : null;
    const deadlines =
      invDate || lastCharge || disputeReq
        ? computeFmc541Deadlines({
            invoiceDate: invDate,
            lastChargeDate: lastCharge,
            disputeRequestDate: disputeReq,
            asOfDate: run.asOfDate,
          })
        : null;
    return {
      caseId: run.id,
      runId: run.id,
      shareToken: run.shareToken,
      invoiceNumber:
        typeof rp.invoice_number === 'string'
          ? rp.invoice_number
          : typeof rp.invoiceNumber === 'string'
            ? rp.invoiceNumber
            : run.id,
      packId: run.packId,
      corridor: run.packId,
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      exposureAmount: run.totalExposure,
      counterparty: run.carrierId ?? null,
      bolNumber: typeof rp.bol_number === 'string' ? rp.bol_number : null,
      containerNumber: typeof rp.container_number === 'string' ? rp.container_number : null,
      scacCode: typeof rp.scac_code === 'string' ? rp.scac_code : null,
      disputeContact: typeof rp.dispute_contact === 'string' ? rp.dispute_contact : null,
      asOfDate: run.asOfDate,
      dueDate: deadlines?.disputeDeadline ?? (typeof rp.due_date === 'string' ? rp.due_date : null),
      createdAt: run.createdAt,
      policyIrHash: run.policyIrHash,
      merkleRoot: run.checkpoint.rootHash,
      leafHash: run.leafHash,
      sha256Manifest: run.leafHash,
      findings: run.evaluation.findings.map((f) => ({
        ruleId: f.ruleId,
        clause: f.clause,
        severity: f.severity,
        message: f.message,
        remediation: f.remediation,
        exposureAmount: f.exposureAmount,
        exposureCurrency: f.exposureCurrency,
      })),
      advisories: run.evaluation.advisories.map((a) => ({
        ruleId: a.ruleId,
        clause: a.clause,
        severity: a.severity,
        message: a.message,
        remediation: a.remediation,
      })),
      discrepancies: [],
      deadlines,
      bundleDocs: [{ role: 'invoice' }],
      workflowStatus: 'audited',
      caseSource: 'live',
    };
  }

  function toFindingSummaries(list: ReadonlyArray<PolicyFinding>): CaseFindingSummary[] {
    return list.map((f) => ({
      ruleId: f.ruleId,
      clause: f.clause,
      severity: f.severity,
      message: f.message,
      remediation: f.remediation,
      exposureAmount: f.exposureAmount,
      exposureCurrency: f.exposureCurrency,
    }));
  }

  // 16a. Multi-Document Bundle Cross-Check (1–5 documents)
  router.post('/v1/bundles/audit', async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c, body));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const packIdRaw =
      typeof body.pack_id === 'string' && body.pack_id.trim()
        ? body.pack_id.trim()
        : typeof body.packId === 'string' && body.packId.trim()
          ? body.packId.trim()
          : 'fmc541';
    const pack = getPolicyPack(packIdRaw);
    if (!pack) {
      return c.json({ ok: false, error: `Unknown policy pack "${packIdRaw}"` }, 400);
    }

    const asOfDate = resolveAsOfDate(body.as_of_date ?? body.asOfDate);
    const reconciled = reconcileDocumentBundle({
      documents: body.documents,
      packId: pack.id,
      asOfDate,
    });
    if (!reconciled.ok) {
      return c.json({ ok: false, error: reconciled.error }, reconciled.status);
    }

    const caseSource: CaseSource =
      body.source === 'qa_smoke' || body.case_source === 'qa_smoke'
        ? 'qa_smoke'
        : body.source === 'sample' || body.case_source === 'sample'
          ? 'sample'
          : 'live';

    const run = await commitAndStoreRun({
      env: c.env,
      packId: pack.id,
      payload: reconciled.primary_payload,
      rawText: reconciled.combined_raw_text || undefined,
      tenantId: tenantCheck.tenantId,
      asOfDate,
      requestedMode: 'full',
      accessMode: 'sandbox-open',
      caseSource,
    });

    const primary = reconciled.primary_payload;
    const invoiceNumber =
      typeof primary.invoice_number === 'string'
        ? primary.invoice_number
        : typeof primary.invoiceNumber === 'string'
          ? primary.invoiceNumber
          : run.id;
    const counterparty =
      typeof primary.issuer_name === 'string'
        ? primary.issuer_name
        : typeof primary.carrier_name === 'string'
          ? primary.carrier_name
          : typeof primary.sellerName === 'string'
            ? primary.sellerName
            : null;
    const bolNumber = typeof primary.bol_number === 'string' ? primary.bol_number : null;
    const containerNumber =
      typeof primary.container_number === 'string'
        ? primary.container_number
        : typeof primary.containerNumber === 'string'
          ? primary.containerNumber
          : null;
    const scacCode =
      typeof primary.scac_code === 'string'
        ? primary.scac_code
        : typeof primary.scac === 'string'
          ? primary.scac
          : null;
    const corridor =
      typeof body.corridor === 'string' && body.corridor.trim()
        ? body.corridor.trim().slice(0, 64)
        : pack.id;

    const savedCase = await saveCase(c.env, {
      caseId: run.id,
      runId: run.id,
      shareToken: run.shareToken,
      tenantId: tenantCheck.tenantId,
      invoiceNumber,
      packId: pack.id,
      corridor,
      status:
        run.verdict === 'PASS' &&
        reconciled.discrepancies.filter((d) => d.severity === 'HIGH').length === 0
          ? 'PASS'
          : 'FAIL',
      source: 'validate',
      caseSource,
      workflowStatus: 'audited',
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      exposureAmount: run.totalExposure,
      counterparty,
      bolNumber,
      containerNumber,
      scacCode,
      disputeContact:
        typeof primary.dispute_contact === 'string' ? primary.dispute_contact : null,
      asOfDate,
      dueDate:
        reconciled.deadlines?.disputeDeadline ??
        (typeof primary.due_date === 'string' ? primary.due_date : null),
      bundleDocs: reconciled.bundle_docs,
      policyIrHash: run.policyIrHash,
      merkleRoot: run.checkpoint.rootHash,
      leafHash: run.leafHash,
      sha256Manifest: run.leafHash,
      findings: toFindingSummaries(run.evaluation.findings),
      advisories: toFindingSummaries(run.evaluation.advisories),
      discrepancies: reconciled.discrepancies,
      deadlines: reconciled.deadlines,
      cpuMs: run.evaluation.cpu_ms,
      createdAt: run.createdAt,
    });

    // Best-effort zero-PII defect_fingerprints persistence.
    if (run.evaluation.findings.length > 0) {
      const fps = await Promise.all(
        run.evaluation.findings.slice(0, 20).map(async (f) => {
          const fp = await buildDefectFingerprint({
            carrierName: counterparty ?? undefined,
            packId: pack.id,
            ruleId: f.ruleId,
            clause: f.clause,
            severity: f.severity,
            timestamp: run.createdAt,
          });
          return {
            tenantId: tenantCheck.tenantId,
            fingerprintHash: fp.fingerprintHash,
            packId: pack.id,
            ruleId: f.ruleId,
            carrierHash: fp.carrierHash ?? null,
            severity: f.severity,
            scope: 'persisted-tenant',
            metadata: { clause: f.clause, case_id: savedCase.caseId },
            timestamp: run.createdAt,
          };
        })
      );
      await persistDefectFingerprints(c.env, fps);
    }

    return c.json({
      ok: true,
      case_id: savedCase.caseId,
      run_id: run.id,
      pack_id: pack.id,
      corridor,
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      exposure_amount: run.totalExposure,
      cross_doc_checks: reconciled.cross_doc_checks,
      discrepancies: reconciled.discrepancies,
      reference_validations: reconciled.reference_validations,
      deadlines: reconciled.deadlines,
      findings: run.evaluation.findings,
      advisories: run.evaluation.advisories,
      counter_verify: run.counterVerify,
      firewall: reconciled.firewall_summary,
      bundle_docs: reconciled.bundle_docs,
      merkle_root: run.checkpoint.rootHash,
      leaf_hash: run.leafHash,
      share_url: `/r/${run.shareToken}`,
      certificate_url: `/v1/runs/${run.id}/certificate.html`,
      dispute_packet_url: `/v1/cases/${savedCase.caseId}/dispute-packet`,
      deadline_ics_url: `/v1/cases/${savedCase.caseId}/deadline.ics`,
      persisted: savedCase.persisted,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 16b. Real Saved Cases Portfolio API
  router.get('/v1/cases', async (c) => {
    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }
    const limitRaw = Number(c.req.query('limit') ?? 50);
    const offsetRaw = Number(c.req.query('offset') ?? 0);
    const includeQa = c.req.query('include_qa') === 'true' || c.req.query('include_qa') === '1';

    const result = await listCasesWithRollups(c.env, {
      tenantId: tenantCheck.tenantId,
      status: c.req.query('status'),
      corridor: c.req.query('corridor'),
      source: c.req.query('source') ?? 'all',
      q: c.req.query('q'),
      includeQa,
      limit: Number.isFinite(limitRaw) ? limitRaw : 50,
      offset: Number.isFinite(offsetRaw) ? offsetRaw : 0,
      asOfDate: resolveAsOfDate(c.req.query('as_of_date')),
    });
    return c.json({ ...result, disclaimer: CLEARING_DISCLAIMER });
  });

  router.post('/v1/cases', async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c, body));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const invoiceNumber =
      typeof body.invoice_number === 'string' && body.invoice_number.trim()
        ? body.invoice_number.trim().slice(0, 128)
        : typeof body.invoiceNumber === 'string' && body.invoiceNumber.trim()
          ? body.invoiceNumber.trim().slice(0, 128)
          : '';
    if (!invoiceNumber) {
      return c.json({ ok: false, error: 'invoice_number is required' }, 400);
    }

    const currency =
      typeof body.currency === 'string' && body.currency.trim()
        ? body.currency.trim().toUpperCase().slice(0, 8)
        : 'USD';
    const exposureAmount = Number(body.exposure_amount ?? body.exposureAmount ?? 0);
    if (!Number.isFinite(exposureAmount) || exposureAmount < 0) {
      return c.json({ ok: false, error: 'exposure_amount must be a non-negative number' }, 400);
    }
    const recoveredAmount = Number(body.recovered_amount ?? body.recoveredAmount ?? 0);
    if (!Number.isFinite(recoveredAmount) || recoveredAmount < 0) {
      return c.json({ ok: false, error: 'recovered_amount must be a non-negative number' }, 400);
    }

    const packId =
      typeof body.pack_id === 'string' && body.pack_id.trim()
        ? body.pack_id.trim().slice(0, 64)
        : typeof body.corridor === 'string' && body.corridor.trim()
          ? body.corridor.trim().slice(0, 64)
          : 'fmc541';
    const caseSource: CaseSource =
      body.case_source === 'qa_smoke' || body.source === 'qa_smoke'
        ? 'qa_smoke'
        : body.case_source === 'sample' || body.source === 'sample'
          ? 'sample'
          : 'live';
    const verdict =
      typeof body.verdict === 'string' && body.verdict.trim()
        ? body.verdict.trim().toUpperCase()
        : 'FAIL';
    const dbStatus = verdict === 'PASS' ? 'PASS' : verdict === 'HUMAN_REVIEW_REQUIRED' ? 'HUMAN_REVIEW_REQUIRED' : 'FAIL';
    const manifestHash =
      typeof body.sha256_manifest === 'string' && /^[0-9a-f]{64}$/i.test(body.sha256_manifest)
        ? body.sha256_manifest.toLowerCase()
        : await jcsSha256Hex({ invoiceNumber, packId, currency, exposureAmount });

    const saved = await saveCase(c.env, {
      caseId: typeof body.case_id === 'string' && SAFE_HANDLE_RE.test(body.case_id) ? body.case_id : undefined,
      runId: typeof body.run_id === 'string' && SAFE_HANDLE_RE.test(body.run_id) ? body.run_id : undefined,
      shareToken: typeof body.share_token === 'string' ? body.share_token : null,
      tenantId: tenantCheck.tenantId,
      invoiceNumber,
      packId,
      corridor: typeof body.corridor === 'string' ? body.corridor.trim() : packId,
      status: dbStatus,
      source: 'validate',
      caseSource,
      workflowStatus: (typeof body.workflow_status === 'string' ? body.workflow_status : 'audited') as CaseWorkflowStatus,
      verdict,
      voidable: typeof body.voidable === 'boolean' ? body.voidable : dbStatus === 'FAIL',
      currency,
      exposureAmount,
      recoveredAmount,
      counterparty: typeof body.counterparty === 'string' ? body.counterparty.trim().slice(0, 200) : null,
      bolNumber: typeof body.bol_number === 'string' ? body.bol_number.trim() : null,
      containerNumber: typeof body.container_number === 'string' ? body.container_number.trim() : null,
      scacCode: typeof body.scac_code === 'string' ? body.scac_code.trim() : null,
      disputeContact: typeof body.dispute_contact === 'string' ? body.dispute_contact.trim() : null,
      asOfDate: resolveAsOfDate(body.as_of_date),
      dueDate: typeof body.due_date === 'string' ? body.due_date.trim() : null,
      notes: typeof body.notes === 'string' ? redactTextPii(body.notes.trim().slice(0, 1000)) : null,
      bundleDocs: Array.isArray(body.bundle_docs)
        ? (body.bundle_docs as Array<{ role: string; filename?: string }>)
        : [],
      sha256Manifest: manifestHash,
      findings: Array.isArray(body.findings) ? (body.findings as CaseFindingSummary[]) : [],
      advisories: Array.isArray(body.advisories) ? (body.advisories as CaseFindingSummary[]) : [],
      deadlines:
        body.deadlines && typeof body.deadlines === 'object'
          ? (body.deadlines as CaseDisputeData['deadlines'])
          : null,
    });

    return c.json(
      {
        ok: true,
        case: serializeCaseSummary(saved),
        persisted: saved.persisted,
        disclaimer: CLEARING_DISCLAIMER,
      },
      201
    );
  });

  router.get('/v1/cases/:id', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }
    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }
    const detail = await getCaseDetail(c.env, id, tenantCheck.tenantId);
    if (!detail) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }
    return c.json({ ok: true, case: detail, disclaimer: CLEARING_DISCLAIMER });
  });

  router.patch('/v1/cases/:id/status', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'Request body must be a JSON object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }
    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c, body));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }
    const res = await transitionCaseStatus(c.env, id, {
      status: String(body.status ?? body.workflow_status ?? ''),
      tenantId: tenantCheck.tenantId,
      recoveredAmount:
        typeof body.recovered_amount === 'number'
          ? body.recovered_amount
          : typeof body.recoveredAmount === 'number'
            ? body.recoveredAmount
            : undefined,
      notes: typeof body.notes === 'string' ? redactTextPii(body.notes) : undefined,
      counterparty: typeof body.counterparty === 'string' ? body.counterparty : undefined,
    });
    if (!res.ok) {
      return c.json({ ok: false, error: res.error }, res.status);
    }
    return c.json({ ...res, disclaimer: CLEARING_DISCLAIMER });
  });

  // 16c. Audit-to-Recovery Dispute Execution Engine (0 LLM, cross-isolate)
  router.post('/v1/cases/:id/dispute-packet', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }
    let body: Record<string, unknown> = {};
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      }
    } catch {
      // Allow empty body.
    }
    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c, body));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }

    const data = await resolveCaseDisputeData(c, id, tenantCheck.tenantId);
    if (!data) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }

    const rawFormat = String(c.req.query('format') ?? body.format ?? 'json').trim().toLowerCase();
    const baseUrl = c.env?.PUBLIC_BASE_URL?.trim() || '';

    if (rawFormat === 'html') {
      const html = renderDisputePacketHtml(data, { baseUrl });
      c.header('Content-Security-Policy', DISPUTE_PAGE_CSP);
      return c.html(html, 200);
    }

    if (rawFormat === 'eml') {
      const { eml, filename } = renderDisputePacketEml(data, {
        to: typeof body.to === 'string' ? body.to : undefined,
        from: typeof body.from === 'string' ? body.from : undefined,
        cc: typeof body.cc === 'string' ? body.cc : undefined,
        replyTo: typeof body.reply_to === 'string' ? body.reply_to : typeof body.replyTo === 'string' ? body.replyTo : undefined,
        subject: typeof body.subject === 'string' ? body.subject : undefined,
        baseUrl,
      });
      return new Response(eml, {
        status: 200,
        headers: {
          'Content-Type': 'message/rfc822; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return c.json(
      buildDisputePacketJson(data, {
        to: typeof body.to === 'string' ? body.to : undefined,
        from: typeof body.from === 'string' ? body.from : undefined,
        subject: typeof body.subject === 'string' ? body.subject : undefined,
        baseUrl,
      }),
      200
    );
  });

  router.get('/v1/cases/:id/deadline.ics', async (c) => {
    const id = c.req.param('id').trim();
    if (!SAFE_HANDLE_RE.test(id)) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }
    const tenantCheck = validateOptionalTenantId(extractRequestedTenantId(c));
    if (!tenantCheck.ok) {
      return c.json({ ok: false, error: tenantCheck.error }, 400);
    }
    const data = await resolveCaseDisputeData(c, id, tenantCheck.tenantId);
    if (!data) {
      return c.json({ ok: false, error: `Case "${id}" not found` }, 404);
    }
    const { ics, filename } = renderDeadlineIcs(data);
    return new Response(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // 16d. Signed Inbound Auto-Audit (HMAC-SHA256 OR valid tenant x-api-key; fail-closed 401)
  router.post('/v1/ingest/inbound', async (c) => {
    const MAX_INBOUND_BYTES = 1_048_576; // 1 MiB
    const rawBody = await c.req.text();
    const rawByteLen = new TextEncoder().encode(rawBody).byteLength;
    if (rawByteLen === 0) {
      return c.json({ ok: false, error: 'Empty inbound payload' }, 400);
    }
    if (rawByteLen > MAX_INBOUND_BYTES) {
      return c.json({ ok: false, error: `Inbound payload exceeds ${MAX_INBOUND_BYTES} bytes` }, 400);
    }

    let authenticatedTenantId: string | null = null;
    let authMethod: 'hmac' | 'api_key' | null = null;

    // 1. Check HMAC-SHA256 signature compatible with templates/email-forwarder/.
    const sigHeader = (
      c.req.header('x-ingest-signature') ??
      c.req.header('x-sentinel-signature') ??
      ''
    ).trim();
    const ingestSecret = c.env?.INGEST_WEBHOOK_SECRET?.trim();
    if (sigHeader && ingestSecret) {
      const providedHex = sigHeader.replace(/^sha256=/i, '').toLowerCase();
      const expectedHex = await hmacSha256Hex(ingestSecret, rawBody);
      if (constantTimeEqualHex(providedHex, expectedHex)) {
        authMethod = 'hmac';
      }
    }

    // 2. Otherwise verify tenant API key via auth.ts salted SHA-256 lookup.
    if (!authMethod) {
      const candidateKey =
        c.req.header('x-api-key')?.trim() ||
        c.req.header('x-sentinel-api-key')?.trim() ||
        '';
      const normalizedHeaders = new Headers(c.req.raw.headers);
      if (candidateKey && !normalizedHeaders.has('x-sentinel-api-key')) {
        normalizedHeaders.set('x-sentinel-api-key', candidateKey);
      }
      const authRes = await authenticateRequest(normalizedHeaders, apiKeyStore, {
        env: c.env,
      });
      if (authRes.ok) {
        authMethod = 'api_key';
        authenticatedTenantId = authRes.principal.tenantId;
      }
    }

    if (!authMethod) {
      return c.json(
        {
          ok: false,
          error: 'Unauthorized: provide a valid X-Ingest-Signature (HMAC-SHA256) or valid tenant x-api-key.',
        },
        401
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ ok: false, error: 'JSON body must be an object' }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const bodyTenantCheck = validateOptionalTenantId(body.tenant_id ?? c.req.header('x-tenant-id'));
    if (!bodyTenantCheck.ok) {
      return c.json({ ok: false, error: bodyTenantCheck.error }, 400);
    }
    const tenantId = authenticatedTenantId ?? bodyTenantCheck.tenantId;
    const rawText =
      typeof body.text === 'string'
        ? body.text
        : typeof body.rawText === 'string'
          ? body.rawText
          : typeof body.body === 'string'
            ? body.body
            : '';
    const sanitizedText = redactTextPii(rawText);
    const contentSha256 = await computeExtractContentHash({
      rawText: rawText || rawBody,
    });
    const injectionBlocked = sanitizedText.includes('[BLOCKED_INJECTION]');
    const redactedCount =
      (sanitizedText.match(/\[REDACTED_(?:IBAN|TRN|EMAIL)\]/g) ?? []).length;

    const packIdRaw =
      typeof body.pack_id === 'string' && body.pack_id.trim()
        ? body.pack_id.trim()
        : 'fmc541';
    const pack = getPolicyPack(packIdRaw) ?? POLICY_PACK_REGISTRY.fmc541;
    const asOfDate = resolveAsOfDate(body.as_of_date ?? body.asOfDate);

    // Extraction: try zero-LLM fast path first, then fallback to payload object or Gemini if bound.
    let extractionMode: string = 'structured_payload';
    let extractedPayload: Record<string, unknown> = extractDocumentPayload(body);
    if (
      extractedPayload === body &&
      rawText.trim().length > 0
    ) {
      const fast = tryDeterministicFastPathExtract(rawText);
      if (fast) {
        extractionMode = 'deterministic_fast_path';
        extractedPayload = {
          ...(fast.document as unknown as Record<string, unknown>),
          ...fast.rawStructured,
        };
      } else if (c.env?.GEMINI_API_KEY?.trim()) {
        const ext = await executeExtraction({ rawText }, c.env);
        if (ext.ok) {
          extractionMode = ext.extraction_mode;
          if (ext.manifest?.canonical_json) {
            try {
              const parsedDoc = JSON.parse(ext.manifest.canonical_json) as Record<string, unknown>;
              if (parsedDoc && typeof parsedDoc === 'object' && !Array.isArray(parsedDoc)) {
                extractedPayload = { ...extractedPayload, ...parsedDoc };
              }
            } catch {
              // Keep existing payload when manifest canonical_json cannot be parsed.
            }
          }
        }
      }
    }

    const run = await commitAndStoreRun({
      env: c.env,
      packId: pack.id,
      payload: extractedPayload,
      rawText: rawText || undefined,
      tenantId,
      asOfDate,
      requestedMode: 'full',
      accessMode: 'sandbox-open',
    });

    const invoiceNumber =
      typeof extractedPayload.invoice_number === 'string'
        ? extractedPayload.invoice_number
        : typeof extractedPayload.invoiceNumber === 'string'
          ? extractedPayload.invoiceNumber
          : run.id;

    const deadlines = computeFmc541Deadlines({
      invoiceDate:
        typeof extractedPayload.invoice_date === 'string'
          ? extractedPayload.invoice_date
          : typeof extractedPayload.issueDate === 'string'
            ? extractedPayload.issueDate
            : null,
      lastChargeDate:
        typeof extractedPayload.last_charge_date === 'string'
          ? extractedPayload.last_charge_date
          : null,
      asOfDate,
    });

    await persistIngestEvent(c.env, {
      tenantId,
      source: authMethod === 'hmac' ? 'email_forwarder' : 'api_inbound',
      idempotencyKey: typeof body.message_id === 'string' ? body.message_id : null,
      contentSha256,
      contentType: c.req.header('content-type') ?? 'application/json',
      byteLength: rawByteLen,
      injectionBlocked,
      redactedCount,
      status: run.verdict === 'PASS' ? 'ACCEPTED' : 'FLAGGED',
      sanitizedPreview: {
        invoice_number: invoiceNumber,
        run_id: run.id,
        pack_id: pack.id,
        verdict: run.verdict,
        extraction_mode: extractionMode,
        text_preview: sanitizedText.slice(0, 320),
      },
      createdAt: run.createdAt,
    });

    const savedCase = await saveCase(c.env, {
      caseId: run.id,
      runId: run.id,
      shareToken: run.shareToken,
      tenantId,
      invoiceNumber,
      packId: pack.id,
      corridor: pack.id,
      status: run.verdict === 'PASS' ? 'PASS' : 'FAIL',
      source: 'validate',
      caseSource: 'live',
      workflowStatus: 'audited',
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      exposureAmount: run.totalExposure,
      counterparty: run.carrierId ?? null,
      bolNumber: typeof extractedPayload.bol_number === 'string' ? extractedPayload.bol_number : null,
      containerNumber: typeof extractedPayload.container_number === 'string' ? extractedPayload.container_number : null,
      scacCode: typeof extractedPayload.scac_code === 'string' ? extractedPayload.scac_code : null,
      asOfDate,
      dueDate: deadlines.disputeDeadline,
      policyIrHash: run.policyIrHash,
      merkleRoot: run.checkpoint.rootHash,
      leafHash: run.leafHash,
      sha256Manifest: run.leafHash,
      findings: toFindingSummaries(run.evaluation.findings),
      advisories: toFindingSummaries(run.evaluation.advisories),
      deadlines,
      cpuMs: run.evaluation.cpu_ms,
      createdAt: run.createdAt,
    });

    await triggerTenantWebhooks(c.env, tenantId, 'inbound.audited', {
      case_id: savedCase.caseId,
      run_id: run.id,
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      recoverable_exposure: run.totalExposure,
      extraction_mode: extractionMode,
    });

    return c.json({
      ok: true,
      case_id: savedCase.caseId,
      run_id: run.id,
      verdict: run.verdict,
      voidable: run.voidable,
      currency: run.currency,
      recoverable_exposure: run.totalExposure,
      extraction_mode: extractionMode,
      dispute_packet_url: `/v1/cases/${savedCase.caseId}/dispute-packet`,
      deadline_ics_url: `/v1/cases/${savedCase.caseId}/deadline.ics`,
      share_url: `/r/${run.shareToken}`,
      certificate_url: `/v1/runs/${run.id}/certificate.html`,
      persisted: savedCase.persisted,
      disclaimer: CLEARING_DISCLAIMER,
    });
  });

  // 17. OpenAPI 3.1.0 specification
  router.get('/v1/openapi.json', (c) => {
    return c.json(buildOpenApiSpec(c.env?.PUBLIC_BASE_URL), 200);
  });

  return router;
}

// Re-export helpers so tests or sibling modules can inspect canonical snapshots cleanly.
export { extractPolicyIrSnapshot, jcsSha256Hex, hexToBytes };
