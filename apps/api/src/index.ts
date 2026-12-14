import { createServer } from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './db/migrate.js';
import { pool } from './db/pool.js';
import { seedDemoData } from './db/seed.js';
import { startSlaMonitor } from './jobs/sla-monitor.js';
import { logger } from './lib/logger.js';
import { attachSocketServer } from './realtime/socket.js';

async function main() {
  const applied = await migrate();
  if (applied.length) logger.info({ applied }, 'Migrations applied');
  if (config.SEED_DEMO_DATA) {
    const seeded = await seedDemoData({ reset: config.RESET_DEMO_DATA_ON_START });
    if (seeded) logger.info(seeded, 'Demo data loaded');
  }

  const server = createServer(createApp());
  const io = attachSocketServer(server);
  const stopSlaMonitor = startSlaMonitor(config.SLA_CHECK_INTERVAL_SECONDS);

  server.listen(config.PORT, () => logger.info(`FlowDesk API listening on http://localhost:${config.PORT} (docs at /api/docs)`));

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Shutting down');
    stopSlaMonitor();
    // Closes sockets and the HTTP server (in-flight requests finish), then the pool.
    void io.close(() => {
      void pool.end().then(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start');
  process.exit(1);
});
