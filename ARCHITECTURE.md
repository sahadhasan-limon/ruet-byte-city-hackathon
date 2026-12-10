# Night Watch — System Architecture

**Team:** Aether Quantum  
**Stack:** Node.js (LTS) · TypeScript (strict) · Fastify · PostgreSQL (`pg` / Supabase or Render PG) · Pino · Vitest

---

## 1. Architecture Overview

Night Watch is a stateless-compute, stateful-database HTTP service designed for horizontal safety, strict sequence ordering, deterministic sub-millisecond rule compilation, and exact financial consistency.

### Key Architectural Decisions
1. **Fastify + Strict TypeScript (`tsconfig` `strict: true`):**
   - Minimal overhead, native JSON schema/body-parsing hooks (allowing clean capture of `400 MALFORMED_JSON` before routing), and built-in Pino structured JSON logging with secret redaction.
2. **PostgreSQL as the Single Source of Truth (`node-postgres` `pg`):**
   - No in-memory session maps. All session state, balances, holds, freezes, compiled rulesets, pending out-of-order buffers, and cached responses live in PostgreSQL.
   - Multiple Render instances can handle concurrent requests for the same `session_id` safely via short `SELECT ... FOR UPDATE` row locks on the `sessions` record.
   - Plain parameterized SQL in small repository functions avoids ORM overhead and gives direct control over `BIGINT` arithmetic (`> 32-bit` whole numbers) and transaction boundaries.
3. **Deterministic Rule Compiler (Zero Runtime LLM Dependency):**
   - Rules arrive in natural English following strict published conventions (*Rule Language §1.7*) and reference only the published Keyword Table (*§2*).
   - A deterministic tokenizer + recursive-descent parser compiles rules locally in `< 1 ms` with zero network latency, zero API-key failure risk, and 100% repeatable ASTs.
4. **Short-Transaction Gap Coordination (`gap_timeout_ms = 1500 ms`):**
   - Out-of-order events do **not** hold a database transaction or connection open while waiting.
   - Instead, they record themselves in `pending_events` in a fast transaction, release the DB connection, and wait via a lightweight poll + optional PostgreSQL `LISTEN/NOTIFY` signal until either predecessors arrive or `gap_deadline_at` expires.

---

## 2. Folder and File Structure

```text
night-watch/
├── package.json
├── tsconfig.json
├── .env.example
├── render.yaml                      # Optional Render blueprint for reproducible deploy
├── migrations/
│   └── 001_initial_schema.sql       # PostgreSQL DDL for all 7 tables and indexes
├── src/
│   ├── server.ts                    # Entrypoint: config load, DB migrate/pool check, Fastify start, graceful shutdown
│   ├── app.ts                       # Fastify instance wiring, JSON error handler (400 MALFORMED_JSON), routes
│   ├── config/
│   │   └── env.ts                   # Zod-validated env vars (PORT, DATABASE_URL, LOG_LEVEL, PG_POOL_MAX)
│   ├── logger/
│   │   └── index.ts                 # Pino structured logger with secret redaction (DATABASE_URL, credentials)
│   ├── routes/
│   │   ├── health.ts                # GET /health -> { status: "ok" }
│   │   └── decide.ts                # POST /decide -> delegates to validator & event processor
│   ├── types/
│   │   ├── events.ts                # Discriminated union types for all 15 event payloads
│   │   ├── rules.ts                 # Ruleset, CompiledRule, Condition AST, Operator types
│   │   └── responses.ts             # Success response, ErrorCode, ErrorResponse types
│   ├── validation/
│   │   ├── eventValidator.ts        # Validates envelope, 15 event types, types, enums, timestamps (400 errors)
│   │   └── canonicalHash.ts         # Deterministic canonical JSON serialization + SHA-256 for idempotency
│   ├── compiler/
│   │   ├── tokenizer.ts             # Preserves quoted literals (incl. Bangla), splits normalized tokens
│   │   ├── outcomeParser.ts         # Extracts decision, reason_code, freeze flag, stop flag
│   │   ├── conditionParser.ts       # Recursive-descent parser for all/any/not & leaf comparisons
│   │   ├── keywordMapper.ts         # Maps English phrases to Keyword Table facts, features & {N} windows
│   │   └── ruleCompiler.ts          # Orchestrates compilation; throws CompilationError -> 422
│   ├── features/
│   │   ├── builtinFacts.ts          # Computes the 8 built-in facts (Dhaka UTC+06:00 aware)
│   │   ├── featureRegistry.ts       # Metadata & key/window specs for all 49 concrete f.* features
│   │   └── featureEngine.ts         # Computes only features/built-in facts read by enabled live rules
│   ├── engine/
│   │   ├── ruleEvaluator.ts         # Evaluates sorted compiled rules, strict types, NFC contains_any
│   │   ├── bankPipeline.ts          # 7-step money pipeline (credit, freeze, funds, rules, capacity, freeze action, ledger)
│   │   └── verdictHandler.ts        # ANALYST_VERDICT hold resolution & confirmed_fraud tagging
│   ├── processor/
│   │   ├── eventProcessor.ts        # Coordinates idempotency, OOO buffering, gap timeout & drain loop
│   │   └── sessionHandlers.ts       # Executes SESSION_START, RULES_UPDATE, non-money ACK, money pipeline
│   └── db/
│       ├── pool.ts                  # pg Pool setup (SSL config for Supabase/Render) & transaction helper
│       ├── sessionRepo.ts           # sessions & session_accounts CRUD + FOR UPDATE locking
│       ├── eventRepo.ts             # session_events, event_responses, pending_events queries
│       └── holdRepo.ts              # holds & confirmed_fraud_payees queries
└── tests/
    ├── unit/
    │   ├── validator.test.ts
    │   ├── compiler.test.ts
    │   ├── ruleEvaluator.test.ts
    │   ├── featureEngine.test.ts
    │   └── bankPipeline.test.ts
    └── integration/
        ├── night0.test.ts           # Full Night 0 (P-03) replay including OOO wave [4, 3]
        ├── orderingAndGap.test.ts   # Gap timeout, STALE_SEQ, PAYLOAD_MISMATCH, duplicates
        └── concurrency.test.ts      # Parallel rush-hour bursts & multi-session isolation
```

