import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { createInsertSchema, createSelectSchema } from 'drizzle-zod';
import { z } from 'zod';
import type {
  AgentRunCheckpoint,
  AgentRunResult,
} from '@/modules/agent/agent.run-store';
import type { AgentStepEvent } from '@/modules/agent/agent.steps';

const timestamps = {
  createdAt: text().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text()
    .default(sql`CURRENT_TIMESTAMP`)
    .$onUpdate(() => new Date().toISOString()),
};

// ===========================================================

export const users = sqliteTable('users', {
  id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
  username: text().notNull(),
  email: text().unique().notNull(),
  password: text().notNull(),
  emailVerified: integer({ mode: 'boolean' }).default(false),
  ...timestamps,
  role: text({ enum: ['user', 'admin'] })
    .notNull()
    .default('user'),
  coachAccess: text({
    enum: ['none', 'pending', 'approved', 'rejected', 'revoked'],
  })
    .notNull()
    .default('none'),
  coachRequestedAt: integer(), // Unix milliseconds
});

export const selectUserSchema = createSelectSchema(users);

export const insertUserSchema = z.object({
  username: z.string().min(1).max(500),
  email: z.string().email(),
  password: z.string(),
});

export const patchUserSchema = insertUserSchema.partial();

// ===========================================================

export const habits = sqliteTable(
  'habits',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    userId: integer({ mode: 'number' })
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text().notNull(),
    isActive: integer({ mode: 'boolean' }).default(true),
    description: text(),
    ...timestamps,
  },
  (table) => [index('user_id_idx').on(table.userId)],
);

export const selectHabitSchema = createSelectSchema(habits);

export const insertHabitSchema = createInsertSchema(habits, {
  name: (schema) => schema.min(1).max(500),
})
  .required({ name: true })
  .omit({ createdAt: true, updatedAt: true, userId: true });

export const patchHabitSchema = insertHabitSchema.partial();

// ===========================================================

export const goals = sqliteTable(
  'goals',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    habitId: integer({ mode: 'number' })
      .references(() => habits.id, { onDelete: 'cascade' })
      .notNull(),
    level: text({ enum: ['A', 'B', 'C'] }).notNull(),
    targetValue: integer({ mode: 'number' }).notNull().default(1),
    unit: text().notNull().default(''),
    description: text().notNull(),
    ...timestamps,
  },
  (table) => [index('habit_id_idx').on(table.habitId)],
);

export const selectGoalSchema = createSelectSchema(goals);

export const insertGoalSchema = createInsertSchema(goals)
  .required({ level: true, habitId: true, description: true })
  .omit({ createdAt: true, updatedAt: true });

export const patchGoalSchema = insertGoalSchema.partial();

// ===========================================================

export const habitLogs = sqliteTable(
  'habit_logs',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    habitId: integer({ mode: 'number' })
      .references(() => habits.id, { onDelete: 'cascade' })
      .notNull(),
    date: text().default(sql`CURRENT_DATE`).notNull(),
    goalLevel: text({ enum: ['A', 'B', 'C'] }).notNull(),
    ...timestamps,
  },
  (table) => [
    index('date_idx').on(table.date),
    unique('habit_id_date_unique').on(table.habitId, table.date),
  ],
);

export const selectHabitLogSchema = createSelectSchema(habitLogs);

export const insertHabitLogSchema = createInsertSchema(habitLogs)
  .required({ habitId: true, goalLevel: true })
  .omit({ createdAt: true, updatedAt: true })
  .extend({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(
        (date) => {
          const [year, month, day] = date.split('-').map(Number);
          const d = new Date(year, month - 1, day);
          return (
            d.getFullYear() === year &&
            d.getMonth() === month - 1 &&
            d.getDate() === day
          );
        },
        {
          message: 'Invalid date',
        },
      )
      .optional(),
  });

export const patchHabitLogSchema = insertHabitLogSchema
  .pick({ date: true, goalLevel: true })
  .partial()
  .strict();

// ===========================================================

export const groups = sqliteTable('groups', {
  id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  ownerId: integer({ mode: 'number' })
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  ...timestamps,
});

export const selectGroupSchema = createSelectSchema(groups);

export const insertGroupSchema = createInsertSchema(groups, {
  name: (schema) => schema.min(1).max(100),
})
  .required({ name: true })
  .omit({ createdAt: true, updatedAt: true, ownerId: true });

export const patchGroupSchema = insertGroupSchema.partial();

// ==== ==== ==== ====

export const groupMembers = sqliteTable(
  'group_members',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    groupId: integer({ mode: 'number' })
      .references(() => groups.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer({ mode: 'number' })
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index('group_member_id_idx').on(table.userId),
    unique('group_members_unique_on_group_id_user_id').on(
      table.groupId,
      table.userId,
    ),
  ],
);

export const selectGroupMemberSchema = createSelectSchema(groupMembers);

