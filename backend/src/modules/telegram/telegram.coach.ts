import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { createDb, type DbTransaction } from '@/db';
import {
  agentRuns,
  habits,
  telegramCoachTickets,
  telegramLinks,
  users,
} from '@/db/schema';
import type { EnvType } from '@/env';
import type { HabitAnalysisInput } from '@/modules/agent/agent.analysis';
import { agentConfig, canUseAgent } from '@/modules/agent/agent.config';
import { disclosure } from '@/modules/agent/agent.disclosure';
import { agentFingerprint } from '@/modules/agent/agent.fingerprint';
import { agentRunRetentionMs } from '@/modules/agent/agent.run-store';
import type { TelegramMessage } from './telegram.bot';

const ticketSeconds = 5 * 60;
const pickerSize = 5;
const disclosureVersion = `telegram-v2:${disclosure.version}`;
const legacyDisclosureVersion = `telegram-v1:${disclosure.version}`;
const callbackPrefix = 'tc1';
const coachCallbackPattern =
  /^tc1:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([0-4xyrds])$/;
const unavailable = { kind: 'unavailable' } as const;

export type CoachActor = { senderId: number; chatId: number; chatType: string };
type QuestionMessage = CoachActor & { id: number; date: number; text: string };
type CoachCallback = CoachActor & {
  messageId: number;
  data: string;
  presentedButtons: readonly string[];
  original?: QuestionMessage;
};
type CoachHabit = { id: number; name: string };
type Ticket = typeof telegramCoachTickets.$inferSelect;
type CoachTicket =
  | { id: string; status: 'picking' }
  | { id: string; status: 'disclosing'; habitId: number }
  | {
      id: string;
      status: 'confirmed';
      habitId: number;
      messageId: number;
      disclosureVersion: string;
    };

type QuestionOutcome =
  | { kind: 'ignored' }
  | {
      kind: 'reply';
      replyToMessageId: number;
      message: TelegramMessage;
      ticket?: CoachTicket;
    };

export type ConfirmedTelegramCoach = {
  kind: 'confirmed';
  ticketId: string;
  userId: number;
  requestKey: string;
  messageId: number;
  mode: 'start' | 'restore' | 'retry' | 'dates';
  input: HabitAnalysisInput;
};
type CallbackOutcome =
  | typeof unavailable
  | { kind: 'edit'; message: TelegramMessage; ticket?: CoachTicket }
  | { kind: 'busy' }
  | { kind: 'deleted'; message: TelegramMessage }
  | ConfirmedTelegramCoach;

export function isTelegramCoachCallback(data: string | undefined) {
  return data?.startsWith(`${callbackPrefix}:`) ?? false;
}

export function isTelegramCoachDeleteCallback(data: string) {
  return coachCallbackPattern.exec(data)?.[2] === 'd';
}

function privateSender(actor: CoachActor) {
  return (
    actor.chatType === 'private' &&
    Number.isSafeInteger(actor.senderId) &&
    actor.senderId > 0 &&
    actor.chatId === actor.senderId
  );
}

function coachOwnerId(env: EnvType, actor: CoachActor) {
  const ownerId = env.TELEGRAM_COACH_OWNER_USER_ID;
  if (
    env.TELEGRAM_COACH_ENABLED !== 'true' ||
    typeof ownerId !== 'string' ||
    !/^[1-9]\d*$/.test(ownerId) ||
    !Number.isSafeInteger(Number(ownerId)) ||
    !privateSender(actor)
  )
    return;
  return Number(ownerId);
}

async function findCoachLink(
  tx: DbTransaction,
  env: EnvType,
  actor: CoachActor,
  deleting = false,
) {
  const ownerId = coachOwnerId(env, actor);
  if (ownerId === undefined) return;
  const link = await tx
    .select({
      userId: telegramLinks.userId,
      telegramUserId: telegramLinks.telegramUserId,
      createdAt: telegramLinks.createdAt,
      coachAccess: users.coachAccess,
    })
    .from(telegramLinks)
    .innerJoin(users, eq(users.id, telegramLinks.userId))
    .where(
      and(
        eq(telegramLinks.userId, ownerId),
        eq(telegramLinks.telegramUserId, String(actor.senderId)),
      ),
    )
    .get();
  if (link && (deleting || (agentConfig(env) && canUseAgent(env, link))))
    return link;
}

