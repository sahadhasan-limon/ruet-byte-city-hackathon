import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CompilationError } from '../../src/compiler/outcomeParser.js';
import {
  collectEnabledFactKeywords,
  compileRuleset,
  compileSingleRule,
} from '../../src/compiler/ruleCompiler.js';
import type { RulesetInput } from '../../src/types/events.js';

describe('Module 3: Deterministic Rule Compiler', () => {
  it('compiles Night 0 R-1 and R-2 rulesets to the exact ASTs in Rule Language §1.7', () => {
    const night0Path = path.resolve(
      process.cwd(),
      'reference/problem_set/Night_Watch_Night_0.json',
    );
    const night0 = JSON.parse(readFileSync(night0Path, 'utf8')) as {
      deliveries: Array<{
        event: {
          type: string;
          config?: { rules: RulesetInput };
          rules?: RulesetInput;
        };
      }>;
    };

    const r1Input = night0.deliveries[0]!.event.config!.rules;
    const r2Input = night0.deliveries[4]!.event.rules!;

    const r1Compiled = compileRuleset(r1Input);
    expect(r1Compiled.version).toBe('R-1');
    expect(r1Compiled.rules).toEqual([
      {
        id: 'R-ATO-02',
        priority: 10,
        enabled: true,
        when: {
          all: [
            { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
            { fact: 'counterparty.is_new', op: 'eq', value: true },
            {
              any: [
                { fact: 'event.amount', op: 'gte', value: 50000 },
                { fact: 'f.out_count_10m', op: 'gte', value: 1 },
              ],
            },
          ],
        },
        then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
        stop: true,
      },
    ]);

    const r2Compiled = compileRuleset(r2Input);
    expect(r2Compiled.version).toBe('R-2');
    expect(r2Compiled.rules).toEqual([
      {
        id: 'R-ATO-02',
        priority: 10,
        enabled: true,
        when: {
          all: [
            { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
            { fact: 'counterparty.is_new', op: 'eq', value: true },
            {
              any: [
                { fact: 'event.amount', op: 'gte', value: 50000 },
                { fact: 'f.out_count_10m', op: 'gte', value: 1 },
              ],
            },
          ],
        },
        then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
        stop: true,
      },
      {
        id: 'R-ATO-03',
        priority: 20,
        enabled: true,
        when: {
          all: [
            { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
            { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
          ],
        },
        then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
        stop: false,
      },
    ]);

    expect(collectEnabledFactKeywords(r2Compiled).sort()).toEqual([
      'counterparty.is_new',
      'f.failed_logins_45m',
      'f.mins_since_sim_swap',
      'f.out_count_10m',
    ]);
  });

  it('sorts rules by priority ascending and ties by id code-point order', () => {
    const compiled = compileRuleset({
      version: 'V-SORT',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        {
          id: 'R-B',
          priority: 10,
          enabled: true,
          text: 'If the amount is more than 100 Taka, then hold it for the analysts as card testing, and keep checking the rest.',
        },
        {
          id: 'R-1',
          priority: 5,
          enabled: false,
          text: 'If the amount is more than 100 Taka, then approve it with no fraud reason, and keep checking the rest.',
        },
        {
          id: 'R-A',
          priority: 10,
          enabled: true,
          text: 'If the amount is more than 100 Taka, then decline it as mule activity, and don\'t check any further rules.',
        },
      ],
    });

    expect(compiled.rules.map((r) => r.id)).toEqual(['R-1', 'R-A', 'R-B']);
  });

  it('compiles all operators, typed mismatches, empty lists/groups, Bangla quoted literals, and nested not/all/any', () => {
    const memoRule = compileSingleRule({
      id: 'R-SCAM',
      priority: 10,
      enabled: true,
      text: 'If both the customer is elderly and it is not the case that the memo is missing or null, and the memo contains any of these, ignoring case: "জরুরি", "Cash", "invest bonus", then hold it for the analysts as a social engineering scam, and keep checking the rest.',
    });

    expect(memoRule.when).toEqual({
      all: [
        {
          all: [
            { fact: 'event.customer.segment', op: 'eq', value: 'ELDERLY' },
            { not: { fact: 'event.memo', op: 'is_missing', value: null } },
          ],
        },
        {
          fact: 'event.memo',
          op: 'contains_any',
          value: ['জরুরি', 'Cash', 'invest bonus'],
        },
      ],
    });
    expect(memoRule.then).toEqual({
      decision: 'HOLD',
      reason: 'SOCIAL_ENGINEERING_SCAM',
      freeze: false,
    });
    expect(memoRule.stop).toBe(false);

    const mismatchRule = compileSingleRule({
      id: 'R-TYPE',
      priority: 20,
      enabled: true,
      text: 'If whether the payee is new equals the number 1, then decline it as mule activity, and don\'t check any further rules.',
    });
    expect(mismatchRule.when).toEqual({
      fact: 'counterparty.is_new',
      op: 'eq',
      value: 1,
    });

    const innerIsRule = compileSingleRule({
      id: 'R-INNER-IS',
      priority: 25,
      enabled: true,
      text: 'If both whether geo is home is false and the number of earlier card payments of the same card whose amount is at most 100 in the 10 minutes before this event is 3 or more, then hold it for the analysts as card testing, and keep checking the rest.',
    });
    expect(innerIsRule.when).toEqual({
      all: [
        { fact: 'txn.geo_is_home', op: 'eq', value: false },
        { fact: 'f.small_card_10m', op: 'gte', value: 3 },
      ],
    });

    const listRule = compileSingleRule({
      id: 'R-LIST',
      priority: 30,
      enabled: true,
      text: 'Decline it as card testing when all of these: the merchant\'s country is none of these: "BD", the transfer rail is one of "RTGS", "NPSB" or "BEFTN", and the amount is more than 5000000000 Taka. Once that matches, don\'t check any further rules.',
    });
    expect(listRule.when).toEqual({
      all: [
        { fact: 'event.merchant.country', op: 'not_in', value: ['BD'] },
        { fact: 'event.rail', op: 'in', value: ['RTGS', 'NPSB', 'BEFTN'] },
        { fact: 'event.amount', op: 'gt', value: 5000000000 },
      ],
    });
    expect(listRule.stop).toBe(true);

    const emptyRule = compileSingleRule({
      id: 'R-EMPTY',
      priority: 40,
      enabled: true,
      text: 'If either all of an empty list of conditions are met, which is always true or the merchant\'s country is one of an empty list of values, which is never true, then approve it with no fraud reason, and keep checking the rest.',
    });
    expect(emptyRule.when).toEqual({
      any: [
        { all: [] },
        { fact: 'event.merchant.country', op: 'in', value: [] },
      ],
    });
  });

  it('disambiguates inclusive vs exclusive features and maps unknown concepts to non-table missing facts', () => {
    const inclusiveRule = compileSingleRule({
      id: 'R-MULE',
      priority: 10,
      enabled: true,
      text: 'If the number of different accounts sending transfers to the same payee in the 60 minutes before this event (the current event also counts) is 4 or more, then decline it as mule activity, and don\'t check any further rules.',
    });
    expect(inclusiveRule.when).toEqual({
      fact: 'f.senders_to_cp_60m',
      op: 'gte',
      value: 4,
    });

    const exclusiveRule = compileSingleRule({
      id: 'R-MULE-EX',
      priority: 11,
      enabled: true,
      text: 'If the number of different accounts sending transfers to the same payee in the 60 minutes before this event (the current event does not count) is 4 or more, then decline it as mule activity, and don\'t check any further rules.',
    });
    expect(exclusiveRule.when).toEqual({
      fact: 'f.payers_60m',
      op: 'gte',
      value: 4,
    });

    const unknownWindowRule = compileSingleRule({
      id: 'R-UNK',
      priority: 50,
      enabled: true,
      text: 'If the number of failed logins of the same customer in the 12 minutes before this event is 3 or more, then hold it for the analysts as dormant reactivation, and keep checking the rest.',
    });
    expect((unknownWindowRule.when as { fact: string }).fact).toMatch(/^__unknown__\./);
    expect(collectEnabledFactKeywords({
      version: 'V-UNK',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [unknownWindowRule],
    })).toEqual([]);
  });

  it('throws CompilationError (422) on invalid outcome, missing stop flag, or freeze on non-DECLINE', () => {
    expect(() =>
      compileSingleRule({
        id: 'BAD-1',
        priority: 1,
        enabled: true,
        text: 'If the amount is 100 or more, then freeze the account and hold it for the analysts as card testing, and keep checking the rest.',
      }),
    ).toThrow(CompilationError);

    expect(() =>
      compileSingleRule({
        id: 'BAD-2',
        priority: 1,
        enabled: true,
        text: 'If the amount is 100 or more, then block it as card testing.',
      }),
    ).toThrow(CompilationError);

    expect(() =>
      compileSingleRule({
        id: 'BAD-3',
        priority: 1,
        enabled: true,
        text: 'If the amount is 100 or more, then decline it as card testing.',
      }),
    ).toThrow(CompilationError);

    expect(() =>
      compileSingleRule({
        id: 'BAD-4',
        priority: 1,
        enabled: true,
        text: 'If the memo is "unclosed quote, then decline it as card testing, and keep checking the rest.',
      }),
    ).toThrow(CompilationError);
  });

  it('compiles all remaining built-in facts, parameterized windows, negative numbers, and string type mismatches', () => {
    const rule = compileSingleRule({
      id: 'R-ALL-1',
      priority: 5,
      enabled: true,
      text: 'Hold it for the analysts as dormant reactivation when all of these: the available balance is less than 1000 Taka, the hour in Dhaka is at least 1, the percentage of the customer\'s average monthly outgoing is 200 or more, how many days ago in Dhaka the customer first paid this payee is something other than -5, and the amount is equal to the string "7000". Keep checking the rest.',
    });

    expect(rule.when).toEqual({
      all: [
        { fact: 'account.balance', op: 'lt', value: 1000 },
        { fact: 'txn.hour', op: 'gte', value: 1 },
        { fact: 'txn.amount_pct_of_monthly_avg', op: 'gte', value: 200 },
        { fact: 'counterparty.first_seen_days', op: 'neq', value: -5 },
        { fact: 'event.amount', op: 'eq', value: '7000' },
      ],
    });
    expect(rule.then).toEqual({
      decision: 'HOLD',
      reason: 'DORMANT_REACTIVATION',
      freeze: false,
    });
    expect(rule.stop).toBe(false);

    const incSumRule = compileSingleRule({
      id: 'R-SUM-INC',
      priority: 6,
      enabled: true,
      text: 'If both the sum of the amount over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 30 minutes before this event (the current event also counts) is 40000 or more and the sum of the amount over earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of the same account in the 30 minutes before this event (the current event does not count) is less than 40000, then decline it as mule activity, and don\'t check any further rules.',
    });

    expect(incSumRule.when).toEqual({
      all: [
        { fact: 'f.out_sum_30m_inc', op: 'gte', value: 40000 },
        { fact: 'f.out_sum_30m', op: 'lt', value: 40000 },
      ],
    });
  });
});
