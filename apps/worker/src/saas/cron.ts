import { getSaasDb, type SaasEnv } from './db';

export async function runScheduledMaintenance(env: SaasEnv | undefined): Promise<{ pruned: boolean }> {
  const db = getSaasDb(env);
  const nowIso = new Date().toISOString();
  const d30Iso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const d90Iso = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(nowIso),
    db.prepare('DELETE FROM auth_tokens WHERE expires_at <= ?').bind(nowIso),
    db.prepare('DELETE FROM idempotency_keys WHERE expires_at <= ?').bind(nowIso),
    db.prepare('DELETE FROM webhook_deliveries WHERE created_at <= ?').bind(d30Iso),
    db.prepare('DELETE FROM usage_events WHERE created_at <= ?').bind(d90Iso),
  ]);
  return { pruned: true };
}
