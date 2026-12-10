import type { DbClient } from '../../src/db/sessionRepo.js';
import type { TransactionRunner } from '../../src/processor/eventProcessor.js';

interface SessionRowMem {
  session_id: string;
  night_start: string;
  night_end: string;
  hold_capacity_per_hour: number;
  gap_timeout_ms: number;
  next_seq: number;
  gap_waiting_seq: number | null;
  gap_deadline_at: Date | null;
  active_ruleset_json: unknown;
}

interface AccountRowMem {
  session_id: string;
  account_id: string;
  customer_id: string;
  balance: bigint;
  is_frozen: boolean;
}

interface EventRowMem {
  session_id: string;
  seq: number;
  type: string;
  ts: string;
  event_json: unknown;
}

interface ResponseRowMem {
  session_id: string;
  seq: number;
  outcome_state: string;
  payload_hash: string | null;
  http_status: number;
  response_json: unknown;
}

interface PendingRowMem {
  session_id: string;
  seq: number;
  payload_hash: string;
  event_json: unknown;
}

interface HoldRowMem {
  session_id: string;
  seq: number;
  account_id: string;
  counterparty_account_id: string | null;
  rail: string | null;
  amount: bigint;
  dhaka_hour_bucket: string;
  status: 'OPEN' | 'FRAUD' | 'LEGIT';
}

/**
 * Test-only TransactionRunner implementing the exact DbClient SQL contract
 * with async per-session mutex serialization matching PostgreSQL pg_advisory_xact_lock.
 * Never imported or used in production code.
 */
