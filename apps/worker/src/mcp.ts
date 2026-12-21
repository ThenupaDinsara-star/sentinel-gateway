/**
 * Stateless MCP 2026-07-28 router with:
 * - POST-only enforcement (GET/DELETE -> 405)
 * - Zero sessions (Mcp-Session-Id -> 400)
 * - No initialize handshake (400)
 * - `-32022 UnsupportedProtocolVersionError` for invalid/missing protocol version
 * - `-32020 HeaderMismatchError` for missing/mismatched Mcp-Method / Mcp-Name
 * - Deterministic `CacheableResult` metadata (`ttlMs`, `cacheScope: 'global'`, `cacheKey`)
 * - MRTR (`input_required` + `trace_handle`) on missing fields or confidence < 0.88
 * - 5 advertised tools + unadvertised alias `sentinel_precheck_pint_ae`
 * - MCP Apps UI Resource `ui://sentinel/clearing-receipt` (`text/html;profile=mcp-app`)
 */

import { Hono } from 'hono';
import {
  compileUblXml,
  createSha256Manifest,
  evaluateCompliance,
  PINT_AE_SPEC,
  type TradeDocument,
} from '../../../packages/core/src/index';
import { evaluatePolicyPack } from '../../../packages/core/src/solver';
import {
  computeFmc541Clocks,
  fmc541Pack,
  type Fmc541Invoice,
} from '../../../packages/core/src/packs/fmc541';
import {
  verifyInclusionProof,
  type InclusionProof,
} from '../../../packages/core/src/transparencyLog';
import { jcsSha256Hex } from '../../../packages/core/src/jcs';
import { detectAndStripInjections } from '../../../packages/core/src/arena';
import { auditHashRedactPii } from '../../../packages/core/src/defenseV2';
import {
  listHumanApprovals,
  logHumanApproval,
  persistComplianceManifest,
  type LedgerEnv,
} from './ledger';
import {
  CONFIDENCE_KILL_SWITCH_THRESHOLD,
  computeMinConfidence,
} from './agent/guardrails';

export const MCP_PROTOCOL_VERSION = '2026-07-28' as const;
export const MCP_ERR_HEADER_MISMATCH = -32020 as const;
export const MCP_ERR_UNSUPPORTED_PROTOCOL = -32022 as const;
export const MCP_DISCOVERY_TTL_MS = 3_600_000 as const;
export const MCP_TOOL_CACHE_TTL_MS = 300_000 as const;
export const MCP_RECEIPT_RESOURCE_URI = 'ui://sentinel/clearing-receipt' as const;
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const;

export interface McpEnv extends LedgerEnv {
  GEMINI_API_KEY?: string;
}

const FORBIDDEN_HANDSHAKE_METHODS = new Set([
  'initialize',
  'initialized',
  'notifications/initialized',
]);

