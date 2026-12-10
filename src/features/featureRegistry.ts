import type { EventType, NightWatchEvent } from '../types/events.js';

export type FeatureKeyKind =
  | 'account_id'
  | 'customer_id'
  | 'card_id'
  | 'device_id'
  | 'counterparty_account_id';

export type FeatureMetric =
  | { kind: 'count' }
  | { kind: 'sum_amount' }
  | { kind: 'max_amount' }
  | { kind: 'distinct'; extract: (e: NightWatchEvent) => unknown }
  | { kind: 'latest_field'; extract: (e: NightWatchEvent) => string | null | undefined }
  | { kind: 'mins_since' };

export interface FeatureSpec {
  name: string;
  key: FeatureKeyKind;
  eventTypes: Set<EventType>;
  windowMinutes: number | null;
  inclusive: boolean;
  emptyValue: 0 | null;
  filter?: (e: NightWatchEvent) => boolean;
  metric: FeatureMetric;
}

const OUTGOING_TYPES = new Set<EventType>([
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
]);
const TRANSFER_SET = new Set<EventType>(['TRANSFER']);
const MFS_SET = new Set<EventType>(['MFS_CASHOUT']);
const CARD_SET = new Set<EventType>(['CARD_TXN']);
const BILL_SET = new Set<EventType>(['BILL_PAY']);
const LOGIN_SET = new Set<EventType>(['LOGIN']);
const DEVICE_CHANGE_SET = new Set<EventType>(['DEVICE_CHANGE']);
const PASSWORD_RESET_SET = new Set<EventType>(['PASSWORD_RESET']);
const SIM_SWAP_SET = new Set<EventType>(['SIM_SWAP']);
const TRANSFER_OR_CASHOUT = new Set<EventType>(['TRANSFER', 'MFS_CASHOUT']);
const TRANSFER_OR_LOGIN = new Set<EventType>(['TRANSFER', 'LOGIN']);

const isFailedLogin = (e: NightWatchEvent): boolean => e.type === 'LOGIN' && e.success === false;
const isSuccessLogin = (e: NightWatchEvent): boolean => e.type === 'LOGIN' && e.success === true;

