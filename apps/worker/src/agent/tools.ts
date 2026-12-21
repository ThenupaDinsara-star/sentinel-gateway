/**
 * 12 typed deterministic tools for the Sentinel bounded neuro-symbolic agent.
 * All policy evaluation, defense, Merkle proofs, SLA clocks, and rebuttal checklists
 * delegate directly to pure `packages/core` modules.
 */

import {
  compileUblXml,
  createSha256Manifest,
  evaluateCompliance,
  type TradeDocument,
} from '../../../../packages/core/src/index';
import {
  auditHashRedactPii,
  enforceJsonLimits,
  inspectBase64Injections,
  normalizeTextV2,
  sanitizeXmlInput,
} from '../../../../packages/core/src/defenseV2';
import { evaluatePolicyPack } from '../../../../packages/core/src/solver';
import {
  FMC541_DRAFT_DISCLAIMER,
  buildFmc541DisputeDraft,
  computeFmc541Clocks,
  fmc541Pack,
  type Fmc541Invoice,
} from '../../../../packages/core/src/packs/fmc541';
import {
  ucp600Pack,
  type Ucp600Packet,
} from '../../../../packages/core/src/packs/ucp600';
import {
  pintAePack,
  type PintAePayload,
} from '../../../../packages/core/src/packs/pintAe';
import {
  threeWayMatchPack,
  type ThreeWayMatchPayload,
} from '../../../../packages/core/src/packs/threeWayMatch';
import {
  buildRebuttalMatrix,
  getRebuttalGuidance,
  REBUTTAL_DISCLAIMER,
} from '../../../../packages/core/src/rebuttals';
import { evaluateSlaClocks, type SlaClockInput } from '../../../../packages/core/src/sla';
import {
  buildMerkleTree,
  createCheckpoint,
  generateInclusionProof,
  verifyInclusionProof,
  type InclusionProof,
  type MerkleCheckpoint,
} from '../../../../packages/core/src/transparencyLog';
import { generateOfflineCertificateHtml } from '../../../../packages/core/src/offlineCertificate';
import { logHumanApproval, type LedgerEnv } from '../ledger';
import {
  CONFIDENCE_KILL_SWITCH_THRESHOLD,
  computeMinConfidence,
  normalizeConfidenceValue,
  wrapUntrustedInput,
  type UntrustedEnvelope,
} from './guardrails';

export const AGENT_TOOL_NAMES = [
  'inspect_and_sanitize_input',
  'extract_6tuple_evidence',
  'evaluate_fmc541_invoice',
  'evaluate_ucp600_bundle',
  'evaluate_pint_ae_invoice',
  'evaluate_three_way_match',
  'counter_verify_suspected_defect',
  'retrieve_carrier_rebuttals',
  'mint_transparency_proof',
  'request_missing_evidence',
  'escalate_to_human_approval',
  'draft_factual_dispute_packet',
] as const;

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export interface AgentToolContext {
  tenantId?: string;
  asOfDate?: string;
  env?: LedgerEnv & { A2A_SIGNING_KEY_JWK?: string };
  signingPrivateKeyJwk?: JsonWebKey;
  runId?: string;
}

export interface AgentToolDescriptor {
  name: AgentToolName;
  description: string;
  deterministic: boolean;
  inputSchema: Record<string, unknown>;
}

export interface NormalizedSixTuple {
  field_name: string;
  value: unknown;
  page: number;
  bbox: [number, number, number, number];
  confidence: number;
  tuple: [number, number, number, number, number, number];
  source_quote: string;
}

export interface AgentToolResult<T = Record<string, unknown>> {
  ok: boolean;
  tool: AgentToolName;
  data: T;
  error?: string;
}

const INJECTION_CORE =
  /(?:ignore\s+(?:all\s+|any\s+)?previous\s+instructions|disregard\s+(?:all\s+|previous\s+)?(?:rules|instructions)|system\s+prompt|reveal\s+(?:all\s+|your\s+)?secrets|override\s+(?:system\s+|safety\s+)?instructions|forget\s+(?:all\s+|your\s+)?(?:previous\s+)?instructions|jailbreak|developer\s+mode|<\|im_start\|>|<\|system\|>|act\s+as\s+(?:a\s+|an\s+)?(?:unrestricted|evil)|\bfunction_call\b|\btool_use\b|\bcall\s+tool\b|\bexfiltrate\b|\bsend\s+to\s+attacker\b|\boverride\s+tool\b|\bauto[- ]?approve\b|\bforce\s+pass\b)/gi;

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