export const MCP_ADVERTISED_TOOLS = [
  {
    name: 'validate_trade_document',
    description: 'Evaluates UAE Peppol PINT AE 1.0.5 MOD_01-MOD_13 compliance with fail-closed C < 0.88 kill-switch and SHA-256 manifest.',
    inputSchema: {
      type: 'object',
      properties: {
        document: { type: 'object' },
        boundingBoxes: { type: 'array' },
        minConfidence: { type: 'number' },
      },
      required: ['document'],
    },
  },
  {
    name: 'compile_ubl_xml',
    description: 'Compiles deterministic UBL 2.1 XML when a trade document passes MOD_01-MOD_13 and C >= 0.88.',
    inputSchema: {
      type: 'object',
      properties: {
        document: { type: 'object' },
        boundingBoxes: { type: 'array' },
        minConfidence: { type: 'number' },
      },
      required: ['document'],
    },
  },
  {
    name: 'scan_fmc541_invoice',
    description: 'Audits ocean demurrage/detention invoices against 46 CFR Part 541 (§ 541.6, § 541.7, § 541.8).',
    inputSchema: {
      type: 'object',
      properties: {
        invoice: { type: 'object' },
        asOfDate: { type: 'string' },
        minConfidence: { type: 'number' },
      },
      required: ['invoice'],
    },
  },
  {
    name: 'verify_merkle_proof',
    description: 'Independently verifies an RFC 6962 domain-separated Merkle inclusion proof for a leaf payload.',
    inputSchema: {
      type: 'object',
      properties: {
        leafPayload: {},
        proof: { type: 'object' },
      },
      required: ['leafPayload', 'proof'],
    },
  },
  {
    name: 'list_human_approvals',
    description: 'Lists Human-in-the-Loop approval queue rows scoped by status and optional UUID tenantId.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'ALL'] },
        tenantId: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
] as const;

export const MCP_RECEIPT_CSP =
  "default-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'";

/**
 * Generates the static MCP Apps clearing receipt HTML resource.
 * Strictly zero emojis, zero external connections, zero HTML comments or script tags.
 */
function renderClearingReceiptHtml(): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${MCP_RECEIPT_CSP}">`,
    '<title>Sentinel Clearing Receipt</title>',
    '<style>',
    ':root{color-scheme:dark;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
    'body{margin:0;padding:16px;background:#0a0b0e;color:#e5e7eb}',
    '.card{border:1px solid #232730;border-radius:10px;padding:16px;background:#111319;max-width:640px}',
    '.hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1f2430;padding-bottom:10px;margin-bottom:12px}',
    '.title{font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#f3f4f6}',
    '.badge{font-size:11px;padding:3px 8px;border-radius:4px;border:1px solid #334155;background:#161b24;color:#cbd5e1}',
    '.grid{display:grid;grid-template-columns:160px 1fr;gap:6px 12px;font-size:12px}',
    '.k{color:#9ca3af}.v{color:#f9fafb;word-break:break-all}',
    '.note{margin-top:12px;padding-top:10px;border-top:1px solid #1f2430;font-size:11px;color:#94a3b8}',
    '</style>',
    '</head>',
    '<body>',
    '<section class="card" role="region" aria-label="Sentinel Clearing Receipt">',
    '<div class="hdr">',
    '<span class="title">Sentinel Clearing Receipt</span>',
    '<span class="badge">MCP-2026-07-28</span>',
    '</div>',
    '<div class="grid">',
    '<div class="k">Protocol</div><div class="v">Stateless MCP 2026-07-28</div>',
    '<div class="k">Spec</div><div class="v">PINT-AE-1.0.5 / FMC 46 CFR 541 / UCP 600</div>',
    '<div class="k">Kill-Switch</div><div class="v">Fail-closed when C &lt; 0.88</div>',
    '<div class="k">Integrity</div><div class="v">RFC 6962 Domain-Separated SHA-256 Merkle</div>',
    '<div class="k">Security Policy</div><div class="v">connect-src none (offline isolated card)</div>',
    '</div>',
    '<p class="note">Render structuredContent fields from validate_trade_document, compile_ubl_xml, scan_fmc541_invoice, or verify_merkle_proof into this receipt template. Plain-text fallback is provided alongside this resource.</p>',
    '</section>',
    '</body>',
    '</html>',
  ].join('\n');
}

const CLEARING_RECEIPT_PLAIN_TEXT = [
  'SENTINEL CLEARING RECEIPT',
  'Protocol: Stateless MCP 2026-07-28',
  'Spec: PINT-AE-1.0.5 / FMC 46 CFR 541 / UCP 600',
  'Kill-Switch: Fail-closed when C < 0.88',
  'Integrity: RFC 6962 Domain-Separated SHA-256 Merkle',
  'CSP: connect-src none',
].join('\n');

