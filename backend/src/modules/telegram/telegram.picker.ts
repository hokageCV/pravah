import { and, eq, exists, inArray } from 'drizzle-orm';
import type { DbTransaction } from '@/db';
import { goals, habits } from '@/db/schema';
import { createHabitLog } from '@/modules/habit_logs/create-habit-log';
import type { CallbackReply, TelegramMessage } from './telegram.bot';
import { getTelegramLink } from './telegram.store';

const PAGE_SIZE = 8;
const MENU_SECONDS = 5 * 60;
type Level = (typeof goals.$inferSelect)['level'];
const LEVELS: Level[] = ['A', 'B', 'C'];
type Link = NonNullable<Awaited<ReturnType<typeof getTelegramLink>>>;

type Action =
  | { type: 'cancel' }
  | { type: 'page'; page: number }
  | { type: 'habit'; habitId: number; page: number }
  | { type: 'level'; habitId: number; page: number; level: Level }
  | { type: 'save'; habitId: number; level: Level };

export function isLevel(value: string): value is Level {
  return value === 'A' || value === 'B' || value === 'C';
}

function parseInteger(value: string | undefined): number | undefined {
  if (!value || !/^[0-9a-z]{1,11}$/.test(value)) return;
  const number = Number.parseInt(value, 36);
  if (Number.isSafeInteger(number) && number.toString(36) === value)
    return number;
}

export function parsePickerData(data: string | undefined) {
  if (!data || data.length > 64) return;
  const [prefix, owner, generation, type, ...args] = data.split(':');
  const userId = parseInteger(owner);
  const createdAt = parseInteger(generation);
  if (prefix !== 'l1' || !userId || !createdAt) return;

  const [first, second, third] = args;
  const habitId = parseInteger(first);
  const page = parseInteger(type === 'p' ? first : second);
  const validPage =
    page !== undefined &&
    page <= Math.floor((Number.MAX_SAFE_INTEGER - PAGE_SIZE) / PAGE_SIZE);
  let action: Action;
  if (type === 'c' && args.length === 0) action = { type: 'cancel' };
  else if (type === 'p' && args.length === 1 && validPage)
    action = { type: 'page', page };
  else if (type === 'h' && args.length === 2 && habitId && validPage)
    action = { type: 'habit', habitId, page };
  else if (
    type === 'g' &&
    args.length === 3 &&
    habitId &&
    validPage &&
    isLevel(third)
  )
    action = { type: 'level', habitId, page, level: third };
  else if (type === 's' && args.length === 2 && habitId && isLevel(second))
    action = { type: 'save', habitId, level: second };
  else return;

  return { userId, createdAt, action };
}

function menuButton(
  link: Link,
  text: string,
  ...action:
    | ['c']
    | ['p', page: number]
    | ['h', habitId: number, page: number]
    | ['g', habitId: number, page: number, level: Level]
    | ['s', habitId: number, level: Level]
) {
  // Safe integers take at most 11 base-36 digits; even the longest action fits 64 bytes.
  const payload = action.map((arg) =>
    typeof arg === 'number' ? arg.toString(36) : arg,
  );
  return {
    text,
    callback_data: [
      'l1',
      link.userId.toString(36),
      link.createdAt.toString(36),
      ...payload,
    ].join(':'),
  };
}

function trimLabel(text: string, max: number): string {
  const characters = [...text.replace(/\s+/g, ' ').trim()];
  if (characters.length <= max) return characters.join('');
  return `${characters.slice(0, max - 1).join('')}…`;
}

export async function habitPicker(
  tx: DbTransaction,
  link: Link,
  page = 0,
): Promise<TelegramMessage> {
  const rows = await tx
    .select({ id: habits.id, name: habits.name })
    .from(habits)
    .where(
      and(
        eq(habits.userId, link.userId),
        eq(habits.isActive, true),
        exists(
          tx
            .select({ id: goals.id })
            .from(goals)
            .where(
              and(eq(goals.habitId, habits.id), inArray(goals.level, LEVELS)),
            ),
        ),
      ),
    )
    .orderBy(habits.id)
    .limit(PAGE_SIZE + 1)
    .offset(page * PAGE_SIZE);
  if (rows.length === 0) {
    if (page > 0) return habitPicker(tx, link);
    return { text: 'You have no active habits with goal levels configured.' };
  }

  const keyboard = rows
    .slice(0, PAGE_SIZE)
    .map(({ id, name }) => [
      menuButton(link, `#${id} ${trimLabel(name, 46)}`, 'h', id, page),
    ]);
  const navigation = [];
  if (page > 0) navigation.push(menuButton(link, '‹ Previous', 'p', page - 1));
  if (rows.length > PAGE_SIZE)
    navigation.push(menuButton(link, 'Next ›', 'p', page + 1));
  if (navigation.length) keyboard.push(navigation);
  keyboard.push([menuButton(link, 'Cancel', 'c')]);
  return {
    text: `Choose a habit to log. Page ${page + 1}.\nThis menu expires in 5 minutes.`,
    reply_markup: { inline_keyboard: keyboard },
  };
}