export async function getTelegramCoachTicketUser(
  env: EnvType,
  actor: CoachActor,
  expected: CoachTicket,
  now: number,
) {
  const ownerId = coachOwnerId(env, actor);
  if (ownerId === undefined || !agentConfig(env)) return;
  const db = createDb(env);
  try {
    const activeHabit = (habitIds: number[]) =>
      db
        .select({ id: habits.id })
        .from(habits)
        .where(
          and(
            eq(habits.userId, ownerId),
            eq(habits.isActive, true),
            inArray(habits.id, habitIds),
          ),
        );
    const ticket = await db
      .select({
        id: users.id,
        coachAccess: users.coachAccess,
        offeredHabitIds: telegramCoachTickets.offeredHabitIds,
      })
      .from(telegramCoachTickets)
      .innerJoin(
        telegramLinks,
        and(
          eq(telegramLinks.userId, telegramCoachTickets.userId),
          eq(telegramLinks.telegramUserId, telegramCoachTickets.telegramUserId),
          eq(telegramLinks.createdAt, telegramCoachTickets.linkCreatedAt),
        ),
      )
      .innerJoin(users, eq(users.id, telegramLinks.userId))
      .where(
        and(
          eq(users.id, ownerId),
          eq(telegramLinks.telegramUserId, String(actor.senderId)),
          eq(telegramCoachTickets.id, expected.id),
          eq(telegramCoachTickets.status, expected.status),
          expected.status === 'confirmed'
            ? and(
                eq(
                  telegramCoachTickets.disclosureVersion,
                  expected.disclosureVersion,
                ),
                eq(telegramCoachTickets.botMessageId, expected.messageId),
              )
            : eq(telegramCoachTickets.disclosureVersion, disclosureVersion),
          gt(telegramCoachTickets.expiresAt, now),
          expected.status === 'picking'
            ? undefined
            : and(
                eq(telegramCoachTickets.habitId, expected.habitId),
                exists(activeHabit([expected.habitId])),
              ),
        ),
      )
      .get();
    if (!ticket || !canUseAgent(env, ticket)) return;
    if (expected.status === 'picking') {
      const active = await activeHabit(ticket.offeredHabitIds);
      if (active.length !== ticket.offeredHabitIds.length) return;
    }
    return { id: ticket.id, coachAccess: ticket.coachAccess };
  } finally {
    db.$client.close();
  }
}

function parseQuestion(text: string, botUsername: string | undefined) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return trimmed;
  // All other slash commands, including commands for another bot, stay out of coach.
  const command = /^\/ask(?:@([A-Za-z0-9_]+))?(?=\s|$)/.exec(trimmed);
  if (
    command &&
    (!command[1] || command[1].toLowerCase() === botUsername?.toLowerCase())
  )
    return trimmed.slice(command[0].length).trim();
}

export function isTelegramCoachQuestion(
  text: string,
  botUsername: string | undefined,
) {
  return parseQuestion(text, botUsername) !== undefined;
}

function validQuestion(question: string) {
  return (
    question.length > 0 &&
    new TextEncoder().encode(question).byteLength <= disclosure.maxQuestionBytes
  );
}

