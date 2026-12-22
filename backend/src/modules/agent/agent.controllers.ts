import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb } from '@/db';
import type { AppBindings } from '@/lib/types';
import { reserveModelCall } from './agent.admission';
import { agentConfig, estimatedCost } from './agent.config';
import { buildHabitContext } from './agent.context';
import { type AgentModel, createAgentModel } from './agent.model';
import {
  buildModelContext,
  type ModelContext,
  promptVersion,
} from './agent.model-context';
import { groundObservation, renderAnalysis } from './agent.observations';

const maxBodyBytes = 2048;
const maxQuestionBytes = 800;
const bodyTimeoutMs = 5_000;
const disclosurePath = '/agent/disclosure';
export const disclosure = {
  version: 'habit-analysis-openai-v1',
  provider: 'OpenAI',
  purpose: 'Analyze the recent logging pattern for one habit.',
  sends: [
    'The question you enter, as text. Leave out personal details you do not want to share.',
    'For the two preceding seven-day windows: the number of dates since habit creation in each window, the number of logged dates, and the number of dates at each level (A, B and C).',
    'Pravah’s fixed analysis instructions and the expected response format.',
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

async function readAnalysisBody(request: Request) {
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
    const input = analysisInput.safeParse(JSON.parse(text));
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

export type AgentTrace = {
  requestId: string;
  model: string | null;
  promptVersion: string;
  contextBudget: ModelContext['budget'] | null;
  latencyMs: number;
  inputTokens: number | null;
  inputTokenDelta: number | null;
  outputTokens: number | null;
  estimatedCostMicroUsd: number | null;
  reservedMicroUsd: number | null;
  outcome: string;
};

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
      model: config?.AGENT_OPENAI_MODEL ?? null,
      promptVersion,
      contextBudget: null,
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

      const body = await readAnalysisBody(c.req.raw);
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
      const context = await buildHabitContext(db, userId, habitId, now());
      telemetry.outcome = context.status;
      if (context.status === 'not_found')
        return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);
      if (context.status !== 'ready')
        return c.json({ source: 'unavailable', reason: context.status });

      const { facts } = context;
      const modelContext = await buildModelContext(config, question, facts);
      telemetry.contextBudget = modelContext.budget;
      if (modelContext.status === 'overflow') {
        telemetry.outcome = 'context_overflow';
        return c.json(
          { error: 'Model context is too large' },
          HttpStatusCodes.REQUEST_TOO_LONG,
        );
      }

      let reservation: number | null;
      try {
        reservation = await reserveModelCall(db, config, userId);
      } catch {
        telemetry.outcome = 'admission_unavailable';
        return c.json(
          { source: 'facts', ...renderAnalysis(facts) },
          HttpStatusCodes.SERVICE_UNAVAILABLE,
        );
      }
      if (reservation === null) {
        telemetry.outcome = 'limited';
        return c.json(
          { source: 'facts', ...renderAnalysis(facts) },
          HttpStatusCodes.TOO_MANY_REQUESTS,
        );
      }
      telemetry.reservedMicroUsd = reservation;
      telemetry.estimatedCostMicroUsd = reservation;

      try {
        const result = await model(config, modelContext.content);
        const { inputTokens, outputTokens } = result.usage ?? {};
        // A nonempty request cannot have used zero input tokens.
        if (
          inputTokens !== undefined &&
          Number.isSafeInteger(inputTokens) &&
          inputTokens > 0
        ) {
          telemetry.inputTokens = inputTokens;
          telemetry.inputTokenDelta =
            inputTokens - modelContext.budget.inputUpperBound;
        }
        if (
          outputTokens !== undefined &&
          Number.isSafeInteger(outputTokens) &&
          outputTokens >= 0
        )
          telemetry.outputTokens = outputTokens;
        if (
          result.status === 'output' &&
          telemetry.inputTokens !== null &&
          telemetry.outputTokens !== null
        ) {
          telemetry.estimatedCostMicroUsd = estimatedCost(
            config,
            telemetry.inputTokens,
            telemetry.outputTokens,
          );
        } else {
          // Incomplete usage or a provider failure cannot lower the cost
          // below the reservation. Still account for any validated overage.
          telemetry.estimatedCostMicroUsd = estimatedCost(
            config,
            Math.max(
              modelContext.budget.inputReserve,
              telemetry.inputTokens ?? 0,
            ),
            Math.max(
              modelContext.content.maxOutputTokens,
              telemetry.outputTokens ?? 0,
            ),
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
          telemetry.outcome = 'ungrounded_output';
        } else {
          telemetry.outcome = result.status;
        }
      } catch {
        telemetry.outcome = 'provider_error';
      }
      return c.json({ source: 'facts', ...renderAnalysis(facts) });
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
