import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { config } from '../config.js';
import { pool } from './pool.js';

const migrationsDir = path.resolve(import.meta.dirname, '..', '..', 'migrations');

/**
 * Applies every migrations/*.sql file that has not run yet, in file-name order,
 * each inside its own transaction. An advisory lock stops two app instances
 * from migrating at the same time.
 */
export async function migrate(client?: pg.PoolClient): Promise<string[]> {
  const db = client ?? (await pool.connect());
  const applied: string[] = [];
  try {
    await db.query('SELECT pg_advisory_lock(727001)');
    await db.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await db.query('BEGIN');
      try {
        await db.query(sql);
        await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await db.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await db.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
      }
    }

    if (config.ANALYST_DB_PASSWORD) {
      // Role passwords cannot be bound as query parameters, so escape the literal.
      await db.query(`ALTER ROLE flowdesk_analyst LOGIN PASSWORD ${db.escapeLiteral(config.ANALYST_DB_PASSWORD)}`);
    }
    return applied;
  } finally {
    await db.query('SELECT pg_advisory_unlock(727001)');
    if (!client) db.release();
  }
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
