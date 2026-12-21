/**
 * @sentinel/sdk — Zero-dependency TypeScript/ESM client for Sentinel Gateway.
 * Uses Web APIs only (fetch, Headers, URLSearchParams, TextDecoder, FormData).
 */

export type PolicyPackId = 'fmc541' | 'ucp600' | 'pint-ae' | 'three-way-match' | (string & {});

export type RequestIdGenerator = () => string;

export interface SentinelClientOptions {
  /** Base URL of the Sentinel Gateway worker (trailing slashes are stripped). */
  baseUrl: string;
  /** Optional tenant API key (sent via `Authorization: Bearer <apiKey>`). */
  apiKey?: string;
  /** Optional default tenant UUID (sent via `X-Tenant-Id` and scoped params). */
  tenantId?: string;
  /** Custom fetch implementation (defaults to `globalThis.fetch`). */
  fetch?: typeof fetch;
  /** Optional extra headers merged into every request. */
  defaultHeaders?: Record<string, string>;
}

export interface RequestOptions {
  /** Idempotency key sent in the `Idempotency-Key` header. */
  idempotencyKey?: string;
  /** Optional request correlation ID sent in `X-Request-Id`. */
  requestId?: string;
  /** Optional per-request tenant override sent in `X-Tenant-Id`. */
  tenantId?: string;
  /** Optional `AbortSignal` to cancel the request. */
  signal?: AbortSignal;
  /** Additional per-request headers. */
  headers?: Record<string, string>;
}

export interface HealthResponse {
  status: string;
  engine: string;
  spec: string;
  timestamp: string;
}

export interface ValidationInput {
  rawText?: string;
  document: Record<string, unknown>;
  boundingBoxes?: Array<[number, number, number, number, number, number]>;
  extraction?: Array<{
    page: number;
    x: number;
    y: number;
    w: number;
    h: number;
    confidence: number;
    field?: string;
  }>;
  minConfidence?: number;
  tenantId?: string;
  tenant_id?: string;
  [key: string]: unknown;
}

