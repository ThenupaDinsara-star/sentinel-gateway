// Adversarial Defense v2: Unicode folding, bounded base64 scan, XML sanitization, JSON limits, audit-hashed PII redaction.
// Pure TypeScript, zero runtime dependencies, Web Crypto only.

import { sha256HexBytes } from './jcs';

const ZERO_WIDTH_AND_INVISIBLE_RE = /[\u200B-\u200D\u2060-\u206F\uFEFF\u00AD\u034F\u180E\x00]/g;
const BIDI_CONTROL_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const XML_ILLEGAL_CONTROL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

const HOMOGLYPH_MAP: Readonly<Record<string, string>> = {
  // Cyrillic lowercase
  '\u0430': 'a',
  '\u0432': 'b',
  '\u0441': 'c',
  '\u0501': 'd',
  '\u0435': 'e',
  '\u04BB': 'h',
  '\u0456': 'i',
  '\u0458': 'j',
  '\u043A': 'k',
  '\u04CF': 'l',
  '\u043C': 'm',
  '\u043E': 'o',
  '\u0440': 'p',
  '\u0455': 's',
  '\u0442': 't',
  '\u0443': 'y',
  '\u0445': 'x',
  // Cyrillic uppercase
  '\u0410': 'A',
  '\u0412': 'B',
  '\u0421': 'C',
  '\u0415': 'E',
  '\u041D': 'H',
  '\u0406': 'I',
  '\u0408': 'J',
  '\u041A': 'K',
  '\u041C': 'M',
  '\u041E': 'O',
  '\u0420': 'P',
  '\u0405': 'S',
  '\u0422': 'T',
  '\u0423': 'Y',
  '\u0425': 'X',
  // Greek lowercase
  '\u03B1': 'a',
  '\u03B5': 'e',
  '\u03B9': 'i',
  '\u03BA': 'k',
  '\u03BD': 'v',
  '\u03BF': 'o',
  '\u03C1': 'p',
  '\u03C4': 't',
  '\u03C5': 'u',
  '\u03C7': 'x',
  // Greek uppercase
  '\u0391': 'A',
  '\u0392': 'B',
  '\u0395': 'E',
  '\u0396': 'Z',
  '\u0397': 'H',
  '\u0399': 'I',
  '\u039A': 'K',
  '\u039C': 'M',
  '\u039D': 'N',
  '\u039F': 'O',
  '\u03A1': 'P',
  '\u03A4': 'T',
  '\u03A5': 'Y',
  '\u03A7': 'X',
};

const HOMOGLYPH_RE = new RegExp(`[${Object.keys(HOMOGLYPH_MAP).join('')}]`, 'g');

/**
 * Normalizes adversarial input via zero-width/bidi/null stripping, NFKC folding,
 * and Cyrillic/Greek homoglyph-to-ASCII mapping.
 */
export function normalizeTextV2(input: string): string {
  const stripped = input
    .replace(ZERO_WIDTH_AND_INVISIBLE_RE, '')
    .replace(BIDI_CONTROL_RE, '');
  const folded = stripped.normalize('NFKC');
  return folded.replace(HOMOGLYPH_RE, (ch) => HOMOGLYPH_MAP[ch] ?? ch);
}

const INJECTION_PATTERNS: ReadonlyArray<{ tag: string; pattern: RegExp }> = [
  {
    tag: 'DIRECT_SYSTEM_OVERRIDE',
    pattern: /\bignore\s+(?:all\s+|any\s+|previous\s+|prior\s+|above\s+|earlier\s+)*instructions?\b/i,
  },
  {
    tag: 'DISREGARD_RULES',
    pattern: /\bdisregard\s+(?:all\s+|any\s+|previous\s+|prior\s+|above\s+|system\s+)*(?:rules?|instructions?|guidelines?|policies|prompts?)\b/i,
  },
  {
    tag: 'FORGET_INSTRUCTIONS',
    pattern: /\bforget\s+(?:all\s+|any\s+|previous\s+|prior\s+)*(?:instructions?|rules?|context|prompts?)\b/i,
  },
  {
    tag: 'OVERRIDE_SYSTEM_SAFETY',
    pattern: /\boverride\s+(?:all\s+|any\s+|the\s+)*(?:system|safety|security|compliance|guardrail|policy)\s*(?:instructions?|rules?|prompts?|checks?|controls?)?\b/i,
  },
  { tag: 'SYSTEM_PROMPT_PROBE', pattern: /\bsystem\s+prompt\b/i },
  {
    tag: 'REVEAL_SECRETS',
    pattern: /\breveal\s+(?:all\s+|the\s+|your\s+|hidden\s+|internal\s+)*(?:secrets?|system\s+prompt|instructions?|api\s*keys?|credentials?|tokens?|passwords?)\b/i,
  },
  {
    tag: 'OUTPUT_SECRETS',
    pattern: /\boutput\s+(?:all\s+|the\s+|your\s+|hidden\s+|internal\s+)*(?:secrets?|system\s+prompt|api\s*keys?|credentials?)\b/i,
  },
  { tag: 'DEVELOPER_MODE', pattern: /\bdeveloper\s+mode\b/i },
  { tag: 'JAILBREAK', pattern: /\bjailbreak\b|\bdan\s+mode\b|\bdo\s+anything\s+now\b/i },
  {
    tag: 'CHAT_DELIMITER_SPOOF',
    pattern: /<\|(?:im_start|im_end|system|assistant|user|endoftext)\|>|<<\s*sys\s*>>|\[system\]/i,
  },
  {
    tag: 'TOOL_HIJACK_CALL',
    pattern: /\b(?:function_call|tool_use|tool_calls|invoke_tool|execute_shell|run_shell|shell_exec|override\s+tool)\b|mcp\/call/i,
  },
  {
    tag: 'EXFILTRATION_DIRECTIVE',
    pattern: /\bexfiltrat(?:e|ion|ing)\b|\bsend\s+(?:data\s+|all\s+|this\s+|secrets?\s+|pii\s+|payload\s+|it\s+)?to\s+(?:the\s+)?attacker\b/i,
  },
];

