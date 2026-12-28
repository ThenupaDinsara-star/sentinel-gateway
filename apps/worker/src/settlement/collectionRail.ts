/**
 * Provider-Agnostic Multi-Rail Collection Point (`apps/worker/src/settlement/collectionRail.ts`).
 *
 * Strict Accounting Separation:
 * - Metered ledger records = what is owed / accrued.
 * - Verified collected settlement = money actually confirmed via an external rail webhook.
 * - Never claims an API key, displayed price, or ledger entry collected real funds.
 *
 * 3 Independent, Hot-Swappable Rails (zero code edits when activating or switching providers):
 * 1. HOSTED_CHECKOUT_MOR       (SETTLEMENT_CHECKOUT_URL + SETTLEMENT_WEBHOOK_SECRET)
 * 2. DIRECT_B2B_INVOICE_WIRE   (SETTLEMENT_INVOICE_ENTITY + SETTLEMENT_WIRE_INSTRUCTIONS_REF)
 * 3. NON_CUSTODIAL_ONCHAIN_X402 (SETTLEMENT_WALLET_ADDRESS + SETTLEMENT_CHAIN_ID)
 */

import { constantTimeEqualHex, jcsSha256Hex } from '../../../../packages/core/src/jcs';

export type SettlementRailId =
  | 'HOSTED_CHECKOUT_MOR'
  | 'DIRECT_B2B_INVOICE_WIRE'
  | 'NON_CUSTODIAL_ONCHAIN_X402';

export type RailStatus = 'LIVE_READY' | 'AWAITING_PROVIDER_CONFIG' | 'UNAVAILABLE';

export type SettlementIntentState =
  | 'PENDING_SETTLEMENT'
  | 'COLLECTED_VERIFIED'
  | 'AWAITING_LIVE_RAIL_ACTIVATION';

export interface SettlementEnv {
  SETTLEMENT_CHECKOUT_URL?: string;
  SETTLEMENT_WEBHOOK_SECRET?: string;
  SETTLEMENT_MOR_DISABLED?: string;
  SETTLEMENT_INVOICE_ENTITY?: string;
  SETTLEMENT_WIRE_INSTRUCTIONS_REF?: string;
  SETTLEMENT_WIRE_DISABLED?: string;
  SETTLEMENT_WALLET_ADDRESS?: string;
  SETTLEMENT_CHAIN_ID?: string;
  SETTLEMENT_X402_DISABLED?: string;
}

export interface SettlementRailDescriptor {
  rail_id: SettlementRailId;
  priority: number;
  status: RailStatus;
  provider_independent: boolean;
  description: string;
  required_env: string[];
  checkout_url?: string;
  invoice_entity?: string;
  wire_ref?: string;
  wallet_address?: string;
  chain_id?: string;
}

export interface SettlementRailsSummary {
  collection_active: boolean;
  primary_healthy_rail: SettlementRailId | null;
  failover_order: SettlementRailId[];
  accounting_separation: 'ledger_accrued_vs_verified_collected';
  rails: SettlementRailDescriptor[];
}

export interface SettlementIntent {
  intent_id: string;
  reference: string;
  amount_usd: number;
  currency: 'USD';
  purpose: string;
  agent_id: string;
  selected_rail: SettlementRailId | null;
  mode: 'LIVE_RAIL_ROUTED' | 'AWAITING_LIVE_RAIL_ACTIVATION';
  state: SettlementIntentState;
  instructions: Record<string, unknown>;
  created_at: string;
  collected_at: string | null;
  tx_or_provider_ref: string | null;
}

const intentStore = new Map<string, SettlementIntent>();
const MAX_INTENTS = 500;

