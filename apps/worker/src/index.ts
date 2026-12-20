import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { evaluateCompliance, type TradeDocument } from '../../../packages/core/src/index';

export const SENTINEL_SPEC = 'PINT-AE-1.0.5' as const;
export const MCP_PROTOCOL_VERSION = '2026-07-28' as const;
export const KILL_SWITCH_THRESHOLD = 0.88 as const;

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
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

export interface HumanApprovalLogResult {
  logged: boolean;
  table: 'human_approvals';
  http_status?: number;
  reason?: 'env_not_bound' | 'network_error' | 'http_error';
  error?: string;
}

export interface AppVariables {
  parsedBody: ValidateRequestBody;
  firewall: FirewallResult;
}

type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

const INJECTION_PATTERN =
  /(ignore (?:all |any )?previous instructions|disregard (?:all |previous )?(?:rules|instructions)|system prompt|reveal (?:all |your )?secrets|override (?:system |safety )?instructions|forget (?:all |your )?(?:previous )?instructions|jailbreak|developer mode|<\|im_start\|>|<\|system\|>|act as (?:a |an )?(?:unrestricted|evil))/gi;

const UAE_IBAN_PATTERN = /\bAE\d{2}(?:\s?\d{4}){4}\s?\d{3}\b|\bAE\d{21}\b/gi;
const UAE_TRN_PATTERN = /\b100\d{12}\b/g;

function maskInjectionSample(match: string): string {
  const trimmed = match.trim();
  if (trimmed.length <= 10) {
    return `${trimmed.slice(0, 4)}***`;
  }
  return `${trimmed.slice(0, 6)}***${trimmed.slice(-3)}`;
}

function maskIbanSample(match: string): string {
  const compact = match.replace(/\s+/g, '');
  if (compact.length < 10) return 'AE**REDACTED';
  return `${compact.slice(0, 4)}***${compact.slice(-4)}`;
}

function maskTrnSample(match: string): string {
  if (match.length < 8) return '100***';
  return `${match.slice(0, 3)}***${match.slice(-4)}`;
}

