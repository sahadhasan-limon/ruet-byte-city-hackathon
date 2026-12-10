import type { FraudReasonCode, RuleDecision } from './events.js';

export type RuleOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_in'
  | 'contains_any'
  | 'is_missing';

export type RuleValue = string | number | boolean | null | Array<string | number | boolean | null>;

export type ConditionNode =
  | { fact: string; op: RuleOperator; value: RuleValue }
  | { all: ConditionNode[] }
  | { any: ConditionNode[] }
  | { not: ConditionNode };

export interface CompiledRule {
  id: string;
  priority: number;
  enabled: boolean;
  when: ConditionNode;
  then: {
    decision: RuleDecision;
    reason: FraudReasonCode;
    freeze: boolean;
  };
  stop: boolean;
}

export interface CompiledRuleset {
  version: string;
  default: {
    decision: RuleDecision;
    reason: FraudReasonCode;
  };
  rules: CompiledRule[];
}
