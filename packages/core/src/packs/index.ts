// Policy Pack Registry for Sentinel Gateway v2.0.0-final.

import type { PolicyCurrency, PolicyPack, PolicyPackId } from '../ir';
import {
  FMC541_DRAFT_DISCLAIMER,
  FMC541_EXPOSURE_KEY,
  buildFmc541DisputeDraft,
  computeFmc541Clocks,
  fmc541Pack,
  type Fmc541BilledPartyRole,
  type Fmc541Clocks,
  type Fmc541DailyRateLine,
  type Fmc541DisputeDraft,
  type Fmc541Invoice,
  type Fmc541IssuerRole,
} from './fmc541';
import {
  naicMpciPack,
  type NaicMpciPayload,
} from './naicMpci';
import {
  PINT_AE_EXPOSURE_KEY,
  pintAePack,
  type PintAePayload,
} from './pintAe';
import {
  threeWayMatchPack,
  type ThreeWayAccessorial,
  type ThreeWayLineItem,
  type ThreeWayMatchPayload,
  type ThreeWayTolerances,
} from './threeWayMatch';
import {
  UCP600_EXPOSURE_KEY,
  ucp600Pack,
  type Ucp600AirWaybill,
  type Ucp600AmendmentPatch,
  type Ucp600BillOfLading,
  type Ucp600CertificateOfOrigin,
  type Ucp600CommercialInvoice,
  type Ucp600DiscrepancyEdge,
  type Ucp600DiscrepancyGraph,
  type Ucp600DocumentNode,
  type Ucp600Insurance,
  type Ucp600Mt700,
  type Ucp600Packet,
  type Ucp600PackingList,
} from './ucp600';

export {
  FMC541_DRAFT_DISCLAIMER,
  FMC541_EXPOSURE_KEY,
  PINT_AE_EXPOSURE_KEY,
  UCP600_EXPOSURE_KEY,
  buildFmc541DisputeDraft,
  computeFmc541Clocks,
  fmc541Pack,
  naicMpciPack,
  pintAePack,
  threeWayMatchPack,
  ucp600Pack,
};

export type {
  Fmc541BilledPartyRole,
  Fmc541Clocks,
  Fmc541DailyRateLine,
  Fmc541DisputeDraft,
  Fmc541Invoice,
  Fmc541IssuerRole,
  NaicMpciPayload,
  PintAePayload,
  ThreeWayAccessorial,
  ThreeWayLineItem,
  ThreeWayMatchPayload,
  ThreeWayTolerances,
  Ucp600AirWaybill,
  Ucp600AmendmentPatch,
  Ucp600BillOfLading,
  Ucp600CertificateOfOrigin,
  Ucp600CommercialInvoice,
  Ucp600DiscrepancyEdge,
  Ucp600DiscrepancyGraph,
  Ucp600DocumentNode,
  Ucp600Insurance,
  Ucp600Mt700,
  Ucp600Packet,
  Ucp600PackingList,
};

export interface PolicyPackMetadata {
  id: PolicyPackId;
  name: string;
  version: string;
  authority: string;
  effectiveDate: string;
  defaultCurrency: PolicyCurrency;
  ruleCount: number;
  disclaimer: string;
}

export const POLICY_PACK_REGISTRY: Record<PolicyPackId, PolicyPack<any>> = {
  fmc541: fmc541Pack,
  ucp600: ucp600Pack,
  'pint-ae': pintAePack,
  'three-way-match': threeWayMatchPack,
  'naic-mpci': naicMpciPack,
};

export function getPolicyPack(id: string): PolicyPack<any> | undefined {
  return (POLICY_PACK_REGISTRY as Record<string, PolicyPack<any> | undefined>)[id];
}

export function listPolicyPackMetadata(): PolicyPackMetadata[] {
  return (Object.keys(POLICY_PACK_REGISTRY) as PolicyPackId[]).map((id) => {
    const p = POLICY_PACK_REGISTRY[id];
    return {
      id: p.id,
      name: p.name,
      version: p.version,
      authority: p.authority,
      effectiveDate: p.effectiveDate,
      defaultCurrency: p.defaultCurrency,
      ruleCount: p.rules.length,
      disclaimer: p.disclaimer,
    };
  });
}
