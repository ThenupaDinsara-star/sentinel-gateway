import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { evaluateCompliance, type TradeDocument } from '../../../packages/core/src/index';
import { evaluateRegulatoryContext } from '../../../packages/core/src/regulatory';
import { parseExtractInput, executeExtraction } from './extract';
import {
  buildSupabaseHeaders,
  decideHumanApproval,
  listHumanApprovals,
  logHumanApproval,
  persistComplianceManifest,
  type ComplianceSource,
  type HumanApprovalLogResult,
  type HumanApprovalStatus,
  type LedgerPersistResult,
} from './ledger';

export { buildSupabaseHeaders };

export const SENTINEL_SPEC = 'PINT-AE-1.0.5' as const;
export const MCP_PROTOCOL_VERSION = '2026-07-28' as const;
export const KILL_SWITCH_THRESHOLD = 0.88 as const;

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODEL?: string;
  GEMINI_API_BASE?: string;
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

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'Mcp-Protocol-Version',
      'Mcp-Method',
      'Mcp-Name',
      'Mcp-Session-Id',
    ],
    exposeHeaders: [
      'Mcp-Protocol-Version',
      'X-Sentinel-Stateless',
      'X-Sentinel-Firewall',
      'X-Sentinel-Injection-Blocked',
      'X-Sentinel-Spec',
    ],
  })
);
app.use('/v1/*', firewallMiddleware);
app.use('/api/v1/*', firewallMiddleware);

const FORBIDDEN_HANDSHAKE_METHODS = new Set(['initialize', 'initialized', 'notifications/initialized']);
const DISCOVERY_TTL_MS = 3600000;

const TOOL_COMMON_INPUT_PROPERTIES = {
  document: {
    type: 'object',
    description: 'Trade document conforming to UAE PINT AE 1.0.5, UCP 600, or NAIC MPCI schema.',
  },
  rawText: {
    type: 'string',
    description: 'Optional raw OCR or extracted text inspected by the Edge Security Firewall.',
  },
  boundingBoxes: {
    type: 'array',
    description: 'Optional OCR bounding boxes as 6-tuples [page, x, y, w, h, confidence].',
    items: {
      type: 'array',
      items: { type: 'number' },
      minItems: 6,
      maxItems: 6,
    },
  },
  extraction: {
    type: 'array',
    description: 'Optional extraction box objects with page, x, y, w, h, confidence, and optional field.',
    items: {
      type: 'object',
      properties: {
        page: { type: 'number' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        confidence: { type: 'number' },
        field: { type: 'string' },
      },
      required: ['page', 'x', 'y', 'w', 'h', 'confidence'],
    },
  },
  minConfidence: {
    type: 'number',
    minimum: 0,
    maximum: 1,
    description: 'Optional minimum OCR confidence score in [0, 1]. Triggers human kill-switch strictly below 0.88.',
  },
} as const;

const MCP_TOOLS = [
  {
    name: 'validate_trade_document',
    description:
      'Deterministic UAE Peppol PINT AE 1.0.5, UCP 600, and NAIC MPCI pre-flight compliance validator with Edge Security Firewall, 6-tuple OCR kill-switch (C < 0.88), Cabinet Decision 173/2026 penalty calculation, and SHA-256 manifest generation.',
    inputSchema: {
      type: 'object',
      properties: TOOL_COMMON_INPUT_PROPERTIES,
      required: ['document'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['PASS', 'FAIL', 'HUMAN_REVIEW_REQUIRED'] },
        kill_switch_triggered: { type: 'boolean' },
        threshold: { type: 'number' },
        min_confidence: { type: 'number' },
        cpu_ms: { type: 'number' },
        breaches: { type: 'array' },
        module_trace: { type: 'array' },
        penalty_exposure_aed: { type: 'number' },
        ubl_xml: { type: ['string', 'null'] },
        sha256_manifest: { type: 'string' },
        manifest: { type: 'object' },
        firewall: { type: 'object' },
        redacted_payload: { type: 'object' },
        bounding_boxes_6tuple: { type: 'array' },
        human_approval_logged: { type: ['object', 'null'] },
        spec: { type: 'string', const: SENTINEL_SPEC },
      },
      required: [
        'status',
        'kill_switch_triggered',
        'threshold',
        'min_confidence',
        'cpu_ms',
        'breaches',
        'penalty_exposure_aed',
        'ubl_xml',
        'sha256_manifest',
        'firewall',
        'spec',
      ],
    },
  },
  {
    name: 'compile_ubl_xml',
    description:
      'Compiles a compliant UAE Peppol PINT AE 1.0.5 trade document into canonical UBL 2.1 XML after Edge Security Firewall inspection and strict C < 0.88 human kill-switch verification.',
    inputSchema: {
      type: 'object',
      properties: TOOL_COMMON_INPUT_PROPERTIES,
      required: ['document'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['PASS', 'FAIL', 'HUMAN_REVIEW_REQUIRED'] },
        kill_switch_triggered: { type: 'boolean' },
        ubl_xml: { type: ['string', 'null'] },
        content_type: { type: 'string', const: 'application/xml' },
        sha256_manifest: { type: 'string' },
        manifest: { type: 'object' },
        cpu_ms: { type: 'number' },
        firewall: { type: 'object' },
        breaches: { type: 'array' },
        penalty_exposure_aed: { type: 'number' },
        reason: { type: 'string' },
        human_approval_logged: { type: ['object', 'null'] },
        spec: { type: 'string', const: SENTINEL_SPEC },
      },
      required: ['status', 'ubl_xml', 'sha256_manifest', 'firewall', 'spec'],
    },
  },
] as const;

