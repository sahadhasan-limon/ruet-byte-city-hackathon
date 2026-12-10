import {
  AGE_BANDS,
  CUSTOMER_SEGMENTS,
  ENTRY_MODES,
  EVENT_TYPES,
  TRANSFER_RAILS,
  VERDICTS,
  type CustomerBlock,
  type EventType,
  type NightWatchEvent,
  type RulesetInput,
  type SessionConfig,
} from '../types/events.js';
import type { ErrorCode } from '../types/responses.js';

export class ValidationError extends Error {
  readonly status: 400;
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.code = code;
  }
}

const EVENT_TYPE_SET = new Set<string>(EVENT_TYPES);
const SEGMENT_SET = new Set<string>(CUSTOMER_SEGMENTS);
const AGE_BAND_SET = new Set<string>(AGE_BANDS);
const RAIL_SET = new Set<string>(TRANSFER_RAILS);
const ENTRY_MODE_SET = new Set<string>(ENTRY_MODES);
const VERDICT_SET = new Set<string>(VERDICTS);
const RULE_DECISION_SET = new Set<string>(['APPROVE', 'HOLD', 'DECLINE']);
const FRAUD_REASON_SET = new Set<string>([
  'ACCOUNT_TAKEOVER',
  'MULE_ACTIVITY',
  'SOCIAL_ENGINEERING_SCAM',
  'CARD_TESTING',
  'DORMANT_REACTIVATION',
  'NONE',
]);

const DHAKA_TS_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidCalendarParts(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day &&
    d.getUTCHours() === hour &&
    d.getUTCMinutes() === minute &&
    d.getUTCSeconds() === second
  );
}

/**
 * Parses a strict YYYY-MM-DDTHH:MM:SS+06:00 timestamp and returns UTC epoch ms, or null if invalid.
 */
export function parseDhakaTimestampMs(value: string): number | null {
  const match = DHAKA_TS_REGEX.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (!isValidCalendarParts(year, month, day, hour, minute, second)) {
    return null;
  }
  // +06:00 means UTC time is 6 hours earlier than the wall-clock parts.
  return Date.UTC(year, month - 1, day, hour - 6, minute, second);
}

export function isValidDateString(value: string): boolean {
  const match = DATE_REGEX.exec(value);
  if (!match) return false;
  return isValidCalendarParts(Number(match[1]), Number(match[2]), Number(match[3]));
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
}

function requirePresent(obj: Record<string, unknown>, field: string, label = field): unknown {
  if (!hasOwn(obj, field) || obj[field] === null) {
    throw new ValidationError('MISSING_FIELD', `Missing required field: ${label}`);
  }
  return obj[field];
}

function requireString(obj: Record<string, unknown>, field: string, label = field): string {
  const val = requirePresent(obj, field, label);
  if (typeof val !== 'string') {
    throw new ValidationError('INVALID_FIELD', `Field ${label} must be a string`);
  }
  return val;
}

function requireNonEmptyString(obj: Record<string, unknown>, field: string, label = field): string {
  const val = requireString(obj, field, label);
  if (val.length === 0) {
    throw new ValidationError('INVALID_FIELD', `Field ${label} must not be empty`);
  }
  return val;
}

function requireInteger(
  obj: Record<string, unknown>,
  field: string,
  minValue: number,
  label = field,
): number {
  const val = requirePresent(obj, field, label);
  if (typeof val !== 'number' || !Number.isInteger(val) || val < minValue) {
    throw new ValidationError(
      'INVALID_FIELD',
      `Field ${label} must be an integer >= ${minValue}`,
    );
  }
  return val;
}

function requireBoolean(obj: Record<string, unknown>, field: string, label = field): boolean {
  const val = requirePresent(obj, field, label);
  if (typeof val !== 'boolean') {
    throw new ValidationError('INVALID_FIELD', `Field ${label} must be a boolean`);
  }
  return val;
}