---

## 3. Database Tables and Relationships

All state is scoped by `session_id` with `ON DELETE CASCADE` from `sessions`. Numeric monetary amounts and counters use PostgreSQL `BIGINT` (64-bit signed, avoiding 32-bit overflow per *Rule Language §1.4*) parsed safely into TypeScript `bigint` where arithmetic is performed.

```text
sessions (1) ──< (N) session_accounts
         (1) ──< (N) session_events
         (1) ──< (N) event_responses
         (1) ──< (N) pending_events
         (1) ──< (N) holds
         (1) ──< (N) confirmed_fraud_payees
```

### Table Definitions

1. **`sessions`**
   - `session_id TEXT PRIMARY KEY`
   - `night_start TIMESTAMPTZ NOT NULL`
   - `night_end TIMESTAMPTZ NOT NULL`
   - `hold_capacity_per_hour INTEGER NOT NULL`
   - `gap_timeout_ms INTEGER NOT NULL`
   - `next_seq INTEGER NOT NULL DEFAULT 2` *(after `seq = 1` `SESSION_START`)*
   - `gap_waiting_seq INTEGER NULL` *(currently awaited missing `seq`)*
   - `gap_deadline_at TIMESTAMPTZ NULL` *(wall-clock UTC timestamp when `gap_waiting_seq` expires)*
   - `active_ruleset_json JSONB NOT NULL` *(stores `{ version, default, compiled_rules }`; `compiled_rules = []` if `SESSION_START` compiled with 422)*
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

2. **`session_accounts`**
   - `session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE`
   - `account_id TEXT NOT NULL`
   - `customer_id TEXT NOT NULL`
   - `balance BIGINT NOT NULL` *(current available balance)*
   - `is_frozen BOOLEAN NOT NULL DEFAULT FALSE`
   - `PRIMARY KEY (session_id, account_id)`

3. **`session_events`** *(processed valid non-duplicate events in `seq` order for feature history)*
   - `session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE`
   - `seq INTEGER NOT NULL`
   - `type TEXT NOT NULL`
   - `ts TIMESTAMPTZ NOT NULL`
   - `customer_id TEXT NULL`
   - `account_id TEXT NULL`
   - `card_id TEXT NULL`
   - `device_id TEXT NULL`
   - `counterparty_account_id TEXT NULL`
   - `amount BIGINT NULL`
   - `event_json JSONB NOT NULL`
   - `PRIMARY KEY (session_id, seq)`
   - **Indexes:** `(session_id, customer_id, ts)`, `(session_id, account_id, ts)`, `(session_id, card_id, ts)`, `(session_id, device_id, ts)`, `(session_id, counterparty_account_id, ts)`.

4. **`event_responses`** *(idempotency store & skipped-slot tracker)*
   - `session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE`
   - `seq INTEGER NOT NULL`
   - `outcome_state TEXT NOT NULL` (`'DECIDED' | 'FAILED_422' | 'SKIPPED'`)
   - `payload_hash TEXT NULL` *(SHA-256 of canonical event JSON; `NULL` when `'SKIPPED'`)*
   - `http_status INTEGER NOT NULL` (`200`, `422`, or `409`)
   - `response_json JSONB NOT NULL`
   - `PRIMARY KEY (session_id, seq)`

