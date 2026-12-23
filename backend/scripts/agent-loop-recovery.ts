import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createDb } from '../src/db';
import { agentConfig } from '../src/modules/agent/agent.config';
import { buildHabitContext } from '../src/modules/agent/agent.context';
import { runDeadline } from '../src/modules/agent/agent.deadline';
import { runAgentLoop } from '../src/modules/agent/agent.loop';
import {
  decodeAgentLoopCheckpoint,
  initialAgentLoopCheckpoint,
} from '../src/modules/agent/agent.loop-checkpoint';
import { buildModelContext } from '../src/modules/agent/agent.model-context';
import {
  agentRunLeaseMs,
  createAgentRunStore,
} from '../src/modules/agent/agent.run-store';
import type { AgentStep } from '../src/modules/agent/agent.steps';
import { dispatchAgentTool } from '../src/modules/agent/agent.tools';
import {
  clock,
  fewerOutput,
  fixtureEnv,
  seedAgentFixtures,
} from './agent-fixture-data';

const question = 'Private synthetic question';
const privateId = 'PRIVATE_PROVIDER_ID';
const list = { id: privateId, name: 'list_my_habits', input: {} };
const summary = {
  id: 'summary',
  name: 'get_habit_summary',
  input: { habit: 'selected' },
};
const output = { status: 'output', output: fewerOutput } as const;
const interrupted = new Error('Synthetic interruption');
const lostLease = new Error('Agent lease lost');

type LoopOptions = Parameters<typeof runAgentLoop>[0];
type Persistence = NonNullable<LoopOptions['persistence']>;
type FixturePersistence = Persistence & {
  finish?: (steps: readonly AgentStep[]) => Promise<void>;
};
type Store = ReturnType<typeof createAgentRunStore>;
type Claim = Extract<
  Awaited<ReturnType<Store['claim']>>,
  { status: 'claimed' }