function requireTimestamp(obj: Record<string, unknown>, field: string, label = field): number {
  const val = requireString(obj, field, label);
  const ms = parseDhakaTimestampMs(val);
  if (ms === null) {
    throw new ValidationError(
      'INVALID_FIELD',
      `Field ${label} must be a valid YYYY-MM-DDTHH:MM:SS+06:00 timestamp`,
    );
  }
  return ms;
}

function requireEnum(
  obj: Record<string, unknown>,
  field: string,
  allowed: Set<string>,
  label = field,
): string {
  const val = requireString(obj, field, label);
  if (!allowed.has(val)) {
    throw new ValidationError('INVALID_FIELD', `Field ${label} has invalid enum value`);
  }
  return val;
}

function requireObject(
  obj: Record<string, unknown>,
  field: string,
  label = field,
): Record<string, unknown> {
  const val = requirePresent(obj, field, label);
  if (!isPlainObject(val)) {
    throw new ValidationError('INVALID_FIELD', `Field ${label} must be a JSON object`);
  }
  return val;
}

function validateOptionalMemo(obj: Record<string, unknown>): void {
  if (!hasOwn(obj, 'memo') || obj.memo === null) return;
  if (typeof obj.memo !== 'string') {
    throw new ValidationError('INVALID_FIELD', 'Field memo must be a string or null');
  }
}

function validateCustomer(obj: Record<string, unknown>): CustomerBlock {
  const customer = requireObject(obj, 'customer');
  const id = requireNonEmptyString(customer, 'id', 'customer.id');
  const segment = requireEnum(
    customer,
    'segment',
    SEGMENT_SET,
    'customer.segment',
  ) as CustomerBlock['segment'];
  const ageBand = requireEnum(
    customer,
    'age_band',
    AGE_BAND_SET,
    'customer.age_band',
  ) as CustomerBlock['age_band'];
  const accountAgeDays = requireInteger(customer, 'account_age_days', 0, 'customer.account_age_days');
  const lastActiveDays = requireInteger(customer, 'last_active_days', 0, 'customer.last_active_days');
  const avgMonthlyOut = requireInteger(customer, 'avg_monthly_out', 0, 'customer.avg_monthly_out');
  const homeGeo = requireString(customer, 'home_geo', 'customer.home_geo');

  return {
    id,
    segment,
    age_band: ageBand,
    account_age_days: accountAgeDays,
    last_active_days: lastActiveDays,
    avg_monthly_out: avgMonthlyOut,
    home_geo: homeGeo,
  };
}

function validateRuleset(obj: Record<string, unknown>, field = 'rules'): RulesetInput {
  const ruleset = requireObject(obj, field);
  const version = requireString(ruleset, 'version', `${field}.version`);
  const defaultObj = requireObject(ruleset, 'default', `${field}.default`);
  const defaultDecision = requireEnum(
    defaultObj,
    'decision',
    RULE_DECISION_SET,
    `${field}.default.decision`,
  ) as RulesetInput['default']['decision'];
  const defaultReason = requireEnum(
    defaultObj,
    'reason',
    FRAUD_REASON_SET,
    `${field}.default.reason`,
  ) as RulesetInput['default']['reason'];

  const rawRules = requirePresent(ruleset, 'rules', `${field}.rules`);
  if (!Array.isArray(rawRules)) {
    throw new ValidationError('INVALID_FIELD', `Field ${field}.rules must be an array`);
  }

  const rules = rawRules.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new ValidationError('INVALID_FIELD', `Rule at ${field}.rules[${idx}] must be an object`);
    }
    const id = requireNonEmptyString(item, 'id', `${field}.rules[${idx}].id`);
    const priorityVal = requirePresent(item, 'priority', `${field}.rules[${idx}].priority`);
    if (typeof priorityVal !== 'number' || !Number.isInteger(priorityVal)) {
      throw new ValidationError('INVALID_FIELD', `Rule priority must be an integer`);
    }
    const enabled = requireBoolean(item, 'enabled', `${field}.rules[${idx}].enabled`);
    const text = requireString(item, 'text', `${field}.rules[${idx}].text`);
    return { id, priority: priorityVal, enabled, text };
  });

  return {
    version,
    default: { decision: defaultDecision, reason: defaultReason },
    rules,
  };
}