5. **`pending_events`** *(out-of-order buffer)*
   - `session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE`
   - `seq INTEGER NOT NULL`
   - `payload_hash TEXT NOT NULL`
   - `event_json JSONB NOT NULL`
   - `received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
   - `PRIMARY KEY (session_id, seq)`

6. **`holds`**
   - `session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE`
   - `seq INTEGER NOT NULL`
   - `account_id TEXT NOT NULL`
   - `counterparty_account_id TEXT NULL`
   - `rail TEXT NULL`
   - `amount BIGINT NOT NULL`
   - `dhaka_hour_bucket TEXT NOT NULL` *(e.g. `'2026-12-10T23'` in `+06:00`)*
   - `status TEXT NOT NULL` (`'OPEN' | 'FRAUD' | 'LEGIT'`)
   - `PRIMARY KEY (session_id, seq)`
   - **Index:** `(session_id, dhaka_hour_bucket)` for hold-capacity check.

7. **`confirmed_fraud_payees`**
   - `session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE`
   - `counterparty_account_id TEXT NOT NULL`
   - `PRIMARY KEY (session_id, counterparty_account_id)`

---

## 4. Event-Processing Flow

```text
HTTP POST /decide
   │
   ▼
[1] JSON Parse & Schema Validation (stateless, no DB state mutated)
   ├─ Invalid JSON / missing field / bad type / unknown type ──▶ 400 (no seq consumed)
   │
   ▼
[2] Short DB Transaction: Lock session row (`SELECT ... FOR UPDATE`)
   │  (Special path for `SESSION_START` `seq=1`: insert or check idempotency)
   ├─ Session missing ──────────────────────────────────────────▶ 400 UNKNOWN_SESSION
   ├─ Money account / INTERNAL counterparty missing ────────────▶ 400 UNKNOWN_ACCOUNT
   ├─ `seq` in `event_responses`:
   │     ├─ `SKIPPED` ──────────────────────────────────────────▶ 409 STALE_SEQ
   │     ├─ `payload_hash` differs ─────────────────────────────▶ 409 PAYLOAD_MISMATCH
   │     └─ `payload_hash` matches ─────────────────────────────▶ Return cached (status, body)
   ├─ `seq < next_seq` (not in `event_responses`) ──────────────▶ 409 STALE_SEQ
   ├─ `seq == next_seq`:
   │     ├─ Execute `seq` (pipeline / rules / verdict / lifecycle)
   │     ├─ Persist to `session_events` (if valid) & `event_responses`, `next_seq++`
   │     ├─ Drain contiguous `pending_events` (`next_seq`, `next_seq+1`, ...) in order
   │     └─ Commit & return response for `seq`
   └─ `seq > next_seq` (Out-of-order):
         ├─ If `seq` already in `pending_events` with different hash ─▶ 409 PAYLOAD_MISMATCH
         ├─ Upsert into `pending_events`
         ├─ If `gap_waiting_seq != next_seq`, set `gap_waiting_seq = next_seq`,
         │  `gap_deadline_at = NOW() + gap_timeout_ms`
         └─ Commit & release DB connection
            │
            ▼
[3] Async Wait Loop (until `event_responses` has `(session_id, seq)` OR `NOW() >= gap_deadline_at`):
   ├─ Sleep short interval (~25 ms) or wake on PG NOTIFY
   ├─ When `event_responses` has `(session_id, seq)` ──────────▶ Return stored response
   └─ When `NOW() >= gap_deadline_at`:
         └─ Acquire short `FOR UPDATE` tx:
            - Mark `next_seq` as `SKIPPED` in `event_responses` (`next_seq++`)
            - Drain contiguous `pending_events` starting at new `next_seq`
            - If further gap remains before next pending `seq`, set new `gap_deadline_at`
            - Commit & loop/return once `seq` is decided
```

### Why This Design Works Across Multiple Instances
- **Zero shared memory required:** Any Render instance can receive `seq 4`, buffer it in `pending_events`, and release its DB connection. Another instance receiving `seq 3` executes `3` and immediately drains `4` inside the same `FOR UPDATE` transaction; Instance 1 picks up the finalized `event_responses` row and replies to the client.
- **Bounded waiting:** Each missing `seq` waits at most `gap_timeout_ms` (1500 ms), well inside the 8 s HTTP timeout.

---

## 5. Rule Compilation Flow

```text
Ruleset JSON { version, default, rules[] }
   │
   ▼
For each rule in rules (including disabled rules? Compile all so malformed texts still fail cleanly):
   │
   ▼
[1] Tokenizer (`tokenizer.ts`)
   - Extract double-quoted literals `"..."` as atomic string tokens (preserving case, spacing, Bangla).
   - Normalize whitespace on unquoted English text.
   │
   ▼
