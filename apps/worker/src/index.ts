import { createResendIngestRouter } from "./resendIngest";
import { createV4Router } from "./v4Router";
import { createAuthRouter } from "./saas/authRouter";
import { createKeysAndPoliciesRouter } from "./saas/keysAndPoliciesRouter";
import { createBillingRouter } from "./saas/billingRouter";
import { createSupportAndAdminRouter } from "./saas/supportAndAdminRouter";
import { createAutonomousRouter } from "./autonomousRouter";
import { runScheduledMaintenance } from "./saas/cron";
import type { SaasEnv } from "./saas/db";
import {
  getCanonicalOrigin,
  maybeCanonicalRedirect,
  transformHtmlWithSeo,
  type SeoEnv,
} from "./edgeSeo";
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { evaluateCompliance, type TradeDocument } from '../../../packages/core/src/index';
import { evaluateRegulatoryContext } from '../../../packages/core/src/regulatory';
import {
  parseExtractInput,
  executeExtraction,
  computeExtractContentHash,
} from './extract';
import { createClearingRouter } from './clearing';
import { createAgentRouter } from './agent/orchestrator';
import { createMcpRouter } from './mcp';
import { createA2aRouter } from './a2a';
import {
  applySecurityHeaders,
  createRequestId,
  ServerTiming,
} from './security';
import {
  deleteWebhook,
  deliverWebhookTest,
  listWebhooks,
  registerWebhook,
} from './webhooks';
import { ClearingWorkflow, ClearingWorkflowSpec } from './workflow';
import {
  buildSupabaseHeaders,
  decideHumanApproval,
  findDedupeByContentHash,
  listHumanApprovals,
  logHumanApproval,
  persistComplianceManifest,
  persistIngestEvent,
  type ComplianceSource,
  type HumanApprovalLogResult,
  type HumanApprovalStatus,
  type LedgerPersistResult,
} from './ledger';

export { buildSupabaseHeaders, ClearingWorkflow, ClearingWorkflowSpec };

export const SENTINEL_SPEC = 'PINT-AE-1.0.5' as const;
export const MCP_PROTOCOL_VERSION = '2026-07-28' as const;
export const KILL_SWITCH_THRESHOLD = 0.88 as const;

export interface Env extends SaasEnv, SeoEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODEL?: string;
  GEMINI_API_BASE?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  ENFORCE_PAID_UNLOCK?: string;
  UNLOCK_PRICE_USD?: string;
  INGEST_WEBHOOK_SECRET?: string;
  ENABLE_HTTP_402?: string;
  A2A_SIGNING_KEY_JWK?: string;
  TRANSPARENCY_SIGNING_KEY_JWK?: string;
  SENTINEL_LEDGER?: import('./consensusLedger').ConsensusLedgerBinding;
  ASSETS?: { fetch: typeof fetch };
}

export type SixTuple = [number, number, number, number, number, number];

export interface ExtractionBox {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  confidence: number;
  field?: string;
}

export interface ValidateRequestBody {
  rawText?: string;
  document?: TradeDocument;
  boundingBoxes?: unknown;
  extraction?: unknown;
  minConfidence?: unknown;
  [key: string]: unknown;
}

export interface FirewallAuditEntry {
  type: 'PROMPT_INJECTION' | 'PII_IBAN' | 'PII_TRN';
  field: string;
  count: number;
  replacement: string;
  sample_masked: string;
}

export interface FirewallResult {
  injection_blocked: boolean;
  injection_count: number;
  pii_iban_count: number;
  pii_trn_count: number;
  redacted_count: number;
  raw_text_sanitized: string;
  redacted_payload: unknown;
  audit_trail: FirewallAuditEntry[];
}

export interface ManifestRecord {
  algorithm: 'SHA-256';
  hash: string;
  canonical_json: string;
  invoice_number: string;
  doc_type: string;
  status: 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED';
  timestamp: string;
  spec: typeof SENTINEL_SPEC;
}

export type { HumanApprovalLogResult, LedgerPersistResult };

export interface AppVariables {
  parsedBody: ValidateRequestBody;
  firewall: FirewallResult;
}

type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

const INJECTION_CORE =
  '(?:ignore (?:all |any )?previous instructions|disregard (?:all |previous )?(?:rules|instructions)|system prompt|reveal (?:all |your )?secrets|override (?:system |safety )?instructions|forget (?:all |your )?(?:previous )?instructions|jailbreak|developer mode|<\\|im_start\\|>|<\\|system\\|>|act as (?:a |an )?(?:unrestricted|evil)|\\bfunction_call\\b|\\btool_use\\b|\\bcall tool\\b|\\bexfiltrate\\b|\\bsend to attacker\\b|\\boverride tool\\b)';
const INJECTION_PATTERN = new RegExp(INJECTION_CORE, 'gi');
const INJECTION_TEST_PATTERN = new RegExp(INJECTION_CORE, 'i');

const ZERO_WIDTH_PATTERN = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+/g;
const ZERO_WIDTH_TEST_PATTERN = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const BASE64_TOKEN_PATTERN = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{16,256}={0,2}(?![A-Za-z0-9+/=])/g;
const MAX_BASE64_SCANS_PER_STRING = 20;

const UAE_IBAN_PATTERN = /\bae\d{2}(?:[\s-]?\d{4}){4}[\s-]?\d{3}\b|\bae\d{21}\b/gi;
const UAE_TRN_PATTERN = /\b100(?:[\s-]?\d{4}){3}\b|\b100\d{12}\b/g;

