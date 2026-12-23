import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createDb } from '../src/db';
import { agentRuns, agentSteps, users } from '../src/db/schema';
import {
  type AgentRunCheckpoint,
  agentRunLeaseMs,
  agentRunRetentionMs,
  createAgentRunStore,
  maxAgentRunAttempts,
  maxStoredRunsPerOwner,
  pruneExpiredAgentRuns,
} from '../src/modules/agent/agent.run-store';
import type { AgentStepEvent } from '../src/modules/agent/agent.steps';
import { fixtureEnv } from './agent-fixture-data';

const question = 'Synthetic question that must not be saved';
const fingerprint = (input: string) =>
  createHash('sha256').update(input).digest('hex');
const initial: AgentRunCheckpoint = {
  version: 1,
  remaining: { modelCalls: 4, toolCalls: 3 },
  state: null,
};
const request = (requestKey: string) => ({
  requestKey,
  inputFingerprint: fingerprint(question),
  checkpoint: initial,
});
const toolStep = {
  type: 'tool',
  tool: 'get_habit_summary',
  outcome: 'allowed',
  durationMs: 5,
} satisfies AgentStepEvent;
const modelStep = {
  type: 'model',
  outcome: 'tool_call',
  durationMs: 10,
  inputTokens: 100,
  outputTokens: 20,
} satisfies AgentStepEvent;

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-agent-runs-'));
  const env = fixtureEnv(`file:${join(directory, 'data.sqlite')}`);
  const db = createDb(env);
  const peerDb = createDb(env);
  let time = Date.parse('2026-01-08T00:00:00Z');
  const now = () => time;
  const store = createAgentRunStore(db, 1, now);
  const peer = createAgentRunStore(peerDb, 1, now);
  const other = createAgentRunStore(peerDb, 2, now);
  const rawSteps = (id: string) =>
    db.select().from(agentSteps).where(eq(agentSteps.runId, id));

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await db.insert(users).values(
      [1, 2].map((id) => ({
        id,
        username: `fixture-${id}`,
        email: `fixture-${id}@example.test`,
        password: 'synthetic',
      })),
    );

    const input = request('same-key');
    const opens = await Promise.all([store.open(input), peer.open(input)]);
    assert.deepEqual(opens.map(({ status }) => status).sort(), [
      'created',
      'existing',
    ]);
    const created = opens.find((item) => item.status === 'created');
    const duplicate = opens.find((item) => item.status === 'existing');
    assert(created && duplicate);
    assert.equal(duplicate.run.id, created.run.id);
    const { id, expiresAt } = created.run;
    assert.equal(expiresAt, time + agentRunRetentionMs);
    assert(!JSON.stringify(created.run).includes(question));
    assert.equal(
      (await peer.open({ ...input, inputFingerprint: fingerprint('changed') }))
        .status,
      'conflict',
    );
    const otherRun = await other.open(input);
    assert.equal(otherRun.status, 'created');
    assert.notEqual(otherRun.run.id, id);
    assert.equal((await other.claim(id)).status, 'unavailable');

    const claims = await Promise.all([store.claim(id), peer.claim(id)]);
    assert.deepEqual(claims.map(({ status }) => status).sort(), [
      'claimed',
      'unavailable',
    ]);
    const first = claims.find((item) => item.status === 'claimed')?.run;
    assert(first);
    assert.equal(first.attempts, 1);
    const reserved: AgentRunCheckpoint = {
      ...initial,
      remaining: { modelCalls: 3, toolCalls: 2 },
    };
    const modelWithPrivateFields = {
      ...modelStep,
      question,
      providerError: question,
    };
    const progress = await store.commit(
      first,
      { status: 'running', checkpoint: reserved },
      [modelWithPrivateFields],
    );
    assert(progress);
    assert.deepEqual(await peer.readSteps(id), [{ ...modelStep, sequence: 1 }]);
    assert.equal(
      await other.commit(progress, { status: 'running', checkpoint: initial }),
      null,
    );
    assert.equal(
      await store.commit(first, { status: 'running', checkpoint: initial }),
      null,
    );

    time += agentRunLeaseMs;
    assert.equal(
      await store.commit(progress, { status: 'running', checkpoint: initial }),
      null,
    );
    const reclaim = await Promise.all([peer.claim(id), store.claim(id)]);
    assert.deepEqual(reclaim.map(({ status }) => status).sort(), [
      'claimed',
      'unavailable',
    ]);
    const second = reclaim.find((item) => item.status === 'claimed')?.run;
    assert(second);
    assert.equal(second.attempts, 2);
    assert.equal(second.expiresAt, expiresAt);
    assert.deepEqual(second.checkpoint, reserved);
    assert.equal(
      await store.commit(progress, { status: 'running', checkpoint: initial }, [
        toolStep,
      ]),
      null,
    );
    assert.equal((await store.readSteps(id)).length, 1);

    const withResult: AgentRunCheckpoint = {
      ...reserved,
      state: { summary: { loggedDays: 4 } },
    };
    await db.run(sql`CREATE TRIGGER reject_agent_step BEFORE INSERT ON agent_steps
      BEGIN SELECT RAISE(ABORT, 'synthetic step failure'); END`);
    await assert.rejects(
      peer.commit(second, { status: 'running', checkpoint: withResult }, [
        toolStep,
      ]),
    );
    await db.run(sql`DROP TRIGGER reject_agent_step`);
    const rolledBack = await store.open(input);
    assert.equal(rolledBack.status, 'existing');
    assert.equal(rolledBack.run.version, second.version);
    assert.deepEqual(rolledBack.run.checkpoint, reserved);
    assert.equal((await rawSteps(id)).length, 1);

    const toolWithPrivateFields = {
      ...toolStep,
      result: question,
      sequence: 99,
    };
    const queued = await peer.commit(
      second,
      { status: 'queued', dueAt: time + 200, checkpoint: withResult },
      [toolWithPrivateFields],
    );
    assert(queued);
    assert.equal(queued.leaseUntil, null);
    assert.deepEqual(await store.readSteps(id), [
      { ...modelStep, sequence: 1 },
      { ...toolStep, sequence: 2 },
    ]);
    assert.deepEqual(await other.readSteps(id), []);
    time += 199;
    assert.equal((await store.claim(id)).status, 'unavailable');
    time += 1;
    const third = await store.claim(id);
    assert.equal(third.status, 'claimed');
    assert.deepEqual(third.run.checkpoint, withResult);
    const terminal = { status: 200, body: { answer: 'Original result' } };
    assert(
      await store.commit(third.run, { status: 'completed', result: terminal }),
    );
    const replay = await peer.open(input);
    assert.equal(replay.status, 'existing');
    assert.equal(replay.run.status, 'completed');
    assert.equal(replay.run.expiresAt, expiresAt);
    assert.equal(replay.run.checkpoint, null);
    assert.deepEqual(replay.run.result, terminal);
    assert.equal((await store.claim(id)).status, 'unavailable');
    assert.equal(await store.cancel(input.requestKey), null);

    const bounded = await store.open(request('attempt-limit'));
    assert.equal(bounded.status, 'created');
    for (let attempt = 1; attempt <= maxAgentRunAttempts; attempt++) {
      const claim = await store.claim(bounded.run.id);
      assert.equal(claim.status, 'claimed');
      assert.equal(claim.run.attempts, attempt);
      time += agentRunLeaseMs;
    }
    const exhausted = await peer.claim(bounded.run.id);
    assert.equal(exhausted.status, 'failed');
    assert.equal(exhausted.run.attempts, maxAgentRunAttempts);
    assert.equal(exhausted.run.checkpoint, null);
    const failedReplay = await store.open(request('attempt-limit'));
    assert.equal(failedReplay.status, 'existing');
    assert.deepEqual(failedReplay.run.result, exhausted.run.result);

    const incompatible = await store.open(request('incompatible'));
    assert.equal(incompatible.status, 'created');
    await db
      .update(agentRuns)
      .set({
        checkpoint: sql`json_set(${agentRuns.checkpoint}, '$.version', 999)`,
      })
      .where(eq(agentRuns.id, incompatible.run.id));
    assert.equal((await store.claim(incompatible.run.id)).status, 'failed');

    const cancelInput = request('cancel-and-delete');
    const cancellable = await store.open(cancelInput);
    assert.equal(cancellable.status, 'created');
    const claim = await store.claim(cancellable.run.id);
    assert.equal(claim.status, 'claimed');
    const lease = await store.commit(
      claim.run,
      { status: 'running', checkpoint: reserved },
      [toolStep],
    );
    assert(lease);
    assert.equal(await other.cancel(cancelInput.requestKey), null);
    assert.equal(await other.remove(cancelInput.requestKey), false);
    assert.equal((await peer.cancel(cancelInput.requestKey))?.checkpoint, null);
    assert.equal(
      await store.commit(lease, { status: 'completed', result: terminal }),
      null,
    );
    const cancelled = await store.open(cancelInput);
    assert.equal(cancelled.status, 'existing');
    assert.equal(cancelled.run.status, 'cancelled');
    assert.equal((await store.claim(lease.id)).status, 'unavailable');
    assert.equal(await peer.remove(cancelInput.requestKey), true);
    assert.deepEqual(await rawSteps(lease.id), []);
    const recreated = await store.open(cancelInput);
    assert.equal(recreated.status, 'created');
    assert.notEqual(recreated.run.id, lease.id);
    assert.equal(
      await store.commit(lease, { status: 'completed', result: terminal }),
      null,
    );

    // At the exact expiry boundary, neither active leases nor replay are visible.
    time = expiresAt - 1;
    const expiring = await other.claim(otherRun.run.id);
    assert.equal(expiring.status, 'claimed');
    assert.equal(expiring.run.leaseUntil, expiresAt);
    time++;
    assert.equal(
      await other.commit(expiring.run, {
        status: 'completed',
        result: terminal,
      }),
      null,
    );
    assert.equal((await peer.open(input)).status, 'expired');
    assert.deepEqual(await store.readSteps(id), []);
    assert.equal((await rawSteps(id)).length, 2);
    await assert.rejects(pruneExpiredAgentRuns(db, -1, now));
    assert.equal(await pruneExpiredAgentRuns(db, 1, now), 1);
    assert.equal(await pruneExpiredAgentRuns(db, 1, now), 1);
    assert.equal(await pruneExpiredAgentRuns(db, 1, now), 0);
    assert.deepEqual(await rawSteps(id), []);
    assert.equal((await store.open(cancelInput)).status, 'existing');

    // Exercise the production clock expression and owner-FK cleanup locally.
    const sqlClock = createAgentRunStore(peerDb, 2);
    const real = await sqlClock.open(request('sql-clock'));
    assert.equal(real.status, 'created');
    assert.equal(real.run.expiresAt - real.run.dueAt, agentRunRetentionMs);
    const realClaim = await sqlClock.claim(real.run.id);
    assert.equal(realClaim.status, 'claimed');
    assert(
      await sqlClock.commit(
        realClaim.run,
        { status: 'completed', result: terminal },
        [toolStep],
      ),
    );
    await db.run(sql`
      WITH RECURSIVE slots(n) AS (
        SELECT 1 UNION ALL SELECT n + 1 FROM slots WHERE n < ${maxStoredRunsPerOwner - 2}
      )
      INSERT INTO agent_runs (id, user_id, request_key, input_fingerprint, status, due_at, expires_at)
      SELECT 'slot-' || n, 2, 'slot-' || n, 'fixture', 'cancelled', 1, 2 FROM slots
    `);
    const lastSlot = await Promise.all([
      sqlClock.open(request('last-a')),
      createAgentRunStore(db, 2).open(request('last-b')),
    ]);
    assert.deepEqual(lastSlot.map((item) => item.status).sort(), [
      'capacity',
      'created',
    ]);
    assert.equal(
      (await sqlClock.open(request('sql-clock'))).status,
      'existing',
    );
    await peerDb.delete(users).where(eq(users.id, 2));
    assert.deepEqual(await rawSteps(real.run.id), []);
    assert.deepEqual(
      await db.select().from(agentRuns).where(eq(agentRuns.userId, 2)),
      [],
    );
  } finally {
    db.$client.close();
    peerDb.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
  console.log('Agent run store regression checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