function validateSessionConfig(obj: Record<string, unknown>): SessionConfig {
  const config = requireObject(obj, 'config');
  const nightStartMs = requireTimestamp(config, 'night_start', 'config.night_start');
  const nightEndMs = requireTimestamp(config, 'night_end', 'config.night_end');
  if (nightEndMs < nightStartMs) {
    throw new ValidationError('INVALID_FIELD', 'config.night_end must not precede config.night_start');
  }
  const holdCapacity = requireInteger(
    config,
    'hold_capacity_per_hour',
    0,
    'config.hold_capacity_per_hour',
  );
  const gapTimeoutMs = requireInteger(config, 'gap_timeout_ms', 0, 'config.gap_timeout_ms');

  const rawAccounts = requirePresent(config, 'accounts', 'config.accounts');
  if (!Array.isArray(rawAccounts)) {
    throw new ValidationError('INVALID_FIELD', 'config.accounts must be an array');
  }
  const accounts = rawAccounts.map((acc, idx) => {
    if (!isPlainObject(acc)) {
      throw new ValidationError('INVALID_FIELD', `config.accounts[${idx}] must be an object`);
    }
    const accountId = requireNonEmptyString(acc, 'account_id', `config.accounts[${idx}].account_id`);
    const customerId = requireNonEmptyString(acc, 'customer_id', `config.accounts[${idx}].customer_id`);
    const balance = requireInteger(acc, 'balance', 0, `config.accounts[${idx}].balance`);
    return { account_id: accountId, customer_id: customerId, balance };
  });

  const rules = validateRuleset(config, 'rules');

  return {
    night_start: config.night_start as string,
    night_end: config.night_end as string,
    hold_capacity_per_hour: holdCapacity,
    gap_timeout_ms: gapTimeoutMs,
    accounts,
    rules,
  };
}

/**
 * Validates an incoming parsed JSON request body against the exact Night Watch API contract.
 * Throws ValidationError (HTTP 400 with official error code) on any contract violation.
 */