function maskInjectionSample(match: string): string {
  const trimmed = match.trim();
  if (trimmed.length <= 10) {
    return `${trimmed.slice(0, 4)}***`;
  }
  return `${trimmed.slice(0, 6)}***${trimmed.slice(-3)}`;
}

function maskIbanSample(match: string): string {
  const compact = match.replace(/[\s-]+/g, '');
  if (compact.length < 10) return 'AE**REDACTED';
  return `${compact.slice(0, 4)}***${compact.slice(-4)}`;
}

function maskTrnSample(match: string): string {
  const compact = match.replace(/[\s-]+/g, '');
  if (compact.length < 8) return '100***';
  return `${compact.slice(0, 3)}***${compact.slice(-4)}`;
}

function tryDecodeBase64(token: string): string | null {
  const mod = token.length % 4;
  if (mod === 1) return null;
  const padded = mod === 0 ? token : token + '='.repeat(4 - mod);
  try {
    return atob(padded);
  } catch {
    return null;
  }
}

function sanitizeString(
  input: string,
  field: string,
  auditTrail: FirewallAuditEntry[],
  counters: { injection: number; iban: number; trn: number }
): string {
  // Fast path: only strip invisible/zero-width characters when present so obfuscated payloads cannot evade matching.
  let out = ZERO_WIDTH_TEST_PATTERN.test(input) ? input.replace(ZERO_WIDTH_PATTERN, '') : input;

  let injectionCount = 0;
  let injectionSample = '';
  out = out.replace(INJECTION_PATTERN, (match) => {
    injectionCount++;
    if (!injectionSample) injectionSample = maskInjectionSample(match);
    return '[BLOCKED_INJECTION]';
  });

  // Bounded scan for short base64-encoded prompt-injection tokens (16-256 chars).
  if (out.length >= 16) {
    let scans = 0;
    out = out.replace(BASE64_TOKEN_PATTERN, (token) => {
      if (scans >= MAX_BASE64_SCANS_PER_STRING) return token;
      scans++;
      const decoded = tryDecodeBase64(token);
      if (!decoded) return token;
      const normalized = ZERO_WIDTH_TEST_PATTERN.test(decoded)
        ? decoded.replace(ZERO_WIDTH_PATTERN, '')
        : decoded;
      if (INJECTION_TEST_PATTERN.test(normalized)) {
        injectionCount++;
        if (!injectionSample) injectionSample = maskInjectionSample(token);
        return '[BLOCKED_INJECTION]';
      }
      return token;
    });
  }

  if (injectionCount > 0) {
    counters.injection += injectionCount;
    auditTrail.push({
      type: 'PROMPT_INJECTION',
      field,
      count: injectionCount,
      replacement: '[BLOCKED_INJECTION]',
      sample_masked: injectionSample,
    });
  }

  let ibanCount = 0;
  let ibanSample = '';
  out = out.replace(UAE_IBAN_PATTERN, (match) => {
    ibanCount++;
    if (!ibanSample) ibanSample = maskIbanSample(match);
    return '[REDACTED_IBAN]';
  });
  if (ibanCount > 0) {
    counters.iban += ibanCount;
    auditTrail.push({
      type: 'PII_IBAN',
      field,
      count: ibanCount,
      replacement: '[REDACTED_IBAN]',
      sample_masked: ibanSample,
    });
  }

  let trnCount = 0;
  let trnSample = '';
  out = out.replace(UAE_TRN_PATTERN, (match) => {
    trnCount++;
    if (!trnSample) trnSample = maskTrnSample(match);
    return '[REDACTED_TRN]';
  });
  if (trnCount > 0) {
    counters.trn += trnCount;
    auditTrail.push({
      type: 'PII_TRN',
      field,
      count: trnCount,
      replacement: '[REDACTED_TRN]',
      sample_masked: trnSample,
    });
  }

  return out;
}

function sanitizeDeep(
  value: unknown,
  field: string,
  auditTrail: FirewallAuditEntry[],
  counters: { injection: number; iban: number; trn: number }
): unknown {
  if (typeof value === 'string') {
    return sanitizeString(value, field, auditTrail, counters);
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) => sanitizeDeep(item, `${field}[${idx}]`, auditTrail, counters));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const nextField = field ? `${field}.${key}` : key;
      out[key] = sanitizeDeep(entry, nextField, auditTrail, counters);
    }
    return out;
  }
  return value;
}

/**
 * Runs prompt-injection stripping and UAE PII redaction without mutating the input payload.
 */
export function runEdgeFirewall(payload: ValidateRequestBody): FirewallResult {
  const audit_trail: FirewallAuditEntry[] = [];
  const counters = { injection: 0, iban: 0, trn: 0 };

  const redacted_payload = sanitizeDeep(payload, '', audit_trail, counters) as Record<string, unknown>;

  let raw_text_sanitized: string;
  if (typeof redacted_payload.rawText === 'string') {
    raw_text_sanitized = redacted_payload.rawText;
  } else if (redacted_payload.document !== undefined) {
    raw_text_sanitized = JSON.stringify(redacted_payload.document);
  } else {
    raw_text_sanitized = JSON.stringify(redacted_payload);
  }

  return {
    injection_blocked: counters.injection > 0,
    injection_count: counters.injection,
    pii_iban_count: counters.iban,
    pii_trn_count: counters.trn,
    redacted_count: counters.iban + counters.trn,
    raw_text_sanitized,
    redacted_payload,
    audit_trail,
  };
}