export interface ValidationResponse {
  status: 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED';
  kill_switch_triggered: boolean;
  threshold: number;
  min_confidence: number;
  sha256_manifest: string;
  ubl_xml: string | null;
  breaches: Array<Record<string, unknown>>;
  module_trace: Array<Record<string, unknown>>;
  penalty_exposure_aed: number;
  spec: string;
  cpu_ms?: number;
  reason?: string;
  firewall?: Record<string, unknown>;
  redacted_payload?: unknown;
  bounding_boxes_6tuple?: Array<[number, number, number, number, number, number]>;
  manifest?: Record<string, unknown>;
  ledger?: Record<string, unknown>;
  human_approval_logged?: Record<string, unknown> | null;
  penalty_risk?: Record<string, unknown>;
  mandate_scope?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ClearingScanInput {
  pack_id?: PolicyPackId;
  packId?: PolicyPackId;
  mode?: 'teaser' | 'full';
  tier?: 'standard' | 'pro' | 'enterprise' | '149' | '299';
  pricing_tier?: string;
  tenant_id?: string;
  tenantId?: string;
  as_of_date?: string;
  asOfDate?: string;
  invoice?: Record<string, unknown>;
  document?: Record<string, unknown>;
  packet?: Record<string, unknown>;
  rawText?: string;
  raw_text?: string;
  extracted_tuples?: Array<Record<string, unknown>>;
  unlock_token?: string;
  run_id?: string;
  counter_verify_threshold_usd?: number;
  [key: string]: unknown;
}

export interface ClearingRunOptions extends RequestOptions {
  /** Optional `X-Unlock-Token` header for paid full-report unlocks. */
  unlockToken?: string;
}

export interface MerkleProof {
  leafIndex: number;
  treeSize: number;
  leafHash: string;
  rootHash: string;
  auditPath: string[];
  [key: string]: unknown;
}

export interface MerkleCheckpoint {
  treeSize: number;
  rootHash: string;
  timestamp: string;
  checkpointHash: string;
  signatureScheme: string;
  signature?: string | null;
  keyId?: string | null;
  [key: string]: unknown;
}

export interface ClearingRunResponse {
  ok: boolean;
  run_id: string;
  share_token: string;
  verify_url: string;
  share_url: string;
  certificate_url: string;
  export_url: string;
  pack_id: PolicyPackId;
  tenant_id: string | null;
  as_of_date: string;
  mode: 'teaser' | 'full';
  access_mode: 'teaser' | 'sandbox-open' | 'paid-verified';
  verdict: string;
  voidable: boolean;
  currency: string;
  total_exposure: number;
  policy_ir_hash: string;
  leaf_hash: string;
  leaf_index: number;
  merkle_proof: MerkleProof;
  checkpoint: MerkleCheckpoint;
  counter_verify: Record<string, unknown>;
  cpu_ms: number;
  disclaimer: string;
  findings?: Array<Record<string, unknown>>;
  advisories?: Array<Record<string, unknown>>;
  rule_trace?: Array<Record<string, unknown>>;
  artifacts?: Record<string, unknown>;
  rebuttals?: Record<string, unknown>;
  dispute_draft?: unknown | null;
  dispute_draft_locked?: boolean;
  total_unenforceable_usd?: number;
  unlock_price_usd?: number;
  roi_multiple?: number;
  visible_defects?: Array<Record<string, unknown>>;
  locked_defects_count?: number;
  locked_defects_preview?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface ExtractJsonInput {
  rawText?: string;
  text?: string;
  base64?: string;
  fileBase64?: string;
  mimeType?: string;
  filename?: string;
  tenantId?: string;
  docType?: string;
  [key: string]: unknown;
}

export type ExtractInput = ExtractJsonInput | FormData;

export interface ExtractResponse {
  ok: boolean;
  status: 'PASS' | 'FAIL' | 'HUMAN_REVIEW_REQUIRED';
  kill_switch_triggered: boolean;
  threshold: number;
  min_confidence: number;
  extracted_tuples: Array<Record<string, unknown>>;
  bounding_boxes_6tuple: Array<[number, number, number, number, number, number]>;
  sha256_manifest: string;
  ubl_xml: string | null;
  breaches: Array<Record<string, unknown>>;
  module_trace: Array<Record<string, unknown>>;
  penalty_exposure_aed: number;
  model_used: string;
  fallback_triggered: boolean;
  spec: string;
  [key: string]: unknown;
}

export interface BatchOptions extends RequestOptions {
  packId?: PolicyPackId;
  asOfDate?: string;
}

export interface BatchResponse {
  ok: boolean;
  as_of_date: string;
  summary: {
    total: number;
    passed: number;
    failed: number;
    advisory: number;
    voidable_count: number;
    currency_totals: Record<string, number>;
    pack_breakdown: Record<string, number>;
    cpu_ms: number;
  };
  results: Array<Record<string, unknown>>;
  disclaimer: string;
}

export interface PatternsResponse {
  ok: boolean;
  scope?: string;
  carriers?: Array<Record<string, unknown>>;
  total_fingerprints?: number;
  disclaimer: string;
  [key: string]: unknown;
}

export interface PacksResponse {
  ok: boolean;
  packs: Array<Record<string, unknown>>;
  bundleHash: string;
  snapshots: Array<Record<string, unknown>>;
  disclaimer: string;
}

export interface CompilePackInput {
  packIds?: string[];
  pack_ids?: string[];
}

export interface CompilePackResponse {
  ok: boolean;
  bundleHash: string;
  snapshots: Array<Record<string, unknown>>;
  packCount: number;
}

export interface ReplayRunOptions extends RequestOptions {
  targetPackId?: PolicyPackId;
  asOfDate?: string;
  payloadOverride?: Record<string, unknown>;
}

export interface ReplayRunResponse {
  ok: boolean;
  run_id: string;
  replay_as_of_date: string;
  target_pack_id: PolicyPackId;
  diff: Record<string, unknown>;
}

export interface VerifyProofInput {
  leaf_payload?: unknown;
  leafPayload?: unknown;
  proof?: MerkleProof;
  merkle_proof?: MerkleProof;
  checkpoint?: MerkleCheckpoint;
  publicKeyJwk?: JsonWebKey;
}

export interface VerifyProofResponse {
  ok: boolean;
  valid: boolean;
  proof_valid: boolean;
  checkpoint_valid: boolean | null;
  checkpoint_reason?: string;
}

export interface CheckpointResponse {
  ok: boolean;
  tree_size: number;
  root_hash: string;
  checkpoint: MerkleCheckpoint;
  signed_mode: string;
  consistency_proof?: Record<string, unknown>;
}

export interface VerifyConsistencyInput {
  firstSize?: number;
  first_size?: number;
  secondSize?: number;
  second_size?: number;
  firstRoot?: string;
  first_root?: string;
  secondRoot?: string;
  second_root?: string;
  consistencyPath?: string[] | Record<string, unknown>;
  consistency_path?: string[] | Record<string, unknown>;
  proof?: string[] | Record<string, unknown>;
}

export interface VerifyConsistencyResponse {
  ok: boolean;
  valid: boolean;
  first_size: number;
  second_size: number;
}

export interface ListApprovalsOptions extends RequestOptions {
  status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL';
  limit?: number;
}

export interface ApprovalsListResponse {
  ok: boolean;
  items: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface DecideApprovalInput {
  action: 'APPROVE' | 'REJECT';
  note?: string;
  decidedBy?: string;
  decided_by?: string;
  tenantId?: string;
  tenant_id?: string;
}

export interface DecideApprovalResponse {
  ok: boolean;
  decision_receipt_sha256?: string;
  approval?: Record<string, unknown>;
  firewall?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SlaAlertsResponse {
  ok: boolean;
  disclaimer: string;
  [key: string]: unknown;
}

export interface ListAuditOptions extends RequestOptions {
  limit?: number;
  offset?: number;
  packId?: PolicyPackId;
  verdict?: string;
}

export interface AuditListResponse {
  ok: boolean;
  items: Array<Record<string, unknown>>;
  pagination: {
    total: number;
    limit: number;
    offset: number;
    has_more: boolean;
  };
  disclaimer: string;
}

export interface WebhookEndpoint {
  id: string;
  tenant_id: string;
  url: string;
  events: string[];
  active: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface RegisterWebhookInput {
  tenantId?: string;
  tenant_id?: string;
  url: string;
  events?: string[];
  description?: string;
  secret?: string;
}

export interface RegisterWebhookResponse {
  ok: boolean;
  endpoint?: WebhookEndpoint;
  signing_secret?: string;
  persisted: boolean;
  reason?: string;
  error?: string;
}

export interface ListWebhooksResponse {
  ok: boolean;
  items: WebhookEndpoint[];
  persisted: boolean;
  reason?: string;
  error?: string;
}

export interface DeleteWebhookResponse {
  ok: boolean;
  deleted: boolean;
  persisted: boolean;
  reason?: string;
  error?: string;
}

export interface TestWebhookResponse {
  ok: boolean;
  delivery?: Record<string, unknown>;
  persisted: boolean;
  reason?: string;
  error?: string;
}

export interface AgentRunInput {
  taskId?: string;
  tenantId?: string;
  tenant_id?: string;
  packId?: 'fmc541' | 'ucp600' | 'pint-ae' | 'three-way-match' | 'auto';
  document?: Record<string, unknown>;
  invoice?: Record<string, unknown>;
  packet?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  rawText?: string;
  corridor?: Record<string, unknown>;
  boundingBoxes?: unknown;
  extraction?: unknown;
  minConfidence?: unknown;
  requiredFieldConfidences?: Record<string, unknown>;
  asOfDate?: string;
  includeCertificate?: boolean;
  goal?: string;
  stream?: boolean;
}

export type AgentEventType =
  | 'agent.plan'
  | 'agent.tool_call'
  | 'agent.tool_result'
  | 'agent.guardrail'
  | 'agent.self_correction'
  | 'agent.input_required'
  | 'agent.complete';

export interface AgentSseEvent {
  type: AgentEventType | string;
  taskId: string;
  step: number;
  timestamp: string;
  data: Record<string, unknown>;
}

export interface AgentRunResponse {
  ok: boolean;
  taskId: string;
  tenantId: string | null;
  packId: PolicyPackId;
  status: 'COMPLETED' | 'HUMAN_REVIEW_REQUIRED' | 'INPUT_REQUIRED' | 'CANCELED' | 'FAILED';
  verdict: string;
  voidable: boolean;
  killSwitchTriggered: boolean;
  minConfidence: number;
  threshold: number;
  totalExposure: number;
  currency: string;
  findings: Array<Record<string, unknown>>;
  merkleRoot: string | null;
  checkpoint: MerkleCheckpoint | null;
  inclusionProof: MerkleProof | null;
  eventChain: Array<Record<string, unknown>>;
  eventChainValid: boolean;
  trace: Array<Record<string, unknown>>;
  guardrailEvents: Array<Record<string, unknown>>;
  plannerUsed: string;
  modelUsed: string;
  fallbackTriggered: boolean;
  stepsExecuted: number;
  elapsedMs: number;
  [key: string]: unknown;
}

export interface A2aAgentCard {
  protocolVersion: string;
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
  canonicalization: string;
  cardSha256: string;
  signatureScheme: string;
  signature: string | null;
  keyId: string | null;
}

export interface A2aMessagePart {
  kind: 'text' | 'data';
  text?: string;
  data?: Record<string, unknown>;
}

export interface A2aSendMessageInput {
  id?: string | number;
  taskId?: string;
  tenantId?: string;
  tenant_id?: string;
  message: {
    role?: 'user' | 'agent';
    parts: A2aMessagePart[];
  };
}

export interface A2aJsonRpcResponse<T = Record<string, unknown>> {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

/**
 * Structured error thrown by `SentinelClient` on non-2xx HTTP responses
 * or JSON-RPC protocol errors.
 */
export class SentinelApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  readonly requestId: string | null;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    body?: unknown;
    requestId?: string | null;
  }) {
    super(params.message);
    this.name = 'SentinelApiError';
    this.status = params.status;
    this.code = params.code ?? `HTTP_${params.status}`;
    this.body = params.body ?? null;
    this.requestId = params.requestId ?? null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('SentinelClient requires a non-empty baseUrl.');
  }
  return trimmed.replace(/\/+$/, '');
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && String(v).length > 0) {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

function extractErrorDetails(body: unknown, status: number): { message: string; code: string } {
  if (isRecord(body)) {
    if (isRecord(body.error)) {
      const msg = typeof body.error.message === 'string' ? body.error.message : `Request failed with HTTP ${status}`;
      const code = body.error.code !== undefined ? String(body.error.code) : `HTTP_${status}`;
      return { message: msg, code };
    }
    const msg =
      typeof body.error === 'string' && body.error.trim()
        ? body.error.trim()
        : typeof body.message === 'string' && body.message.trim()
          ? body.message.trim()
          : `Request failed with HTTP ${status}`;
    const code =
      typeof body.code === 'string' && body.code.trim()
        ? body.code.trim()
        : typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim()
          : `HTTP_${status}`;
    return { message: msg, code };
  }
  if (typeof body === 'string' && body.trim()) {
    return { message: body.trim().slice(0, 240), code: `HTTP_${status}` };
  }
  return { message: `Request failed with HTTP ${status}`, code: `HTTP_${status}` };
}

/**
 * Pure Web-API parser for Server-Sent Events (`text/event-stream`).
 */
async function* parseSseStream<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flushBlock = (block: string): T | null => {
    const lines = block.split(/\r?\n/);
    let eventName = '';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const field = line.slice(0, colonIdx).trim();
      const rawVal = line.slice(colonIdx + 1);
      const value = rawVal.startsWith(' ') ? rawVal.slice(1) : rawVal;
      if (field === 'event') {
        eventName = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) return null;
    const dataText = dataLines.join('\n');
    try {
      const parsed = JSON.parse(dataText) as Record<string, unknown>;
      if (isRecord(parsed) && !parsed.type && eventName) {
        parsed.type = eventName;
      }
      return parsed as T;
    } catch {
      return {
        type: eventName || 'message',
        data: { raw: dataText },
      } as T;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Support both LF (\n\n) and CRLF (\r\n\r\n) event frame separators.
      let sepMatch = buffer.match(/\r?\n\r?\n/);
      while (sepMatch && sepMatch.index !== undefined) {
        const block = buffer.slice(0, sepMatch.index);
        buffer = buffer.slice(sepMatch.index + sepMatch[0].length);
        const event = flushBlock(block);
        if (event !== null) {
          yield event;
        }
        sepMatch = buffer.match(/\r?\n\r?\n/);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const trailing = flushBlock(buffer);
      if (trailing !== null) {
        yield trailing;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Typed client for the Sentinel Gateway Edge API.
 */
export class SentinelClient {
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly tenantId?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;

  constructor(options: SentinelClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.apiKey = options.apiKey?.trim() || undefined;
    this.tenantId = options.tenantId?.trim() || undefined;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.defaultHeaders = { ...(options.defaultHeaders ?? {}) };
  }

  private buildHeaders(opts?: RequestOptions, extra?: Record<string, string>): Headers {
    const headers = new Headers();
    for (const [k, v] of Object.entries(this.defaultHeaders)) {
      headers.set(k, v);
    }
    if (this.apiKey) {
      headers.set('Authorization', `Bearer ${this.apiKey}`);
    }
    const tenant = opts?.tenantId?.trim() || this.tenantId;
    if (tenant) {
      headers.set('X-Tenant-Id', tenant);
    }
    if (opts?.idempotencyKey?.trim()) {
      headers.set('Idempotency-Key', opts.idempotencyKey.trim());
    }
    if (opts?.requestId?.trim()) {
      headers.set('X-Request-Id', opts.requestId.trim());
    }
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        headers.set(k, v);
      }
    }
    if (opts?.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        headers.set(k, v);
      }
    }
    return headers;
  }

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    opts?: RequestOptions,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
    const headers = this.buildHeaders(opts, {
      Accept: 'application/json',
      ...(!isFormData && body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(extraHeaders ?? {}),
    });

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
      signal: opts?.signal,
    });

    const requestId = response.headers.get('X-Request-Id');
    const contentType = (response.headers.get('Content-Type') ?? '').toLowerCase();
    let parsed: unknown = null;

    if (contentType.includes('application/json')) {
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
    } else {
      const text = await response.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
    }

    if (!response.ok) {
      const { message, code } = extractErrorDetails(parsed, response.status);
      throw new SentinelApiError({
        message,
        status: response.status,
        code,
        body: parsed,
        requestId,
      });
    }

    return parsed as T;
  }

  /** `GET /health` — Check gateway status and active specification. */
  health(opts?: RequestOptions): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('GET', '/health', undefined, opts);
  }

