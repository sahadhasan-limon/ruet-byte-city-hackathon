import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { DbHealthChecker } from './db/pool.js';
import { buildLoggerOptions } from './logger/index.js';
import { registerDecideRoute, type EventProcessorPort } from './routes/decide.js';
import { registerHealthRoute } from './routes/health.js';

export class MalformedJsonError extends Error {
  constructor(message = 'Malformed JSON body') {
    super(message);
    this.name = 'MalformedJsonError';
  }
}

export interface BuildAppOptions {
  db: DbHealthChecker;
  processor?: EventProcessorPort;
  logger?: FastifyBaseLogger | boolean;
  logLevel?: string;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const fastify: FastifyInstance =
    options.logger === false
      ? Fastify({ logger: false })
      : options.logger === undefined || options.logger === true
        ? Fastify({
            logger: buildLoggerOptions(options.logLevel ?? 'info'),
          })
        : Fastify({
            loggerInstance: options.logger,
          });

  // Strict JSON parser: converts syntax failures or empty/non-JSON bodies into 400 MALFORMED_JSON.
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_req, body, done) => {
      if (typeof body !== 'string' || body.trim().length === 0) {
        done(new MalformedJsonError());
        return;
      }
      try {
        const parsed: unknown = JSON.parse(body);
        done(null, parsed);
      } catch {
        done(new MalformedJsonError());
      }
    },
  );

  fastify.setErrorHandler((error, _request, reply) => {
    if (error instanceof MalformedJsonError) {
      return reply.code(400).send({ error: 'MALFORMED_JSON' });
    }
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (statusCode === 400) {
      return reply.code(400).send({ error: 'MALFORMED_JSON' });
    }
    fastify.log.error({ err: error }, 'Unhandled server error');
    return reply.code(500).send({ error: 'INTERNAL_SERVER_ERROR' });
  });

  registerHealthRoute(fastify, options.db);
  if (options.processor) {
    registerDecideRoute(fastify, options.processor);
  }

  return fastify;
}
