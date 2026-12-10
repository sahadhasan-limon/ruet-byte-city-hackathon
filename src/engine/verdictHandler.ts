import { getSessionEventBySeq } from '../db/eventRepo.js';
import {
  addConfirmedFraudPayee,
  getHoldForUpdate,
  updateHoldStatus,
} from '../db/holdRepo.js';
import { creditAccountBalance, type DbClient } from '../db/sessionRepo.js';
import type { AnalystVerdictEvent } from '../types/events.js';

/**
 * Processes an ANALYST_VERDICT event:
 * 1) Releases/captures open HOLD reservations and credits INTERNAL transfers on LEGIT.
 * 2) Permanently marks counterparty.confirmed_fraud when verdict is FRAUD on a TRANSFER.
 */
export async function handleAnalystVerdict(
  db: DbClient,
  event: AnalystVerdictEvent,
): Promise<void> {
  const hold = await getHoldForUpdate(db, event.session_id, event.ref_seq);

  if (hold && hold.status === 'OPEN') {
    if (event.verdict === 'FRAUD') {
      await updateHoldStatus(db, event.session_id, event.ref_seq, 'FRAUD');
      await creditAccountBalance(db, event.session_id, hold.account_id, hold.amount);
    } else {
      await updateHoldStatus(db, event.session_id, event.ref_seq, 'LEGIT');
      if (hold.rail === 'INTERNAL' && hold.counterparty_account_id) {
        await creditAccountBalance(db, event.session_id, hold.counterparty_account_id, hold.amount);
      }
    }
  }

  if (event.verdict === 'FRAUD') {
    const refEvent = await getSessionEventBySeq(db, event.session_id, event.ref_seq);
    if (refEvent && refEvent.type === 'TRANSFER') {
      await addConfirmedFraudPayee(db, event.session_id, refEvent.counterparty.account_id);
    }
  }
}