  /** `POST /v1/validate` — Deterministic PINT AE / UCP 600 validation with C < 0.88 kill-switch. */
  validate(input: ValidationInput, opts?: RequestOptions): Promise<ValidationResponse> {
    const payload =
      this.tenantId && !input.tenantId && !input.tenant_id
        ? { ...input, tenantId: this.tenantId }
        : input;
    return this.requestJson<ValidationResponse>('POST', '/v1/validate', payload, opts);
  }

  /** `POST /v1/scan/fmc541` — FMC 46 CFR Part 541 scan (defaults to teaser mode). */
  scanFmc541(input: ClearingScanInput, opts?: ClearingRunOptions): Promise<ClearingRunResponse> {
    const extraHeaders = opts?.unlockToken ? { 'X-Unlock-Token': opts.unlockToken } : undefined;
    const payload =
      this.tenantId && !input.tenant_id && !input.tenantId
        ? { ...input, tenant_id: this.tenantId }
        : input;
    return this.requestJson<ClearingRunResponse>('POST', '/v1/scan/fmc541', payload, opts, extraHeaders);
  }

  /** `POST /v1/clear` — Unified trade clearing evaluation (full mode by default). */
  clear(input: ClearingScanInput, opts?: ClearingRunOptions): Promise<ClearingRunResponse> {
    const extraHeaders = opts?.unlockToken ? { 'X-Unlock-Token': opts.unlockToken } : undefined;
    const payload =
      this.tenantId && !input.tenant_id && !input.tenantId
        ? { ...input, tenant_id: this.tenantId }
        : input;
    return this.requestJson<ClearingRunResponse>('POST', '/v1/clear', payload, opts, extraHeaders);
  }

