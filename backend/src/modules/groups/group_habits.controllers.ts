import { and, eq, isNull, like } from 'drizzle-orm';
import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { createDb } from '@/db';
import {
  groupHabits,
  groupMembers,
  habits,
  insertGroupHabitSchema,
} from '@/db/schema';
import { sanitizeInput } from '@/utils/text';
import { groupMembership, groupMembershipExists } from './group-access';

export async function create(c: Context) {
  let db = createDb(c.env);
  let body = await c.req.json();
  let currentUserId = c.get('currentUser').id;

  let groupId = Number(c.req.param('groupId'));
  if (!groupId || Number.isNaN(groupId))
    return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);

  let parseResult = insertGroupHabitSchema.safeParse(body);
  if (!parseResult.success) {
    console.error(
      '❌ Group Habit insert validation failed:',
      parseResult.error.format(),
    );
    return c.json(
      { error: 'Required fields missing' },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );
  }

  let { habitId } = parseResult.data;

  try {
    let entry = await db.transaction(async (tx) => {
      let shareable = await tx
        .select({ id: habits.id })
        .from(habits)
        .innerJoin(groupMembers, groupMembership(groupId, currentUserId))
        .where(and(eq(habits.id, habitId), eq(habits.userId, currentUserId)))
        .get();

      if (!shareable) return;

      return tx
        .insert(groupHabits)
        .values({ groupId, habitId })
        .returning()
        .get();
    });

    if (!entry)
      return c.json(
        { error: 'Only group members can share their own habits' },
        HttpStatusCodes.FORBIDDEN,
      );

    return c.json({ data: entry }, HttpStatusCodes.CREATED);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while creating association.',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

export async function index(c: Context) {
  let db = createDb(c.env);

  let groupId = Number(c.req.param('groupId'));
  if (!groupId || Number.isNaN(groupId)) {
    return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);
  }

  try {
    let memberHabits = await db
      .select({ habitId: habits.id, habitName: habits.name })
      .from(groupHabits)
      .innerJoin(habits, eq(groupHabits.habitId, habits.id))
      .innerJoin(
        groupMembers,
        and(
          eq(groupMembers.groupId, groupHabits.groupId),
          eq(groupMembers.userId, habits.userId),
        ),
      )
      .where(
        and(
          eq(groupHabits.groupId, groupId),
          groupMembershipExists(db, groupId, c.get('currentUser').id),
        ),
      )
      .orderBy(habits.name);

    return c.json({ data: memberHabits }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while fetching association.',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

export async function show(c: Context) {
  let db = createDb(c.env);

  let groupId = Number(c.req.param('groupId'));
  if (!groupId || Number.isNaN(groupId))
    return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);

  let userId = Number(c.req.param('userId'));
  if (!userId || Number.isNaN(userId))
    return c.json({ error: 'Invalid user ID' }, HttpStatusCodes.BAD_REQUEST);

  try {
    let results = await db
      .select({
        habitId: habits.id,
        name: habits.name,
        description: habits.description,
      })
      .from(habits)
      .innerJoin(groupHabits, eq(habits.id, groupHabits.habitId))
      .innerJoin(groupMembers, groupMembership(groupId, userId))
      .where(
        and(
          eq(habits.userId, userId), // habit owner as user
          eq(groupHabits.groupId, groupId), // habit from group
          groupMembershipExists(db, groupId, c.get('currentUser').id),
        ),
      );

    return c.json({ data: results }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while retrieving data',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

export async function destroy(c: Context) {
  let db = createDb(c.env);
  let currentUserId = c.get('currentUser').id;

  let groupId = Number(c.req.param('groupId'));
  if (!groupId || Number.isNaN(groupId))
    return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);

  let habitId = Number(c.req.param('habitId'));
  if (!habitId || Number.isNaN(habitId))
    return c.json(
      { error: 'Invalid habit ID in request body' },
      HttpStatusCodes.BAD_REQUEST,
    );

  try {
    let [habit] = await db
      .select()
      .from(habits)
      .where(eq(habits.id, habitId))
      .limit(1);

    if (!habit)
      return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);
    if (habit.userId !== currentUserId)
      return c.json(
        { error: 'Unauthorized: only habit owner can remove habit' },
        HttpStatusCodes.FORBIDDEN,
      );

    let result = await db
      .delete(groupHabits)
      .where(
        and(eq(groupHabits.groupId, groupId), eq(groupHabits.habitId, habitId)),
      )
      .run();

    if (result.rowsAffected === 0)
      return c.json({ error: 'Habit not found' }, HttpStatusCodes.NOT_FOUND);

    return c.json({ data: habitId }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while deleting habit.',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

export async function search(c: Context) {
  let db = createDb(c.env);
  let currentUserId = c.get('currentUser').id;

  let url = new URL(c.req.url);
  let raw_query = (url.searchParams.get('query') || '').trim().toLowerCase();
  if (!raw_query)
    return c.json(
      { error: 'Search query not found.' },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );

  let groupId = Number(c.req.param('groupId'));
  if (!groupId || Number.isNaN(groupId))
    return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);

  let search_query = sanitizeInput(raw_query);

  try {
    let matchedHabits = await db
      .select({ id: habits.id, name: habits.name })
      .from(habits)
      .leftJoin(
        groupHabits,
        and(
          eq(groupHabits.habitId, habits.id),
          eq(groupHabits.groupId, groupId),
        ),
      )
      .where(
        and(
          like(habits.name, `%${search_query}%`),
          eq(habits.userId, currentUserId),
          isNull(groupHabits.habitId),
          groupMembershipExists(db, groupId, currentUserId),
        ),
      )
      .limit(10);

    return c.json({ data: matchedHabits }, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while fetching habits',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}