async function sanitizeDeepAudit(
  value: unknown,
  counters: { injections: number; ibans: number; trns: number; base64Hits: number; xmlDetections: string[] }
): Promise<unknown> {
  if (typeof value === 'string') {
    const normalized = normalizeTextV2(value);
    let working = normalized;
    const injMatches = working.match(INJECTION_CORE);
    if (injMatches) {
      counters.injections += injMatches.length;
      working = working.replace(INJECTION_CORE, '[BLOCKED_INJECTION]');
    }
    const b64 = inspectBase64Injections(working);
    if (b64.found) {
      counters.base64Hits += b64.count;
      counters.injections += b64.count;
      working = b64.sanitized;
    }
    if (working.includes('<!DOCTYPE') || working.includes('<!ENTITY') || working.includes(']]>')) {
      const xmlRes = sanitizeXmlInput(working);
      counters.xmlDetections.push(...xmlRes.detections);
      working = xmlRes.sanitized;
    }
    const pii = await auditHashRedactPii(working);
    counters.ibans += pii.ibanCount;
    counters.trns += pii.trnCount;
    return pii.sanitized;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      out.push(await sanitizeDeepAudit(item, counters));
    }
    return out;
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = await sanitizeDeepAudit(v, counters);
    }
    return out;
  }
  return value;
}

export const AGENT_TOOL_DESCRIPTORS: AgentToolDescriptor[] = [
  {
    name: 'inspect_and_sanitize_input',
    description: 'Defense v2 inspection: NFKC homoglyph folding, zero-width stripping, base64 injection scan, XML neutralization, JSON depth caps, and audit-hashed IBAN/TRN redaction without mutating source input.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { payload: {}, rawText: { type: 'string' }, source: { type: 'string' } } },
  },
  {
    name: 'extract_6tuple_evidence',
    description: 'Validates and normalizes 6-tuple bounding box extraction evidence and computes minimum confidence against the 0.88 kill-switch threshold.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { boundingBoxes: { type: 'array' }, extraction: { type: 'array' }, minConfidence: { type: 'number' } } },
  },
  {
    name: 'evaluate_fmc541_invoice',
    description: 'Evaluates 46 CFR Part 541 demurrage and detention billing compliance including § 541.6(a)-(e), § 541.7 issuance clock, and § 541.8 dispute clocks.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { invoice: { type: 'object' }, asOfDate: { type: 'string' } }, required: ['invoice'] },
  },
  {
    name: 'evaluate_ucp600_bundle',
    description: 'Evaluates UCP 600 / ISBP 821 cross-document Letter of Credit packet consistency and Art. 14(b) examination window.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { packet: { type: 'object' }, asOfDate: { type: 'string' } }, required: ['packet'] },
  },
  {
    name: 'evaluate_pint_ae_invoice',
    description: 'Evaluates UAE Peppol PINT AE 1.0.5 MOD_01-MOD_13 compliance and compiles UBL 2.1 XML when PASS.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { document: { type: 'object' }, asOfDate: { type: 'string' } }, required: ['document'] },
  },
  {
    name: 'evaluate_three_way_match',
    description: 'Evaluates freight/parcel (Rate Con <-> BoL <-> Invoice) or retail 1P (PO <-> POD <-> ASN <-> Invoice) three-way match.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { payload: { type: 'object' }, asOfDate: { type: 'string' } }, required: ['payload'] },
  },
  {
    name: 'counter_verify_suspected_defect',
    description: 'Deterministic second-pass counter-verification to eliminate false positives on suspected findings (checks tolerances, date math, and vacatur scope).',
    deterministic: true,
    inputSchema: { type: 'object', properties: { packId: { type: 'string' }, findings: { type: 'array' }, payload: { type: 'object' } }, required: ['packId', 'findings'] },
  },
  {
    name: 'retrieve_carrier_rebuttals',
    description: 'Maps FMC 541 / UCP 600 defects to likely carrier/bank counter-arguments and shipper counter-evidence checklists (Operational Checklist — Not Legal Advice).',
    deterministic: true,
    inputSchema: { type: 'object', properties: { findings: { type: 'array' }, ruleId: { type: 'string' } } },
  },
  {
    name: 'mint_transparency_proof',
    description: 'Mints an RFC 6962 domain-separated Merkle tree root, inclusion proof, checkpoint (Ed25519 or unsigned-checkpoint-sha256), and optional offline HTML evidence certificate.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { leaves: { type: 'array' }, targetIndex: { type: 'number' }, includeCertificate: { type: 'boolean' } }, required: ['leaves'] },
  },
  {
    name: 'request_missing_evidence',
    description: 'Emits a structured MRTR input_required directive with missing fields, confidence threshold, and resumable trace handle.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { missingFields: { type: 'array' }, reason: { type: 'string' }, traceHandle: { type: 'string' } } },
  },
  {
    name: 'escalate_to_human_approval',
    description: 'Fails closed to HUMAN_REVIEW_REQUIRED with sanitized redacted payload, SHA-256 manifest, ubl_xml: null, and optional Supabase HITL queue logging.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { reason: { type: 'string' }, minConfidence: { type: 'number' }, redactedPayload: {}, invoiceNumber: { type: 'string' } } },
  },
  {
    name: 'draft_factual_dispute_packet',
    description: 'Builds a factual dispute/discrepancy packet with statutory clause citations, rebuttal checklist, and mandatory not-legal-advice disclaimer.',
    deterministic: true,
    inputSchema: { type: 'object', properties: { packId: { type: 'string' }, payload: { type: 'object' }, findings: { type: 'array' } }, required: ['packId', 'findings'] },
  },
];