>['run'];

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-agent-recovery-'));
  const env = fixtureEnv(`file:${join(directory, 'data.sqlite')}`);
  const db = createDb(env);
  const peerDb = createDb(env);
  let time = +clock();
  const now = () => time;
  const store = createAgentRunStore(db, 1, now);
  const peer = createAgentRunStore(peerDb, 1, now);
  const scope = { userId: 1, habitId: 10, now: clock() };
  const inputFingerprint = createHash('sha256').update(question).digest('hex');
  const input = (requestKey: string) => ({
    requestKey,
    inputFingerprint,
    checkpoint: initialAgentLoopCheckpoint(),
  });

  async function start(requestKey: string) {
    const opened = await store.open(input(requestKey));
    assert.equal(opened.status, 'created');
    const claimed = await store.claim(opened.run.id);
    assert.equal(claimed.status, 'claimed');
    return claimed.run;
  }

  async function latest(requestKey: string) {
    const opened = await store.open(input(requestKey));
    assert.equal(opened.status, 'existing');
    assert(opened.run.checkpoint);
    return decodeAgentLoopCheckpoint(opened.run.checkpoint);
  }

  function persistence(
    owner: Store,
    run: Claim,
    onSaved?: (value: ReturnType<typeof decodeAgentLoopCheckpoint>) => void,
  ): FixturePersistence {
    const { checkpoint } = run;
    assert(checkpoint);
    let lease = run;
    let savedSteps = 0;
    return {
      checkpoint,
      now,
      async save(checkpoint, steps) {
        const next = await owner.commit(
          lease,
          { status: 'running', checkpoint },
          steps,
        );
        if (!next) throw lostLease;
        lease = next;
        savedSteps += steps.length;
        onSaved?.(decodeAgentLoopCheckpoint(checkpoint));
      },
      async finish(steps) {
        const next = await owner.commit(
          lease,
          { status: 'completed', result: { status: 200, body: output.output } },
          steps.slice(savedSteps),
        );
        if (!next) throw lostLease;
      },
    };
  }

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await seedAgentFixtures(db);
    const config = agentConfig(env);
    const context = await buildHabitContext(
      db,
      scope.userId,
      scope.habitId,
      scope.now,
    );
    assert(config && context.status === 'ready');
    const { facts } = context;
    const initial = await buildModelContext(
      config,
      question,
      facts,
      {},
      'initial',
    );
    assert.equal(initial.status, 'ready');
    const buildStep: LoopOptions['buildStep'] = (history, finalize) =>
      buildModelContext(config, question, facts, {}, { history, finalize });
    const deadline = () => runDeadline(new AbortController().signal, 5000);
    const read: LoopOptions['readTool'] = (call) =>
      dispatchAgentTool(db, scope, call.name, call.input);
    const run = async (
      options: Partial<LoopOptions> &
        Pick<LoopOptions, 'callModel'> & {
          persistence?: FixturePersistence;
        },
    ) => {
      const steps: AgentStep[] = [];
      const result = await runAgentLoop({
        initial,
        steps,
        facts,
        deadline: deadline(),
        readTool: read,
        buildStep,
        ...options,
      });
      await options.persistence?.finish?.(steps);
      return result;
    };

    const batch = await start('mid-batch');
    const reads: string[] = [];
    const countedRead: LoopOptions['readTool'] = (call) => {
      reads.push(call.name);
      return read(call);
    };
    await assert.rejects(
      run({
        persistence: persistence(store, batch, ({ state }) => {
          if (state.batches[0]?.results.length === 1) throw interrupted;
        }),
        callModel: async () => {
          assert.equal((await latest('mid-batch')).remaining.modelCalls, 3);
          return { status: 'tool_calls', calls: [list, summary] };
        },
        readTool: async (call) => {
          const pending = await latest('mid-batch');
          assert.equal(pending.state.batches[0]?.calls.length, 2);
          assert.equal(pending.state.batches[0]?.results.length, 0);
          assert.equal(pending.remaining.toolCalls, 4);
          return countedRead(call);
        },
      }),
      interrupted,
    );
    assert.deepEqual(reads, ['list_my_habits']);
    const half = await latest('mid-batch');
    assert.deepEqual(half.remaining, { modelCalls: 3, toolCalls: 3 });
    assert.deepEqual(half.state.batches[0].results, [{ habits: ['selected'] }]);
    assert(!JSON.stringify(half).includes(privateId));
    assert(!JSON.stringify(half).includes(question));

    time += agentRunLeaseMs;
    const racers = await Promise.all([
      store.claim(batch.id),
      peer.claim(batch.id),
    ]);
    assert.deepEqual(racers.map(({ status }) => status).sort(), [
      'claimed',
      'unavailable',
    ]);
    const winner = racers.findIndex(({ status }) => status === 'claimed');
    const reclaimed = racers[winner];
    assert.equal(reclaimed.status, 'claimed');
    const result = await run({
      persistence: persistence(winner === 0 ? store : peer, reclaimed.run),
      readTool: countedRead,
      callModel: async (step) => {
        assert(!step.content.tools);
        assert.equal(step.content.toolHistory.length, 1);
        const [records] = step.content.toolHistory;
        assert.deepEqual(
          records.map(({ call }) => call.name),
          ['list_my_habits', 'get_habit_summary'],
        );
        assert.deepEqual(JSON.parse(records[0].result), {
          habits: ['selected'],
        });
        assert.equal(records[0].call.id, half.state.batches[0].calls[0].id);
        assert.deepEqual((await latest('mid-batch')).remaining, {
          modelCalls: 2,
          toolCalls: 2,
        });
        return output;
      },
    });
    assert.deepEqual(result, output);
    assert.deepEqual(reads, ['list_my_habits', 'get_habit_summary']);
    assert.deepEqual(
      (await store.readSteps(batch.id)).map(({ sequence, type, outcome }) => [
        sequence,
        type,
        outcome,
      ]),
      [
        [1, 'model', 'tool_calls'],
        [2, 'tool', 'allowed'],
        [3, 'tool', 'allowed'],
        [4, 'final', 'output'],
      ],
    );

    const uncertain = await start('uncertain-model');
    let attempt = 0;
    await assert.rejects(
      run({
        persistence: persistence(store, uncertain, ({ state }) => {
          if (state.retryAt !== null) throw interrupted;
        }),
        callModel: async () =>
          ++attempt === 1
            ? { status: 'tool_call', call: list }
            : { status: 'provider_error', retryInMs: agentRunLeaseMs + 125 },
      }),
      interrupted,
    );
    const retry = await latest('uncertain-model');
    assert.equal(retry.remaining.modelCalls, 2);
    assert.equal(retry.state.retried, true);
    assert.equal(retry.state.retryAt, time + agentRunLeaseMs + 125);
    time += agentRunLeaseMs;
    const beforeUncertain = await peer.claim(uncertain.id);
    assert.equal(beforeUncertain.status, 'claimed');
    await assert.rejects(
      run({
        persistence: persistence(peer, beforeUncertain.run),
        deadline: {
          ...deadline(),
          async pause(ms) {
            assert.equal(ms, 125);
            time += ms;
            return true;
          },
        },
        readTool: () => assert.fail('Already completed tool was repeated'),
        callModel: async (step) => {
          assert(step.content.tools);
          const charged = await latest('uncertain-model');
          assert.equal(charged.remaining.modelCalls, 1);
          assert.equal(charged.state.retryAt, null);
          throw interrupted;
        },
      }),
      interrupted,
    );
    time += agentRunLeaseMs;
    const last = await store.claim(uncertain.id);
    assert.equal(last.status, 'claimed');
    assert.deepEqual(
      await run({
        persistence: persistence(store, last.run),
        readTool: () => assert.fail('Already completed tool was repeated'),
        callModel: async (step) => {
          assert(
            !step.content.tools,
            'The last attempt must finalize after a crash',
          );
          const checkpoint = await latest('uncertain-model');
          assert.equal(checkpoint.remaining.modelCalls, 0);
          assert.equal(checkpoint.state.retried, true);
          assert.equal(step.content.toolHistory.length, 1);
          return output;
        },
      }),
      output,
    );
    assert.deepEqual(
      (await store.readSteps(uncertain.id)).map(({ type, outcome }) => [
        type,
        outcome,
      ]),
      [
        ['model', 'tool_call'],
        ['tool', 'allowed'],
        ['model', 'provider_error'],
        ['retry', 'ready'],
        ['final', 'output'],
      ],
    );

    const unsafe = await start('unsafe-tool');
    const privateName = 'PRIVATE_TOOL_NAME';
    const privateInput = 'PRIVATE_TOOL_INPUT';
    await assert.rejects(
      run({
        persistence: persistence(store, unsafe, (value) => {
          for (const privateText of [
            privateId,
            privateName,
            privateInput,
            question,
            config.AGENT_API_KEY,
          ]) {
            assert(privateText && !JSON.stringify(value).includes(privateText));
          }
        }),
        readTool: () => assert.fail('Invalid tool call was dispatched'),
        callModel: async (step) => {
          if (step.content.tools)
            return {
              status: 'tool_calls',
              calls: [
                { ...list, input: { privateInput } },
                { id: 'invalid', name: privateName, input: { privateInput } },
              ],
            };
          assert.deepEqual(
            step.content.toolHistory
              .flat()
              .map(({ call }) => [call.name, call.input]),
            [
              ['list_my_habits', {}],
              ['rejected_tool', {}],
            ],
          );
          assert.equal(
            (await peer.cancel(unsafe.requestKey))?.status,
            'cancelled',
          );
          return output;
        },
      }),
      lostLease,
    );
    assert.deepEqual(
      (await store.readSteps(unsafe.id)).map(({ type }) => type),
      ['model', 'tool', 'tool'],
    );

    await assert.rejects(
      run({
        persistence: {
          checkpoint: {
            ...initialAgentLoopCheckpoint(),
            remaining: { modelCalls: 99, toolCalls: 4 },
          },
          save: () => assert.fail('Invalid checkpoint was written'),
        },
        callModel: () => assert.fail('Invalid checkpoint made a model call'),
      }),
      /Invalid or incompatible agent loop checkpoint/,
    );
  } finally {
    db.$client.close();
    peerDb.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
  console.log('Agent loop recovery regression checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
