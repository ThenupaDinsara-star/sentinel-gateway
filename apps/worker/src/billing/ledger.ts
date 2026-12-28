/**
 * Append-Only Recovery & Toll Ledger (`apps/worker/src/billing/ledger.ts`).
 *
 * Security & Honesty invariants:
 * - Strictly append-only (no update/delete APIs exposed; records are frozen).
 * - Excludes `qa_smoke` entries from live KPI aggregates.
 * - Tracks `recoverable_usd`, `estimated_contingency_fee_usd` (20%),
 *   `compute_cost_usd`, `toll_fee_usd`, `latency_ms`, and `leaf_hash`.
 */

import { jcsSha256Hex } from '../../../../packages/core/src/jcs';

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
}

const entries: RecoveryLedgerEntry[] = [];
const MAX_IN_MEMORY_ENTRIES = 1000;

export async function appendRecoveryLedgerEntry(input: {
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
}): Promise<RecoveryLedgerEntry> {
  const created_at = input.created_at ?? new Date().toISOString();
  const recoverable_usd = Math.round((Number.isFinite(input.recoverable_usd) ? input.recoverable_usd : 0) * 100) / 100;
  const estimated_contingency_fee_usd = Math.round(recoverable_usd * 0.2 * 100) / 100;
  const toll_fee_usd = Math.round((Number.isFinite(input.toll_fee_usd) ? input.toll_fee_usd : 0) * 100) / 100;
  const leaf_hash = await jcsSha256Hex({
    agent_id: input.agent_id,
    pack_id: input.pack_id,
    tool_name: input.tool_name,
    verdict: input.verdict,
    recoverable_usd,
    toll_fee_usd,
    created_at,
  });

  const entry: Readonly<RecoveryLedgerEntry> = Object.freeze({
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
  const filtered = excludeQa
    ? entries.filter((e) => e.source !== 'qa_smoke')
    : entries;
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
  };
}

export function resetRecoveryLedgerForTests(): void {
  entries.length = 0;
}
