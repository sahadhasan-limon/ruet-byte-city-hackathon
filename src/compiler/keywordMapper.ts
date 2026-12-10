export interface MappedFact {
  fact: string;
  isKnown: boolean;
}

export const BUILTIN_FACT_KEYWORDS = new Set<string>([
  'account.balance',
  'txn.hour',
  'txn.geo_is_home',
  'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new',
  'counterparty.first_seen_days',
  'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add',
]);

export const EVENT_FIELD_KEYWORDS = new Set<string>([
  'event.type',
  'event.amount',
  'event.account_id',
  'event.customer.id',
  'event.customer.segment',
  'event.customer.age_band',
  'event.customer.account_age_days',
  'event.customer.last_active_days',
  'event.customer.avg_monthly_out',
  'event.customer.home_geo',
  'event.geo',
  'event.device_id',
  'event.rail',
  'event.memo',
  'event.counterparty.account_id',
  'event.counterparty.bank',
  'event.counterparty.name',
  'event.counterparty.first_seen',
  'event.agent_id',
  'event.card_id',
  'event.merchant.id',
  'event.merchant.category',
  'event.merchant.country',
  'event.entry_mode',
  'event.biller_category',
  'event.source',
  'event.source_country',
  'event.success',
  'event.old_device_id',
  'event.new_device_id',
  'event.method',
  'event.beneficiary.account_id',
  'event.beneficiary.bank',
  'event.beneficiary.name',
  'event.ref_seq',
  'event.verdict',
]);

export const FEATURE_KEYWORDS = new Set<string>([
  'f.agents_90m',
  'f.bills_20m',
  'f.card_30m',
  'f.card_cnt_5m',
  'f.card_count_10m',
  'f.card_max_120m',
  'f.card_max_30m',
  'f.card_txn_15m',
  'f.cash_count_60m',
  'f.cash_max_45m',
  'f.cashouts_10m',
  'f.cp_senders_30m',
  'f.cust_amt_60m',
  'f.dev_big_60m',
  'f.dev_fail_30m',
  'f.dev_people_60m',
  'f.devices_60m',
  'f.failed_25m',
  'f.failed_logins_20m',
  'f.failed_logins_30m',
  'f.failed_logins_45m',
  'f.failed_logins_60m',
  'f.last_memo',
  'f.last_out_memo',
  'f.last_reset_method',
  'f.mins_since_device_change',
  'f.mins_since_fail',
  'f.mins_since_login',
  'f.mins_since_out',
  'f.mins_since_reset',
  'f.mins_since_sim_swap',
  'f.new_device',
  'f.out_cnt_60m',
  'f.out_count_10m',
  'f.out_count_15m',
  'f.out_count_20m',
  'f.out_count_25m',
  'f.out_count_30m',
  'f.out_new_sum_90m',
  'f.out_sum_30m_inc',
  'f.out_sum_15m',
  'f.out_sum_30m',
  'f.out_sum_60m',
  'f.out_sum_90m',
  'f.payers_60m',
  'f.senders_15m',
  'f.senders_to_cp_60m',
  'f.small_card_10m',
  'f.tr_max_60m',
]);

export function isOfficialFactKeyword(fact: string): boolean {
  return (
    BUILTIN_FACT_KEYWORDS.has(fact) ||
    EVENT_FIELD_KEYWORDS.has(fact) ||
    FEATURE_KEYWORDS.has(fact)
  );
}

function unknownFact(phrase: string): MappedFact {
  const slug = phrase
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return { fact: `__unknown__.${slug || 'fact'}`, isKnown: false };
}

function extractWindowMinutes(s: string): number | null {
  const m =
    /\b(?:in\s+the|over\s+the|within\s+the|during\s+the|last|past)\s+(\d+)\s+minutes?\b/.exec(
      s,
    ) ?? /\b(\d+)\s+minutes?\s+before\b/.exec(s);
  return m ? Number(m[1]) : null;
}

function isInclusiveMention(s: string): boolean {
  return (
    /\b(?:current|this)\s+(?:event|one|transaction|payment|transfer|cash-out)\s+(?:also\s+)?counts?\b/.test(
      s,
    ) ||
    /\bincluding\s+(?:this|the\s+current)\b/.test(s) ||
    /\bcounts?\s+as\s+well\b/.test(s)
  );
}

function isExplicitlyExclusive(s: string): boolean {
  return /\b(?:current|this)\s+(?:event|one|transaction|payment|transfer|cash-out)\s+does\s+not\s+count\b|\bdoes\s+not\s+count\b/.test(
    s,
  );
}

