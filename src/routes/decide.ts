import type { FastifyInstance } from 'fastify';
import type { NightWatchEvent } from '../types/events.js';
import type { DecideSuccessResponse, ErrorResponse } from '../types/responses.js';
import { ValidationError, validateEvent } from '../validation/eventValidator.js';

export interface DecideResult {
  status: number;
  body: DecideSuccessResponse | ErrorResponse;
}

export interface EventProcessorPort {
  process(event: NightWatchEvent): Promise<DecideResult>;
}

export function registerDecideRoute(app: FastifyInstance, processor: EventProcessorPort): void {
  app.post('/decide', async (request, reply) => {
    let event: NightWatchEvent;
    try {
      event = validateEvent(request.body);
    } catch (err) {
      if (err instanceof ValidationError) {
        return reply.code(err.status).send({ error: err.code });
      }
      throw err;
    }

    const result = await processor.process(event);
    return reply.code(result.status).send(result.body);
  });
}
