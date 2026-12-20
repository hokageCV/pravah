import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
} from 'drizzle-orm';
import { createDb } from '@/db';
import { goals, habitLogs, habits, telegramLinks } from '@/db/schema';
import type { EnvType } from '@/env';
import { sendReplies } from './telegram.bot';

export const REMINDER_CRON = '30 * * * *';
const DELIVERY_WINDOW_MS = 60 * 60_000;
const MAX_ATTEMPTS_PER_RUN = 20;

export async function sendDailyReminders(env: EnvType, now = new Date()) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return;

  const logDate = now.toISOString().slice(0, 10);
  const windowStart = new Date(now.getTime() - DELIVERY_WINDOW_MS);
  const db = createDb(env);
  try {
    // Keep the eligibility rules aligned with /log: an active habit needs a goal.
    const pendingHabit = exists(
      db
        .select({ id: habits.id })
        .from(habits)
        .innerJoin(goals, eq(goals.habitId, habits.id))
        .leftJoin(
          habitLogs,
          and(eq(habitLogs.habitId, habits.id), eq(habitLogs.date, logDate)),
        )
        .where(
          and(
            eq(habits.userId, telegramLinks.userId),
            eq(habits.isActive, true),
            inArray(goals.level, ['A', 'B', 'C']),
            isNull(habitLogs.id),
          ),
        ),
    );
    const links = await db
      .select()
      .from(telegramLinks)
      .where(and(isNotNull(telegramLinks.reminderTime), pendingHabit))
      .orderBy(telegramLinks.userId);

    const schedules = new Map<
      string,
      { local: LocalDateTime; cutoff: LocalDateTime }
    >();
    let attempts = 0;
    for (const link of links) {
      if (!link.reminderTime) continue;
      let schedule = schedules.get(link.reminderTimeZone);
      if (!schedule) {
        const formatter = new Intl.DateTimeFormat('en-GB', {
          timeZone: link.reminderTimeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        });
        schedule = {
          local: localDateTime(now, formatter),
          cutoff: localDateTime(windowStart, formatter),
        };
        schedules.set(link.reminderTimeZone, schedule);
      }
      const { local, cutoff } = schedule;
      // A check just after midnight may cover yesterday's reminder.
      const reminderDate =
        link.reminderTime <= local.time ? local.date : cutoff.date;
      if (
        (reminderDate === local.date && local.time < link.reminderTime) ||
        (reminderDate === cutoff.date && cutoff.time >= link.reminderTime) ||
        (link.lastReminderDate && link.lastReminderDate >= reminderDate)
      )
        continue;

      // Claim before sending: a timed-out Bot API call may have delivered.
      // Recheck settings and eligibility in case they changed during the run.
      const [claimed] = await db
        .update(telegramLinks)
        .set({ lastReminderDate: reminderDate })
        .where(
          and(
            eq(telegramLinks.userId, link.userId),
            eq(telegramLinks.telegramUserId, link.telegramUserId),
            eq(telegramLinks.createdAt, link.createdAt),
            eq(telegramLinks.reminderTime, link.reminderTime),
            eq(telegramLinks.reminderTimeZone, link.reminderTimeZone),
            or(
              isNull(telegramLinks.lastReminderDate),
              lt(telegramLinks.lastReminderDate, reminderDate),
            ),
            pendingHabit,
          ),
        )
        .returning({ telegramUserId: telegramLinks.telegramUserId });
      if (claimed)
        await sendReplies(token, Number(claimed.telegramUserId), [
          'You still have habits to log today. Send /log to get started.',
        ]);

      attempts++;
      if (attempts >= MAX_ATTEMPTS_PER_RUN) break;
    }
  } finally {
    db.$client.close();
  }
}

type LocalDateTime = { date: string; time: string };

function localDateTime(
  now: Date,
  formatter: Intl.DateTimeFormat,
): LocalDateTime {
  const parts = formatter.formatToParts(now);
  const fields = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return {
    date: `${fields.year}-${fields.month}-${fields.day}`,
    time: `${fields.hour}:${fields.minute}`,
  };
}
