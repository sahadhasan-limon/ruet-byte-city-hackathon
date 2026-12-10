# Night Watch — Verification & Test Plan

**Team:** Aether Quantum  
**Framework:** Vitest (unit + HTTP/PostgreSQL integration)  
**Primary Benchmark:** [Night_Watch_Night_0.json](file:///H:/AETHER-QUANTUM-NIGHT-WATCH/reference/problem_set/Night_Watch_Night_0.json) (Night `P-03`, `session_id: "S-014"`)

---

## 1. Testing Principles
- Every test must run against real logic and (for integration tests) a real PostgreSQL instance—never mocked business rules or hardcoded Night 0 responses.
- Verify both positive paths and every `400`, `409`, and `422` error path.
- Measure latency so all `/decide` responses (including `1500 ms` gap waits) stay well below the **8-second** grader limit.

---

## 2. Unit Test Suites (`tests/unit/`)

### 2.1 `validator.test.ts` (Validation Dimension — 7 marks)
- **`400 MALFORMED_JSON`:** Invalid JSON syntax, JSON primitives (`"str"`, `123`, `null`), JSON array `[]`.
- **`400 UNKNOWN_TYPE`:** Unrecognized `type` strings, lowercase event types.
- **`400 MISSING_FIELD`:** Missing envelope fields; missing required fields across all 15 event types; explicit `null` on required fields; verify `memo` absent or `null` is allowed on `TRANSFER` and `MFS_CASHOUT`, and `counterparty.first_seen: null` is allowed while omitting the `first_seen` key triggers `MISSING_FIELD`.
- **`400 INVALID_FIELD`:** `amount <= 0`, float `amount`, non-integer `seq` or `seq < 1`, invalid `rail`/`entry_mode`/`verdict`/`segment`/`age_band`, malformed timestamps (missing `+06:00`, fractional seconds), malformed `first_seen` date.
- **Extra fields:** Unlisted fields on events are accepted and ignored.

### 2.2 `compiler.test.ts` (Rule Engine Dimension — 14 marks)
- **Night 0 exact AST verification:** Compile `R-1` (`R-ATO-02`) and `R-2` (`R-ATO-02`, `R-ATO-03`) and assert exact structural match to *Rule Language §1.7 (p. 8)*.
- **All §1.7 wording variations:**
  - Outcome-first vs. outcome-last, single-sentence vs. multi-sentence.
  - All 6 reasons (`ACCOUNT_TAKEOVER`, `MULE_ACTIVITY`, `SOCIAL_ENGINEERING_SCAM`, `CARD_TESTING`, `DORMANT_REACTIVATION`, `NONE`), freeze flag, both stop phrasings.
  - All boundary phrases (`gte`, `lte`, `gt`, `lt`) including negative integers (`-5`) and `> 32-bit` numbers.
  - Quoted strings with Bangla/Banglish text, internal spaces, exact casing.
  - Typed mismatches (`"the number 1"`, `"the string \"7000\""`).
  - `is_missing`, `not` (`"it is not the case that ..."`), `in`/`not_in` (including 1-element and empty lists), `contains_any`, nested `all`/`any` up to 5 levels, empty `all`/`any`.
  - Parameterized `{N}` windows: `f.failed_logins_{20,30,45,60}m`, `f.out_count_{10,15,20,25,30}m`, `f.out_sum_{15,30,60,90}m`.
  - Unknown/unlisted concepts (e.g., `"risk score"`, `"12 minutes"`): must compile to missing fact (not `422`).
- **Compilation failure (`422`):** Unparseable / corrupted rule text throws `CompilationError`.

### 2.3 `ruleEvaluator.test.ts` (Rule Engine Dimension)
- Priority sorting (lowest first) and ascending code-point `id` tie-breaking.
- `enabled: false` skipped completely; disabled rule facts excluded from `facts`.
- `stop: true` halts subsequent rules only when the rule matches.
- Strict JSON typing: `true != 1`, `"7000" != 7000`.
- `neq` and `not_in` return `false` when fact is missing/`null`/wrong type; wrapping `not` flips to `true`.
- `contains_any`: Unicode NFC normalization + lowercasing (`"Cash"` matches `"cash"`, composed vs. decomposed Bangla/accents), `""` matches any present string, non-string fact returns `false`.
- `> 32-bit` integer comparisons (`BigInt`).

### 2.4 `featureEngine.test.ts` (Facts & Features Dimension — 18 marks)
- All **8 built-in facts**: Dhaka hour `0–23`, `txn.geo_is_home` (missing when no `geo`), `txn.amount_pct_of_monthly_avg` (including `avg_monthly_out = 0` → `max(1, 0) = 1`), `counterparty.first_seen_days` (Dhaka calendar boundary), `counterparty.confirmed_fraud`, `counterparty.mins_since_beneficiary_add` (latest add, floored).
- All **49 `f.*` features**:
  - Inclusive vs. exclusive window boundaries (`[t - W, t]` exact endpoints).
  - The 6 inclusive features (`f.agents_90m`, `f.card_max_120m`, `f.cp_senders_30m`, `f.out_sum_30m_inc`, `f.senders_15m`, `f.senders_to_cp_60m`) count current event when qualifying.
  - Missing grouping key on current event returns `null` (not `0`).
  - History includes declined events, ignores lost/`400`/duplicate events, and spans across `RULES_UPDATE`.
  - Distinct counts treat differing JSON types separately.

### 2.5 `bankPipeline.test.ts` (Ledger & Consequences Dimensions — 10 + 12 marks)
- `SALARY_CREDIT` & `REMITTANCE_IN`: credit even when account is frozen; skip rules; return `APPROVE ["NONE"]`.
- Step 2 (`ACCOUNT_FROZEN`) and Step 3 (`INSUFFICIENT_FUNDS`): short-circuit before rules, `matched_rules: []`, `actions: []`.
- Step 5 (`HOLD_CAPACITY_EXCEEDED`): overrides `HOLD` to `APPROVE`, keeps `matched_rules`, does not consume capacity; Dhaka hour bucket crosses midnight cleanly (`2026-12-10T23` vs `2026-12-11T00`); resolved holds do not restore capacity.
- Step 6 (`FREEZE`): freezes account permanently when final decision is `DECLINE` and any matched `DECLINE` rule had `freeze: true`.
- `INTERNAL` transfer: credits receiver immediately on `APPROVE`; credits receiver only upon `ANALYST_VERDICT LEGIT` on `HOLD`.
- `ANALYST_VERDICT FRAUD` on `TRANSFER` marks `confirmed_fraud` regardless of original decision (`APPROVE`, `HOLD`, or `DECLINE`).

---

## 3. Integration & End-to-End Suites (`tests/integration/`)

### 3.1 `night0.test.ts` — Official Night 0 Replay
- Replay all 7 deliveries of `Night_Watch_Night_0.json` via HTTP `POST /decide`:
  - Test sequential order AND the official OOO wave `order: [4, 3]` (sending `seq 4` first, then `seq 3` within `100 ms`).
  - Assert exact HTTP status, `decision`, `reason_codes`, `matched_rules`, `actions`, `balance_after`, and every key/value in `facts` (`{"f.mins_since_sim_swap":15,"counterparty.is_new":true,"f.out_count_10m":0,"f.failed_logins_45m":2}` on `seq 6`).

### 3.2 `orderingAndGap.test.ts` (Out-of-Order & Idempotency — 12 + 9 marks)
- **Gap timeout (`1500 ms`):** Send `seq 1`, `seq 2`, skip `seq 3`, send `seq 4`; verify `seq 4` waits ~`1500 ms` and returns `200` within `< 2.5 s` (well under `8 s`).
- **Late dropped event:** Send `seq 3` after gap expired → `409 {"error":"STALE_SEQ"}`.
- **Duplicate idempotency:** Re-send `seq 2` and `seq 6` after a `RULES_UPDATE` → exact original response returned. Duplicate of a `422` `RULES_UPDATE` → returns `422`.
- **`PAYLOAD_MISMATCH`:** Re-send `seq 2` with altered field → `409 {"error":"PAYLOAD_MISMATCH"}`.
- **`400` does not take `seq`:** Send invalid `seq 3` (`400 MISSING_FIELD`), then send valid `seq 3` → succeeds `200`.
- **`UNKNOWN_SESSION` & `UNKNOWN_ACCOUNT`:** Verify `400` with no state mutation.

### 3.3 `concurrency.test.ts` (Concurrency & Isolation — 12 + 6 marks)
- **Rush-hour burst:** Fire 30 simultaneous `POST /decide` requests against the same `account_id` (mix of `TRANSFER`, `MFS_CASHOUT`, `CARD_TXN`, `BILL_PAY`, and `SALARY_CREDIT` with out-of-order arrivals). Verify:
  - No double-spend (available balance never goes negative).
  - Exact `seq` order evaluation and exact final `balance_after`.
  - All 30 requests resolve within `8 s`.
- **Multi-instance simulation:** Run two Fastify server instances pointing to the same PostgreSQL database; send `seq 4` to Instance A and `seq 3` to Instance B simultaneously; verify clean coordination.
- **Session isolation:** Run 5 distinct `session_id`s concurrently with identical `account_id` (`A-100`) and `customer_id` (`C-100`); verify zero state leakage (balances, freezes, confirmed fraud, rulesets, history).

---

## 4. Production Smoke Verification (Post-Deploy on Render)
1. `GET https://<render-url>/health` returns `200 {"status":"ok"}`.
2. Replay `Night_Watch_Night_0.json` (modified with a fresh `session_id`) against the live Render HTTPS endpoint and verify 100% pass and `< 2 s` max response latency.
3. Inspect Render logs to verify structured JSON logs with zero secret/credential leakage.
