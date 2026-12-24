import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { type Db, inTransaction } from './pool.js';

const MIGRATION_LOCK = 7_301;

/** Applies each new SQL file once, in name order. Safe if two servers start together. */
export async function migrate(db: Db, dir = path.resolve('server/migrations')): Promise<void> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  await inTransaction(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await tx.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = await tx.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(done.rows.map((r) => r.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await tx.query(await readFile(path.join(dir, file), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
  });
}