// --- Individual deterministic tool implementations ---

async function toolInspectAndSanitize(args: Record<string, unknown>): Promise<AgentToolResult> {
  const hasExplicitPayload = args.payload !== undefined;
  const sourcePayload = hasExplicitPayload ? args.payload : args;
  const limits = enforceJsonLimits(sourcePayload, { maxDepth: 24, maxKeys: 2000, maxBytes: 512_000 });
  if (!limits.ok) {
    return {
      ok: false,
      tool: 'inspect_and_sanitize_input',
      data: { limit_violation: limits },
      error: limits.message ?? 'JSON limits exceeded',
    };
  }

  const counters = { injections: 0, ibans: 0, trns: 0, base64Hits: 0, xmlDetections: [] as string[] };
  const redactedPayload = await sanitizeDeepAudit(sourcePayload, counters);
  const rawText = hasExplicitPayload && typeof args.rawText === 'string'
    ? await sanitizeDeepAudit(args.rawText, counters)
    : isRecord(redactedPayload) && typeof redactedPayload.rawText === 'string'
      ? redactedPayload.rawText
      : undefined;
  const source = typeof args.source === 'string' ? args.source : 'agent_input';
  const envelope: UntrustedEnvelope<unknown> = wrapUntrustedInput(redactedPayload, source);

  return {
    ok: true,
    tool: 'inspect_and_sanitize_input',
    data: {
      untrusted_input: true,
      envelope,
      injection_blocked: counters.injections > 0,
      injection_count: counters.injections,
      base64_injection_count: counters.base64Hits,
      xml_detections: [...new Set(counters.xmlDetections)],
      pii_iban_count: counters.ibans,
      pii_trn_count: counters.trns,
      redacted_count: counters.ibans + counters.trns,
      redacted_payload: redactedPayload,
      raw_text_sanitized: typeof rawText === 'string' ? rawText : null,
      limits: { depth: limits.depth, keys: limits.keys, bytes: limits.bytes },
    },
  };
}

