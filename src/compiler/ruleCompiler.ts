import type { RulesetInput } from '../types/events.js';
import type { CompiledRule, CompiledRuleset, ConditionNode } from '../types/rules.js';
import { parseConditionText } from './conditionParser.js';
import { isOfficialFactKeyword } from './keywordMapper.js';
import { CompilationError, splitOutcomeAndCondition } from './outcomeParser.js';
import { extractQuotedLiterals, normalizeRuleWhitespace } from './tokenizer.js';

function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Compiles a single natural-English rule into its exact executable AST.
 * Throws CompilationError (422) if the rule violates published Rule Language grammar.
 */
export function compileSingleRule(rule: RulesetInput['rules'][number]): CompiledRule {
  let maskedText: string;
  let literals: string[];

  try {
    const normalized = normalizeRuleWhitespace(rule.text);
    const extracted = extractQuotedLiterals(normalized);
    maskedText = extracted.maskedText;
    literals = extracted.literals;
  } catch (err) {
    throw new CompilationError(err instanceof Error ? err.message : 'Invalid rule text literals');
  }

  const parsed = splitOutcomeAndCondition(maskedText);
  const when = parseConditionText(parsed.conditionText, literals);

  return {
    id: rule.id,
    priority: rule.priority,
    enabled: rule.enabled,
    when,
    then: {
      decision: parsed.decision,
      reason: parsed.reason,
      freeze: parsed.freeze,
    },
    stop: parsed.stop,
  };
}

/**
 * Compiles an entire English ruleset and sorts rules by priority ASC, then id ASC code-point order.
 */
export function compileRuleset(ruleset: RulesetInput): CompiledRuleset {
  const compiledRules = ruleset.rules.map((rule) => compileSingleRule(rule));

  compiledRules.sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return compareCodePoints(a.id, b.id);
  });

  return {
    version: ruleset.version,
    default: {
      decision: ruleset.default.decision,
      reason: ruleset.default.reason,
    },
    rules: compiledRules,
  };
}

function walkConditionFacts(node: ConditionNode, out: Set<string>): void {
  if ('fact' in node) {
    // Only record non-event.* official keywords (built-in facts and f.* features).
    if (!node.fact.startsWith('event.') && isOfficialFactKeyword(node.fact)) {
      out.add(node.fact);
    }
    return;
  }
  if ('all' in node) {
    for (const child of node.all) walkConditionFacts(child, out);
    return;
  }
  if ('any' in node) {
    for (const child of node.any) walkConditionFacts(child, out);
    return;
  }
  if ('not' in node) {
    walkConditionFacts(node.not, out);
  }
}

/**
 * Collects every built-in fact and feature keyword read by enabled rules in the compiled ruleset.
 */
export function collectEnabledFactKeywords(ruleset: CompiledRuleset): string[] {
  const facts = new Set<string>();
  for (const rule of ruleset.rules) {
    if (!rule.enabled) continue;
    walkConditionFacts(rule.when, facts);
  }
  return Array.from(facts);
}
