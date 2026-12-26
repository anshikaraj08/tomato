import { readdir, readFile } from 'node:fs/promises';
import { sql } from './db.js';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);
const LOCK_ID = 727_001;

// One transaction holds the lock, so instances starting together apply each file once.
export function migrate() {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${LOCK_ID})`;
    await tx`CREATE TABLE IF NOT EXISTS migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    const applied = new Set((await tx`SELECT name FROM migrations`).map((row) => row.name));
    const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
    const pending = files.filter((f) => !applied.has(f));
    for (const name of pending) {
      await tx.unsafe(await readFile(new URL(name, MIGRATIONS), 'utf8'));
      await tx`INSERT INTO migrations ${tx({ name })}`;
    }
    return pending;
  });
}
