import { and, eq } from 'drizzle-orm';
import type { DbTransaction } from '@/db';
import { goals, habitLogs, habits, telegramLinks } from '@/db/schema';
import { createHabitLog } from '@/modules/habit_logs/create-habit-log';
import { hashLinkToken, redeemLink, revokeLink } from './telegram.store';

const HELP = [
  'To connect this chat, open your Pravah profile and select Connect Telegram.',
  '/habits — list active habits and their goal levels',
  '/log <habit-id> <A|B|C> — log a goal level',
  '/status — see logged habits for today (UTC)',
  '/unlink — disconnect this chat',
  '/help — show commands',
].join('\n');

export function parseCommand(text: string, botUsername: string | undefined) {
  const [word, ...args] = text.trim().split(/\s+/);
  const [name, mention, ...extra] = word.split('@');
  if (
    extra.length ||
    (mention !== undefined &&
      mention.toLowerCase() !== botUsername?.toLowerCase())
  )
    return null;

  switch (name) {
    case '/start':
    case '/help':
    case '/habits':
    case '/status':
    case '/log':
    case '/unlink':
      return { name, args };
    default:
      return null;
  }
}

type Command = NonNullable<ReturnType<typeof parseCommand>>;

export async function handleCommand(
  tx: DbTransaction,
  command: Command,
  sender: string,
  messageDate: number,
  canLink: boolean,
): Promise<string[]> {
  const [first, second] = command.args;
  const count = command.args.length;

  if (command.name === '/start' && count > 0) {
    if (!canLink) return ['Telegram linking is currently unavailable.'];
    if (count !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(first))
      return [
        'That link is invalid. Request a new one in your Pravah profile.',
      ];
    const result = await redeemLink(
      tx,
      await hashLinkToken(first),
      sender,
      messageDate,
    );
    if (result === 'invalid')
      return [
        'That link is invalid or expired. Request a new one in your Pravah profile.',
      ];
    if (result === 'linked')
      return [
        'This Telegram or Pravah account is already linked. Disconnect it first.',
      ];
    return ['Pravah connected. Send /habits to list your habits.'];
  }
  if (command.name === '/start' || command.name === '/help') return [HELP];

  if (command.name !== '/log' && count !== 0) {
    return [`Usage: ${command.name}`];
  }

  const [link] = await tx
    .select()
    .from(telegramLinks)
    .where(eq(telegramLinks.telegramUserId, sender));
  if (!link) return ['Connect this chat in your Pravah profile first.'];
  // Telegram timestamps cannot establish the ordering of two events in the same second.
  if (messageDate <= link.createdAt)
    return [
      'This message is too old for your current link. Please resend the command.',
    ];

  const date = new Date(messageDate * 1_000).toISOString().slice(0, 10);
  switch (command.name) {
    case '/habits':
      return listHabits(tx, link.userId);
    case '/status':
      return listStatus(tx, link.userId, date);
    case '/unlink':
      await revokeLink(tx, link.userId);
      return ['Pravah disconnected.'];
    case '/log': {
      const habitId = Number(first);
      if (
        count !== 2 ||
        !/^[1-9]\d*$/.test(first) ||
        !Number.isSafeInteger(habitId) ||
        (second !== 'A' && second !== 'B' && second !== 'C')
      )
        return ['Usage: /log <habit-id> <A|B|C>'];
      const result = await createHabitLog(tx, {
        userId: link.userId,
        habitId,
        goalLevel: second,
        date,
        activeOnly: true,
      });
      switch (result.status) {
        case 'created':
          return [
            `Logged habit #${habitId} at level ${result.log.goalLevel} for ${date} UTC.`,
          ];
        case 'duplicate':
          return [
            `Habit #${habitId} was already logged at level ${result.log.goalLevel} for ${date} UTC.`,
          ];
        case 'unconfigured':
          return [
            `Level ${second} is not configured for habit #${habitId} (${date} UTC). Send /habits to see its levels.`,
          ];
        default:
          return [
            `Active habit not found (${date} UTC). Send /habits to see your habits.`,
          ];
      }
    }
  }
}

async function listHabits(
  tx: DbTransaction,
  userId: number,
): Promise<string[]> {
  const rows = await tx
    .select({ id: habits.id, name: habits.name, goal: goals })
    .from(habits)
    .leftJoin(goals, eq(goals.habitId, habits.id))
    .where(and(eq(habits.userId, userId), eq(habits.isActive, true)))
    .orderBy(habits.id, goals.level, goals.id);
  if (rows.length === 0) return ['You have no active habits.'];

  const entries = new Map<number, string>();
  for (const { id, name, goal } of rows) {
    const title = entries.get(id) ?? `#${id} ${name}`;
    entries.set(
      id,
      goal
        ? `${title}\n${goal.level}: ${goal.description}`
        : `${title}\nNo goals configured.`,
    );
  }
  return splitEntries('Active habits', [...entries.values()]);
}

async function listStatus(
  tx: DbTransaction,
  userId: number,
  date: string,
): Promise<string[]> {
  const rows = await tx
    .select({ id: habits.id, name: habits.name, level: habitLogs.goalLevel })
    .from(habitLogs)
    .innerJoin(habits, eq(habits.id, habitLogs.habitId))
    .where(
      and(
        eq(habits.userId, userId),
        eq(habits.isActive, true),
        eq(habitLogs.date, date),
      ),
    )
    .orderBy(habits.id);
  if (rows.length === 0) return [`No active habits logged for ${date} UTC.`];

  return splitEntries(
    `Logged for ${date} UTC`,
    rows.map(({ id, name, level }) => `#${id} ${name}: ${level}`),
  );
}

function splitEntries(heading: string, entries: string[]): string[] {
  const limit = 4_096;
  const prefix = `${heading}\n\n`;
  const messages: string[] = [];
  let message = prefix;

  for (const entry of entries) {
    const separator = message === prefix ? '' : '\n\n';
    if (message.length + separator.length + entry.length <= limit) {
      message += separator + entry;
      continue;
    }
    if (message !== prefix) messages.push(message);

    // A single goal description can exceed Telegram's limit.
    message = prefix;
    if (prefix.length + entry.length <= limit) {
      message += entry;
      continue;
    }
    for (const character of entry) {
      if (message.length + character.length > limit) {
        messages.push(message);
        message = prefix;
      }
      message += character;
    }
  }
  if (message !== prefix) messages.push(message);
  return messages;
}
