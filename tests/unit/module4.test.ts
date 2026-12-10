import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileRuleset } from '../../src/compiler/ruleCompiler.js';
import { evaluateCondition, evaluateRuleset } from '../../src/engine/ruleEvaluator.js';
import { computeFactsForRuleset } from '../../src/features/featureEngine.js';
import { FEATURE_SPEC_MAP } from '../../src/features/featureRegistry.js';
import type { NightWatchEvent, RulesetInput } from '../../src/types/events.js';

const customer = {
  id: 'C-1',
  segment: 'ELDERLY' as const,
  age_band: '60+' as const,
  account_age_days: 500,
  last_active_days: 30,
  avg_monthly_out: 10000,
  home_geo: 'Dhaka',
};

function makeTransfer(overrides: Partial<Extract<NightWatchEvent, { type: 'TRANSFER' }>> = {}): Extract<NightWatchEvent, { type: 'TRANSFER' }> {
  return {
    session_id: 'S-T',
    seq: 10,
    type: 'TRANSFER',
    ts: '2026-12-10T23:30:00+06:00',
    received_at: '2026-12-10T23:30:01+06:00',
    customer,
    account_id: 'A-1',
    amount: 5000,
    rail: 'NPSB',
    device_id: 'D-1',
    geo: 'Dhaka',
    counterparty: {
      account_id: 'X-1',
      bank: 'City Bank',
      name: 'Trader',
      first_seen: null,
    },
    memo: null,
    ...overrides,
  };
}

