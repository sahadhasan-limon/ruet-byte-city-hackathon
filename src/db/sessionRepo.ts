import type { AccountConfig } from '../types/events.js';
import type { CompiledRuleset } from '../types/rules.js';

export interface DbClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

export interface SessionRow {
  session_id: string;
  night_start: Date;
  night_end: Date;
  hold_capacity_per_hour: number;
  gap_timeout_ms: number;
  next_seq: number;
  gap_waiting_seq: number | null;
  gap_deadline_at: Date | null;
  active_ruleset_json: CompiledRuleset;
}

export interface SessionAccountRow {
  account_id: string;
  customer_id: string;
  balance: bigint;
  is_frozen: boolean;
}

export async function acquireSessionLock(db: DbClient, sessionId: string): Promise<void> {
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [sessionId]);
}

export async function getSessionForUpdate(
  db: DbClient,
  sessionId: string,
): Promise<SessionRow | null> {
  const res = await db.query(
    `SELECT session_id, night_start, night_end, hold_capacity_per_hour, gap_timeout_ms,
            next_seq, gap_waiting_seq, gap_deadline_at, active_ruleset_json
     FROM sessions
     WHERE session_id = $1
     FOR UPDATE`,
    [sessionId],
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0] as Record<string, unknown>;
  return {
    session_id: String(row.session_id),
    night_start: new Date(row.night_start as string | Date),
    night_end: new Date(row.night_end as string | Date),
    hold_capacity_per_hour: Number(row.hold_capacity_per_hour),
    gap_timeout_ms: Number(row.gap_timeout_ms),
    next_seq: Number(row.next_seq),
    gap_waiting_seq: row.gap_waiting_seq === null ? null : Number(row.gap_waiting_seq),
    gap_deadline_at:
      row.gap_deadline_at === null ? null : new Date(row.gap_deadline_at as string | Date),
    active_ruleset_json: row.active_ruleset_json as CompiledRuleset,
  };
}

export async function insertSession(
  db: DbClient,
  params: {
    sessionId: string;
    nightStart: string;
    nightEnd: string;
    holdCapacityPerHour: number;
    gapTimeoutMs: number;
    activeRuleset: CompiledRuleset;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO sessions (
       session_id, night_start, night_end, hold_capacity_per_hour, gap_timeout_ms,
       next_seq, gap_waiting_seq, gap_deadline_at, active_ruleset_json
     ) VALUES ($1, $2, $3, $4, $5, 2, NULL, NULL, $6::jsonb)`,
    [
      params.sessionId,
      params.nightStart,
      params.nightEnd,
      params.holdCapacityPerHour,
      params.gapTimeoutMs,
      JSON.stringify(params.activeRuleset),
    ],
  );
}

export async function updateSessionRuleset(
  db: DbClient,
  sessionId: string,
  ruleset: CompiledRuleset,
): Promise<void> {
  await db.query(
    `UPDATE sessions SET active_ruleset_json = $2::jsonb WHERE session_id = $1`,
    [sessionId, JSON.stringify(ruleset)],
  );
}

export async function updateSessionSequenceState(
  db: DbClient,
  sessionId: string,
  nextSeq: number,
  gapWaitingSeq: number | null,
  gapDeadlineAt: Date | null,
): Promise<void> {
  await db.query(
    `UPDATE sessions
     SET next_seq = $2, gap_waiting_seq = $3, gap_deadline_at = $4
     WHERE session_id = $1`,
    [sessionId, nextSeq, gapWaitingSeq, gapDeadlineAt],
  );
}

export async function insertSessionAccounts(
  db: DbClient,
  sessionId: string,
  accounts: AccountConfig[],
): Promise<void> {
  for (const acc of accounts) {
    await db.query(
      `INSERT INTO session_accounts (session_id, account_id, customer_id, balance, is_frozen)
       VALUES ($1, $2, $3, $4, FALSE)`,
      [sessionId, acc.account_id, acc.customer_id, String(acc.balance)],
    );
  }
}

export async function getSessionAccount(
  db: DbClient,
  sessionId: string,
  accountId: string,
): Promise<SessionAccountRow | null> {
  const res = await db.query(
    `SELECT account_id, customer_id, balance, is_frozen
     FROM session_accounts
     WHERE session_id = $1 AND account_id = $2`,
    [sessionId, accountId],
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0] as Record<string, unknown>;
  return {
    account_id: String(row.account_id),
    customer_id: String(row.customer_id),
    balance: BigInt(row.balance as string | number | bigint),
    is_frozen: Boolean(row.is_frozen),
  };
}

export async function setAccountBalance(
  db: DbClient,
  sessionId: string,
  accountId: string,
  balance: bigint,
): Promise<void> {
  await db.query(
    `UPDATE session_accounts SET balance = $3 WHERE session_id = $1 AND account_id = $2`,
    [sessionId, accountId, balance.toString()],
  );
}

export async function creditAccountBalance(
  db: DbClient,
  sessionId: string,
  accountId: string,
  delta: bigint,
): Promise<bigint> {
  const res = await db.query(
    `UPDATE session_accounts
     SET balance = balance + $3
     WHERE session_id = $1 AND account_id = $2
     RETURNING balance`,
    [sessionId, accountId, delta.toString()],
  );
  const row = res.rows[0] as Record<string, unknown>;
  return BigInt(row.balance as string | number | bigint);
}

export async function freezeAccount(
  db: DbClient,
  sessionId: string,
  accountId: string,
): Promise<void> {
  await db.query(
    `UPDATE session_accounts SET is_frozen = TRUE WHERE session_id = $1 AND account_id = $2`,
    [sessionId, accountId],
  );
}
