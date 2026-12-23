import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb } from '@/db';
import type { AppBindings } from '@/lib/types';
import { reserveModelCall } from './agent.admission';
import {
  type ActiveAnalysisRun,
  analysisBinding,
  openAnalysisRun,
  replyAnalysisResult,
} from './agent.analysis-run';
import {
  type AgentConfig,
  agentConfig,
  canUseAgent,
  estimatedCost,
} from './agent.config';
import { buildHabitContext } from './agent.context';
import { runDeadline } from './agent.deadline';
import { agentFingerprint } from './agent.fingerprint';
import { runAgentLoop } from './agent.loop';
import { matchHabits, matchInput } from './agent.matches';
import { type AgentModel, createAgentModel } from './agent.model';
import {
  buildModelContext,
  type ModelContext,
  promptVersion,
} from './agent.model-context';
import { groundObservation, renderAnalysis } from './agent.observations';
import {
  type AgentRunResult,
  agentRequestKeySchema,
  createAgentRunStore,
} from './agent.run-store';
import { type AgentStep, safeUsage } from './agent.steps';
import { dispatchAgentTool } from './agent.tools';

const maxBodyBytes = 2048;
const maxQuestionBytes = 800;
const bodyTimeoutMs = 5_000;
const disclosurePath = '/agent/disclosure';
export const disclosure = {
  version: 'habit-analysis-openai-v4',
  provider: 'OpenAI',
  purpose: 'Analyze the recent logging pattern for one habit.',
  sends: [
    'The question you enter, as text. Leave out personal details you do not want to share.',
    'For the two preceding seven-day windows: the number of dates since habit creation in each window, the number of logged dates, and the number of dates at each level (A, B and C).',
    'Pravah’s analysis instructions, read-only tool definitions and expected response format. Follow-up calls may repeat the question and include earlier tool requests and results for this same habit. Pravah makes at most four model attempts per analysis.',
  ],
  excludes:
    'Pravah does not attach your account or habit identifiers, name, description, goal details, creation timestamp, calendar dates, individual log entries or other habits.',
  processing:
    'Pravah requests that OpenAI not store the completion (store: false). OpenAI may retain API data under its data controls: https://platform.openai.com/docs/guides/your-data',
  optIn:
    'Only submit consent: true with the current disclosureVersion after reading this disclosure and choosing to send the data. Ask for consent for each new analysis.',
  recovery:
    'If you send an Idempotency-Key, Pravah keeps an input fingerprint, tool progress, redacted execution events and the final response for up to 24 hours of retry access. Pravah does not save the question. To retry, sign in and submit the same key, input and consent. A retry can replay the saved result or resume the analysis and send the question to OpenAI again. Expired data is deleted by periodic cleanup.',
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
  const user = c.get('currentUser');
  if (!canUseAgent(c.env, user) || !agentConfig(c.env))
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
    return c.json(await matchHabits(db, user.id, body.input.name));
  } finally {
    db.$client.close();
  }
}

