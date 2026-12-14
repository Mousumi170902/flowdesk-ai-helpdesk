import 'dotenv/config';
import { z } from 'zod';

const isProduction = process.env.NODE_ENV === 'production';

// Development defaults let `npm run dev` work out of the box. In production the
// secrets have no default, so the server refuses to start without them.
const secret = (name: string) =>
  isProduction
    ? z.string().min(32, `${name} must be at least 32 characters`)
    : z.string().min(32).default(`dev-only-${name.toLowerCase()}-0123456789abcdef`);

// `KEY=` in a .env file means "not set", not "set to an empty string".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.url().default('postgres://postgres:postgres@localhost:5433/flowdesk'),
  ANALYST_DB_PASSWORD: optional(z.string().min(12)),
  CORS_ORIGIN: z.string().default('http://localhost:4200'),
  JWT_ACCESS_SECRET: secret('JWT_ACCESS_SECRET'),
  REFRESH_TOKEN_SECRET: secret('REFRESH_TOKEN_SECRET'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().default(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
  UPLOAD_DIR: z.string().default('uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(5),
  AI_SERVICE_URL: optional(z.url()),
  // Shared secret sent to the AI service so only this API can call it.
  AI_SERVICE_TOKEN: optional(z.string().min(16)),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  SLA_CHECK_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(60),
  SEED_DEMO_DATA: z.stringbool().default(false),
  // With SEED_DEMO_DATA: wipe and reload the demo data at every start, so a
  // public demo forgets visitors' changes whenever the host restarts it.
  RESET_DEMO_DATA_ON_START: z.stringbool().default(false),
  // Folder holding the built web app. Set it when one container serves both the
  // app and the API (the root Dockerfile); with nginx in front, leave it unset.
  WEB_DIR: optional(z.string()),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:\n' + z.prettifyError(parsed.error));
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;
