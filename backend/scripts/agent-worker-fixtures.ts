import assert from 'node:assert/strict';
import type { createDb } from '../src/db';
import { agentRuns, telegramUpdates } from '../src/db/schema';
import type { EnvType } from '../src/env';
import worker from '../src/index';
import { createAgentRunStore } from '../src/modules/agent/agent.run-store';
import { setFixtureAccess } from './agent-fixture-data';

export async function checkAgentWorker(
  db: ReturnType<typeof createDb>,
  env: EnvType,
  tokens: string[],
) {
  const origin = 'https://coach.example';
  const preflight = await worker.fetch(
    new Request('https://api.example/agent/analysis', {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,idempotency-key',
      },
    }),
    { ...env, PORT: String(env.PORT), FRONTEND_URLS: origin },
  );
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.match(
    preflight.headers.get('Access-Control-Allow-Headers') ?? '',
    /idempotency-key/i,
  );

  const schedule = (cron: string) =>
    worker.scheduled(
      { cron, scheduledTime: Date.now(), noRetry() {} },
      { ...env, TELEGRAM_BOT_TOKEN: undefined },
    );
  await db.insert(telegramUpdates).values({ updateId: 1, processedAt: 1 });
  await db.insert(agentRuns).values({
    id: 'expired',
    userId: 1,
    requestKey: 'expired',
    inputFingerprint: '0'.repeat(64),
    status: 'cancelled',
    dueAt: 1,
    expiresAt: 2,
  });
  await schedule('0 0 * * *');
  await schedule('30 * * * *');
  assert.equal((await db.select().from(agentRuns)).length, 1);
  await schedule('*/15 * * * *');
  assert.equal((await db.select().from(agentRuns)).length, 0);
  assert.equal((await db.select().from(telegramUpdates)).length, 1);
  await schedule('17 3 * * *');
  assert.equal((await db.select().from(telegramUpdates)).length, 0);

  const owner = createAgentRunStore(db, 1);
  const key = 'worker-cancellation';
  for (const enabled of ['false', 'true']) {
    if (enabled === 'true') await setFixtureAccess(db, 1, 'revoked');
    const opened = await owner.open({
      requestKey: key,
      inputFingerprint: '0'.repeat(64),
      checkpoint: {
        version: 1,
        remaining: { modelCalls: 4, toolCalls: 4 },
        state: null,
      },
    });
    assert.equal(opened.status, 'created');
    const claim = await owner.claim(opened.run.id);
    assert.equal(claim.status, 'claimed');
    const manage = (
      method: 'POST' | 'DELETE',
      token?: string,
      requestKey = key,
    ) =>
      worker.fetch(
        new Request(
          `https://api.example/agent/analysis${method === 'POST' ? '/cancel' : ''}`,
          {
            method,
            headers: {
              'Idempotency-Key': requestKey,
              ...(token && { Authorization: `Bearer ${token}` }),
            },
          },
        ),
        { ...env, AGENT_ENABLED: enabled, PORT: String(env.PORT) },
      );
    for (const method of ['POST', 'DELETE'] as const) {
      assert.equal((await manage(method)).status, 401);
      assert.equal((await manage(method, tokens[1])).status, 404);
      assert.equal((await manage(method, tokens[0], 'bad key')).status, 400);
    }
    assert.equal((await manage('POST', tokens[0])).status, 204);
    assert.equal(
      await owner.commit(claim.run, {
        status: 'completed',
        result: { status: 200, body: {} },
      }),
      null,
    );
    assert.equal((await manage('DELETE', tokens[0])).status, 204);
    assert.equal((await db.select().from(agentRuns)).length, 0);
  }
  await setFixtureAccess(db, 1, 'approved');
}
