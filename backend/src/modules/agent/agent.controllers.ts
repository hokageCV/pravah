import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb } from '@/db';
import type { AppBindings } from '@/lib/types';
import { reserveModelCall } from './agent.admission';
import { type AgentConfig, agentConfig, estimatedCost } from './agent.config';
import { buildHabitContext, modelFacts } from './agent.context';
import { matchHabits, matchInput } from './agent.matches';
import { type AgentModel, createAgentModel } from './agent.model';
import {
  type AgentToolRecord,
  buildModelContext,
  type ModelContext,
  promptVersion,
  validAgentToolBatch,
  validAgentToolCall,
} from './agent.model-context';
import { groundObservation, renderAnalysis } from './agent.observations';
import { dispatchAgentTool } from './agent.tools';

const maxBodyBytes = 2048;
const maxQuestionBytes = 800;
const bodyTimeoutMs = 5_000;
const disclosurePath = '/agent/disclosure';
export const disclosure = {
  version: 'habit-analysis-openai-v2',
  provider: 'OpenAI',
  purpose: 'Analyze the recent logging pattern for one habit.',
  sends: [
    'The question you enter, as text. Leave out personal details you do not want to share.',
    'For the two preceding seven-day windows: the number of dates since habit creation in each window, the number of logged dates, and the number of dates at each level (A, B and C).',
    'Pravah’s analysis instructions, read-only tool definitions and expected response format. A second call may repeat the question and include tool requests and results for this same habit.',
  ],
  excludes:
    'Pravah does not attach your account or habit identifiers, name, description, goal details, creation timestamp, calendar dates, individual log entries or other habits.',
  processing:
    'Pravah requests that OpenAI not store the completion (store: false). OpenAI may retain API data under its data controls: https://platform.openai.com/docs/guides/your-data',
  optIn:
    'Consent applies to one request. Only submit consent: true with the current disclosureVersion after reading this disclosure and choosing to send the data. Ask again for each request.',
  maxBodyBytes,
  maxQuestionBytes,
};

const analysisInput = z.strictObject({
  habitId: z.number().int().positive(),
  question: z
    .string()
    .trim()
    .min(1)
    .refine(
      (question) =>
        new TextEncoder().encode(question).byteLength <= maxQuestionBytes,
    ),
  consent: z.literal(true),
  disclosureVersion: z.literal(disclosure.version),
});