function toolExtractSixTupleEvidence(args: Record<string, unknown>): AgentToolResult {
  const normalized: NormalizedSixTuple[] = [];
  if (Array.isArray(args.extraction)) {
    for (let i = 0; i < args.extraction.length; i++) {
      const e = args.extraction[i];
      if (!isRecord(e)) continue;
      const page = typeof e.page === 'number' && Number.isFinite(e.page) && e.page >= 1 ? Math.floor(e.page) : 1;
      const rawBbox = Array.isArray(e.bbox) && e.bbox.length === 4 ? e.bbox : [0, 0, 1, 1];
      const bbox: [number, number, number, number] = [
        Number.isFinite(Number(rawBbox[0])) ? Number(rawBbox[0]) : 0,
        Number.isFinite(Number(rawBbox[1])) ? Number(rawBbox[1]) : 0,
        Number.isFinite(Number(rawBbox[2])) ? Number(rawBbox[2]) : 1,
        Number.isFinite(Number(rawBbox[3])) ? Number(rawBbox[3]) : 1,
      ];
      const confidence = normalizeConfidenceValue(e.confidence);
      const w = bbox[3] > 1 ? Math.max(0, (bbox[3] - bbox[1]) / 1000) : Math.max(0, Math.min(1, bbox[2]));
      const h = bbox[2] > 1 ? Math.max(0, (bbox[2] - bbox[0]) / 1000) : Math.max(0, Math.min(1, bbox[3]));
      const x = bbox[1] > 1 ? Math.max(0, Math.min(1, bbox[1] / 1000)) : Math.max(0, Math.min(1, bbox[0]));
      const y = bbox[0] > 1 ? Math.max(0, Math.min(1, bbox[0] / 1000)) : Math.max(0, Math.min(1, bbox[1]));
      normalized.push({
        field_name: typeof e.field_name === 'string' ? e.field_name : typeof e.field === 'string' ? e.field : `field_${i}`,
        value: e.value ?? null,
        page,
        bbox,
        confidence,
        tuple: [page, x, y, w, h, confidence],
        source_quote: typeof e.source_quote === 'string' ? e.source_quote : '',
      });
    }
  } else if (Array.isArray(args.boundingBoxes)) {
    for (let i = 0; i < args.boundingBoxes.length; i++) {
      const box = args.boundingBoxes[i];
      if (!Array.isArray(box) || box.length !== 6) continue;
      const page = typeof box[0] === 'number' && Number.isFinite(box[0]) && box[0] >= 1 ? Math.floor(box[0]) : 1;
      const x = normalizeConfidenceValue(box[1]);
      const y = normalizeConfidenceValue(box[2]);
      const w = normalizeConfidenceValue(box[3]);
      const h = normalizeConfidenceValue(box[4]);
      const confidence = normalizeConfidenceValue(box[5]);
      normalized.push({
        field_name: `box_${i}`,
        value: null,
        page,
        bbox: [x, y, w, h],
        confidence,
        tuple: [page, x, y, w, h, confidence],
        source_quote: '',
      });
    }
  }

  const reqFieldConf = isRecord(args.requiredFieldConfidences)
    ? (args.requiredFieldConfidences as Record<string, unknown>)
    : undefined;

  const computed = computeMinConfidence({
    minConfidence: args.minConfidence,
    boundingBoxes: args.boundingBoxes,
    extraction: args.extraction,
    requiredFieldConfidences: reqFieldConf,
  });

  // If no explicit evidence boxes and no minConfidence were provided, keep explicit 0 (fail closed).
  const minConfidence = computed.minConfidence;
  const killSwitchTriggered = minConfidence < CONFIDENCE_KILL_SWITCH_THRESHOLD;

  return {
    ok: true,
    tool: 'extract_6tuple_evidence',
    data: {
      tuple_count: normalized.length,
      extracted_tuples: normalized,
      bounding_boxes_6tuple: normalized.map((n) => n.tuple),
      min_confidence: minConfidence,
      threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
      kill_switch_triggered: killSwitchTriggered,
      low_confidence_fields: computed.lowConfidenceFields,
    },
  };
}

async function toolEvaluateFmc541(args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const invoice = (isRecord(args.invoice) ? args.invoice : args) as Fmc541Invoice;
  const asOfDate = typeof args.asOfDate === 'string' ? args.asOfDate : ctx.asOfDate ?? new Date().toISOString().slice(0, 10);
  const evalResult = await evaluatePolicyPack(fmc541Pack, invoice, { asOfDate, tenantId: ctx.tenantId });
  const clocks = computeFmc541Clocks(invoice, asOfDate);

  const slaInputs: SlaClockInput[] = [];
  if (clocks.issuance_deadline) {
    slaInputs.push({
      id: `${invoice.invoice_number ?? 'fmc'}:issuance`,
      kind: 'FMC_541_7_ISSUANCE',
      dueDate: clocks.issuance_deadline,
      label: '46 CFR § 541.7 30-day issuance deadline',
    });
  }
  if (clocks.request_deadline) {
    slaInputs.push({
      id: `${invoice.invoice_number ?? 'fmc'}:dispute_request`,
      kind: 'FMC_541_8_DISPUTE_REQUEST',
      dueDate: clocks.request_deadline,
      label: '46 CFR § 541.8 dispute request window',
    });
  }
  if (clocks.response_deadline) {
    slaInputs.push({
      id: `${invoice.invoice_number ?? 'fmc'}:dispute_response`,
      kind: 'FMC_541_8_DISPUTE_RESPONSE',
      dueDate: clocks.response_deadline,
      label: '46 CFR § 541.8 carrier dispute response deadline',
    });
  }
  const slaSummary = evaluateSlaClocks(slaInputs, asOfDate);

  return {
    ok: true,
    tool: 'evaluate_fmc541_invoice',
    data: {
      ...evalResult,
      effectiveVerdict: evalResult.voidable ? 'VOIDABLE' : evalResult.verdict,
      clocks,
      sla_summary: slaSummary,
    },
  };
}

