import { and, eq, inArray } from 'drizzle-orm';
import type { createDb } from '@/db';
import { habitLogs, habits } from '@/db/schema';

const dayMs = 86_400_000;

export function utcDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function creationDate(timestamp: string | null) {
  if (!timestamp) return null;
  // SQLite CURRENT_TIMESTAMP has no offset and is UTC. Also accept ISO
  // timestamps with an explicit offset; never use the runtime's local zone.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp)
    ? `${timestamp.replace(' ', 'T')}Z`
    : timestamp;
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      normalized,
    )
  )
    return null;
  const sourceDate = new Date(`${normalized.slice(0, 10)}T00:00:00Z`);
  const instant = new Date(normalized);
  if (
    !Number.isFinite(+sourceDate) ||
    utcDate(sourceDate) !== normalized.slice(0, 10) ||
    !Number.isFinite(+instant)
  )
    return null;
  return utcDate(instant);
}

async function getOwnedHabitRows(
  db: ReturnType<typeof createDb>,
  userId: number,
  habitId: number,
  dates: string[],
) {
  return db
    .select({
      active: habits.isActive,
      createdAt: habits.createdAt,
      date: habitLogs.date,
      level: habitLogs.goalLevel,
    })
    .from(habits)
    .leftJoin(
      habitLogs,
      and(
        eq(habits.isActive, true),
        eq(habitLogs.habitId, habits.id),
        inArray(habitLogs.date, dates),
      ),
    )
    .where(and(eq(habits.id, habitId), eq(habits.userId, userId)));
}

export async function buildHabitContext(
  db: ReturnType<typeof createDb>,
  userId: number,
  habitId: number,
  now: Date,
) {
  const today = Date.parse(`${utcDate(now)}T00:00:00Z`);
  const dates = Array.from({ length: 14 }, (_, index) =>
    utcDate(new Date(today - (14 - index) * dayMs)),
  );
  const rows = await getOwnedHabitRows(db, userId, habitId, dates);
  const habit = rows[0];
  if (!habit) return { status: 'not_found' } as const;
  if (!habit.active) return { status: 'inactive' } as const;

  const created = creationDate(habit.createdAt);
  if (created === null || created > utcDate(now))
    return { status: 'unknown_creation' } as const;

  // The database enforces one log per (habit, date).
  const levels = new Map(rows.map(({ date, level }) => [date, level]));
  const summarize = (window: string[]) => {
    const eligible = window.filter((label) => label >= created);
    const daysByLevel = { A: 0, B: 0, C: 0 };
    let loggedDays = 0;
    for (const label of eligible) {
      if (!levels.has(label)) continue;
      loggedDays++;
      const level = levels.get(label);
      if (level === 'A' || level === 'B' || level === 'C') daysByLevel[level]++;
    }
    return {
      from: window[0],
      through: window[window.length - 1],
      eligibleDays: eligible.length,
      partialHistory: eligible.length < 7,
      loggedDays,
      daysByLevel,
    };
  };

  return {
    status: 'ready',
    facts: {
      prior: summarize(dates.slice(0, 7)),
      recent: summarize(dates.slice(7)),
    },
  } as const;
}

export type HabitFacts = Extract<
  Awaited<ReturnType<typeof buildHabitContext>>,
  { status: 'ready' }
>['facts'];

export function modelFacts(facts: HabitFacts) {
  const { prior, recent } = facts;
  return {
    prior: {
      eligibleDays: prior.eligibleDays,
      loggedDays: prior.loggedDays,
      daysByLevel: prior.daysByLevel,
    },
    recent: {
      eligibleDays: recent.eligibleDays,
      loggedDays: recent.loggedDays,
      daysByLevel: recent.daysByLevel,
    },
  };
}