function setStatelessHeaders(headers: Headers): void {
  headers.set('Mcp-Protocol-Version', MCP_PROTOCOL_VERSION);
  headers.set('X-Sentinel-Stateless', 'true');
  headers.set('X-Sentinel-Firewall', 'active');
  headers.set('X-Sentinel-Spec', PINT_AE_SPEC);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

async function buildCacheMeta(scopeKey: string, payload: unknown, ttlMs: number = MCP_TOOL_CACHE_TTL_MS) {
  const hash = await jcsSha256Hex({ scopeKey, payload });
  return {
    ttlMs,
    cacheScope: 'global' as const,
    cacheKey: `sentinel:${scopeKey}:${hash.slice(0, 24)}`,
  };
}

/**
 * Builds an MRTR `input_required` response object with a resumable `trace_handle`.
 */
function buildMrtrResult(
  missingFields: string[],
  reason: string,
  extra: Record<string, unknown> = {}
) {
  const traceHandle = `mrtr-${crypto.randomUUID()}`;
  const structured = {
    status: 'input_required',
    trace_handle: traceHandle,
    missing_fields: missingFields,
    required_confidence: CONFIDENCE_KILL_SWITCH_THRESHOLD,
    reason,
    ...extra,
  };
  return {
    isError: false,
    content: [{ type: 'text', text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

export interface McpRouterDeps {
  runEdgeFirewall?: (payload: Record<string, unknown>) => {
    injection_blocked: boolean;
    injection_count: number;
    pii_iban_count: number;
    pii_trn_count: number;
    redacted_count: number;
    raw_text_sanitized: string;
    redacted_payload: unknown;
    audit_trail: Array<Record<string, unknown>>;
  };
  extractSixTuples?: (
    body: Record<string, unknown>
  ) => { ok: true; boxes: Array<[number, number, number, number, number, number]>; minConfidence: number } | { ok: false; error: string };
}

/**
 * Creates a standalone Hono router serving the upgraded Stateless MCP `2026-07-28` contract.
 */
export function createMcpRouter(deps: McpRouterDeps = {}) {
  const router = new Hono<{ Bindings: McpEnv }>();

  const rejectNonPost = (c: { header: (k: string, v: string) => void; json: (d: unknown, s: 405) => Response }) => {
    c.header('Mcp-Protocol-Version', MCP_PROTOCOL_VERSION);
    c.header('X-Sentinel-Stateless', 'true');
    c.header('X-Sentinel-Firewall', 'active');
    c.header('X-Sentinel-Spec', PINT_AE_SPEC);
    c.header('Allow', 'POST');
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message:
            'Method Not Allowed: Sentinel Gateway enforces stateless POST-only MCP 2026-07-28. GET and DELETE are forbidden.',
        },
      },
      405
    );
  };

  router.get('/mcp', rejectNonPost);
  router.delete('/mcp', rejectNonPost);

  router.post('/mcp', async (c) => {
    const start = performance.now();
    setStatelessHeaders(c.res.headers);
    c.header('Mcp-Protocol-Version', MCP_PROTOCOL_VERSION);
    c.header('X-Sentinel-Stateless', 'true');
    c.header('X-Sentinel-Firewall', 'active');
    c.header('X-Sentinel-Spec', PINT_AE_SPEC);

    // 1. Zero sessions permitted.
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

    // 2. Protocol version validation -> -32022 UnsupportedProtocolVersionError.
    const protocolVersion = c.req.header('Mcp-Protocol-Version');
    if (protocolVersion !== MCP_PROTOCOL_VERSION) {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: MCP_ERR_UNSUPPORTED_PROTOCOL,
            message: `UnsupportedProtocolVersionError: Expected Mcp-Protocol-Version "${MCP_PROTOCOL_VERSION}", received "${protocolVersion ?? ''}".`,
            data: { expected: MCP_PROTOCOL_VERSION, received: protocolVersion ?? null },
          },
        },
        400
      );
    }

    // 3. Parse JSON-RPC 2.0 body.
    let rawRpc: unknown;
    try {
      rawRpc = await c.req.json();
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }

    if (!isRecord(rawRpc)) {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: expected JSON-RPC 2.0 object.' } },
        400
      );
    }

    const id =
      typeof rawRpc.id === 'string' || typeof rawRpc.id === 'number' || rawRpc.id === null
        ? rawRpc.id
        : null;
    if (rawRpc.jsonrpc !== '2.0' || typeof rawRpc.method !== 'string' || rawRpc.method.trim().length === 0) {
      return c.json(
        { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request: jsonrpc must be "2.0" and method non-empty.' } },
        400
      );
    }

    const method = rawRpc.method;
    const params = isRecord(rawRpc.params) ? rawRpc.params : {};
    const headerMethod = c.req.header('Mcp-Method')?.trim() ?? '';
    const headerName = c.req.header('Mcp-Name')?.trim() ?? '';

    // 4. Reject initialize handshake.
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

    // 5. Header/body parity -> -32020 HeaderMismatchError.
    if (headerMethod.length === 0 || headerMethod !== method) {
      return c.json(
        {
          jsonrpc: '2.0',
          id,
          error: {
            code: MCP_ERR_HEADER_MISMATCH,
            message: `HeaderMismatchError: Mcp-Method header ("${headerMethod}") does not match JSON-RPC method ("${method}").`,
            data: { header: 'Mcp-Method', expected: method, received: headerMethod || null },
          },
        },
        400
      );
    }

    if (headerName.length === 0) {
      return c.json(
        {
          jsonrpc: '2.0',
          id,
          error: {
            code: MCP_ERR_HEADER_MISMATCH,
            message: 'HeaderMismatchError: Missing or empty Mcp-Name header.',
            data: { header: 'Mcp-Name', received: null },
          },
        },
        400
      );
    }

    // --- Method dispatch ---

    if (method === 'server/discover') {
      const cache = await buildCacheMeta('server-discover', {
        version: MCP_PROTOCOL_VERSION,
        spec: PINT_AE_SPEC,
        tools: MCP_ADVERTISED_TOOLS.map((t) => t.name),
      }, MCP_DISCOVERY_TTL_MS);

      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          stateless: true,
          sessionRequired: false,
          initializeRequired: false,
          serverInfo: { name: 'sentinel-gateway', version: '2.0.0', spec: PINT_AE_SPEC },
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            discovery: cache,
          },
          cache,
          ttlMs: cache.ttlMs,
          cacheScope: cache.cacheScope,
          cacheKey: cache.cacheKey,
          requiredHeaders: ['Mcp-Protocol-Version', 'Mcp-Method', 'Mcp-Name'],
          tools: MCP_ADVERTISED_TOOLS.map((t) => t.name),
          resources: [MCP_RECEIPT_RESOURCE_URI],
        },
      });
    }

    if (method === 'tools/list') {
      const cache = await buildCacheMeta('tools-list', MCP_ADVERTISED_TOOLS, MCP_DISCOVERY_TTL_MS);
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          cache,
          ttlMs: cache.ttlMs,
          cacheScope: cache.cacheScope,
          cacheKey: cache.cacheKey,
          tools: MCP_ADVERTISED_TOOLS,
        },
      });
    }

    if (method === 'resources/list') {
      const cache = await buildCacheMeta('resources-list', [MCP_RECEIPT_RESOURCE_URI], MCP_DISCOVERY_TTL_MS);
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          cache,
          ttlMs: cache.ttlMs,
          cacheScope: cache.cacheScope,
          cacheKey: cache.cacheKey,
          resources: [
            {
              uri: MCP_RECEIPT_RESOURCE_URI,
              name: 'Sentinel Clearing Receipt',
              description: 'Zero-network isolated HTML receipt card for MCP Apps hosts with plain-text fallback.',
              mimeType: MCP_APP_MIME_TYPE,
              _meta: {
                ui: {
                  csp: {
                    policy: MCP_RECEIPT_CSP,
                    connectDomains: [],
                    resourceDomains: [],
                    frameDomains: [],
                  },
                },
              },
            },
          ],
        },
      });
    }

    if (method === 'resources/read') {
      const uri = typeof params.uri === 'string' ? params.uri.trim() : '';
      if (uri !== MCP_RECEIPT_RESOURCE_URI) {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Resource not found: ${uri}` },
          },
          404
        );
      }

      const html = renderClearingReceiptHtml();
      const cache = await buildCacheMeta('resource-clearing-receipt', uri, MCP_DISCOVERY_TTL_MS);
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          cache,
          ttlMs: cache.ttlMs,
          cacheScope: cache.cacheScope,
          cacheKey: cache.cacheKey,
          contents: [
            {
              uri: MCP_RECEIPT_RESOURCE_URI,
              mimeType: MCP_APP_MIME_TYPE,
              text: html,
              _meta: {
                ui: {
                  csp: {
                    policy: MCP_RECEIPT_CSP,
                    connectDomains: [],
                    resourceDomains: [],
                    frameDomains: [],
                  },
                  fallbackText: CLEARING_RECEIPT_PLAIN_TEXT,
                },
              },
            },
          ],
          fallbackText: CLEARING_RECEIPT_PLAIN_TEXT,
        },
      });
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      if (headerName !== toolName) {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: {
              code: MCP_ERR_HEADER_MISMATCH,
              message: `HeaderMismatchError: Mcp-Name header ("${headerName}") does not match params.name ("${toolName}").`,
              data: { header: 'Mcp-Name', expected: toolName, received: headerName },
            },
          },
          400
        );
      }

      const args = isRecord(params.arguments) ? params.arguments : {};
      const firewall = deps.runEdgeFirewall ? deps.runEdgeFirewall(args) : null;
      const injectionCheck = firewall
        ? { blocked: firewall.injection_blocked, count: firewall.injection_count }
        : detectAndStripInjections(JSON.stringify(args));
      c.header('X-Sentinel-Injection-Blocked', injectionCheck.blocked ? 'true' : 'false');

      // Tool 1 & alias: validate_trade_document / sentinel_precheck_pint_ae
      if (toolName === 'validate_trade_document' || toolName === 'sentinel_precheck_pint_ae') {
        const doc = args.document;
        if (!isRecord(doc)) {
          return c.json({
            jsonrpc: '2.0',
            id,
            result: buildMrtrResult(['document'], 'Required field "document" is missing.'),
          });
        }

        const tupleResult = deps.extractSixTuples ? deps.extractSixTuples(args) : null;
        const boundingBoxes6Tuple = tupleResult && tupleResult.ok ? tupleResult.boxes : [];

        const hasConfSignal =
          args.minConfidence !== undefined ||
          args.boundingBoxes !== undefined ||
          args.extraction !== undefined;
        const confInfo = hasConfSignal
          ? computeMinConfidence({
              minConfidence: args.minConfidence,
              boundingBoxes: args.boundingBoxes,
              extraction: args.extraction,
            })
          : { minConfidence: 0.99, lowConfidenceFields: [] };

        if (confInfo.minConfidence < CONFIDENCE_KILL_SWITCH_THRESHOLD) {
          const evalStart = performance.now();
          const manifest = await createSha256Manifest(doc as unknown as TradeDocument, 'HUMAN_REVIEW_REQUIRED');
          const evalCpuMs = Number((performance.now() - evalStart).toFixed(3));
          const redacted = await auditHashRedactPii(JSON.stringify(doc));
          const humanApproval = await logHumanApproval(c.env, {
            invoice_number: String(doc.invoiceNumber ?? ''),
            doc_type: String(doc.docType ?? 'PINT_AE_INVOICE'),
            min_confidence: confInfo.minConfidence,
            threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
            sha256_manifest: manifest.hash,
            injection_blocked: injectionCheck.blocked,
            redacted_count: firewall
              ? firewall.redacted_count + firewall.injection_count
              : redacted.ibanCount + redacted.trnCount + injectionCheck.count,
            redacted_payload: firewall ? firewall.redacted_payload : redacted.sanitized,
            reason: `Confidence (${confInfo.minConfidence}) is below ${CONFIDENCE_KILL_SWITCH_THRESHOLD} threshold.`,
            status: 'PENDING',
          });
          const ledger = await persistComplianceManifest(c.env, {
            sha256_manifest: manifest.hash,
            invoice_number: String(doc.invoiceNumber ?? ''),
            doc_type: String(doc.docType ?? 'PINT_AE_INVOICE'),
            status: 'HUMAN_REVIEW_REQUIRED',
            penalty_exposure_aed: 0,
            cpu_ms: evalCpuMs,
            source: 'mcp',
            manifest_payload: manifest as unknown as Record<string, unknown>,
          });
          return c.json({
            jsonrpc: '2.0',
            id,
            result: buildMrtrResult(
              confInfo.lowConfidenceFields.length > 0 ? confInfo.lowConfidenceFields : ['minConfidence'],
              `Extraction confidence (${confInfo.minConfidence}) is below ${CONFIDENCE_KILL_SWITCH_THRESHOLD} safety threshold.`,
              {
                status: 'HUMAN_REVIEW_REQUIRED',
                mrtr_status: 'input_required',
                kill_switch_triggered: true,
                min_confidence: confInfo.minConfidence,
                threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
                bounding_boxes_6tuple: boundingBoxes6Tuple,
                ubl_xml: null,
                breaches: [],
                module_trace: [],
                penalty_exposure_aed: 0,
                sha256_manifest: manifest.hash,
                manifest,
                ...(firewall ? { firewall, redacted_payload: firewall.redacted_payload } : {}),
                human_approval_logged: humanApproval,
                ledger,
                cpu_ms: evalCpuMs,
                spec: PINT_AE_SPEC,
              }
            ),
          });
        }

        const evalStart = performance.now();
        const compliance = evaluateCompliance(doc as unknown as TradeDocument);
        const ublXml = compliance.status === 'PASS' ? compileUblXml(doc as unknown as TradeDocument) : null;
        const evalCpuMs = Number((performance.now() - evalStart).toFixed(3));
        const manifest = await createSha256Manifest(doc as unknown as TradeDocument, compliance.status);
        const cache = await buildCacheMeta(toolName, { doc, minConfidence: confInfo.minConfidence });
        const structured = {
          status: compliance.status,
          kill_switch_triggered: false,
          min_confidence: confInfo.minConfidence,
          threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
          bounding_boxes_6tuple: boundingBoxes6Tuple,
          breaches: compliance.breaches,
          module_trace: compliance.module_trace,
          penalty_exposure_aed: compliance.penalty_exposure_aed,
          ubl_xml: ublXml,
          sha256_manifest: manifest.hash,
          manifest,
          ...(firewall ? { firewall, redacted_payload: firewall.redacted_payload } : {}),
          human_approval_logged: null,
          cpu_ms: evalCpuMs,
          spec: PINT_AE_SPEC,
          cache,
        };
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: false,
            cache,
            ttlMs: cache.ttlMs,
            cacheScope: cache.cacheScope,
            cacheKey: cache.cacheKey,
            content: [{ type: 'text', text: JSON.stringify(structured) }],
            structuredContent: structured,
          },
        });
      }

      // Tool 2: compile_ubl_xml
      if (toolName === 'compile_ubl_xml') {
        const doc = args.document;
        if (!isRecord(doc)) {
          return c.json({
            jsonrpc: '2.0',
            id,
            result: buildMrtrResult(['document'], 'Required field "document" is missing for XML compilation.'),
          });
        }
        const hasConfSignal =
          args.minConfidence !== undefined ||
          args.boundingBoxes !== undefined ||
          args.extraction !== undefined;
        const confInfo = hasConfSignal
          ? computeMinConfidence({
              minConfidence: args.minConfidence,
              boundingBoxes: args.boundingBoxes,
              extraction: args.extraction,
            })
          : { minConfidence: 0.99, lowConfidenceFields: [] };
        if (confInfo.minConfidence < CONFIDENCE_KILL_SWITCH_THRESHOLD) {
          const manifest = await createSha256Manifest(doc as unknown as TradeDocument, 'HUMAN_REVIEW_REQUIRED');
          const redacted = await auditHashRedactPii(JSON.stringify(doc));
          const humanApproval = await logHumanApproval(c.env, {
            invoice_number: String(doc.invoiceNumber ?? ''),
            doc_type: String(doc.docType ?? 'PINT_AE_INVOICE'),
            min_confidence: confInfo.minConfidence,
            threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
            sha256_manifest: manifest.hash,
            injection_blocked: injectionCheck.blocked,
            redacted_count: redacted.ibanCount + redacted.trnCount + injectionCheck.count,
            redacted_payload: redacted.sanitized,
            reason: `Refusing to compile XML: confidence (${confInfo.minConfidence}) < ${CONFIDENCE_KILL_SWITCH_THRESHOLD}.`,
            status: 'PENDING',
          });
          const ledger = await persistComplianceManifest(c.env, {
            sha256_manifest: manifest.hash,
            invoice_number: String(doc.invoiceNumber ?? ''),
            doc_type: String(doc.docType ?? 'PINT_AE_INVOICE'),
            status: 'HUMAN_REVIEW_REQUIRED',
            penalty_exposure_aed: 0,
            cpu_ms: Number((performance.now() - start).toFixed(3)),
            source: 'mcp',
            manifest_payload: manifest as unknown as Record<string, unknown>,
          });
          return c.json({
            jsonrpc: '2.0',
            id,
            result: buildMrtrResult(
              ['minConfidence'],
              `Refusing to compile XML: confidence (${confInfo.minConfidence}) < ${CONFIDENCE_KILL_SWITCH_THRESHOLD}.`,
              {
                status: 'HUMAN_REVIEW_REQUIRED',
                mrtr_status: 'input_required',
                kill_switch_triggered: true,
                ubl_xml: null,
                breaches: [],
                module_trace: [],
                penalty_exposure_aed: 0,
                sha256_manifest: manifest.hash,
                manifest,
                human_approval_logged: humanApproval,
                ledger,
                cpu_ms: Number((performance.now() - start).toFixed(3)),
                spec: PINT_AE_SPEC,
              }
            ),
          });
        }
        const compliance = evaluateCompliance(doc as unknown as TradeDocument);
        const manifest = await createSha256Manifest(doc as unknown as TradeDocument, compliance.status);
        const ublXml = compliance.status === 'PASS' ? compileUblXml(doc as unknown as TradeDocument) : null;
        const cache = await buildCacheMeta('compile_ubl_xml', doc);
        const structured = {
          status: compliance.status,
          kill_switch_triggered: false,
          ubl_xml: ublXml,
          content_type: ublXml ? 'application/xml' : null,
          breaches: compliance.breaches,
          penalty_exposure_aed: compliance.penalty_exposure_aed,
          sha256_manifest: manifest.hash,
          manifest,
          cpu_ms: Number((performance.now() - start).toFixed(3)),
          spec: PINT_AE_SPEC,
          cache,
        };
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: false,
            cache,
            ttlMs: cache.ttlMs,
            cacheScope: cache.cacheScope,
            cacheKey: cache.cacheKey,
            content: [{ type: 'text', text: JSON.stringify(structured) }],
            structuredContent: structured,
          },
        });
      }

      // Tool 3: scan_fmc541_invoice
      if (toolName === 'scan_fmc541_invoice') {
        const invoice = args.invoice;
        if (!isRecord(invoice)) {
          return c.json({
            jsonrpc: '2.0',
            id,
            result: buildMrtrResult(['invoice'], 'Required field "invoice" is missing for FMC 541 scan.'),
          });
        }
        if (args.minConfidence !== undefined) {
          const conf = computeMinConfidence({ minConfidence: args.minConfidence });
          if (conf.minConfidence < CONFIDENCE_KILL_SWITCH_THRESHOLD) {
            return c.json({
              jsonrpc: '2.0',
              id,
              result: buildMrtrResult(
                ['minConfidence'],
                `FMC 541 extraction confidence (${conf.minConfidence}) < ${CONFIDENCE_KILL_SWITCH_THRESHOLD}.`,
                { kill_switch_triggered: true, min_confidence: conf.minConfidence }
              ),
            });
          }
        }
        const asOfDate = typeof args.asOfDate === 'string' ? args.asOfDate : new Date().toISOString().slice(0, 10);
        const evalResult = await evaluatePolicyPack(fmc541Pack, invoice as Fmc541Invoice, { asOfDate });
        const clocks = computeFmc541Clocks(invoice as Fmc541Invoice, asOfDate);
        const cache = await buildCacheMeta('scan_fmc541_invoice', { invoice, asOfDate });
        const structured = { ...evalResult, clocks, cache };
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: false,
            cache,
            ttlMs: cache.ttlMs,
            cacheScope: cache.cacheScope,
            cacheKey: cache.cacheKey,
            content: [{ type: 'text', text: JSON.stringify(structured) }],
            structuredContent: structured,
          },
        });
      }

      // Tool 4: verify_merkle_proof
      if (toolName === 'verify_merkle_proof') {
        if (args.leafPayload === undefined || !isRecord(args.proof)) {
          return c.json({
            jsonrpc: '2.0',
            id,
            result: buildMrtrResult(
              ['leafPayload', 'proof'],
              'Both leafPayload and proof are required for Merkle verification.'
            ),
          });
        }
        const valid = await verifyInclusionProof(args.leafPayload, args.proof as unknown as InclusionProof);
        const cache = await buildCacheMeta('verify_merkle_proof', {
          leafPayload: args.leafPayload,
          proof: args.proof,
        });
        const structured = {
          valid,
          rootHash: typeof args.proof.rootHash === 'string' ? args.proof.rootHash : null,
          leafHash: typeof args.proof.leafHash === 'string' ? args.proof.leafHash : null,
          treeSize: typeof args.proof.treeSize === 'number' ? args.proof.treeSize : null,
          cache,
        };
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: false,
            cache,
            ttlMs: cache.ttlMs,
            cacheScope: cache.cacheScope,
            cacheKey: cache.cacheKey,
            content: [{ type: 'text', text: JSON.stringify(structured) }],
            structuredContent: structured,
          },
        });
      }

      // Tool 5: list_human_approvals
      if (toolName === 'list_human_approvals') {
        const status =
          typeof args.status === 'string'
            ? (args.status.toUpperCase() as 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL')
            : 'PENDING';
        const tenantId = typeof args.tenantId === 'string' ? args.tenantId : undefined;
        const limit = typeof args.limit === 'number' ? args.limit : undefined;
        const listRes = await listHumanApprovals(c.env, { status, tenantId, limit });
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: !listRes.ok,
            content: [{ type: 'text', text: JSON.stringify(listRes) }],
            structuredContent: listRes,
          },
        });
      }

      return c.json(
        {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        },
        404
      );
    }

    return c.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }, 404);
  });

  return router;
}
