# Night Watch — Engineering Handoff

**Team:** Aether Quantum  
**Date:** 10 December 2026  

---

## Current Status

All 5 backend modules are implemented, typechecked, built, and passing local unit/end-to-end tests:

1. **Module 1 (Server, Config, Logging, Migrations):** `GET /health`, `400 MALFORMED_JSON` hook, Pino secret redaction, advisory-locked PostgreSQL migration (`migrations/001_initial_schema.sql`).
2. **Module 2 (API Types & Validation):** Strict validation for all 15 event types (`400` codes) and canonical SHA-256 payload hashing.
3. **Module 3 (Deterministic Rule Compiler):** Tokenizer, outcome/stop parser, Keyword Table mapper (36 `event.*`, 8 built-in facts, 49 `f.*` features), recursive-descent condition parser, and `422 COMPILATION_FAILED` handling.
4. **Module 4 (Rule Evaluator & Feature Engine):** Strict JSON types, `BigInt` integer comparisons, Unicode NFC `contains_any`, Dhaka `UTC+06:00` time/calendar math, inclusive/exclusive windows, and exact Night 0 `seq 6` fact evaluation.
5. **Module 5 (PostgreSQL Repos, Bank Pipeline, Out-of-Order Processor):** 7-step money pipeline, `ANALYST_VERDICT`, `INTERNAL` transfers, `HOLD` capacity per Dhaka hour, `FREEZE`, `pg_advisory_xact_lock` concurrency serialization, `gap_timeout_ms` skipping, `STALE_SEQ`, `PAYLOAD_MISMATCH`, and `server.ts` production wiring.

### Latest Verification Results
- `npm run build` (`tsc`): passed (0 errors).
- `npm test` (`vitest run`):
  - `tests/unit/module1.test.ts`: 6/6 passed
  - `tests/unit/module2.test.ts`: 7/7 passed
  - `tests/unit/module3.test.ts`: 6/6 passed
  - `tests/unit/module4.test.ts`: 5/5 passed
  - `tests/unit/module5.test.ts`: 4/4 passed (includes Night 0 sequential + OOO `[4, 3]` replay, 30-request concurrent burst, session isolation, gap timeout, `STALE_SEQ`, `PAYLOAD_MISMATCH`, `422`, and all 15 event types)
  - `tests/integration/postgres.test.ts`: **1 skipped** locally because no PostgreSQL server or `DATABASE_URL` is configured on this machine.

---

## Remaining Limitations & Notes

1. **Live PostgreSQL Verification Pending `DATABASE_URL`:**
   - Production code (`src/server.ts`, `src/db/pool.ts`) uses real PostgreSQL exclusively. Local `module5.test.ts` exercised the full application pipeline via a test-only `TransactionRunner` (`tests/helpers/testDb.ts`).
   - Run `DATABASE_URL="postgres://..." npm run test:integration` against your Supabase/Render PostgreSQL database before submitting.
2. **Missing Companion Document (`Night Watch Participant Guidelines`):**
   - Referenced on p. 4 of `Night_Watch_Problem_Statement.pdf`, not present in `reference/problem_set/`. Check the organizer portal for submission form URL and organizer GitHub username if keeping the repo private.
3. **Unresolved Spec Edge Cases (Working Decisions Implemented):**
   - Multiple matched rules without `stop: true` resolve by severity (`DECLINE > HOLD > APPROVE`), and `reason_codes` deduplicates identical codes in first-seen order while dropping `NONE` if fraud codes matched.
   - Compiler handles all documented §1.7 phrasing and §2 keywords; if a hidden ruleset uses an unexpected idiomatic phrasing, inspect `422` logs and extend `src/compiler/keywordMapper.ts` or `src/compiler/conditionParser.ts`.
   - Integer values in JSON responses (`balance_after`, `facts`) use JS `number` (exact up to 53 bits / `9e15`); `ruleEvaluator.ts` uses `BigInt` internally for comparisons.
4. **Render Free/Starter Cold-Start & 48-Hour Uptime:**
   - Render free web services spin down after 15 min of inactivity; while `/health` supports up to 90s cold start before the first night, using a paid `starter` instance (configured in `render.yaml`) or keeping health awake prevents cold-start delays during the 48-hour evaluation window.
