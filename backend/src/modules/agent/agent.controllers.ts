import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb } from '@/db';
import type { AppBindings } from '@/lib/types';
import {
  type AgentTrace,
  createAgentTrace,
  createHabitAnalysis,
  habitAnalysisConfig,
} from './agent.analysis';
import { matchHabits, matchInput } from './agent.matches';
import type { AgentModel } from './agent.model';
import { agentRequestKeySchema } from './agent.run-store';

export type { AgentTrace } from './agent.analysis';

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
  if (!habitAnalysisConfig(c.env, user))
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

export function analyzeHabit({
  now,
  model,
  trace = (entry) => console.info('agent_analysis', entry),
}: {
  now?: () => Date;
  model?: AgentModel;
  trace?: (entry: AgentTrace) => void;
} = {}) {
  const analyze = createHabitAnalysis({ now, model });
  return async (c: Context<AppBindings>) => {
    const started = performance.now();
    const user = c.get('currentUser');
    const config = habitAnalysisConfig(c.env, user);
    const telemetry = createAgentTrace(config);
    c.header('X-Agent-Request-Id', telemetry.requestId);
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

      const outcome = await analyze({
        env: c.env,
        user,
        input: body.input,
        requestKey,
        signal: c.req.raw.signal,
        onRun: (id) => c.header('X-Agent-Run-Id', id),
        trace: telemetry,
      });
      if (outcome.kind === 'pending') {
        c.header(
          'Retry-After',
          String(Math.max(1, Math.ceil((outcome.dueAt - Date.now()) / 1000))),
        );
        return c.json({ status: 'pending' }, HttpStatusCodes.ACCEPTED);
      }
      return c.json(outcome.body, outcome.status as ContentfulStatusCode);
    } catch {
      telemetry.outcome = 'unavailable';
      return c.json(
        { error: 'Habit analysis is unavailable' },
        HttpStatusCodes.SERVICE_UNAVAILABLE,
      );
    } finally {
      telemetry.latencyMs = Math.round(performance.now() - started);
      trace(telemetry);
    }
  };
}
