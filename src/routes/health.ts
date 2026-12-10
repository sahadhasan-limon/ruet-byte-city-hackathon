import type { FastifyInstance } from 'fastify';
import { checkDbHealth, type DbHealthChecker } from '../db/pool.js';

export function registerHealthRoute(app: FastifyInstance, db: DbHealthChecker): void {
  app.get('/health', async (_request, reply) => {
    const healthy = await checkDbHealth(db);
    if (!healthy) {
      return reply.code(503).send({ status: 'unavailable' });
    }
    return reply.code(200).send({ status: 'ok' });
  });
}
