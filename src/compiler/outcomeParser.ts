import type { FraudReasonCode, RuleDecision } from '../types/events.js';

export class CompilationError extends Error {
  readonly status = 422;
  readonly code = 'COMPILATION_FAILED' as const;

  constructor(message: string) {
    super(message);
    this.name = 'CompilationError';
  }
}

export interface ParsedOutcomeAndCondition {
  conditionText: string;
  decision: RuleDecision;
  reason: FraudReasonCode;
  freeze: boolean;
  stop: boolean;
}

const REASON_PATTERNS: Array<{ pattern: RegExp; reason: FraudReasonCode }> = [
  { pattern: /\bas\s+(?:an?\s+)?account\s+takeover\b/i, reason: 'ACCOUNT_TAKEOVER' },
  { pattern: /\bas\s+(?:a\s+)?mule\s+activity\b/i, reason: 'MULE_ACTIVITY' },
  {
    pattern: /\bas\s+(?:a\s+)?social\s+engineering\s+scam\b/i,
    reason: 'SOCIAL_ENGINEERING_SCAM',
  },
  { pattern: /\bas\s+(?:a\s+)?card\s+testing\b/i, reason: 'CARD_TESTING' },
  { pattern: /\bas\s+(?:a\s+)?dormant\s+reactivation\b/i, reason: 'DORMANT_REACTIVATION' },
  { pattern: /\bwith\s+no\s+fraud\s+reason\b/i, reason: 'NONE' },
];

const STOP_TRUE_REGEX =
  /(?:,?\s*(?:and\s+)?|(?:^|\.\s*)(?:once\s+that\s+matches,\s*|then\s+)?)(?:don't|do\s+not)\s+check\s+any\s+further\s+rules\.?$/i;
const STOP_FALSE_REGEX =
  /(?:,?\s*(?:and\s+)?|(?:^|\.\s*)(?:then\s+)?)keep\s+checking\s+the\s+rest\.?$/i;

const DECISION_REGEX =
  /\b(approve|hold|decline)\s+it(?:\s+for\s+the\s+analysts)?\b/i;

function extractStopFlag(text: string): { remaining: string; stop: boolean } {
  if (STOP_TRUE_REGEX.test(text)) {
    return {
      remaining: text.replace(STOP_TRUE_REGEX, '').trim(),
      stop: true,
    };
  }
  if (STOP_FALSE_REGEX.test(text)) {
    return {
      remaining: text.replace(STOP_FALSE_REGEX, '').trim(),
      stop: false,
    };
  }
  throw new CompilationError('Rule text is missing stop instruction');
}

function parseOutcomeClause(outcomeText: string): {
  decision: RuleDecision;
  reason: FraudReasonCode;
  freeze: boolean;
} {
  const decisionMatch = DECISION_REGEX.exec(outcomeText);
  if (!decisionMatch) {
    throw new CompilationError(`Missing or invalid decision in outcome: "${outcomeText}"`);
  }

  const rawDecision = decisionMatch[1]!.toUpperCase() as RuleDecision;

  let matchedReason: FraudReasonCode | null = null;
  for (const entry of REASON_PATTERNS) {
    if (entry.pattern.test(outcomeText)) {
      if (matchedReason !== null) {
        throw new CompilationError(`Ambiguous fraud reason in outcome: "${outcomeText}"`);
      }
      matchedReason = entry.reason;
    }
  }
  if (matchedReason === null) {
    throw new CompilationError(`Missing fraud reason in outcome: "${outcomeText}"`);
  }

  const hasFreeze = /\bfreeze\s+the\s+account\b/i.test(outcomeText);
  if (hasFreeze && rawDecision !== 'DECLINE') {
    throw new CompilationError('Freeze action is only permitted on DECLINE rules');
  }

  return {
    decision: rawDecision,
    reason: matchedReason,
    freeze: hasFreeze,
  };
}

/**
 * Splits a masked rule text (with quoted strings already replaced by __LIT_N__)
 * into its natural-English condition part and exact outcome/stop metadata.
 */
export function splitOutcomeAndCondition(maskedText: string): ParsedOutcomeAndCondition {
  const cleaned = maskedText.trim().replace(/\.+$/, '').trim();
  if (cleaned.length === 0) {
    throw new CompilationError('Empty rule text');
  }

  const { remaining: withoutStop, stop } = extractStopFlag(cleaned);
  const trimmed = withoutStop.replace(/[.,;\s]+$/, '').trim();

  // Case 1: Outcome-last ("If <cond>, then <outcome>" / "When <cond>, <outcome>" / "<cond>, then <outcome>")
  const outcomeLastRegex =
    /^(?:(?:if|when|whenever)\s+)?([\s\S]+?)(?:,\s*(?:then\s+)?|\.\s*(?:then\s+)?)((?:approve|hold|decline)\s+it(?:\s+for\s+the\s+analysts)?[\s\S]*)$/i;

  const lastMatch = outcomeLastRegex.exec(trimmed);
  if (lastMatch && DECISION_REGEX.test(lastMatch[2]!)) {
    const conditionText = lastMatch[1]!.trim();
    const outcomeText = lastMatch[2]!.trim();
    const outcome = parseOutcomeClause(outcomeText);
    return {
      conditionText,
      ...outcome,
      stop,
    };
  }

  // Case 2: Outcome-first ("<outcome> when/if/whenever <cond>")
  const outcomeFirstRegex =
    /^((?:approve|hold|decline)\s+it(?:\s+for\s+the\s+analysts)?[\s\S]*?)\s+(?:when|if|whenever)\s+([\s\S]+)$/i;

  const firstMatch = outcomeFirstRegex.exec(trimmed);
  if (firstMatch && DECISION_REGEX.test(firstMatch[1]!)) {
    const outcomeText = firstMatch[1]!.trim();
    const conditionText = firstMatch[2]!.trim();
    const outcome = parseOutcomeClause(outcomeText);
    return {
      conditionText,
      ...outcome,
      stop,
    };
  }

  // Case 3: Unconditional rule ("Always <outcome>" or just "<outcome>")
  const unconditionalMatch = /^(?:always\s+)?((?:approve|hold|decline)\s+it[\s\S]*)$/i.exec(trimmed);
  if (unconditionalMatch) {
    const outcome = parseOutcomeClause(unconditionalMatch[1]!);
    return {
      conditionText: 'all of an empty list of conditions are met, which is always true',
      ...outcome,
      stop,
    };
  }

  throw new CompilationError(`Cannot separate condition and outcome in rule text: "${maskedText}"`);
}