  /** `POST /v1/clear/auto` — Auto-clearing evaluation with counter-verification & Merkle proof. */
  clearAuto(input: ClearingScanInput, opts?: ClearingRunOptions): Promise<ClearingRunResponse> {
    const extraHeaders = opts?.unlockToken ? { 'X-Unlock-Token': opts.unlockToken } : undefined;
    const payload =
      this.tenantId && !input.tenant_id && !input.tenantId
        ? { ...input, tenant_id: this.tenantId }
        : input;
    return this.requestJson<ClearingRunResponse>('POST', '/v1/clear/auto', payload, opts, extraHeaders);
  }

  /** `POST /v1/extract` — Multimodal Gemini 6-tuple extraction (JSON or FormData). */
  extract(input: ExtractInput, opts?: RequestOptions): Promise<ExtractResponse> {
    if (typeof FormData !== 'undefined' && input instanceof FormData) {
      return this.requestJson<ExtractResponse>('POST', '/v1/extract', input, opts);
    }
    const jsonInput = input as ExtractJsonInput;
    const payload =
      this.tenantId && !jsonInput.tenantId
        ? { ...jsonInput, tenantId: this.tenantId }
        : jsonInput;
    return this.requestJson<ExtractResponse>('POST', '/v1/extract', payload, opts);
  }

