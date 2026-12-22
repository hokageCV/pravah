import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { createDb } from '@/db';
import {
  groupHabits,
  groupMembers,
  habitLogs,
  habits,
  insertHabitLogSchema,
  patchHabitLogSchema,
} from '@/db/schema';
import { groupMembershipExists } from '@/modules/groups/group-access';
import { calculateStreaks } from './calculate_streak';
import { createHabitLog } from './create-habit-log';

export async function create(c: Context) {
  let body = await c.req.json();

  let parseResult = insertHabitLogSchema.safeParse(body);
  if (!parseResult.success) {
    console.error(
      '❌ HabitLog insert validation failed:',
      parseResult.error.format(),
    );
    return c.json(
      { error: 'Required fields missing or invalid date format' },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );
  }

  let userId = c.get('currentUser').id;
  let { habitId, goalLevel, date } = parseResult.data;
  const db = createDb(c.env);

  try {
    let result = await db.transaction((tx) =>
      createHabitLog(tx, { userId, habitId, goalLevel, date }),
    );
    switch (result.status) {
      case 'created':
        return c.json({ data: result.log }, HttpStatusCodes.CREATED);
      case 'duplicate': {
        const when =
          result.log.date === new Date().toISOString().slice(0, 10)
            ? 'today'
            : result.log.date;
        return c.json(
          {
            error: `You have already logged this habit for ${when}. Recorded level: ${result.log.goalLevel}.`,
          },
          HttpStatusCodes.CONFLICT,
        );
      }
      case 'not-found':
        return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);
      case 'forbidden':
        return c.json(
          { error: 'You do not have access to this habit' },
          HttpStatusCodes.FORBIDDEN,
        );
      case 'unconfigured':
        return c.json(
          { error: 'Set this goal level for the habit before logging it.' },
          HttpStatusCodes.UNPROCESSABLE_ENTITY,
        );
    }
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error ? error.message : 'An unknown error occurred.',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  } finally {
    db.$client.close();
  }
}