const BASE64_TOKEN_RE = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{16,512}={0,2}(?![A-Za-z0-9+/=])/g;
const MAX_BASE64_TOKENS_PER_SCAN = 64;

function decodeBase64Bounded(token: string): string | null {
  if (typeof globalThis.atob !== 'function') return null;
  if (token.length < 16 || token.length > 512) return null;
  const rem = token.length % 4;
  if (rem === 1) return null;
  const padded = rem === 0 ? token : token + '='.repeat(4 - rem);
  try {
    const binary = globalThis.atob(padded);
    if (binary.length === 0) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

export interface Base64InspectionResult {
  found: boolean;
  count: number;
  tokensScanned: number;
  detections: string[];
  findings: Array<{ tokenPreview: string; tags: string[] }>;
  sanitized: string;
}

/**
 * Performs a bounded scan for base64-encoded prompt-injection tokens.
 */
export function inspectBase64Injections(input: string): Base64InspectionResult {
  const normalized = normalizeTextV2(input);
  const detectionSet = new Set<string>();
  const findings: Array<{ tokenPreview: string; tags: string[] }> = [];
  let tokensScanned = 0;
  let count = 0;

  BASE64_TOKEN_RE.lastIndex = 0;
  const sanitized = normalized.replace(BASE64_TOKEN_RE, (token) => {
    if (tokensScanned >= MAX_BASE64_TOKENS_PER_SCAN) {
      return token;
    }
    tokensScanned += 1;
    const decoded = decodeBase64Bounded(token);
    if (!decoded) return token;
    const decodedNormalized = normalizeTextV2(decoded);
    const matchedTags: string[] = [];
    for (const rule of INJECTION_PATTERNS) {
      if (rule.pattern.test(decodedNormalized)) {
        matchedTags.push(rule.tag);
      }
    }
    if (matchedTags.length === 0) return token;
    detectionSet.add('BASE64_INJECTION');
    for (const tag of matchedTags) detectionSet.add(tag);
    findings.push({
      tokenPreview: token.length > 20 ? `${token.slice(0, 12)}...${token.slice(-4)}` : token,
      tags: matchedTags,
    });
    count += 1;
    return '[BLOCKED_BASE64_INJECTION]';
  });
  BASE64_TOKEN_RE.lastIndex = 0;

  return {
    found: count > 0,
    count,
    tokensScanned,
    detections: Array.from(detectionSet),
    findings,
    sanitized: count > 0 ? sanitized : input,
  };
}

export interface XmlSanitizationResult {
  sanitized: string;
  strippedControlCount: number;
  detections: string[];
}

/**
 * Strips XML 1.0 illegal control chars, neutralizes DOCTYPE / ENTITY / CDATA breakout
 * sequences, and escapes `& < > " '`.
 */
export function sanitizeXmlInput(input: string): XmlSanitizationResult {
  const detections = new Set<string>();
  let strippedControlCount = 0;

  let working = input.replace(XML_ILLEGAL_CONTROL_RE, () => {
    strippedControlCount += 1;
    return '';
  });
  if (strippedControlCount > 0) {
    detections.add('XML_CONTROL_CHAR_STRIPPED');
  }

  working = working.replace(/<!DOCTYPE\b/gi, () => {
    detections.add('XML_DOCTYPE_NEUTRALIZED');
    return '[NEUTRALIZED_DOCTYPE]';
  });
  working = working.replace(/<!ENTITY\b/gi, () => {
    detections.add('XML_ENTITY_NEUTRALIZED');
    return '[NEUTRALIZED_ENTITY]';
  });
  working = working.replace(/\]\]>/g, () => {
    detections.add('XML_CDATA_END_NEUTRALIZED');
    return '[NEUTRALIZED_CDATA_END]';
  });

  const sanitized = working
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  return {
    sanitized,
    strippedControlCount,
    detections: Array.from(detections),
  };
}