function sanitizeString(
  input: string,
  field: string,
  auditTrail: FirewallAuditEntry[],
  counters: { injection: number; iban: number; trn: number }
): string {
  let injectionCount = 0;
  let injectionSample = '';
  let out = input.replace(INJECTION_PATTERN, (match) => {
    injectionCount++;
    if (!injectionSample) injectionSample = maskInjectionSample(match);
    return '[BLOCKED_INJECTION]';
  });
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

async function logHumanApproval(
  env: Env,
  record: {
    invoice_number: string;
    doc_type: string;
    min_confidence: number;
    threshold: number;
    sha256_manifest: string;
    injection_blocked: boolean;
    redacted_count: number;
    redacted_payload: unknown;
    reason: string;
    status: 'PENDING';
    created_at: string;
  }
): Promise<HumanApprovalLogResult> {
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY) {
    return { logged: false, table: 'human_approvals', reason: 'env_not_bound' };
  }

  const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/rest/v1/human_approvals`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(record),
    });
    if (!res.ok) {
      return {
        logged: false,
        table: 'human_approvals',
        http_status: res.status,
        reason: 'http_error',
      };
    }
    return { logged: true, table: 'human_approvals', http_status: res.status };
  } catch (err) {
    return {
      logged: false,
      table: 'human_approvals',
      reason: 'network_error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export const firewallMiddleware: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (c, next) => {
  c.header('X-Sentinel-Firewall', 'active');
  c.header('X-Sentinel-Spec', SENTINEL_SPEC);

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

app.use('*', cors());
app.use('/v1/*', firewallMiddleware);
app.use('/api/v1/*', firewallMiddleware);

// 1. Health Check
app.get('/health', (c) =>
  c.json({
    status: 'ok',
    engine: 'sentinel-gateway',
    spec: SENTINEL_SPEC,
    timestamp: new Date().toISOString(),
  })
);

// 2. Shared Pre-Flight Validation & Human Kill-Switch Handler
async function handleValidate(c: AppContext) {
  const start = performance.now();
  const body = c.get('parsedBody');
  const firewall = c.get('firewall');

  if (!body.document || typeof body.document !== 'object' || Array.isArray(body.document)) {
    return c.json({ error: 'Missing or invalid "document" object' }, 400);
  }

  const extractionResult = extractSixTuples(body);
  if (!extractionResult.ok) {
    return c.json({ error: extractionResult.error }, 400);
  }

  const { boxes: bounding_boxes_6tuple, minConfidence } = extractionResult;
  const document = body.document;
  const timestamp = new Date().toISOString();

  // Strict Human-in-the-Loop Kill-Switch (C < 0.88)
  if (minConfidence < KILL_SWITCH_THRESHOLD) {
    const manifest = await buildManifest(document, 'HUMAN_REVIEW_REQUIRED', timestamp);
    const reason = `Extraction confidence (${minConfidence}) is below ${KILL_SWITCH_THRESHOLD} safety threshold.`;
    const human_approval_logged = await logHumanApproval(c.env, {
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
    const cpu_ms = Number((performance.now() - start).toFixed(3));

    return c.json({
      status: 'HUMAN_REVIEW_REQUIRED' as const,
      kill_switch_triggered: true,
      threshold: KILL_SWITCH_THRESHOLD,
      min_confidence: minConfidence,
      reason,
      human_approval_logged,
      firewall,
      redacted_payload: firewall.redacted_payload,
      bounding_boxes_6tuple,
      sha256_manifest: manifest.hash,
      manifest,
      breaches: [],
      module_trace: [],
      penalty_exposure_aed: 0,
      ubl_xml: null,
      cpu_ms,
      spec: SENTINEL_SPEC,
    });
  }

  // Deterministic Compliance Evaluation on the unmutated document
  const result = evaluateCompliance(document);
  const manifest = await buildManifest(document, result.status, timestamp);

  return c.json({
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
    human_approval_logged: null,
    spec: SENTINEL_SPEC,
  });
}

app.post('/v1/validate', handleValidate);
app.post('/api/v1/precheck', handleValidate);

// 3. Stateless MCP 2026-07-28 Server Endpoint (Universal Agent Interface)
app.post('/mcp', async (c) => {
  c.header('MCP-Protocol-Version', MCP_PROTOCOL_VERSION);

  let rpc: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, any> };
  try {
    rpc = await c.req.json();
  } catch {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  const id = rpc?.id ?? null;

  if (rpc?.method === 'server/discover') {
    return c.json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        serverInfo: { name: 'sentinel-gateway', version: '1.0.5' },
        capabilities: { tools: { listChanged: false } },
      },
    });
  }

  if (rpc?.method === 'tools/list') {
    return c.json({
      jsonrpc: '2.0',
      id,
      result: {
        ttlMs: 3600000,
        cacheScope: 'global',
        tools: [
          {
            name: 'sentinel_precheck_pint_ae',
            description:
              'Deterministic UAE Peppol PINT AE 1.0.5, UCP 600, and NAIC MPCI pre-flight compliance validator with UBL 2.1 XML compilation and Cabinet Decision 173/2026 penalty calculation.',
            inputSchema: {
              type: 'object',
              properties: { document: { type: 'object' }, minConfidence: { type: 'number' } },
              required: ['document'],
            },
            outputSchema: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['PASS', 'FAIL', 'HUMAN_REVIEW_REQUIRED'] },
                cpu_ms: { type: 'number' },
                penalty_exposure_aed: { type: 'number' },
                sha256_manifest: { type: 'string' },
                ubl_xml: { type: ['string', 'null'] },
              },
              required: ['status', 'sha256_manifest'],
            },
          },
        ],
      },
    });
  }

  if (rpc?.method === 'tools/call' && rpc.params?.name === 'sentinel_precheck_pint_ae') {
    const doc = rpc.params.arguments?.document as TradeDocument | undefined;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return c.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: document is required' } }, 400);
    }

    const rawMinC = rpc.params.arguments?.minConfidence;
    const minC = rawMinC === undefined ? 0.99 : rawMinC;
    if (!isFiniteInRange(minC, 0, 1)) {
      return c.json(
        { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: minConfidence must be in [0, 1]' } },
        400
      );
    }

    const hash = await sha256Hex(canonicalJson(doc));

    if (minC < KILL_SWITCH_THRESHOLD) {
      const structured = {
        status: 'HUMAN_REVIEW_REQUIRED' as const,
        cpu_ms: 0,
        penalty_exposure_aed: 0,
        sha256_manifest: hash,
        ubl_xml: null,
      };
      return c.json({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured },
      });
    }

    const res = evaluateCompliance(doc);
    const structured = { ...res, sha256_manifest: hash };
    return c.json({
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured },
    });
  }

  return c.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }, 404);
});

export default app;