async function readAgentBody<T>(request: Request, schema: z.ZodType<T>) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0];
  const encoding = request.headers.get('content-encoding');
  if (
    contentType?.trim().toLowerCase() !== 'application/json' ||
    (encoding && encoding.toLowerCase() !== 'identity')
  )
    return { status: 'unsupported' } as const;

  if (Number(request.headers.get('content-length')) > maxBodyBytes)
    return { status: 'too_large' } as const;

  const reader = request.body?.getReader();
  if (!reader) return { status: 'invalid' } as const;
  const buffer = new Uint8Array(maxBodyBytes);
  const deadline = AbortSignal.timeout(bodyTimeoutMs);
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  deadline.addEventListener('abort', cancel, { once: true });
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBodyBytes) {
        cancel();
        return { status: 'too_large' } as const;
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
    if (deadline.aborted) return { status: 'timeout' } as const;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      buffer.subarray(0, size),
    );
    const input = schema.safeParse(JSON.parse(text));
    return input.success
      ? ({ status: 'valid', input: input.data } as const)
      : ({ status: 'invalid' } as const);
  } catch {
    return { status: 'invalid' } as const;
  } finally {
    deadline.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export async function findHabitMatches(c: Context<AppBindings>) {
  if (!agentConfig(c.env))
    return c.json(
      { error: 'Habit analysis is unavailable' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  const body = await readAgentBody(c.req.raw, matchInput);
  if (body.status !== 'valid')
    return c.json(
      { error: 'Invalid habit search' },
      HttpStatusCodes.BAD_REQUEST,
    );
  const db = createDb(c.env);
  try {
    return c.json(
      await matchHabits(db, c.get('currentUser').id, body.input.name),
    );
  } finally {
    db.$client.close();
  }
}

export type AgentTrace = {
  requestId: string;
  model: string | null;
  promptVersion: string;
  contextBudget: ModelContext['budget'] | null;
  finalContextBudget: ModelContext['budget'] | null;
  latencyMs: number;
  inputTokens: number | null;
  inputTokenDelta: number | null;
  outputTokens: number | null;
  estimatedCostMicroUsd: number | null;
  reservedMicroUsd: number | null;
  outcome: string;
};

function recordUsage(
  trace: AgentTrace,
  config: AgentConfig,
  budget: ModelContext['budget'],
  reservation: number,
  result: Awaited<ReturnType<AgentModel>>,
) {
  const { inputTokens, outputTokens } = result.usage ?? {};
  const input =
    inputTokens !== undefined &&
    Number.isSafeInteger(inputTokens) &&
    inputTokens > 0
      ? inputTokens
      : null;
  const output =
    outputTokens !== undefined &&
    Number.isSafeInteger(outputTokens) &&
    outputTokens >= 0
      ? outputTokens
      : null;
  // Never report a partial token count as the whole run's usage.
  const first = trace.reservedMicroUsd === null;
  function total(previous: number | null, current: number | null) {
    if (first || current === null) return current;
    return previous === null ? null : previous + current;
  }
  trace.inputTokens = total(trace.inputTokens, input);
  trace.outputTokens = total(trace.outputTokens, output);
  trace.inputTokenDelta = total(
    trace.inputTokenDelta,
    input === null ? null : input - budget.inputUpperBound,
  );
  trace.reservedMicroUsd = (trace.reservedMicroUsd ?? 0) + reservation;
  // A failed call or incomplete usage retains at least its full reservation.
  const cost =
    (result.status === 'output' ||
      result.status === 'tool_call' ||
      result.status === 'tool_calls') &&
    input !== null &&
    output !== null
      ? estimatedCost(config, input, output)
      : estimatedCost(
          config,
          Math.max(budget.inputReserve, input ?? 0),
          Math.max(config.AGENT_MAX_OUTPUT_TOKENS, output ?? 0),
        );
  trace.estimatedCostMicroUsd = (trace.estimatedCostMicroUsd ?? 0) + cost;
}

export function analyzeHabit({
  now = () => new Date(),
  model = createAgentModel(),
  trace = (entry) => console.info('agent_analysis', entry),
}: {
  now?: () => Date;
  model?: AgentModel;
  trace?: (entry: AgentTrace) => void;
} = {}) {
  return async (c: Context<AppBindings>) => {
    const started = performance.now();
    const requestId = crypto.randomUUID();
    const config = agentConfig(c.env);
    const telemetry: AgentTrace = {
      requestId,
      model: config?.AGENT_MODEL ?? null,
      promptVersion,
      contextBudget: null,
      finalContextBudget: null,
      latencyMs: 0,
      inputTokens: null,
      inputTokenDelta: null,
      outputTokens: null,
      estimatedCostMicroUsd: null,
      reservedMicroUsd: null,
      outcome: 'unavailable',
    };
    c.header('X-Agent-Request-Id', requestId);
    let db: ReturnType<typeof createDb> | undefined;
    try {
      if (!config) {
        telemetry.outcome = 'disabled';
        return c.json(
          { error: 'Habit analysis is unavailable' },
          HttpStatusCodes.SERVICE_UNAVAILABLE,
        );
      }

      const body = await readAgentBody(c.req.raw, analysisInput);
      if (body.status === 'unsupported') {
        telemetry.outcome = 'unsupported_input';
        return c.json(
          { error: 'Expected application/json' },
          HttpStatusCodes.UNSUPPORTED_MEDIA_TYPE,
        );
      }
      if (body.status === 'too_large') {
        telemetry.outcome = 'oversized_input';
        return c.json(
          { error: 'Request body is too large' },
          HttpStatusCodes.REQUEST_TOO_LONG,
        );
      }
      if (body.status === 'timeout') {
        telemetry.outcome = 'input_timeout';
        return c.json(
          { error: 'Request body timed out' },
          HttpStatusCodes.REQUEST_TIMEOUT,
        );
      }
      if (body.status !== 'valid') {
        telemetry.outcome = 'invalid_input';
        return c.json(
          {
            error: 'Invalid request or missing consent',
            disclosure: disclosurePath,
          },
          HttpStatusCodes.BAD_REQUEST,
        );
      }

      const { habitId, question } = body.input;
      const userId = c.get('currentUser').id;
      db = createDb(c.env);
      const asOf = now();
      const context = await buildHabitContext(db, userId, habitId, asOf);
      telemetry.outcome = context.status;
      if (context.status === 'not_found')
        return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);
      if (context.status !== 'ready')
        return c.json({ source: 'unavailable', reason: context.status });

      const { facts } = context;
      const modelContext = await buildModelContext(
        config,
        question,
        facts,
        {},
        'initial',
      );
      telemetry.contextBudget = modelContext.budget;
      if (modelContext.status === 'overflow') {
        telemetry.outcome = 'context_overflow';
        return c.json(
          { error: 'Model context is too large' },
          HttpStatusCodes.REQUEST_TOO_LONG,
        );
      }

      const database = db;
      const deadline = AbortSignal.timeout(config.AGENT_TIMEOUT_MS);
      const callModel = async (step: ModelContext) => {
        if (deadline.aborted) return { status: 'timeout' } as const;
        let reservation: number | null;
        try {
          reservation = await reserveModelCall(database, config, userId);
        } catch {
          return { status: 'admission_unavailable' } as const;
        }
        if (reservation === null) return { status: 'limited' } as const;
        let result: Awaited<ReturnType<AgentModel>>;
        try {
          result = deadline.aborted
            ? { status: 'timeout' }
            : await model(config, step.content, deadline);
        } catch {
          result = { status: 'provider_error' };
        }
        recordUsage(telemetry, config, step.budget, reservation, result);
        return deadline.aborted ? ({ status: 'timeout' } as const) : result;
      };

      const fallback = (reason: string) => {
        telemetry.outcome = reason;
        return c.json({ source: 'facts', ...renderAnalysis(facts) });
      };
      try {
        let result = await callModel(modelContext);
        if (result.status === 'tool_call' || result.status === 'tool_calls') {
          if (
            (result.usage?.inputTokens ?? 0) >
              modelContext.budget.inputReserve ||
            (result.usage?.outputTokens ?? 0) > config.AGENT_MAX_OUTPUT_TOKENS
          )
            return fallback('usage_overflow');
          const calls =
            result.status === 'tool_call' ? [result.call] : result.calls;
          if (!validAgentToolBatch(calls)) return fallback('invalid_output');
          const records: AgentToolRecord[] = [];
          const seen = new Set<string>();
          for (const call of calls) {
            if (deadline.aborted) return fallback('timeout');
            if (validAgentToolCall(call)) {
              const key = `${call.name}:${JSON.stringify(call.input)}`;
              if (seen.has(key)) {
                records.push({ call, result: { error: 'duplicate_request' } });
                continue;
              }
              seen.add(key);
            }
            const read = await dispatchAgentTool(
              database,
              { userId, habitId, now: asOf },
              call.name,
              call.input,
            );
            if (deadline.aborted) return fallback('timeout');
            if (read.error && calls.length === 1) return fallback(read.error);
            // A concurrent edit must not mix two versions of the evidence.
            if (
              read.habits?.length === 0 ||
              (read.summary &&
                JSON.stringify(read.summary) !==
                  JSON.stringify(modelFacts(facts)))
            )
              return fallback('habit_changed');
            records.push({ call, result: read });
          }
          const final = await buildModelContext(
            config,
            question,
            facts,
            {},
            records,
          );
          telemetry.finalContextBudget = final.budget;
          if (final.status === 'overflow') return fallback('context_overflow');
          result = await callModel(final);
          if (result.status === 'tool_call' || result.status === 'tool_calls')
            return fallback('invalid_output');
        }
        if (
          result.status === 'limited' ||
          result.status === 'admission_unavailable'
        ) {
          telemetry.outcome = result.status;
          return c.json(
            { source: 'facts', ...renderAnalysis(facts) },
            result.status === 'limited'
              ? HttpStatusCodes.TOO_MANY_REQUESTS
              : HttpStatusCodes.SERVICE_UNAVAILABLE,
          );
        }
        if (result.status === 'output') {
          const grounded = groundObservation(facts, result.output);
          if (grounded) {
            telemetry.outcome = 'model';
            return c.json({
              source: 'model',
              ...renderAnalysis(facts, grounded.clarification),
            });
          }
          return fallback('ungrounded_output');
        }
        return fallback(result.status);
      } catch {
        return fallback('provider_error');
      }
    } catch {
      telemetry.outcome = 'unavailable';
      return c.json(
        { error: 'Habit analysis is unavailable' },
        HttpStatusCodes.SERVICE_UNAVAILABLE,
      );
    } finally {
      db?.$client.close();
      telemetry.latencyMs = Math.round(performance.now() - started);
      trace(telemetry);
    }
  };
}