function searchableWords(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function habitLabel({ id, name }: CoachHabit) {
  const characters = [...name.replace(/\s+/g, ' ').trim()];
  const label =
    characters.length > 46
      ? `${characters.slice(0, 45).join('')}…`
      : characters.join('');
  return `#${id} ${label}`;
}

function button(id: string, text: string, action: string) {
  // ASCII only: prefix + UUID + action fits Telegram's 64-byte limit.
  return { text, callback_data: `${callbackPrefix}:${id}:${action}` };
}

export function telegramCoachControls(
  id: string,
  text: string,
  hasResult = false,
): TelegramMessage {
  return {
    text,
    reply_markup: {
      inline_keyboard: [
        [
          ...(hasResult ? [button(id, 'Show dates', 's')] : []),
          button(id, 'Retry', 'r'),
          button(id, 'Delete', 'd'),
        ],
      ],
    },
  };
}

function questionFingerprint(id: string, originalText: string) {
  return agentFingerprint(JSON.stringify([id, originalText]));
}

// Shared by edit acquisition and delete, using SQLite's clock in both cases.
export const coachEditClock = sql<number>`CAST(unixepoch('subsec') * 1000 AS INTEGER)`;
export const coachEditAvailable = or(
  isNull(telegramCoachTickets.editLeaseUntil),
  lte(telegramCoachTickets.editLeaseUntil, coachEditClock),
);

function disclosureMessage(id: string, habit: CoachHabit): TelegramMessage {
  return {
    text: [
      `Analyze one habit: ${habitLabel(habit)}?`,
      'Telegram receives and keeps your question and replies under its settings and policies.',
      'Pravah reads your original message again when you confirm. It stores the linked account, original message ID, question fingerprint and selected habit, not your question text. Unconfirmed ticket access expires after five minutes. After confirmation, retry access lasts up to 24 hours; Pravah may keep run progress and the final result during that time. Cleanup runs every 15 minutes, so stored data may remain after access expires.',
      'An explicit retry may send your question to OpenAI again. Delete removes the stored Pravah run and ticket; the original Telegram message stays in your chat.',
      'If you tap Show dates on a finished answer, Telegram receives the saved dates and recorded levels for both windows in that reply.',
      `If you confirm, ${disclosure.provider} receives:\n${disclosure.sends.map((line) => `• ${line}`).join('\n')}`,
      disclosure.excludes,
      disclosure.processing,
    ].join('\n\n'),
    reply_markup: {
      inline_keyboard: [
        [button(id, 'Confirm analysis', 'y'), button(id, 'Cancel', 'x')],
      ],
    },
  };
}

export async function startTelegramCoachQuestion(
  tx: DbTransaction,
  env: EnvType,
  original: QuestionMessage,
  now: number,
): Promise<QuestionOutcome> {
  const question = parseQuestion(original.text, env.TELEGRAM_BOT_USERNAME);
  const expiresAt = original.date + ticketSeconds;
  if (
    question === undefined ||
    !Number.isSafeInteger(original.id) ||
    original.id <= 0 ||
    !Number.isSafeInteger(original.date) ||
    original.date > now + 30 ||
    expiresAt <= now
  )
    return { kind: 'ignored' };

  const link = await findCoachLink(tx, env, original);
  if (!link || original.date <= link.createdAt) return { kind: 'ignored' };
  const reply = (
    message: TelegramMessage,
    ticket?: CoachTicket,
  ): QuestionOutcome => ({
    kind: 'reply',
    replyToMessageId: original.id,
    message,
    ticket,
  });
  if (!validQuestion(question))
    return reply({
      text: `Send /ask followed by a question about one habit (up to ${disclosure.maxQuestionBytes} bytes).`,
    });

  const active = await tx
    .select({ id: habits.id, name: habits.name })
    .from(habits)
    .where(and(eq(habits.userId, link.userId), eq(habits.isActive, true)))
    .orderBy(asc(habits.id));
  if (!active.length) return reply({ text: 'You have no active habits.' });

  const words = ` ${searchableWords(question)} `;
  const matches = active.filter(({ name }) => {
    const habit = searchableWords(name);
    return habit && words.includes(` ${habit} `);
  });
  const selected = matches.length === 1 ? matches[0] : undefined;
  const candidates = matches.length ? matches : active;
  const offered = selected ? [] : candidates.slice(0, pickerSize);
  const id = crypto.randomUUID();
  const [ticket] = await tx
    .insert(telegramCoachTickets)
    .values({
      id,
      userId: link.userId,
      telegramUserId: link.telegramUserId,
      linkCreatedAt: link.createdAt,
      originalMessageId: original.id,
      originalMessageDate: original.date,
      questionFingerprint: await questionFingerprint(id, original.text),
      disclosureVersion,
      offeredHabitIds: offered.map((habit) => habit.id),
      habitId: selected?.id,
      status: selected ? 'disclosing' : 'picking',
      expiresAt,
    })
    .onConflictDoNothing()
    .returning({ id: telegramCoachTickets.id });
  if (!ticket) return { kind: 'ignored' };
  if (selected)
    return reply(disclosureMessage(id, selected), {
      id,
      status: 'disclosing',
      habitId: selected.id,
    });

  return reply(
    {
      text:
        'I can analyze one active habit at a time. Choose one below.' +
        (candidates.length > offered.length
          ? ' If yours is missing, resend the question with its full name.'
          : ''),
      reply_markup: {
        inline_keyboard: [
          ...offered.map((habit, index) => [
            button(id, habitLabel(habit), `${index}`),
          ]),
          [button(id, 'Cancel', 'x')],
        ],
      },
    },
    { id, status: 'picking' },
  );
}

// Run within the update transaction. On selection, edit the picker in place
// so Telegram keeps its reply_to_message pointing at the original question.
export async function handleTelegramCoachCallback(
  tx: DbTransaction,
  env: EnvType,
  callback: CoachCallback,
  now: number,
): Promise<CallbackOutcome> {
  const { original } = callback;
  const parsed = coachCallbackPattern.exec(callback.data);
  if (
    !parsed ||
    // Use the current bot message's reply_markup from the verified update.
    !callback.presentedButtons.includes(callback.data)
  )
    return unavailable;

  const [, id, action] = parsed;
  const link = await findCoachLink(tx, env, callback, action === 'd');
  if (!link) return unavailable;
  const ticket = await tx
    .select()
    .from(telegramCoachTickets)
    .where(
      and(
        eq(telegramCoachTickets.id, id),
        eq(telegramCoachTickets.userId, link.userId),
        eq(telegramCoachTickets.telegramUserId, link.telegramUserId),
        eq(telegramCoachTickets.linkCreatedAt, link.createdAt),
        gt(telegramCoachTickets.expiresAt, now),
      ),
    )
    .get();
  if (!ticket || ticket.status === 'cancelled') return unavailable;
  // Old confirmed tickets may recover their stored result or be deleted,
  // but cannot send more data under the previous disclosure.
  const legacy =
    ticket.status === 'confirmed' &&
    ticket.disclosureVersion === legacyDisclosureVersion;
  if (ticket.disclosureVersion !== disclosureVersion && !legacy)
    return unavailable;
  const requestKey = `${callbackPrefix}:${id}`;
  // Delete uses the confirmed bot reply as its binding even if the
  // user's original question was edited or removed.
  if (action === 'd') {
    if (
      ticket.status !== 'confirmed' ||
      ticket.botMessageId !== callback.messageId
    )
      return unavailable;
    const [deleted] = await tx
      .delete(telegramCoachTickets)
      .where(and(eq(telegramCoachTickets.id, id), coachEditAvailable))
      .returning({ id: telegramCoachTickets.id });
    if (!deleted) return { kind: 'busy' };
    await tx
      .delete(agentRuns)
      .where(
        and(
          eq(agentRuns.userId, ticket.userId),
          eq(agentRuns.requestKey, requestKey),
        ),
      );
    return {
      kind: 'deleted',
      message: {
        text: 'Analysis deleted from Pravah. This does not delete your original Telegram question.',
      },
    };
  }

  if (
    !original ||
    !privateSender(original) ||
    original.senderId !== callback.senderId ||
    original.id !== ticket.originalMessageId ||
    original.date !== ticket.originalMessageDate
  )
    return unavailable;
  const fingerprint = legacy
    ? await agentFingerprint(original.text)
    : await questionFingerprint(id, original.text);
  if (ticket.questionFingerprint !== fingerprint) return unavailable;

  if (ticket.status === 'confirmed') {
    if (
      ticket.botMessageId !== callback.messageId &&
      ticket.botMessageId !== null
    )
      return unavailable;
    if (action !== 'y' && action !== 'r' && action !== 's') return unavailable;
    if (ticket.botMessageId === null) {
      if (action !== 'y') return unavailable;
      const [bound] = await tx
        .update(telegramCoachTickets)
        .set({ botMessageId: callback.messageId })
        .where(
          and(
            eq(telegramCoachTickets.id, id),
            isNull(telegramCoachTickets.botMessageId),
          ),
        )
        .returning({ id: telegramCoachTickets.id });
      if (!bound) return unavailable;
    }
    const question = parseQuestion(original.text, env.TELEGRAM_BOT_USERNAME);
    if (
      ticket.habitId === null ||
      question === undefined ||
      !validQuestion(question)
    )
      return unavailable;
    return {
      kind: 'confirmed',
      mode:
        action === 's'
          ? 'dates'
          : action === 'r' && !legacy
            ? 'retry'
            : 'restore',
      ticketId: id,
      userId: ticket.userId,
      requestKey,
      messageId: callback.messageId,
      input: {
        habitId: ticket.habitId,
        question,
        consent: true,
        disclosureVersion: ticket.disclosureVersion,
      },
    };
  }

  if (action === 'r' || action === 's') return unavailable;
  if (action === 'x') {
    const cancelled = await transitionTicket(tx, ticket, now, {
      status: 'cancelled',
    });
    return cancelled
      ? { kind: 'edit', message: { text: 'Habit analysis cancelled.' } }
      : unavailable;
  }

  if (action === 'y' && ticket.status !== 'disclosing') return unavailable;
  if (action !== 'y' && ticket.status !== 'picking') return unavailable;
  const habitId =
    action === 'y' ? ticket.habitId : ticket.offeredHabitIds[Number(action)];
  if (habitId == null) return unavailable;
  const habit = await tx
    .select({ id: habits.id, name: habits.name })
    .from(habits)
    .where(
      and(
        eq(habits.userId, link.userId),
        eq(habits.isActive, true),
        eq(habits.id, habitId),
      ),
    )
    .get();
  if (!habit) return unavailable;

  if (action !== 'y') {
    const selected = await transitionTicket(tx, ticket, now, {
      status: 'disclosing',
      habitId,
      offeredHabitIds: [],
    });
    return selected
      ? {
          kind: 'edit',
          message: disclosureMessage(id, habit),
          ticket: { id, status: 'disclosing', habitId },
        }
      : unavailable;
  }

  const question = parseQuestion(original.text, env.TELEGRAM_BOT_USERNAME);
  if (question === undefined || !validQuestion(question)) return unavailable;
  const confirmed = await transitionTicket(tx, ticket, now, {
    status: 'confirmed',
    botMessageId: callback.messageId,
    expiresAt: now + agentRunRetentionMs / 1000,
  });
  if (!confirmed) return unavailable;
  return {
    kind: 'confirmed',
    mode: 'start',
    ticketId: id,
    userId: ticket.userId,
    // The confirmed row preserves the stable run key for explicit retry/delete.
    requestKey,
    messageId: callback.messageId,
    input: { habitId, question, consent: true, disclosureVersion },
  };
}

async function transitionTicket(
  tx: DbTransaction,
  ticket: Ticket,
  now: number,
  changes: Pick<
    Partial<Ticket>,
    'status' | 'habitId' | 'offeredHabitIds' | 'expiresAt' | 'botMessageId'
  >,
) {
  const [updated] = await tx
    .update(telegramCoachTickets)
    .set(changes)
    .where(
      and(
        eq(telegramCoachTickets.id, ticket.id),
        eq(telegramCoachTickets.status, ticket.status),
        gt(telegramCoachTickets.expiresAt, now),
      ),
    )
    .returning({ id: telegramCoachTickets.id });
  return Boolean(updated);
}