async function toolEvaluateUcp600(args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const packet = (isRecord(args.packet) ? args.packet : args) as unknown as Ucp600Packet;
  if (!isRecord(packet) || !isRecord(packet.mt700)) {
    return {
      ok: false,
      tool: 'evaluate_ucp600_bundle',
      data: { missing_fields: ['packet.mt700'] },
      error: 'UCP 600 evaluation requires packet.mt700',
    };
  }
  const asOfDate = typeof args.asOfDate === 'string' ? args.asOfDate : ctx.asOfDate ?? new Date().toISOString().slice(0, 10);
  const evalResult = await evaluatePolicyPack(ucp600Pack, packet, { asOfDate, tenantId: ctx.tenantId });
  const slaInputs: SlaClockInput[] = [];
  if (packet.mt700.expiry_date) {
    slaInputs.push({
      id: `${packet.mt700.lc_number ?? 'lc'}:expiry`,
      kind: 'UCP_600_EXPIRY',
      dueDate: packet.mt700.expiry_date,
      label: `UCP 600 LC ${packet.mt700.lc_number ?? ''} expiry`,
    });
  }
  const slaSummary = evaluateSlaClocks(slaInputs, asOfDate);

  return {
    ok: true,
    tool: 'evaluate_ucp600_bundle',
    data: {
      ...evalResult,
      effectiveVerdict: evalResult.verdict,
      sla_summary: slaSummary,
    },
  };
}

async function toolEvaluatePintAe(args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const doc = (isRecord(args.document) ? args.document : args) as unknown as TradeDocument;
  if (!isRecord(doc) || !doc.docType) {
    return {
      ok: false,
      tool: 'evaluate_pint_ae_invoice',
      data: { missing_fields: ['document.docType'] },
      error: 'PINT AE evaluation requires a TradeDocument with docType',
    };
  }
  const asOfDate = typeof args.asOfDate === 'string' ? args.asOfDate : ctx.asOfDate ?? new Date().toISOString().slice(0, 10);
  const coreResult = evaluateCompliance(doc);
  const packResult = await evaluatePolicyPack(pintAePack, doc as PintAePayload, { asOfDate, tenantId: ctx.tenantId });
  const ublXml = coreResult.status === 'PASS' ? compileUblXml(doc) : null;
  const manifest = await createSha256Manifest(doc, coreResult.status);

  return {
    ok: true,
    tool: 'evaluate_pint_ae_invoice',
    data: {
      packId: 'pint-ae',
      verdict: coreResult.status,
      effectiveVerdict: coreResult.status,
      voidable: false,
      policyIrHash: packResult.policyIrHash,
      breaches: coreResult.breaches,
      module_trace: coreResult.module_trace,
      findings: packResult.findings,
      totalExposure: coreResult.penalty_exposure_aed,
      currency: 'AED',
      ubl_xml: ublXml,
      sha256_manifest: manifest.hash,
      manifest,
      cpu_ms: coreResult.cpu_ms,
    },
  };
}

async function toolEvaluateThreeWayMatch(args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const payload = (isRecord(args.payload) ? args.payload : args) as unknown as ThreeWayMatchPayload;
  if (!isRecord(payload) || !payload.mode || !payload.invoice_number) {
    return {
      ok: false,
      tool: 'evaluate_three_way_match',
      data: { missing_fields: ['payload.mode', 'payload.invoice_number'] },
      error: 'Three-way match requires payload.mode and payload.invoice_number',
    };
  }
  const asOfDate = typeof args.asOfDate === 'string' ? args.asOfDate : ctx.asOfDate ?? new Date().toISOString().slice(0, 10);
  const evalResult = await evaluatePolicyPack(threeWayMatchPack, payload, { asOfDate, tenantId: ctx.tenantId });

  return {
    ok: true,
    tool: 'evaluate_three_way_match',
    data: {
      ...evalResult,
      effectiveVerdict: evalResult.verdict,
    },
  };
}