async function levelPicker(
  tx: DbTransaction,
  link: Link,
  habitId: number,
  page: number,
  date: string,
  selection?: Level,
): Promise<TelegramMessage> {
  const rows = await tx
    .select({
      name: habits.name,
      level: goals.level,
      description: goals.description,
    })
    .from(habits)
    .innerJoin(goals, eq(goals.habitId, habits.id))
    .where(
      and(
        eq(habits.id, habitId),
        eq(habits.userId, link.userId),
        eq(habits.isActive, true),
        inArray(goals.level, LEVELS),
      ),
    )
    .orderBy(goals.id);
  const back = [
    menuButton(link, '‹ Habits', 'p', page),
    menuButton(link, 'Cancel', 'c'),
  ];
  if (!rows.length) {
    return {
      text: 'This habit is no longer available to log. Choose another habit.',
      reply_markup: { inline_keyboard: [back] },
    };
  }

  const configured = LEVELS.flatMap((level) => {
    const goal = rows.find((row) => row.level === level);
    return goal ? [goal] : [];
  });
  const selected = configured.find(({ level }) => level === selection)?.level;
  const keyboard = [
    configured.map(({ level }) =>
      menuButton(
        link,
        level === selected ? `✓ ${level}` : level,
        'g',
        habitId,
        page,
        level,
      ),
    ),
  ];
  if (selected)
    keyboard.push([menuButton(link, 'Save', 's', habitId, selected)]);
  keyboard.push(back);

  return {
    text: [
      `#${habitId} ${trimLabel(rows[0].name, 160)}`,
      `Log for ${date} UTC`,
      '',
      ...configured.map(
        ({ level, description }) => `${level}: ${trimLabel(description, 400)}`,
      ),
      '',
      selected
        ? `Selected: ${selected}. Press Save to log it.`
        : selection
          ? 'That level is no longer configured. Choose a goal level.'
          : 'Choose a goal level.',
    ].join('\n'),
    reply_markup: { inline_keyboard: keyboard },
  };
}

export async function handlePickerCallback(
  tx: DbTransaction,
  sender: string,
  menuDate: number,
  now: number,
  data: NonNullable<ReturnType<typeof parsePickerData>>,
): Promise<CallbackReply> {
  if (menuDate <= now - MENU_SECONDS || menuDate > now + 30) {
    return {
      edit: { text: 'This menu expired. Send /log to open a new one.' },
    };
  }

  const link = await getTelegramLink(tx, sender);
  if (!link)
    return {
      edit: { text: 'Connect this chat in your Pravah profile first.' },
    };
  if (
    menuDate <= link.createdAt ||
    data.userId !== link.userId ||
    data.createdAt !== link.createdAt
  ) {
    return {
      edit: {
        text: 'This menu is too old for your current link. Please resend /log.',
      },
    };
  }

  const action = data.action;
  // Telegram keeps the original send time when the menu is edited.
  const date = new Date(menuDate * 1_000).toISOString().slice(0, 10);
  switch (action.type) {
    case 'cancel':
      return { edit: { text: 'Logging cancelled.' } };
    case 'page':
      return { edit: await habitPicker(tx, link, action.page) };
    case 'habit':
    case 'level':
      return {
        edit: await levelPicker(
          tx,
          link,
          action.habitId,
          action.page,
          date,
          action.type === 'level' ? action.level : undefined,
        ),
      };
    case 'save':
      return {
        edit: {
          text: await logHabit(
            tx,
            link.userId,
            action.habitId,
            action.level,
            date,
          ),
        },
      };
  }
}

export async function logHabit(
  tx: DbTransaction,
  userId: number,
  habitId: number,
  goalLevel: Level,
  date: string,
): Promise<string> {
  const result = await createHabitLog(tx, {
    userId,
    habitId,
    goalLevel,
    date,
    activeOnly: true,
  });
  switch (result.status) {
    case 'created':
      return `Logged habit #${habitId} at level ${result.log.goalLevel} for ${date} UTC.`;
    case 'duplicate':
      return `Habit #${habitId} was already logged at level ${result.log.goalLevel} for ${date} UTC.`;
    case 'unconfigured':
      return `Level ${goalLevel} is not configured for habit #${habitId} (${date} UTC). Send /habits to see its levels.`;
    default:
      return `Active habit not found (${date} UTC). Send /habits to see your habits.`;
  }
}
