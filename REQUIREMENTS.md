# Night Watch — Official Requirements Specification

**Team:** Aether Quantum  
**Competition:** RUET BYTE CITY AI Hackathon 2026-27 (Mission 01 — Online Preliminary)  
**Source Documents:**
- [Night_Watch_Problem_Statement.pdf](file:///H:/AETHER-QUANTUM-NIGHT-WATCH/reference/problem_set/Night_Watch_Problem_Statement.pdf)
- [Night_Watch_Rule_Language.pdf](file:///H:/AETHER-QUANTUM-NIGHT-WATCH/reference/problem_set/Night_Watch_Rule_Language.pdf)
- [Night_Watch_Night_0.json](file:///H:/AETHER-QUANTUM-NIGHT-WATCH/reference/problem_set/Night_Watch_Night_0.json)
- *Missing Referenced Document:* `Night Watch Participant Guidelines` (referenced on Problem Statement p. 4, not included in `reference/problem_set/`).

---

## 1. Service & HTTP Contract
*(Problem Statement §5, §5.1, §12, pp. 6, 15)*

| Route | Method | Expected Behavior |
| :--- | :--- | :--- |
| `/health` | `GET` | Return HTTP `200` with `{"status":"ok"}`. Grader waits up to **90 s** before starting the first night. |
| `/decide` | `POST` | Accept one event JSON object and synchronously return one decision/error JSON object. All 15 event types use this endpoint. |

- **Per-request SLA:** Every `/decide` call must complete within **8 seconds** (including out-of-order holdbacks).
- **Uptime:** Service must stay continuously available during the 48-hour evaluation window (10 Dec 2026 10:00 PM – 12 Dec 2026 10:00 PM BST).
- **Unknown fields:** Extra fields on incoming events and extra fields in responses are ignored (*§7.2, p. 8; §8.2, p. 11*).

---

## 2. Request Schema & Event Types
*(Problem Statement §7.1–7.7, pp. 7–10)*

### 2.1 Envelope (Required on All Events)
- `session_id` (`string`): Isolated simulated night identifier.
- `seq` (`integer`): Sequence number `1..N`; `1` is always `SESSION_START`, `N` is always `SESSION_END`.
- `type` (`string`): One of the 15 official event types.
- `ts` (`timestamp`): `YYYY-MM-DDTHH:MM:SS+06:00` (whole seconds, Bangladesh Standard Time). Strictly increasing with `seq`.
- `received_at` (`timestamp`): `YYYY-MM-DDTHH:MM:SS+06:00`, never earlier than `ts`, unordered; unused by rules or pipeline.

### 2.2 The 15 Event Types
All listed fields are required and non-`null` unless marked optional (*§7.3, pp. 8–9*):

1. `SESSION_START`: `config` (`night_start`, `night_end`, `hold_capacity_per_hour`, `gap_timeout_ms`, `accounts: [{ account_id, customer_id, balance }]`, `rules`)
2. `SESSION_END`: *(envelope only)*
3. `RULES_UPDATE`: `rules` (`version`, `default: { decision, reason }`, `rules: [{ id, priority, enabled, text }]`)
4. `LOGIN`: `customer`, `device_id`, `geo`, `success` (`boolean`)
5. `DEVICE_CHANGE`: `customer`, `old_device_id`, `new_device_id`
6. `SIM_SWAP`: `customer`
7. `PASSWORD_RESET`: `customer`, `device_id`, `method`
8. `BENEFICIARY_ADD`: `customer`, `beneficiary` (`{ account_id, bank, name }`)
9. `TRANSFER`: `customer`, `account_id`, `amount`, `rail` (`NPSB | BEFTN | RTGS | INTERNAL`), `device_id`, `geo`, `counterparty` (`{ account_id, bank, name, first_seen }`), `memo` *(optional: absent or `null`)*
10. `MFS_CASHOUT`: `customer`, `account_id`, `amount`, `agent_id`, `geo`, `memo` *(optional: absent or `null`)*
11. `CARD_TXN`: `customer`, `account_id`, `amount`, `card_id`, `merchant` (`{ id, category, country }`), `entry_mode` (`ONLINE | POS`)
12. `BILL_PAY`: `customer`, `account_id`, `amount`, `biller_category`
13. `SALARY_CREDIT`: `customer`, `account_id`, `amount`, `source`
14. `REMITTANCE_IN`: `customer`, `account_id`, `amount`, `source_country`
15. `ANALYST_VERDICT`: `ref_seq` (`integer`), `verdict` (`FRAUD | LEGIT`)

### 2.3 Validation Rules & Constraints
- `amount`: Positive whole Taka (`integer > 0`).
- `customer`: `{ id, segment, age_band, account_age_days, last_active_days, avg_monthly_out, home_geo }`.
  - `segment` enum: `STUDENT | SALARIED | BUSINESS | ELDERLY | EXPAT_FAMILY | GENERAL`.
  - `age_band` enum: `18-25 | 26-35 | 36-45 | 46-59 | 60+`.
  - `avg_monthly_out` is integer (`>= 0`).
- `counterparty.first_seen`: Key is **required**; value is `YYYY-MM-DD` date string or `null`.
- On `TRANSFER` with `rail === "INTERNAL"`, `counterparty.account_id` must be an `A-` account in `config.accounts`.
- Each customer owns exactly one account; profile is static within a night.

---

## 3. Response Schema & Error Codes
*(Problem Statement §8.1–8.4, pp. 11–12)*

### 3.1 Success Response (`HTTP 200`)
- **Non-money events:** `{"decision":"ACK","reason_codes":["NONE"],"matched_rules":[],"actions":[]}` (omit `balance_after` or send `null`; omit `facts` or send `{}`).
- **Money events:**
  - `decision`: `"APPROVE" | "HOLD" | "DECLINE"` (money-in is always `"APPROVE"`).
  - `reason_codes`: Ordered array of fraud families (`ACCOUNT_TAKEOVER`, `MULE_ACTIVITY`, `SOCIAL_ENGINEERING_SCAM`, `CARD_TESTING`, `DORMANT_REACTIVATION`, `NONE`) or pipeline system codes (`ACCOUNT_FROZEN`, `INSUFFICIENT_FUNDS`, `HOLD_CAPACITY_EXCEEDED`).
  - `matched_rules`: Array of matched rule `id`s in evaluation order (`[]` if none or rules not evaluated).
  - `actions`: `[]` or `[{"type":"FREEZE","account_id":"<account_id>"}]`.
  - `balance_after`: `integer` available balance of `account_id` after this event.
  - `facts`: Required on events reaching Step 4 (Rule Engine). Contains **every feature and built-in fact** read by any **enabled** rule of the live ruleset (`null` if missing). Must **not** echo `event.*` fields, disabled rules' facts, or unread features.
  - `explanation`: Required `string` on every money event (not scored).

### 3.2 Error Responses (`{"error":"<CODE>"}`)
- `400 MALFORMED_JSON`: Invalid JSON or non-object root.
- `400 MISSING_FIELD`: Required field absent or `null`.
- `400 INVALID_FIELD`: Wrong type or invalid value (e.g., non-positive/non-integer `amount`, unknown enum, invalid timestamp/date).
- `400 UNKNOWN_TYPE`: `type` not one of the 15 event types.
- `400 UNKNOWN_SESSION`: `session_id` has had no `SESSION_START`.
- `400 UNKNOWN_ACCOUNT`: Money event `account_id` or `INTERNAL` transfer `counterparty.account_id` not in `config.accounts`.
- `409 PAYLOAD_MISMATCH`: Already-seen `seq` arrives with a different payload.
- `409 STALE_SEQ`: Event arrives after the night already moved past its `seq` without it.
- `422 COMPILATION_FAILED`: Ruleset in `SESSION_START` or `RULES_UPDATE` could not be compiled.

**Turn Semantics:** `400` changes no state, is not stored, and does **not** occupy `seq`. `422` **does** take its `seq`'s turn (duplicates return `422`; failed `SESSION_START` initializes session with empty ruleset; failed `RULES_UPDATE` keeps previous ruleset).

---

## 4. Bank Mechanics & Decision Pipeline
*(Problem Statement §10.1–10.5, pp. 13–14)*

### 4.1 7-Step Money Event Pipeline
1. **Money coming in (`SALARY_CREDIT`, `REMITTANCE_IN`):** Credit `account_id` (even if frozen); return `APPROVE`, `["NONE"]`, `[]`, `[]`, `balance_after`. No rules run.
2. **Frozen account:** If `account_id` is frozen → `DECLINE`, `["ACCOUNT_FROZEN"]`, `[]`, `[]`, `balance_after`.
3. **Insufficient funds:** If `available_balance < amount` → `DECLINE`, `["INSUFFICIENT_FUNDS"]`, `[]`, `[]`, `balance_after`.
4. **Rule engine:** Evaluate compiled live ruleset.
5. **Hold capacity:** If decision is `HOLD` and Dhaka-hour bucket (`YYYY-MM-DDTHH`) hold count `>= hold_capacity_per_hour` → decision becomes `APPROVE`, `reason_codes` becomes `["HOLD_CAPACITY_EXCEEDED"]`, `matched_rules` unchanged.
6. **Freeze:** If final decision is `DECLINE` and any matched `DECLINE` rule has `freeze: true` → `actions = [{"type":"FREEZE","account_id":<account_id>}]` and freeze `account_id` permanently for the night.
7. **Apply & store:**
   - `APPROVE` (money-out): Debit sender; if `TRANSFER` with `rail === "INTERNAL"`, credit `counterparty.account_id`.
   - `HOLD`: Reserve `amount` from sender's available balance (receiver not credited yet); consume 1 hold capacity slot for the event's Dhaka hour (never refunded).
   - `DECLINE`: No balance change.
   - Store response under `seq` and return `balance_after`.

### 4.2 `ANALYST_VERDICT`
- If `ref_seq` is an open `HOLD`: `FRAUD` releases reserved amount to sender; `LEGIT` captures debit and credits `INTERNAL` receiver.
- Any other `ref_seq` state (not a `HOLD`, resolved, dropped, future, non-money): no balance effect.
- Any `FRAUD` verdict on a `TRANSFER` permanently sets `counterparty.confirmed_fraud = true` for that `counterparty.account_id` within the session, regardless of the transfer's original decision.

---

## 5. Rule Engine, Grammar & Features
*(Rule Language §1–2, pp. 3–15)*

- **Ordering:** Skip `enabled: false`; sort by `priority` ascending, then `id` ascending (Unicode code-point order).
- **Stop:** If matching rule has `stop: true`, stop evaluating further rules.
- **Conditions:** `all` (empty = `true`), `any` (empty = `false`), `not`, and leaf `{ fact, op, value }`.
- **Operators:** `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `not_in`, `contains_any` (Unicode NFC + lowercase substring), `is_missing`. Strict JSON types (`boolean != number`, whole numbers may exceed 32 bits). Every operator except `is_missing` returns `false` on missing/`null`/type-mismatch (including `neq`, `not_in`).
- **Desk Language (§1.7):** Natural English following strict published phrasing conventions for names, numbers, quoted strings, enum words, typed mismatches, boundaries, negation, lists, grouping, and outcome clauses. Unrecognized table concepts compile to a missing fact (`null`), never `422`.
- **Facts & Features (§2):**
  - 34 `event.*` fields.
  - 8 built-in facts (`account.balance`, `txn.hour`, `txn.geo_is_home`, `txn.amount_pct_of_monthly_avg`, `counterparty.is_new`, `counterparty.first_seen_days`, `counterparty.confirmed_fraud`, `counterparty.mins_since_beneficiary_add`).
  - 49 concrete `f.*` features (across 39 table rows, 6 inclusive of current event, 33 exclusive; windows `[t - W, t]` inclusive on both ends using `ts`; missing key on current event yields `null`).

---

## 6. Event Ordering, Concurrency & Idempotency
*(Problem Statement §6, §6.2, pp. 7)*

- `SESSION_START` (`seq = 1`) arrives first alone; grader waits for ACK before sending remaining events.
- Out-of-order stagger ≤ `100 ms`; `config.gap_timeout_ms = 1500 ms` in every night.
- Dropped event's late copy arrives ≥ `4 s` after slot given up → `409 STALE_SEQ`.
- Duplicates (`same seq, same payload`) must return the exact first response even after `RULES_UPDATE`.
- Multiple nights run concurrently; rush-hour bursts up to ~30 requests hit the same account simultaneously.

---

## 7. Unresolved / Underspecified Questions in Official Docs
1. **Multi-match decision resolution (`stop: false`):** If two non-stop rules match with different decisions (e.g., `HOLD` and `DECLINE`, or `HOLD` and `APPROVE`), the PDFs do not state explicit precedence. *Working assumption:* severity precedence `DECLINE > HOLD > APPROVE` (consistent with §10.2 Step 6: *"The final decision is DECLINE and any matched DECLINE rule has freeze: true"*).
2. **`reason_codes` deduplication and `NONE` mixing:** The PDFs state `reason_codes` come from matched rules and *"Order matters"*, without specifying whether identical codes from multiple matched rules are deduplicated or whether `NONE` is omitted when a fraud code is also matched. *Working assumption:* preserve first-seen evaluation order, deduplicate identical codes, and drop `NONE` if any non-`NONE` code is present.
3. **`MALFORMED_JSON` vs `seq` / `session_id`:** `400` errors never occupy `seq`, and `400` validation precedence is unspecified when an event has multiple errors because tests guarantee *"Each invalid test event has exactly one problem"* (*§8.4, p. 12*).
4. **Missing companion document:** `Night Watch Participant Guidelines` is not in the workspace (may contain submission form links or organizer GitHub handle).
