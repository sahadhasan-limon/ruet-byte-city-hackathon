import {
  getConfirmedFraudPayees,
  countHoldsInHour,
  insertHold,
} from '../db/holdRepo.js';
import { getSessionHistory } from '../db/eventRepo.js';
import {
  creditAccountBalance,
  freezeAccount,
  getSessionAccount,
  setAccountBalance,
  type DbClient,
  type SessionRow,
} from '../db/sessionRepo.js';
import { getDhakaHourAndDate } from '../features/builtinFacts.js';
import { computeFactsForRuleset } from '../features/featureEngine.js';
import { MONEY_IN_TYPES, type NightWatchEvent } from '../types/events.js';
import type { DecideSuccessResponse, FactValue, FreezeAction, ReasonCode } from '../types/responses.js';
import { evaluateRuleset } from './ruleEvaluator.js';

export type MoneyEvent = Extract<
  NightWatchEvent,
  { type: 'SALARY_CREDIT' | 'REMITTANCE_IN' | 'TRANSFER' | 'MFS_CASHOUT' | 'CARD_TXN' | 'BILL_PAY' }
>;

function formatFactsSummary(facts: Record<string, FactValue>): string {
  const entries = Object.entries(facts);
  if (entries.length === 0) return 'none';
  return entries.map(([k, v]) => `${k}=${v === null ? 'null' : String(v)}`).join(', ');
}

/**
 * Executes Steps 1-7 of the official Night Watch bank decision pipeline
 * inside an active transaction holding the session lock.
 */
export async function executeMoneyPipeline(
  db: DbClient,
  session: SessionRow,
  event: MoneyEvent,
): Promise<DecideSuccessResponse> {
  const amountBig = BigInt(event.amount);

  // Step 1: Money coming in (SALARY_CREDIT, REMITTANCE_IN) — always credited, even if frozen.
  if (MONEY_IN_TYPES.has(event.type)) {
    const balanceAfter = await creditAccountBalance(
      db,
      session.session_id,
      event.account_id,
      amountBig,
    );
    return {
      decision: 'APPROVE',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
      balance_after: Number(balanceAfter),
      explanation: `APPROVE incoming ${event.type} of ${event.amount} Taka to ${event.account_id}.`,
    };
  }

  const account = await getSessionAccount(db, session.session_id, event.account_id);
  if (!account) {
    throw new Error(`Invariant violation: missing account ${event.account_id}`);
  }

  // Step 2: Frozen account check.
  if (account.is_frozen) {
    return {
      decision: 'DECLINE',
      reason_codes: ['ACCOUNT_FROZEN'],
      matched_rules: [],
      actions: [],
      balance_after: Number(account.balance),
      explanation: `DECLINE (ACCOUNT_FROZEN); account ${event.account_id} is frozen.`,
    };
  }

  // Step 3: Funds availability check.
  if (account.balance < amountBig) {
    return {
      decision: 'DECLINE',
      reason_codes: ['INSUFFICIENT_FUNDS'],
      matched_rules: [],
      actions: [],
      balance_after: Number(account.balance),
      explanation: `DECLINE (INSUFFICIENT_FUNDS); available ${account.balance.toString()} < ${event.amount}.`,
    };
  }

  // Step 4: Rule engine evaluation.
  const history = await getSessionHistory(db, session.session_id);
  const confirmedFraudPayees = await getConfirmedFraudPayees(db, session.session_id);
  const facts = computeFactsForRuleset(session.active_ruleset_json, event, {
    availableBalanceBefore: Number(account.balance),
    confirmedFraudPayees,
    history,
  });

  const evalResult = evaluateRuleset(session.active_ruleset_json, event, facts);
  let finalDecision = evalResult.decision;
  let finalReasons: ReasonCode[] = [...evalResult.reasonCodes];

  // Step 5: Analyst hold capacity check (by Dhaka hour bucket YYYY-MM-DDTHH).
  const { hourBucket } = getDhakaHourAndDate(event.ts);
  if (finalDecision === 'HOLD') {
    const usedHolds = await countHoldsInHour(db, session.session_id, hourBucket);
    if (usedHolds >= session.hold_capacity_per_hour) {
      finalDecision = 'APPROVE';
      finalReasons = ['HOLD_CAPACITY_EXCEEDED'];
    }
  }

  // Step 6: Freeze action if final decision is DECLINE and any matched DECLINE rule had freeze=true.
  let actions: FreezeAction[] = [];
  if (finalDecision === 'DECLINE' && evalResult.freeze) {
    actions = [{ type: 'FREEZE', account_id: event.account_id }];
    await freezeAccount(db, session.session_id, event.account_id);
  }

  // Step 7: Apply balance and hold ledger effects.
  let balanceAfter = account.balance;
  if (finalDecision === 'APPROVE') {
    balanceAfter = account.balance - amountBig;
    await setAccountBalance(db, session.session_id, event.account_id, balanceAfter);

    if (event.type === 'TRANSFER' && event.rail === 'INTERNAL') {
      const receiverBalance = await creditAccountBalance(
        db,
        session.session_id,
        event.counterparty.account_id,
        amountBig,
      );
      if (event.counterparty.account_id === event.account_id) {
        balanceAfter = receiverBalance;
      }
    }
  } else if (finalDecision === 'HOLD') {
    balanceAfter = account.balance - amountBig;
    await setAccountBalance(db, session.session_id, event.account_id, balanceAfter);
    await insertHold(db, {
      sessionId: session.session_id,
      seq: event.seq,
      accountId: event.account_id,
      counterpartyAccountId: event.type === 'TRANSFER' ? event.counterparty.account_id : null,
      rail: event.type === 'TRANSFER' ? event.rail : null,
      amount: amountBig,
      dhakaHourBucket: hourBucket,
    });
  }

  const ruleText =
    evalResult.matchedRules.length > 0 ? evalResult.matchedRules.join(', ') : 'default';
  const explanation = `${finalDecision} by ${ruleText} (${finalReasons.join(', ')}); facts: ${formatFactsSummary(facts)}.`;

  return {
    decision: finalDecision,
    reason_codes: finalReasons,
    matched_rules: evalResult.matchedRules,
    actions,
    balance_after: Number(balanceAfter),
    facts,
    explanation,
  };
}
