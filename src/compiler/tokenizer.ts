export interface ExtractedLiterals {
  maskedText: string;
  literals: string[];
}

/**
 * Replaces double-quoted string literals with placeholders (__LIT_0__, ...)
 * while preserving exact case, spacing, and Unicode characters (e.g. Bangla) inside quotes.
 */
export function extractQuotedLiterals(input: string): ExtractedLiterals {
  const literals: string[] = [];
  let maskedText = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '"') {
      let end = i + 1;
      let literal = '';
      let closed = false;
      while (end < input.length) {
        const cur = input[end];
        if (cur === '\\' && end + 1 < input.length) {
          const next = input[end + 1];
          if (next === '"' || next === '\\') {
            literal += next;
            end += 2;
            continue;
          }
        }
        if (cur === '"') {
          closed = true;
          end += 1;
          break;
        }
        literal += cur;
        end += 1;
      }
      if (!closed) {
        throw new Error('Unterminated double-quoted literal in rule text');
      }
      const token = `__LIT_${literals.length}__`;
      literals.push(literal);
      maskedText += token;
      i = end;
    } else {
      maskedText += ch;
      i += 1;
    }
  }

  return { maskedText, literals };
}

export function normalizeRuleWhitespace(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveLiteralToken(token: string, literals: string[]): string | null {
  const match = /^__LIT_(\d+)__$/.exec(token.trim());
  if (!match) return null;
  const idx = Number(match[1]);
  return literals[idx] ?? null;
}