  /** `POST /v1/batch` — Deterministic batch policy evaluation (up to 50 documents). */
  batch(documents: Array<Record<string, unknown>>, opts?: BatchOptions): Promise<BatchResponse> {
    const tenant = opts?.tenantId?.trim() || this.tenantId;
    const body: Record<string, unknown> = {
      documents,
      ...(opts?.packId ? { pack_id: opts.packId } : {}),
      ...(opts?.asOfDate ? { as_of_date: opts.asOfDate } : {}),
      ...(tenant ? { tenant_id: tenant } : {}),
    };
    return this.requestJson<BatchResponse>('POST', '/v1/batch', body, opts);
  }

  /** `GET /v1/patterns` — Zero-PII carrier defect pattern matrix. */
  listPatterns(tenantId?: string, opts?: RequestOptions): Promise<PatternsResponse> {
    const tenant = tenantId?.trim() || this.tenantId;
    const qs = buildQuery({ tenant_id: tenant });
    return this.requestJson<PatternsResponse>('GET', `/v1/patterns${qs}`, undefined, opts);
  }

  /** `GET /v1/packs` — List registered policy packs and canonical RFC 8785 IR snapshots. */
  listPacks(opts?: RequestOptions): Promise<PacksResponse> {
    return this.requestJson<PacksResponse>('GET', '/v1/packs', undefined, opts);
  }

