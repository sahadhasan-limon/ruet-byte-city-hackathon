import { MONEY_OUT_TYPES, type NightWatchEvent } from '../types/events.js';
import type { FactValue } from '../types/responses.js';
import { parseDhakaTimestampMs } from '../validation/eventValidator.js';

export interface BuiltinFactContext {
  availableBalanceBefore: number;
  confirmedFraudPayees: Set<string>;
  history: NightWatchEvent[];
}

export function getDhakaHourAndDate(ts: string): {
  hour: number;
  dateStr: string;
  hourBucket: string;
  year: number;
  month: number;
  day: number;
} {
  // Timestamps are validated as YYYY-MM-DDTHH:MM:SS+06:00 (Dhaka time).
  const dateStr = ts.slice(0, 10);
  const hourBucket = ts.slice(0, 13);
  return {
    dateStr,
    hourBucket,
    year: Number(ts.slice(0, 4)),
    month: Number(ts.slice(5, 7)),
    day: Number(ts.slice(8, 10)),
    hour: Number(ts.slice(11, 13)),
  };
}

function calendarDaysDiffDhaka(ts: string, firstSeenDate: string): number {
  const { year, month, day } = getDhakaHourAndDate(ts);
  const fsYear = Number(firstSeenDate.slice(0, 4));
  const fsMonth = Number(firstSeenDate.slice(5, 7));
  const fsDay = Number(firstSeenDate.slice(8, 10));
  const curDayMs = Date.UTC(year, month - 1, day);
  const fsDayMs = Date.UTC(fsYear, fsMonth - 1, fsDay);
  return Math.round((curDayMs - fsDayMs) / 86_400_000);
}

/**
 * Computes a single built-in fact for the current event.
 * Returns null if the fact does not apply to this event type or has a missing input.
 */
export function computeBuiltinFact(
  factName: string,
  event: NightWatchEvent,
  ctx: BuiltinFactContext,
): FactValue {
  const isMoneyOut = MONEY_OUT_TYPES.has(event.type);

  switch (factName) {
    case 'account.balance':
      return isMoneyOut ? ctx.availableBalanceBefore : null;

    case 'txn.hour':
      return isMoneyOut ? getDhakaHourAndDate(event.ts).hour : null;

    case 'txn.geo_is_home': {
      if (!isMoneyOut) return null;
      if (event.type !== 'TRANSFER' && event.type !== 'MFS_CASHOUT') return null;
      return event.geo === event.customer.home_geo;
    }

    case 'txn.amount_pct_of_monthly_avg': {
      if (!isMoneyOut || !('amount' in event) || !('customer' in event)) return null;
      const denom = BigInt(Math.max(1, event.customer.avg_monthly_out));
      const pct = (BigInt(event.amount) * 100n) / denom;
      return Number(pct);
    }

    case 'counterparty.is_new':
      if (event.type !== 'TRANSFER') return null;
      return event.counterparty.first_seen === null;

    case 'counterparty.first_seen_days':
      if (event.type !== 'TRANSFER' || event.counterparty.first_seen === null) return null;
      return calendarDaysDiffDhaka(event.ts, event.counterparty.first_seen);

    case 'counterparty.confirmed_fraud':
      if (event.type !== 'TRANSFER') return null;
      return ctx.confirmedFraudPayees.has(event.counterparty.account_id);

    case 'counterparty.mins_since_beneficiary_add': {
      if (event.type !== 'TRANSFER') return null;
      const curMs = parseDhakaTimestampMs(event.ts);
      if (curMs === null) return null;
      for (let i = ctx.history.length - 1; i >= 0; i--) {
        const past = ctx.history[i]!;
        if (
          past.type === 'BENEFICIARY_ADD' &&
          past.customer.id === event.customer.id &&
          past.beneficiary.account_id === event.counterparty.account_id
        ) {
          const pastMs = parseDhakaTimestampMs(past.ts);
          if (pastMs === null) return null;
          return Math.floor((curMs - pastMs) / 60_000);
        }
      }
      return null;
    }

    default:
      return null;
  }
}
