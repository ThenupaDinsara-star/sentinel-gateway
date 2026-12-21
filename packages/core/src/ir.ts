// Declarative Policy IR (zero dependencies, pure TypeScript, hashable via RFC 8785 JCS).

import { canonicalizeJcs, jcsSha256Hex } from './jcs';

export type PolicyPackId =
  | 'fmc541'
  | 'ucp600'
  | 'pint-ae'
  | 'three-way-match'
  | 'naic-mpci';

export type PolicySeverity = 'VOIDABLE' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'ADVISORY';
export type PolicyVerdict = 'PASS' | 'FAIL' | 'ADVISORY' | 'HOLD';
export type PolicyCurrency = 'USD' | 'AED' | 'EUR' | 'GBP' | string;

export interface PolicyEvidenceRef {
  field: string;
  page?: number;
  bbox?: [number, number, number, number];
  confidence?: number;
  quote?: string;
}

export interface PolicyFinding {
  packId: PolicyPackId;
  ruleId: string;
  clause: string;
  subsection?: string;
  severity: PolicySeverity;
  verdict: 'FAIL' | 'ADVISORY';
  message: string;
  exposureAmount?: number;
  exposureCurrency?: PolicyCurrency;
  exposureKey?: string; // Deduplication key across composed multi-pack runs
  fieldPath?: string;
  remediation?: string;
  evidence?: PolicyEvidenceRef[];
  metadata?: Record<string, unknown>;
}

export interface RuleTraceEntry {
  packId: PolicyPackId;
  ruleId: string;
  clause: string;
  status: 'PASS' | 'FAIL' | 'ADVISORY' | 'SKIPPED';
  duration_ms: number;
  message?: string;
  dependsOn?: string[];
}

export interface PolicyRuleDescriptor {
  ruleId: string;
  clause: string;
  title: string;
  severity: PolicySeverity;
  category: string;
  dependsOn?: string[];
  voidableOnFail?: boolean;
  exposureKey?: string;
  description: string;
}

export interface PolicyRuleContext<TPayload = unknown> {
  payload: TPayload;
  asOfDate: string; // YYYY-MM-DD UTC default
  tenantId?: string;
  metadata?: Record<string, unknown>;
  priorResults: Map<string, RuleEvaluationOutput>;
}

export interface RuleEvaluationOutput {
  status: 'PASS' | 'FAIL' | 'ADVISORY' | 'SKIPPED';
  finding?: Omit<PolicyFinding, 'packId' | 'ruleId' | 'clause' | 'severity'> & {
    severity?: PolicySeverity;
  };
  findings?: Array<
    Omit<PolicyFinding, 'packId' | 'ruleId' | 'clause' | 'severity'> & {
      severity?: PolicySeverity;
    }
  >;
  message?: string;
}

export interface PolicyRule<TPayload = unknown> extends PolicyRuleDescriptor {
  evaluate: (ctx: PolicyRuleContext<TPayload>) => RuleEvaluationOutput;
}

export interface PolicyPack<TPayload = unknown> {
  id: PolicyPackId;
  name: string;
  version: string;
  authority: string;
  effectiveDate: string;
  defaultCurrency: PolicyCurrency;
  disclaimer: string;
  rules: PolicyRule<TPayload>[];
  postProcess?: (
    ctx: PolicyRuleContext<TPayload>,
    findings: PolicyFinding[],
    trace: RuleTraceEntry[]
  ) => Record<string, unknown>;
}

export interface PolicyPackIrSnapshot {
  id: PolicyPackId;
  name: string;
  version: string;
  authority: string;
  effectiveDate: string;
  defaultCurrency: PolicyCurrency;
  ruleCount: number;
  rules: PolicyRuleDescriptor[];
}

export interface PolicyEvaluationResult {
  packId: PolicyPackId;
  packName: string;
  packVersion: string;
  authority: string;
  policyIrHash: string;
  verdict: PolicyVerdict;
  voidable: boolean;
  currency: PolicyCurrency;
  totalExposure: number;
  findings: PolicyFinding[];
  advisories: PolicyFinding[];
  ruleTrace: RuleTraceEntry[];
  cpu_ms: number;
  disclaimer: string;
  artifacts: Record<string, unknown>;
}

export interface ComposedEvaluationResult {
  verdict: PolicyVerdict;
  packIds: PolicyPackId[];
  combinedPolicyIrHash: string;
  findings: PolicyFinding[];
  advisories: PolicyFinding[];
  deduplicatedExposureByCurrency: Record<string, number>;
  deduplicatedExposureKeys: string[];
  packResults: PolicyEvaluationResult[];
  cpu_ms: number;
  disclaimer: string;
}

export function extractPolicyIrSnapshot<TPayload>(
  pack: PolicyPack<TPayload>
): PolicyPackIrSnapshot {
  const rules: PolicyRuleDescriptor[] = pack.rules
    .map((r) => ({
      ruleId: r.ruleId,
      clause: r.clause,
      title: r.title,
      severity: r.severity,
      category: r.category,
      ...(r.dependsOn && r.dependsOn.length > 0 ? { dependsOn: [...r.dependsOn].sort() } : {}),
      ...(r.voidableOnFail !== undefined ? { voidableOnFail: r.voidableOnFail } : {}),
      ...(r.exposureKey ? { exposureKey: r.exposureKey } : {}),
      description: r.description,
    }))
    .sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));

  return {
    id: pack.id,
    name: pack.name,
    version: pack.version,
    authority: pack.authority,
    effectiveDate: pack.effectiveDate,
    defaultCurrency: pack.defaultCurrency,
    ruleCount: rules.length,
    rules,
  };
}

export function canonicalizePolicyIr<TPayload>(pack: PolicyPack<TPayload>): string {
  return canonicalizeJcs(extractPolicyIrSnapshot(pack));
}

export async function hashPolicyIr<TPayload>(pack: PolicyPack<TPayload>): Promise<string> {
  return jcsSha256Hex(extractPolicyIrSnapshot(pack));
}

export async function compilePolicyIrBundle<TPayload>(
  packs: PolicyPack<TPayload>[]
): Promise<{ bundleHash: string; snapshots: PolicyPackIrSnapshot[] }> {
  const snapshots = packs
    .map((p) => extractPolicyIrSnapshot(p))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const bundleHash = await jcsSha256Hex({ schema: 'sentinel-policy-ir/v2', packs: snapshots });
  return { bundleHash, snapshots };
}
