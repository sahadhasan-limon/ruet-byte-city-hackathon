import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { EventProcessor } from '../../src/processor/eventProcessor.js';
import { createTestTransactionRunner } from '../helpers/testDb.js';

const customer = {
  id: 'C-200',
  segment: 'SALARIED' as const,
  age_band: '26-35' as const,
  account_age_days: 700,
  last_active_days: 1,
  avg_monthly_out: 40000,
  home_geo: 'Dhaka',
};

function makeApp(pollIntervalMs = 15) {
  const processor = new EventProcessor(createTestTransactionRunner(), {
    pollIntervalMs,
    maxWaitMs: 6000,
  });
  return buildApp({
    db: { query: async () => ({ rows: [{ ok: 1 }] }) },
    processor,
    logger: false,
  });
}

async function postDecide(app: ReturnType<typeof makeApp>, payload: unknown) {
  const res = await app.inject({
    method: 'POST',
    url: '/decide',
    payload,
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> };
}

describe('Module 5: Full Pipeline, Night 0 Regression, OOO, Idempotency, Concurrency & Isolation', () => {
  it('replays Night_Watch_Night_0.json sequentially and with OOO wave [4, 3], matching every graded field', async () => {
    const night0Path = path.resolve(
      process.cwd(),
      'reference/problem_set/Night_Watch_Night_0.json',
    );
    const night0 = JSON.parse(readFileSync(night0Path, 'utf8')) as {
      deliveries: Array<{
        event: Record<string, unknown>;
        status: number;
        body: Record<string, unknown>;
      }>;
    };

    // 1) Sequential replay
    const appSeq = makeApp();
    for (const d of night0.deliveries) {
      const res = await postDecide(appSeq, d.event);
      expect(res.status).toBe(d.status);
      expect(res.body.decision).toBe(d.body.decision);
      expect(res.body.reason_codes).toEqual(d.body.reason_codes);
      expect(res.body.matched_rules).toEqual(d.body.matched_rules);
      expect(res.body.actions).toEqual(d.body.actions);
      if (d.body.balance_after !== undefined) {
        expect(res.body.balance_after).toBe(d.body.balance_after);
      }
      if (d.body.facts !== undefined) {
        expect(res.body.facts).toEqual(d.body.facts);
      }
      if (d.body.decision !== 'ACK') {
        expect(typeof res.body.explanation).toBe('string');
      }
    }
    await appSeq.close();

    // 2) Out-of-order wave [4, 3]: seq 4 arrives BEFORE seq 3
    const appOoo = makeApp();
    const deliveries = night0.deliveries;

    const r1 = await postDecide(appOoo, deliveries[0]!.event);
    expect(r1.status).toBe(200);
    const r2 = await postDecide(appOoo, deliveries[1]!.event);
    expect(r2.status).toBe(200);

    // Send seq 4 first, then seq 3 40ms later
    const p4 = postDecide(appOoo, deliveries[3]!.event);
    await new Promise((r) => setTimeout(r, 40));
    const p3 = postDecide(appOoo, deliveries[2]!.event);

    const [r4, r3] = await Promise.all([p4, p3]);
    expect(r3.status).toBe(200);
    expect(r3.body).toEqual(deliveries[2]!.body);
    expect(r4.status).toBe(200);
    expect(r4.body).toEqual(deliveries[3]!.body);

    for (const idx of [4, 5, 6]) {
      const res = await postDecide(appOoo, deliveries[idx]!.event);
      expect(res.status).toBe(deliveries[idx]!.status);
      expect(res.body.decision).toBe(deliveries[idx]!.body.decision);
      expect(res.body.reason_codes).toEqual(deliveries[idx]!.body.reason_codes);
      expect(res.body.matched_rules).toEqual(deliveries[idx]!.body.matched_rules);
      expect(res.body.actions).toEqual(deliveries[idx]!.body.actions);
      if (deliveries[idx]!.body.balance_after !== undefined) {
        expect(res.body.balance_after).toBe(deliveries[idx]!.body.balance_after);
      }
      if (deliveries[idx]!.body.facts !== undefined) {
        expect(res.body.facts).toEqual(deliveries[idx]!.body.facts);
      }
    }
    await appOoo.close();
  });

  it('handles money-in, INTERNAL transfers, HOLD capacity across Dhaka hours, ANALYST_VERDICT, confirmed_fraud, and FREEZE', async () => {
    const app = makeApp();
    const sid = 'S-BANK-1';

    await postDecide(app, {
      session_id: sid,
      seq: 1,
      type: 'SESSION_START',
      ts: '2026-12-10T23:00:00+06:00',
      received_at: '2026-12-10T23:00:00+06:00',
      config: {
        night_start: '2026-12-10T22:30:00+06:00',
        night_end: '2026-12-11T04:00:00+06:00',
        hold_capacity_per_hour: 1,
        gap_timeout_ms: 200,
        accounts: [
          { account_id: 'A-1', customer_id: 'C-200', balance: 5000 },
          { account_id: 'A-2', customer_id: 'C-201', balance: 1000 },
        ],
        rules: {
          version: 'R-BANK',
          default: { decision: 'APPROVE', reason: 'NONE' },
          rules: [
            {
              id: 'R-CONFIRMED',
              priority: 5,
              enabled: true,
              text: 'If the bank\'s analysts have confirmed this payee as a fraudster, then decline it as mule activity, freeze the account, and don\'t check any further rules.',
            },
            {
              id: 'R-HOLD-AMT',
              priority: 10,
              enabled: true,
              text: 'If the amount is 2000 Taka or more, then hold it for the analysts as account takeover, and keep checking the rest.',
            },
          ],
        },
      },
    });

    // seq 2: INTERNAL transfer 2000 -> HELD (uses 1 of 1 hold capacity in hour 23)
    const seq2 = await postDecide(app, {
      session_id: sid,
      seq: 2,
      type: 'TRANSFER',
      ts: '2026-12-10T23:10:00+06:00',
      received_at: '2026-12-10T23:10:01+06:00',
      customer,
      account_id: 'A-1',
      amount: 2000,
      rail: 'INTERNAL',
      device_id: 'D-1',
      geo: 'Dhaka',
      counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'Bob', first_seen: null },
    });
    expect(seq2.body.decision).toBe('HOLD');
    expect(seq2.body.balance_after).toBe(3000);

    // seq 3: ANALYST_VERDICT LEGIT on seq 2 -> captures debit and credits A-2 (+2000 -> 3000)
    const seq3 = await postDecide(app, {
      session_id: sid,
      seq: 3,
      type: 'ANALYST_VERDICT',
      ts: '2026-12-10T23:12:00+06:00',
      received_at: '2026-12-10T23:12:00+06:00',
      ref_seq: 2,
      verdict: 'LEGIT',
    });
    expect(seq3.status).toBe(200);
    expect(seq3.body.decision).toBe('ACK');

    // seq 4: Another 2000 INTERNAL transfer in same hour 23 -> capacity was NOT returned -> HOLD_CAPACITY_EXCEEDED -> APPROVE & credits A-2 (+2000 -> 5000)
    const seq4 = await postDecide(app, {
      session_id: sid,
      seq: 4,
      type: 'TRANSFER',
      ts: '2026-12-10T23:20:00+06:00',
      received_at: '2026-12-10T23:20:01+06:00',
      customer,
      account_id: 'A-1',
      amount: 2000,
      rail: 'INTERNAL',
      device_id: 'D-1',
      geo: 'Dhaka',
      counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'Bob', first_seen: '2026-12-10' },
    });
    expect(seq4.body.decision).toBe('APPROVE');
    expect(seq4.body.reason_codes).toEqual(['HOLD_CAPACITY_EXCEEDED']);
    expect(seq4.body.matched_rules).toEqual(['R-HOLD-AMT']);
    expect(seq4.body.balance_after).toBe(1000);

    // Verify A-2 received both (1000 + 2000 + 2000 = 5000) via a small BILL_PAY of 100 from A-2
    const seq5 = await postDecide(app, {
      session_id: sid,
      seq: 5,
      type: 'BILL_PAY',
      ts: '2026-12-10T23:25:00+06:00',
      received_at: '2026-12-10T23:25:00+06:00',
      customer: { ...customer, id: 'C-201' },
      account_id: 'A-2',
      amount: 100,
      biller_category: 'ELECTRICITY',
    });
    expect(seq5.body.balance_after).toBe(4900);

    // seq 6: Next Dhaka hour (00:05) -> capacity resets, HOLD works again on MFS_CASHOUT 2000 (from A-2)
    const seq6 = await postDecide(app, {
      session_id: sid,
      seq: 6,
      type: 'MFS_CASHOUT',
      ts: '2026-12-11T00:05:00+06:00',
      received_at: '2026-12-11T00:05:00+06:00',
      customer: { ...customer, id: 'C-201' },
      account_id: 'A-2',
      amount: 2000,
      agent_id: 'AG-1',
      geo: 'Dhaka',
    });
    expect(seq6.body.decision).toBe('HOLD');
    expect(seq6.body.balance_after).toBe(2900);

    // seq 7: ANALYST_VERDICT FRAUD on seq 6 -> refunds 2000 to A-2 (4900)
    await postDecide(app, {
      session_id: sid,
      seq: 7,
      type: 'ANALYST_VERDICT',
      ts: '2026-12-11T00:06:00+06:00',
      received_at: '2026-12-11T00:06:00+06:00',
      ref_seq: 6,
      verdict: 'FRAUD',
    });

    // seq 8: ANALYST_VERDICT FRAUD on seq 4 (which was APPROVE!) -> marks A-2 as confirmed_fraud
    await postDecide(app, {
      session_id: sid,
      seq: 8,
      type: 'ANALYST_VERDICT',
      ts: '2026-12-11T00:07:00+06:00',
      received_at: '2026-12-11T00:07:00+06:00',
      ref_seq: 4,
      verdict: 'FRAUD',
    });

    // seq 9: Transfer from A-1 to A-2 (amount 500) -> R-CONFIRMED matches -> DECLINE + FREEZE A-1
    const seq9 = await postDecide(app, {
      session_id: sid,
      seq: 9,
      type: 'TRANSFER',
      ts: '2026-12-11T00:08:00+06:00',
      received_at: '2026-12-11T00:08:00+06:00',
      customer,
      account_id: 'A-1',
      amount: 500,
      rail: 'INTERNAL',
      device_id: 'D-1',
      geo: 'Dhaka',
      counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'Bob', first_seen: '2026-12-10' },
    });
    expect(seq9.body.decision).toBe('DECLINE');
    expect(seq9.body.reason_codes).toEqual(['MULE_ACTIVITY']);
    expect(seq9.body.actions).toEqual([{ type: 'FREEZE', account_id: 'A-1' }]);
    expect(seq9.body.balance_after).toBe(1000);

    // seq 10: CARD_TXN from frozen A-1 -> DECLINE ACCOUNT_FROZEN (no rules)
    const seq10 = await postDecide(app, {
      session_id: sid,
      seq: 10,
      type: 'CARD_TXN',
      ts: '2026-12-11T00:09:00+06:00',
      received_at: '2026-12-11T00:09:00+06:00',
      customer,
      account_id: 'A-1',
      amount: 100,
      card_id: 'CARD-1',
      merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
      entry_mode: 'POS',
    });
    expect(seq10.body.decision).toBe('DECLINE');
    expect(seq10.body.reason_codes).toEqual(['ACCOUNT_FROZEN']);
    expect(seq10.body.matched_rules).toEqual([]);
    expect(seq10.body.actions).toEqual([]);

    // seq 11: SALARY_CREDIT into frozen A-1 still credits! (1000 + 5000 = 6000)
    const seq11 = await postDecide(app, {
      session_id: sid,
      seq: 11,
      type: 'SALARY_CREDIT',
      ts: '2026-12-11T00:10:00+06:00',
      received_at: '2026-12-11T00:10:00+06:00',
      customer,
      account_id: 'A-1',
      amount: 5000,
      source: 'Employer',
    });
    expect(seq11.body.decision).toBe('APPROVE');
    expect(seq11.body.balance_after).toBe(6000);

    // seq 12: REMITTANCE_IN into A-2 (4900 + 100 = 5000)
    const seq12 = await postDecide(app, {
      session_id: sid,
      seq: 12,
      type: 'REMITTANCE_IN',
      ts: '2026-12-11T00:11:00+06:00',
      received_at: '2026-12-11T00:11:00+06:00',
      customer: { ...customer, id: 'C-201' },
      account_id: 'A-2',
      amount: 100,
      source_country: 'SG',
    });
    expect(seq12.body.balance_after).toBe(5000);

    // seq 13: INSUFFICIENT_FUNDS on A-2 (5000 < 9999)
    const seq13 = await postDecide(app, {
      session_id: sid,
      seq: 13,
      type: 'BILL_PAY',
      ts: '2026-12-11T00:12:00+06:00',
      received_at: '2026-12-11T00:12:00+06:00',
      customer: { ...customer, id: 'C-201' },
      account_id: 'A-2',
      amount: 9999,
      biller_category: 'GAS',
    });
    expect(seq13.body.decision).toBe('DECLINE');
    expect(seq13.body.reason_codes).toEqual(['INSUFFICIENT_FUNDS']);
    expect(seq13.body.balance_after).toBe(5000);

    await app.close();
  });

  it('enforces gap timeout, STALE_SEQ, PAYLOAD_MISMATCH, duplicate idempotency across RULES_UPDATE, 400 non-turn, and 422 turn rules', async () => {
    const app = makeApp(15);
    const sid = 'S-ERR-1';

    // UNKNOWN_SESSION before SESSION_START
    const noSess = await postDecide(app, {
      session_id: sid,
      seq: 2,
      type: 'SIM_SWAP',
      ts: '2026-12-10T22:35:00+06:00',
      received_at: '2026-12-10T22:35:00+06:00',
      customer,
    });
    expect(noSess.status).toBe(400);
    expect(noSess.body).toEqual({ error: 'UNKNOWN_SESSION' });

    await postDecide(app, {
      session_id: sid,
      seq: 1,
      type: 'SESSION_START',
      ts: '2026-12-10T22:30:00+06:00',
      received_at: '2026-12-10T22:30:00+06:00',
      config: {
        night_start: '2026-12-10T22:30:00+06:00',
        night_end: '2026-12-11T04:00:00+06:00',
        hold_capacity_per_hour: 5,
        gap_timeout_ms: 150,
        accounts: [{ account_id: 'A-1', customer_id: 'C-200', balance: 10000 }],
        rules: {
          version: 'R-1',
          default: { decision: 'APPROVE', reason: 'NONE' },
          rules: [],
        },
      },
    });

    // UNKNOWN_ACCOUNT on seq 2 does NOT take seq 2's turn
    const badAcc = await postDecide(app, {
      session_id: sid,
      seq: 2,
      type: 'BILL_PAY',
      ts: '2026-12-10T22:35:00+06:00',
      received_at: '2026-12-10T22:35:00+06:00',
      customer,
      account_id: 'A-MISSING',
      amount: 100,
      biller_category: 'GAS',
    });
    expect(badAcc.status).toBe(400);
    expect(badAcc.body).toEqual({ error: 'UNKNOWN_ACCOUNT' });

    // Now valid seq 2 succeeds
    const bill2 = {
      session_id: sid,
      seq: 2,
      type: 'BILL_PAY',
      ts: '2026-12-10T22:36:00+06:00',
      received_at: '2026-12-10T22:36:00+06:00',
      customer,
      account_id: 'A-1',
      amount: 500,
      biller_category: 'GAS',
    };
    const r2 = await postDecide(app, bill2);
    expect(r2.status).toBe(200);
    expect(r2.body.decision).toBe('APPROVE');
    expect(r2.body.balance_after).toBe(9500);

    // 422 COMPILATION_FAILED on seq 3 RULES_UPDATE: takes seq 3's turn, duplicate returns 422
    const badRules = {
      session_id: sid,
      seq: 3,
      type: 'RULES_UPDATE',
      ts: '2026-12-10T22:37:00+06:00',
      received_at: '2026-12-10T22:37:00+06:00',
      rules: {
        version: 'R-BAD',
        default: { decision: 'APPROVE', reason: 'NONE' },
        rules: [{ id: 'BAD', priority: 1, enabled: true, text: 'invalid unparseable text' }],
      },
    };
    const r3 = await postDecide(app, badRules);
    expect(r3.status).toBe(422);
    expect(r3.body).toEqual({ error: 'COMPILATION_FAILED' });

    const r3Dup = await postDecide(app, badRules);
    expect(r3Dup.status).toBe(422);
    expect(r3Dup.body).toEqual({ error: 'COMPILATION_FAILED' });

    // Valid RULES_UPDATE at seq 4 changes rules to DECLINE >= 100
    await postDecide(app, {
      session_id: sid,
      seq: 4,
      type: 'RULES_UPDATE',
      ts: '2026-12-10T22:38:00+06:00',
      received_at: '2026-12-10T22:38:00+06:00',
      rules: {
        version: 'R-2',
        default: { decision: 'APPROVE', reason: 'NONE' },
        rules: [
          {
            id: 'R-ALL-DECLINE',
            priority: 1,
            enabled: true,
            text: 'If the amount is 100 Taka or more, then decline it as card testing, and don\'t check any further rules.',
          },
        ],
      },
    });

    // Duplicate of seq 2 AFTER RULES_UPDATE must return original APPROVE with balance_after 9500
    const r2Dup = await postDecide(app, bill2);
    expect(r2Dup.status).toBe(200);
    expect(r2Dup.body).toEqual(r2.body);

    // PAYLOAD_MISMATCH on seq 2
    const r2Mismatch = await postDecide(app, { ...bill2, amount: 501 });
    expect(r2Mismatch.status).toBe(409);
    expect(r2Mismatch.body).toEqual({ error: 'PAYLOAD_MISMATCH' });

    // Gap timeout: skip seq 5, send seq 6 -> waits ~150ms, skips 5, executes 6
    const r6 = await postDecide(app, {
      session_id: sid,
      seq: 6,
      type: 'PASSWORD_RESET',
      ts: '2026-12-10T22:40:00+06:00',
      received_at: '2026-12-10T22:40:00+06:00',
      customer,
      device_id: 'D-1',
      method: 'SMS_OTP',
    });
    expect(r6.status).toBe(200);

    // Late seq 5 arrives -> 409 STALE_SEQ
    const late5 = await postDecide(app, {
      session_id: sid,
      seq: 5,
      type: 'DEVICE_CHANGE',
      ts: '2026-12-10T22:39:00+06:00',
      received_at: '2026-12-10T22:39:00+06:00',
      customer,
      old_device_id: 'D-1',
      new_device_id: 'D-2',
    });
    expect(late5.status).toBe(409);
    expect(late5.body).toEqual({ error: 'STALE_SEQ' });

    await app.close();
  });

  it('handles 30-request concurrent rush-hour burst without double-spending and keeps sessions isolated', async () => {
    const app = makeApp(10);

    // Start 3 sessions sharing identical account_id A-1 and customer C-200
    for (const sid of ['ISO-1', 'ISO-2', 'ISO-3']) {
      await postDecide(app, {
        session_id: sid,
        seq: 1,
        type: 'SESSION_START',
        ts: '2026-12-10T22:30:00+06:00',
        received_at: '2026-12-10T22:30:00+06:00',
        config: {
          night_start: '2026-12-10T22:30:00+06:00',
          night_end: '2026-12-11T04:00:00+06:00',
          hold_capacity_per_hour: 5,
          gap_timeout_ms: 500,
          accounts: [{ account_id: 'A-1', customer_id: 'C-200', balance: 10000 }],
          rules: {
            version: 'R-ISO',
            default: { decision: 'APPROVE', reason: 'NONE' },
            rules: [],
          },
        },
      });
    }

    // Fire 30 simultaneous 1000-Taka BILL_PAY requests on ISO-1 (opening balance 10000 -> only 10 can approve, 20 must DECLINE INSUFFICIENT_FUNDS)
    const burst = Array.from({ length: 30 }, (_, i) => {
      const seq = i + 2;
      const sec = String(i).padStart(2, '0');
      return postDecide(app, {
        session_id: 'ISO-1',
        seq,
        type: 'BILL_PAY',
        ts: `2026-12-10T22:31:${sec}+06:00`,
        received_at: `2026-12-10T22:31:${sec}+06:00`,
        customer,
        account_id: 'A-1',
        amount: 1000,
        biller_category: 'INTERNET',
      });
    });

    // Reverse arrival order to exercise concurrent OOO + rush hour simultaneously
    const results = await Promise.all(burst.reverse());
    const approved = results.filter((r) => r.body.decision === 'APPROVE');
    const declined = results.filter(
      (r) =>
        r.body.decision === 'DECLINE' &&
        Array.isArray(r.body.reason_codes) &&
        r.body.reason_codes[0] === 'INSUFFICIENT_FUNDS',
    );
    expect(approved).toHaveLength(10);
    expect(declined).toHaveLength(20);

    // ISO-2 must still have full 10000 balance (debit 1000 -> 9000)
    const iso2Check = await postDecide(app, {
      session_id: 'ISO-2',
      seq: 2,
      type: 'BILL_PAY',
      ts: '2026-12-10T22:32:00+06:00',
      received_at: '2026-12-10T22:32:00+06:00',
      customer,
      account_id: 'A-1',
      amount: 1000,
      biller_category: 'INTERNET',
    });
    expect(iso2Check.body.decision).toBe('APPROVE');
    expect(iso2Check.body.balance_after).toBe(9000);

    await app.close();
  });
});
