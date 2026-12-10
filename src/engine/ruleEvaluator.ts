import type { FraudReasonCode, NightWatchEvent, RuleDecision } from '../types/events.js';
import type { FactValue, FreezeAction } from '../types/responses.js';
import type { CompiledRule, CompiledRuleset, ConditionNode } from '../types/rules.js';

export interface RuleEvaluationResult {
  decision: RuleDecision;
  reasonCodes: FraudReasonCode[];
  matchedRules: string[];
  freeze: boolean;
  actions: FreezeAction[];
}

function getEventField(event: NightWatchEvent, dottedPath: string): unknown {
  const parts = dottedPath.split('.');
  // Strip leading "event."
  if (parts[0] !== 'event') return undefined;
  let current: unknown = event;
  for (let i = 1; i < parts.length; i++) {
    if (current === null || current === undefined || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[parts[i]!];
  }
  if (Array.isArray(current)) return undefined;
  return current;
}

function resolveFact(
  factName: string,
  event: NightWatchEvent,
  computedFacts: Record<string, FactValue>,
): unknown {
  if (factName.startsWith('event.')) {
    return getEventField(event, factName);
  }
  if (Object.prototype.hasOwnProperty.call(computedFacts, factName)) {
    return computedFacts[factName];
  }
  return undefined;
}

function isMissing(val: unknown): boolean {
  return val === undefined || val === null;
}

function toWholeBigInt(val: unknown): bigint | null {
  if (typeof val === 'number' && Number.isInteger(val)) {
    return BigInt(val);
  }
  if (typeof val === 'bigint') {
    return val;
  }
  return null;
}

function strictEquals(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b) return false;
  if (typeof a === 'number' || typeof a === 'boolean' || typeof a === 'string') {
    return a === b;
  }
  return false;
}

function evaluateLeaf(
  node: Extract<ConditionNode, { fact: string }>,
  event: NightWatchEvent,
  computedFacts: Record<string, FactValue>,
): boolean {
  const factVal = resolveFact(node.fact, event, computedFacts);

  if (node.op === 'is_missing') {
    return isMissing(factVal);
  }

  // Every operator except is_missing returns false on missing/null facts.
  if (isMissing(factVal)) {
    return false;
  }

  switch (node.op) {
    case 'eq':
      return strictEquals(factVal, node.value);

    case 'neq':
      // Per Rule Language §1.4: neq is false if types are incompatible.
      if (typeof factVal !== typeof node.value) return false;
      return !strictEquals(factVal, node.value);

    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const left = toWholeBigInt(factVal);
      const right = toWholeBigInt(node.value);
      if (left === null || right === null) return false;
      if (node.op === 'gt') return left > right;
      if (node.op === 'gte') return left >= right;
      if (node.op === 'lt') return left < right;
      return left <= right;
    }

    case 'in': {
      if (!Array.isArray(node.value)) return false;
      return node.value.some((el) => strictEquals(factVal, el));
    }

    case 'not_in': {
      if (!Array.isArray(node.value)) return false;
      return !node.value.some((el) => strictEquals(factVal, el));
    }

    case 'contains_any': {
      if (typeof factVal !== 'string' || !Array.isArray(node.value)) return false;
      const haystack = factVal.normalize('NFC').toLowerCase();
      for (const item of node.value) {
        if (typeof item !== 'string') continue;
        const needle = item.normalize('NFC').toLowerCase();
        if (haystack.includes(needle)) return true;
      }
      return false;
    }
  }
}

export function evaluateCondition(
  node: ConditionNode,
  event: NightWatchEvent,
  computedFacts: Record<string, FactValue>,
): boolean {
  if ('fact' in node) {
    return evaluateLeaf(node, event, computedFacts);
  }
  if ('all' in node) {
    for (const child of node.all) {
      if (!evaluateCondition(child, event, computedFacts)) return false;
    }
    return true;
  }
  if ('any' in node) {
    for (const child of node.any) {
      if (evaluateCondition(child, event, computedFacts)) return true;
    }
    return false;
  }
  return !evaluateCondition(node.not, event, computedFacts);
}

const DECISION_SEVERITY: Record<RuleDecision, number> = {
  APPROVE: 1,
  HOLD: 2,
  DECLINE: 3,
};

function compareRules(a: CompiledRule, b: CompiledRule): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * Evaluates all enabled rules in priority/id order, honoring stop flags and severity precedence.
 */
export function evaluateRuleset(
  ruleset: CompiledRuleset,
  event: NightWatchEvent,
  computedFacts: Record<string, FactValue>,
): RuleEvaluationResult {
  const orderedEnabled = ruleset.rules.filter((r) => r.enabled).sort(compareRules);
  const matched: CompiledRule[] = [];

  for (const rule of orderedEnabled) {
    if (evaluateCondition(rule.when, event, computedFacts)) {
      matched.push(rule);
      if (rule.stop) break;
    }
  }

  if (matched.length === 0) {
    return {
      decision: ruleset.default.decision,
      reasonCodes: [ruleset.default.reason],
      matchedRules: [],
      freeze: false,
      actions: [],
    };
  }

  let finalDecision: RuleDecision = 'APPROVE';
  for (const rule of matched) {
    if (DECISION_SEVERITY[rule.then.decision] > DECISION_SEVERITY[finalDecision]) {
      finalDecision = rule.then.decision;
    }
  }

  const freeze =
    finalDecision === 'DECLINE' &&
    matched.some((r) => r.then.decision === 'DECLINE' && r.then.freeze);

  const seenReasons = new Set<FraudReasonCode>();
  const nonNoneReasons: FraudReasonCode[] = [];
  for (const rule of matched) {
    const r = rule.then.reason;
    if (r !== 'NONE' && !seenReasons.has(r)) {
      seenReasons.add(r);
      nonNoneReasons.push(r);
    }
  }

  const reasonCodes: FraudReasonCode[] =
    nonNoneReasons.length > 0 ? nonNoneReasons : ['NONE'];

  const accountId = 'account_id' in event ? event.account_id : undefined;
  const actions: FreezeAction[] =
    freeze && accountId ? [{ type: 'FREEZE', account_id: accountId }] : [];

  return {
    decision: finalDecision,
    reasonCodes,
    matchedRules: matched.map((r) => r.id),
    freeze,
    actions,
  };
}
