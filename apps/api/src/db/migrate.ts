import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../config.js';
import { pool, withTransaction } from './pool.js';

const migrationsDir = path.resolve(import.meta.dirname, '..', '..', 'migrations');

/**
 * Applies every migrations/*.sql file that has not run yet, in file-name order.
 * All of them run in one transaction that holds a transaction-level advisory
 * lock, so two app instances never migrate at once and a failed file leaves the
 * schema untouched. A transaction-level lock also works behind a transaction
 * pooler (PgBouncer, Neon's pooled URL), where a session-level lock and its
 * unlock can land on different server connections.
 */
export async function migrate(): Promise<string[]> {
  return withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(727001)');
    await db.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      try {
        await db.query(sql);
      } catch (error) {
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
      }
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied.push(file);
    }

    if (config.ANALYST_DB_PASSWORD) {
      // Role passwords cannot be bound as query parameters, so escape the literal.
      await db.query(`ALTER ROLE flowdesk_analyst LOGIN PASSWORD ${db.escapeLiteral(config.ANALYST_DB_PASSWORD)}`);
    }
    return applied;
  });
}

// Allow `npm run db:migrate` to run this file directly.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  migrate()
    .then((applied) => {
      console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
      return pool.end();
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
