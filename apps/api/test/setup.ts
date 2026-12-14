import { afterAll, beforeAll } from 'vitest';
import { migrate } from '../src/db/migrate.js';
import { pool } from '../src/db/pool.js';

beforeAll(async () => {
  await migrate();
});

afterAll(async () => {
  await pool.end();
});