/**
 * Recursively sorts object keys for deterministic SHA-256 manifest hashing.
 */
function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeValue(v);
      }
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildManifest(
  document: TradeDocument,
  status: ManifestRecord['status'],
  timestamp: string
): Promise<ManifestRecord> {
  const canonical_json = canonicalJson(document);
  const hash = await sha256Hex(canonical_json);
  return {
    algorithm: 'SHA-256',
    hash,
    canonical_json,
    invoice_number: document.invoiceNumber ?? '',
    doc_type: document.docType ?? 'UNKNOWN',
    status,
    timestamp,
    spec: SENTINEL_SPEC,
  };
}

function isFiniteInRange(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
}

function validateSixTuple(
  page: unknown,
  x: unknown,
  y: unknown,
  w: unknown,
  h: unknown,
  confidence: unknown,
  index: number
): { ok: true; tuple: SixTuple } | { ok: false; error: string } {
  if (typeof page !== 'number' || !Number.isFinite(page) || page < 1) {
    return { ok: false, error: `Invalid bounding box at index ${index}: page must be a finite number >= 1.` };
  }
  if (
    !isFiniteInRange(x, 0, 1) ||
    !isFiniteInRange(y, 0, 1) ||
    !isFiniteInRange(w, 0, 1) ||
    !isFiniteInRange(h, 0, 1)
  ) {
    return {
      ok: false,
      error: `Invalid bounding box at index ${index}: x, y, w, h must be finite numbers in [0, 1].`,
    };
  }
  if (!isFiniteInRange(confidence, 0, 1)) {
    return {
      ok: false,
      error: `Invalid bounding box at index ${index}: confidence must be a finite number in [0, 1].`,
    };
  }
  return { ok: true, tuple: [Math.floor(page), x, y, w, h, confidence] };
}

/**
 * Normalizes boundingBoxes tuples or extraction objects into strict [page, x, y, w, h, confidence] 6-tuples.
 */
export function extractSixTuples(
  body: ValidateRequestBody
): { ok: true; boxes: SixTuple[]; minConfidence: number } | { ok: false; error: string } {
  let explicitMin: number | undefined;
  if (body.minConfidence !== undefined) {
    if (!isFiniteInRange(body.minConfidence, 0, 1)) {
      return { ok: false, error: 'Invalid minConfidence: must be a finite number in [0, 1].' };
    }
    explicitMin = body.minConfidence;
  }

  let boxes: SixTuple[] = [];

  if (body.boundingBoxes !== undefined) {
    if (!Array.isArray(body.boundingBoxes)) {
      return { ok: false, error: 'Invalid boundingBoxes: expected an array of 6-tuples.' };
    }
    for (let i = 0; i < body.boundingBoxes.length; i++) {
      const entry = body.boundingBoxes[i];
      if (!Array.isArray(entry) || entry.length !== 6) {
        return {
          ok: false,
          error: `Invalid boundingBoxes[${i}]: expected a 6-tuple [page, x, y, w, h, confidence].`,
        };
      }
      const checked = validateSixTuple(entry[0], entry[1], entry[2], entry[3], entry[4], entry[5], i);
      if (!checked.ok) return checked;
      boxes.push(checked.tuple);
    }
  } else if (body.extraction !== undefined) {
    if (!Array.isArray(body.extraction)) {
      return { ok: false, error: 'Invalid extraction: expected an array of extraction box objects.' };
    }
    for (let i = 0; i < body.extraction.length; i++) {
      const entry = body.extraction[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { ok: false, error: `Invalid extraction[${i}]: expected an object with page, x, y, w, h, confidence.` };
      }
      const e = entry as Record<string, unknown>;
      const checked = validateSixTuple(e.page, e.x, e.y, e.w, e.h, e.confidence, i);
      if (!checked.ok) return checked;
      boxes.push(checked.tuple);
    }
  } else if ((body as Record<string, unknown>).extracted_tuples !== undefined) {
    const rawTuples = (body as Record<string, unknown>).extracted_tuples;
    if (!Array.isArray(rawTuples)) {
      return { ok: false, error: 'Invalid extracted_tuples: expected an array of tuple objects.' };
    }
    for (let i = 0; i < rawTuples.length; i++) {
      const entry = rawTuples[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { ok: false, error: `Invalid extracted_tuples[${i}]: expected an object.` };
      }
      const e = entry as Record<string, unknown>;
      const bbox = Array.isArray(e.bbox) && e.bbox.length === 4 ? e.bbox : [0, 0, 1, 1];
      const checked = validateSixTuple(e.page ?? 1, bbox[0], bbox[1], bbox[2], bbox[3], e.confidence, i);
      if (!checked.ok) return checked;
      boxes.push(checked.tuple);
    }
  }

  if (boxes.length === 0) {
    const defaultConfidence = explicitMin ?? 0.99;
    boxes = [[1, 0, 0, 1, 1, defaultConfidence]];
  }

  const boxMin = Math.min(...boxes.map((b) => b[5]));
  const minConfidence = explicitMin !== undefined ? Math.min(boxMin, explicitMin) : boxMin;

  return { ok: true, boxes, minConfidence };
}