const FEATURE_SPECS: FeatureSpec[] = [
  {
    name: 'f.agents_90m',
    key: 'account_id',
    eventTypes: MFS_SET,
    windowMinutes: 90,
    inclusive: true,
    emptyValue: 0,
    metric: { kind: 'distinct', extract: (e) => (e.type === 'MFS_CASHOUT' ? e.agent_id : undefined) },
  },
  {
    name: 'f.bills_20m',
    key: 'account_id',
    eventTypes: BILL_SET,
    windowMinutes: 20,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.card_30m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 30,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.card_cnt_5m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 5,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.card_count_10m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 10,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.card_max_120m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 120,
    inclusive: true,
    emptyValue: null,
    metric: { kind: 'max_amount' },
  },
  {
    name: 'f.card_max_30m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 30,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'max_amount' },
  },
  {
    name: 'f.card_txn_15m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 15,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.cash_count_60m',
    key: 'customer_id',
    eventTypes: MFS_SET,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.cash_max_45m',
    key: 'account_id',
    eventTypes: MFS_SET,
    windowMinutes: 45,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'max_amount' },
  },
  {
    name: 'f.cashouts_10m',
    key: 'account_id',
    eventTypes: MFS_SET,
    windowMinutes: 10,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  {
    name: 'f.cp_senders_30m',
    key: 'counterparty_account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: 30,
    inclusive: true,
    emptyValue: 0,
    metric: { kind: 'distinct', extract: (e) => (e.type === 'TRANSFER' ? e.account_id : undefined) },
  },
  {
    name: 'f.cust_amt_60m',
    key: 'customer_id',
    eventTypes: TRANSFER_OR_LOGIN,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'sum_amount' },
  },
  {
    name: 'f.dev_big_60m',
    key: 'device_id',
    eventTypes: TRANSFER_OR_CASHOUT,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    filter: (e) => 'amount' in e && e.amount >= 10000,
    metric: { kind: 'count' },
  },
  {
    name: 'f.dev_fail_30m',
    key: 'device_id',
    eventTypes: LOGIN_SET,
    windowMinutes: 30,
    inclusive: false,
    emptyValue: 0,
    filter: isFailedLogin,
    metric: { kind: 'count' },
  },
  {
    name: 'f.dev_people_60m',
    key: 'device_id',
    eventTypes: TRANSFER_OR_LOGIN,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    metric: {
      kind: 'distinct',
      extract: (e) => ('customer' in e ? e.customer.id : undefined),
    },
  },
  {
    name: 'f.devices_60m',
    key: 'customer_id',
    eventTypes: LOGIN_SET,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'distinct', extract: (e) => (e.type === 'LOGIN' ? e.device_id : undefined) },
  },
  {
    name: 'f.failed_25m',
    key: 'customer_id',
    eventTypes: LOGIN_SET,
    windowMinutes: 25,
    inclusive: false,
    emptyValue: 0,
    filter: isFailedLogin,
    metric: { kind: 'count' },
  },
  ...[20, 30, 45, 60].map(
    (n): FeatureSpec => ({
      name: `f.failed_logins_${n}m`,
      key: 'customer_id',
      eventTypes: LOGIN_SET,
      windowMinutes: n,
      inclusive: false,
      emptyValue: 0,
      filter: isFailedLogin,
      metric: { kind: 'count' },
    }),
  ),
  {
    name: 'f.last_memo',
    key: 'account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'latest_field', extract: (e) => (e.type === 'TRANSFER' ? e.memo : undefined) },
  },
  {
    name: 'f.last_out_memo',
    key: 'account_id',
    eventTypes: TRANSFER_OR_CASHOUT,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: {
      kind: 'latest_field',
      extract: (e) => (e.type === 'TRANSFER' || e.type === 'MFS_CASHOUT' ? e.memo : undefined),
    },
  },
  {
    name: 'f.last_reset_method',
    key: 'customer_id',
    eventTypes: PASSWORD_RESET_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: {
      kind: 'latest_field',
      extract: (e) => (e.type === 'PASSWORD_RESET' ? e.method : undefined),
    },
  },
  {
    name: 'f.mins_since_device_change',
    key: 'customer_id',
    eventTypes: DEVICE_CHANGE_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'mins_since' },
  },
  {
    name: 'f.mins_since_fail',
    key: 'customer_id',
    eventTypes: LOGIN_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    filter: isFailedLogin,
    metric: { kind: 'mins_since' },
  },
  {
    name: 'f.mins_since_login',
    key: 'customer_id',
    eventTypes: LOGIN_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    filter: isSuccessLogin,
    metric: { kind: 'mins_since' },
  },
  {
    name: 'f.mins_since_out',
    key: 'account_id',
    eventTypes: OUTGOING_TYPES,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'mins_since' },
  },
  {
    name: 'f.mins_since_reset',
    key: 'customer_id',
    eventTypes: PASSWORD_RESET_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'mins_since' },
  },
  {
    name: 'f.mins_since_sim_swap',
    key: 'customer_id',
    eventTypes: SIM_SWAP_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'mins_since' },
  },
  {
    name: 'f.new_device',
    key: 'customer_id',
    eventTypes: DEVICE_CHANGE_SET,
    windowMinutes: null,
    inclusive: false,
    emptyValue: null,
    metric: {
      kind: 'latest_field',
      extract: (e) => (e.type === 'DEVICE_CHANGE' ? e.new_device_id : undefined),
    },
  },
  {
    name: 'f.out_cnt_60m',
    key: 'account_id',
    eventTypes: OUTGOING_TYPES,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'count' },
  },
  ...[10, 15, 20, 25, 30].map(
    (n): FeatureSpec => ({
      name: `f.out_count_${n}m`,
      key: 'account_id',
      eventTypes: OUTGOING_TYPES,
      windowMinutes: n,
      inclusive: false,
      emptyValue: 0,
      metric: { kind: 'count' },
    }),
  ),
  {
    name: 'f.out_new_sum_90m',
    key: 'account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: 90,
    inclusive: false,
    emptyValue: 0,
    filter: (e) => e.type === 'TRANSFER' && e.counterparty.first_seen === null,
    metric: { kind: 'sum_amount' },
  },
  {
    name: 'f.out_sum_30m_inc',
    key: 'account_id',
    eventTypes: OUTGOING_TYPES,
    windowMinutes: 30,
    inclusive: true,
    emptyValue: 0,
    metric: { kind: 'sum_amount' },
  },
  ...[15, 30, 60, 90].map(
    (n): FeatureSpec => ({
      name: `f.out_sum_${n}m`,
      key: 'account_id',
      eventTypes: OUTGOING_TYPES,
      windowMinutes: n,
      inclusive: false,
      emptyValue: 0,
      metric: { kind: 'sum_amount' },
    }),
  ),
  {
    name: 'f.payers_60m',
    key: 'counterparty_account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: 0,
    metric: { kind: 'distinct', extract: (e) => (e.type === 'TRANSFER' ? e.account_id : undefined) },
  },
  {
    name: 'f.senders_15m',
    key: 'counterparty_account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: 15,
    inclusive: true,
    emptyValue: 0,
    metric: { kind: 'distinct', extract: (e) => (e.type === 'TRANSFER' ? e.account_id : undefined) },
  },
  {
    name: 'f.senders_to_cp_60m',
    key: 'counterparty_account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: 60,
    inclusive: true,
    emptyValue: 0,
    metric: { kind: 'distinct', extract: (e) => (e.type === 'TRANSFER' ? e.account_id : undefined) },
  },
  {
    name: 'f.small_card_10m',
    key: 'card_id',
    eventTypes: CARD_SET,
    windowMinutes: 10,
    inclusive: false,
    emptyValue: 0,
    filter: (e) => 'amount' in e && e.amount <= 100,
    metric: { kind: 'count' },
  },
  {
    name: 'f.tr_max_60m',
    key: 'account_id',
    eventTypes: TRANSFER_SET,
    windowMinutes: 60,
    inclusive: false,
    emptyValue: null,
    metric: { kind: 'max_amount' },
  },
];

export const FEATURE_SPEC_MAP = new Map<string, FeatureSpec>(
  FEATURE_SPECS.map((spec) => [spec.name, spec]),
);
