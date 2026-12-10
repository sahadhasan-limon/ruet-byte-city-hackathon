import { loadEnv } from './config/env.js';
import { createPool, runMigrations } from './db/pool.js';
import { createLogger } from './logger/index.js';
import { EventProcessor, createPgTransactionRunner } from './processor/eventProcessor.js';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createPool(env);

  try {
    await runMigrations(pool);
    logger.info('Database migrations verified');
  } catch (err) {
    logger.error({ err }, 'Database startup failed');
    await pool.end().catch(() => undefined);
    process.exit(1);
  }

  const processor = new EventProcessor(createPgTransactionRunner(pool));
  const app = buildApp({ db: pool, processor, logger });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down server');
    await app.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port: env.PORT, host: '0.0.0.0' });
    logger.info({ port: env.PORT }, 'Night Watch API listening');
  } catch (err) {
    logger.error({ err }, 'Failed to bind HTTP server');
    await pool.end().catch(() => undefined);
    process.exit(1);
  }
}

void start();