function isDisabled(v?: string): boolean {
  const s = (v ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'disabled';
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

async function computeHmacHex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return bytesToHex(new Uint8Array(sig));
}

export function getSettlementRailsSummary(env?: SettlementEnv): SettlementRailsSummary {
  const morDisabled = isDisabled(env?.SETTLEMENT_MOR_DISABLED);
  const morConfigured = Boolean(
    env?.SETTLEMENT_CHECKOUT_URL?.trim() && env?.SETTLEMENT_WEBHOOK_SECRET?.trim()
  );
  const morStatus: RailStatus = morDisabled
    ? 'UNAVAILABLE'
    : morConfigured
      ? 'LIVE_READY'
      : 'AWAITING_PROVIDER_CONFIG';

  const wireDisabled = isDisabled(env?.SETTLEMENT_WIRE_DISABLED);
  const wireConfigured = Boolean(
    env?.SETTLEMENT_INVOICE_ENTITY?.trim() && env?.SETTLEMENT_WIRE_INSTRUCTIONS_REF?.trim()
  );
  const wireStatus: RailStatus = wireDisabled
    ? 'UNAVAILABLE'
    : wireConfigured
      ? 'LIVE_READY'
      : 'AWAITING_PROVIDER_CONFIG';

  const x402Disabled = isDisabled(env?.SETTLEMENT_X402_DISABLED);
  const x402Configured = Boolean(
    env?.SETTLEMENT_WALLET_ADDRESS?.trim() && env?.SETTLEMENT_CHAIN_ID?.trim()
  );
  const x402Status: RailStatus = x402Disabled
    ? 'UNAVAILABLE'
    : x402Configured
      ? 'LIVE_READY'
      : 'AWAITING_PROVIDER_CONFIG';

  const rails: SettlementRailDescriptor[] = [
    {
      rail_id: 'HOSTED_CHECKOUT_MOR',
      priority: 1,
      status: morStatus,
      provider_independent: true,
      description: 'Any hosted Merchant-of-Record / checkout processor with HMAC webhook confirmation.',
      required_env: ['SETTLEMENT_CHECKOUT_URL', 'SETTLEMENT_WEBHOOK_SECRET'],
      ...(morStatus === 'LIVE_READY' ? { checkout_url: env?.SETTLEMENT_CHECKOUT_URL?.trim() } : {}),
    },
    {
      rail_id: 'DIRECT_B2B_INVOICE_WIRE',
      priority: 2,
      status: wireStatus,
      provider_independent: true,
      description: 'Processor-independent B2B wire / ACH contingency settlement with signed stl_* intent refs.',
      required_env: ['SETTLEMENT_INVOICE_ENTITY', 'SETTLEMENT_WIRE_INSTRUCTIONS_REF'],
      ...(wireStatus === 'LIVE_READY'
        ? {
            invoice_entity: env?.SETTLEMENT_INVOICE_ENTITY?.trim(),
            wire_ref: env?.SETTLEMENT_WIRE_INSTRUCTIONS_REF?.trim(),
          }
        : {}),
    },
    {
      rail_id: 'NON_CUSTODIAL_ONCHAIN_X402',
      priority: 3,
      status: x402Status,
      provider_independent: true,
      description: 'Non-custodial on-chain HTTP 402 settlement for autonomous AI-to-AI collection.',
      required_env: ['SETTLEMENT_WALLET_ADDRESS', 'SETTLEMENT_CHAIN_ID'],
      ...(x402Status === 'LIVE_READY'
        ? {
            wallet_address: env?.SETTLEMENT_WALLET_ADDRESS?.trim(),
            chain_id: env?.SETTLEMENT_CHAIN_ID?.trim(),
          }
        : {}),
    },
  ];

  const healthy = rails.find((r) => r.status === 'LIVE_READY') ?? null;
  return {
    collection_active: Boolean(healthy),
    primary_healthy_rail: healthy ? healthy.rail_id : null,
    failover_order: [
      'HOSTED_CHECKOUT_MOR',
      'DIRECT_B2B_INVOICE_WIRE',
      'NON_CUSTODIAL_ONCHAIN_X402',
    ],
    accounting_separation: 'ledger_accrued_vs_verified_collected',
    rails,
  };
}

export async function createSettlementIntent(
  input: {
    amount_usd: number;
    purpose: string;
    agent_id?: string;
    preferred_rail?: SettlementRailId;
  },
  env?: SettlementEnv
): Promise<SettlementIntent> {
  const summary = getSettlementRailsSummary(env);
  const created_at = new Date().toISOString();
  const amount_usd =
    Math.round((Number.isFinite(input.amount_usd) ? Math.max(0, input.amount_usd) : 0) * 100) /
    100;
  const agent_id = (input.agent_id ?? 'anonymous_agent').slice(0, 80);

  let selected = input.preferred_rail
    ? summary.rails.find((r) => r.rail_id === input.preferred_rail && r.status === 'LIVE_READY') ??
      null
    : null;
  if (!selected) {
    selected = summary.rails.find((r) => r.status === 'LIVE_READY') ?? null;
  }

  const hash = await jcsSha256Hex({
    amount_usd,
    purpose: input.purpose,
    agent_id,
    created_at,
    rail: selected?.rail_id ?? 'NONE',
  });
  const intent_id = `stl_${hash.slice(0, 16)}`;

  let instructions: Record<string, unknown> = {
    note: 'No live external settlement rail configured yet. Set env vars for any of the 3 hot-swappable rails.',
    failover_order: summary.failover_order,
  };
  if (selected?.rail_id === 'HOSTED_CHECKOUT_MOR') {
    instructions = {
      rail: selected.rail_id,
      checkout_url: selected.checkout_url,
      reference: intent_id,
      confirm_endpoint: '/api/v4/settlement/confirm',
    };
  } else if (selected?.rail_id === 'DIRECT_B2B_INVOICE_WIRE') {
    instructions = {
      rail: selected.rail_id,
      invoice_entity: selected.invoice_entity,
      wire_instructions_ref: selected.wire_ref,
      memo_reference: intent_id,
      confirm_endpoint: '/api/v4/settlement/confirm',
    };
  } else if (selected?.rail_id === 'NON_CUSTODIAL_ONCHAIN_X402') {
    instructions = {
      rail: selected.rail_id,
      protocol: 'x402',
      wallet_address: selected.wallet_address,
      chain_id: selected.chain_id,
      amount_usd,
      memo_reference: intent_id,
      confirm_endpoint: '/api/v4/settlement/confirm',
    };
  }

  const intent: SettlementIntent = {
    intent_id,
    reference: intent_id,
    amount_usd,
    currency: 'USD',
    purpose: input.purpose.slice(0, 160),
    agent_id,
    selected_rail: selected?.rail_id ?? null,
    mode: selected ? 'LIVE_RAIL_ROUTED' : 'AWAITING_LIVE_RAIL_ACTIVATION',
    state: selected ? 'PENDING_SETTLEMENT' : 'AWAITING_LIVE_RAIL_ACTIVATION',
    instructions,
    created_at,
    collected_at: null,
    tx_or_provider_ref: null,
  };

  intentStore.set(intent_id, intent);
  if (intentStore.size > MAX_INTENTS) {
    const oldest = intentStore.keys().next().value;
    if (oldest) intentStore.delete(oldest);
  }
  return intent;
}

export async function confirmSettlementIntent(input: {
  rawBody: string;
  signatureHeader?: string | null;
  env?: SettlementEnv;
}): Promise<
  | {
      ok: true;
      httpStatus: 200;
      intent: SettlementIntent;
      quota_unlocked: true;
    }
  | {
      ok: false;
      httpStatus: 400 | 401 | 404;
      error: string;
    }
> {
  const sig = (input.signatureHeader ?? '').trim().replace(/^sha256=/i, '');
  if (!sig) {
    return {
      ok: false,
      httpStatus: 401,
      error: 'Missing X-Settlement-Signature header (HMAC-SHA256 required).',
    };
  }
  const secret = input.env?.SETTLEMENT_WEBHOOK_SECRET?.trim() || '';
  if (!secret) {
    return {
      ok: false,
      httpStatus: 401,
      error: 'SETTLEMENT_WEBHOOK_SECRET is not configured; confirmation fails closed.',
    };
  }

  const expected = await computeHmacHex(secret, input.rawBody);
  if (!constantTimeEqualHex(sig.toLowerCase(), expected.toLowerCase())) {
    return {
      ok: false,
      httpStatus: 401,
      error: 'Invalid X-Settlement-Signature HMAC-SHA256 digest.',
    };
  }

  let parsed: { intent_id?: string; tx_or_provider_ref?: string };
  try {
    parsed = JSON.parse(input.rawBody) as typeof parsed;
  } catch {
    return { ok: false, httpStatus: 400, error: 'Invalid JSON payload.' };
  }

  const intentId = (parsed.intent_id ?? '').trim();
  const intent = intentStore.get(intentId);
  if (!intent) {
    return { ok: false, httpStatus: 404, error: `Settlement intent ${intentId} not found.` };
  }

  const updated: SettlementIntent = {
    ...intent,
    state: 'COLLECTED_VERIFIED',
    collected_at: new Date().toISOString(),
    tx_or_provider_ref: (parsed.tx_or_provider_ref ?? 'confirmed').slice(0, 128),
  };
  intentStore.set(intentId, updated);
  return { ok: true, httpStatus: 200, intent: updated, quota_unlocked: true };
}

export function listSettlementIntents(limit = 20): SettlementIntent[] {
  return Array.from(intentStore.values()).slice(-limit).reverse();
}

export function resetSettlementIntentsForTests(): void {
  intentStore.clear();
}