  /** `POST /v1/packs/compile` — Compile selected policy packs into a canonical IR bundleHash. */
  compilePack(packSpec: CompilePackInput = {}, opts?: RequestOptions): Promise<CompilePackResponse> {
    return this.requestJson<CompilePackResponse>('POST', '/v1/packs/compile', packSpec, opts);
  }

  /** `POST /v1/runs/:id/replay` — Zero-LLM-cost Shadow Policy Diff replay. */
  replayRun(runId: string, opts?: ReplayRunOptions): Promise<ReplayRunResponse> {
    const body: Record<string, unknown> = {
      ...(opts?.targetPackId ? { target_pack_id: opts.targetPackId } : {}),
      ...(opts?.asOfDate ? { as_of_date: opts.asOfDate } : {}),
      ...(opts?.payloadOverride ? { payload_override: opts.payloadOverride } : {}),
    };
    return this.requestJson<ReplayRunResponse>(
      'POST',
      `/v1/runs/${encodeURIComponent(runId)}/replay`,
      body,
      opts
    );
  }

  /** Returns the standalone offline HTML5 Evidence Certificate URL for a run. */
  getCertificateUrl(runId: string): string {
    return `${this.baseUrl}/v1/runs/${encodeURIComponent(runId)}/certificate.html`;
  }

  /** `POST /v1/proofs/verify` — Verify an RFC 6962 Merkle inclusion proof and optional checkpoint. */
  verifyProof(input: VerifyProofInput, opts?: RequestOptions): Promise<VerifyProofResponse> {
    return this.requestJson<VerifyProofResponse>('POST', '/v1/proofs/verify', input, opts);
  }

  /** `GET /v1/transparency/checkpoint` — Fetch the current RFC 6962 transparency log checkpoint. */
  getCheckpoint(consistencyFrom?: number, opts?: RequestOptions): Promise<CheckpointResponse> {
    const qs = buildQuery({ consistency_from: consistencyFrom });
    return this.requestJson<CheckpointResponse>('GET', `/v1/transparency/checkpoint${qs}`, undefined, opts);
  }

  /** `POST /v1/transparency/verify-consistency` — Verify an RFC 6962 append-only consistency proof. */
  verifyConsistency(
    input: VerifyConsistencyInput,
    opts?: RequestOptions
  ): Promise<VerifyConsistencyResponse> {
    return this.requestJson<VerifyConsistencyResponse>(
      'POST',
      '/v1/transparency/verify-consistency',
      input,
      opts
    );
  }

