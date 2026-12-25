/**
 * Proxies the "ask your data" analyst to the AI service. The browser never
 * talks to the AI service directly: this API authenticates the user, checks
 * the role, rate-limits, and passes only the question along.
 */
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { HttpError, parse } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { aiLimiter } from '../../middleware/rate-limit.js';
import { aiHeaders } from '../tickets/triage.js';

export const AskBody = z.object({ question: z.string().trim().min(5).max(500) }).meta({ id: 'AskRequest' });

const AskResponse = z.object({
  answer: z.string(),
  queries: z.array(z.object({ sql: z.string(), row_count: z.number().int() })).default([]),
  table: z
    .object({ columns: z.array(z.string()), rows: z.array(z.array(z.unknown())) })
    .nullable()
    .default(null),
});

const unavailable = () =>
  new HttpError(503, 'AI_UNAVAILABLE', 'The AI analyst is not configured. Set AI_SERVICE_URL and an Anthropic credential.');

export const aiRouter = Router();
aiRouter.use(authenticate);

/** Tells the UI whether answers come from the AI service or from the rules fallback. */
aiRouter.get('/status', async (_req, res) => {
  if (!config.AI_SERVICE_URL) return void res.json({ triage: 'rules', analyst: false });
  try {
    const response = await fetch(`${config.AI_SERVICE_URL}/health`, { signal: AbortSignal.timeout(2000) });
    const health = (await response.json()) as { llm?: boolean };
    res.json({ triage: health.llm ? 'ai' : 'rules', analyst: !!health.llm });
  } catch {
    res.json({ triage: 'rules', analyst: false });
  }
});

aiRouter.post('/ask', authorize('admin', 'manager'), aiLimiter, async (req, res) => {
  const { question } = parse(AskBody, req.body);
  if (!config.AI_SERVICE_URL) throw unavailable();

  let response: Response;
  try {
    response = await fetch(`${config.AI_SERVICE_URL}/ask`, {
      method: 'POST',
      headers: aiHeaders(),
      body: JSON.stringify({ question }),
      // An agent loop runs several model turns and queries; give it longer than triage.
      signal: AbortSignal.timeout(config.AI_TIMEOUT_MS * 6),
    });
  } catch (error) {
    logger.warn({ err: error }, 'AI analyst request failed');
    throw new HttpError(504, 'AI_TIMEOUT', 'The AI analyst did not answer in time. Try a simpler question.');
  }
  if (response.status === 503) throw unavailable();
  if (!response.ok) {
    logger.warn({ status: response.status }, 'AI analyst returned an error');
    throw new HttpError(502, 'AI_ERROR', 'The AI analyst could not answer that question.');
  }
  const parsed = AskResponse.safeParse(await response.json());
  if (!parsed.success) throw new HttpError(502, 'AI_ERROR', 'The AI analyst returned an unexpected response.');
  const { queries, ...rest } = parsed.data;
  res.json({ ...rest, queries: queries.map((q) => ({ sql: q.sql, rowCount: q.row_count })) });
});
