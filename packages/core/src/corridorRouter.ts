// Corridor Router — auto-selects and composes applicable policy packs for a shipment.

import type { ComposedEvaluationResult, PolicyPackId } from './ir';
import { getPolicyPack } from './packs';
import { composePolicyPacks, type SolveOptions } from './solver';

export interface CorridorMetadata {
  origin_country?: string;
  destination_country?: string;
  port_of_loading?: string;
  port_of_discharge?: string;
  has_lc?: boolean;
  has_demurrage_detention?: boolean;
  has_freight_po?: boolean;
  has_retail_po?: boolean;
  has_customs_mpci?: boolean;
}

export interface CorridorEvaluationResult extends ComposedEvaluationResult {
  selectedPacks: PolicyPackId[];
  skippedPacks: PolicyPackId[];
}

const UAE_PORT_TOKENS = [
  'AEJEA',
  'AEAUH',
  'AESHJ',
  'AEKLF',
  'AEFJR',
  'AERKT',
  'JEBEL ALI',
  'DUBAI',
  'ABU DHABI',
  'SHARJAH',
  'KHALIFA',
  'FUJAIRAH',
];

function normUpper(s?: string): string {
  return (s ?? '').trim().toUpperCase();
}

function isUaePort(port?: string): boolean {
  const p = normUpper(port);
  if (!p) return false;
  if (/^AE[A-Z]{3}$/.test(p)) return true;
  return UAE_PORT_TOKENS.some((tok) => p.includes(tok));
}

function isUaeCorridor(meta: CorridorMetadata): boolean {
  return (
    normUpper(meta.origin_country) === 'AE' ||
    normUpper(meta.destination_country) === 'AE' ||
    isUaePort(meta.port_of_loading) ||
    isUaePort(meta.port_of_discharge)
  );
}

/**
 * Deterministically selects applicable PolicyPackIds based on shipment corridor metadata.
 */
export function routeCorridorPacks(metadata: CorridorMetadata): PolicyPackId[] {
  const selected = new Set<PolicyPackId>();

  if (metadata.has_demurrage_detention === true) {
    selected.add('fmc541');
  }
  if (metadata.has_lc === true) {
    selected.add('ucp600');
  }
  if (isUaeCorridor(metadata)) {
    selected.add('pint-ae');
  }
  if (metadata.has_freight_po === true || metadata.has_retail_po === true) {
    selected.add('three-way-match');
  }
  if (metadata.has_customs_mpci === true) {
    selected.add('naic-mpci');
  }

  return [...selected];
}

/**
 * Routes a shipment corridor to its applicable policy packs, composes them via
 * `composePolicyPacks`, and returns deduplicated multi-pack exposure.
 */
export async function evaluateCorridor(
  metadata: CorridorMetadata,
  payloads: Partial<Record<PolicyPackId, unknown>>,
  options: SolveOptions = {}
): Promise<CorridorEvaluationResult> {
  const selectedPacks = routeCorridorPacks(metadata);
  const packsWithPayloads: Array<{ pack: NonNullable<ReturnType<typeof getPolicyPack>>; payload: unknown }> = [];
  const skippedPacks: PolicyPackId[] = [];

  for (const id of selectedPacks) {
    const pack = getPolicyPack(id);
    if (!pack || payloads[id] === undefined) {
      skippedPacks.push(id);
      continue;
    }
    packsWithPayloads.push({ pack, payload: payloads[id] });
  }

  const composed = await composePolicyPacks(packsWithPayloads, options);
  return {
    ...composed,
    selectedPacks,
    skippedPacks,
  };
}
