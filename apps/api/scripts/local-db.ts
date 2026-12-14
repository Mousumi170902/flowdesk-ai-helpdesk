/**
 * Starts a throwaway PostgreSQL server for local development, without Docker
 * or a system install. Data lives in apps/api/.pgdata (git-ignored).
 *
 *   npm run db:local     # keep this terminal open
 *
 * Creates the `flowdesk` and `flowdesk_test` databases on first run.
 */
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(import.meta.dirname, '..', '.pgdata');
const port = Number(process.env.LOCAL_PG_PORT ?? 5433);
const firstRun = !existsSync(dataDir);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
  onLog: () => {},
});

if (firstRun) await pg.initialise();
await pg.start();

if (firstRun) {
  await pg.createDatabase('flowdesk');
  await pg.createDatabase('flowdesk_test');
}

console.log(`PostgreSQL is running on port ${port} (data: ${dataDir}). Press Ctrl+C to stop.`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