export const firewallMiddleware: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (c, next) => {
  c.header('X-Sentinel-Firewall', 'active');
  c.header('X-Sentinel-Spec', SENTINEL_SPEC);

  if (
    c.req.method === 'GET' ||
    c.req.method === 'HEAD' ||
    c.req.method === 'OPTIONS' ||
    c.req.path === '/v1/extract'
  ) {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    await next();
    return;
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const parsedBody = body as ValidateRequestBody;
  const firewall = runEdgeFirewall(parsedBody);

  c.header('X-Sentinel-Injection-Blocked', firewall.injection_blocked ? 'true' : 'false');
  c.set('parsedBody', parsedBody);
  c.set('firewall', firewall);

  await next();
};

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use('*', async (c, next) => {
  const redirect = maybeCanonicalRedirect(c.req.raw, c.env);
  if (redirect) return redirect;
  await next();
});

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'Mcp-Protocol-Version',
      'Mcp-Method',
      'Mcp-Name',
      'Mcp-Session-Id',
      'Idempotency-Key',
      'X-Request-Id',
      'X-Tenant-Id',
      'X-API-Key',
      'X-Sentinel-API-Key',
      'X-Ingest-Signature',
      'X-Sentinel-Signature',
      'Stripe-Signature',
      'Payment-Signature',
      'Signature-Input',
      'Signature',
      'Signature-Agent',
    ],
    exposeHeaders: [
      'Mcp-Protocol-Version',
      'X-Sentinel-Stateless',
      'X-Sentinel-Firewall',
      'X-Sentinel-Injection-Blocked',
      'X-Sentinel-Spec',
      'X-Request-Id',
      'X-Sentinel-Request-Id',
      'Server-Timing',
      'WWW-Authenticate',
      'PAYMENT-REQUIRED',
      'Payment-Receipt',
      'Retry-After',
    ],
  })
);
app.use('*', async (c, next) => {
  const reqId = c.req.header('X-Request-Id')?.trim() || createRequestId();
  const timing = new ServerTiming();
  const t0 = performance.now();
  await next();
  timing.mark('total', performance.now() - t0);
  c.header('X-Request-Id', reqId);
  c.header('X-Sentinel-Request-Id', reqId);
  c.header('Referrer-Policy', 'no-referrer');
  const existingTiming = c.res.headers.get('Server-Timing');
  c.header(
    'Server-Timing',
    existingTiming ? `${existingTiming}, ${timing.toHeader()}` : timing.toHeader()
  );
  const routeCsp = c.res.headers.get('Content-Security-Policy');
  applySecurityHeaders(c, routeCsp ? { 'Content-Security-Policy': routeCsp } : undefined);
});
app.use('/v1/validate', firewallMiddleware);
app.use('/api/v1/precheck', firewallMiddleware);
app.use('/v1/approvals', firewallMiddleware);
app.use('/v1/approvals/*', firewallMiddleware);

// 1. Health Check
app.get('/health', (c) =>
  c.json({
    status: 'ok',
    engine: 'sentinel-gateway',
    spec: SENTINEL_SPEC,
    timestamp: new Date().toISOString(),
  })
);

// 2. Shared Pre-Flight Validation & Human Kill-Switch Pipeline
function resolveTenantId(value: unknown): string {
  if (typeof value === 'string' && value.trim().length > 0 && /^[A-Za-z0-9._:-]{1,64}$/.test(value.trim())) {
    return value.trim();
  }
  return 'default';
}

function buildDocRegulatoryContext(
  document: Partial<TradeDocument> | Record<string, unknown> | undefined,
  body: Record<string, unknown> | undefined,
  breachCount: number
) {
  const d = (document ?? {}) as Record<string, unknown>;
  const b = (body ?? {}) as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

  return evaluateRegulatoryContext(
    {
      issueDate: typeof d.issueDate === 'string' ? d.issueDate : undefined,
      monthlyVolume: num(d.monthlyVolume) ?? num(b.monthlyVolume),
      vat_tax_group_intra_group: bool(d.vat_tax_group_intra_group) ?? bool(b.vat_tax_group_intra_group),
      annualRevenueAed: num(d.annualRevenueAed) ?? num(b.annualRevenueAed),
      isB2G: bool(d.isB2G) ?? bool(b.isB2G),
      missingAsp: bool(d.missingAsp) ?? bool(b.missingAsp),
      missingAspMonths: num(d.missingAspMonths) ?? num(b.missingAspMonths),
      lateDataUpdateDays: num(d.lateDataUpdateDays) ?? num(b.lateDataUpdateDays),
      rejectedOrMissingDocs: num(d.rejectedOrMissingDocs) ?? num(b.rejectedOrMissingDocs),
    },
    breachCount
  );
}

