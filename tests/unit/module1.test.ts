import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { buildLoggerOptions } from '../../src/logger/index.js';

describe('Module 1: Configuration, Logging, Migrations & Health Endpoint', () => {
  it('validates environment configuration and rejects missing DATABASE_URL', () => {
    const valid = loadEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      LOG_LEVEL: 'info',
      DATABASE_URL: 'postgres://user:secret@host:5432/db',
      PG_POOL_MAX: '15',
      PG_SSL: 'auto',
    });

    expect(valid.PORT).toBe(8080);
    expect(valid.PG_POOL_MAX).toBe(15);

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        PORT: '3000',
      }),
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      loadEnv({
        PORT: 'not-a-number',
        DATABASE_URL: 'postgres://user:secret@host:5432/db',
      }),
    ).toThrow(/PORT/);
  });

  it('configures pino redaction paths for secrets', () => {
    const opts = buildLoggerOptions('info');
    expect(opts.redact).toBeDefined();
    const paths = (opts.redact as { paths: string[] }).paths;
    expect(paths).toContain('DATABASE_URL');
    expect(paths).toContain('req.headers.authorization');
    expect(paths).toContain('*.password');
  });

  it('defines all 7 required tables and indexes in 001_initial_schema.sql', () => {
    const sqlPath = path.resolve(process.cwd(), 'migrations/001_initial_schema.sql');
    const sql = readFileSync(sqlPath, 'utf8');

    const expectedTables = [
      'sessions',
      'session_accounts',
      'session_events',
      'event_responses',
      'pending_events',
      'holds',
      'confirmed_fraud_payees',
    ];

    for (const table of expectedTables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    expect(sql).toContain('idx_session_events_customer_ts');
    expect(sql).toContain('idx_holds_session_hour');
  });

  it('GET /health returns 200 {"status":"ok"} when database query succeeds', async () => {
    const app = buildApp({
      db: { query: async () => ({ rows: [{ '?column?': 1 }] }) },
      logger: false,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('GET /health returns 503 when database is unreachable', async () => {
    const app = buildApp({
      db: {
        query: async () => {
          throw new Error('connection refused');
        },
      },
      logger: false,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'unavailable' });
    await app.close();
  });

  it('returns 400 MALFORMED_JSON when invalid JSON is posted', async () => {
    const app = buildApp({
      db: { query: async () => ({ rows: [] }) },
      logger: false,
    });
    app.post('/_json-check', async (_req, reply) => reply.code(200).send({ ok: true }));

    const response = await app.inject({
      method: 'POST',
      url: '/_json-check',
      headers: { 'content-type': 'application/json' },
      payload: '{bad json',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'MALFORMED_JSON' });
    await app.close();
  });
});