function setMcpHeaders(c: AppContext) {
  c.header('Mcp-Protocol-Version', MCP_PROTOCOL_VERSION);
  c.header('X-Sentinel-Stateless', 'true');
  c.header('X-Sentinel-Firewall', 'active');
  c.header('X-Sentinel-Spec', SENTINEL_SPEC);
}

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
  const result = evaluateCompliance(document);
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

// 2b. Multimodal Gemini 6-Tuple Extraction Endpoint
app.post('/v1/extract', async (c) => {
  c.header('X-Sentinel-Firewall', 'active');
  c.header('X-Sentinel-Spec', SENTINEL_SPEC);

  const parsed = await parseExtractInput(c.req.raw);
  if (!parsed.ok) {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    return c.json(parsed, parsed.status as 400);
  }

  const extracted = await executeExtraction(parsed.input, c.env);
  if (!extracted.ok) {
    c.header('X-Sentinel-Injection-Blocked', 'false');
    return c.json(extracted, extracted.status as 400 | 429 | 502 | 503);
  }

  const p = extracted;
  const tenant_id = resolveTenantId(parsed.input.tenantId);
  const regulatory = buildDocRegulatoryContext(
    (p.document_redacted as Record<string, unknown> | undefined) ?? undefined,
    undefined,
    Array.isArray(p.breaches) ? p.breaches.length : 0
  );
  c.header('X-Sentinel-Injection-Blocked', p.firewall.injection_blocked ? 'true' : 'false');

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
    manifest_payload: p.manifest as unknown as Record<string, unknown>,
    created_at: timestamp,
  });

  return c.json({
    ...p,
    penalty_risk: regulatory.penalty_risk,
    mandate_scope: regulatory.mandate_scope,
    ledger,
    human_approval_logged,
  });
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

// 3. Stateless MCP 2026-07-28 Server Endpoint (Universal Agent Interface)
function rejectNonPostMcp(c: AppContext) {
  setMcpHeaders(c);
  c.header('Allow', 'POST');
  return c.json(
    {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32600,
        message:
          'Method Not Allowed: Sentinel Gateway enforces stateless POST-only MCP 2026-07-28. SSE streams (GET) and session termination (DELETE) are forbidden.',
      },
    },
    405
  );
}

app.get('/mcp', rejectNonPostMcp);
app.delete('/mcp', rejectNonPostMcp);

