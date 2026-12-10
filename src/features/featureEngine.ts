import { collectEnabledFactKeywords } from '../compiler/ruleCompiler.js';
import type { NightWatchEvent } from '../types/events.js';
import type { FactValue } from '../types/responses.js';
import type { CompiledRuleset } from '../types/rules.js';
import { parseDhakaTimestampMs } from '../validation/eventValidator.js';
import { computeBuiltinFact, type BuiltinFactContext } from './builtinFacts.js';
import { FEATURE_SPEC_MAP, type FeatureKeyKind, type FeatureSpec } from './featureRegistry.js';

function extractKey(event: NightWatchEvent, key: FeatureKeyKind): string | null {
  switch (key) {
    case 'account_id':
      return 'account_id' in event ? event.account_id : null;
    case 'customer_id':
      return 'customer' in event ? event.customer.id : null;
    case 'card_id':
      return event.type === 'CARD_TXN' ? event.card_id : null;
    case 'device_id':
      return 'device_id' in event ? event.device_id : null;
    case 'counterparty_account_id':
      return event.type === 'TRANSFER' ? event.counterparty.account_id : null;
  }
}

function computeFeature(
  spec: FeatureSpec,
  currentEvent: NightWatchEvent,
  history: NightWatchEvent[],
): FactValue {
  const currentKey = extractKey(currentEvent, spec.key);
  // Rule Language §1.6 item 3: if current event has no value at the feature's key, feature is missing (null).
  if (currentKey === null) {
    return null;
  }

  const currentTsMs = parseDhakaTimestampMs(currentEvent.ts);
  if (currentTsMs === null) return null;

  const minTsMs =
    spec.windowMinutes !== null ? currentTsMs - spec.windowMinutes * 60_000 : -Infinity;

  const candidates = spec.inclusive ? [...history, currentEvent] : history;
  const matching: NightWatchEvent[] = [];

  for (const ev of candidates) {
    if (!spec.eventTypes.has(ev.type)) continue;
    const evKey = extractKey(ev, spec.key);
    if (evKey === null || evKey !== currentKey) continue;

    if (spec.windowMinutes !== null) {
      const evTsMs = parseDhakaTimestampMs(ev.ts);
      if (evTsMs === null || evTsMs < minTsMs || evTsMs > currentTsMs) continue;
    }

    if (spec.filter && !spec.filter(ev)) continue;
    matching.push(ev);
  }

  switch (spec.metric.kind) {
    case 'count':
      return matching.length;

    case 'sum_amount': {
      if (matching.length === 0) return 0;
      let total = 0n;
      for (const ev of matching) {
        if ('amount' in ev && typeof ev.amount === 'number' && Number.isInteger(ev.amount)) {
          total += BigInt(ev.amount);
        }
      }
      return Number(total);
    }

    case 'max_amount': {
      let maxVal: number | null = null;
      for (const ev of matching) {
        if ('amount' in ev && typeof ev.amount === 'number') {
          if (maxVal === null || ev.amount > maxVal) {
            maxVal = ev.amount;
          }
        }
      }
      return maxVal;
    }

    case 'distinct': {
      const seen = new Set<string>();
      for (const ev of matching) {
        const val = spec.metric.extract(ev);
        if (val !== undefined && val !== null) {
          seen.add(`${typeof val}:${String(val)}`);
        }
      }
      return seen.size;
    }

    case 'latest_field': {
      if (matching.length === 0) return null;
      const latest = matching[matching.length - 1]!;
      const extracted = spec.metric.extract(latest);
      return extracted === undefined ? null : extracted;
    }

    case 'mins_since': {
      if (matching.length === 0) return null;
      const latest = matching[matching.length - 1]!;
      const prevTsMs = parseDhakaTimestampMs(latest.ts);
      if (prevTsMs === null) return null;
      return Math.floor((currentTsMs - prevTsMs) / 60_000);
    }
  }
}

/**
 * Computes every built-in fact and f.* feature read by enabled rules of the live ruleset.
 * Does not include event.* fields, disabled rules' facts, or unread features.
 */
export function computeFactsForRuleset(
  ruleset: CompiledRuleset,
  currentEvent: NightWatchEvent,
  ctx: BuiltinFactContext,
): Record<string, FactValue> {
  const keys = collectEnabledFactKeywords(ruleset);
  const facts: Record<string, FactValue> = {};

  for (const key of keys) {
    const featureSpec = FEATURE_SPEC_MAP.get(key);
    if (featureSpec) {
      facts[key] = computeFeature(featureSpec, currentEvent, ctx.history);
    } else {
      facts[key] = computeBuiltinFact(key, currentEvent, ctx);
    }
  }

  return facts;
}