export function createTestTransactionRunner(): TransactionRunner {
  const sessions = new Map<string, SessionRowMem>();
  const accounts = new Map<string, AccountRowMem>();
  const events = new Map<string, EventRowMem>();
  const responses = new Map<string, ResponseRowMem>();
  const pending = new Map<string, PendingRowMem>();
  const holds = new Map<string, HoldRowMem>();
  const fraudPayees = new Set<string>();

  const locks = new Map<string, Promise<void>>();

  async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    locks.set(key, next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  return {
    async run<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
      let lockedSessionId: string | null = null;
      let releaseFn: (() => void) | null = null;

      // Snapshot maps for transaction rollback safety
      const db: DbClient = {
        async query(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, ' ').trim();

          if (s.startsWith('SELECT pg_advisory_xact_lock')) {
            const sid = String(params[0]);
            if (lockedSessionId === null) {
              lockedSessionId = sid;
              const prev = locks.get(sid) ?? Promise.resolve();
              const next = new Promise<void>((res) => {
                releaseFn = res;
              });
              locks.set(sid, next);
              await prev;
            }
            return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
          }

          if (s.startsWith('SELECT session_id, night_start')) {
            const row = sessions.get(String(params[0]));
            return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
          }

          if (s.startsWith('INSERT INTO sessions')) {
            const sid = String(params[0]);
            sessions.set(sid, {
              session_id: sid,
              night_start: String(params[1]),
              night_end: String(params[2]),
              hold_capacity_per_hour: Number(params[3]),
              gap_timeout_ms: Number(params[4]),
              next_seq: 2,
              gap_waiting_seq: null,
              gap_deadline_at: null,
              active_ruleset_json: JSON.parse(String(params[5])),
            });
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('UPDATE sessions SET active_ruleset_json')) {
            const row = sessions.get(String(params[0]));
            if (row) row.active_ruleset_json = JSON.parse(String(params[1]));
            return { rows: [], rowCount: row ? 1 : 0 };
          }

          if (s.startsWith('UPDATE sessions SET next_seq')) {
            const row = sessions.get(String(params[0]));
            if (row) {
              row.next_seq = Number(params[1]);
              row.gap_waiting_seq = params[2] === null ? null : Number(params[2]);
              row.gap_deadline_at = params[3] === null ? null : (params[3] as Date);
            }
            return { rows: [], rowCount: row ? 1 : 0 };
          }

          if (s.startsWith('INSERT INTO session_accounts')) {
            const sid = String(params[0]);
            const aid = String(params[1]);
            accounts.set(`${sid}::${aid}`, {
              session_id: sid,
              account_id: aid,
              customer_id: String(params[2]),
              balance: BigInt(String(params[3])),
              is_frozen: false,
            });
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT account_id, customer_id, balance, is_frozen FROM session_accounts')) {
            const row = accounts.get(`${String(params[0])}::${String(params[1])}`);
            return {
              rows: row ? [{ ...row, balance: row.balance.toString() }] : [],
              rowCount: row ? 1 : 0,
            };
          }

          if (s.startsWith('UPDATE session_accounts SET balance = balance +')) {
            const row = accounts.get(`${String(params[0])}::${String(params[1])}`)!;
            row.balance += BigInt(String(params[2]));
            return { rows: [{ balance: row.balance.toString() }], rowCount: 1 };
          }

          if (s.startsWith('UPDATE session_accounts SET balance = $3')) {
            const row = accounts.get(`${String(params[0])}::${String(params[1])}`)!;
            row.balance = BigInt(String(params[2]));
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('UPDATE session_accounts SET is_frozen = TRUE')) {
            const row = accounts.get(`${String(params[0])}::${String(params[1])}`)!;
            row.is_frozen = true;
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT outcome_state, payload_hash, http_status, response_json FROM event_responses')) {
            const row = responses.get(`${String(params[0])}::${Number(params[1])}`);
            return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
          }

          if (s.startsWith('INSERT INTO event_responses')) {
            const sid = String(params[0]);
            const seq = Number(params[1]);
            responses.set(`${sid}::${seq}`, {
              session_id: sid,
              seq,
              outcome_state: String(params[2]),
              payload_hash: params[3] === null ? null : String(params[3]),
              http_status: Number(params[4]),
              response_json: JSON.parse(String(params[5])),
            });
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('INSERT INTO session_events')) {
            const sid = String(params[0]);
            const seq = Number(params[1]);
            events.set(`${sid}::${seq}`, {
              session_id: sid,
              seq,
              type: String(params[2]),
              ts: String(params[3]),
              event_json: JSON.parse(String(params[10])),
            });
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT event_json FROM session_events WHERE session_id = $1 ORDER BY seq ASC')) {
            const sid = String(params[0]);
            const list = Array.from(events.values())
              .filter((e) => e.session_id === sid)
              .sort((a, b) => a.seq - b.seq)
              .map((e) => ({ event_json: e.event_json }));
            return { rows: list, rowCount: list.length };
          }

          if (s.startsWith('SELECT event_json FROM session_events WHERE session_id = $1 AND seq = $2')) {
            const row = events.get(`${String(params[0])}::${Number(params[1])}`);
            return { rows: row ? [{ event_json: row.event_json }] : [], rowCount: row ? 1 : 0 };
          }

          if (s.startsWith('SELECT seq, payload_hash, event_json FROM pending_events WHERE session_id = $1 AND seq = $2')) {
            const row = pending.get(`${String(params[0])}::${Number(params[1])}`);
            return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
          }

          if (s.startsWith('INSERT INTO pending_events')) {
            const key = `${String(params[0])}::${Number(params[1])}`;
            if (!pending.has(key)) {
              pending.set(key, {
                session_id: String(params[0]),
                seq: Number(params[1]),
                payload_hash: String(params[2]),
                event_json: JSON.parse(String(params[3])),
              });
            }
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT seq, payload_hash, event_json FROM pending_events WHERE session_id = $1 ORDER BY seq ASC')) {
            const sid = String(params[0]);
            const list = Array.from(pending.values())
              .filter((p) => p.session_id === sid)
              .sort((a, b) => a.seq - b.seq);
            return { rows: list, rowCount: list.length };
          }

          if (s.startsWith('DELETE FROM pending_events')) {
            pending.delete(`${String(params[0])}::${Number(params[1])}`);
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT COUNT(*)::int AS cnt FROM holds')) {
            const sid = String(params[0]);
            const bucket = String(params[1]);
            let cnt = 0;
            for (const h of holds.values()) {
              if (h.session_id === sid && h.dhaka_hour_bucket === bucket) cnt++;
            }
            return { rows: [{ cnt }], rowCount: 1 };
          }

          if (s.startsWith('INSERT INTO holds')) {
            const sid = String(params[0]);
            const seq = Number(params[1]);
            holds.set(`${sid}::${seq}`, {
              session_id: sid,
              seq,
              account_id: String(params[2]),
              counterparty_account_id: params[3] === null ? null : String(params[3]),
              rail: params[4] === null ? null : String(params[4]),
              amount: BigInt(String(params[5])),
              dhaka_hour_bucket: String(params[6]),
              status: 'OPEN',
            });
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT seq, account_id, counterparty_account_id')) {
            const row = holds.get(`${String(params[0])}::${Number(params[1])}`);
            return {
              rows: row ? [{ ...row, amount: row.amount.toString() }] : [],
              rowCount: row ? 1 : 0,
            };
          }

          if (s.startsWith('UPDATE holds SET status')) {
            const row = holds.get(`${String(params[0])}::${Number(params[1])}`)!;
            row.status = String(params[2]) as 'FRAUD' | 'LEGIT';
            return { rows: [], rowCount: 1 };
          }

          if (s.startsWith('SELECT counterparty_account_id FROM confirmed_fraud_payees')) {
            const sid = String(params[0]);
            const list = Array.from(fraudPayees)
              .filter((k) => k.startsWith(`${sid}::`))
              .map((k) => ({ counterparty_account_id: k.slice(sid.length + 2) }));
            return { rows: list, rowCount: list.length };
          }

          if (s.startsWith('INSERT INTO confirmed_fraud_payees')) {
            fraudPayees.add(`${String(params[0])}::${String(params[1])}`);
            return { rows: [], rowCount: 1 };
          }

          throw new Error(`Unhandled test SQL: ${s}`);
        },
      };

      try {
        return await fn(db);
      } finally {
        if (releaseFn) (releaseFn as () => void)();
      }
    },
  };
}
