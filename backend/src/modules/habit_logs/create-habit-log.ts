import { and, eq } from 'drizzle-orm';
import type { DbTransaction } from '@/db';
import { goals, habitLogs, habits } from '@/db/schema';

type CreateHabitLogInput = {
  userId: number;
  habitId: number;
  date?: string;
  goalLevel: 'A' | 'B' | 'C';
  activeOnly?: boolean;
};

type HabitLog = typeof habitLogs.$inferSelect;
type CreateHabitLogResult =
  | { status: 'created'; log: HabitLog }
  | { status: 'duplicate'; log: HabitLog }
  | { status: 'not-found' }
  | { status: 'forbidden' }
  | { status: 'unconfigured' };

export async function createHabitLog(
  tx: DbTransaction,
  { userId, habitId, date, goalLevel, activeOnly }: CreateHabitLogInput,
): Promise<CreateHabitLogResult> {
  const [habit] = await tx
    .select({ isActive: habits.isActive })
    .from(habits)
    .where(and(eq(habits.id, habitId), eq(habits.userId, userId)))
    .limit(1);
  if (activeOnly && !habit?.isActive) return { status: 'not-found' };
  if (!habit) {
    // Keep the web API's distinction without reading another owner's habit data.
    const [existing] = await tx
      .select({ id: habits.id })
      .from(habits)
      .where(eq(habits.id, habitId))
      .limit(1);
    return { status: existing ? 'forbidden' : 'not-found' };
  }

  const logDate = date ?? new Date().toISOString().slice(0, 10);
  const sameDay = and(
    eq(habitLogs.habitId, habitId),
    eq(habitLogs.date, logDate),
  );
  const [existingLog] = await tx
    .select()
    .from(habitLogs)
    .where(sameDay)
    .limit(1);
  if (existingLog) return { status: 'duplicate', log: existingLog };

  const [goal] = await tx
    .select({ id: goals.id })
    .from(goals)
    .where(and(eq(goals.habitId, habitId), eq(goals.level, goalLevel)))
    .limit(1);
  if (!goal) return { status: 'unconfigured' };

  const [log] = await tx
    .insert(habitLogs)
    .values({ habitId, goalLevel, date: logDate })
    .onConflictDoNothing({ target: [habitLogs.habitId, habitLogs.date] })
    .returning();
  if (log) return { status: 'created', log };

  const [conflictingLog] = await tx
    .select()
    .from(habitLogs)
    .where(sameDay)
    .limit(1);
  if (!conflictingLog) throw new Error('Conflicting habit log not found');
  return { status: 'duplicate', log: conflictingLog };
}