export function validateEvent(rawBody: unknown): NightWatchEvent {
  if (!isPlainObject(rawBody)) {
    throw new ValidationError('MALFORMED_JSON', 'Request body must be a JSON object');
  }

  requireNonEmptyString(rawBody, 'session_id');
  const seq = requireInteger(rawBody, 'seq', 1);
  const rawType = requireString(rawBody, 'type');

  if (!EVENT_TYPE_SET.has(rawType)) {
    throw new ValidationError('UNKNOWN_TYPE', `Unknown event type: ${rawType}`);
  }
  const type = rawType as EventType;

  const tsMs = requireTimestamp(rawBody, 'ts');
  const receivedAtMs = requireTimestamp(rawBody, 'received_at');
  if (receivedAtMs < tsMs) {
    throw new ValidationError('INVALID_FIELD', 'received_at cannot be earlier than ts');
  }

  switch (type) {
    case 'SESSION_START': {
      if (seq !== 1) {
        throw new ValidationError('INVALID_FIELD', 'SESSION_START must have seq = 1');
      }
      validateSessionConfig(rawBody);
      return rawBody as unknown as NightWatchEvent;
    }

    case 'SESSION_END':
      return rawBody as unknown as NightWatchEvent;

    case 'RULES_UPDATE':
      validateRuleset(rawBody, 'rules');
      return rawBody as unknown as NightWatchEvent;

    case 'LOGIN':
      validateCustomer(rawBody);
      requireString(rawBody, 'device_id');
      requireString(rawBody, 'geo');
      requireBoolean(rawBody, 'success');
      return rawBody as unknown as NightWatchEvent;

    case 'DEVICE_CHANGE':
      validateCustomer(rawBody);
      requireString(rawBody, 'old_device_id');
      requireString(rawBody, 'new_device_id');
      return rawBody as unknown as NightWatchEvent;

    case 'SIM_SWAP':
      validateCustomer(rawBody);
      return rawBody as unknown as NightWatchEvent;

    case 'PASSWORD_RESET':
      validateCustomer(rawBody);
      requireString(rawBody, 'device_id');
      requireString(rawBody, 'method');
      return rawBody as unknown as NightWatchEvent;

    case 'BENEFICIARY_ADD': {
      validateCustomer(rawBody);
      const ben = requireObject(rawBody, 'beneficiary');
      requireNonEmptyString(ben, 'account_id', 'beneficiary.account_id');
      requireString(ben, 'bank', 'beneficiary.bank');
      requireString(ben, 'name', 'beneficiary.name');
      return rawBody as unknown as NightWatchEvent;
    }

    case 'TRANSFER': {
      validateCustomer(rawBody);
      requireNonEmptyString(rawBody, 'account_id');
      requireInteger(rawBody, 'amount', 1);
      requireEnum(rawBody, 'rail', RAIL_SET);
      requireString(rawBody, 'device_id');
      requireString(rawBody, 'geo');
      const cp = requireObject(rawBody, 'counterparty');
      requireNonEmptyString(cp, 'account_id', 'counterparty.account_id');
      requireString(cp, 'bank', 'counterparty.bank');
      requireString(cp, 'name', 'counterparty.name');
      // Key counterparty.first_seen is required; its value may be null or YYYY-MM-DD.
      if (!hasOwn(cp, 'first_seen')) {
        throw new ValidationError('MISSING_FIELD', 'Missing required field: counterparty.first_seen');
      }
      if (cp.first_seen !== null) {
        if (typeof cp.first_seen !== 'string' || !isValidDateString(cp.first_seen)) {
          throw new ValidationError(
            'INVALID_FIELD',
            'counterparty.first_seen must be YYYY-MM-DD or null',
          );
        }
      }
      validateOptionalMemo(rawBody);
      return rawBody as unknown as NightWatchEvent;
    }

    case 'MFS_CASHOUT':
      validateCustomer(rawBody);
      requireNonEmptyString(rawBody, 'account_id');
      requireInteger(rawBody, 'amount', 1);
      requireString(rawBody, 'agent_id');
      requireString(rawBody, 'geo');
      validateOptionalMemo(rawBody);
      return rawBody as unknown as NightWatchEvent;

    case 'CARD_TXN': {
      validateCustomer(rawBody);
      requireNonEmptyString(rawBody, 'account_id');
      requireInteger(rawBody, 'amount', 1);
      requireString(rawBody, 'card_id');
      const merchant = requireObject(rawBody, 'merchant');
      requireString(merchant, 'id', 'merchant.id');
      requireString(merchant, 'category', 'merchant.category');
      requireString(merchant, 'country', 'merchant.country');
      requireEnum(rawBody, 'entry_mode', ENTRY_MODE_SET);
      return rawBody as unknown as NightWatchEvent;
    }

    case 'BILL_PAY':
      validateCustomer(rawBody);
      requireNonEmptyString(rawBody, 'account_id');
      requireInteger(rawBody, 'amount', 1);
      requireString(rawBody, 'biller_category');
      return rawBody as unknown as NightWatchEvent;

    case 'SALARY_CREDIT':
      validateCustomer(rawBody);
      requireNonEmptyString(rawBody, 'account_id');
      requireInteger(rawBody, 'amount', 1);
      requireString(rawBody, 'source');
      return rawBody as unknown as NightWatchEvent;

    case 'REMITTANCE_IN':
      validateCustomer(rawBody);
      requireNonEmptyString(rawBody, 'account_id');
      requireInteger(rawBody, 'amount', 1);
      requireString(rawBody, 'source_country');
      return rawBody as unknown as NightWatchEvent;

    case 'ANALYST_VERDICT':
      requireInteger(rawBody, 'ref_seq', 1);
      requireEnum(rawBody, 'verdict', VERDICT_SET);
      return rawBody as unknown as NightWatchEvent;
  }
}