[2] Outcome & Stop Extraction (`outcomeParser.ts`)
   - Locate outcome clause (prefix or suffix):
     - Decision: `approve it` | `hold it (for the analysts)` | `decline it`
     - Reason: `as an account takeover` | `as mule activity` | `as a social engineering scam`
               | `as card testing` | `as a dormant reactivation` | `with no fraud reason`
     - Freeze: `and freeze the account` (valid only when decision == DECLINE)
     - Stop: `and don't check any further rules` (`true`) | `and keep checking the rest` (`false`)
   - Remainder is the condition text.
   │
   ▼
[3] Recursive-Descent Condition Parser (`conditionParser.ts`)
   - Parse boolean groupings:
     - `both A and B`, `all of these: ...`, `N things (come together): ...`, `on top of both of those ...` -> `all`
     - `either A or B`, `any one of these: ...` -> `any`
     - `it is not the case that ...` -> `not`
     - Empty group phrases -> `{ all: [] }` / `{ any: [] }`
   - Parse leaf predicates:
     - Subject phrase -> `keywordMapper.ts` -> exact Keyword Table key (`event.*`, built-in fact, or `f.*` with `{N}` extraction). Unrecognized concept -> synthetic `unknown.<hash>` fact (evaluates as missing/null, never 422).
     - Operator phrase -> `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `not_in`, `contains_any`, `is_missing`.
     - Typed value parser -> `integer` (BigInt-safe), `boolean`, `null`, quoted string, enum word mapping, or explicit typed mismatch (`"the number 1"`, `"the string \"7000\""`).
   │
   ▼
[4] Output Compiled Ruleset
   - Sort enabled rules by `(priority ASC, id ASC code-point)` or store compiled list ready for sorting at eval time.
   - Any grammar failure throws `CompilationError` -> `422 COMPILATION_FAILED`.
```

---

## 6. Testing Strategy (Summary — see `TEST_PLAN.md`)

1. **Unit Tests (Vitest):**
   - Validator tests for every `400` error code and all 15 event types.
   - Compiler tests covering Night 0 rules (`R-1`, `R-2`), all §1.7 phrasing variants, unknown concepts (missing fact, not 422), and invalid text (`422`).
   - Evaluator tests covering strict JSON types, `>32-bit` integers, `neq`/`not_in` on missing/null, `not(...)`, NFC `contains_any`, and priority/tie-breaking.
   - Feature engine tests verifying all 49 `f.*` features, all 8 built-in facts, inclusive vs. exclusive windows, Dhaka `+06:00` boundaries, and missing-key -> `null`.
   - Bank pipeline & verdict tests covering freeze, insufficient funds, hold capacity per Dhaka hour, `INTERNAL` transfers, and `ANALYST_VERDICT` (`FRAUD`/`LEGIT` + `confirmed_fraud`).
2. **Integration Tests (against real PostgreSQL):**
   - Full replay of `Night_Watch_Night_0.json` asserting status, `decision`, `reason_codes`, `matched_rules`, `actions`, `balance_after`, and `facts`.
   - Out-of-order waves, `1500 ms` gap timeout skipping, `409 STALE_SEQ`, `409 PAYLOAD_MISMATCH`, and `422` turn semantics.
   - 30-request concurrent rush-hour burst tests + multi-session isolation tests.

---

## 7. Deployment Strategy (Render + Persistent PostgreSQL)

1. **Database Provisioning (Supabase PostgreSQL or Render PostgreSQL):**
   - Use Supabase Transaction/Session pooler or direct connection string (`DATABASE_URL`) with TLS (`ssl: { rejectUnauthorized: false }` or CA cert).
   - Run `migrations/001_initial_schema.sql` automatically on startup (idempotent `CREATE TABLE IF NOT EXISTS` / advisory lock) or as a pre-deploy step so schema is guaranteed present.
2. **Render Web Service Configuration:**
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `node dist/server.js`
   - **Health Check Path:** `/health` (returns `200 {"status":"ok"}` after verifying DB pool connectivity).
   - **Environment Variables:** `DATABASE_URL` (secret), `PORT` (provided by Render), `NODE_ENV=production`, `LOG_LEVEL=info`, `PG_POOL_MAX=20`.
3. **Reliability & 48-Hour Uptime Guardrails:**
   - Set Render plan / keep-alive considerations: ensure `/health` responds immediately within the 90 s cold-start window; use graceful `SIGTERM` shutdown to drain HTTP requests and close the `pg` pool cleanly.
   - Ensure `PG_POOL_MAX` stays within Supabase/Render connection limits across instances.
   - Redact `DATABASE_URL` and any authorization headers in Pino logs.
