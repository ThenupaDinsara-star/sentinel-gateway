/**
 * Append-Only Recovery & Toll Ledger (`apps/worker/src/billing/ledger.ts`).
 *
 * Security & Performance invariants:
 * - Strictly append-only (no update/delete APIs exposed; records are frozen).
 * - Excludes `qa_smoke` entries from live KPI aggregates.
 * - 10-minute isolate circuit-breaker: when `SUPABASE_V4_LEDGER_ENABLED !== 'true'` or
 *   Supabase returns 42P01 (table not migrated), caches fallback state inside the Worker
 *   isolate for 10 minutes and writes straight to Workers KV (if bound) or fast in-memory store
 *   so warm `POST /api/v4/mandates/seal` stays well under 200ms on Cloudflare edge.
 */

import { jcsSha256Hex } from '../../../../packages/core/src/jcs';
import { buildSupabaseHeaders } from '../ledger';

export type LedgerStorageMode = 'supabase' | 'kv_fallback' | 'memory_fallback';

export interface LedgerPersistEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_V4_LEDGER_ENABLED?: string;
  KV?: {
    get: (key: string) => Promise<string | null>;
    put: (key: string, value: string) => Promise<void>;
  };
}

export interface RecoveryLedgerEntry {
  ledger_id: string;
  agent_id: string;
  api_key_id: string | null;
  pack_id: string;
  tool_name: string;
  verdict: string;
  recoverable_usd: number;
  estimated_contingency_fee_usd: number;
  compute_cost_usd: number | null;
  toll_fee_usd: number;
  latency_ms: number;
  leaf_hash: string;
  source: string;
  created_at: string;
  storage_mode?: LedgerStorageMode;
}

const CIRCUIT_BREAKER_COOLDOWN_MS = 10 * 60 * 1000;
const entries: RecoveryLedgerEntry[] = [];
const MAX_IN_MEMORY_ENTRIES = 1000;
let lastStorageMode: LedgerStorageMode = 'memory_fallback';
let supabaseCircuitOpenUntilMs = 0;

export function getLedgerStorageMode(): LedgerStorageMode {
  return lastStorageMode;
}

async function writeFallback(
  env: LedgerPersistEnv | undefined,
  entry: RecoveryLedgerEntry
): Promise<{ persisted: boolean; mode: LedgerStorageMode }> {
  if (env?.KV) {
    try {
      await env.KV.put(`v4_ledger:${entry.ledger_id}`, JSON.stringify(entry));
      return { persisted: true, mode: 'kv_fallback' };
    } catch {
      return { persisted: false, mode: 'memory_fallback' };
    }
  }
  return { persisted: false, mode: 'memory_fallback' };
}

async function tryPersistToSupabase(
  env: LedgerPersistEnv | undefined,
  entry: RecoveryLedgerEntry
): Promise<{ persisted: boolean; mode: LedgerStorageMode }> {
  const url = env?.SUPABASE_URL?.trim();
  const key = env?.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const explicitlyEnabled = (env?.SUPABASE_V4_LEDGER_ENABLED ?? '').trim().toLowerCase() === 'true';

  // Fast path: skip remote round-trip when flag is off or isolate circuit breaker is open.
  if (!url || !key || !explicitlyEnabled || Date.now() < supabaseCircuitOpenUntilMs) {
    return writeFallback(env, entry);
  }

  try {
    const endpoint = `${url.replace(/\/+$/, '')}/rest/v1/v4_recovery_ledger`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...buildSupabaseHeaders(key),
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        ledger_id: entry.ledger_id,
        agent_id: entry.agent_id,
        api_key_id: entry.api_key_id,
        pack_id: entry.pack_id,
        tool_name: entry.tool_name,
        verdict: entry.verdict,
        recoverable_usd: entry.recoverable_usd,
        estimated_contingency_fee_usd: entry.estimated_contingency_fee_usd,
        compute_cost_usd: entry.compute_cost_usd,
        toll_fee_usd: entry.toll_fee_usd,
        latency_ms: entry.latency_ms,
        leaf_hash: entry.leaf_hash,
        source: entry.source,
        created_at: entry.created_at,
      }),
    });
    if (res.ok) {
      return { persisted: true, mode: 'supabase' };
    }
    // Open isolate circuit breaker for 10 minutes on 42P01 / 404 / upstream failure.
    supabaseCircuitOpenUntilMs = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
    return writeFallback(env, entry);
  } catch {
    supabaseCircuitOpenUntilMs = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
    return writeFallback(env, entry);
  }
}

