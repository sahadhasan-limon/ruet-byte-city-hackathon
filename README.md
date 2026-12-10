# Night Watch — Real-Time Fraud Rule Engine

**Team:** Aether Quantum  
**Competition:** RUET BYTE CITY AI Hackathon 2026-27 (Mission 01 — Online Preliminary)

Night Watch is a stateless-compute, PostgreSQL-backed HTTP backend implementing the Byte City Bank real-time fraud rule engine (`GET /health` and `POST /decide`).

---

## Architecture Summary

- **HTTP Server (`src/app.ts`, `src/server.ts`, `src/routes/`):** Fastify with strict JSON parsing (`400 MALFORMED_JSON`), `GET /health` DB readiness check, and Pino structured logging with secret redaction.
- **Validation (`src/validation/`):** Enforces the exact 15-event schema, `+06:00` timestamps, enums, `400` error codes, and deterministic canonical SHA-256 payload hashing.
- **Deterministic Rule Compiler (`src/compiler/`):** Parses natural-English rules (*Rule Language §1.7 & §2*) locally in `< 1 ms` with zero runtime LLM calls; throws `422 COMPILATION_FAILED` on invalid grammar while treating unlisted concepts/windows as missing facts.
- **Feature Engine & Evaluator (`src/features/`, `src/engine/`):** Computes all 8 built-in facts and 49 `f.*` history features (Dhaka `UTC+06:00`), enforces strict JSON types, Unicode NFC `contains_any`, and runs the 7-step banking pipeline and `ANALYST_VERDICT` handling.
- **PostgreSQL Persistence & Ordering (`src/db/`, `src/processor/`):** Uses `pg` with `pg_advisory_xact_lock` + `FOR UPDATE` row locks, `event_responses` idempotency caching, and non-blocking `pending_events` out-of-order coordination with `gap_timeout_ms`.

---

## Environment Variables

Copy `.env.example` to `.env` for local execution:

| Variable | Description | Example / Default |
| :--- | :--- | :--- |
| `NODE_ENV` | Runtime environment (`development`, `test`, `production`) | `development` |
| `PORT` | HTTP listen port (Render injects this automatically) | `3000` |
| `LOG_LEVEL` | Pino log level (`info`, `debug`, `warn`, `error`, `silent`) | `info` |
| `DATABASE_URL` | PostgreSQL connection string (secret) | `postgres://...` |
| `PG_POOL_MAX` | Maximum PostgreSQL pool connections per instance | `20` |
| `PG_SSL` | TLS mode (`auto`, `true`, `false`) | `auto` |

---

## Database Setup & Local Commands

1. Provision a PostgreSQL database (Supabase or Render PostgreSQL) and set `DATABASE_URL`.
2. Schema migration runs automatically on server startup via advisory-locked `migrations/001_initial_schema.sql`, or can be applied manually with `psql "$DATABASE_URL" -f migrations/001_initial_schema.sql`.
3. Install, build, and run locally:
   ```bash
   npm install
   npm run typecheck
   npm run build
   npm test
   npm start
   ```
4. Run live PostgreSQL integration tests (requires `DATABASE_URL`):
   ```bash
   DATABASE_URL="postgres://..." npm run test:integration
   ```

---

## AI Coding Assistance Disclosure

Per hackathon rules, AI coding assistance (Google Antigravity / Gemini) was used to assist with requirements analysis, TypeScript implementation, deterministic rule compiler design, test authoring, and documentation. All code, compilation outputs, and tests were reviewed and verified by Team Aether Quantum.
