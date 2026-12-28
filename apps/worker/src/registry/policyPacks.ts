/**
 * Sentinel Gateway v4.0 Policy Pack Registry (`apps/worker/src/registry/policyPacks.ts`).
 *
 * Exposes hero recovery packs first alongside preserved v2/v3 secondary packs.
 */

import { jcsSha256Hex } from '../../../../packages/core/src/jcs';

export interface V4PolicyPackDescriptor {
  pack_id: string;
  version: string;
  tier: 'HERO' | 'SECONDARY';
  name: string;
  authority: string;
  rule_count: number;
  schema_hash: string;
  price_per_audit_usd: number;
  dossier_usd: number;
  contingency_pct: number;
  free_audits_unauth: number;
  disclaimer: string;
}

const SCOPE_DISCLAIMER =
  'Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.';

const RAW_PACKS: Array<Omit<V4PolicyPackDescriptor, 'schema_hash'>> = [
  {
    pack_id: 'retail-1p-deductions-v4',
    version: '4.0.0',
    tier: 'HERO',
    name: 'Retail 1P Deduction & Line-Item Shortage Recovery (Amazon -SC / Walmart OTIF / Target)',
    authority: 'Amazon Vendor Central (post-Aug 2025 line-by-line), Walmart APDP/OTIF, Target',
    rule_count: 14,
    price_per_audit_usd: 15.0,
    dossier_usd: 49.0,
    contingency_pct: 20,
    free_audits_unauth: 3,
    disclaimer: SCOPE_DISCLAIMER,
  },
  {
    pack_id: 'agentic-disputes-v4',
    version: '4.0.0',
    tier: 'HERO',
    name: 'VAMP / GMAP & Agentic Commerce Mandate Clearinghouse (Visa 4.1.23 / AP2 / ACP / UCP)',
    authority: 'Visa VAMP (Apr 2026) & Core Rule 4.1.23, Mastercard ECM/GMAP (Apr 2027), AP2/ACP/UCP',
    rule_count: 12,
    price_per_audit_usd: 15.0,
    dossier_usd: 49.0,
    contingency_pct: 20,
    free_audits_unauth: 3,
    disclaimer: SCOPE_DISCLAIMER,
  },
  {
    pack_id: 'us-fmc-46cfr541-v3',
    version: '3.1.0',
    tier: 'SECONDARY',
    name: 'US FMC 46 CFR Part 541 Demurrage & Detention (§ 541.4 ADVISORY post-vacatur)',
    authority: 'Federal Maritime Commission 46 CFR Part 541',
    rule_count: 11,
    price_per_audit_usd: 15.0,
    dossier_usd: 49.0,
    contingency_pct: 20,
    free_audits_unauth: 3,
    disclaimer: SCOPE_DISCLAIMER,
  },
  {
    pack_id: 'uae-pint-ae-v1',
    version: '1.0.5',
    tier: 'SECONDARY',
    name: 'UAE Peppol PINT AE 1.0.5 Pre-Flight E-Invoicing (MOD_01-MOD_13)',
    authority: 'UAE Ministry of Finance / FTA PINT-AE-1.0.5',
    rule_count: 13,
    price_per_audit_usd: 15.0,
    dossier_usd: 49.0,
    contingency_pct: 0,
    free_audits_unauth: 3,
    disclaimer: SCOPE_DISCLAIMER,
  },
  {
    pack_id: 'icc-ucp600-v1',
    version: '1.0.0',
    tier: 'SECONDARY',
    name: 'ICC UCP 600 / ISBP 821 Letter of Credit Cross-Document Check',
    authority: 'International Chamber of Commerce UCP 600',
    rule_count: 16,
    price_per_audit_usd: 15.0,
    dossier_usd: 49.0,
    contingency_pct: 20,
    free_audits_unauth: 3,
    disclaimer: SCOPE_DISCLAIMER,
  },
];

let cachedPacks: V4PolicyPackDescriptor[] | null = null;

export async function listV4PolicyPacks(): Promise<V4PolicyPackDescriptor[]> {
  if (cachedPacks) return cachedPacks;
  const result: V4PolicyPackDescriptor[] = [];
  for (const p of RAW_PACKS) {
    const schema_hash = await jcsSha256Hex({
      pack_id: p.pack_id,
      version: p.version,
      rule_count: p.rule_count,
      price_per_audit_usd: p.price_per_audit_usd,
      dossier_usd: p.dossier_usd,
      contingency_pct: p.contingency_pct,
    });
    result.push({ ...p, schema_hash });
  }
  cachedPacks = result;
  return result;
}
