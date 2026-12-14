import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/flowdesk_test',
      BCRYPT_ROUNDS: '4',
      AI_SERVICE_URL: '',
      SLA_CHECK_INTERVAL_SECONDS: '0',
      UPLOAD_DIR: path.join(os.tmpdir(), 'flowdesk-test-uploads'),
    },
    setupFiles: ['./test/setup.ts'],
    // The test files share one database, so run them one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
