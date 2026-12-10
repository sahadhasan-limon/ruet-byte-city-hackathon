import { CompilationError } from '../compiler/outcomeParser.js';
import { compileRuleset } from '../compiler/ruleCompiler.js';
import { insertEventResponse, insertSessionEvent } from '../db/eventRepo.js';
import {
  insertSession,
  insertSessionAccounts,
  updateSessionRuleset,
  type DbClient,
  type SessionRow,
} from '../db/sessionRepo.js';
import { executeMoneyPipeline, type MoneyEvent } from '../engine/bankPipeline.js';
import { handleAnalystVerdict } from '../engine/verdictHandler.js';
import {
  MONEY_IN_TYPES,
  MONEY_OUT_TYPES,
  type NightWatchEvent,
  type SessionStartEvent,
} from '../types/events.js';
import type { DecideSuccessResponse, ErrorResponse } from '../types/responses.js';
import type { CompiledRuleset } from '../types/rules.js';

export const ACK_RESPONSE: DecideSuccessResponse = {
  decision: 'ACK',
  reason_codes: ['NONE'],
  matched_rules: [],
  actions: [],
};

export interface ExecutionOutcome {
  status: number;
  body: DecideSuccessResponse | ErrorResponse;
}

export async function executeSessionStart(
  db: DbClient,
  event: SessionStartEvent,
  payloadHash: string,
): Promise<ExecutionOutcome> {
  let compiledRuleset: CompiledRuleset;
  let compilationFailed = false;

  try {
    compiledRuleset = compileRuleset(event.config.rules);
  } catch (err) {
    if (!(err instanceof CompilationError)) throw err;
    compilationFailed = true;
    compiledRuleset = {
      version: event.config.rules.version,
      default: event.config.rules.default,
      rules: [],
    };
  }

  await insertSession(db, {
    sessionId: event.session_id,
    nightStart: event.config.night_start,
    nightEnd: event.config.night_end,
    holdCapacityPerHour: event.config.hold_capacity_per_hour,
    gapTimeoutMs: event.config.gap_timeout_ms,
    activeRuleset: compiledRuleset,
  });

  await insertSessionAccounts(db, event.session_id, event.config.accounts);

  if (compilationFailed) {
    const errorBody: ErrorResponse = { error: 'COMPILATION_FAILED' };
    await insertEventResponse(db, {
      sessionId: event.session_id,
      seq: event.seq,
      outcomeState: 'FAILED_422',
      payloadHash,
      httpStatus: 422,
      responseJson: errorBody,
    });
    return { status: 422, body: errorBody };
  }

  await insertSessionEvent(db, event);
  await insertEventResponse(db, {
    sessionId: event.session_id,
    seq: event.seq,
    outcomeState: 'DECIDED',
    payloadHash,
    httpStatus: 200,
    responseJson: ACK_RESPONSE,
  });
  return { status: 200, body: ACK_RESPONSE };
}

export async function executeInOrderEvent(
  db: DbClient,
  session: SessionRow,
  event: NightWatchEvent,
  payloadHash: string,
): Promise<ExecutionOutcome> {
  if (event.type === 'RULES_UPDATE') {
    try {
      const compiled = compileRuleset(event.rules);
      await updateSessionRuleset(db, session.session_id, compiled);
      session.active_ruleset_json = compiled;
      await insertSessionEvent(db, event);
      await insertEventResponse(db, {
        sessionId: session.session_id,
        seq: event.seq,
        outcomeState: 'DECIDED',
        payloadHash,
        httpStatus: 200,
        responseJson: ACK_RESPONSE,
      });
      return { status: 200, body: ACK_RESPONSE };
    } catch (err) {
      if (!(err instanceof CompilationError)) throw err;
      const errorBody: ErrorResponse = { error: 'COMPILATION_FAILED' };
      await insertEventResponse(db, {
        sessionId: session.session_id,
        seq: event.seq,
        outcomeState: 'FAILED_422',
        payloadHash,
        httpStatus: 422,
        responseJson: errorBody,
      });
      return { status: 422, body: errorBody };
    }
  }

  if (MONEY_IN_TYPES.has(event.type) || MONEY_OUT_TYPES.has(event.type)) {
    const responseBody = await executeMoneyPipeline(db, session, event as MoneyEvent);
    await insertSessionEvent(db, event);
    await insertEventResponse(db, {
      sessionId: session.session_id,
      seq: event.seq,
      outcomeState: 'DECIDED',
      payloadHash,
      httpStatus: 200,
      responseJson: responseBody,
    });
    return { status: 200, body: responseBody };
  }

  if (event.type === 'ANALYST_VERDICT') {
    await handleAnalystVerdict(db, event);
  }

  await insertSessionEvent(db, event);
  await insertEventResponse(db, {
    sessionId: session.session_id,
    seq: event.seq,
    outcomeState: 'DECIDED',
    payloadHash,
    httpStatus: 200,
    responseJson: ACK_RESPONSE,
  });
  return { status: 200, body: ACK_RESPONSE };
}
