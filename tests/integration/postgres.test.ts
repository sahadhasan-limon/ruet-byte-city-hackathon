import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createPool, runMigrations } from '../../src/db/pool.js';
import {
  EventProcessor,
  createPgTransactionRunner,
} from '../../src/processor/eventProcessor.js';

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

describe.runIf(hasDatabaseUrl)('PostgreSQL Integration: Night 0 & Concurrency', () => {
  const pool = hasDatabaseUrl
    ? createPool({
        NODE_ENV: 'test',
        PORT: 3000,
        LOG_LEVEL: 'silent',
        DATABASE_URL: process.env.DATABASE_URL!,
        PG_POOL_MAX: 10,
        PG_SSL: 'auto',
      })
    : null;

  const app = pool
    ? buildApp({
        db: pool,
        processor: new EventProcessor(createPgTransactionRunner(pool)),
        logger: false,
      })
    : null;

  beforeAll(async () => {
    if (pool) {
      await runMigrations(pool);
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    if (pool) await pool.end();
  });

  it('passes GET /health and replays Night 0 against real PostgreSQL', async () => {
    if (!app) return;

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const night0Path = path.resolve(
      process.cwd(),
      'reference/problem_set/Night_Watch_Night_0.json',
    );
    const night0 = JSON.parse(readFileSync(night0Path, 'utf8')) as {
      deliveries: Array<{
        event: Record<string, unknown>;
        status: number;
        body: Record<string, unknown>;
      }>;
    };

    const uniqueSid = `PG-NIGHT0-${randomUUID()}`;
    for (const delivery of night0.deliveries) {
      const event = { ...delivery.event, session_id: uniqueSid };
      const res = await app.inject({ method: 'POST', url: '/decide', payload: event });
      const json = res.json() as Record<string, unknown>;
      expect(res.statusCode).toBe(delivery.status);
      expect(json.decision).toBe(delivery.body.decision);
      expect(json.reason_codes).toEqual(delivery.body.reason_codes);
      expect(json.matched_rules).toEqual(delivery.body.matched_rules);
      expect(json.actions).toEqual(delivery.body.actions);
      if (delivery.body.balance_after !== undefined) {
        expect(json.balance_after).toBe(delivery.body.balance_after);
      }
      if (delivery.body.facts !== undefined) {
        expect(json.facts).toEqual(delivery.body.facts);
      }
    }
  });
});