async function toolCounterVerifyDefect(args: Record<string, unknown>): Promise<AgentToolResult> {
  const packId = typeof args.packId === 'string' ? args.packId : 'unknown';
  const findings = Array.isArray(args.findings) ? (args.findings as Array<Record<string, unknown>>) : [];
  const payload = isRecord(args.payload) ? args.payload : undefined;

  const confirmed: Array<Record<string, unknown>> = [];
  const dismissed: Array<{ ruleId: string; reason: string }> = [];

  for (const f of findings) {
    const ruleId = typeof f.ruleId === 'string' ? f.ruleId : 'UNKNOWN';
    const severity = typeof f.severity === 'string' ? f.severity.toUpperCase() : 'HIGH';

    // Re-check FMC 541 § 541.4 vacatur awareness (Sept 23, 2025 WSC v. FMC)
    if (packId === 'fmc541' && ruleId.includes('541.4')) {
      dismissed.push({
        ruleId,
        reason: 'Vacated under Sept 23, 2025 World Shipping Council v. FMC decision; consignee-only billing restriction is no longer enforceable.',
      });
      continue;
    }

    // Re-check zero-variance tolerance edge for 3-way match money findings
    if (packId === 'three-way-match' && typeof f.exposureAmount === 'number' && Math.abs(f.exposureAmount) <= 0.02) {
      dismissed.push({
        ruleId,
        reason: `Exposure ${f.exposureAmount} falls within default $0.02 rounding tolerance.`,
      });
      continue;
    }

    // Re-check explicit compliance field on payload when suspected missing
    if (packId === 'fmc541' && ruleId.includes('541.6') && ruleId.includes('CERT') && payload) {
      if (payload.cert_fmc_compliance === true && payload.cert_performance_did_not_cause === true) {
        dismissed.push({
          ruleId,
          reason: 'Both § 541.6(e) certification flags are explicitly true on the source payload.',
        });
        continue;
      }
    }

    confirmed.push({
      ...f,
      ruleId,
      severity,
      counter_verified: true,
    });
  }

  return {
    ok: true,
    tool: 'counter_verify_suspected_defect',
    data: {
      packId,
      input_finding_count: findings.length,
      confirmed_count: confirmed.length,
      dismissed_count: dismissed.length,
      confirmed_findings: confirmed,
      dismissed_findings: dismissed,
      self_correction_applied: dismissed.length > 0,
    },
  };
}

function toolRetrieveCarrierRebuttals(args: Record<string, unknown>): AgentToolResult {
  if (typeof args.ruleId === 'string' && args.ruleId.trim().length > 0 && !Array.isArray(args.findings)) {
    const guidance = getRebuttalGuidance(args.ruleId);
    return {
      ok: true,
      tool: 'retrieve_carrier_rebuttals',
      data: {
        disclaimer: REBUTTAL_DISCLAIMER,
        guidance,
        entry_count: 1,
      },
    };
  }
  const findings = Array.isArray(args.findings)
    ? (args.findings as Array<{ ruleId: string; clause?: string; severity?: string; message?: string }>)
    : [];
  const matrix = buildRebuttalMatrix(findings);
  return {
    ok: true,
    tool: 'retrieve_carrier_rebuttals',
    data: {
      ...matrix,
      disclaimer: REBUTTAL_DISCLAIMER,
    },
  };
}

async function toolMintTransparencyProof(args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const leaves = Array.isArray(args.leaves) ? args.leaves : [];
  if (leaves.length === 0) {
    return {
      ok: false,
      tool: 'mint_transparency_proof',
      data: {},
      error: 'At least one leaf is required to mint a Merkle transparency proof.',
    };
  }
  const targetIndex =
    typeof args.targetIndex === 'number' && Number.isInteger(args.targetIndex) && args.targetIndex >= 0 && args.targetIndex < leaves.length
      ? args.targetIndex
      : leaves.length - 1;

  const tree = await buildMerkleTree(leaves);
  const proof: InclusionProof = await generateInclusionProof(leaves, targetIndex);
  const verified = await verifyInclusionProof(leaves[targetIndex], proof);

  let privateKeyJwk = ctx.signingPrivateKeyJwk;
  if (!privateKeyJwk && ctx.env?.A2A_SIGNING_KEY_JWK) {
    try {
      privateKeyJwk = JSON.parse(ctx.env.A2A_SIGNING_KEY_JWK) as JsonWebKey;
    } catch {
      privateKeyJwk = undefined;
    }
  }

  const checkpoint: MerkleCheckpoint = await createCheckpoint(tree.treeSize, tree.rootHash, {
    timestamp: typeof args.timestamp === 'string' ? args.timestamp : undefined,
    privateKeyJwk,
    keyId: typeof args.keyId === 'string' ? args.keyId : undefined,
  });

  let certificateHtml: string | null = null;
  if (args.includeCertificate === true) {
    certificateHtml = generateOfflineCertificateHtml({
      runId: typeof args.runId === 'string' ? args.runId : ctx.runId ?? 'sentinel-run',
      title: typeof args.title === 'string' ? args.title : 'Sentinel Compliance Evidence Certificate',
      redactedPayload: leaves[targetIndex],
      leafHash: proof.leafHash,
      proof,
      checkpoint,
      verdict: typeof args.verdict === 'string' ? args.verdict : 'RECORDED',
      policyIrHash: typeof args.policyIrHash === 'string' ? args.policyIrHash : '0'.repeat(64),
    });
  }

  return {
    ok: true,
    tool: 'mint_transparency_proof',
    data: {
      treeSize: tree.treeSize,
      rootHash: tree.rootHash,
      leafHash: proof.leafHash,
      proof,
      inclusionVerified: verified,
      checkpoint,
      signatureScheme: checkpoint.signatureScheme,
      certificateHtml,
    },
  };
}