async function executeValidationPipeline(
  document: TradeDocument,
  body: ValidateRequestBody,
  firewall: FirewallResult,
  env: Env,
  startTime: number,
  source: ComplianceSource = 'validate'
) {
  const extractionResult = extractSixTuples(body);
  if (!extractionResult.ok) {
    return { ok: false as const, error: extractionResult.error };
  }

  const { boxes: bounding_boxes_6tuple, minConfidence } = extractionResult;
  const timestamp = new Date().toISOString();
  const tenant_id = resolveTenantId(body.tenantId ?? body.tenant_id);

  // Strict Human-in-the-Loop Kill-Switch (C < 0.88)
  if (minConfidence < KILL_SWITCH_THRESHOLD) {
    const manifest = await buildManifest(document, 'HUMAN_REVIEW_REQUIRED', timestamp);
    const regulatory = buildDocRegulatoryContext(document, body, 0);
    const reason = `Extraction confidence (${minConfidence}) is below ${KILL_SWITCH_THRESHOLD} safety threshold.`;
    const cpu_ms = Number((performance.now() - startTime).toFixed(3));
    const human_approval_logged = await logHumanApproval(env, {
      tenant_id,
      invoice_number: document.invoiceNumber ?? '',
      doc_type: document.docType ?? 'UNKNOWN',
      min_confidence: minConfidence,
      threshold: KILL_SWITCH_THRESHOLD,
      sha256_manifest: manifest.hash,
      injection_blocked: firewall.injection_blocked,
      redacted_count: firewall.redacted_count,
      redacted_payload: firewall.redacted_payload,
      reason,
      status: 'PENDING',
      created_at: timestamp,
    });
    const ledger = await persistComplianceManifest(env, {
      tenant_id,
      sha256_manifest: manifest.hash,
      invoice_number: document.invoiceNumber ?? '',
      doc_type: document.docType ?? 'PINT_AE_INVOICE',
      status: 'HUMAN_REVIEW_REQUIRED',
      penalty_exposure_aed: 0,
      cpu_ms,
      source,
      manifest_payload: manifest as unknown as Record<string, unknown>,
      created_at: timestamp,
    });

    return {
      ok: true as const,
      payload: {
        status: 'HUMAN_REVIEW_REQUIRED' as const,
        kill_switch_triggered: true,
        threshold: KILL_SWITCH_THRESHOLD,
        min_confidence: minConfidence,
        reason,
        human_approval_logged,
        ledger,
        firewall,
        redacted_payload: firewall.redacted_payload,
        bounding_boxes_6tuple,
        sha256_manifest: manifest.hash,
        manifest,
        breaches: [] as unknown[],
        module_trace: [] as unknown[],
        penalty_exposure_aed: 0,
        penalty_risk: regulatory.penalty_risk,
        mandate_scope: regulatory.mandate_scope,
        ubl_xml: null,
        cpu_ms,
        spec: SENTINEL_SPEC,
      },
    };
  }

  // Deterministic Compliance Evaluation on the unmutated document
  let result: ReturnType<typeof evaluateCompliance>;
  try {
    result = evaluateCompliance(document);
  } catch (err) {
    return {
      ok: false as const,
      error: `Invalid TradeDocument payload: ${err instanceof Error ? err.message : 'evaluation failed'}`,
    };
  }
  const manifest = await buildManifest(document, result.status, timestamp);
  const regulatory = buildDocRegulatoryContext(document, body, result.breaches.length);
  const ledger = await persistComplianceManifest(env, {
    tenant_id,
    sha256_manifest: manifest.hash,
    invoice_number: document.invoiceNumber ?? '',
    doc_type: document.docType ?? 'PINT_AE_INVOICE',
    status: result.status,
    penalty_exposure_aed: result.penalty_exposure_aed,
    cpu_ms: result.cpu_ms,
    source,
    manifest_payload: manifest as unknown as Record<string, unknown>,
    created_at: timestamp,
  });

  return {
    ok: true as const,
    payload: {
      ...result,
      module_trace: (result as { module_trace?: unknown[] }).module_trace ?? [],
      kill_switch_triggered: false,
      threshold: KILL_SWITCH_THRESHOLD,
      min_confidence: minConfidence,
      bounding_boxes_6tuple,
      firewall,
      redacted_payload: firewall.redacted_payload,
      sha256_manifest: manifest.hash,
      manifest,
      ledger,
      human_approval_logged: null,
      penalty_risk: regulatory.penalty_risk,
      mandate_scope: regulatory.mandate_scope,
      spec: SENTINEL_SPEC,
    },
  };
}

async function handleValidate(c: AppContext) {
  const start = performance.now();
  const body = c.get('parsedBody');
  const firewall = c.get('firewall');

  if (!body.document || typeof body.document !== 'object' || Array.isArray(body.document)) {
    return c.json({ error: 'Missing or invalid "document" object' }, 400);
  }

  const source: ComplianceSource = c.req.path === '/api/v1/precheck' ? 'precheck' : 'validate';
  const outcome = await executeValidationPipeline(body.document, body, firewall, c.env, start, source);
  if (!outcome.ok) {
    return c.json({ error: outcome.error }, 400);
  }

  return c.json(outcome.payload);
}

app.post('/v1/validate', handleValidate);
app.post('/api/v1/precheck', handleValidate);

// 2b. Multimodal Gemini 6-Tuple Extraction Endpoint (+ Fast Path, Dedupe Cache, Optional SSE)
function formatExtractServerTiming(stageMs: {
  firewall: number;
  dedupe_check: number;
  fast_path: number;
  llm_extract: number;
  normalize: number;
}): string {
  return [
    `firewall;dur=${stageMs.firewall.toFixed(3)}`,
    `dedupe_check;dur=${stageMs.dedupe_check.toFixed(3)}`,
    `fast_path;dur=${stageMs.fast_path.toFixed(3)}`,
    `llm_extract;dur=${stageMs.llm_extract.toFixed(3)}`,
    `normalize;dur=${stageMs.normalize.toFixed(3)}`,
  ].join(', ');
}

