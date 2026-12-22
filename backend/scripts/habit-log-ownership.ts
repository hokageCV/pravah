import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { sign } from 'hono/jwt';
import app from '../src/app';
import { createDb } from '../src/db';
import { habitLogs } from '../src/db/schema';
import { fixtureEnv, seedAgentFixtures } from './agent-fixture-data';

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'pravah-habit-log-'));
  const env = fixtureEnv(`file:${join(dir, 'data.sqlite')}`);
  const db = createDb(env);

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await seedAgentFixtures(db);

    assert(env.JWT_SECRET);
    const ownerToken = await sign({ userId: 1 }, env.JWT_SECRET, 'HS256');
    const otherToken = await sign({ userId: 2 }, env.JWT_SECRET, 'HS256');
    const bindings = { ...env, PORT: String(env.PORT) };

    async function request(
      method: 'GET' | 'PATCH' | 'DELETE',
      path: string,
      status: number,
      {
        token = ownerToken,
        payload,
      }: { token?: string | null; payload?: unknown } = {},
    ) {
      const response = await app.request(
        `/habit_logs/${path}`,
        {
          method,
          headers: {
            ...(token && { Authorization: `Bearer ${token}` }),
            ...(payload !== undefined && {
              'Content-Type': 'application/json',
            }),
          },
          body: JSON.stringify(payload),
        },
        bindings,
      );
      assert.equal(
        response.status,
        status,
        `${method} /habit_logs/${path}: ${await response.clone().text()}`,
      );
      return response.json();
    }

    const initialLogs = await db.select().from(habitLogs).orderBy(habitLogs.id);
    const owned = initialLogs.find((log) => log.habitId === 12);
    const foreign = initialLogs.find((log) => log.habitId === 11);
    assert(owned && foreign);
    const ownedId = owned.id;
    const ownedPath = String(ownedId);
    const foreignPath = String(foreign.id);
    const missingPath = '999';

    assert.deepEqual(await request('GET', ownedPath, 200), { data: owned });
    assert.deepEqual(
      await request('GET', foreignPath, 200, { token: otherToken }),
      {
        data: foreign,
      },
    );

    for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
      const payload = method === 'PATCH' ? { goalLevel: 'B' } : undefined;
      const notFound = { error: 'Habit log not found' };
      assert.deepEqual(
        await request(method, foreignPath, 404, { payload }),
        notFound,
      );
      assert.deepEqual(
        await request(method, missingPath, 404, { payload }),
        notFound,
      );
      assert.deepEqual(
        await request(method, ownedPath, 401, { token: null, payload }),
        { error: 'Unauthorized' },
      );
    }

    assert.deepEqual(await request('PATCH', ownedPath, 400, { payload: {} }), {
      error: 'No fields provided to update',
    });
    for (const payload of [
      { id: 999 },
      { habitId: foreign.habitId },
      { habitId: 10, goalLevel: 'B' },
      { id: 999, date: '2026-01-10' },
      { unexpected: true, goalLevel: 'B' },
    ]) {
      assert.deepEqual(await request('PATCH', ownedPath, 422, { payload }), {
        error: 'Required fields missing',
      });
    }
    assert.deepEqual(
      await db.select().from(habitLogs).orderBy(habitLogs.id),
      initialLogs,
    );

    for (const habitId of [foreign.habitId, missingPath]) {
      assert.deepEqual(
        await request('GET', `streaks?habit_id=${habitId}`, 404),
        {
          error: 'Habit not found',
        },
      );
    }
    assert.deepEqual(
      await request('GET', 'streaks?habit_id=12', 401, { token: null }),
      {
        error: 'Unauthorized',
      },
    );
    assert.deepEqual(await request('GET', 'streaks?habit_id=12', 200), {
      data: { currentStreak: 0, longestStreak: 2 },
    });
    assert.deepEqual(await request('GET', 'streaks?habit_id=13', 200), {
      data: { currentStreak: 0, longestStreak: 0 },
    });

    async function readOwnedLog() {
      return db.select().from(habitLogs).where(eq(habitLogs.id, ownedId)).get();
    }

    const date = '2026-01-10';
    const datePatch = await request('PATCH', ownedPath, 200, {
      payload: { date },
    });
    const dateEdited = await readOwnedLog();
    assert.equal(dateEdited?.date, date);
    assert.equal(dateEdited?.goalLevel, owned.goalLevel);
    assert.deepEqual(datePatch, { data: dateEdited });

    const goalLevel = 'B';
    const levelPatch = await request('PATCH', ownedPath, 200, {
      payload: { goalLevel },
    });
    const levelEdited = await readOwnedLog();
    assert.equal(levelEdited?.habitId, owned.habitId);
    assert.equal(levelEdited?.date, date);
    assert.equal(levelEdited?.goalLevel, goalLevel);
    assert.deepEqual(levelPatch, { data: levelEdited });

    assert.deepEqual(await request('DELETE', ownedPath, 200), {
      data: ownedId,
    });
    assert.equal(await readOwnedLog(), undefined);
    assert.deepEqual(
      await request('GET', foreignPath, 200, { token: otherToken }),
      {
        data: foreign,
      },
    );

    console.log('Habit log ownership checks passed');
  } finally {
    db.$client.close();
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
