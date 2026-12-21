// Deterministic DAG Policy Solver with cross-pack exposure deduplication (zero deps).

import {
  extractPolicyIrSnapshot,
  hashPolicyIr,
  type ComposedEvaluationResult,
  type PolicyEvaluationResult,
  type PolicyFinding,
  type PolicyPack,
  type PolicyRule,
  type PolicyRuleContext,
  type PolicyVerdict,
  type RuleEvaluationOutput,
  type RuleTraceEntry,
} from './ir';
import { jcsSha256Hex } from './jcs';

export interface SolveOptions {
  asOfDate?: string;
  tenantId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Topologically orders rules according to `dependsOn`, breaking ties lexicographically by `ruleId`
 * for strictly deterministic execution order. Throws on missing dependencies or cycles.
 */
export function resolveRuleDependencies<TPayload>(
  rules: PolicyRule<TPayload>[]
): PolicyRule<TPayload>[] {
  const byId = new Map<string, PolicyRule<TPayload>>();
  for (const rule of rules) {
    if (byId.has(rule.ruleId)) {
      throw new Error(`Duplicate ruleId in policy pack: ${rule.ruleId}`);
    }
    byId.set(rule.ruleId, rule);
  }

  const state = new Map<string, 'visiting' | 'visited'>();
  const ordered: PolicyRule<TPayload>[] = [];

  const visit = (rule: PolicyRule<TPayload>, stack: string[]) => {
    const s = state.get(rule.ruleId);
    if (s === 'visited') return;
    if (s === 'visiting') {
      throw new Error(`Circular rule dependency detected: ${[...stack, rule.ruleId].join(' -> ')}`);
    }
    state.set(rule.ruleId, 'visiting');
    const deps = [...(rule.dependsOn ?? [])].sort();
    for (const depId of deps) {
      const depRule = byId.get(depId);
      if (!depRule) {
        throw new Error(`Rule ${rule.ruleId} depends on unknown rule ${depId}`);
      }
      visit(depRule, [...stack, rule.ruleId]);
    }
    state.set(rule.ruleId, 'visited');
    ordered.push(rule);
  };

  const sortedRules = [...rules].sort((a, b) =>
    a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0
  );
  for (const rule of sortedRules) {
    visit(rule, []);
  }
  return ordered;
}

function normalizeDate(input?: string): string {
  if (input && /^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  return new Date().toISOString().slice(0, 10);
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Evaluates a single declarative PolicyPack deterministically.
 */
export async function evaluatePolicyPack<TPayload>(
  pack: PolicyPack<TPayload>,
  payload: TPayload,
  options: SolveOptions = {}
): Promise<PolicyEvaluationResult> {
  const start = performance.now();
  const orderedRules = resolveRuleDependencies(pack.rules);
  const policyIrHash = await hashPolicyIr(pack);

  const priorResults = new Map<string, RuleEvaluationOutput>();
  const ctx: PolicyRuleContext<TPayload> = {
    payload,
    asOfDate: normalizeDate(options.asOfDate),
    tenantId: options.tenantId,
    metadata: options.metadata,
    priorResults,
  };

  const findings: PolicyFinding[] = [];
  const advisories: PolicyFinding[] = [];
  const ruleTrace: RuleTraceEntry[] = [];
  let voidable = false;

  for (const rule of orderedRules) {
    const ruleStart = performance.now();
    const output = rule.evaluate(ctx);
    priorResults.set(rule.ruleId, output);

    const rawFindings = [
      ...(output.finding ? [output.finding] : []),
      ...(output.findings ?? []),
    ];

    for (const raw of rawFindings) {
      const normalized: PolicyFinding = {
        ...raw,
        packId: pack.id,
        ruleId: rule.ruleId,
        clause: rule.clause,
        severity: raw.severity ?? rule.severity,
        exposureCurrency: raw.exposureCurrency ?? pack.defaultCurrency,
        ...(raw.exposureKey ?? rule.exposureKey
          ? { exposureKey: raw.exposureKey ?? rule.exposureKey }
          : {}),
      };
      if (normalized.verdict === 'ADVISORY' || normalized.severity === 'ADVISORY') {
        advisories.push(normalized);
      } else {
        findings.push(normalized);
        if (rule.voidableOnFail || normalized.severity === 'VOIDABLE') {
          voidable = true;
        }
      }
    }

    ruleTrace.push({
      packId: pack.id,
      ruleId: rule.ruleId,
      clause: rule.clause,
      status: output.status,
      duration_ms: Number((performance.now() - ruleStart).toFixed(3)),
      ...(output.message ? { message: output.message } : {}),
      ...(rule.dependsOn && rule.dependsOn.length > 0 ? { dependsOn: rule.dependsOn } : {}),
    });
  }

  // Deduplicate financial exposure within the pack by exposureKey (take max per key).
  const keyMax = new Map<string, number>();
  let unkeyedTotal = 0;
  for (const f of findings) {
    const amt = typeof f.exposureAmount === 'number' && Number.isFinite(f.exposureAmount) && f.exposureAmount > 0
      ? f.exposureAmount
      : 0;
    if (amt === 0) continue;
    if (f.exposureKey) {
      const prev = keyMax.get(f.exposureKey) ?? 0;
      if (amt > prev) keyMax.set(f.exposureKey, amt);
    } else {
      unkeyedTotal += amt;
    }
  }
  let totalExposure = unkeyedTotal;
  for (const amt of keyMax.values()) totalExposure += amt;

  const artifacts = pack.postProcess ? pack.postProcess(ctx, findings, ruleTrace) : {};

  let verdict: PolicyVerdict = 'PASS';
  if (findings.length > 0) {
    verdict = 'FAIL';
  } else if (advisories.length > 0) {
    verdict = 'ADVISORY';
  }

  return {
    packId: pack.id,
    packName: pack.name,
    packVersion: pack.version,
    authority: pack.authority,
    policyIrHash,
    verdict,
    voidable,
    currency: pack.defaultCurrency,
    totalExposure: roundMoney(totalExposure),
    findings,
    advisories,
    ruleTrace,
    cpu_ms: Number((performance.now() - start).toFixed(3)),
    disclaimer: pack.disclaimer,
    artifacts,
  };
}

/**
 * Evaluates multiple policy packs and deduplicates overlapping financial exposure across packs
 * using `(currency, exposureKey)` max-aggregation so defects are never double-counted.
 */
export async function composePolicyPacks(
  packsWithPayloads: Array<{ pack: PolicyPack<any>; payload: unknown }>,
  options: SolveOptions = {}
): Promise<ComposedEvaluationResult> {
  const start = performance.now();
  const packResults: PolicyEvaluationResult[] = [];
  const allFindings: PolicyFinding[] = [];
  const allAdvisories: PolicyFinding[] = [];

  for (const item of packsWithPayloads) {
    const res = await evaluatePolicyPack(item.pack, item.payload, options);
    packResults.push(res);
    allFindings.push(...res.findings);
    allAdvisories.push(...res.advisories);
  }

  // Deduplicate exposure across composed packs by currency + exposureKey (max wins).
  const keyedMax = new Map<string, { currency: string; key: string; amount: number }>();
  const unkeyedByCurrency = new Map<string, number>();

  for (const f of allFindings) {
    const amt = typeof f.exposureAmount === 'number' && Number.isFinite(f.exposureAmount) && f.exposureAmount > 0
      ? f.exposureAmount
      : 0;
    if (amt === 0) continue;
    const currency = f.exposureCurrency || 'USD';
    if (f.exposureKey) {
      const composite = `${currency}::${f.exposureKey}`;
      const existing = keyedMax.get(composite);
      if (!existing || amt > existing.amount) {
        keyedMax.set(composite, { currency, key: f.exposureKey, amount: amt });
      }
    } else {
      unkeyedByCurrency.set(currency, (unkeyedByCurrency.get(currency) ?? 0) + amt);
    }
  }

  const totals = new Map<string, number>();
  for (const [curr, amt] of unkeyedByCurrency.entries()) {
    totals.set(curr, (totals.get(curr) ?? 0) + amt);
  }
  const deduplicatedExposureKeys: string[] = [];
  for (const entry of keyedMax.values()) {
    deduplicatedExposureKeys.push(`${entry.currency}:${entry.key}`);
    totals.set(entry.currency, (totals.get(entry.currency) ?? 0) + entry.amount);
  }

  const deduplicatedExposureByCurrency: Record<string, number> = {};
  for (const curr of [...totals.keys()].sort()) {
    deduplicatedExposureByCurrency[curr] = roundMoney(totals.get(curr) ?? 0);
  }

  const snapshots = packsWithPayloads
    .map((p) => extractPolicyIrSnapshot(p.pack))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const combinedPolicyIrHash = await jcsSha256Hex({
    schema: 'sentinel-composed-ir/v2',
    packs: snapshots,
  });

  let verdict: PolicyVerdict = 'PASS';
  if (allFindings.length > 0) {
    verdict = 'FAIL';
  } else if (allAdvisories.length > 0) {
    verdict = 'ADVISORY';
  }

  return {
    verdict,
    packIds: packResults.map((r) => r.packId),
    combinedPolicyIrHash,
    findings: allFindings,
    advisories: allAdvisories,
    deduplicatedExposureByCurrency,
    deduplicatedExposureKeys: deduplicatedExposureKeys.sort(),
    packResults,
    cpu_ms: Number((performance.now() - start).toFixed(3)),
    disclaimer:
      'Automated invoice verification, cryptographic archiving, and factual draft generation only — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.',
  };
}
