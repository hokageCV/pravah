import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { createDb } from '@/db';
import { habits } from '@/db/schema';
import { buildHabitContext, modelFacts } from './agent.context';

const selectedAlias = 'selected';

export const agentTools = {
  list_my_habits: {
    description: 'List the alias for the selected active habit, if available.',
    inputSchema: z.strictObject({}),
    strict: true,
  },
  get_habit_summary: {
    description:
      'Get aggregate log counts for the selected habit in two completed seven-day UTC windows.',
    inputSchema: z.strictObject({ habit: z.literal(selectedAlias) }),
    strict: true,
  },
} as const;

export type AgentToolScope = Readonly<{
  userId: number;
  habitId: number;
  now: Date;
}>;

export async function dispatchAgentTool(
  db: ReturnType<typeof createDb>,
  { userId, habitId, now }: AgentToolScope,
  name: unknown,
  input: unknown,
) {
  try {
    switch (name) {
      case 'list_my_habits': {
        if (!agentTools.list_my_habits.inputSchema.safeParse(input).success)
          return { error: 'invalid_arguments' } as const;

        const [selected] = await db
          .select({ available: sql<number>`1` })
          .from(habits)
          .where(
            and(
              eq(habits.userId, userId),
              eq(habits.id, habitId),
              eq(habits.isActive, true),
            ),
          )
          .limit(1);
        return { habits: selected ? [selectedAlias] : [] } as const;
      }
      case 'get_habit_summary': {
        if (!agentTools.get_habit_summary.inputSchema.safeParse(input).success)
          return { error: 'invalid_arguments' } as const;

        const context = await buildHabitContext(db, userId, habitId, now);
        return context.status === 'ready'
          ? { summary: modelFacts(context.facts) }
          : ({ error: 'habit_unavailable' } as const);
      }
      default:
        return { error: 'unknown_tool' } as const;
    }
  } catch {
    return { error: 'tool_failed' } as const;
  }
}