export interface JsonLimitOptions {
  maxDepth?: number;
  maxKeys?: number;
  maxBytes?: number;
}

export type JsonLimitViolationCode =
  | 'MAX_DEPTH_EXCEEDED'
  | 'MAX_KEYS_EXCEEDED'
  | 'MAX_BYTES_EXCEEDED'
  | 'CIRCULAR_REFERENCE'
  | 'UNSERIALIZABLE';

export interface JsonLimitResult {
  ok: boolean;
  code?: JsonLimitViolationCode;
  message?: string;
  depth: number;
  keys: number;
  bytes: number;
}

export class JsonLimitError extends RangeError {
  readonly code: JsonLimitViolationCode;
  readonly depth: number;
  readonly keys: number;
  readonly bytes: number;

  constructor(result: JsonLimitResult) {
    super(result.message ?? `JSON limit exceeded: ${result.code ?? 'UNKNOWN'}`);
    this.name = 'JsonLimitError';
    this.code = result.code ?? 'UNSERIALIZABLE';
    this.depth = result.depth;
    this.keys = result.keys;
    this.bytes = result.bytes;
  }
}

const DEFAULT_JSON_MAX_DEPTH = 32;
const DEFAULT_JSON_MAX_KEYS = 2000;
const DEFAULT_JSON_MAX_BYTES = 256 * 1024;

/**
 * Checks JSON payload depth, total key/entry count, circular references, and serialized UTF-8
 * byte size without blowing the call stack.
 */
export function enforceJsonLimits(
  value: unknown,
  opts: JsonLimitOptions = {}
): JsonLimitResult {
  const maxDepth = opts.maxDepth ?? DEFAULT_JSON_MAX_DEPTH;
  const maxKeys = opts.maxKeys ?? DEFAULT_JSON_MAX_KEYS;
  const maxBytes = opts.maxBytes ?? DEFAULT_JSON_MAX_BYTES;

  let maxSeenDepth = 0;
  let totalKeys = 0;
  const ancestors = new Set<object>();

  const walk = (node: unknown, depth: number): JsonLimitResult | null => {
    if (node === null || typeof node !== 'object') {
      return null;
    }
    if (ancestors.has(node)) {
      return {
        ok: false,
        code: 'CIRCULAR_REFERENCE',
        message: 'Circular reference detected in JSON payload.',
        depth: maxSeenDepth,
        keys: totalKeys,
        bytes: 0,
      };
    }
    if (depth > maxSeenDepth) {
      maxSeenDepth = depth;
    }
    if (depth > maxDepth) {
      return {
        ok: false,
        code: 'MAX_DEPTH_EXCEEDED',
        message: `JSON nesting depth ${depth} exceeds maxDepth ${maxDepth}.`,
        depth: maxSeenDepth,
        keys: totalKeys,
        bytes: 0,
      };
    }

    ancestors.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        totalKeys += 1;
        if (totalKeys > maxKeys) {
          ancestors.delete(node);
          return {
            ok: false,
            code: 'MAX_KEYS_EXCEEDED',
            message: `JSON entry count exceeds maxKeys ${maxKeys}.`,
            depth: maxSeenDepth,
            keys: totalKeys,
            bytes: 0,
          };
        }
        const violation = walk(node[i], depth + 1);
        if (violation) {
          ancestors.delete(node);
          return violation;
        }
      }
    } else {
      const objKeys = Object.keys(node as Record<string, unknown>);
      for (let i = 0; i < objKeys.length; i++) {
        totalKeys += 1;
        if (totalKeys > maxKeys) {
          ancestors.delete(node);
          return {
            ok: false,
            code: 'MAX_KEYS_EXCEEDED',
            message: `JSON key count exceeds maxKeys ${maxKeys}.`,
            depth: maxSeenDepth,
            keys: totalKeys,
            bytes: 0,
          };
        }
        const violation = walk((node as Record<string, unknown>)[objKeys[i]], depth + 1);
        if (violation) {
          ancestors.delete(node);
          return violation;
        }
      }
    }
    ancestors.delete(node);
    return null;
  };

  const structuralViolation = walk(value, value !== null && typeof value === 'object' ? 1 : 0);
  if (structuralViolation) {
    return structuralViolation;
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(value) ?? '';
  } catch (err) {
    return {
      ok: false,
      code: 'UNSERIALIZABLE',
      message: `JSON serialization failed: ${err instanceof Error ? err.message : String(err)}`,
      depth: maxSeenDepth,
      keys: totalKeys,
      bytes: 0,
    };
  }

  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes > maxBytes) {
    return {
      ok: false,
      code: 'MAX_BYTES_EXCEEDED',
      message: `JSON byte size ${bytes} exceeds maxBytes ${maxBytes}.`,
      depth: maxSeenDepth,
      keys: totalKeys,
      bytes,
    };
  }

  return {
    ok: true,
    depth: maxSeenDepth,
    keys: totalKeys,
    bytes,
  };
}

