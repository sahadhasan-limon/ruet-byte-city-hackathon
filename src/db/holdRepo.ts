import type { DbClient } from './sessionRepo.js';

export interface HoldRow {
  seq: number;
  account_id: string;
  counterparty_account_id: string | null;
  rail: string | null;
  amount: bigint;
  dhaka_hour_bucket: string;
  status: 'OPEN' | 'FRAUD' | 'LEGIT';
}

export async function countHoldsInHour(
  db: DbClient,
  sessionId: string,
  dhakaHourBucket: string,
): Promise<number> {
  const res = await db.query(
    `SELECT COUNT(*)::int AS cnt
     FROM holds
     WHERE session_id = $1 AND dhaka_hour_bucket = $2`,
    [sessionId, dhakaHourBucket],
  );
  const row = res.rows[0] as { cnt: number | string } | undefined;
  return row ? Number(row.cnt) : 0;
}

export async function insertHold(
  db: DbClient,
  params: {
    sessionId: string;
    seq: number;
    accountId: string;
    counterpartyAccountId: string | null;
    rail: string | null;
    amount: bigint;
    dhakaHourBucket: string;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO holds (
       session_id, seq, account_id, counterparty_account_id, rail, amount, dhaka_hour_bucket, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN')`,
    [
      params.sessionId,
      params.seq,
      params.accountId,
      params.counterpartyAccountId,
      params.rail,
      params.amount.toString(),
      params.dhakaHourBucket,
    ],
  );
}

export async function getHoldForUpdate(
  db: DbClient,
  sessionId: string,
  seq: number,
): Promise<HoldRow | null> {
  const res = await db.query(
    `SELECT seq, account_id, counterparty_account_id, rail, amount, dhaka_hour_bucket, status
     FROM holds
     WHERE session_id = $1 AND seq = $2
     FOR UPDATE`,
    [sessionId, seq],
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0] as Record<string, unknown>;
  return {
    seq: Number(row.seq),
    account_id: String(row.account_id),
    counterparty_account_id:
      row.counterparty_account_id === null ? null : String(row.counterparty_account_id),
    rail: row.rail === null ? null : String(row.rail),
    amount: BigInt(row.amount as string | number | bigint),
    dhaka_hour_bucket: String(row.dhaka_hour_bucket),
    status: row.status as HoldRow['status'],
  };
}

export async function updateHoldStatus(
  db: DbClient,
  sessionId: string,
  seq: number,
  status: 'FRAUD' | 'LEGIT',
): Promise<void> {
  await db.query(
    `UPDATE holds SET status = $3 WHERE session_id = $1 AND seq = $2`,
    [sessionId, seq, status],
  );
}

export async function getConfirmedFraudPayees(
  db: DbClient,
  sessionId: string,
): Promise<Set<string>> {
  const res = await db.query(
    `SELECT counterparty_account_id FROM confirmed_fraud_payees WHERE session_id = $1`,
    [sessionId],
  );
  return new Set(res.rows.map((r) => String((r as { counterparty_account_id: string }).counterparty_account_id)));
}

export async function addConfirmedFraudPayee(
  db: DbClient,
  sessionId: string,
  counterpartyAccountId: string,
): Promise<void> {
  await db.query(
    `INSERT INTO confirmed_fraud_payees (session_id, counterparty_account_id)
     VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [sessionId, counterpartyAccountId],
  );
}
