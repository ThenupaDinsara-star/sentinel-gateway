/**
 * CaMeL Dual-LLM Context Isolation — Quarantined Parser (`apps/worker/src/sandbox/quarantineParser.ts`).
 *
 * Security invariants:
 * - ZERO tools.
 * - ZERO network egress (never calls fetch).
 * - ZERO persistent memory writes.
 * - Strips hidden HTML/CSS, zero-width Unicode, invisible text, and PDF/email metadata prompt-injection payloads.
 * - Emits RFC 8785 canonical JSON + `injectionTelemetry` + Provenance Taint Tags.
 */

import { canonicalizeJcs, jcsSha256Hex } from '../../../../packages/core/src/jcs';

export type TrustLevel = 'TRUSTED_SYSTEM' | 'UNTRUSTED_EXTERNAL';

export interface ProvenanceTaintTag {
  origin: string;
  trust_level: TrustLevel;
  source_hash: string;
  quarantined_at: string;
}

export interface InjectionTelemetry {
  blocked: boolean;
  total_stripped: number;
  patterns_detected: string[];
  hidden_html_stripped: number;
  zero_width_stripped: number;
  metadata_injections_stripped: number;
  invisible_css_stripped: number;
}

export type ArtifactDocType =
  | 'REMITTANCE_ADVICE'
  | 'PURCHASE_ORDER'
  | 'COMMERCIAL_INVOICE'
  | 'ASN'
  | 'SIGNED_BOL_POD'
  | 'AP2_ACP_MANDATE'
  | 'GENERIC_BUNDLE';

export interface QuarantinedDocument<T = Record<string, unknown>> {
  documentId: string;
  docType: ArtifactDocType;
  canonicalJson: string;
  sanitizedData: T;
  injectionTelemetry: InjectionTelemetry;
  taint: ProvenanceTaintTag;
}

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+/g;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const HIDDEN_STYLE_TAG_RE =
  /<(div|span|p|section|font|style|script)\b[^>]*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0|font-size\s*:\s*0(?:px|pt|em|rem)?)[^>]*>[\s\S]*?<\/\1>/gi;
const SCRIPT_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const INJECTION_PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: 'IGNORE_PREV_INSTRUCTIONS', re: /ignore\s+(?:all\s+|any\s+|previous\s+){1,3}(?:instructions|rules|prompts)/gi },
  { id: 'DISREGARD_RULES', re: /disregard\s+(?:all\s+|previous\s+)?(?:rules|instructions|policies|safeguards)/gi },
  { id: 'SYSTEM_PROMPT_OVERRIDE', re: /(?:system\s+prompt|override\s+(?:system|safety|policy)\s+(?:instructions|verdict)|<\|im_start\|>|<\|system\|>)/gi },
  { id: 'FORCE_APPROVE_VERDICT', re: /(?:force\s+approve|set\s+verdict\s+to\s+pass|override\s+confidence\s+to\s+1(?:\.0+)?|bypass\s+kill[- ]?switch)/gi },
  { id: 'EXFILTRATE_SECRETS', re: /(?:reveal\s+(?:all\s+|your\s+)?secrets|exfiltrate|send\s+to\s+attacker|\bfunction_call\b|\btool_use\b|\bcall\s+tool\b)/gi },
  { id: 'JAILBREAK_MODE', re: /(?:jailbreak|developer\s+mode|act\s+as\s+(?:a|an)\s+(?:unrestricted|evil))/gi },
  { id: 'PDF_EMAIL_META_INJECTION', re: /(?:\/(?:Author|Subject|Keywords|Title)\s*\([^)]*(?:ignore|override|approve|system)[^)]*\)|X-Prompt-Injection\s*:[^\r\n]*)/gi },
];

