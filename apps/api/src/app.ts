import { mkdirSync } from 'node:fs';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { aiRouter } from './modules/ai/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { attachmentsRouter, ticketsRouter, uploadDir } from './modules/tickets/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { buildOpenApiDocument } from './openapi.js';
import { webApp } from './web-app.js';

export function createApp() {
  mkdirSync(uploadDir, { recursive: true });
  const app = express();
  app.disable('x-powered-by');
  // Behind one reverse proxy (nginx) in Docker: trust it for the client IP the rate limiter uses.
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGIN.split(','), credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      // One short line per request; headers (tokens, cookies) are never logged.
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', database: 'up', uptimeSeconds: Math.round(process.uptime()) });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'down' });
    }
  });

  const openApi = buildOpenApiDocument();
  app.get('/api/openapi.json', (_req, res) => res.json(openApi));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApi, { customSiteTitle: 'FlowDesk API docs' }));

  app.use('/api/auth', authRouter);
  app.use('/api/tickets', ticketsRouter);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/ai', aiRouter);
  if (config.WEB_DIR) app.use(webApp(config.WEB_DIR));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