function hasOutgoingList(s: string): boolean {
  return (
    /\boutgoing\s+payments?\b/.test(s) ||
    (/\btransfers?\b/.test(s) &&
      /\bmfs\s+cash-?outs?\b/.test(s) &&
      /\bcard\s+payments?\b/.test(s) &&
      /\bbill\s+payments?\b/.test(s))
  );
}

function tryMapFeature(s: string): MappedFact | null {
  const windowMins = extractWindowMinutes(s);
  const inclusive = isInclusiveMention(s);
  const explicitlyExclusive = isExplicitlyExclusive(s);

  // 1. Minutes-since features & built-in beneficiary-add minutes
  if (
    /\b(?:full\s+)?minutes?\s+(?:that\s+had\s+passed\s+)?since\b/.test(s) ||
    /\bminutes?\s+ago\b/.test(s)
  ) {
    if (/\bbeneficiary\b/.test(s)) {
      return { fact: 'counterparty.mins_since_beneficiary_add', isKnown: true };
    }
    if (/\bsim\s+swap/.test(s)) {
      return { fact: 'f.mins_since_sim_swap', isKnown: true };
    }
    if (/\bdevice\s+change/.test(s)) {
      return { fact: 'f.mins_since_device_change', isKnown: true };
    }
    if (/\bpassword\s+reset/.test(s)) {
      return { fact: 'f.mins_since_reset', isKnown: true };
    }
    if (/\bfailed\s+log\s*in|\blog\s*in.*(?:failed|did\s+not\s+work|unsuccessful|success\s+equals\s+false)/.test(s)) {
      return { fact: 'f.mins_since_fail', isKnown: true };
    }
    if (/\b(?:succeeded|successful|worked|success\s+equals\s+true).*log\s*in|\blog\s*in.*(?:succeeded|worked|success\s+equals\s+true)/.test(s)) {
      return { fact: 'f.mins_since_login', isKnown: true };
    }
    if (hasOutgoingList(s)) {
      return { fact: 'f.mins_since_out', isKnown: true };
    }
    return unknownFact(s);
  }

  // 2. Latest-event lookup features (no window)
  if (/\b(?:latest|last)\b/.test(s) && windowMins === null) {
    if (/\bmemo\b/.test(s)) {
      if (/\bmfs\s+cash-?outs?\b/.test(s)) {
        return { fact: 'f.last_out_memo', isKnown: true };
      }
      if (/\btransfers?\b/.test(s)) {
        return { fact: 'f.last_memo', isKnown: true };
      }
    }
    if (/\bpassword\s+reset\b/.test(s) && /\bmethod\b/.test(s)) {
      return { fact: 'f.last_reset_method', isKnown: true };
    }
    if (/\bdevice\s+change\b/.test(s) && /\bnew\s+device\b/.test(s)) {
      return { fact: 'f.new_device', isKnown: true };
    }
  }

  if (windowMins === null) {
    return null;
  }

  // 3. Distinct counts ("number of different ...")
  if (/\bnumber\s+of\s+different\b|\bdistinct\b|\bunique\b/.test(s)) {
    if (/\bagents?\b/.test(s) && /\bmfs\s+cash-?outs?\b/.test(s)) {
      return windowMins === 90 && !explicitlyExclusive
        ? { fact: 'f.agents_90m', isKnown: true }
        : unknownFact(s);
    }
    if (/\bdevices?\b/.test(s) && /\blog\s*ins?\b/.test(s) && /\bcustomer\b/.test(s)) {
      return windowMins === 60 && !inclusive
        ? { fact: 'f.devices_60m', isKnown: true }
        : unknownFact(s);
    }
    if (/\bcustomers?\b/.test(s) && /\bdevice\b/.test(s)) {
      return windowMins === 60 && !inclusive
        ? { fact: 'f.dev_people_60m', isKnown: true }
        : unknownFact(s);
    }
    if (/\b(?:accounts?|senders?|payers?)\b/.test(s) && /\b(?:payee|counterparty)\b/.test(s)) {
      if (windowMins === 15 && !explicitlyExclusive) return { fact: 'f.senders_15m', isKnown: true };
      if (windowMins === 30 && !explicitlyExclusive) return { fact: 'f.cp_senders_30m', isKnown: true };
      if (windowMins === 60 && inclusive) return { fact: 'f.senders_to_cp_60m', isKnown: true };
      if (windowMins === 60 && !inclusive) return { fact: 'f.payers_60m', isKnown: true };
      return unknownFact(s);
    }
    return unknownFact(s);
  }

  // 4. Max / Largest amount
  if (/\blargest\b|\bmax(?:imum)?\b/.test(s)) {
    if (/\bcard\s+payments?\b|\bsame\s+card\b/.test(s)) {
      if (windowMins === 120 && !explicitlyExclusive) return { fact: 'f.card_max_120m', isKnown: true };
      if (windowMins === 30 && !inclusive) return { fact: 'f.card_max_30m', isKnown: true };
      return unknownFact(s);
    }
    if (/\bmfs\s+cash-?outs?\b/.test(s)) {
      return windowMins === 45
        ? { fact: 'f.cash_max_45m', isKnown: true }
        : unknownFact(s);
    }
    if (/\btransfers?\b/.test(s)) {
      return windowMins === 60
        ? { fact: 'f.tr_max_60m', isKnown: true }
        : unknownFact(s);
    }
    return unknownFact(s);
  }

  // 5. Sums ("sum of ... amount")
  if (/\bsum\b|\btotal\s+amount\b/.test(s)) {
    if (/\btransfers?\s+or\s+log\s*ins?\b|\blog\s*ins?\s+or\s+transfers?\b/.test(s)) {
      return windowMins === 60
        ? { fact: 'f.cust_amt_60m', isKnown: true }
        : unknownFact(s);
    }
    if (
      /\btransfers?\b/.test(s) &&
      /\bfirst\s+paid\b|\bnever\s+paid\b|\bfirst_seen\b|\bnew\s+payees?\b/.test(s)
    ) {
      return windowMins === 90
        ? { fact: 'f.out_new_sum_90m', isKnown: true }
        : unknownFact(s);
    }
    if (hasOutgoingList(s)) {
      if (windowMins === 30 && inclusive) return { fact: 'f.out_sum_30m_inc', isKnown: true };
      if (!inclusive && [15, 30, 60, 90].includes(windowMins)) {
        return { fact: `f.out_sum_${windowMins}m`, isKnown: true };
      }
      return unknownFact(s);
    }
    return unknownFact(s);
  }

  // 6. Counts
  if (hasOutgoingList(s)) {
    if (!inclusive && [10, 15, 20, 25, 30].includes(windowMins)) {
      return { fact: `f.out_count_${windowMins}m`, isKnown: true };
    }
    if (!inclusive && windowMins === 60) {
      return { fact: 'f.out_cnt_60m', isKnown: true };
    }
    return unknownFact(s);
  }

  if (/\bbill\s+payments?\b/.test(s)) {
    return windowMins === 20 ? { fact: 'f.bills_20m', isKnown: true } : unknownFact(s);
  }

  if (/\bcard\s+payments?\b/.test(s)) {
    if (/\b100\b/.test(s) && /\bat\s+most\b|\b100\s+or\s+less\b/.test(s)) {
      return windowMins === 10 ? { fact: 'f.small_card_10m', isKnown: true } : unknownFact(s);
    }
    if (windowMins === 5) return { fact: 'f.card_cnt_5m', isKnown: true };
    if (windowMins === 10) return { fact: 'f.card_count_10m', isKnown: true };
    if (windowMins === 15) return { fact: 'f.card_txn_15m', isKnown: true };
    if (windowMins === 30) return { fact: 'f.card_30m', isKnown: true };
    return unknownFact(s);
  }

  if (/\btransfers?\s+or\s+mfs\s+cash-?outs?\b|\bmfs\s+cash-?outs?\s+or\s+transfers?\b/.test(s)) {
    if (/\b10000\b/.test(s) && /\bsame\s+device\b/.test(s)) {
      return windowMins === 60 ? { fact: 'f.dev_big_60m', isKnown: true } : unknownFact(s);
    }
    return unknownFact(s);
  }

  if (/\bmfs\s+cash-?outs?\b/.test(s)) {
    if (/\bsame\s+customer\b/.test(s)) {
      return windowMins === 60 ? { fact: 'f.cash_count_60m', isKnown: true } : unknownFact(s);
    }
    if (/\bsame\s+account\b/.test(s)) {
      return windowMins === 10 ? { fact: 'f.cashouts_10m', isKnown: true } : unknownFact(s);
    }
    return unknownFact(s);
  }

  if (/\blog\s*ins?\b|\bfailed\s+to\s+log\s*in\b/.test(s)) {
    if (/\bfail|\bsuccess\s+equals\s+false\b|\bunsuccessful\b/.test(s)) {
      if (/\bsame\s+device\b/.test(s)) {
        return windowMins === 30 ? { fact: 'f.dev_fail_30m', isKnown: true } : unknownFact(s);
      }
      if (windowMins === 25) return { fact: 'f.failed_25m', isKnown: true };
      if ([20, 30, 45, 60].includes(windowMins)) {
        return { fact: `f.failed_logins_${windowMins}m`, isKnown: true };
      }
    }
    return unknownFact(s);
  }

  return unknownFact(s);
}

