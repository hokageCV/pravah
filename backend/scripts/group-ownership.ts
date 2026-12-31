import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { sign } from 'hono/jwt';
import app from '../src/app';
import { createDb } from '../src/db';
import { groupHabits, habitLogs, habits, users } from '../src/db/schema';
import { fixtureEnv } from './agent-fixture-data';

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-group-ownership-'));
  const env = fixtureEnv(`file:${join(directory, 'data.sqlite')}`);
  const db = createDb(env);
  const bindings = { ...env, PORT: String(env.PORT) };
  const owner = 1;
  const member = 2;
  const outsider = 3;

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await db.insert(users).values(
      [owner, member, outsider].map((id) => ({
        id,
        username: `fixture-${id}`,
        email: `fixture-${id}@example.test`,
        password: 'synthetic',
      })),
    );
    await db.insert(habits).values([
      { id: 101, userId: owner, name: 'owner habit shared' },
      { id: 102, userId: owner, name: 'owner habit private' },
      { id: 201, userId: member, name: 'member habit shared' },
      { id: 202, userId: member, name: 'member habit private' },
      { id: 301, userId: outsider, name: 'former member habit' },
    ]);
    const today = new Date().toISOString().slice(0, 10);
    await db.insert(habitLogs).values([
      { habitId: 101, date: today, goalLevel: 'A' },
      { habitId: 102, date: today, goalLevel: 'A' },
      { habitId: 201, date: today, goalLevel: 'B' },
      { habitId: 202, date: today, goalLevel: 'A' },
      { habitId: 301, date: today, goalLevel: 'C' },
    ]);

    const secret = env.JWT_SECRET;
    assert(secret);
    const tokens = new Map(
      await Promise.all(
        [owner, member, outsider].map(
          async (userId) =>
            [userId, await sign({ userId }, secret, 'HS256')] as const,
        ),
      ),
    );
    async function request(
      actor: number | null,
      path: string,
      status = 200,
      method = 'GET',
      body?: unknown,
    ) {
      const response = await app.request(
        path,
        {
          method,
          headers: {
            ...(actor !== null && {
              Authorization: `Bearer ${tokens.get(actor)}`,
            }),
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
          },
          body: JSON.stringify(body),
        },
        bindings,
      );
      assert.equal(
        response.status,
        status,
        `${method} ${path} as ${actor}: ${await response.clone().text()}`,
      );
      return response;
    }

    async function data<T>(response: Promise<Response>): Promise<T> {
      return (await (await response).json<{ data: T }>()).data;
    }

    const group = await data<{ id: number }>(
      request(owner, '/groups', 201, 'POST', { name: 'Sharing' }),
    );
    const otherGroup = await data<{ id: number }>(
      request(owner, '/groups', 201, 'POST', { name: 'Second group' }),
    );
    const base = `/groups/${group.id}`;
    const [year, month] = today.split('-');
    const gradesPath = `${base}/grades/${year}/${month}`;
    const logsPath = `/habit_logs/grouped-logs?group_id=${group.id}`;
    const addMember = (actor: number, userId: number, status: number) =>
      request(actor, `${base}/members`, status, 'POST', { userId });
    const removeMember = (actor: number, userId: number, status: number) =>
      request(actor, `${base}/members`, status, 'DELETE', { userId });
    const shareHabit = (actor: number, habitId: number, status: number) =>
      request(actor, `${base}/habits`, status, 'POST', { habitId });

    await request(null, `${base}/members`, 401);
    await addMember(outsider, outsider, 403);
    await shareHabit(outsider, 301, 403);
    await addMember(owner, member, 201);
    await addMember(member, outsider, 403);
    await removeMember(member, owner, 403);
    await removeMember(owner, owner, 400);
    await shareHabit(owner, 201, 403);
    await shareHabit(member, 102, 403);
    await shareHabit(member, 301, 403);

    const searchPath = `${base}/habits/search?query=habit`;
    const searchResults = await data<{ id: number }[]>(
      request(member, searchPath),
    );
    assert.deepEqual(searchResults.map(({ id }) => id).sort(), [201, 202]);
    await shareHabit(owner, 101, 201);
    await shareHabit(member, 201, 201);
    assert.deepEqual(await data(request(member, searchPath)), [
      { id: 202, name: 'member habit private' },
    ]);
    await request(owner, `${base}/habits/201`, 403, 'DELETE');

    // Simulate an orphaned share left by an old membership removal.
    await db.insert(groupHabits).values({ groupId: group.id, habitId: 301 });

    for (const path of [
      `${base}/members`,
      `${base}/members/search?query=fixture`,
      `${base}/members/with-habits`,
      `${base}/habits`,
      `${base}/habits/${owner}`,
      searchPath,
      gradesPath,
    ]) {
      await request(outsider, path, 403);
    }
    assert.deepEqual(await data(request(member, `${base}/members`)), [
      { userId: owner, username: 'fixture-1' },
      { userId: member, username: 'fixture-2' },
    ]);
    assert.deepEqual(
      await data(request(owner, `${base}/members/search?query=fixture`)),
      [{ id: outsider, username: 'fixture-3' }],
    );
    assert.deepEqual(await data(request(member, `${base}/habits/${owner}`)), [
      { habitId: 101, name: 'owner habit shared', description: null },
    ]);
    assert.deepEqual(
      await data(request(member, `${base}/habits/${outsider}`)),
      [],
    );
    assert.deepEqual(await data(request(owner, `${base}/habits`)), [
      { habitId: 201, habitName: 'member habit shared' },
      { habitId: 101, habitName: 'owner habit shared' },
    ]);
    const membersWithHabits = await data<{ userId: number; habitId: number }[]>(
      request(member, `${base}/members/with-habits`),
    );
    assert.deepEqual(
      membersWithHabits.map(({ userId, habitId }) => ({ userId, habitId })),
      [
        { userId: owner, habitId: 101 },
        { userId: member, habitId: 201 },
      ],
    );
    assert.deepEqual(await data(request(member, gradesPath)), [
      { userId: owner, username: 'fixture-1', grade: 3 },
      { userId: member, username: 'fixture-2', grade: 2 },
    ]);

    await db
      .insert(habits)
      .values({ id: 103, userId: owner, name: 'month boundary habit' });
    await request(owner, `/groups/${otherGroup.id}/habits`, 201, 'POST', {
      habitId: 103,
    });
    await db.insert(habitLogs).values([
      { habitId: 103, date: '2024-01-31', goalLevel: 'C' },
      { habitId: 103, date: '2024-02-01', goalLevel: 'A' },
      { habitId: 103, date: '2024-02-29', goalLevel: 'B' },
      { habitId: 103, date: '2024-03-01', goalLevel: 'A' },
    ]);
    for (const [month, grade] of [
      [1, 1],
      [2, 5],
      [3, 3],
    ]) {
      assert.deepEqual(
        await data(
          request(owner, `/groups/${otherGroup.id}/grades/2024/${month}`),
        ),
        [{ userId: owner, username: 'fixture-1', grade }],
        `UTC grades for 2024-${month}`,
      );
    }

    const groupLogs = (actor: number) =>
      data<{ habitId: number; date: string }[]>(request(actor, logsPath));
    assert.deepEqual(await groupLogs(outsider), []);
    assert.deepEqual(
      await data(request(owner, '/habit_logs/grouped-logs?group_id=999')),
      [],
    );
    for (const actor of [owner, member]) {
      assert.deepEqual(
        (await groupLogs(actor)).map(({ habitId, date }) => ({
          habitId,
          date,
        })),
        [
          { habitId: 101, date: today },
          { habitId: 201, date: today },
        ],
      );
    }

    await request(owner, `/groups/${otherGroup.id}/members`, 201, 'POST', {
      userId: member,
    });
    await request(member, `/groups/${otherGroup.id}/habits`, 201, 'POST', {
      habitId: 201,
    });

    // Verify that a failed share cleanup rolls back the membership removal.
    await db.run(sql`
      CREATE TRIGGER fail_share_cleanup BEFORE DELETE ON group_habits
      WHEN OLD.habit_id = 201
      BEGIN SELECT RAISE(ABORT, 'fixture cleanup failure'); END
    `);
    await removeMember(owner, member, 500);
    await request(member, `${base}/members`, 200);
    assert.deepEqual(
      (await groupLogs(member)).map(({ habitId }) => habitId),
      [101, 201],
    );
    await db.run(sql`DROP TRIGGER fail_share_cleanup`);

    await removeMember(owner, member, 200);
    await request(member, `${base}/habits`, 403);
    assert.deepEqual(await groupLogs(member), []);
    assert.deepEqual(
      (await groupLogs(owner)).map(({ habitId }) => habitId),
      [101],
    );
    assert.deepEqual(
      await db
        .select({ groupId: groupHabits.groupId })
        .from(groupHabits)
        .where(eq(groupHabits.habitId, 201)),
      [{ groupId: otherGroup.id }],
    );
    await addMember(owner, member, 201);
    await addMember(owner, outsider, 201);
    assert.deepEqual(
      (await groupLogs(member)).map(({ habitId }) => habitId),
      [101],
    );
    assert.deepEqual(
      (await groupLogs(outsider)).map(({ habitId }) => habitId),
      [101],
    );
    await shareHabit(member, 201, 201);
    await request(member, `${base}/habits/201`, 200, 'DELETE');
    assert.deepEqual(
      (await groupLogs(owner)).map(({ habitId }) => habitId),
      [101],
    );

    assert.equal(await (await request(null, '/')).text(), 'OK');
    console.log('Group ownership regressions passed');
  } finally {
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
