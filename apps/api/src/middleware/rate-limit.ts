import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config.js';

const common = {
  standardHeaders: 'draft-8' as const,
  legacyHeaders: false,
  skip: () => config.NODE_ENV === 'test',
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down' } },
};

/** Slows down password guessing: 20 attempts per IP every 15 minutes. */
export const authLimiter = rateLimit({ ...common, windowMs: 15 * 60_000, limit: 20 });

/** AI calls cost money; cap them per signed-in user (or per IP before sign-in). */
export const aiLimiter = rateLimit({
  ...common,
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
});