export const insertGroupMemberSchema = createInsertSchema(groupMembers)
  .required({ userId: true })
  .omit({ createdAt: true, updatedAt: true, groupId: true });

export const patchGroupMemberSchema = insertGroupMemberSchema.partial();

// ==== ==== ==== ====

export const groupHabits = sqliteTable(
  'group_habits',
  {
    id: integer({ mode: 'number' }).primaryKey({ autoIncrement: true }),
    groupId: integer({ mode: 'number' })
      .references(() => groups.id, { onDelete: 'cascade' })
      .notNull(),
    habitId: integer({ mode: 'number' })
      .references(() => habits.id, { onDelete: 'cascade' })
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index('group_habit_id_idx').on(table.habitId),
    unique('group_habits_unique_on_group_id_habit_id').on(
      table.groupId,
      table.habitId,
    ),
  ],
);

export const selectGroupHabitSchema = createSelectSchema(groupHabits);

export const insertGroupHabitSchema = createInsertSchema(groupHabits)
  .required({ habitId: true })
  .omit({ createdAt: true, updatedAt: true, groupId: true });

export const patchGroupHabitSchema = insertGroupHabitSchema.partial();

// ===========================================================

export const telegramLinks = sqliteTable('telegram_links', {
  userId: integer()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  telegramUserId: text().notNull().unique(),
  createdAt: integer().notNull(),
  reminderTime: text(),
  reminderTimeZone: text().notNull().default('UTC'),
  lastReminderDate: text(),
});

export const telegramLinkTokens = sqliteTable(
  'telegram_link_tokens',
  {
    userId: integer()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique(),
    expiresAt: integer().notNull(),
    createdAt: integer().notNull(),
  },
  (table) => [index('telegram_link_tokens_expiry_idx').on(table.expiresAt)],
);

export const telegramUpdates = sqliteTable(
  'telegram_updates',
  {
    updateId: integer().primaryKey(),
    processedAt: integer().notNull(),
  },
  (table) => [index('telegram_updates_processed_idx').on(table.processedAt)],
);

export const telegramRateLimits = sqliteTable(
  'telegram_rate_limits',
  {
    key: text().primaryKey(),
    windowStart: integer().notNull(),
    count: integer().notNull(),
  },
  (table) => [index('telegram_rate_limits_window_idx').on(table.windowStart)],
);

export const telegramCoachTickets = sqliteTable(
  'telegram_coach_tickets',
  {
    id: text().primaryKey(),
    userId: integer()
      .notNull()
      .references(() => telegramLinks.userId, { onDelete: 'cascade' }),
    telegramUserId: text().notNull(),
    linkCreatedAt: integer().notNull(),
    originalMessageId: integer().notNull(),
    originalMessageDate: integer().notNull(),
    questionFingerprint: text().notNull(),
    disclosureVersion: text().notNull(),
    botMessageId: integer(),
    editLeaseUntil: integer(),
    offeredHabitIds: text({ mode: 'json' }).$type<number[]>().notNull(),
    habitId: integer(),
    status: text({
      enum: ['picking', 'disclosing', 'confirmed', 'cancelled'],
    }).notNull(),
    expiresAt: integer().notNull(),
  },
  (table) => [
    unique('telegram_coach_tickets_source_unique').on(
      table.userId,
      table.originalMessageId,
    ),
    index('telegram_coach_tickets_expiry_idx').on(table.expiresAt),
  ],
);

export const agentReservations = sqliteTable(
  'agent_reservations',
  {
    id: integer().primaryKey(),
    day: text().notNull(),
    // No cascading FK: deleting an account must not restore today's spend.
    userId: integer().notNull(),
    reservedMicroUsd: integer().notNull(),
  },
  (table) => [
    index('agent_reservations_day_user_idx').on(table.day, table.userId),
  ],
);

export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text().primaryKey(),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    requestKey: text().notNull(),
    inputFingerprint: text().notNull(),
    status: text({
      enum: ['queued', 'running', 'completed', 'failed', 'cancelled'],
    }).notNull(),
    checkpoint: text({ mode: 'json' }).$type<AgentRunCheckpoint>(),
    result: text({ mode: 'json' }).$type<AgentRunResult>(),
    version: integer().notNull().default(0),
    attempts: integer().notNull().default(0),
    stepCount: integer().notNull().default(0),
    dueAt: integer().notNull(),
    leaseUntil: integer(),
    expiresAt: integer().notNull(),
  },
  (table) => [
    unique('agent_runs_owner_request_unique').on(
      table.userId,
      table.requestKey,
    ),
    index('agent_runs_expiry_idx').on(table.expiresAt, table.id),
  ],
);

export const agentSteps = sqliteTable(
  'agent_steps',
  {
    runId: text()
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    sequence: integer().notNull(),
    event: text({ mode: 'json' }).$type<AgentStepEvent>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.sequence] })],
);