app.post('/mcp', async (c) => {
  const start = performance.now();
  setMcpHeaders(c);

  // Zero sessions permitted under stateless MCP 2026-07-28
  const sessionId = c.req.header('Mcp-Session-Id');
  if (sessionId !== undefined && sessionId.trim().length > 0) {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: 'Stateful sessions (Mcp-Session-Id) are forbidden under stateless MCP 2026-07-28.',
        },
      },
      400
    );
  }

  // Mandatory MCP 2026-07-28 routing headers
  const protocolVersion = c.req.header('Mcp-Protocol-Version');
  if (protocolVersion !== MCP_PROTOCOL_VERSION) {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: `Missing or invalid Mcp-Protocol-Version header. Expected "${MCP_PROTOCOL_VERSION}".`,
        },
      },
      400
    );
  }

  const headerMethod = c.req.header('Mcp-Method')?.trim() ?? '';
  if (headerMethod.length === 0) {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32002, message: 'Missing or empty Mcp-Method header.' },
      },
      400
    );
  }

  const headerName = c.req.header('Mcp-Name')?.trim() ?? '';
  if (headerName.length === 0) {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32003, message: 'Missing or empty Mcp-Name header.' },
      },
      400
    );
  }

  // Safe JSON-RPC 2.0 body parse
  let rawRpc: unknown;
  try {
    rawRpc = await c.req.json();
  } catch {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  if (!rawRpc || typeof rawRpc !== 'object' || Array.isArray(rawRpc)) {
    return c.json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: expected a JSON-RPC 2.0 object.' } },
      400
    );
  }

  const rpc = rawRpc as {
    jsonrpc?: unknown;
    id?: string | number | null;
    method?: unknown;
    params?: Record<string, any>;
  };
  const id = typeof rpc.id === 'string' || typeof rpc.id === 'number' || rpc.id === null ? rpc.id : null;

  if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string' || rpc.method.trim().length === 0) {
    return c.json(
      {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32600,
          message: 'Invalid Request: jsonrpc must be "2.0" and method must be a non-empty string.',
        },
      },
      400
    );
  }

  const method = rpc.method;

  // No initialize handshake allowed in stateless MCP 2026-07-28
  if (FORBIDDEN_HANDSHAKE_METHODS.has(headerMethod) || FORBIDDEN_HANDSHAKE_METHODS.has(method)) {
    return c.json(
      {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32600,
          message: 'The initialize handshake is forbidden in stateless MCP 2026-07-28. Use server/discover instead.',
        },
      },
      400
    );
  }

  // Strict header/body method consistency
  if (headerMethod !== method) {
    return c.json(
      {
        jsonrpc: '2.0',
        id,
        error: { code: -32002, message: 'Mcp-Method header does not match JSON-RPC method.' },
      },
      400
    );
  }

  if (method === 'server/discover') {
    return c.json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        stateless: true,
        sessionRequired: false,
        initializeRequired: false,
        serverInfo: { name: 'sentinel-gateway', version: '2.0.0', spec: SENTINEL_SPEC },
        capabilities: {
          tools: { listChanged: false },
          discovery: { ttlMs: DISCOVERY_TTL_MS, cacheScope: 'global' },
        },
        ttlMs: DISCOVERY_TTL_MS,
        cacheScope: 'global',
        requiredHeaders: ['Mcp-Protocol-Version', 'Mcp-Method', 'Mcp-Name'],
        tools: ['validate_trade_document', 'compile_ubl_xml'],
      },
    });
  }

  if (method === 'tools/list') {
    return c.json({
      jsonrpc: '2.0',
      id,
      result: {
        ttlMs: DISCOVERY_TTL_MS,
        cacheScope: 'global',
        tools: MCP_TOOLS,
      },
    });
  }

  if (method === 'tools/call') {
    const toolName = typeof rpc.params?.name === 'string' ? rpc.params.name : '';
    if (headerName !== toolName) {
      return c.json(
        {
          jsonrpc: '2.0',
          id,
          error: { code: -32003, message: 'Mcp-Name header does not match params.name.' },
        },
        400
      );
    }

    const isValidateAlias = toolName === 'validate_trade_document' || toolName === 'sentinel_precheck_pint_ae';
    const isCompileTool = toolName === 'compile_ubl_xml';
    if (!isValidateAlias && !isCompileTool) {
      return c.json(
        {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        },
        404
      );
    }

    const rawArgs = rpc.params?.arguments;
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
      return c.json(
        { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: document is required' } },
        400
      );
    }

    const args = rawArgs as ValidateRequestBody;
    const doc = args.document;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return c.json(
        { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: document is required' } },
        400
      );
    }

    // Run Edge Security Firewall without mutating the document for compliance evaluation
    const firewall = runEdgeFirewall(args);
    c.header('X-Sentinel-Injection-Blocked', firewall.injection_blocked ? 'true' : 'false');

    const outcome = await executeValidationPipeline(doc, args, firewall, c.env, start, 'mcp');
    if (!outcome.ok) {
      return c.json(
        { jsonrpc: '2.0', id, error: { code: -32602, message: outcome.error } },
        400
      );
    }

    let structured: Record<string, unknown>;
    if (isCompileTool) {
      const p = outcome.payload;
      if (p.kill_switch_triggered) {
        structured = {
          status: 'HUMAN_REVIEW_REQUIRED',
          kill_switch_triggered: true,
          threshold: p.threshold,
          min_confidence: p.min_confidence,
          ubl_xml: null,
          sha256_manifest: p.sha256_manifest,
          manifest: p.manifest,
          firewall: p.firewall,
          reason: p.reason,
          human_approval_logged: p.human_approval_logged,
          cpu_ms: p.cpu_ms,
          spec: SENTINEL_SPEC,
        };
      } else if (p.status === 'PASS') {
        structured = {
          status: 'PASS',
          kill_switch_triggered: false,
          ubl_xml: p.ubl_xml,
          content_type: 'application/xml',
          sha256_manifest: p.sha256_manifest,
          manifest: p.manifest,
          cpu_ms: p.cpu_ms,
          firewall: p.firewall,
          spec: SENTINEL_SPEC,
        };
      } else {
        structured = {
          status: 'FAIL',
          kill_switch_triggered: false,
          ubl_xml: null,
          breaches: p.breaches,
          penalty_exposure_aed: p.penalty_exposure_aed,
          sha256_manifest: p.sha256_manifest,
          manifest: p.manifest,
          firewall: p.firewall,
          cpu_ms: p.cpu_ms,
          spec: SENTINEL_SPEC,
        };
      }
    } else {
      structured = outcome.payload;
    }

    return c.json({
      jsonrpc: '2.0',
      id,
      result: {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(structured) }],
        structuredContent: structured,
      },
    });
  }

  return c.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }, 404);
});

export default app;