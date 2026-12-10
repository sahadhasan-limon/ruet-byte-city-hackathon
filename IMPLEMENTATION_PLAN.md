# Night Watch — Implementation Plan

**Team:** Aether Quantum  
**Target Timeline:** Build & verify cleanly ahead of contest freeze (10 Dec 2026, 10:00 PM BST).

---

## Phase 1: Project Scaffold, Config, Logging & Database Layer
**Goal:** Bootable Fastify + strict TypeScript service connected to PostgreSQL with `/health` and idempotent schema migration.

1. Initialize `package.json`, `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes` where practical), and `.env.example`.
2. Implement `src/config/env.ts` (validate `PORT`, `DATABASE_URL`, `PG_POOL_MAX`, `LOG_LEVEL`) and `src/logger/index.ts` (Pino structured JSON logging with secret redaction).
3. Author `migrations/001_initial_schema.sql` for the 7 PostgreSQL tables (`sessions`, `session_accounts`, `session_events`, `event_responses`, `pending_events`, `holds`, `confirmed_fraud_payees`) and indexes.
4. Implement `src/db/pool.ts` (pool initialization, SSL handling, startup schema check/migration, `withTransaction` helper) and repository modules (`sessionRepo.ts`, `eventRepo.ts`, `holdRepo.ts`).
5. Implement `src/routes/health.ts` (`GET /health` -> `200 {"status":"ok"}`) and `src/app.ts` / `src/server.ts` (including custom `400 MALFORMED_JSON` parse error handler and graceful `SIGTERM` shutdown).

**Checkpoint:** `GET /health` returns `200 {"status":"ok"}` against a live PostgreSQL instance; `npm run build` and `npm run typecheck` pass with zero errors.

---

## Phase 2: Types, Validation & Canonical Hashing
**Goal:** Exact request validation (`400` error codes) and deterministic payload hashing (`409 PAYLOAD_MISMATCH`).

1. Define TypeScript types in `src/types/events.ts`, `src/types/rules.ts`, and `src/types/responses.ts`.
2. Implement `src/validation/canonicalHash.ts` (recursive key-sorted JSON canonicalization + SHA-256).
3. Implement `src/validation/eventValidator.ts`:
   - Envelope validation (`session_id`, `seq` integer >= 1, `type`, `ts` and `received_at` strict `YYYY-MM-DDTHH:MM:SS+06:00` validation).
   - `UNKNOWN_TYPE` check across all 15 types.
   - Per-type required fields (`MISSING_FIELD` for absent/`null` except optional `memo` and nullable `counterparty.first_seen` where key must exist).
   - Type/enum/range checks (`INVALID_FIELD`: positive integer `amount`, valid `rail`, `entry_mode`, `verdict`, `customer.segment`, `customer.age_band`, `YYYY-MM-DD` for non-null `first_seen`, `config` structure).

**Checkpoint:** Unit tests in `tests/unit/validator.test.ts` pass for all 15 event types and all `400` error classes.

---

## Phase 3: Deterministic Rule Compiler
**Goal:** Compile natural-English rulesets (*Rule Language §1.7 & §2*) into exact ASTs with `< 1 ms` latency and zero runtime LLM calls.

1. Implement `src/compiler/tokenizer.ts` (preserves double-quoted strings intact, including Bangla/mixed text and spacing).
2. Implement `src/compiler/outcomeParser.ts` (parses decision, fraud family/`NONE`, `freeze`, and `stop` flag from prefix or suffix clauses).
3. Implement `src/compiler/keywordMapper.ts` (complete mapping of all 34 `event.*` fields, 8 built-in facts, 49 concrete `f.*` features with `{N}` parameterization, enum plain-word mappings, and unknown-concept fallback to missing-fact leaves).
4. Implement `src/compiler/conditionParser.ts` (recursive descent for `all`, `any`, `not`, empty groups, all 10 operators, typed mismatch literals like `"the number 1"`, and `> 32-bit` integers).
5. Implement `src/compiler/ruleCompiler.ts` (compiles full ruleset, throws `CompilationError` on grammar violations).

