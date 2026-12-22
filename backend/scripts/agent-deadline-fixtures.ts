import assert from 'node:assert/strict';
import type { AgentConfig } from '../src/modules/agent/agent.config';
import type { HabitFacts } from '../src/modules/agent/agent.context';
import { runDeadline } from '../src/modules/agent/agent.deadline';
import { runAgentLoop } from '../src/modules/agent/agent.loop';
import { buildModelContext } from '../src/modules/agent/agent.model-context';
import { retryDelayMs } from '../src/modules/agent/agent.retry';

export async function runDeadlineFixtures(
  config: AgentConfig,
  facts: HabitFacts,
) {
  const now = Date.UTC(2026, 0, 1);
  assert.equal(retryDelayMs(429, '2'), 2000);
  assert.equal(
    retryDelayMs(503, new Date(now + 3000).toUTCString(), now),
    3000,
  );
  assert.equal(retryDelayMs(500, undefined), 100);
  assert.equal(retryDelayMs(401, '1'), null);
  assert.equal(retryDelayMs(429, 'invalid'), null);
  assert.equal(retryDelayMs(429, '1.5'), null);
  assert.equal(retryDelayMs(429, '9'.repeat(32)), null);

  const request = new AbortController();
  const deadline = runDeadline(request.signal, 1000);
  assert.equal(await deadline.pause(2000), false);
  const waiting = deadline.wait(() => new Promise<never>(() => {}));
  const backoff = deadline.pause(500);
  request.abort();
  await assert.rejects(waiting, /Run stopped/);
  assert.equal(await backoff, false);
  assert(deadline.signal.aborted);
  let started = false;
  await assert.rejects(
    deadline.wait(async () => {
      started = true;
    }),
    /Run stopped/,
  );
  assert.equal(started, false);

  const short = runDeadline(new AbortController().signal, 20);
  await assert.rejects(
    short.wait(() => new Promise((resolve) => setTimeout(resolve, 50))),
    /Run stopped/,
  );
  assert(short.expired());

  const initial = await buildModelContext(
    config,
    'What changed?',
    facts,
    {},
    'initial',
  );
  assert.equal(initial.status, 'ready');
  const toolRequest = new AbortController();
  const toolDeadline = runDeadline(toolRequest.signal, 1000);
  let modelAttempts = 0;
  const loop = runAgentLoop({
    steps: [],
    initial,
    facts,
    deadline: toolDeadline,
    callModel: async () => {
      modelAttempts++;
      return {
        status: 'tool_call',
        call: { id: 'call_hung_tool', name: 'list_my_habits', input: {} },
      };
    },
    readTool: () => {
      toolRequest.abort();
      return new Promise<never>(() => {});
    },
    buildStep: () => assert.fail('An aborted tool must not resume the run'),
  });
  await assert.rejects(loop, /Run stopped/);
  assert.equal(modelAttempts, 1);
}