export async function appendRecoveryLedgerEntry(
  input: {
    agent_id: string;
    api_key_id: string | null;
    pack_id: string;
    tool_name: string;
    verdict: string;
    recoverable_usd: number;
    compute_cost_usd?: number | null;
    toll_fee_usd: number;
    latency_ms: number;
    source?: string;
    created_at?: string;
  },
  env?: LedgerPersistEnv
): Promise<RecoveryLedgerEntry> {
  const created_at = input.created_at ?? new Date().toISOString();
  const recoverable_usd =
    Math.round((Number.isFinite(input.recoverable_usd) ? input.recoverable_usd : 0) * 100) / 100;
  const estimated_contingency_fee_usd = Math.round(recoverable_usd * 0.2 * 100) / 100;
  const toll_fee_usd =
    Math.round((Number.isFinite(input.toll_fee_usd) ? input.toll_fee_usd : 0) * 100) / 100;
  const leaf_hash = await jcsSha256Hex({
    agent_id: input.agent_id,
    pack_id: input.pack_id,
    tool_name: input.tool_name,
    verdict: input.verdict,
    recoverable_usd,
    toll_fee_usd,
    created_at,
  });

  const baseEntry: RecoveryLedgerEntry = {
    ledger_id: `ldg_${leaf_hash.slice(0, 16)}`,
    agent_id: input.agent_id,
    api_key_id: input.api_key_id,
    pack_id: input.pack_id,
    tool_name: input.tool_name,
    verdict: input.verdict,
    recoverable_usd,
    estimated_contingency_fee_usd,
    compute_cost_usd: input.compute_cost_usd ?? null,
    toll_fee_usd,
    latency_ms: Math.round(input.latency_ms * 1000) / 1000,
    leaf_hash,
    source: input.source ?? 'live',
    created_at,
  };

  const persist = await tryPersistToSupabase(env, baseEntry);
  lastStorageMode = persist.mode;

  const entry: Readonly<RecoveryLedgerEntry> = Object.freeze({
    ...baseEntry,
    storage_mode: persist.mode,
  });

  entries.push(entry);
  if (entries.length > MAX_IN_MEMORY_ENTRIES) {
    entries.shift();
  }
  return entry;
}

export function listRecoveryLedgerEntries(options?: {
  limit?: number;
  excludeQaSmoke?: boolean;
}): RecoveryLedgerEntry[] {
  const excludeQa = options?.excludeQaSmoke !== false;
  const filtered = excludeQa ? entries.filter((e) => e.source !== 'qa_smoke') : entries;
  const limit = Math.min(200, Math.max(1, options?.limit ?? 50));
  return filtered.slice(-limit).reverse();
}

export function summarizeRecoveryLedger(options?: { excludeQaSmoke?: boolean }) {
  const list = listRecoveryLedgerEntries({
    limit: MAX_IN_MEMORY_ENTRIES,
    excludeQaSmoke: options?.excludeQaSmoke !== false,
  });
  let total_recoverable_usd = 0;
  let total_contingency_fee_usd = 0;
  let total_toll_fee_usd = 0;
  for (const e of list) {
    total_recoverable_usd += e.recoverable_usd;
    total_contingency_fee_usd += e.estimated_contingency_fee_usd;
    total_toll_fee_usd += e.toll_fee_usd;
  }
  return {
    total_entries: list.length,
    total_recoverable_usd: Math.round(total_recoverable_usd * 100) / 100,
    total_contingency_fee_usd: Math.round(total_contingency_fee_usd * 100) / 100,
    total_toll_fee_usd: Math.round(total_toll_fee_usd * 100) / 100,
    avg_latency_ms:
      list.length > 0
        ? Math.round((list.reduce((s, e) => s + e.latency_ms, 0) / list.length) * 1000) / 1000
        : null,
    storage_mode: lastStorageMode,
  };
}

export function resetRecoveryLedgerForTests(): void {
  entries.length = 0;
  lastStorageMode = 'memory_fallback';
  supabaseCircuitOpenUntilMs = 0;
}