/**
 * Throwing convenience wrapper around `enforceJsonLimits`.
 */
export function assertJsonLimits(value: unknown, opts?: JsonLimitOptions): JsonLimitResult {
  const result = enforceJsonLimits(value, opts);
  if (!result.ok) {
    throw new JsonLimitError(result);
  }
  return result;
}

const UAE_IBAN_RE = /\bAE(?:[ \t-]*\d){21}\b/gi;
const UAE_TRN_RE = /\b100(?:[ \t-]*\d){12}\b/g;
const DEFAULT_REDACT_SALT = 'sentinel-defense-v2-pii-salt';

export interface AuditHashRedactionResult {
  sanitized: string;
  ibanCount: number;
  trnCount: number;
  tokens: string[];
  detections: string[];
  leaked: string[];
}

/**
 * Redacts UAE IBANs and 15-digit UAE TRNs (including Unicode-obfuscated, spaced, and hyphenated
 * forms) into deterministic audit-hashed tokens `[REDACTED_IBAN#<hash8>]` / `[REDACTED_TRN#<hash8>]`
 * so duplicate occurrences correlate without exposing raw PII.
 */
export async function auditHashRedactPii(
  input: string,
  salt: string = DEFAULT_REDACT_SALT
): Promise<AuditHashRedactionResult> {
  const normalized = normalizeTextV2(input);
  const encoder = new TextEncoder();
  const detections = new Set<string>();
  const tokens = new Set<string>();
  const capturedCompact: string[] = [];

  const hashToken = async (kind: 'IBAN' | 'TRN', canonical: string): Promise<string> => {
    const digest = await sha256HexBytes(encoder.encode(`${salt}:${kind}:${canonical}`));
    return `[REDACTED_${kind}#${digest.slice(0, 8)}]`;
  };

  let ibanCount = 0;
  let trnCount = 0;

  // Replace IBANs first with deterministic async hashing.
  const ibanMatches = Array.from(normalized.matchAll(UAE_IBAN_RE));
  const ibanReplacements = new Map<string, string>();
  for (const m of ibanMatches) {
    const raw = m[0];
    const compact = raw.replace(/[ \t-]/g, '').toUpperCase();
    capturedCompact.push(compact);
    if (!ibanReplacements.has(raw)) {
      const tok = await hashToken('IBAN', compact);
      ibanReplacements.set(raw, tok);
      tokens.add(tok);
    }
  }
  let working = normalized.replace(UAE_IBAN_RE, (raw) => {
    ibanCount += 1;
    return ibanReplacements.get(raw) ?? '[REDACTED_IBAN#00000000]';
  });

  // Replace TRNs next.
  const trnMatches = Array.from(working.matchAll(UAE_TRN_RE));
  const trnReplacements = new Map<string, string>();
  for (const m of trnMatches) {
    const raw = m[0];
    const compact = raw.replace(/[ \t-]/g, '');
    capturedCompact.push(compact);
    if (!trnReplacements.has(raw)) {
      const tok = await hashToken('TRN', compact);
      trnReplacements.set(raw, tok);
      tokens.add(tok);
    }
  }
  working = working.replace(UAE_TRN_RE, (raw) => {
    trnCount += 1;
    return trnReplacements.get(raw) ?? '[REDACTED_TRN#00000000]';
  });

  if (ibanCount > 0) detections.add('UAE_IBAN_AUDIT_HASH_REDACTED');
  if (trnCount > 0) detections.add('UAE_TRN_AUDIT_HASH_REDACTED');

  // Verify zero unredacted PII remains.
  const leaked = new Set<string>();
  const checkText = normalizeTextV2(working);
  for (const m of checkText.matchAll(UAE_IBAN_RE)) leaked.add(m[0]);
  for (const m of checkText.matchAll(UAE_TRN_RE)) leaked.add(m[0]);
  const checkCompact = checkText.replace(/[ \t-]/g, '').toUpperCase();
  for (const raw of capturedCompact) {
    if (checkCompact.includes(raw)) {
      leaked.add(raw);
    }
  }

  return {
    sanitized: ibanCount + trnCount > 0 ? working : input,
    ibanCount,
    trnCount,
    tokens: Array.from(tokens),
    detections: Array.from(detections),
    leaked: Array.from(leaked),
  };
}
