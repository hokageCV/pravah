import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { sign } from 'hono/jwt';
import { createDb } from '../src/db';
import {
  agentReservations,
  agentRuns,
  agentSteps,
  habits,
} from '../src/db/schema';
import { disclosure } from '../src/modules/agent/agent.controllers';
import { createAgentModel } from '../src/modules/agent/agent.model';
import type { renderAnalysis } from '../src/modules/agent/agent.observations';
import { createAgentRoutes } from '../src/modules/agent/agent.routes';
import { createAgentRunStore } from '../src/modules/agent/agent.run-store';
import {
  assertCoachUnavailable,
  clock,
  fewerOutput,
  fixtureEnv,
  question,
  scriptedOpenAI,
  seedAgentFixtures,
  setFixtureAccess,
} from './agent-fixture-data';

function toolReply() {
  return Response.json({
    choices: [
      {
        index: 0,
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'provider_summary_id',
              type: 'function',
              function: {
                name: 'get_habit_summary',
                arguments: '{"habit":"selected"}',
              },
            },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 420, completion_tokens: 24, total_tokens: 444 },
  });
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-analysis-recovery-'));
  const env = fixtureEnv(`file:${join(directory, 'data.sqlite')}`);
  const db = createDb(env);
  const store = createAgentRunStore(db, 1);
  const body = {
    habitId: 10,
    question,
    consent: true,
    disclosureVersion: disclosure.version,
  };
  const jwtSecret = env.JWT_SECRET;
  assert(jwtSecret);
  const tokens = await Promise.all(
    [1, 2].map((userId) => sign({ userId }, jwtSecret, 'HS256')),
  );
  const payloads: {
    tools?: unknown;
    messages: { role: string; content?: string }[];
  }[] = [];
  const answer = () => scriptedOpenAI(JSON.stringify(fewerOutput));
  let respond = async (hasTools: boolean) =>
    hasTools ? toolReply() : answer();
  let asOf = clock();
  const app = createAgentRoutes({
    now: () => asOf,
    trace: () => {},
    model: createAgentModel(async (_url, init) => {
      const payload = JSON.parse(String(init?.body));
      payloads.push(payload);
      return respond(Boolean(payload.tools));
    }),
  });
  function post(
    key: string,
    input = body,
    actor = 0,
    bindings = env,
    signal?: AbortSignal,
  ) {
    return app.request(
      '/analysis',
      {
        method: 'POST',
        signal,
        headers: {
          Authorization: `Bearer ${tokens[actor]}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(input),
      },
      bindings,
    );
  }

  const savedState = () =>
    Promise.all([
      db.select().from(agentRuns).orderBy(agentRuns.id),
      db
        .select()
        .from(agentSteps)
        .orderBy(agentSteps.runId, agentSteps.sequence),
      db.select().from(agentReservations).orderBy(agentReservations.id),
    ]);

  async function assertDeniedWithoutWork(key: string, actor = 0) {
    const before = await savedState();
    const calls = payloads.length;
    await assertCoachUnavailable(await post(key, body, actor));
    assert.deepEqual(await savedState(), before);
    assert.equal(payloads.length, calls);
  }

  async function state(id: string) {
    const run = await store.get(id);
    assert.equal(run.status, 'found');
    return run.run;
  }

  async function expireLease(id: string) {
    await db
      .update(agentRuns)
      .set({ leaseUntil: 0 })
      .where(eq(agentRuns.id, id));
  }

  async function rejectTerminalStep() {
    await db.run(sql`CREATE TRIGGER reject_final_step BEFORE INSERT ON agent_steps
      WHEN json_extract(NEW.event, '$.outcome') = 'output'
      BEGIN SELECT RAISE(ABORT, 'synthetic persistence failure'); END`);
  }

  async function swapRecentLevels() {
    // Move levels between days without changing either window's aggregates.
    await db.run(sql`
      UPDATE habit_logs
      SET goal_level = CASE goal_level WHEN 'A' THEN 'C' ELSE 'A' END
      WHERE habit_id = 10 AND date IN ('2026-01-01', '2026-01-07')
    `);
  }

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await seedAgentFixtures(db);
    const first = await post('success');
    assert.equal(first.status, 200);
    const firstId = first.headers.get('X-Agent-Run-Id');
    assert(firstId);
    const firstText = await first.text();
    const firstBody: ReturnType<typeof renderAnalysis> & { source: string } =
      JSON.parse(firstText);
    assert.equal(firstBody.source, 'model');
    assert.deepEqual(firstBody.facts.recent.days?.[0], {
      date: '2026-01-01',
      level: 'A',
    });
    assert.equal(payloads.length, 2);
    assert(payloads[0].tools);
    assert(!payloads[1].tools);
    assert.equal(
      payloads[1].messages.filter(({ role }) => role === 'tool').length,
      1,
    );
    assert.equal((await state(firstId)).status, 'completed');
    assert(!JSON.stringify(await state(firstId)).includes(question));
    for (const { messages } of payloads) {
      for (const { role, content } of messages) {
        if (role === 'user' || role === 'tool')
          assert.doesNotMatch(content ?? '', /2026-01-01|"days"/);
      }
    }

    await swapRecentLevels();
    const replay = await post('success', {
      ...body,
      question: ` ${question} `,
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.headers.get('X-Agent-Run-Id'), firstId);
    assert.equal(await replay.text(), firstText);
    assert.equal(payloads.length, 2);
    await swapRecentLevels();
    assert.equal(
      (await post('success', { ...body, question: 'Changed question' })).status,
      409,
    );
    assert.equal((await post('invalid/key')).status, 400);
    await setFixtureAccess(db, 2, 'approved');
    assert.equal((await post('success', body, 1)).status, 404);
    await setFixtureAccess(db, 2, 'none');
    await assertDeniedWithoutWork('success', 1);
    await setFixtureAccess(db, 1, 'revoked');
    await assertDeniedWithoutWork('success');
    await setFixtureAccess(db, 1, 'approved');
    assert.equal(
      (await post('success', body, 0, { ...env, AGENT_ENABLED: 'false' }))
        .status,
      503,
    );
    await db
      .update(habits)
      .set({ isActive: false })
      .where(eq(habits.id, body.habitId));
    assert.equal((await post('success')).status, 409);
    await db
      .update(habits)
      .set({ isActive: true })
      .where(eq(habits.id, body.habitId));
    assert.equal(payloads.length, 2);

    // The trigger rejects the terminal event insert. The result and event
    // must both roll back, while earlier model/tool progress remains.
    await rejectTerminalStep();
    const interrupted = await post('interrupted');
    assert.equal(interrupted.status, 503);
    const id = interrupted.headers.get('X-Agent-Run-Id');
    assert(id);
    const abandoned = await state(id);
    assert.equal(abandoned.status, 'running');
    assert.equal(abandoned.result, null);
    assert.equal(abandoned.checkpoint?.remaining.modelCalls, 2);
    assert(!JSON.stringify(abandoned).includes(question));
    assert(!JSON.stringify(abandoned).includes('provider_summary_id'));
    assert.doesNotMatch(
      JSON.stringify(abandoned.checkpoint),
      /2026-01-01|"days"/,
    );
    assert.deepEqual(
      (await store.readSteps(id)).map(({ outcome }) => outcome),
      ['tool_call', 'allowed'],
    );
    const busy = await post('interrupted');
    assert.equal(busy.status, 202);
    assert(Number(busy.headers.get('Retry-After')) > 0);
    await db.run(sql`DROP TRIGGER reject_final_step`);
    await expireLease(id);
    await setFixtureAccess(db, 1, 'revoked');
    await assertDeniedWithoutWork('interrupted');
    await setFixtureAccess(db, 1, 'approved');

    const count = payloads.length;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    respond = async (hasTools) => {
      entered.resolve();
      assert(!hasTools);
      await release.promise;
      return answer();
    };
    const retries = [post('interrupted'), post('interrupted')];
    try {
      await Promise.race([
        entered.promise,
        Promise.all(retries).then(() =>
          assert.fail('Recovery never reached the model'),
        ),
      ]);
      assert.equal((await Promise.race(retries)).status, 202);
    } finally {
      release.resolve();
    }
    const responses = await Promise.all(retries);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 202]);
    assert(
      responses.every(
        (response) => response.headers.get('X-Agent-Run-Id') === id,
      ),
    );
    assert.equal(payloads.length, count + 1);
    assert.equal(
      payloads.at(-1)?.messages.filter(({ role }) => role === 'tool').length,
      1,
    );
    assert.deepEqual(
      (await store.readSteps(id)).map(({ sequence, outcome }) => [
        sequence,
        outcome,
      ]),
      [
        [1, 'tool_call'],
        [2, 'allowed'],
        [3, 'output'],
      ],
    );
    assert.equal(await (await post('interrupted')).text(), firstText);

    await rejectTerminalStep();
    respond = async (hasTools) => (hasTools ? toolReply() : answer());
    const changed = await post('changed-config');
    assert.equal(changed.status, 503);
    const changedId = changed.headers.get('X-Agent-Run-Id');
    assert(changedId);
    await db.run(sql`DROP TRIGGER reject_final_step`);
    await expireLease(changedId);
    const beforeConflict = payloads.length;
    const conflict = await post('changed-config', body, 0, {
      ...env,
      AGENT_MAX_OUTPUT_TOKENS: '256',
    });
    assert.equal(conflict.status, 409);
    assert.equal((await state(changedId)).status, 'failed');
    assert.equal(
      await (await post('changed-config')).text(),
      await conflict.text(),
    );
    assert.equal(payloads.length, beforeConflict);

    await rejectTerminalStep();
    const staleEvidence = await post('changed-evidence');
    assert.equal(staleEvidence.status, 503);
    const staleId = staleEvidence.headers.get('X-Agent-Run-Id');
    assert(staleId);
    await db.run(sql`DROP TRIGGER reject_final_step`);
    await expireLease(staleId);
    const beforeStale = payloads.length;
    asOf = new Date(+clock() + 86_400_000);
    assert.equal((await post('changed-evidence')).status, 409);
    assert.equal(payloads.length, beforeStale);
    asOf = clock();

    await rejectTerminalStep();
    const changedDays = await post('changed-days');
    assert.equal(changedDays.status, 503);
    const changedDaysId = changedDays.headers.get('X-Agent-Run-Id');
    assert(changedDaysId);
    await db.run(sql`DROP TRIGGER reject_final_step`);
    await expireLease(changedDaysId);
    const beforeChangedDays = payloads.length;
    await swapRecentLevels();
    assert.equal((await post('changed-days')).status, 409);
    assert.equal((await state(changedDaysId)).status, 'failed');
    assert.equal(payloads.length, beforeChangedDays);
    await swapRecentLevels();

    const caller = new AbortController();
    respond = async () => {
      caller.abort();
      throw new Error('Synthetic disconnect');
    };
    const disconnected = await post('disconnect', body, 0, env, caller.signal);
    assert.equal(disconnected.status, 202);
    const queuedId = disconnected.headers.get('X-Agent-Run-Id');
    assert(queuedId);
    const queued = await state(queuedId);
    assert.equal(queued.status, 'queued');
    assert.equal(queued.leaseUntil, null);
    assert.equal(queued.checkpoint?.remaining.modelCalls, 3);
    assert.deepEqual(
      (await store.readSteps(queuedId)).map(({ outcome }) => outcome),
      ['timeout'],
    );
    assert.equal((await post('disconnect')).status, 202);
    await db
      .update(agentRuns)
      .set({ dueAt: 0 })
      .where(eq(agentRuns.id, queuedId));
    respond = async () => answer();
    assert.equal((await post('disconnect')).status, 200);
    assert.deepEqual(
      (await store.readSteps(queuedId)).map(({ outcome }) => outcome),
      ['timeout', 'output'],
    );

    // Completed results persisted before day-level evidence still replay as-is.
    delete firstBody.facts.prior.days;
    delete firstBody.facts.recent.days;
    await db
      .update(agentRuns)
      .set({ result: { status: 200, body: firstBody } })
      .where(eq(agentRuns.id, firstId));
    const beforeLegacy = payloads.length;
    const legacy = await post('success');
    assert.equal(legacy.status, 200);
    assert.deepEqual(await legacy.json(), firstBody);
    assert.equal(payloads.length, beforeLegacy);
  } finally {
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
  console.log('Agent analysis recovery HTTP checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