  /** `GET /v1/approvals` — List Human-in-the-Loop approval queue entries. */
  listApprovals(opts?: ListApprovalsOptions): Promise<ApprovalsListResponse> {
    const tenant = opts?.tenantId?.trim() || this.tenantId;
    const qs = buildQuery({
      status: opts?.status,
      tenantId: tenant,
      limit: opts?.limit,
    });
    return this.requestJson<ApprovalsListResponse>('GET', `/v1/approvals${qs}`, undefined, opts);
  }

  /** `POST /v1/approvals/:id/decide` — Approve or reject a PENDING HITL review entry. */
  decideApproval(
    id: string,
    input: DecideApprovalInput,
    opts?: RequestOptions
  ): Promise<DecideApprovalResponse> {
    const tenant = input.tenantId ?? input.tenant_id ?? opts?.tenantId ?? this.tenantId;
    const body = tenant ? { ...input, tenantId: tenant } : input;
    return this.requestJson<DecideApprovalResponse>(
      'POST',
      `/v1/approvals/${encodeURIComponent(id)}/decide`,
      body,
      opts
    );
  }

  /** `GET /v1/sla/alerts` — Fetch statutory and operational SLA urgency buckets. */
  listSlaAlerts(opts?: RequestOptions & { asOfDate?: string }): Promise<SlaAlertsResponse> {
    const tenant = opts?.tenantId?.trim() || this.tenantId;
    const qs = buildQuery({ tenant_id: tenant, as_of_date: opts?.asOfDate });
    return this.requestJson<SlaAlertsResponse>('GET', `/v1/sla/alerts${qs}`, undefined, opts);
  }

  /** `GET /v1/audit` — Paginated zero-PII run ledger with optional UUID tenant scoping. */
  listAudit(opts?: ListAuditOptions): Promise<AuditListResponse> {
    const tenant = opts?.tenantId?.trim() || this.tenantId;
    const qs = buildQuery({
      tenant_id: tenant,
      limit: opts?.limit,
      offset: opts?.offset,
      pack_id: opts?.packId,
      verdict: opts?.verdict,
    });
    return this.requestJson<AuditListResponse>('GET', `/v1/audit${qs}`, undefined, opts);
  }

  /** `GET /v1/webhooks` — List tenant-scoped outbound webhook endpoints. */
  listWebhooks(tenantId?: string, opts?: RequestOptions): Promise<ListWebhooksResponse> {
    const tenant = tenantId?.trim() || this.tenantId;
    const qs = buildQuery({ tenantId: tenant });
    return this.requestJson<ListWebhooksResponse>(
      'GET',
      `/v1/webhooks${qs}`,
      undefined,
      { ...opts, tenantId: tenant }
    );
  }

  /** `POST /v1/webhooks` — Register a tenant-scoped outbound HTTPS webhook endpoint. */
  registerWebhook(input: RegisterWebhookInput, opts?: RequestOptions): Promise<RegisterWebhookResponse> {
    const tenant = input.tenantId ?? input.tenant_id ?? opts?.tenantId ?? this.tenantId;
    const body = {
      ...input,
      ...(tenant ? { tenantId: tenant } : {}),
    };
    return this.requestJson<RegisterWebhookResponse>(
      'POST',
      '/v1/webhooks',
      body,
      { ...opts, tenantId: tenant }
    );
  }

  /** `DELETE /v1/webhooks/:id` — Delete a tenant-owned outbound webhook endpoint. */
  deleteWebhook(
    id: string,
    tenantId?: string,
    opts?: RequestOptions
  ): Promise<DeleteWebhookResponse> {
    const tenant = tenantId?.trim() || this.tenantId;
    const qs = buildQuery({ tenantId: tenant });
    return this.requestJson<DeleteWebhookResponse>(
      'DELETE',
      `/v1/webhooks/${encodeURIComponent(id)}${qs}`,
      undefined,
      { ...opts, tenantId: tenant }
    );
  }

  /** `POST /v1/webhooks/:id/test` — Trigger a signed `webhook.test` delivery. */
  testWebhook(
    id: string,
    tenantId?: string,
    opts?: RequestOptions
  ): Promise<TestWebhookResponse> {
    const tenant = tenantId?.trim() || this.tenantId;
    return this.requestJson<TestWebhookResponse>(
      'POST',
      `/v1/webhooks/${encodeURIComponent(id)}/test`,
      tenant ? { tenantId: tenant } : {},
      { ...opts, tenantId: tenant }
    );
  }