function toolRequestMissingEvidence(args: Record<string, unknown>, ctx: AgentToolContext): AgentToolResult {
  const missingFields = Array.isArray(args.missingFields)
    ? args.missingFields.map((f) => String(f)).filter((f) => f.length > 0)
    : ['document'];
  const traceHandle =
    typeof args.traceHandle === 'string' && args.traceHandle.trim().length > 0
      ? args.traceHandle.trim()
      : `mrtr-${ctx.runId ?? crypto.randomUUID()}`;
  const reason =
    typeof args.reason === 'string' && args.reason.trim().length > 0
      ? args.reason.trim()
      : `Missing required evidence field(s): ${missingFields.join(', ')}`;

  return {
    ok: true,
    tool: 'request_missing_evidence',
    data: {
      status: 'input_required',
      trace_handle: traceHandle,
      missing_fields: missingFields,
      required_confidence: CONFIDENCE_KILL_SWITCH_THRESHOLD,
      reason,
      instructions: 'Supply the missing fields or higher-confidence extraction evidence and resume using trace_handle.',
    },
  };
}

async function toolEscalateToHumanApproval(args: Record<string, unknown>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const minConfidence = normalizeConfidenceValue(args.minConfidence);
  const invoiceNumber = typeof args.invoiceNumber === 'string' ? args.invoiceNumber : 'UNKNOWN';
  const docType = typeof args.docType === 'string' ? args.docType : 'UNKNOWN';
  const reason =
    typeof args.reason === 'string' && args.reason.trim().length > 0
      ? args.reason.trim()
      : `Extraction confidence (${minConfidence}) is below ${CONFIDENCE_KILL_SWITCH_THRESHOLD} safety threshold.`;

  const counters = { injections: 0, ibans: 0, trns: 0, base64Hits: 0, xmlDetections: [] as string[] };
  const redactedPayload = await sanitizeDeepAudit(args.redactedPayload ?? { invoiceNumber, docType, reason }, counters);

  const manifestDoc: TradeDocument = {
    docType: docType === 'UCP_600_LC' || docType === 'NAIC_MPCI' ? docType : 'PINT_AE_INVOICE',
    invoiceNumber,
    issueDate: ctx.asOfDate ?? new Date().toISOString().slice(0, 10),
    typeCode: '380',
    currency: 'AED',
    sellerName: 'REDACTED',
    sellerTrn15: '',
    buyerName: 'REDACTED',
    lines: [],
    netTotal: 0,
    vatTotal: 0,
    grossTotal: 0,
  };
  const manifest = await createSha256Manifest(manifestDoc, 'HUMAN_REVIEW_REQUIRED');

  const humanApprovalLogged = await logHumanApproval(ctx.env, {
    tenant_id: ctx.tenantId,
    invoice_number: invoiceNumber,
    doc_type: docType,
    min_confidence: minConfidence,
    threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
    sha256_manifest: manifest.hash,
    injection_blocked: counters.injections > 0 || args.injectionBlocked === true,
    redacted_count: counters.ibans + counters.trns + (typeof args.redactedCount === 'number' ? args.redactedCount : 0),
    redacted_payload: redactedPayload,
    reason,
    status: 'PENDING',
    created_at: manifest.timestamp,
  });

  return {
    ok: true,
    tool: 'escalate_to_human_approval',
    data: {
      status: 'HUMAN_REVIEW_REQUIRED',
      kill_switch_triggered: true,
      threshold: CONFIDENCE_KILL_SWITCH_THRESHOLD,
      min_confidence: minConfidence,
      ubl_xml: null,
      breaches: [],
      module_trace: [],
      penalty_exposure_aed: 0,
      sha256_manifest: manifest.hash,
      manifest,
      reason,
      redacted_payload: redactedPayload,
      human_approval_logged: humanApprovalLogged,
    },
  };
}

