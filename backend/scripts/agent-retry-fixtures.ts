import assert from 'node:assert/strict';
import type { createDb } from '../src/db';
import type { AgentTrace } from '../src/modules/agent/agent.controllers';
import { createAgentModel } from '../src/modules/agent/agent.model';
import { createAgentRoutes } from '../src/modules/agent/agent.routes';
import { createAgentRunStore } from '../src/modules/agent/agent.run-store';
import { redactStep } from '../src/modules/agent/agent.steps';
import {
  clock,
  fewerOutput,
  type fixtureEnv,
  scriptedOpenAI,
  setFixtureAccess,
} from './agent-fixture-data';
import { checkSteps } from './agent-trace-fixtures';

export async function runRetryFixtures(
  env: ReturnType<typeof fixtureEnv>,
  token: string,
  body: unknown,
  reserve: number,
  countReservations: () => Promise<number>,
  db: ReturnType<typeof createDb>,
) {
  async function run(
    transport: typeof fetch,
    {
      signal,
      bindings = { ...env, AGENT_USER_DAILY_CALLS: '100' },
      now = clock,
      status = 200,
      key,
    }: {
      signal?: AbortSignal;
      bindings?: typeof env;
      now?: typeof clock;
      status?: number;
      key?: string;
    } = {},
  ) {
    const traces: AgentTrace[] = [];
    const payloads: string[] = [];
    const app = createAgentRoutes({
      now,
      model: createAgentModel((url, init) => {
        payloads.push(String(init?.body));
        return transport(url, init);
      }),
      trace: (entry) => traces.push(entry),
    });
    let guard: ReturnType<typeof setTimeout> | undefined;
    const response = await Promise.race([
      app.request(
        '/analysis',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            ...(key ? { 'idempotency-key': key } : {}),
          },
          body: JSON.stringify(body),
          signal,
        },
        bindings,
      ),
      new Promise<never>((_, reject) => {
        // Keep Node alive for an unref'ed AbortSignal.timeout with a hung fetch.
        guard = setTimeout(() => reject(new Error('Agent request hung')), 3000);
      }),
    ]).finally(() => clearTimeout(guard));
    assert.equal(response.status, status);
    const [trace] = traces;
    assert(trace);
    checkSteps(trace.steps);
    assert.equal(trace.reservedMicroUsd ?? 0, payloads.length * reserve);
    assert(!JSON.stringify(trace).includes('PRIVATE_RETRY_ERROR'));
    return {
      attempts: payloads.length,
      payloads,
      trace,
      runId: response.headers.get('X-Agent-Run-Id'),
      analysis: await response.json<{
        source: string;
        facts?: unknown;
        reason?: string;
      }>(),
    };
  }

  function unavailable(delay: string) {
    return Response.json(
      {
        error: {
          message: 'PRIVATE_RETRY_ERROR',
          type: 'rate_limit_error',
          code: 'rate_limit_exceeded',
        },
      },
      { status: 429, headers: { 'Retry-After': delay } },
    );
  }
  // This fixture is run before any model reservations exist for the user.
  const deniedRetry = await run(async () => unavailable('0'), {
    bindings: { ...env, AGENT_USER_DAILY_CALLS: '1' },
    status: 429,
  });
  assert.equal(deniedRetry.attempts, 1);
  assert.equal(deniedRetry.analysis.source, 'facts');
  assert.equal(deniedRetry.trace.outcome, 'limited');

  let first = true;
  const recovered = await run(async () => {
    if (!first) return scriptedOpenAI(JSON.stringify(fewerOutput));
    first = false;
    return unavailable('0');
  });
  assert.equal(recovered.attempts, 2);
  assert.deepEqual(
    recovered.trace.steps.map((step) => step.outcome),
    ['provider_error', 'ready', 'output'],
  );
  const [retryStep] = recovered.trace.steps;
  assert(retryStep.outcome === 'provider_error');
  assert.equal(retryStep.providerStatus, 429);
  assert.equal(retryStep.providerCode, 'rate_limit_exceeded');
  assert.equal(recovered.analysis.source, 'model');
  assert.equal(recovered.trace.estimatedCostMicroUsd, reserve + 54);
  assert.equal(recovered.trace.inputTokens, null);
  const exhausted = await run(async () => unavailable('0'));
  assert.equal(exhausted.attempts, 2);
  assert.equal(exhausted.analysis.source, 'facts');
  assert.equal(exhausted.trace.outcome, 'provider_error');
  const slow = await run(async () => unavailable('60'));
  assert.equal(slow.attempts, 1);
  assert.equal(slow.analysis.source, 'facts');
  assert.equal(slow.trace.outcome, 'provider_error');
  const disconnected = await run(async () => {
    throw new Error('Connection dropped');
  });
  assert.equal(disconnected.attempts, 1);
  assert.equal(disconnected.trace.outcome, 'provider_error');
  const [transportStep] = disconnected.trace.steps;
  assert(transportStep.outcome === 'provider_error');
  assert.equal(transportStep.providerStatus, 'transport');

  const privateMarker = 'PRIVATE_PROVIDER_METADATA';
  const unauthorized = await run(
    async () =>
      Response.json(
        { error: { message: privateMarker, code: privateMarker } },
        { status: 401, headers: { 'x-request-id': privateMarker } },
      ),
    { key: 'provider-status-401' },
  );
  assert.equal(unauthorized.attempts, 1);
  assert(unauthorized.runId);
  const [failure] = unauthorized.trace.steps;
  assert(failure.outcome === 'provider_error');
  assert.equal(failure.providerStatus, 401);
  const savedSteps = await createAgentRunStore(db, 1).readSteps(
    unauthorized.runId,
  );
  assert.deepEqual(savedSteps, [failure]);
  assert(
    !JSON.stringify([
      unauthorized.trace,
      savedSteps,
      unauthorized.analysis,
    ]).includes(privateMarker),
  );
  const { providerStatus: _, sequence: _sequence, ...redacted } = failure;
  for (const invalid of [privateMarker, 399, 600, 401.5]) {
    assert.deepEqual(
      redactStep({ ...failure, providerStatus: invalid }),
      redacted,
    );
  }
  assert.deepEqual(redactStep({ ...failure, outcome: 'output' }), {
    ...redacted,
    outcome: 'output',
  });

  const request = new AbortController();
  const cancelled = await run(
    async () => {
      request.abort();
      return unavailable('0');
    },
    { signal: request.signal },
  );
  assert.equal(cancelled.attempts, 1);
  assert.equal(cancelled.analysis.source, 'facts');
  assert.equal(cancelled.trace.outcome, 'timeout');

  const backoffRequest = new AbortController();
  let abortBackoff: ReturnType<typeof setTimeout> | undefined;
  try {
    const cancelledBackoff = await run(
      async () => {
        abortBackoff = setTimeout(() => backoffRequest.abort(), 25);
        return unavailable('1');
      },
      {
        signal: backoffRequest.signal,
        bindings: {
          ...env,
          AGENT_USER_DAILY_CALLS: '100',
          AGENT_TIMEOUT_MS: '1500',
        },
      },
    );
    assert.equal(cancelledBackoff.attempts, 1);
    assert.equal(cancelledBackoff.analysis.source, 'facts');
    assert.equal(cancelledBackoff.trace.outcome, 'timeout');
  } finally {
    clearTimeout(abortBackoff);
  }

  let providerSignal: AbortSignal | null | undefined;
  const hung = await run(
    (_url, init) => {
      providerSignal = init?.signal;
      return new Promise<never>(() => {});
    },
    {
      bindings: {
        ...env,
        AGENT_USER_DAILY_CALLS: '100',
        AGENT_TIMEOUT_MS: '350',
      },
    },
  );
  assert.equal(hung.attempts, 1);
  assert.equal(hung.analysis.source, 'facts');
  assert(hung.analysis.facts);
  assert.equal(hung.trace.outcome, 'timeout');
  assert(providerSignal?.aborted);

  const beforeFacts = new AbortController();
  const unavailableFacts = await run(
    async () => {
      throw new Error('Unexpected model attempt');
    },
    {
      now: () => {
        beforeFacts.abort();
        return clock();
      },
      signal: beforeFacts.signal,
      status: 504,
    },
  );
  assert.equal(unavailableFacts.attempts, 0);
  assert.deepEqual(unavailableFacts.analysis, {
    source: 'unavailable',
    reason: 'timeout',
  });
  assert.equal(unavailableFacts.trace.outcome, 'timeout');

  for (const reason of ['disabled', 'revoked']) {
    const bindings = { ...env, AGENT_USER_DAILY_CALLS: '100' };
    const before = await countReservations();
    const denied = await run(
      async () => {
        if (reason === 'disabled') bindings.AGENT_ENABLED = 'false';
        else await setFixtureAccess(db, 1, 'revoked');
        return unavailable('0');
      },
      { bindings, status: 503 },
    );
    assert.equal(denied.attempts, 1);
    assert.equal(denied.runId, null);
    assert.deepEqual(denied.analysis, {
      error: 'Habit analysis is unavailable',
    });
    assert.equal(denied.trace.outcome, 'disabled');
    assert.equal(await countReservations(), before + 1);
  }
  await setFixtureAccess(db, 1, 'approved');

  function toolReply(id: string, name: string, args: string) {
    return () =>
      Response.json({
        choices: [
          {
            index: 0,
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id, type: 'function', function: { name, arguments: args } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 420, completion_tokens: 24, total_tokens: 444 },
      });
  }
  const list = toolReply('call_retry_list', 'list_my_habits', '{}');
  const summary = toolReply(
    'call_retry_summary',
    'get_habit_summary',
    '{"habit":"selected"}',
  );
  const rateLimit = () => unavailable('0');
  const answer = () => scriptedOpenAI(JSON.stringify(fewerOutput));
  for (const [sequence, retriedIndex, source, outcome] of [
    [[rateLimit, list, summary, answer], 0, 'model', 'model'],
    [[list, summary, rateLimit, answer], 2, 'model', 'model'],
    [[rateLimit, list, summary, rateLimit], 0, 'facts', 'provider_error'],
  ] as const) {
    let index = 0;
    const result = await run(async () => {
      const respond = sequence[index++];
      assert(respond, 'Exceeded the model attempt budget');
      return respond();
    });
    assert.equal(result.attempts, 4);
    assert.equal(
      result.payloads[retriedIndex],
      result.payloads[retriedIndex + 1],
    );
    assert.equal(result.analysis.source, source);
    assert.equal(result.trace.outcome, outcome);
    const final = JSON.parse(result.payloads[3]);
    assert.equal(final.tools, undefined);
    assert.deepEqual(
      final.messages
        .filter(({ role }: { role: string }) => role === 'tool')
        .map(({ tool_call_id }: { tool_call_id: string }) => tool_call_id),
      ['call_retry_list', 'call_retry_summary'],
    );
  }
}