export type AgentTrace = {
  requestId: string;
  steps: AgentStep[];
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
  const { inputTokens: input, outputTokens: output } = safeUsage(result.usage);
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
    const user = c.get('currentUser');
    const userId = user.id;
    const config = canUseAgent(c.env, user) ? agentConfig(c.env) : null;
    const telemetry: AgentTrace = {
      requestId,
      steps: [],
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
    let analysisDeadline: ReturnType<typeof runDeadline> | undefined;
    try {
      if (!config) {
        telemetry.outcome = 'disabled';
        return c.json(
          { error: 'Habit analysis is unavailable' },
          HttpStatusCodes.SERVICE_UNAVAILABLE,
        );
      }

      const requestKey = c.req.header('Idempotency-Key');
      if (
        requestKey !== undefined &&
        !agentRequestKeySchema.safeParse(requestKey).success
      ) {
        telemetry.outcome = 'invalid_request_key';
        return c.json(
          { error: 'Invalid Idempotency-Key' },
          HttpStatusCodes.BAD_REQUEST,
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
      const deadline = runDeadline(c.req.raw.signal, config.AGENT_TIMEOUT_MS);
      analysisDeadline = deadline;
      const database = createDb(c.env);
      db = database;
      const asOf = now();
      const context = await deadline.wait(() =>
        buildHabitContext(database, userId, habitId, asOf),
      );
      telemetry.outcome = context.status;
      if (context.status === 'not_found')
        return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);
      if (context.status !== 'ready') {
        return c.json(
          { source: 'unavailable', reason: context.status },
          requestKey === undefined
            ? HttpStatusCodes.OK
            : HttpStatusCodes.CONFLICT,
        );
      }

      const { facts } = context;
      let active: ActiveAnalysisRun | undefined;
      if (requestKey !== undefined) {
        const [inputFingerprint, binding] = await deadline.wait(() =>
          Promise.all([
            agentFingerprint(
              JSON.stringify([
                habitId,
                question,
                body.input.consent,
                body.input.disclosureVersion,
              ]),
            ),
            analysisBinding(facts, config),
          ]),
        );
        const opened = await openAnalysisRun(
          c,
          createAgentRunStore(database, userId),
          deadline,
          requestKey,
          inputFingerprint,
          binding,
        );
        if (opened instanceof Response) {
          telemetry.outcome = `run_${opened.status}`;
          return opened;
        }
        active = opened;
      }

      const callModel = async (step: ModelContext) => {
        if (deadline.expired()) return { status: 'timeout' } as const;
        if (!canUseAgent(c.env, user)) return { status: 'disabled' } as const;
        let reservation: Awaited<ReturnType<typeof reserveModelCall>>;
        try {
          reservation = await deadline.wait(() =>
            reserveModelCall(database, config, userId),
          );
        } catch {
          return {
            status: deadline.expired() ? 'timeout' : 'admission_unavailable',
          } as const;
        }
        if (reservation === 'disabled') return { status: 'disabled' } as const;
        if (reservation === null) return { status: 'limited' } as const;
        if (!canUseAgent(c.env, user)) {
          recordUsage(telemetry, config, step.budget, reservation, {
            status: 'provider_error',
          });
          return { status: 'disabled' } as const;
        }
        let result: Awaited<ReturnType<AgentModel>>;
        try {
          result = await deadline.wait(() =>
            model(config, step.content, deadline.signal),
          );
        } catch {
          result = {
            status: deadline.expired() ? 'timeout' : 'provider_error',
          };
        }
        recordUsage(telemetry, config, step.budget, reservation, result);
        return result;
      };

      const fallback = (
        reason: string,
        status: number = HttpStatusCodes.OK,
      ): AgentRunResult => {
        telemetry.outcome = reason;
        return { status, body: { source: 'facts', ...renderAnalysis(facts) } };
      };

      const analyze = async (): Promise<AgentRunResult> => {
        const modelContext = await deadline.wait(() =>
          buildModelContext(config, question, facts, {}, 'initial'),
        );
        telemetry.contextBudget = modelContext.budget;
        if (modelContext.status === 'overflow') {
          telemetry.outcome = 'context_overflow';
          return {
            status: HttpStatusCodes.REQUEST_TOO_LONG,
            body: { error: 'Model context is too large' },
          };
        }
        const result = await runAgentLoop({
          initial: modelContext,
          steps: telemetry.steps,
          facts,
          deadline,
          callModel,
          readTool: (call) =>
            dispatchAgentTool(
              database,
              { userId, habitId, now: asOf },
              call.name,
              call.input,
            ),
          buildStep: async (history, finalize) => {
            const step = await buildModelContext(
              config,
              question,
              facts,
              {},
              {
                history,
                finalize,
              },
            );
            if (finalize && !deadline.expired())
              telemetry.finalContextBudget = step.budget;
            return step;
          },
          persistence: active?.persistence,
        });
        if (
          result.status === 'limited' ||
          result.status === 'admission_unavailable'
        ) {
          return fallback(
            result.status,
            result.status === 'limited'
              ? HttpStatusCodes.TOO_MANY_REQUESTS
              : HttpStatusCodes.SERVICE_UNAVAILABLE,
          );
        }
        if (result.status === 'output') {
          const grounded = groundObservation(facts, result.output);
          if (grounded) {
            telemetry.outcome = 'model';
            return {
              status: HttpStatusCodes.OK,
              body: {
                source: 'model',
                ...renderAnalysis(facts, grounded.clarification),
              },
            };
          }
          return fallback('ungrounded_output');
        }
        if (active && result.status === 'habit_changed') {
          telemetry.outcome = result.status;
          return {
            status: HttpStatusCodes.CONFLICT,
            body: { error: 'Habit analysis context changed; use a new key' },
          };
        }
        if (active && result.status === 'model_limit') {
          telemetry.outcome = result.status;
          return {
            status: HttpStatusCodes.SERVICE_UNAVAILABLE,
            body: { error: 'Habit analysis could not resume' },
          };
        }
        return fallback(result.status);
      };

      let response: AgentRunResult;
      try {
        response = await analyze();
      } catch (error) {
        if (active && !deadline.expired()) throw error;
        response = fallback(deadline.expired() ? 'timeout' : 'provider_error');
      }
      if (!canUseAgent(c.env, user) || telemetry.outcome === 'disabled') {
        telemetry.outcome = 'disabled';
        const unavailable = {
          status: HttpStatusCodes.SERVICE_UNAVAILABLE,
          body: { error: 'Habit analysis is unavailable' },
        };
        return active
          ? await active.finish(unavailable, telemetry.steps)
          : replyAnalysisResult(c, unavailable);
      }
      if (!active) return replyAnalysisResult(c, response);
      if (deadline.expired() || telemetry.outcome === 'timeout') {
        telemetry.outcome = 'timeout';
        return await active.interrupt(
          {
            status: HttpStatusCodes.GATEWAY_TIMEOUT,
            body: { source: 'unavailable', reason: 'timeout' },
          },
          telemetry.steps,
        );
      }
      if (telemetry.outcome === 'admission_unavailable')
        return await active.interrupt(
          {
            status: HttpStatusCodes.SERVICE_UNAVAILABLE,
            body: { error: 'Habit analysis is unavailable' },
          },
          telemetry.steps,
        );
      return await active.finish(response, telemetry.steps);
    } catch {
      if (analysisDeadline?.expired()) {
        telemetry.outcome = 'timeout';
        return c.json(
          { source: 'unavailable', reason: 'timeout' },
          HttpStatusCodes.GATEWAY_TIMEOUT,
        );
      }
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
