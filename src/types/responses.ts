import type { FraudReasonCode, RuleDecision } from './events.js';

export type Decision = RuleDecision | 'ACK';

export type SystemReasonCode =
  | 'ACCOUNT_FROZEN'
  | 'INSUFFICIENT_FUNDS'
  | 'HOLD_CAPACITY_EXCEEDED';

export type ReasonCode = FraudReasonCode | SystemReasonCode;

export interface FreezeAction {
  type: 'FREEZE';
  account_id: string;
}

export type FactValue = string | number | boolean | null;

export interface DecideSuccessResponse {
  decision: Decision;
  reason_codes: ReasonCode[];
  matched_rules: string[];
  actions: FreezeAction[];
  balance_after?: number;
  facts?: Record<string, FactValue>;
  explanation?: string;
}

export type ErrorCode =
  | 'MALFORMED_JSON'
  | 'MISSING_FIELD'
  | 'INVALID_FIELD'
  | 'UNKNOWN_TYPE'
  | 'UNKNOWN_SESSION'
  | 'UNKNOWN_ACCOUNT'
  | 'PAYLOAD_MISMATCH'
  | 'STALE_SEQ'
  | 'COMPILATION_FAILED';

export interface ErrorResponse {
  error: ErrorCode;
}
