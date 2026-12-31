import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createDb } from '../src/db';
import {
  goals,
  habitLogs,
  habits,
  telegramLinks,
  users,
} from '../src/db/schema';
import { sendDailyReminders } from '../src/modules/telegram/telegram.reminders';
import { fixtureEnv } from './agent-fixture-data';

const now = new Date('2026-01-08T18:30:00Z');
const logDate = '2026-01-08';
const reminder =
  'You still have habits to log today. Send /log to get started.';

type ReminderFixture = {
  time: string | null;
  zone?: string;
  expectedDate?: string;
  lastDate?: string;
  logged?: boolean;
  active?: boolean;
  goal?: boolean;
};

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-telegram-reminders-'));
  const env = {
    ...fixtureEnv(`file:${join(directory, 'reminders.sqlite')}`),
    TELEGRAM_BOT_TOKEN: '777:synthetic-token',
  };
  const db = createDb(env);
  const realFetch = globalThis.fetch;
  const calls: { url: string; chatId: number; text: string }[] = [];
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(input), chatId: body.chat_id, text: body.text });
    return Response.json({ ok: true });
  };

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    const recipients: ReminderFixture[] = [
      ...Array.from({ length: 20 }, () => ({ time: '17:30' })),
      ...Array.from({ length: 22 }, () => ({
        time: '18:30',
        expectedDate: logDate,
      })),
      { time: '23:30', zone: 'Asia/Kolkata', expectedDate: logDate },
      { time: '18:31' },
      { time: '18:00', logged: true },
      { time: '18:00', active: false },
      { time: '18:00', goal: false },
      { time: '18:00', lastDate: logDate },
      { time: null },
    ];
    const fixtures = recipients.map((fixture, index) => ({
      ...fixture,
      id: index + 1,
      chatId: index + 1001,
    }));

    await db.insert(users).values(
      fixtures.map(({ id }) => ({
        id,
        username: `fixture-${id}`,
        email: `fixture-${id}@example.test`,
        password: 'unused',
      })),
    );
    await db.insert(habits).values(
      fixtures.map(({ id, active }) => ({
        id,
        userId: id,
        name: 'Fixture habit',
        isActive: active ?? true,
      })),
    );
    await db.insert(goals).values(
      fixtures
        .filter(({ goal }) => goal !== false)
        .map(({ id }) => ({
          habitId: id,
          level: 'A' as const,
          description: 'Fixture goal',
        })),
    );
    await db.insert(habitLogs).values(
      fixtures
        .filter(({ logged }) => logged)
        .map(({ id }) => ({
          habitId: id,
          date: logDate,
          goalLevel: 'A' as const,
        })),
    );
    await db.insert(telegramLinks).values(
      fixtures.map(({ id, chatId, time, zone, lastDate }) => ({
        userId: id,
        telegramUserId: String(chatId),
        createdAt: now.getTime(),
        reminderTime: time,
        reminderTimeZone: zone ?? 'UTC',
        lastReminderDate: lastDate,
      })),
    );

    const expectedCalls = fixtures
      .filter(({ expectedDate }) => expectedDate)
      .map(({ chatId }) => ({
        url: `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        chatId,
        text: reminder,
      }));
    await sendDailyReminders(env, now);
    assert.deepEqual(calls, expectedCalls);
    await sendDailyReminders(env, now);
    assert.deepEqual(calls, expectedCalls);

    const links = await db
      .select({
        userId: telegramLinks.userId,
        date: telegramLinks.lastReminderDate,
      })
      .from(telegramLinks)
      .orderBy(telegramLinks.userId);
    assert.deepEqual(
      links,
      fixtures.map(({ id, lastDate, expectedDate }) => ({
        userId: id,
        date: expectedDate ?? lastDate ?? null,
      })),
    );
    console.log(
      'Telegram reminder fixture passed (23 due recipients and repeat run)',
    );
  } finally {
    globalThis.fetch = realFetch;
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