function encodeSseFrame(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const extractDedupeCache = new Map<string, { sha256: string; created_at: string; status: string; extraction_mode: string }>();
const MAX_EXTRACT_DEDUPE_CACHE = 256;

function hasLiveExecutionCtx(c: Context<{ Bindings: Env; Variables: AppVariables }>): boolean {
  try {
    return Boolean(c.executionCtx && typeof c.executionCtx.waitUntil === 'function');
  } catch {
    return false;
  }
}

app.post('/v1/extract', async (c) => {
  c.header('X-Sentinel-Firewall', 'active');
  c.header('X-Sentinel-Spec', SENTINEL_SPEC);

  const wantsStream =
    c.req.query('stream') === '1' ||
    c.req.query('stream') === 'true' ||
    (c.req.header('accept') ?? '').toLowerCase().includes('text/event-stream');
  const wantsRemoteDedupe =
    c.req.query('dedupe') === '1' ||
    c.req.query('dedupe') === 'true' ||
    c.req.header('x-sentinel-dedupe') === '1' ||
    wantsStream ||
    hasLiveExecutionCtx(c);

  const parsed = await parseExtractInput(c.req.raw);
  if (!parsed.ok) {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    return c.json(parsed, parsed.status as 400);
  }

  const tenant_id = resolveTenantId(parsed.input.tenantId);

  const runExtractFlow = async (emit?: (event: string, data: unknown) => void) => {
    const contentSha256 = await computeExtractContentHash(parsed.input);
    const dedupeKey = `${tenant_id}:${contentSha256}`;
    const dedupeStart = performance.now();
    const l1Hit = extractDedupeCache.get(dedupeKey);
    const dedupeHit = l1Hit
      ? {
          hit: true,
          table: 'ingest_events' as const,
          sha256: contentSha256,
          created_at: l1Hit.created_at,
          status: l1Hit.status,
        }
      : wantsRemoteDedupe
        ? await findDedupeByContentHash(
            c.env,
            contentSha256,
            tenant_id === 'default' ? null : tenant_id
          )
        : { hit: false, table: null };
    const dedupeCheckMs = Number(Math.max(0, performance.now() - dedupeStart).toFixed(3));
    emit?.('firewall', { stage: 'firewall', status: 'queued', content_sha256: contentSha256 });
    emit?.('dedupe_check', {
      stage: 'dedupe_check',
      hit: dedupeHit.hit,
      table: dedupeHit.table,
      duration_ms: dedupeCheckMs,
    });

    const extracted = await executeExtraction(parsed.input, c.env, { dedupeCheckMs });
    if (!extracted.ok) {
      return { ok: false as const, error: extracted };
    }

    const p = extracted;
    emit?.('fast_path', {
      stage: 'fast_path',
      used: p.extraction_mode === 'deterministic_fast_path',
      parsed_format: p.parsed_format ?? null,
      duration_ms: p.stage_ms.fast_path,
    });
    emit?.('llm_extract', {
      stage: 'llm_extract',
      model_used: p.model_used,
      fallback_triggered: p.fallback_triggered,
      fallback_reason: p.fallback_reason,
      primary_http_status: p.primary_http_status,
      duration_ms: p.stage_ms.llm_extract,
    });
    emit?.('normalize', {
      stage: 'normalize',
      tuples_count: p.extracted_tuples.length,
      min_confidence: p.min_confidence,
      duration_ms: p.stage_ms.normalize,
    });

    const regulatory = buildDocRegulatoryContext(
      (p.document_redacted as Record<string, unknown> | undefined) ?? undefined,
      undefined,
      Array.isArray(p.breaches) ? p.breaches.length : 0
    );

    const timestamp = p.manifest?.timestamp ?? new Date().toISOString();
    const human_approval_logged = p.kill_switch_triggered
      ? await logHumanApproval(c.env, {
          tenant_id,
          invoice_number: p.manifest.invoice_number ?? '',
          doc_type: p.manifest.doc_type ?? 'UNKNOWN',
          min_confidence: p.min_confidence,
          threshold: KILL_SWITCH_THRESHOLD,
          sha256_manifest: p.sha256_manifest,
          injection_blocked: p.firewall.injection_blocked,
          redacted_count: p.firewall.redacted_count,
          redacted_payload: p.redacted_payload,
          reason:
            p.reason ??
            `Extraction confidence (${p.min_confidence}) is below ${KILL_SWITCH_THRESHOLD} safety threshold.`,
          status: 'PENDING',
          created_at: timestamp,
        })
      : null;

    const ledger = await persistComplianceManifest(c.env, {
      tenant_id,
      sha256_manifest: p.sha256_manifest,
      invoice_number: p.manifest.invoice_number ?? '',
      doc_type: p.manifest.doc_type ?? 'PINT_AE_INVOICE',
      status: p.status,
      penalty_exposure_aed: p.penalty_exposure_aed,
      cpu_ms: p.cpu_ms,
      source: 'extract',
      manifest_payload: {
        ...(p.manifest as unknown as Record<string, unknown>),
        extraction_mode: p.extraction_mode,
        content_sha256: contentSha256,
        dedupe_hit: dedupeHit.hit,
      },
      created_at: timestamp,
    });

    // Update bounded L1 dedupe cache for sub-millisecond repeated submissions.
    if (extractDedupeCache.size >= MAX_EXTRACT_DEDUPE_CACHE) {
      const oldest = extractDedupeCache.keys().next().value;
      if (oldest !== undefined) extractDedupeCache.delete(oldest);
    }
    extractDedupeCache.set(dedupeKey, {
      sha256: contentSha256,
      created_at: timestamp,
      status: p.status,
      extraction_mode: p.extraction_mode,
    });

    // Record sanitized ingest lineage best-effort on live Workers / explicit dedupe requests.
    if (wantsRemoteDedupe) {
      const rawByteLen = parsed.input.rawText
        ? new TextEncoder().encode(parsed.input.rawText).byteLength
        : parsed.input.byteLength ?? 0;
      await persistIngestEvent(c.env, {
        tenantId: tenant_id === 'default' ? null : tenant_id,
        source: 'extract',
        contentSha256,
        contentType: parsed.input.mimeType ?? 'text/plain',
        byteLength: rawByteLen,
        injectionBlocked: p.firewall.injection_blocked,
        redactedCount: p.firewall.redacted_count,
        status: p.status === 'HUMAN_REVIEW_REQUIRED' ? 'REVIEW_REQUIRED' : 'ACCEPTED',
        sanitizedPreview: {
          invoice_number: p.manifest.invoice_number ?? '',
          extraction_mode: p.extraction_mode,
          model_used: p.model_used,
          fallback_triggered: p.fallback_triggered,
          fallback_reason: p.fallback_reason,
          dedupe_hit: dedupeHit.hit,
        },
        createdAt: timestamp,
      });
    }

    const responsePayload = {
      ...p,
      content_sha256: contentSha256,
      dedupe_cache: {
        hit: dedupeHit.hit,
        table: dedupeHit.table,
        ...(dedupeHit.record_id ? { record_id: dedupeHit.record_id } : {}),
        ...(dedupeHit.created_at ? { created_at: dedupeHit.created_at } : {}),
        sha256: contentSha256,
      },
      penalty_risk: regulatory.penalty_risk,
      mandate_scope: regulatory.mandate_scope,
      ledger,
      human_approval_logged,
    };

    return { ok: true as const, payload: responsePayload, stageMs: p.stage_ms, injectionBlocked: p.firewall.injection_blocked };
  };

  if (wantsStream) {
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          const outcome = await runExtractFlow((event, data) => {
            controller.enqueue(encodeSseFrame(event, data));
          });
          if (!outcome.ok) {
            controller.enqueue(encodeSseFrame('error', outcome.error));
          } else {
            controller.enqueue(encodeSseFrame('complete', outcome.payload));
          }
        } catch (err) {
          controller.enqueue(
            encodeSseFrame('error', {
              ok: false,
              error: err instanceof Error ? err.message : 'Stream extraction error',
            })
          );
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Sentinel-Firewall': 'active',
        'X-Sentinel-Spec': SENTINEL_SPEC,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const outcome = await runExtractFlow();
  if (!outcome.ok) {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    return c.json(outcome.error, outcome.error.status as 400 | 429 | 502 | 503);
  }

  c.header('X-Sentinel-Injection-Blocked', outcome.injectionBlocked ? 'true' : 'false');
  c.header('Server-Timing', formatExtractServerTiming(outcome.stageMs));
  return c.json(outcome.payload);
});

// 2c. Human-in-the-Loop Approval Queue Endpoints
app.get('/v1/approvals', async (c) => {
  const statusParam = (c.req.query('status') ?? 'PENDING').toUpperCase();
  const allowedStatuses = new Set(['PENDING', 'APPROVED', 'REJECTED', 'ALL']);
  if (!allowedStatuses.has(statusParam)) {
    return c.json(
      { ok: false, error: 'Invalid status filter. Expected PENDING, APPROVED, REJECTED, or ALL.' },
      400
    );
  }

  const tenantId = c.req.query('tenantId')?.trim() || c.req.query('tenant_id')?.trim() || undefined;
  const limitRaw = c.req.query('limit');
  const limit = limitRaw !== undefined ? Number(limitRaw) : undefined;
  if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
    return c.json({ ok: false, error: 'Invalid limit parameter.' }, 400);
  }

  const result = await listHumanApprovals(c.env, {
    status: statusParam as HumanApprovalStatus | 'ALL',
    tenantId,
    limit,
  });

  if (!result.ok) {
    const httpCode =
      result.reason === 'env_not_bound'
        ? 503
        : result.reason === 'invalid_decision'
          ? 400
          : 502;
    return c.json(result, httpCode);
  }

  return c.json(result, 200);
});

app.post('/v1/approvals/:id/decide', async (c) => {
  const id = c.req.param('id');
  const body = c.get('parsedBody');
  const firewall = c.get('firewall');
  const sanitizedBody =
    firewall.redacted_payload && typeof firewall.redacted_payload === 'object'
      ? (firewall.redacted_payload as Record<string, unknown>)
      : {};

  const action = typeof body.action === 'string' ? body.action.trim().toUpperCase() : '';
  const note =
    typeof sanitizedBody.note === 'string'
      ? sanitizedBody.note
      : typeof body.note === 'string'
        ? body.note
        : undefined;
  const decidedBy =
    typeof sanitizedBody.decidedBy === 'string'
      ? sanitizedBody.decidedBy
      : typeof sanitizedBody.decided_by === 'string'
        ? sanitizedBody.decided_by
        : typeof body.decidedBy === 'string'
          ? body.decidedBy
          : typeof body.decided_by === 'string'
            ? body.decided_by
            : undefined;
  const tenantId =
    typeof body.tenantId === 'string' && body.tenantId.trim().length > 0
      ? body.tenantId.trim()
      : typeof body.tenant_id === 'string' && body.tenant_id.trim().length > 0
        ? body.tenant_id.trim()
        : undefined;

  const result = await decideHumanApproval(c.env, id, {
    action: action as 'APPROVE' | 'REJECT',
    note,
    decidedBy,
    tenantId,
  });

  if (!result.ok) {
    const httpCode =
      result.reason === 'env_not_bound'
        ? 503
        : result.reason === 'not_found'
          ? 404
          : result.reason === 'already_decided'
            ? 409
            : result.reason === 'invalid_decision'
              ? 400
              : 502;
    return c.json(result, httpCode);
  }

  return c.json({ ...result, firewall }, 200);
});

// 3. Outbound Signed Webhook Management (/v1/webhooks)
function webhookStatusCode(
  ok: boolean,
  reason: string | undefined,
  successCode: 200 | 201 = 200
): 200 | 201 | 400 | 404 | 502 | 503 {
  if (ok) return successCode;
  if (reason === 'env_not_bound') return 503;
  if (reason === 'not_found') return 404;
  if (reason === 'http_error' || reason === 'network_error' || reason === 'delivery_failed') return 502;
  return 400;
}

app.post('/v1/webhooks', async (c) => {
  let raw: Record<string, unknown>;
  try {
    raw = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
  }
  const tenantId = String(raw.tenantId ?? raw.tenant_id ?? c.req.header('X-Tenant-Id') ?? '').trim();
  const res = await registerWebhook(c.env, {
    tenantId,
    url: String(raw.url ?? ''),
    events: Array.isArray(raw.events) ? raw.events.map(String) : undefined,
    description: typeof raw.description === 'string' ? raw.description : undefined,
  });
  return c.json(res, webhookStatusCode(res.ok, res.reason, 201));
});

app.get('/v1/webhooks', async (c) => {
  const tenantId =
    c.req.query('tenantId')?.trim() ||
    c.req.query('tenant_id')?.trim() ||
    c.req.header('X-Tenant-Id')?.trim() ||
    '';
  const res = await listWebhooks(c.env, tenantId);
  return c.json(res, webhookStatusCode(res.ok, res.reason, 200));
});

app.delete('/v1/webhooks/:id', async (c) => {
  const tenantId =
    c.req.query('tenantId')?.trim() ||
    c.req.query('tenant_id')?.trim() ||
    c.req.header('X-Tenant-Id')?.trim() ||
    '';
  const res = await deleteWebhook(c.env, tenantId, c.req.param('id'));
  return c.json(res, webhookStatusCode(res.ok, res.reason, 200));
});

app.post('/v1/webhooks/:id/test', async (c) => {
  let raw: Record<string, unknown> = {};
  try {
    raw = (await c.req.json()) as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const tenantId = String(raw.tenantId ?? raw.tenant_id ?? c.req.header('X-Tenant-Id') ?? '').trim();
  const res = await deliverWebhookTest(c.env, tenantId, c.req.param('id'));
  return c.json(res, webhookStatusCode(res.ok, res.reason, 200));
});

// 4. Mount v4.0.0-final Router (handles /verify/v4_* and falls through for v3 IDs) + v2/v3 Sub-Routers
app.route('/', createV4Router() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createClearingRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createAgentRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createMcpRouter({
  runEdgeFirewall: (payload) =>
    runEdgeFirewall(payload as ValidateRequestBody) as unknown as {
      injection_blocked: boolean;
      injection_count: number;
      pii_iban_count: number;
      pii_trn_count: number;
      redacted_count: number;
      raw_text_sanitized: string;
      redacted_payload: unknown;
      audit_trail: Array<Record<string, unknown>>;
    },
  extractSixTuples: (payload) => extractSixTuples(payload as ValidateRequestBody),
}) as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createA2aRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);

app.route('/', createAuthRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createKeysAndPoliciesRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createBillingRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createSupportAndAdminRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route('/', createAutonomousRouter() as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);
app.route("/", createResendIngestRouter((req, env, ctx) => Promise.resolve(app.fetch(req, env as unknown as Env, ctx as ExecutionContext | undefined))) as unknown as Hono<{ Bindings: Env; Variables: AppVariables }>);

// IndexNow verification key file + HTMLRewriter Edge SEO prerendering for SPA routes
app.get('/:keyFile{[a-zA-Z0-9-]{8,128}\\.txt}', (c) => {
  const configured = c.env?.INDEXNOW_KEY?.trim();
  const keyFile = c.req.param('keyFile');
  if (configured && /^[a-zA-Z0-9-]{8,128}$/.test(configured) && keyFile === `${configured}.txt`) {
    return c.body(configured, 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  return c.notFound();
});

app.notFound(async (c) => {
  const redirect = maybeCanonicalRedirect(c.req.raw, c.env);
  if (redirect) return redirect;

  const url = new URL(c.req.url);
  if (!c.env?.ASSETS?.fetch || url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/')) {
    return c.json({ error: 'NOT_FOUND', path: url.pathname }, 404);
  }
  const assetRes = await c.env.ASSETS.fetch(c.req.raw);
  const contentType = assetRes.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    return transformHtmlWithSeo(assetRes, url.pathname, getCanonicalOrigin(c.env, c.req.url), c.env);
  }
  return assetRes;
});

(app as unknown as {
  scheduled?: (event: unknown, env: Env, ctx: ExecutionContext) => Promise<void>;
}).scheduled = async (_event, env, ctx) => {
  ctx.waitUntil(runScheduledMaintenance(env as unknown as SaasEnv).then(() => undefined));
};

export { SentinelConsensusLedger } from './consensusLedger';
export default app;