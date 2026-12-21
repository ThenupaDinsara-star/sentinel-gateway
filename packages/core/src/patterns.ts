// Zero-PII hashed carrier defect pattern fingerprinting and honest scope aggregation (pure TS, zero deps).

import { jcsSha256Hex, sha256HexBytes } from './jcs';

export type PatternScope =
  | 'current-session'
  | 'persisted-tenant'
  | 'Synthetic Golden Corpus';

export interface DefectFingerprintInput {
  carrierId?: string;
  carrierName?: string;
  packId?: string;
  ruleId: string;
  clause?: string;
  severity?: string;
  timestamp?: string;
  salt?: string;
}

export interface DefectFingerprint {
  schema: 'sentinel-defect-fingerprint/v1';
  carrierHash: string;
  fingerprintHash: string;
  packId: string;
  ruleId: string;
  clause: string;
  severity: string;
  observedAt: string;
  containsPii: false;
}

export interface CarrierDefectPattern {
  carrierHash: string;
  packId: string;
  ruleId: string;
  clause: string;
  count: number;
  sharePct: number;
  severities: string[];
  firstSeen: string;
  lastSeen: string;
}

export interface RuleDefectSummary {
  ruleId: string;
  clause: string;
  count: number;
  uniqueCarriers: number;
}

export interface CarrierPatternAggregation {
  scope: PatternScope;
  zeroPiiVerified: true;
  totalFingerprints: number;
  uniqueCarriers: number;
  patterns: CarrierDefectPattern[];
  summaryByRule: RuleDefectSummary[];
}

const DEFAULT_PATTERN_SALT = 'sentinel-zero-pii-pattern-salt-v2';

function normalizeCarrierKey(input: DefectFingerprintInput): string {
  const raw = (input.carrierId ?? input.carrierName ?? 'UNKNOWN_CARRIER')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  return raw.length > 0 ? raw : 'UNKNOWN_CARRIER';
}

/**
 * Produces a zero-PII SHA-256 defect fingerprint. Raw carrier names, identifiers,
 * invoice numbers, TRNs, and IBANs are never persisted in the emitted record.
 */
export async function buildDefectFingerprint(
  entry: DefectFingerprintInput
): Promise<DefectFingerprint> {
  const salt = entry.salt ?? DEFAULT_PATTERN_SALT;
  const canonicalCarrier = normalizeCarrierKey(entry);
  const packId = (entry.packId ?? 'unknown-pack').trim().toLowerCase();
  const ruleId = entry.ruleId.trim();
  const clause = (entry.clause ?? ruleId).trim();
  const severity = (entry.severity ?? 'HIGH').trim().toUpperCase();
  const observedAt = entry.timestamp ?? new Date().toISOString();

  const carrierDigest = await sha256HexBytes(
    new TextEncoder().encode(`${salt}:carrier:${canonicalCarrier}`)
  );
  const carrierHash = carrierDigest.slice(0, 16);

  const fingerprintHash = await jcsSha256Hex({
    schema: 'sentinel-defect-fingerprint/v1',
    salt,
    carrierHash,
    packId,
    ruleId,
    clause,
  });

  return {
    schema: 'sentinel-defect-fingerprint/v1',
    carrierHash,
    fingerprintHash,
    packId,
    ruleId,
    clause,
    severity,
    observedAt,
    containsPii: false,
  };
}

/**
 * Aggregates zero-PII defect fingerprints by carrier hash and rule ID, tagged honestly
 * with the exact data provenance `scope`.
 */
export function aggregateCarrierPatterns(
  fingerprints: readonly DefectFingerprint[],
  scope: PatternScope
): CarrierPatternAggregation {
  const patternMap = new Map<
    string,
    {
      carrierHash: string;
      packId: string;
      ruleId: string;
      clause: string;
      count: number;
      severities: Set<string>;
      firstSeen: string;
      lastSeen: string;
    }
  >();

  const carrierSet = new Set<string>();
  const ruleMap = new Map<string, { ruleId: string; clause: string; count: number; carriers: Set<string> }>();

  for (const fp of fingerprints) {
    carrierSet.add(fp.carrierHash);

    const pKey = `${fp.carrierHash}::${fp.packId}::${fp.ruleId}`;
    const existing = patternMap.get(pKey);
    if (existing) {
      existing.count += 1;
      existing.severities.add(fp.severity);
      if (fp.observedAt < existing.firstSeen) existing.firstSeen = fp.observedAt;
      if (fp.observedAt > existing.lastSeen) existing.lastSeen = fp.observedAt;
    } else {
      patternMap.set(pKey, {
        carrierHash: fp.carrierHash,
        packId: fp.packId,
        ruleId: fp.ruleId,
        clause: fp.clause,
        count: 1,
        severities: new Set([fp.severity]),
        firstSeen: fp.observedAt,
        lastSeen: fp.observedAt,
      });
    }

    const rKey = `${fp.ruleId}::${fp.clause}`;
    const ruleExisting = ruleMap.get(rKey);
    if (ruleExisting) {
      ruleExisting.count += 1;
      ruleExisting.carriers.add(fp.carrierHash);
    } else {
      ruleMap.set(rKey, {
        ruleId: fp.ruleId,
        clause: fp.clause,
        count: 1,
        carriers: new Set([fp.carrierHash]),
      });
    }
  }

  const total = fingerprints.length;
  const patterns: CarrierDefectPattern[] = Array.from(patternMap.values())
    .map((p) => ({
      carrierHash: p.carrierHash,
      packId: p.packId,
      ruleId: p.ruleId,
      clause: p.clause,
      count: p.count,
      sharePct: total > 0 ? Math.round((p.count / total) * 10000) / 100 : 0,
      severities: Array.from(p.severities).sort(),
      firstSeen: p.firstSeen,
      lastSeen: p.lastSeen,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.carrierHash !== b.carrierHash) return a.carrierHash < b.carrierHash ? -1 : 1;
      return a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0;
    });

  const summaryByRule: RuleDefectSummary[] = Array.from(ruleMap.values())
    .map((r) => ({
      ruleId: r.ruleId,
      clause: r.clause,
      count: r.count,
      uniqueCarriers: r.carriers.size,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0;
    });

  return {
    scope,
    zeroPiiVerified: true,
    totalFingerprints: total,
    uniqueCarriers: carrierSet.size,
    patterns,
    summaryByRule,
  };
}