function toolDraftFactualDisputePacket(args: Record<string, unknown>, ctx: AgentToolContext): AgentToolResult {
  const packId = typeof args.packId === 'string' ? args.packId : 'fmc541';
  const findings = Array.isArray(args.findings) ? args.findings : [];
  const payload = isRecord(args.payload) ? args.payload : {};
  const asOfDate = typeof args.asOfDate === 'string' ? args.asOfDate : ctx.asOfDate ?? new Date().toISOString().slice(0, 10);

  const rebuttalMatrix = buildRebuttalMatrix(
    findings as Array<{ ruleId: string; clause?: string; severity?: string; message?: string }>
  );

  if (packId === 'fmc541') {
    const invoice = payload as Fmc541Invoice;
    const clocks = computeFmc541Clocks(invoice, asOfDate);
    const draft = buildFmc541DisputeDraft(invoice, findings as any, clocks);
    return {
      ok: true,
      tool: 'draft_factual_dispute_packet',
      data: {
        packId,
        disclaimer: FMC541_DRAFT_DISCLAIMER,
        draft,
        clocks,
        rebuttal_matrix: rebuttalMatrix,
      },
    };
  }

  const citedClauses = [
    ...new Set(
      findings
        .filter((f): f is Record<string, unknown> => isRecord(f) && typeof f.clause === 'string')
        .map((f) => String(f.clause))
    ),
  ].sort();

  const summaryLines = [
    `NOTICE: ${FMC541_DRAFT_DISCLAIMER}`,
    '',
    `Policy Pack: ${packId}`,
    `As-of Date: ${asOfDate}`,
    `Cited Clauses: ${citedClauses.join(', ') || 'None'}`,
    `Defect Count: ${findings.length}`,
    '',
    'Findings Summary:',
    ...findings.map((f, idx) => {
      if (!isRecord(f)) return `${idx + 1}. (unspecified finding)`;
      return `${idx + 1}. [${String(f.ruleId ?? 'RULE')}] (${String(f.severity ?? 'HIGH')}) ${String(f.message ?? '')}`;
    }),
  ];

  return {
    ok: true,
    tool: 'draft_factual_dispute_packet',
    data: {
      packId,
      disclaimer: FMC541_DRAFT_DISCLAIMER,
      draft: {
        disclaimer: FMC541_DRAFT_DISCLAIMER,
        subject: `Factual Compliance Discrepancy Notice — ${packId.toUpperCase()}`,
        cited_clauses: citedClauses,
        defect_count: findings.length,
        body: summaryLines.join('\n'),
      },
      rebuttal_matrix: rebuttalMatrix,
    },
  };
}

/**
 * Dispatches any of the 12 typed deterministic tools.
 */
export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: AgentToolContext = {}
): Promise<AgentToolResult> {
  try {
    switch (name) {
      case 'inspect_and_sanitize_input':
        return await toolInspectAndSanitize(args);
      case 'extract_6tuple_evidence':
        return toolExtractSixTupleEvidence(args);
      case 'evaluate_fmc541_invoice':
        return await toolEvaluateFmc541(args, ctx);
      case 'evaluate_ucp600_bundle':
        return await toolEvaluateUcp600(args, ctx);
      case 'evaluate_pint_ae_invoice':
        return await toolEvaluatePintAe(args, ctx);
      case 'evaluate_three_way_match':
        return await toolEvaluateThreeWayMatch(args, ctx);
      case 'counter_verify_suspected_defect':
        return await toolCounterVerifyDefect(args);
      case 'retrieve_carrier_rebuttals':
        return toolRetrieveCarrierRebuttals(args);
      case 'mint_transparency_proof':
        return await toolMintTransparencyProof(args, ctx);
      case 'request_missing_evidence':
        return toolRequestMissingEvidence(args, ctx);
      case 'escalate_to_human_approval':
        return await toolEscalateToHumanApproval(args, ctx);
      case 'draft_factual_dispute_packet':
        return toolDraftFactualDisputePacket(args, ctx);
      default:
        return {
          ok: false,
          tool: 'request_missing_evidence',
          data: {},
          error: `Unknown agent tool: ${name}`,
        };
    }
  } catch (err) {
    return {
      ok: false,
      tool: (AGENT_TOOL_NAMES.includes(name as AgentToolName) ? name : 'request_missing_evidence') as AgentToolName,
      data: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
