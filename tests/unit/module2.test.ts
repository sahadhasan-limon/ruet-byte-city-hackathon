import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { computePayloadHash } from '../../src/validation/canonicalHash.js';
import {
  ValidationError,
  isValidDateString,
  parseDhakaTimestampMs,
  validateEvent,
} from '../../src/validation/eventValidator.js';

const baseCustomer = {
  id: 'C-100',
  segment: 'SALARIED',
  age_band: '26-35',
  account_age_days: 365,
  last_active_days: 2,
  avg_monthly_out: 25000,
  home_geo: 'Dhaka',
};

const baseEnvelope = {
  session_id: 'S-1',
  seq: 2,
  ts: '2026-12-10T22:40:00+06:00',
  received_at: '2026-12-10T22:40:02+06:00',
};

function expectValidationError(payload: unknown, expectedCode: string): void {
  try {
    validateEvent(payload);
    expect.unreachable(`Expected ValidationError ${expectedCode}`);
  } catch (err) {
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).status).toBe(400);
    expect((err as ValidationError).code).toBe(expectedCode);
  }
}

describe('Module 2: Event Types, Canonical Hash & Request Validation', () => {
  it('validates all 7 events in Night_Watch_Night_0.json without errors', () => {
    const night0Path = path.resolve(
      process.cwd(),
      'reference/problem_set/Night_Watch_Night_0.json',
    );
    const night0 = JSON.parse(readFileSync(night0Path, 'utf8')) as {
      deliveries: Array<{ event: unknown }>;
    };

    for (const delivery of night0.deliveries) {
      expect(() => validateEvent(delivery.event)).not.toThrow();
    }
  });

  it('validates all 15 event types with valid payloads', () => {
    const validPayloads: unknown[] = [
      {
        ...baseEnvelope,
        seq: 1,
        type: 'SESSION_START',
        config: {
          night_start: '2026-12-10T22:30:00+06:00',
          night_end: '2026-12-11T04:00:00+06:00',
          hold_capacity_per_hour: 5,
          gap_timeout_ms: 1500,
          accounts: [{ account_id: 'A-100', customer_id: 'C-100', balance: 0 }],
          rules: { version: 'R-1', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
        },
      },
      { ...baseEnvelope, type: 'SESSION_END' },
      {
        ...baseEnvelope,
        type: 'RULES_UPDATE',
        rules: {
          version: 'R-2',
          default: { decision: 'APPROVE', reason: 'NONE' },
          rules: [{ id: 'R1', priority: 10, enabled: true, text: 'Some rule text' }],
        },
      },
      {
        ...baseEnvelope,
        type: 'LOGIN',
        customer: baseCustomer,
        device_id: 'D-1',
        geo: 'Dhaka',
        success: true,
      },
      {
        ...baseEnvelope,
        type: 'DEVICE_CHANGE',
        customer: baseCustomer,
        old_device_id: 'D-1',
        new_device_id: 'D-2',
      },
      { ...baseEnvelope, type: 'SIM_SWAP', customer: baseCustomer },
      {
        ...baseEnvelope,
        type: 'PASSWORD_RESET',
        customer: baseCustomer,
        device_id: 'D-1',
        method: 'SMS_OTP',
      },
      {
        ...baseEnvelope,
        type: 'BENEFICIARY_ADD',
        customer: baseCustomer,
        beneficiary: { account_id: 'X-1', bank: 'Bank', name: 'Payee' },
      },
      {
        ...baseEnvelope,
        type: 'TRANSFER',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 5000,
        rail: 'NPSB',
        device_id: 'D-1',
        geo: 'Dhaka',
        counterparty: { account_id: 'X-1', bank: 'Bank', name: 'Payee', first_seen: null },
        extra_ignored_field: 123,
      },
      {
        ...baseEnvelope,
        type: 'MFS_CASHOUT',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 1000,
        agent_id: 'AG-1',
        geo: 'Dhaka',
        memo: null,
      },
      {
        ...baseEnvelope,
        type: 'CARD_TXN',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 200,
        card_id: 'CARD-1',
        merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
        entry_mode: 'POS',
      },
      {
        ...baseEnvelope,
        type: 'BILL_PAY',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 1500,
        biller_category: 'ELECTRICITY',
      },
      {
        ...baseEnvelope,
        type: 'SALARY_CREDIT',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 50000,
        source: 'ACME Corp',
      },
      {
        ...baseEnvelope,
        type: 'REMITTANCE_IN',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 20000,
        source_country: 'MY',
      },
      {
        ...baseEnvelope,
        type: 'ANALYST_VERDICT',
        ref_seq: 10,
        verdict: 'FRAUD',
      },
    ];

    expect(validPayloads).toHaveLength(15);
    for (const payload of validPayloads) {
      expect(() => validateEvent(payload)).not.toThrow();
    }
  });

  it('rejects non-object bodies with MALFORMED_JSON and unknown types with UNKNOWN_TYPE', () => {
    expectValidationError(null, 'MALFORMED_JSON');
    expectValidationError([], 'MALFORMED_JSON');
    expectValidationError('hello', 'MALFORMED_JSON');
    expectValidationError({ ...baseEnvelope, type: 'WIRE_TRANSFER' }, 'UNKNOWN_TYPE');
  });

  it('returns MISSING_FIELD when required fields are absent or null', () => {
    expectValidationError({ seq: 2, type: 'SIM_SWAP' }, 'MISSING_FIELD');
    expectValidationError(
      { ...baseEnvelope, type: 'SIM_SWAP', customer: null },
      'MISSING_FIELD',
    );
    expectValidationError(
      {
        ...baseEnvelope,
        type: 'TRANSFER',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 100,
        rail: 'NPSB',
        device_id: 'D-1',
        geo: 'Dhaka',
        // missing counterparty.first_seen key entirely
        counterparty: { account_id: 'X-1', bank: 'Bank', name: 'Payee' },
      },
      'MISSING_FIELD',
    );
  });

  it('returns INVALID_FIELD for bad types, enums, amounts, and timestamps', () => {
    expectValidationError(
      { ...baseEnvelope, type: 'SIM_SWAP', customer: baseCustomer, seq: 0 },
      'INVALID_FIELD',
    );
    expectValidationError(
      {
        ...baseEnvelope,
        type: 'BILL_PAY',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 0,
        biller_category: 'GAS',
      },
      'INVALID_FIELD',
    );
    expectValidationError(
      {
        ...baseEnvelope,
        type: 'BILL_PAY',
        customer: baseCustomer,
        account_id: 'A-100',
        amount: 10.5,
        biller_category: 'GAS',
      },
      'INVALID_FIELD',
    );
    expectValidationError(
      {
        ...baseEnvelope,
        type: 'SIM_SWAP',
        customer: baseCustomer,
        received_at: '2026-12-10T22:39:59+06:00',
      },
      'INVALID_FIELD',
    );
    expectValidationError(
      {
        ...baseEnvelope,
        type: 'ANALYST_VERDICT',
        ref_seq: 2,
        verdict: 'UNKNOWN',
      },
      'INVALID_FIELD',
    );
    expect(parseDhakaTimestampMs('2026-02-30T10:00:00+06:00')).toBeNull();
    expect(parseDhakaTimestampMs('2026-12-10T22:40:00Z')).toBeNull();
    expect(isValidDateString('2026-02-29')).toBe(false);
    expect(isValidDateString('2024-02-29')).toBe(true);
  });

  it('produces identical payload hashes regardless of JSON key ordering', () => {
    const a = { b: 1, a: { y: true, x: [1, 2] } };
    const b = { a: { x: [1, 2], y: true }, b: 1 };
    const c = { a: { x: [2, 1], y: true }, b: 1 };

    expect(computePayloadHash(a)).toBe(computePayloadHash(b));
    expect(computePayloadHash(a)).not.toBe(computePayloadHash(c));
  });

  it('POST /decide rejects malformed JSON, missing fields, invalid fields, and unknown types over HTTP', async () => {
    const app = buildApp({
      db: { query: async () => ({ rows: [] }) },
      processor: {
        process: async () => ({
          status: 200,
          body: { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] },
        }),
      },
      logger: false,
    });

    const badJson = await app.inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'application/json' },
      payload: '{"session_id":',
    });
    expect(badJson.statusCode).toBe(400);
    expect(badJson.json()).toEqual({ error: 'MALFORMED_JSON' });

    const arrayJson = await app.inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'application/json' },
      payload: '[]',
    });
    expect(arrayJson.statusCode).toBe(400);
    expect(arrayJson.json()).toEqual({ error: 'MALFORMED_JSON' });

    const missing = await app.inject({
      method: 'POST',
      url: '/decide',
      payload: { session_id: 'S-1', seq: 2, type: 'SESSION_END' },
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toEqual({ error: 'MISSING_FIELD' });

    const unknown = await app.inject({
      method: 'POST',
      url: '/decide',
      payload: { ...baseEnvelope, type: 'FAKE_TYPE' },
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toEqual({ error: 'UNKNOWN_TYPE' });

    const validEnd = await app.inject({
      method: 'POST',
      url: '/decide',
      payload: { ...baseEnvelope, type: 'SESSION_END' },
    });
    expect(validEnd.statusCode).toBe(200);
    expect(validEnd.json()).toEqual({
      decision: 'ACK',
      reason_codes: ['NONE'],
      matched_rules: [],
      actions: [],
    });

    await app.close();
  });
});