describe('Module 4: Rule Evaluator & Feature Engine', () => {
  it('registers all 49 concrete f.* features from the official Keyword Table', () => {
    expect(FEATURE_SPEC_MAP.size).toBe(49);
  });

  it('enforces strict JSON types, missing/null behavior for neq/not_in, and NFC contains_any', () => {
    const ev = makeTransfer({ memo: 'Cafe\u0301 জরুরি Cash' });

    // Strict type: true !== 1
    expect(
      evaluateCondition({ fact: 'counterparty.is_new', op: 'eq', value: 1 }, ev, {
        'counterparty.is_new': true,
      }),
    ).toBe(false);

    // neq with missing fact is false; wrapping not turns it to true
    expect(
      evaluateCondition({ fact: 'event.merchant.country', op: 'neq', value: 'BD' }, ev, {}),
    ).toBe(false);
    expect(
      evaluateCondition(
        { not: { fact: 'event.merchant.country', op: 'neq', value: 'BD' } },
        ev,
        {},
      ),
    ).toBe(true);

    // not_in with missing fact is false
    expect(
      evaluateCondition({ fact: 'event.merchant.country', op: 'not_in', value: ['BD'] }, ev, {}),
    ).toBe(false);

    // not_in with present fact and empty array is true
    expect(
      evaluateCondition({ fact: 'event.rail', op: 'not_in', value: [] }, ev, {}),
    ).toBe(true);

    // NFC normalization + lowercasing for contains_any
    expect(
      evaluateCondition(
        { fact: 'event.memo', op: 'contains_any', value: ['caf\u00e9', 'missing'] },
        ev,
        {},
      ),
    ).toBe(true);

    // Empty string in contains_any matches any present string, fails on null
    expect(
      evaluateCondition({ fact: 'event.memo', op: 'contains_any', value: [''] }, ev, {}),
    ).toBe(true);
    expect(
      evaluateCondition(
        { fact: 'event.memo', op: 'contains_any', value: [''] },
        makeTransfer({ memo: null }),
        {},
      ),
    ).toBe(false);

    // >32-bit whole numbers
    expect(
      evaluateCondition(
        { fact: 'event.amount', op: 'gt', value: 5000000000 },
        makeTransfer({ amount: 6000000000 }),
        {},
      ),
    ).toBe(true);
  });

  it('computes all 8 built-in facts accurately including Dhaka calendar days and zero avg_monthly_out', () => {
    const ruleset = compileRuleset({
      version: 'V-BUILTIN',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-B1',
          priority: 1,
          enabled: true,
          text: 'If all of these: the available balance is 1000 or more, the hour in Dhaka is 23, whether the geo is home is false, the percentage of average monthly outgoing is 500 or more, whether the payee is new is false, how many days ago in Dhaka the customer first paid this payee is 10, the bank\'s analysts have confirmed this payee as a fraudster, and this payee was added as a beneficiary 15 minutes ago or less, then decline it as account takeover, and don\'t check any further rules.',
        },
        {
          id: 'R-DISABLED',
          priority: 2,
          enabled: false,
          text: 'If the number of earlier card payments of the same card in the 5 minutes before this event is 1 or more, then hold it for the analysts as card testing, and keep checking the rest.',
        },
      ],
    });

    const history: NightWatchEvent[] = [
      {
        session_id: 'S-T',
        seq: 2,
        type: 'BENEFICIARY_ADD',
        ts: '2026-12-10T23:14:30+06:00',
        received_at: '2026-12-10T23:14:31+06:00',
        customer,
        beneficiary: { account_id: 'X-1', bank: 'City Bank', name: 'Trader' },
      },
    ];

    const ev = makeTransfer({
      seq: 3,
      ts: '2026-12-10T23:30:00+06:00',
      geo: 'Chattogram',
      amount: 50,
      customer: { ...customer, avg_monthly_out: 0 },
      counterparty: {
        account_id: 'X-1',
        bank: 'City Bank',
        name: 'Trader',
        first_seen: '2026-11-30',
      },
    });

    const facts = computeFactsForRuleset(ruleset, ev, {
      availableBalanceBefore: 25000,
      confirmedFraudPayees: new Set(['X-1']),
      history,
    });

    expect(facts).toEqual({
      'account.balance': 25000,
      'txn.hour': 23,
      'txn.geo_is_home': false,
      'txn.amount_pct_of_monthly_avg': 5000, // floor(50 * 100 / max(1, 0))
      'counterparty.is_new': false,
      'counterparty.first_seen_days': 10,
      'counterparty.confirmed_fraud': true,
      'counterparty.mins_since_beneficiary_add': 15, // floor(15.5 mins)
    });
    // Disabled rule's feature f.card_cnt_5m must NOT appear
    expect('f.card_cnt_5m' in facts).toBe(false);

    const evalRes = evaluateRuleset(ruleset, ev, facts);
    expect(evalRes.decision).toBe('DECLINE');
    expect(evalRes.matchedRules).toEqual(['R-B1']);
    expect(evalRes.reasonCodes).toEqual(['ACCOUNT_TAKEOVER']);
  });

  it('computes inclusive vs exclusive windows, boundary endpoints [t-W, t], missing keys, and latest memo rules', () => {
    const ruleset = compileRuleset({
      version: 'V-FEAT',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-F1',
          priority: 1,
          enabled: true,
          text: 'If all of these: the sum of the amount over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 30 minutes before this event (the current event also counts) is 5000 or more, the sum of the amount over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 30 minutes before this event (the current event does not count) is 1000 or more, the number of earlier card payments of the same card in the 5 minutes before this event is 1 or more, and the memo of the latest earlier transfer of the same account is missing or null, then hold it for the analysts as mule activity, and keep checking the rest.',
        },
      ],
    });

    const history: NightWatchEvent[] = [
      // Exactly 30m before 23:30:00 -> 23:00:00 (must be INCLUDED in [t-30m, t])
      makeTransfer({
        seq: 2,
        ts: '2026-12-10T23:00:00+06:00',
        amount: 2000,
        memo: 'older memo',
      }),
      // Latest transfer has memo: null -> f.last_memo must be null
      makeTransfer({
        seq: 3,
        ts: '2026-12-10T23:10:00+06:00',
        amount: 1000,
        memo: null,
      }),
    ];

    const current = makeTransfer({
      seq: 4,
      ts: '2026-12-10T23:30:00+06:00',
      amount: 3000,
    });

    const facts = computeFactsForRuleset(ruleset, current, {
      availableBalanceBefore: 10000,
      confirmedFraudPayees: new Set(),
      history,
    });

    expect(facts['f.out_sum_30m_inc']).toBe(6000);
    expect(facts['f.out_sum_30m']).toBe(3000);
    // TRANSFER has no card_id -> f.card_cnt_5m must be null, NOT 0
    expect(facts['f.card_cnt_5m']).toBeNull();
    expect(facts['f.last_memo']).toBeNull();
  });

  it('produces exact Night 0 seq 6 facts, matched_rules, reason_codes, and decision without hardcoding', () => {
    const night0Path = path.resolve(
      process.cwd(),
      'reference/problem_set/Night_Watch_Night_0.json',
    );
    const night0 = JSON.parse(readFileSync(night0Path, 'utf8')) as {
      deliveries: Array<{
        event: NightWatchEvent;
        body: {
          decision: string;
          reason_codes: string[];
          matched_rules: string[];
          actions: unknown[];
          facts?: Record<string, unknown>;
        };
      }>;
    };

    const r2Input = (night0.deliveries[4]!.event as { rules: RulesetInput }).rules;
    const compiledR2 = compileRuleset(r2Input);

    // History in seq order before seq 6: seq 1..5
    const history = night0.deliveries.slice(0, 5).map((d) => d.event);
    const seq6Event = night0.deliveries[5]!.event;
    const expectedBody = night0.deliveries[5]!.body;

    const facts = computeFactsForRuleset(compiledR2, seq6Event, {
      availableBalanceBefore: 80000,
      confirmedFraudPayees: new Set(),
      history,
    });
    const evalRes = evaluateRuleset(compiledR2, seq6Event, facts);

    expect(facts).toEqual(expectedBody.facts);
    expect(evalRes.decision).toBe(expectedBody.decision);
    expect(evalRes.reasonCodes).toEqual(expectedBody.reason_codes);
    expect(evalRes.matchedRules).toEqual(expectedBody.matched_rules);
    expect(evalRes.actions).toEqual(expectedBody.actions);
  });
});