export async function index(c: Context) {
  let db = createDb(c.env);
  let userId = c.get('currentUser').id;

  let url = new URL(c.req.url);
  let habitIdParam = url.searchParams.get('habit_id');
  let habitId = Number(habitIdParam);
  if (!habitIdParam || Number.isNaN(habitId))
    return c.json(
      { error: 'Missing or invalid habit_id' },
      HttpStatusCodes.BAD_REQUEST,
    );

  let yearParam = url.searchParams.get('year');
  let year: number | undefined;
  if (yearParam !== null && yearParam !== '') {
    year = Number(yearParam);
    if (
      !Number.isInteger(year) ||
      Number.isNaN(year) ||
      year < 1970 ||
      year > 2100
    )
      return c.json(
        { error: 'Invalid year. Expected YYYY between 1970 and 2100' },
        HttpStatusCodes.BAD_REQUEST,
      );
  }

  try {
    let [habit] = await db
      .select()
      .from(habits)
      .where(eq(habits.id, habitId))
      .limit(1);
    if (!habit)
      return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);
    if (habit.userId !== userId)
      return c.json(
        { error: 'You do not have access to this habit' },
        HttpStatusCodes.FORBIDDEN,
      );

    if (year === undefined) {
      let allHabitLogs = await db
        .select()
        .from(habitLogs)
        .where(eq(habitLogs.habitId, habitId))
        .all();
      let streakInfo = calculateStreaks(allHabitLogs);

      return c.json(
        { data: { logs: allHabitLogs, streakInfo } },
        HttpStatusCodes.OK,
      );
    }

    let startStr = `${year}-01-01`;
    let endStr = `${year}-12-31`;
    let [yearLogs, allDates] = await Promise.all([
      db
        .select()
        .from(habitLogs)
        .where(
          and(
            eq(habitLogs.habitId, habitId),
            gte(habitLogs.date, startStr),
            lte(habitLogs.date, endStr),
          ),
        )
        .all(),
      db
        .select({ date: habitLogs.date })
        .from(habitLogs)
        .where(eq(habitLogs.habitId, habitId))
        .all(),
    ]);
    let streakInfo = calculateStreaks(allDates);

    return c.json({ data: { logs: yearLogs, streakInfo } }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while fetching habit logs',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

function ownedHabitLog(
  db: ReturnType<typeof createDb>,
  id: number,
  userId: number,
) {
  return and(
    eq(habitLogs.id, id),
    inArray(
      habitLogs.habitId,
      db
        .select({ id: habits.id })
        .from(habits)
        .where(eq(habits.userId, userId)),
    ),
  );
}

export async function show(c: Context) {
  let id = Number(c.req.param('id'));
  if (!id || Number.isNaN(id))
    return c.json(
      { error: 'Invalid or missing habit log ID' },
      HttpStatusCodes.BAD_REQUEST,
    );

  const userId = c.get('currentUser').id;
  const db = createDb(c.env);
  try {
    let [habitLog] = await db
      .select()
      .from(habitLogs)
      .where(ownedHabitLog(db, id, userId))
      .limit(1);
    if (!habitLog)
      return c.json(
        { error: 'Habit log not found' },
        HttpStatusCodes.NOT_FOUND,
      );

    return c.json({ data: habitLog }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while retrieving habit log',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  } finally {
    db.$client.close();
  }
}

export async function update(c: Context) {
  let body = await c.req.json();

  let id = Number(c.req.param('id'));
  if (!id || Number.isNaN(id))
    return c.json(
      { error: 'Invalid or missing habit log ID' },
      HttpStatusCodes.BAD_REQUEST,
    );

  let parseResult = patchHabitLogSchema.safeParse(body);
  if (!parseResult.success) {
    console.error(
      '❌ Habit log insert validation failed:',
      parseResult.error.format(),
    );
    return c.json(
      { error: 'Required fields missing' },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );
  }

  const { date, goalLevel } = parseResult.data;

  if (date === undefined && goalLevel === undefined)
    return c.json(
      { error: 'No fields provided to update' },
      HttpStatusCodes.BAD_REQUEST,
    );

  const userId = c.get('currentUser').id;
  const db = createDb(c.env);
  try {
    let [updatedHabitLog] = await db
      .update(habitLogs)
      .set({ date, goalLevel })
      .where(ownedHabitLog(db, id, userId))
      .returning();
    if (!updatedHabitLog)
      return c.json(
        { error: 'Habit log not found' },
        HttpStatusCodes.NOT_FOUND,
      );

    return c.json({ data: updatedHabitLog }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while updating habit log',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  } finally {
    db.$client.close();
  }
}

export async function destroy(c: Context) {
  let id = Number(c.req.param('id'));
  if (!id || Number.isNaN(id))
    return c.json(
      { error: 'Invalid or missing habit log ID' },
      HttpStatusCodes.BAD_REQUEST,
    );

  const userId = c.get('currentUser').id;
  const db = createDb(c.env);
  try {
    let result = await db
      .delete(habitLogs)
      .where(ownedHabitLog(db, id, userId))
      .run();

    if (result.rowsAffected === 0)
      return c.json(
        { error: 'Habit log not found' },
        HttpStatusCodes.NOT_FOUND,
      );

    return c.json({ data: id }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while deleting habit log',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  } finally {
    db.$client.close();
  }
}

export async function groupLogs(c: Context) {
  const groupId = Number(c.req.query('group_id'));
  if (!Number.isSafeInteger(groupId) || groupId <= 0)
    return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);

  const userId = c.get('currentUser').id;
  const now = new Date();
  const startStr = `${now.toISOString().slice(0, 7)}-01`;
  const endStr = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  )
    .toISOString()
    .slice(0, 10);

  const db = createDb(c.env);
  try {
    // Both the viewer and the habit owner must still belong to this group.
    const sharedHabits = db
      .select({ habitId: groupHabits.habitId })
      .from(groupHabits)
      .innerJoin(habits, eq(habits.id, groupHabits.habitId))
      .innerJoin(groupMembers, eq(groupMembers.groupId, groupHabits.groupId))
      .where(
        and(
          eq(groupHabits.groupId, groupId),
          eq(groupMembers.userId, habits.userId),
          groupMembershipExists(db, groupId, userId),
        ),
      );
    const logs = await db
      .select()
      .from(habitLogs)
      .where(
        and(
          inArray(habitLogs.habitId, sharedHabits),
          gte(habitLogs.date, startStr),
          lte(habitLogs.date, endStr),
        ),
      )
      .orderBy(habitLogs.habitId);

    return c.json({ data: logs }, HttpStatusCodes.OK);
  } catch {
    return c.json(
      { error: 'Unable to fetch group logs' },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  } finally {
    db.$client.close();
  }
}

export async function getStreaks(c: Context) {
  let url = new URL(c.req.url);
  let habitIdParam = url.searchParams.get('habit_id');
  let habitId = Number(habitIdParam);
  if (!habitIdParam || Number.isNaN(habitId))
    return c.json(
      { error: 'Missing or invalid habit_id' },
      HttpStatusCodes.BAD_REQUEST,
    );

  const userId = c.get('currentUser').id;
  const db = createDb(c.env);
  try {
    const rows = await db
      .select({ date: habitLogs.date })
      .from(habits)
      .leftJoin(habitLogs, eq(habitLogs.habitId, habits.id))
      .where(and(eq(habits.id, habitId), eq(habits.userId, userId)))
      .all();
    if (rows.length === 0)
      return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);

    const logs = rows.flatMap(({ date }) => (date === null ? [] : [{ date }]));
    const streakInfo = calculateStreaks(logs);

    return c.json({ data: streakInfo }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while calculating streaks',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  } finally {
    db.$client.close();
  }
}

export async function getWeeklyLogs(c: Context) {
  let db = createDb(c.env);
  let userId = c.get('currentUser').id;

  let url = new URL(c.req.url);
  let habitIdsParam = url.searchParams.get('habit_ids');
  if (!habitIdsParam)
    return c.json({ error: 'Missing habit_ids' }, HttpStatusCodes.BAD_REQUEST);

  let habitIds = habitIdsParam
    .split(',')
    .map(Number)
    .filter((id) => !Number.isNaN(id));
  if (habitIds.length === 0)
    return c.json({ error: 'Invalid habit_ids' }, HttpStatusCodes.BAD_REQUEST);

  let now = new Date();
  let weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 6);
  let startStr = weekAgo.toISOString().split('T')[0];
  let endStr = now.toISOString().split('T')[0];

  try {
    let userHabits = await db
      .select({ id: habits.id })
      .from(habits)
      .where(eq(habits.userId, userId))
      .all();

    let userHabitIds = new Set(userHabits.map((h) => h.id));
    let authorizedIds = habitIds.filter((id) => userHabitIds.has(id));

    if (authorizedIds.length === 0)
      return c.json({ data: [] }, HttpStatusCodes.OK);

    let logs = await db
      .select()
      .from(habitLogs)
      .where(
        and(
          inArray(habitLogs.habitId, authorizedIds),
          gte(habitLogs.date, startStr),
          lte(habitLogs.date, endStr),
        ),
      )
      .orderBy(habitLogs.habitId, habitLogs.date);

    return c.json({ data: logs }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while fetching weekly logs',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}
