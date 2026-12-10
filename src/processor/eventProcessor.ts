import type { Pool } from 'pg';
import {
  deletePendingEvent,
  getEventResponse,
  getPendingEvent,
  getPendingEventsInOrder,
  insertEventResponse,
  upsertPendingEvent,
} from '../db/eventRepo.js';
import { withTransaction } from '../db/pool.js';
import {
  acquireSessionLock,
  getSessionAccount,
  getSessionForUpdate,
  updateSessionSequenceState,
  type DbClient,
  type SessionRow,
} from '../db/sessionRepo.js';
import type { DecideResult, EventProcessorPort } from '../routes/decide.js';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES, type NightWatchEvent } from '../types/events.js';
import { computePayloadHash } from '../validation/canonicalHash.js';
import { executeInOrderEvent, executeSessionStart } from './sessionHandlers.js';

export interface TransactionRunner {
  run<T>(fn: (client: DbClient) => Promise<T>): Promise<T>;
}

export function createPgTransactionRunner(pool: Pool): TransactionRunner {
  return {
    run: (fn) => withTransaction(pool, fn),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkMoneyAccountsExist(db: DbClient, event: NightWatchEvent): Promise<boolean> {
  if (!MONEY_IN_TYPES.has(event.type) && !MONEY_OUT_TYPES.has(event.type)) {
    return true;
  }
  if ('account_id' in event) {
    const sender = await getSessionAccount(db, event.session_id, event.account_id);
    if (!sender) return false;
  }
  if (event.type === 'TRANSFER' && event.rail === 'INTERNAL') {
    const receiver = await getSessionAccount(
      db,
      event.session_id,
      event.counterparty.account_id,
    );
    if (!receiver) return false;
  }
  return true;
}

async function drainContiguousPending(
  db: DbClient,
  session: SessionRow,
): Promise<{ nextSeq: number; remainingFirstSeq: number | null }> {
  let nextSeq = session.next_seq;
  const pending = await getPendingEventsInOrder(db, session.session_id);
  let remainingFirstSeq: number | null = null;

  for (const item of pending) {
    if (item.seq < nextSeq) {
      await deletePendingEvent(db, session.session_id, item.seq);
      continue;
    }
    if (item.seq === nextSeq) {
      await deletePendingEvent(db, session.session_id, item.seq);
      await executeInOrderEvent(db, session, item.event_json, item.payload_hash);
      nextSeq += 1;
      session.next_seq = nextSeq;
    } else {
      remainingFirstSeq = item.seq;
      break;
    }
  }

  return { nextSeq, remainingFirstSeq };
}

export interface EventProcessorOptions {
  pollIntervalMs?: number;
  maxWaitMs?: number;
}

export class EventProcessor implements EventProcessorPort {
  private readonly txRunner: TransactionRunner;
  private readonly pollIntervalMs: number;
  private readonly maxWaitMs: number;

  constructor(txRunner: TransactionRunner, options: EventProcessorOptions = {}) {
    this.txRunner = txRunner;
    this.pollIntervalMs = options.pollIntervalMs ?? 25;
    this.maxWaitMs = options.maxWaitMs ?? 7200;
  }

  async process(event: NightWatchEvent): Promise<DecideResult> {
    const payloadHash = computePayloadHash(event);

    // Special path: SESSION_START (seq = 1)
    if (event.type === 'SESSION_START') {
      return this.txRunner.run(async (db) => {
        await acquireSessionLock(db, event.session_id);
        const existingSession = await getSessionForUpdate(db, event.session_id);
        if (existingSession) {
          const cached = await getEventResponse(db, event.session_id, event.seq);
          if (cached) {
            if (cached.payload_hash !== payloadHash) {
              return { status: 409, body: { error: 'PAYLOAD_MISMATCH' } };
            }
            return { status: cached.http_status, body: cached.response_json };
          }
          return { status: 409, body: { error: 'PAYLOAD_MISMATCH' } };
        }
        return executeSessionStart(db, event, payloadHash);
      });
    }

    // Standard path: validate session, accounts, idempotency, ordering, or buffer out-of-order.
    const initial = await this.txRunner.run(
      async (
        db,
      ): Promise<
        | { kind: 'done'; result: DecideResult }
        | { kind: 'wait'; gapDeadlineMs: number | null }
      > => {
        await acquireSessionLock(db, event.session_id);
        const session = await getSessionForUpdate(db, event.session_id);
        if (!session) {
          return { kind: 'done', result: { status: 400, body: { error: 'UNKNOWN_SESSION' } } };
        }

        const accountsValid = await checkMoneyAccountsExist(db, event);
        if (!accountsValid) {
          return { kind: 'done', result: { status: 400, body: { error: 'UNKNOWN_ACCOUNT' } } };
        }

        const existingResp = await getEventResponse(db, event.session_id, event.seq);
        if (existingResp) {
          if (existingResp.outcome_state === 'SKIPPED') {
            return { kind: 'done', result: { status: 409, body: { error: 'STALE_SEQ' } } };
          }
          if (existingResp.payload_hash !== payloadHash) {
            return { kind: 'done', result: { status: 409, body: { error: 'PAYLOAD_MISMATCH' } } };
          }
          return {
            kind: 'done',
            result: { status: existingResp.http_status, body: existingResp.response_json },
          };
        }

        if (event.seq < session.next_seq) {
          return { kind: 'done', result: { status: 409, body: { error: 'STALE_SEQ' } } };
        }

        if (event.seq === session.next_seq) {
          const outcome = await executeInOrderEvent(db, session, event, payloadHash);
          session.next_seq += 1;
          const drained = await drainContiguousPending(db, session);
          const nextDeadline =
            drained.remainingFirstSeq !== null
              ? new Date(Date.now() + session.gap_timeout_ms)
              : null;
          await updateSessionSequenceState(
            db,
            session.session_id,
            drained.nextSeq,
            drained.remainingFirstSeq !== null ? drained.nextSeq : null,
            nextDeadline,
          );
          return { kind: 'done', result: outcome };
        }

        // Out-of-order: seq > session.next_seq
        const existingPending = await getPendingEvent(db, event.session_id, event.seq);
        if (existingPending && existingPending.payload_hash !== payloadHash) {
          return { kind: 'done', result: { status: 409, body: { error: 'PAYLOAD_MISMATCH' } } };
        }
        await upsertPendingEvent(db, event.session_id, event.seq, payloadHash, event);

        let deadline = session.gap_deadline_at;
        if (session.gap_waiting_seq !== session.next_seq || deadline === null) {
          deadline = new Date(Date.now() + session.gap_timeout_ms);
          await updateSessionSequenceState(
            db,
            session.session_id,
            session.next_seq,
            session.next_seq,
            deadline,
          );
        }

        return { kind: 'wait', gapDeadlineMs: deadline.getTime() };
      },
    );

    if (initial.kind === 'done') {
      return initial.result;
    }

    // Async wait loop without holding any DB connection open.
    const startedAt = Date.now();
    while (Date.now() - startedAt < this.maxWaitMs) {
      await sleep(this.pollIntervalMs);

      const polled = await this.txRunner.run(async (db): Promise<DecideResult | null> => {
        await acquireSessionLock(db, event.session_id);

        const readyResp = await getEventResponse(db, event.session_id, event.seq);
        if (readyResp) {
          if (readyResp.outcome_state === 'SKIPPED') {
            return { status: 409, body: { error: 'STALE_SEQ' } };
          }
          if (readyResp.payload_hash !== payloadHash) {
            return { status: 409, body: { error: 'PAYLOAD_MISMATCH' } };
          }
          return { status: readyResp.http_status, body: readyResp.response_json };
        }

        const session = await getSessionForUpdate(db, event.session_id);
        if (!session) {
          return { status: 400, body: { error: 'UNKNOWN_SESSION' } };
        }

        const nowMs = Date.now();
        if (
          session.gap_deadline_at !== null &&
          nowMs >= session.gap_deadline_at.getTime() &&
          session.next_seq < event.seq
        ) {
          // Give up missing slot session.next_seq and mark as SKIPPED.
          await insertEventResponse(db, {
            sessionId: session.session_id,
            seq: session.next_seq,
            outcomeState: 'SKIPPED',
            payloadHash: null,
            httpStatus: 409,
            responseJson: { error: 'STALE_SEQ' },
          });
          session.next_seq += 1;

          const drained = await drainContiguousPending(db, session);
          const nextDeadline =
            drained.remainingFirstSeq !== null
              ? new Date(Date.now() + session.gap_timeout_ms)
              : null;
          await updateSessionSequenceState(
            db,
            session.session_id,
            drained.nextSeq,
            drained.remainingFirstSeq !== null ? drained.nextSeq : null,
            nextDeadline,
          );

          const postDrainResp = await getEventResponse(db, event.session_id, event.seq);
          if (postDrainResp) {
            if (postDrainResp.outcome_state === 'SKIPPED') {
              return { status: 409, body: { error: 'STALE_SEQ' } };
            }
            return { status: postDrainResp.http_status, body: postDrainResp.response_json };
          }
        }

        return null;
      });

      if (polled !== null) {
        return polled;
      }
    }

    throw new Error(`Timed out waiting for sequence ${event.seq} in session ${event.session_id}`);
  }
}
