import type { ConditionNode, RuleOperator, RuleValue } from '../types/rules.js';
import { mapSubjectToFact } from './keywordMapper.js';
import { CompilationError } from './outcomeParser.js';
import { resolveLiteralToken } from './tokenizer.js';

interface ProtectedText {
  text: string;
  parens: string[];
}

function protectParentheses(input: string): ProtectedText {
  const parens: string[] = [];
  let text = '';
  let i = 0;

  while (i < input.length) {
    if (input[i] === '(') {
      let depth = 1;
      let j = i + 1;
      while (j < input.length && depth > 0) {
        if (input[j] === '(') depth++;
        else if (input[j] === ')') depth--;
        j++;
      }
      if (depth !== 0) {
        throw new CompilationError('Unbalanced parentheses in condition');
      }
      const token = `__PAR_${parens.length}__`;
      parens.push(input.slice(i, j));
      text += token;
      i = j;
    } else {
      text += input[i];
      i++;
    }
  }

  return { text, parens };
}

function restoreParens(s: string, parens: string[]): string {
  return s.replace(/__PAR_(\d+)__/g, (_m, idx) => parens[Number(idx)] ?? '');
}

const NUMBER_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseBoundaryClause(
  phrase: string,
): { op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq'; value: number } | null {
  const s = phrase.trim();

  // "60 minutes ago or less" / "60 or less" / "no more than 60" / "at most 60"
  let m =
    /^(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?(?:\s+ago)?\s+or\s+less$/i.exec(s) ??
    /^(?:at\s+most|no\s+more\s+than)\s+(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?(?:\s+ago)?$/i.exec(
      s,
    );
  if (m) return { op: 'lte', value: Number(m[1]) };

  // "50000 Taka or more" / "1 or more" / "at least 50000"
  m =
    /^(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?(?:\s+ago)?\s+or\s+more$/i.exec(s) ??
    /^(?:at\s+least)\s+(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?(?:\s+ago)?$/i.exec(s);
  if (m) return { op: 'gte', value: Number(m[1]) };

  // "more than X" / "greater than X"
  m = /^(?:more|greater)\s+than\s+(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?(?:\s+ago)?$/i.exec(
    s,
  );
  if (m) return { op: 'gt', value: Number(m[1]) };

  // "less than X" / "fewer than X"
  m = /^(?:less|fewer)\s+than\s+(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?(?:\s+ago)?$/i.exec(s);
  if (m) return { op: 'lt', value: Number(m[1]) };

  return null;
}

function parsePlainEnumValue(raw: string): string | null {
  const s = raw.toLowerCase().trim();
  if (s === 'npsb') return 'NPSB';
  if (s === 'beftn') return 'BEFTN';
  if (s === 'rtgs') return 'RTGS';
  if (s === 'internal' || s === 'internal transfer') return 'INTERNAL';
  if (s === 'online') return 'ONLINE';
  if (s === 'pos' || s === 'point of sale') return 'POS';
  if (s === 'fraud') return 'FRAUD';
  if (s === 'legit') return 'LEGIT';
  if (s === 'student' || s === 'students') return 'STUDENT';
  if (s === 'salaried' || s === 'salaried customer' || s === 'salaried customers') return 'SALARIED';
  if (s === 'business' || s === 'business customer' || s === 'business customers') return 'BUSINESS';
  if (s === 'elderly' || s === 'elderly customer' || s === 'elderly customers') return 'ELDERLY';
  if (s === 'expat family' || s === 'expat family customer' || s === 'expat family customers') {
    return 'EXPAT_FAMILY';
  }
  if (s === 'general' || s === 'general customer' || s === 'general customers') return 'GENERAL';
  if (s === '18-25' || s === 'aged 18 to 25' || s === 'aged 18-25') return '18-25';
  if (s === '26-35' || s === 'aged 26 to 35' || s === 'aged 26-35') return '26-35';
  if (s === '36-45' || s === 'aged 36 to 45' || s === 'aged 36-45') return '36-45';
  if (s === '46-59' || s === 'aged 46 to 59' || s === 'aged 46-59') return '46-59';
  if (s === '60+' || s === 'aged 60 or more' || s === '60 or more') return '60+';
  if (s === 'transfer' || s === 'a transfer') return 'TRANSFER';
  if (s === 'mfs cash-out' || s === 'mfs cashout' || s === 'an mfs cash-out') return 'MFS_CASHOUT';
  if (s === 'card payment' || s === 'a card payment') return 'CARD_TXN';
  if (s === 'bill payment' || s === 'a bill payment') return 'BILL_PAY';
  if (s === 'salary credit' || s === 'a salary credit') return 'SALARY_CREDIT';
  if (s === 'incoming remittance' || s === 'an incoming remittance') return 'REMITTANCE_IN';
  if (s === 'login' || s === 'a login') return 'LOGIN';
  if (s === 'sim swap' || s === 'a sim swap') return 'SIM_SWAP';
  if (s === 'device change' || s === 'a device change') return 'DEVICE_CHANGE';
  if (s === 'password reset' || s === 'a password reset') return 'PASSWORD_RESET';
  if (s === 'beneficiary add' || s === 'a beneficiary add') return 'BENEFICIARY_ADD';
  if (s === 'analyst verdict' || s === 'an analyst verdict') return 'ANALYST_VERDICT';
  return null;
}

function parseTypedValue(raw: string, literals: string[]): string | number | boolean | null {
  const s = raw.trim();

  // Quoted literal
  const lit = resolveLiteralToken(s, literals);
  if (lit !== null) return lit;

  // Explicit typed mismatch forms (§1.7)
  const numTyped = /^the\s+number\s+(-?\d+)$/i.exec(s);
  if (numTyped) return Number(numTyped[1]);

  const strTyped = /^the\s+string\s+(__LIT_\d+__)$/i.exec(s);
  if (strTyped) {
    const inner = resolveLiteralToken(strTyped[1]!, literals);
    if (inner !== null) return inner;
  }

  const boolTyped = /^the\s+boolean\s+(true|false)$/i.exec(s);
  if (boolTyped) return boolTyped[1]!.toLowerCase() === 'true';

  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^null$/i.test(s)) return null;

  const numMatch = /^(-?\d+)(?:\s+(?:Taka|minutes?|days?|times?))?$/i.exec(s);
  if (numMatch) return Number(numMatch[1]);

  const enumVal = parsePlainEnumValue(s);
  if (enumVal !== null) return enumVal;

  throw new CompilationError(`Unrecognized value literal in condition: "${raw}"`);
}

function parseValueList(rawList: string, literals: string[]): Array<string | number | boolean | null> {
  const cleaned = rawList.replace(/^these\s*:\s*/i, '').trim();
  // Split on commas and final "or"
  const parts = cleaned
    .split(/\s*,\s*(?:or\s+)?|\s+or\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) {
    throw new CompilationError(`Empty value list in condition: "${rawList}"`);
  }

  return parts.map((part) => parseTypedValue(part, literals));
}

function tryParseShorthand(clause: string, parens: string[]): ConditionNode | null {
  const restored = restoreParens(clause, parens).trim();

  // 1. Transfer to a new payee
  if (
    /^(?:it'?s|this\s+is)\s+(?:a\s+)?transfer\s+to\s+(?:a\s+)?payee\s+(?:they|this\s+customer|the\s+customer)\s+(?:have|has)\s+never\s+paid\s+before$/i.test(
      restored,
    ) ||
    /^(?:it'?s|this\s+is)\s+(?:a\s+)?transfer\s+to\s+(?:a\s+)?new\s+payee$/i.test(restored)
  ) {
    return { fact: 'counterparty.is_new', op: 'eq', value: true };
  }

  // 2. Confirmed fraudster payee
  if (
    /^(?:the\s+bank'?s\s+analysts\s+have\s+confirmed\s+this\s+payee\s+as\s+a\s+fraudster|this\s+payee\s+is\s+(?:a\s+)?confirmed\s+fraudster)$/i.test(
      restored,
    )
  ) {
    return { fact: 'counterparty.confirmed_fraud', op: 'eq', value: true };
  }

  // 3. SIM swap / password reset / device change / login / outgoing payment / beneficiary add recency
  const minsPatterns: Array<{ regex: RegExp; fact: string }> = [
    {
      regex: /^(?:the\s+customer'?s\s+(?:latest\s+)?|their\s+(?:latest\s+)?)?sim\s+(?:was\s+swapped|swap\s+was)\s+(.+)$/i,
      fact: 'f.mins_since_sim_swap',
    },
    {
      regex: /^(?:the\s+customer'?s\s+(?:latest\s+)?|their\s+(?:latest\s+)?)?password\s+(?:was\s+reset|reset\s+was)\s+(.+)$/i,
      fact: 'f.mins_since_reset',
    },
    {
      regex: /^(?:the\s+customer(?:'?s)?\s+(?:latest\s+)?|their\s+(?:latest\s+)?)?device\s+(?:was\s+changed|change\s+was)\s+(.+)$/i,
      fact: 'f.mins_since_device_change',
    },
    {
      regex: /^(?:the\s+customer|they)\s+(?:last\s+)?logged\s+in\s+(?:successfully\s+)?(.+)$/i,
      fact: 'f.mins_since_login',
    },
    {
      regex: /^(?:this\s+payee\s+was\s+(?:last\s+)?added\s+as\s+a\s+beneficiary|the\s+beneficiary\s+add\s+was)\s+(.+)$/i,
      fact: 'counterparty.mins_since_beneficiary_add',
    },
  ];

  for (const entry of minsPatterns) {
    const m = entry.regex.exec(restored);
    if (m) {
      const boundary = parseBoundaryClause(m[1]!);
      if (boundary) {
        return { fact: entry.fact, op: boundary.op, value: boundary.value };
      }
    }
  }

  // 4. Failed logins in N minutes: "the customer has failed to log in 2 or more times in the 45 minutes before this event"
  const failCountMatch =
    /^(?:the\s+customer|they)\s+(?:(?:has|have)\s+)?failed\s+to\s+log\s*in\s+(.+?)\s+times?\s+in\s+the\s+(\d+)\s+minutes?\s+before\s+(?:this\s+event|this\s+one|now)$/i.exec(
      restored,
    );
  if (failCountMatch) {
    const boundary = parseBoundaryClause(failCountMatch[1]!);
    const windowMins = Number(failCountMatch[2]);
    if (boundary) {
      const fact =
        windowMins === 25
          ? 'f.failed_25m'
          : [20, 30, 45, 60].includes(windowMins)
            ? `f.failed_logins_${windowMins}m`
            : `__unknown__.failed_logins_${windowMins}m`;
      return { fact, op: boundary.op, value: boundary.value };
    }
  }

  // 5. Outgoing payments count in N minutes:
  // "the account has already sent 1 or more outgoing payments (...) in the 10 minutes before this one"
  // "this account already made at least 1 outgoing payment (...) in the 10 minutes before this one"
  const outCountMatch =
    /^(?:the|this)\s+account\s+(?:has\s+)?already\s+(?:sent|made)\s+(.+?)\s+outgoing\s+payments?(?:\s*\([^)]*\))?\s+in\s+the\s+(\d+)\s+minutes?\s+before\s+(?:this\s+one|this\s+event|now)$/i.exec(
      restored,
    );
  if (outCountMatch) {
    const boundary = parseBoundaryClause(outCountMatch[1]!);
    const windowMins = Number(outCountMatch[2]);
    if (boundary) {
      const fact =
        windowMins === 60
          ? 'f.out_cnt_60m'
          : [10, 15, 20, 25, 30].includes(windowMins)
            ? `f.out_count_${windowMins}m`
            : `__unknown__.out_count_${windowMins}m`;
      return { fact, op: boundary.op, value: boundary.value };
    }
  }

  // 6. Customer segment / age shorthand
  const segMatch =
    /^(?:the\s+customer\s+is\s+(?:an?\s+)?)(elderly|student|salaried|business|expat\s+family|general)(?:\s+customer)?$/i.exec(
      restored,
    );
  if (segMatch) {
    const val = parsePlainEnumValue(segMatch[1]!);
    if (val) return { fact: 'event.customer.segment', op: 'eq', value: val };
  }

  const ageMatch =
    /^(?:the\s+customer\s+is\s+)?(aged\s+60\s+or\s+more|aged\s+\d+(?:\s+to\s+|\s*-\s*)\d+)$/i.exec(
      restored,
    );
  if (ageMatch) {
    const val = parsePlainEnumValue(ageMatch[1]!);
    if (val) return { fact: 'event.customer.age_band', op: 'eq', value: val };
  }

  // 7. Rail / entry_mode / event type / geo_is_home / login success shorthands
  const railMatch =
    /^(?:it\s+is\s+sent\s+(?:by|via|over)|(?:the\s+)?transfer\s+is\s+sent\s+(?:by|via|over))\s+(npsb|beftn|rtgs|internal(?:\s+transfer)?)$/i.exec(
      restored,
    );
  if (railMatch) {
    const val = parsePlainEnumValue(railMatch[1]!);
    if (val) return { fact: 'event.rail', op: 'eq', value: val };
  }

  if (/^(?:the\s+card\s+was\s+used\s+)?online$/i.test(restored)) {
    return { fact: 'event.entry_mode', op: 'eq', value: 'ONLINE' };
  }
  if (/^(?:the\s+card\s+was\s+used\s+)?(?:at\s+a\s+point\s+of\s+sale|pos)$/i.test(restored)) {
    return { fact: 'event.entry_mode', op: 'eq', value: 'POS' };
  }

  const typeMatch =
    /^(?:it'?s|it\s+is|this\s+is|this\s+event\s+is)\s+(a\s+transfer|an\s+mfs\s+cash-?out|a\s+card\s+payment|a\s+bill\s+payment)$/i.exec(
      restored,
    );
  if (typeMatch) {
    const val = parsePlainEnumValue(typeMatch[1]!);
    if (val) return { fact: 'event.type', op: 'eq', value: val };
  }

  if (
    /^(?:it\s+is|the\s+event\s+is)\s+(?:made\s+)?from\s+(?:the\s+customer'?s\s+)?home\s+(?:city|district|geo|location)$/i.test(
      restored,
    )
  ) {
    return { fact: 'txn.geo_is_home', op: 'eq', value: true };
  }

  if (/^the\s+login\s+(?:worked|succeeded)$/i.test(restored)) {
    return { fact: 'event.success', op: 'eq', value: true };
  }
  if (/^the\s+login\s+failed$/i.test(restored)) {
    return { fact: 'event.success', op: 'eq', value: false };
  }

  return null;
}

function parseLeafCondition(clause: string, literals: string[], parens: string[]): ConditionNode {
  const shorthand = tryParseShorthand(clause, parens);
  if (shorthand) return shorthand;

  const restored = restoreParens(clause, parens).trim();

  // 1. is_missing: "<subject> is missing or null"
  let m = /^([\s\S]+?)\s+is\s+missing(?:\s+or\s+null)?$/i.exec(restored);
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    return { fact: mapped.fact, op: 'is_missing', value: null };
  }

  // 2. contains_any: "<subject> contains any of these, ignoring case: <list>"
  m = /^([\s\S]+?)\s+contains\s+any\s+of\s+(?:these,?\s*ignoring\s+case\s*:|the\s+following(?:\s*,\s*ignoring\s+case)?\s*:)\s*([\s\S]+)$/i.exec(
    restored,
  );
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    const items = parseValueList(m[2]!, literals);
    if (!items.every((item) => typeof item === 'string')) {
      throw new CompilationError('contains_any requires string elements');
    }
    return { fact: mapped.fact, op: 'contains_any', value: items as string[] };
  }

  // 3. Empty value list in / not_in
  m = /^([\s\S]+?)\s+is\s+one\s+of\s+an\s+empty\s+list\s+of\s+values(?:\s*,\s*which\s+is\s+never\s+true)?$/i.exec(
    restored,
  );
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    return { fact: mapped.fact, op: 'in', value: [] };
  }

  m = /^([\s\S]+?)\s+is\s+none\s+of\s+an\s+empty\s+list\s+of\s+values(?:\s*,\s*which\s+is\s+always\s+true)?$/i.exec(
    restored,
  );
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    return { fact: mapped.fact, op: 'not_in', value: [] };
  }

  // 4. Non-empty in / not_in
  m = /^([\s\S]+?)\s+is\s+one\s+of(?:\s+these)?(?:\s*:\s*|\s+)([\s\S]+)$/i.exec(restored);
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    const items = parseValueList(m[2]!, literals);
    return { fact: mapped.fact, op: 'in', value: items };
  }

  m = /^([\s\S]+?)\s+is\s+none\s+of(?:\s+these)?(?:\s*:\s*|\s+)([\s\S]+)$/i.exec(restored);
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    const items = parseValueList(m[2]!, literals);
    return { fact: mapped.fact, op: 'not_in', value: items };
  }

  // 5. neq: "<subject> is not equal to <val>" / "is something other than <val>"
  m = /^([\s\S]+?)\s+(?:is\s+not\s+equal\s+to|is\s+something\s+other\s+than|does\s+not\s+equal)\s+([\s\S]+)$/i.exec(
    restored,
  );
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    const value = parseTypedValue(m[2]!, literals);
    return { fact: mapped.fact, op: 'neq', value };
  }

  // 6. Explicit equality: "<subject> is equal to / equals <val>" (checked before bare "is" so subjects containing "is" stay intact)
  m = /^([\s\S]+)\s+(?:is\s+equal\s+to|equals)\s+([\s\S]+)$/i.exec(restored);
  if (m) {
    const mapped = mapSubjectToFact(m[1]!);
    const value = parseTypedValue(m[2]!.trim(), literals);
    return { fact: mapped.fact, op: 'eq', value };
  }

  // 7. Numeric boundary comparisons or bare equality: "<subject> is/has <boundary|val>"
  // Greedy subject match ensures inner "is" (e.g. "whether the payee is new", "whose amount is at most 100") stays in the subject.
  m = /^([\s\S]+)\s+(?:is|has)\s+([\s\S]+)$/i.exec(restored);
  if (m) {
    const subjectPart = m[1]!;
    const rhsPart = m[2]!.trim();
    const mapped = mapSubjectToFact(subjectPart);

    const boundary = parseBoundaryClause(rhsPart);
    if (boundary) {
      return { fact: mapped.fact, op: boundary.op, value: boundary.value };
    }

    const op: RuleOperator = 'eq';
    const value = parseTypedValue(rhsPart, literals);
    return { fact: mapped.fact, op, value };
  }

  throw new CompilationError(`Cannot parse leaf condition: "${restored}"`);
}

interface SplitResult {
  kind: 'all' | 'any';
  parts: string[];
}

/**
 * Splits a condition string at top-level boolean combinators (comma/and/or),
 * respecting nested `both...and`, `either...or`, colon-lists, and value lists.
 */
function splitTopLevelCombinators(text: string): SplitResult | null {
  const parts: string[] = [];
  let kind: 'all' | 'any' | null = null;
  let lastIdx = 0;

  let groupDepth = 0;
  let i = 0;
  const lower = text.toLowerCase();

  while (i < text.length) {
    // Skip __LIT_N__ and __PAR_N__ tokens
    if (text[i] === '_' && /^__(?:LIT|PAR)_\d+__/.test(text.slice(i))) {
      const m = /^__(?:LIT|PAR)_\d+__/.exec(text.slice(i))!;
      i += m[0].length;
      continue;
    }

    // Track `both ... and` and `either ... or` nesting so inner combinators aren't split at top level
    if (
      (i === 0 || /\W/.test(lower[i - 1]!)) &&
      lower.startsWith('both', i) &&
      /\W/.test(lower[i + 4] ?? ' ') &&
      !lower.slice(Math.max(0, i - 10), i + 14).includes('both of those')
    ) {
      groupDepth++;
      i += 4;
      continue;
    }

    if (
      (i === 0 || /\W/.test(lower[i - 1]!)) &&
      lower.startsWith('either', i) &&
      /\W/.test(lower[i + 6] ?? ' ')
    ) {
      groupDepth++;
      i += 6;
      continue;
    }

    // Check top-level separators only when groupDepth === 0
    if (groupDepth === 0) {
      // ", and on top of both of those " or ", and "
      const andSepMatch =
        /^(?:,\s*and\s+on\s+top\s+of\s+both\s+of\s+those\s+|,\s*and\s+|\s+and\s+)/i.exec(
          text.slice(i),
        );
      if (andSepMatch && i > 0) {
        // Ensure we don't split inside "on top of both of those"
        const candidate = andSepMatch[0];
        if (kind === null || kind === 'all') {
          kind = 'all';
          parts.push(text.slice(lastIdx, i).trim());
          i += candidate.length;
          lastIdx = i;
          continue;
        }
      }

      // ", or " or " or " — guard against "X or more", "X or less", "missing or null"
      const orSepMatch = /^(?:,\s*or\s+|\s+or\s+)/i.exec(text.slice(i));
      if (orSepMatch && i > 0) {
        const after = lower.slice(i + orSepMatch[0].length);
        const before = lower.slice(Math.max(0, i - 12), i);
        const isIdiomOr =
          /^(?:more\b|less\b|null\b)/.test(after) ||
          /\bmissing$/.test(before) ||
          isInsideValueList(text, i);

        if (!isIdiomOr && (kind === null || kind === 'any')) {
          kind = 'any';
          parts.push(text.slice(lastIdx, i).trim());
          i += orSepMatch[0].length;
          lastIdx = i;
          continue;
        }
      }
    } else {
      // Inside a nested `both` or `either`, consume matching `and`/`or` to decrement groupDepth
      const nestedSep = /^(?:,?\s+and\s+|,?\s+or\s+)/i.exec(text.slice(i));
      if (nestedSep) {
        const after = lower.slice(i + nestedSep[0].length);
        const before = lower.slice(Math.max(0, i - 12), i);
        const isIdiomOr =
          /^(?:more\b|less\b|null\b)/.test(after) ||
          /\bmissing$/.test(before) ||
          isInsideValueList(text, i);
        if (!isIdiomOr) {
          groupDepth--;
        }
        i += nestedSep[0].length;
        continue;
      }
    }

    i++;
  }

  if (kind === null) return null;
  parts.push(text.slice(lastIdx).trim());
  return { kind, parts: parts.filter((p) => p.length > 0) };
}

function startsWithValueListItem(slice: string): boolean {
  const s = slice.trim();
  if (/^__LIT_\d+__(?:\b|$)/.test(s)) return true;
  if (/^-?\d+(?:\s+(?:Taka|minutes?|days?|times?))?(?:\b|$)/i.test(s)) return true;
  if (/^(?:true|false|null)\b/i.test(s)) return true;
  if (/^the\s+(?:number\s+-?\d+|string\s+__LIT_\d+__|boolean\s+(?:true|false))\b/i.test(s)) {
    return true;
  }
  if (
    /^(?:npsb|beftn|rtgs|internal(?:\s+transfer)?|online|pos|point\s+of\s+sale|fraud|legit|students?|salaried(?:\s+customers?)?|business(?:\s+customers?)?|elderly(?:\s+customers?)?|expat\s+family(?:\s+customers?)?|general(?:\s+customers?)?|aged\s+60\s+or\s+more|(?:aged\s+)?\d{2}-\d{2}|60\+|(?:an?\s+)?(?:transfer|mfs\s+cash-?out|card\s+payment|bill\s+payment|salary\s+credit|incoming\s+remittance|login|sim\s+swap|device\s+change|password\s+reset|beneficiary\s+add|analyst\s+verdict))(?=\s*(?:,|\bor\b|$))/i.test(
      s,
    )
  ) {
    return true;
  }
  return false;
}

function isInsideValueList(text: string, pos: number): boolean {
  const before = text.slice(0, pos).toLowerCase();
  const lastListOp = Math.max(
    before.lastIndexOf('is one of'),
    before.lastIndexOf('is none of'),
    before.lastIndexOf('contains any of'),
  );
  if (lastListOp === -1) return false;

  const tail = text.slice(pos);
  // Value lists never join items with ", and" or " and ".
  if (/^,?\s*and\b/i.test(tail)) return false;

  const afterSep = tail.replace(/^,\s*(?:or\s+)?|^\s*or\s+/i, '');
  if (afterSep === tail) return false;

  // Ensure there is no other condition operator between lastListOp and pos.
  const between = before.slice(lastListOp);
  if (/\b(?:is\s+missing|is\s+equal\s+to|equals|is\s+not\s+equal\s+to|is\s+something\s+other\s+than)\b/.test(between)) {
    return false;
  }

  return startsWithValueListItem(afterSep);
}

function splitColonListItems(body: string, kind: 'all' | 'any'): string[] {
  const items: string[] = [];
  let lastIdx = 0;
  let groupDepth = 0;
  let i = 0;
  const lower = body.toLowerCase();

  while (i < body.length) {
    if (body[i] === '_' && /^__(?:LIT|PAR)_\d+__/.test(body.slice(i))) {
      const m = /^__(?:LIT|PAR)_\d+__/.exec(body.slice(i))!;
      i += m[0].length;
      continue;
    }

    if (
      (i === 0 || /\W/.test(lower[i - 1]!)) &&
      (lower.startsWith('both', i) || lower.startsWith('either', i))
    ) {
      const len = lower.startsWith('both', i) ? 4 : 6;
      if (/\W/.test(lower[i + len] ?? ' ')) {
        groupDepth++;
        i += len;
        continue;
      }
    }

    if (groupDepth > 0) {
      const nestedSep = /^(?:,?\s+and\s+|,?\s+or\s+)/i.exec(body.slice(i));
      if (nestedSep) {
        const after = lower.slice(i + nestedSep[0].length);
        const before = lower.slice(Math.max(0, i - 12), i);
        if (!/^(?:more|less|null)\b/.test(after) && !/\bmissing$/.test(before)) {
          groupDepth--;
        }
        i += nestedSep[0].length;
        continue;
      }
      i++;
      continue;
    }

    // At groupDepth === 0, check ", and ", ", or ", ", " (outside value lists)
    const sepRegex =
      kind === 'all'
        ? /^(?:,\s*and\s+|,\s*(?!ignoring\s+case\b))/i
        : /^(?:,\s*or\s+|,\s*(?!ignoring\s+case\b))/i;
    const sepMatch = sepRegex.exec(body.slice(i));
    if (sepMatch && !isInsideValueList(body, i)) {
      items.push(body.slice(lastIdx, i).trim());
      i += sepMatch[0].length;
      lastIdx = i;
      continue;
    }

    i++;
  }

  items.push(body.slice(lastIdx).trim());
  return items.filter((item) => item.length > 0);
}

function parseConditionRecursive(
  expr: string,
  literals: string[],
  parens: string[],
  depth: number,
): ConditionNode {
  if (depth > 20) {
    throw new CompilationError('Condition nesting too deep');
  }

  const s = expr.trim().replace(/^[,\s]+|[,\s]+$/g, '');
  if (s.length === 0) {
    throw new CompilationError('Empty condition expression');
  }

  // Empty groups (§1.7)
  if (
    /^all\s+of\s+an\s+empty\s+list\s+of\s+conditions(?:\s+are\s+met)?(?:\s*,\s*which\s+is\s+always\s+true)?$/i.test(
      s,
    )
  ) {
    return { all: [] };
  }
  if (
    /^any(?:\s+one)?\s+of\s+an\s+empty\s+list\s+of\s+conditions(?:\s+(?:is|are)\s+met)?(?:\s*,\s*which\s+is\s+never\s+true)?$/i.test(
      s,
    )
  ) {
    return { any: [] };
  }

  // Colon-introduced `all` group: "all of these: ...", "three things come together: ..."
  const allColonMatch =
    /^(?:all\s+of\s+(?:these|the\s+following)|(?:two|three|four|five|six|seven|eight|nine|ten|\d+)\s+things(?:\s+come\s+together)?)\s*:\s*([\s\S]+)$/i.exec(
      s,
    );
  if (allColonMatch) {
    const items = splitColonListItems(allColonMatch[1]!, 'all');
    if (items.length === 0) return { all: [] };
    return {
      all: items.map((item) => parseConditionRecursive(item, literals, parens, depth + 1)),
    };
  }

  // Colon-introduced `any` group: "any one of these: ...", "any of these: ..."
  const anyColonMatch =
    /^(?:any(?:\s+one)?\s+of\s+(?:these|the\s+following))\s*:\s*([\s\S]+)$/i.exec(s);
  if (anyColonMatch) {
    const items = splitColonListItems(anyColonMatch[1]!, 'any');
    if (items.length === 0) return { any: [] };
    return {
      any: items.map((item) => parseConditionRecursive(item, literals, parens, depth + 1)),
    };
  }

  // Split top-level combinators (e.g. "A, and B, and on top of both of those C")
  const topSplit = splitTopLevelCombinators(s);
  if (topSplit && topSplit.parts.length > 1) {
    const children = topSplit.parts.map((part) =>
      parseConditionRecursive(part, literals, parens, depth + 1),
    );
    return topSplit.kind === 'all' ? { all: children } : { any: children };
  }

  // Negation: "it is not the case that ..."
  const notMatch = /^it\s+is\s+not\s+the\s+case\s+that(?:\s*[,:]\s*|\s+)([\s\S]+)$/i.exec(s);
  if (notMatch) {
    return {
      not: parseConditionRecursive(notMatch[1]!, literals, parens, depth + 1),
    };
  }

  // "both X and Y"
  const bothMatch = /^both\s+([\s\S]+)$/i.exec(s);
  if (bothMatch) {
    const innerSplit = splitTopLevelCombinators(bothMatch[1]!);
    if (innerSplit && innerSplit.kind === 'all' && innerSplit.parts.length >= 2) {
      return {
        all: innerSplit.parts.map((part) =>
          parseConditionRecursive(part, literals, parens, depth + 1),
        ),
      };
    }
    throw new CompilationError(`Invalid "both ... and ..." grouping: "${s}"`);
  }

  // "either X or Y"
  const eitherMatch = /^either\s+([\s\S]+)$/i.exec(s);
  if (eitherMatch) {
    const innerSplit = splitTopLevelCombinators(eitherMatch[1]!);
    if (innerSplit && innerSplit.kind === 'any' && innerSplit.parts.length >= 2) {
      return {
        any: innerSplit.parts.map((part) =>
          parseConditionRecursive(part, literals, parens, depth + 1),
        ),
      };
    }
    throw new CompilationError(`Invalid "either ... or ..." grouping: "${s}"`);
  }

  return parseLeafCondition(s, literals, parens);
}

export function parseConditionText(maskedConditionText: string, literals: string[]): ConditionNode {
  const { text, parens } = protectParentheses(maskedConditionText);
  return parseConditionRecursive(text, literals, parens, 0);
}