  /** `POST /v1/agent/run` (JSON) — Execute a bounded autonomous compliance agent task. */
  runAgent(input: AgentRunInput, opts?: RequestOptions): Promise<AgentRunResponse> {
    const tenant = input.tenantId ?? input.tenant_id ?? opts?.tenantId ?? this.tenantId;
    const payload: AgentRunInput = {
      ...input,
      stream: false,
      ...(tenant ? { tenantId: tenant } : {}),
    };
    return this.requestJson<AgentRunResponse>('POST', '/v1/agent/run', payload, opts);
  }

  /** `POST /v1/agent/run` (SSE) — Stream real `text/event-stream` events from the agent orchestrator. */
  async *streamAgent(
    input: AgentRunInput,
    opts?: RequestOptions
  ): AsyncGenerator<AgentSseEvent, void, undefined> {
    const tenant = input.tenantId ?? input.tenant_id ?? opts?.tenantId ?? this.tenantId;
    const payload: AgentRunInput = {
      ...input,
      stream: true,
      ...(tenant ? { tenantId: tenant } : {}),
    };

    const headers = this.buildHeaders(opts, {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    });

    const response = await this.fetchImpl(`${this.baseUrl}/v1/agent/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: opts?.signal,
    });

    const requestId = response.headers.get('X-Request-Id');
    if (!response.ok) {
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = await response.text().catch(() => null);
      }
      const { message, code } = extractErrorDetails(body, response.status);
      throw new SentinelApiError({
        message,
        status: response.status,
        code,
        body,
        requestId,
      });
    }

    if (!response.body) {
      throw new SentinelApiError({
        message: 'SSE response did not include a readable body stream.',
        status: response.status,
        code: 'EMPTY_SSE_STREAM',
        requestId,
      });
    }

    yield* parseSseStream<AgentSseEvent>(response.body);
  }

  /** `POST /v1/agent/runs/:id/resume` — Resume a paused agent task with additional evidence. */
  resumeAgent(
    runId: string,
    input: Partial<AgentRunInput>,
    opts?: RequestOptions
  ): Promise<AgentRunResponse> {
    const tenant = input.tenantId ?? input.tenant_id ?? opts?.tenantId ?? this.tenantId;
    const payload = tenant ? { ...input, tenantId: tenant } : input;
    return this.requestJson<AgentRunResponse>(
      'POST',
      `/v1/agent/runs/${encodeURIComponent(runId)}/resume`,
      payload,
      opts
    );
  }

  /** `GET /v1/agent/runs/:id` — Fetch an agent task record by ID with optional tenant scoping. */
  getAgentRun(
    runId: string,
    tenantId?: string,
    opts?: RequestOptions
  ): Promise<AgentRunResponse> {
    const tenant = tenantId?.trim() || this.tenantId;
    const qs = buildQuery({ tenantId: tenant });
    return this.requestJson<AgentRunResponse>(
      'GET',
      `/v1/agent/runs/${encodeURIComponent(runId)}${qs}`,
      undefined,
      { ...opts, tenantId: tenant }
    );
  }

  /** `GET /.well-known/agent-card.json` — Fetch the canonical A2A v1.0 Agent Card. */
  getAgentCard(opts?: RequestOptions): Promise<A2aAgentCard> {
    return this.requestJson<A2aAgentCard>('GET', '/.well-known/agent-card.json', undefined, opts);
  }

  /** `POST /a2a` (`SendMessage`) — Send a JSON-RPC 2.0 A2A v1.0 task message. */
  async a2aSendMessage(
    input: A2aSendMessageInput,
    opts?: RequestOptions
  ): Promise<A2aJsonRpcResponse> {
    const tenant = input.tenantId ?? input.tenant_id ?? opts?.tenantId ?? this.tenantId;
    const params: Record<string, unknown> = {
      message: {
        role: input.message.role ?? 'user',
        parts: input.message.parts,
      },
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(tenant ? { tenant_id: tenant } : {}),
    };
    const envelope = {
      jsonrpc: '2.0' as const,
      id: input.id ?? 1,
      method: 'SendMessage',
      params,
    };

    const res = await this.requestJson<A2aJsonRpcResponse>('POST', '/a2a', envelope, opts);
    if (res.error) {
      throw new SentinelApiError({
        message: res.error.message,
        status: 400,
        code: String(res.error.code),
        body: res,
      });
    }
    return res;
  }
}
