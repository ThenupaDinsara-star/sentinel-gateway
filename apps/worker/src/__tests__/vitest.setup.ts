import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_SQL = fs.readFileSync(
  path.resolve(__dirname, '../../migrations/0001_saas_init.sql'),
  'utf8'
);
const MIGRATION_V6_SQL = fs.readFileSync(
  path.resolve(__dirname, '../../migrations/0002_autonomous_acquisition.sql'),
  'utf8'
);

function createSqliteD1Adapter() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION_SQL);
  sqlite.exec(MIGRATION_V6_SQL);

  function makeStatement(query: string, bound: unknown[] = []) {
    return {
      bind(...values: unknown[]) {
        return makeStatement(query, values.map((v) => (v === undefined ? null : v)));
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...(bound as never[])) as T[];
        return { results: rows };
      },
      async run(): Promise<{ success: boolean; meta?: Record<string, unknown> }> {
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...(bound as never[])) as unknown as Record<string, unknown>;
        return { success: true, meta: info };
      },
      _execSync() {
        const stmt = sqlite.prepare(query);
        return stmt.run(...(bound as never[]));
      },
    };
  }

  return {
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch(statements: Array<ReturnType<typeof makeStatement>>) {
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((s) => ({ success: true, meta: s._execSync() }));
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    _raw: sqlite,
  };
}

export function resetTestSaasDb(): void {
  (globalThis as typeof globalThis & { __SENTINEL_TEST_D1__?: unknown }).__SENTINEL_TEST_D1__ =
    createSqliteD1Adapter();
}

resetTestSaasDb();
