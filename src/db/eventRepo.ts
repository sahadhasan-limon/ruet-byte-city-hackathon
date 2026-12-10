import type { NightWatchEvent } from '../types/events.js';
import type { DecideSuccessResponse, ErrorResponse } from '../types/responses.js';
import type { DbClient } from './sessionRepo.js';

export interface StoredEventResponse {
  outcome_state: 'DECIDED' | 'FAILED_422' | 'SKIPPED';
  payload_hash: string | null;
  http_status: number;
  response_json: DecideSuccessResponse | ErrorResponse;
}

export interface PendingEventRow {
  seq: number;
  payload_hash: string;
  event_json: NightWatchEvent;
}

export async function getEventResponse(
  db: DbClient,
  sessionId: string,
  seq: number,
): Promise<StoredEventResponse | null> {
  const res = await db.query(
    `SELECT outcome_state, payload_hash, http_status, response_json
     FROM event_responses
     WHERE session_id = $1 AND seq = $2`,
    [sessionId, seq],
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0] as Record<string, unknown>;
  return {
    outcome_state: row.outcome_state as StoredEventResponse['outcome_state'],
    payload_hash: row.payload_hash === null ? null : String(row.payload_hash),
    http_status: Number(row.http_status),
    response_json: row.response_json as DecideSuccessResponse | ErrorResponse,
  };
}

export async function insertEventResponse(
  db: DbClient,
  params: {
    sessionId: string;
    seq: number;
    outcomeState: 'DECIDED' | 'FAILED_422' | 'SKIPPED';
    payloadHash: string | null;
    httpStatus: number;
    responseJson: DecideSuccessResponse | ErrorResponse;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO event_responses (
       session_id, seq, outcome_state, payload_hash, http_status, response_json
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      params.sessionId,
      params.seq,
      params.outcomeState,
      params.payloadHash,
      params.httpStatus,
      JSON.stringify(params.responseJson),
    ],
  );
}

export async function insertSessionEvent(db: DbClient, event: NightWatchEvent): Promise<void> {
  const customerId = 'customer' in event ? event.customer.id : null;
  const accountId = 'account_id' in event ? event.account_id : null;
  const cardId = event.type === 'CARD_TXN' ? event.card_id : null;
  const deviceId = 'device_id' in event ? event.device_id : null;
  const counterpartyAccountId =
    event.type === 'TRANSFER' ? event.counterparty.account_id : null;
  const amount = 'amount' in event ? String(event.amount) : null;

  await db.query(
    `INSERT INTO session_events (
       session_id, seq, type, ts, customer_id, account_id, card_id, device_id,
       counterparty_account_id, amount, event_json
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
    [
      event.session_id,
      event.seq,
      event.type,
      event.ts,
      customerId,
      accountId,
      cardId,
      deviceId,
      counterpartyAccountId,
      amount,
      JSON.stringify(event),
    ],
  );
}

export async function getSessionHistory(
  db: DbClient,
  sessionId: string,
): Promise<NightWatchEvent[]> {
  const res = await db.query(
    `SELECT event_json FROM session_events WHERE session_id = $1 ORDER BY seq ASC`,
    [sessionId],
  );
  return res.rows.map((r) => (r as { event_json: NightWatchEvent }).event_json);
}

export async function getSessionEventBySeq(
  db: DbClient,
  sessionId: string,
  seq: number,
): Promise<NightWatchEvent | null> {
  const res = await db.query(
    `SELECT event_json FROM session_events WHERE session_id = $1 AND seq = $2`,
    [sessionId, seq],
  );
  if (res.rows.length === 0) return null;
  return (res.rows[0] as { event_json: NightWatchEvent }).event_json;
}

export async function getPendingEvent(
  db: DbClient,
  sessionId: string,
  seq: number,
): Promise<PendingEventRow | null> {
  const res = await db.query(
    `SELECT seq, payload_hash, event_json
     FROM pending_events
     WHERE session_id = $1 AND seq = $2`,
    [sessionId, seq],
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0] as Record<string, unknown>;
  return {
    seq: Number(row.seq),
    payload_hash: String(row.payload_hash),
    event_json: row.event_json as NightWatchEvent,
  };
}

export async function upsertPendingEvent(
  db: DbClient,
  sessionId: string,
  seq: number,
  payloadHash: string,
  event: NightWatchEvent,
): Promise<void> {
  await db.query(
    `INSERT INTO pending_events (session_id, seq, payload_hash, event_json)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (session_id, seq) DO NOTHING`,
    [sessionId, seq, payloadHash, JSON.stringify(event)],
  );
}

export async function getPendingEventsInOrder(
  db: DbClient,
  sessionId: string,
): Promise<PendingEventRow[]> {
  const res = await db.query(
    `SELECT seq, payload_hash, event_json
     FROM pending_events
     WHERE session_id = $1
     ORDER BY seq ASC`,
    [sessionId],
  );
  return res.rows.map((r) => {
    const row = r as Record<string, unknown>;
    return {
      seq: Number(row.seq),
      payload_hash: String(row.payload_hash),
      event_json: row.event_json as NightWatchEvent,
    };
  });
}

export async function deletePendingEvent(
  db: DbClient,
  sessionId: string,
  seq: number,
): Promise<void> {
  await db.query(`DELETE FROM pending_events WHERE session_id = $1 AND seq = $2`, [
    sessionId,
    seq,
  ]);
}