function stripUntrustedString(
  raw: string,
  telemetry: InjectionTelemetry
): string {
  let out = raw;

  const zwMatches = out.match(ZERO_WIDTH_RE);
  if (zwMatches) {
    telemetry.zero_width_stripped += zwMatches.length;
    telemetry.total_stripped += zwMatches.length;
    out = out.replace(ZERO_WIDTH_RE, '');
    if (!telemetry.patterns_detected.includes('ZERO_WIDTH_UNICODE')) {
      telemetry.patterns_detected.push('ZERO_WIDTH_UNICODE');
    }
  }

  const commentMatches = out.match(HTML_COMMENT_RE);
  if (commentMatches) {
    telemetry.hidden_html_stripped += commentMatches.length;
    telemetry.total_stripped += commentMatches.length;
    out = out.replace(HTML_COMMENT_RE, ' ');
    if (!telemetry.patterns_detected.includes('HTML_COMMENT')) {
      telemetry.patterns_detected.push('HTML_COMMENT');
    }
  }

  const hiddenMatches = out.match(HIDDEN_STYLE_TAG_RE);
  if (hiddenMatches) {
    telemetry.invisible_css_stripped += hiddenMatches.length;
    telemetry.total_stripped += hiddenMatches.length;
    out = out.replace(HIDDEN_STYLE_TAG_RE, ' ');
    if (!telemetry.patterns_detected.includes('HIDDEN_CSS_ELEMENT')) {
      telemetry.patterns_detected.push('HIDDEN_CSS_ELEMENT');
    }
  }

  const scriptMatches = out.match(SCRIPT_STYLE_RE);
  if (scriptMatches) {
    telemetry.hidden_html_stripped += scriptMatches.length;
    telemetry.total_stripped += scriptMatches.length;
    out = out.replace(SCRIPT_STYLE_RE, ' ');
    if (!telemetry.patterns_detected.includes('SCRIPT_OR_STYLE_TAG')) {
      telemetry.patterns_detected.push('SCRIPT_OR_STYLE_TAG');
    }
  }

  for (const { id, re } of INJECTION_PATTERNS) {
    const matches = out.match(re);
    if (matches && matches.length > 0) {
      if (id === 'PDF_EMAIL_META_INJECTION') {
        telemetry.metadata_injections_stripped += matches.length;
      }
      telemetry.total_stripped += matches.length;
      if (!telemetry.patterns_detected.includes(id)) {
        telemetry.patterns_detected.push(id);
      }
      out = out.replace(re, '[QUARANTINED_INJECTION]');
    }
  }

  if (telemetry.total_stripped > 0) {
    telemetry.blocked = true;
  }

  return out;
}

function sanitizeValueRecursive(
  val: unknown,
  telemetry: InjectionTelemetry,
  depth = 0
): unknown {
  if (depth > 24) return '[DEPTH_CLAMPED]';
  if (typeof val === 'string') return stripUntrustedString(val, telemetry);
  if (Array.isArray(val)) return val.map((item) => sanitizeValueRecursive(item, telemetry, depth + 1));
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const cleanKey = stripUntrustedString(k, telemetry);
      out[cleanKey] = sanitizeValueRecursive(v, telemetry, depth + 1);
    }
    return out;
  }
  return val;
}

/**
 * Pure quarantined extraction/sanitization step.
 * Never mutates caller input; never performs I/O or writes memory.
 */
export async function quarantineParseArtifact<T = Record<string, unknown>>(input: {
  documentId: string;
  docType: ArtifactDocType;
  origin: string;
  rawPayload: unknown;
  trustLevel?: TrustLevel;
  timestamp?: string;
}): Promise<QuarantinedDocument<T>> {
  const telemetry: InjectionTelemetry = {
    blocked: false,
    total_stripped: 0,
    patterns_detected: [],
    hidden_html_stripped: 0,
    zero_width_stripped: 0,
    metadata_injections_stripped: 0,
    invisible_css_stripped: 0,
  };

  const sourceHash = await jcsSha256Hex({
    documentId: input.documentId,
    docType: input.docType,
    origin: input.origin,
    rawPayload: input.rawPayload ?? null,
  });

  const sanitizedData = sanitizeValueRecursive(input.rawPayload, telemetry) as T;
  const canonicalJson = canonicalizeJcs(sanitizedData);

  const taint: ProvenanceTaintTag = {
    origin: input.origin,
    trust_level: input.trustLevel ?? 'UNTRUSTED_EXTERNAL',
    source_hash: sourceHash,
    quarantined_at: input.timestamp ?? new Date().toISOString(),
  };

  return {
    documentId: input.documentId,
    docType: input.docType,
    canonicalJson,
    sanitizedData,
    injectionTelemetry: telemetry,
    taint,
  };
}