**Checkpoint:** Unit tests in `tests/unit/compiler.test.ts` compile Night 0 `R-1` and `R-2` to the exact ASTs shown in *Rule Language §1.7 (p. 8)*, plus phrasing variations, unknown facts, and `422` failure cases.

---

## Phase 4: Feature Engine & Rule Evaluator
**Goal:** Exact computation of built-in facts, `f.*` history features, and strict rule evaluation.

1. Implement `src/features/builtinFacts.ts` (8 built-in facts, strict `+06:00` Dhaka clock & calendar-day math, `BigInt`-safe percentage calculation).
2. Implement `src/features/featureRegistry.ts` and `src/features/featureEngine.ts`:
   - Collect the exact set of built-in facts and `f.*` features referenced across all `enabled: true` rules.
   - Compute only those facts (producing `null` when missing or when the current event lacks the grouping key; never echoing `event.*` or disabled rules' facts).
   - Enforce `[t - W, t]` inclusive window bounds, inclusive vs. exclusive current-event behavior (6 inclusive vs. 33 exclusive), type-aware distinct counting, and floored whole minutes.
3. Implement `src/engine/ruleEvaluator.ts`:
   - Sort enabled rules by `(priority ASC, id ASC code-point)`.
   - Evaluate AST with strict JSON types, `BigInt`-safe numeric comparisons, Unicode NFC + lowercase `contains_any`, `false` on missing/`null`/mismatch for all operators except `is_missing`, `stop: true` short-circuiting, and `default` fallback.

**Checkpoint:** Unit tests in `tests/unit/featureEngine.test.ts` and `tests/unit/ruleEvaluator.test.ts` pass for all 49 features, 8 built-in facts, and edge cases.

---

## Phase 5: Bank Mechanics Pipeline & Out-of-Order Event Processor
**Goal:** Full 7-step money pipeline, `ANALYST_VERDICT`, and PostgreSQL-backed ordering/idempotency/gap-timeout coordination.

1. Implement `src/engine/bankPipeline.ts` (Steps 1–7: money-in credit, frozen check, insufficient funds, rule engine, Dhaka-hour hold capacity, freeze action + account freeze, ledger balance updates + `INTERNAL` transfer crediting + human-readable `explanation`).
2. Implement `src/engine/verdictHandler.ts` (`HOLD` release/capture, `INTERNAL` delayed credit on `LEGIT`, permanent `confirmed_fraud_payees` marking on `TRANSFER` + `FRAUD`).
3. Implement `src/processor/sessionHandlers.ts` (`SESSION_START`, `RULES_UPDATE`, non-money `ACK`, money pipeline, `422` handling).
4. Implement `src/processor/eventProcessor.ts` and `src/routes/decide.ts`:
   - `FOR UPDATE` session lock, `UNKNOWN_SESSION`, `UNKNOWN_ACCOUNT`.
   - `event_responses` idempotency check, `PAYLOAD_MISMATCH`, `STALE_SEQ`.
   - In-order execution + contiguous `pending_events` drain.
   - Asynchronous wait loop + `gap_timeout_ms` (`1500 ms`) expiry skipping missing `seq`s safely across multiple instances.

**Checkpoint:** Integration tests replay `Night_Watch_Night_0.json` with 100% field-by-field match, and pass gap-timeout, stale, duplicate, mismatch, concurrency, and multi-session isolation tests.

---

## Phase 6: Final QA, Documentation & Render Deployment
**Goal:** Production deploy on Render + managed PostgreSQL verified over HTTPS.

1. Run full unit + integration test suite + typecheck + lint/build.
2. Write `README.md` with setup instructions, architecture summary, and **required AI coding assistance disclosure**.
3. Deploy PostgreSQL (Supabase or Render PG) and Render Web Service; verify `GET /health` and end-to-end Night 0 replay against the live HTTPS URL.
4. Confirm stability, connection pool limits, and no secret leakage in logs.
