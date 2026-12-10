export const EVENT_TYPES = [
  'ANALYST_VERDICT',
  'BENEFICIARY_ADD',
  'BILL_PAY',
  'CARD_TXN',
  'DEVICE_CHANGE',
  'LOGIN',
  'MFS_CASHOUT',
  'PASSWORD_RESET',
  'REMITTANCE_IN',
  'RULES_UPDATE',
  'SALARY_CREDIT',
  'SESSION_END',
  'SESSION_START',
  'SIM_SWAP',
  'TRANSFER',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export const MONEY_IN_TYPES = new Set<EventType>(['SALARY_CREDIT', 'REMITTANCE_IN']);
export const MONEY_OUT_TYPES = new Set<EventType>([
  'TRANSFER',
  'MFS_CASHOUT',
  'CARD_TXN',
  'BILL_PAY',
]);

export const CUSTOMER_SEGMENTS = [
  'STUDENT',
  'SALARIED',
  'BUSINESS',
  'ELDERLY',
  'EXPAT_FAMILY',
  'GENERAL',
] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

export const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

export const TRANSFER_RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'] as const;
export type TransferRail = (typeof TRANSFER_RAILS)[number];

export const ENTRY_MODES = ['ONLINE', 'POS'] as const;
export type EntryMode = (typeof ENTRY_MODES)[number];

export const VERDICTS = ['FRAUD', 'LEGIT'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface CustomerBlock {
  id: string;
  segment: CustomerSegment;
  age_band: AgeBand;
  account_age_days: number;
  last_active_days: number;
  avg_monthly_out: number;
  home_geo: string;
}

export interface CounterpartyBlock {
  account_id: string;
  bank: string;
  name: string;
  first_seen: string | null;
}

export interface BeneficiaryBlock {
  account_id: string;
  bank: string;
  name: string;
}

export interface MerchantBlock {
  id: string;
  category: string;
  country: string;
}

export interface AccountConfig {
  account_id: string;
  customer_id: string;
  balance: number;
}

export interface RuleInput {
  id: string;
  priority: number;
  enabled: boolean;
  text: string;
}

export type RuleDecision = 'APPROVE' | 'HOLD' | 'DECLINE';

export type FraudReasonCode =
  | 'ACCOUNT_TAKEOVER'
  | 'MULE_ACTIVITY'
  | 'SOCIAL_ENGINEERING_SCAM'
  | 'CARD_TESTING'
  | 'DORMANT_REACTIVATION'
  | 'NONE';

export interface RulesetInput {
  version: string;
  default: {
    decision: RuleDecision;
    reason: FraudReasonCode;
  };
  rules: RuleInput[];
}

export interface SessionConfig {
  night_start: string;
  night_end: string;
  hold_capacity_per_hour: number;
  gap_timeout_ms: number;
  accounts: AccountConfig[];
  rules: RulesetInput;
}

export interface EventEnvelope {
  session_id: string;
  seq: number;
  type: EventType;
  ts: string;
  received_at: string;
}

export interface SessionStartEvent extends EventEnvelope {
  type: 'SESSION_START';
  config: SessionConfig;
}

export interface SessionEndEvent extends EventEnvelope {
  type: 'SESSION_END';
}

export interface RulesUpdateEvent extends EventEnvelope {
  type: 'RULES_UPDATE';
  rules: RulesetInput;
}

export interface LoginEvent extends EventEnvelope {
  type: 'LOGIN';
  customer: CustomerBlock;
  device_id: string;
  geo: string;
  success: boolean;
}

export interface DeviceChangeEvent extends EventEnvelope {
  type: 'DEVICE_CHANGE';
  customer: CustomerBlock;
  old_device_id: string;
  new_device_id: string;
}

export interface SimSwapEvent extends EventEnvelope {
  type: 'SIM_SWAP';
  customer: CustomerBlock;
}

export interface PasswordResetEvent extends EventEnvelope {
  type: 'PASSWORD_RESET';
  customer: CustomerBlock;
  device_id: string;
  method: string;
}

export interface BeneficiaryAddEvent extends EventEnvelope {
  type: 'BENEFICIARY_ADD';
  customer: CustomerBlock;
  beneficiary: BeneficiaryBlock;
}

export interface TransferEvent extends EventEnvelope {
  type: 'TRANSFER';
  customer: CustomerBlock;
  account_id: string;
  amount: number;
  rail: TransferRail;
  device_id: string;
  geo: string;
  counterparty: CounterpartyBlock;
  memo?: string | null;
}

export interface MfsCashoutEvent extends EventEnvelope {
  type: 'MFS_CASHOUT';
  customer: CustomerBlock;
  account_id: string;
  amount: number;
  agent_id: string;
  geo: string;
  memo?: string | null;
}

export interface CardTxnEvent extends EventEnvelope {
  type: 'CARD_TXN';
  customer: CustomerBlock;
  account_id: string;
  amount: number;
  card_id: string;
  merchant: MerchantBlock;
  entry_mode: EntryMode;
}

export interface BillPayEvent extends EventEnvelope {
  type: 'BILL_PAY';
  customer: CustomerBlock;
  account_id: string;
  amount: number;
  biller_category: string;
}

export interface SalaryCreditEvent extends EventEnvelope {
  type: 'SALARY_CREDIT';
  customer: CustomerBlock;
  account_id: string;
  amount: number;
  source: string;
}

export interface RemittanceInEvent extends EventEnvelope {
  type: 'REMITTANCE_IN';
  customer: CustomerBlock;
  account_id: string;
  amount: number;
  source_country: string;
}

export interface AnalystVerdictEvent extends EventEnvelope {
  type: 'ANALYST_VERDICT';
  ref_seq: number;
  verdict: Verdict;
}

export type NightWatchEvent =
  | SessionStartEvent
  | SessionEndEvent
  | RulesUpdateEvent
  | LoginEvent
  | DeviceChangeEvent
  | SimSwapEvent
  | PasswordResetEvent
  | BeneficiaryAddEvent
  | TransferEvent
  | MfsCashoutEvent
  | CardTxnEvent
  | BillPayEvent
  | SalaryCreditEvent
  | RemittanceInEvent
  | AnalystVerdictEvent;