/**
 * Maps a natural-English subject phrase (after quote-masking) to its exact Keyword Table key.
 * Unknown concepts or unlisted windows map to a non-table fact so they evaluate as missing (null).
 */
export function mapSubjectToFact(rawPhrase: string): MappedFact {
  const s = rawPhrase.toLowerCase().replace(/\s+/g, ' ').trim();

  // Check feature patterns first (since they often contain event/field words inside filters)
  const featureMatch = tryMapFeature(s);
  if (featureMatch) {
    return featureMatch;
  }

  // Built-in facts
  if (
    /\bavailable\s+balance\b|\bcould\s+still\s+spend\b|\baccount\s+balance\b/.test(s)
  ) {
    return { fact: 'account.balance', isKnown: true };
  }
  if (/\bhour\b.*\bdhaka\b|\bdhaka\s+hour\b/.test(s)) {
    return { fact: 'txn.hour', isKnown: true };
  }
  if (
    /\bwhether\s+(?:the\s+)?(?:geo|location)\s+is\s+(?:the\s+customer'?s\s+)?home\b|\bgeo\s+is\s+(?:the\s+customer'?s\s+)?home\b/.test(
      s,
    )
  ) {
    return { fact: 'txn.geo_is_home', isKnown: true };
  }
  if (
    /\bpercent(?:age)?\s+of\s+(?:the\s+)?(?:customer'?s\s+)?(?:average|avg)\s+monthly\b|\bamount\s+as\s+a\s+percent/.test(
      s,
    )
  ) {
    return { fact: 'txn.amount_pct_of_monthly_avg', isKnown: true };
  }
  if (/\bwhether\s+(?:the\s+)?payee\s+is\s+new\b|\bpayee\s+is\s+new\b/.test(s)) {
    return { fact: 'counterparty.is_new', isKnown: true };
  }
  if (
    /\bhow\s+many\s+days\s+ago\b.*\bfirst\s+paid\b|\bdays\s+since\s+first\s+paying\b/.test(s)
  ) {
    return { fact: 'counterparty.first_seen_days', isKnown: true };
  }
  if (/\bconfirmed\s+(?:this\s+payee\s+as\s+a\s+)?fraud(?:ster)?\b/.test(s)) {
    return { fact: 'counterparty.confirmed_fraud', isKnown: true };
  }

  // Event fields (36 keywords)
  if (/\b(?:the\s+)?event\s+type\b|\btype\s+of\s+(?:the\s+)?event\b/.test(s)) {
    return { fact: 'event.type', isKnown: true };
  }
  if (
    /\b(?:average|avg)\s+monthly\s+(?:outgoing|spend|out)\b/.test(s)
  ) {
    return { fact: 'event.customer.avg_monthly_out', isKnown: true };
  }
  if (
    /\b(?:the\s+)?(?:payment\s+|transaction\s+|transfer\s+)?amount\b/.test(s)
  ) {
    return { fact: 'event.amount', isKnown: true };
  }
  if (/\b(?:the\s+)?(?:payee|counterparty)'?s?\s+account\b/.test(s)) {
    return { fact: 'event.counterparty.account_id', isKnown: true };
  }
  if (/\b(?:the\s+)?(?:payee|counterparty)'?s?\s+bank\b/.test(s)) {
    return { fact: 'event.counterparty.bank', isKnown: true };
  }
  if (/\b(?:the\s+)?(?:payee|counterparty)'?s?\s+name\b/.test(s)) {
    return { fact: 'event.counterparty.name', isKnown: true };
  }
  if (/\bdate\s+(?:this\s+customer\s+)?first\s+paid\b|\bfirst\s+seen\s+date\b/.test(s)) {
    return { fact: 'event.counterparty.first_seen', isKnown: true };
  }
  if (/\b(?:saved\s+)?beneficiary'?s?\s+account\b/.test(s)) {
    return { fact: 'event.beneficiary.account_id', isKnown: true };
  }
  if (/\b(?:saved\s+)?beneficiary'?s?\s+bank\b/.test(s)) {
    return { fact: 'event.beneficiary.bank', isKnown: true };
  }
  if (/\b(?:saved\s+)?beneficiary'?s?\s+name\b/.test(s)) {
    return { fact: 'event.beneficiary.name', isKnown: true };
  }
  if (/\bcustomer'?s?\s+segment\b|\bsegment\b/.test(s)) {
    return { fact: 'event.customer.segment', isKnown: true };
  }
  if (/\bage\s+band\b/.test(s)) {
    return { fact: 'event.customer.age_band', isKnown: true };
  }
  if (
    /\baccount\s+age\b|\bdays\s+since\s+(?:the\s+)?account\s+was\s+opened\b/.test(s)
  ) {
    return { fact: 'event.customer.account_age_days', isKnown: true };
  }
  if (
    /\bdays\s+since\s+(?:the\s+customer\s+was\s+)?last\s+active\b|\binactive\s+days\b/.test(s)
  ) {
    return { fact: 'event.customer.last_active_days', isKnown: true };
  }
  if (/\bhome\s+(?:city|district|geo|location)\b|\busual\s+(?:city|district)\b/.test(s)) {
    return { fact: 'event.customer.home_geo', isKnown: true };
  }
  if (/\bcustomer'?s?\s+id\b|\bcustomer\s+identifier\b/.test(s)) {
    return { fact: 'event.customer.id', isKnown: true };
  }
  if (/\b(?:the\s+)?(?:customer'?s?\s+own\s+)?account(?:\s+id)?\b/.test(s)) {
    return { fact: 'event.account_id', isKnown: true };
  }
  if (/\bwhere\s+this\s+event\s+was\s+made\b|\b(?:city|district|location|geo)\s+(?:where|of)\s+(?:this|the)\s+event\b|\b(?:the\s+)?event\s+(?:geo|location)\b/.test(s)) {
    return { fact: 'event.geo', isKnown: true };
  }
  if (/\bold\s+device\b|\bdevice\s+before\b/.test(s)) {
    return { fact: 'event.old_device_id', isKnown: true };
  }
  if (/\bnew\s+device\b|\bdevice\s+after\b/.test(s)) {
    return { fact: 'event.new_device_id', isKnown: true };
  }
  if (/\b(?:the\s+)?device\s+(?:used|id)\b/.test(s)) {
    return { fact: 'event.device_id', isKnown: true };
  }
  if (/\b(?:the\s+)?(?:transfer\s+)?rail\b/.test(s)) {
    return { fact: 'event.rail', isKnown: true };
  }
  if (/\b(?:the\s+)?memo\b|\bfree\s+text\b/.test(s)) {
    return { fact: 'event.memo', isKnown: true };
  }
  if (/\b(?:the\s+)?(?:mfs\s+)?agent(?:\s+id)?\b/.test(s)) {
    return { fact: 'event.agent_id', isKnown: true };
  }
  if (/\b(?:the\s+)?card\s+(?:used|id)\b/.test(s)) {
    return { fact: 'event.card_id', isKnown: true };
  }
  if (/\bmerchant'?s?\s+category\b|\bwhat\s+the\s+merchant\s+sells\b/.test(s)) {
    return { fact: 'event.merchant.category', isKnown: true };
  }
  if (/\bmerchant'?s?\s+country\b/.test(s)) {
    return { fact: 'event.merchant.country', isKnown: true };
  }
  if (/\b(?:the\s+)?merchant(?:\s+id)?\b/.test(s)) {
    return { fact: 'event.merchant.id', isKnown: true };
  }
  if (/\bentry\s+mode\b|\bhow\s+the\s+card\s+was\s+used\b/.test(s)) {
    return { fact: 'event.entry_mode', isKnown: true };
  }
  if (/\bbiller\s+category\b|\bkind\s+of\s+bill\b/.test(s)) {
    return { fact: 'event.biller_category', isKnown: true };
  }
  if (/\bsalary\s+source\b|\bwho\s+paid\s+the\s+salary\b/.test(s)) {
    return { fact: 'event.source', isKnown: true };
  }
  if (/\b(?:remittance\s+)?source\s+country\b|\bwhere\s+the\s+remittance\s+came\s+from\b/.test(s)) {
    return { fact: 'event.source_country', isKnown: true };
  }
  if (/\bwhether\s+the\s+login\s+(?:worked|succeeded)\b|\blogin\s+success\b/.test(s)) {
    return { fact: 'event.success', isKnown: true };
  }
  if (/\bhow\s+the\s+password\s+was\s+reset\b|\breset\s+method\b/.test(s)) {
    return { fact: 'event.method', isKnown: true };
  }
  if (/\breferenced\s+seq\b|\bseq\s+of\s+the\s+earlier\s+event\b/.test(s)) {
    return { fact: 'event.ref_seq', isKnown: true };
  }
  if (/\banalyst\s+verdict\b|\bthe\s+verdict\b/.test(s)) {
    return { fact: 'event.verdict', isKnown: true };
  }

  return unknownFact(s);
}
