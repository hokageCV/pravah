import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { createDb } from '@/db';
import { habits } from '@/db/schema';

export const matchInput = z.strictObject({
  name: z.string().trim().min(1).max(500),
});

// Discovery stays between the authenticated client and Pravah. The client
// submits a chosen ID separately, where analysis checks ownership again.
export async function matchHabits(
  db: ReturnType<typeof createDb>,
  userId: number,
  name: string,
) {
  const limit = 5;
  const rows = await db
    .select({ id: habits.id, name: habits.name })
    .from(habits)
    .where(
      and(
        eq(habits.userId, userId),
        eq(habits.isActive, true),
        sql`instr(lower(${habits.name}), lower(${name})) > 0`,
      ),
    )
    .orderBy(habits.id)
    .limit(limit + 1);
  return {
    matches: rows.slice(0, limit),
    hasMore: rows.length > limit,
    clarification:
      rows.length === 0
        ? 'No active habit matched. Try another name.'
        : rows.length > 1
          ? 'Which habit did you mean?'
          : null,
  };
}
