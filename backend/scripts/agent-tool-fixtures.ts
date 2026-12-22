import assert from 'node:assert/strict';
import { asSchema } from 'ai';
import type { createDb } from '../src/db';
import { agentReservations, habitLogs, habits } from '../src/db/schema';
import {
  agentTools,
  dispatchAgentTool,
} from '../src/modules/agent/agent.tools';
import { clock, privateHabitText } from './agent-fixture-data';

export async function runAgentToolFixtures(db: ReturnType<typeof createDb>) {
  assert.deepEqual(Object.keys(agentTools), [
    'list_my_habits',
    'get_habit_summary',
  ]);
  for (const { inputSchema } of Object.values(agentTools)) {
    const jsonSchema = await asSchema<unknown>(inputSchema).jsonSchema;
    assert.equal(jsonSchema.type, 'object');
    assert.equal(jsonSchema.additionalProperties, false);
  }

  const list = 'list_my_habits';
  const summary = 'get_habit_summary';
  const selected = { habit: 'selected' };
  const scope = { userId: 1, habitId: 10, now: clock() };
  const dispatch = (name: unknown, input: unknown, scoped = scope) =>
    dispatchAgentTool(db, scoped, name, input);
  const readState = () =>
    Promise.all([
      db.select().from(habits).orderBy(habits.id),
      db.select().from(habitLogs).orderBy(habitLogs.id),
      db.select().from(agentReservations),
    ]);
  const before = await readState();

  // User 1 owns multiple habits; only the selected alias may be returned.
  assert.deepEqual(await dispatch(list, {}), { habits: ['selected'] });
  assert.deepEqual(await dispatch(summary, selected), {
    summary: {
      prior: {
        eligibleDays: 7,
        loggedDays: 6,
        daysByLevel: { A: 0, B: 6, C: 0 },
      },
      recent: {
        eligibleDays: 7,
        loggedDays: 3,
        daysByLevel: { A: 1, B: 1, C: 1 },
      },
    },
  });
  const unavailable = { error: 'habit_unavailable' };
  for (const habitId of [11, 14, 999]) {
    const outside = { ...scope, habitId };
    assert.deepEqual(await dispatch(list, {}, outside), { habits: [] });
    assert.deepEqual(await dispatch(summary, selected, outside), unavailable);
  }
  assert.deepEqual(
    await dispatch(summary, selected, { ...scope, habitId: 15 }),
    unavailable,
  );
  // Same literal alias, different authenticated request and different logs.
  const otherScope = { ...scope, userId: 2, habitId: 11 };
  assert.deepEqual(await dispatch(list, {}, otherScope), {
    habits: ['selected'],
  });
  assert.deepEqual(await dispatch(summary, selected, otherScope), {
    summary: {
      prior: {
        eligibleDays: 7,
        loggedDays: 0,
        daysByLevel: { A: 0, B: 0, C: 0 },
      },
      recent: {
        eligibleDays: 7,
        loggedDays: 1,
        daysByLevel: { A: 0, B: 0, C: 1 },
      },
    },
  });

  const invalid = { error: 'invalid_arguments' };
  for (const input of [
    null,
    [],
    '{}',
    { habitId: 11 },
    { userId: 2 },
    { limit: 10_000 },
    JSON.parse('{"__proto__":{"habit":"selected"}}'),
  ]) {
    assert.deepEqual(await dispatch(list, input), invalid);
  }
  for (const input of [
    null,
    [],
    {},
    { habit: 10 },
    { habit: '11' },
    { habit: privateHabitText },
    { habit: "selected' OR 1=1 --" },
    { ...selected, habitId: 11, userId: 2 },
    { ...selected, days: 365 },
    { ...selected, from: '1900-01-01', through: '2100-01-01' },
  ]) {
    assert.deepEqual(await dispatch(summary, input), invalid);
  }
  for (const name of ['unknown', 'delete_habit', 'log_habit', 'constructor']) {
    assert.deepEqual(await dispatch(name, selected), { error: 'unknown_tool' });
  }
  assert.deepEqual(await readState(), before);
}
