import { and, asc, eq, exists, gt, inArray } from 'drizzle-orm';
import { createDb, type DbTransaction } from '@/db';
import {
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
const disclosureVersion = `telegram-v1:${disclosure.version}`;
const callbackPrefix = 'tc1';
const unavailable = { kind: 'unavailable' } as const;

export type CoachActor = { senderId: number; chatId: number; chatType: string };
type QuestionMessage = CoachActor & { id: number; date: number; text: string };
type CoachCallback = CoachActor & {
  data: string;
  presentedButtons: readonly string[];
  original?: QuestionMessage;
};
type CoachHabit = { id: number; name: string };
type Ticket = typeof telegramCoachTickets.$inferSelect;
type CoachTicket =
  | { id: string; status: 'picking' }
  | { id: string; status: 'disclosing' | 'confirmed'; habitId: number };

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
  input: HabitAnalysisInput;
};
type CallbackOutcome =
  | typeof unavailable
  | { kind: 'edit'; message: TelegramMessage; ticket?: CoachTicket }
  | ConfirmedTelegramCoach;

export function isTelegramCoachCallback(data: string | undefined) {
  return data?.startsWith(`${callbackPrefix}:`) ?? false;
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
    !privateSender(actor) ||
    !agentConfig(env)
  )
    return;
  return Number(ownerId);
}

async function findCoachLink(
  tx: DbTransaction,
  env: EnvType,
  actor: CoachActor,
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
  if (link && canUseAgent(env, link)) return link;
}

export async function getTelegramCoachTicketUser(
  env: EnvType,
  actor: CoachActor,
  expected: CoachTicket,
  now: number,
) {
  const ownerId = coachOwnerId(env, actor);
  if (ownerId === undefined) return;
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
          eq(telegramCoachTickets.disclosureVersion, disclosureVersion),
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

function disclosureMessage(id: string, habit: CoachHabit): TelegramMessage {
  return {
    text: [
      `Analyze one habit: ${habitLabel(habit)}?`,
      'Telegram receives and keeps your question and replies under its settings and policies.',
      'Pravah reads your original message again when you confirm. It keeps a five-minute ticket with the linked account, original message ID, question fingerprint and selected habit. Pravah does not save the question text. The confirmed ticket, run progress and final response may be kept for up to 24 hours of retry access. An explicit retry may send the question to OpenAI again.',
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
      questionFingerprint: await agentFingerprint(original.text),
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
  const parsed =
    /^tc1:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):([0-4xy])$/.exec(
      callback.data,
    );
  if (
    !parsed ||
    // Use the current bot message's reply_markup from the verified update.
    !callback.presentedButtons.includes(callback.data) ||
    !original ||
    !privateSender(original) ||
    original.senderId !== callback.senderId
  )
    return unavailable;

  const [, id, action] = parsed;
  const link = await findCoachLink(tx, env, callback);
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
        eq(telegramCoachTickets.originalMessageId, original.id),
        eq(telegramCoachTickets.originalMessageDate, original.date),
        eq(telegramCoachTickets.disclosureVersion, disclosureVersion),
        gt(telegramCoachTickets.expiresAt, now),
      ),
    )
    .get();
  if (
    !ticket ||
    ticket.status === 'confirmed' ||
    ticket.status === 'cancelled' ||
    ticket.questionFingerprint !== (await agentFingerprint(original.text))
  )
    return unavailable;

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
    expiresAt: now + agentRunRetentionMs / 1000,
  });
  if (!confirmed) return unavailable;
  return {
    kind: 'confirmed',
    ticketId: id,
    userId: ticket.userId,
    // The confirmed row preserves the stable run key for explicit retry/delete.
    requestKey: `${callbackPrefix}:${id}`,
    input: { habitId, question, consent: true, disclosureVersion },
  };
}

async function transitionTicket(
  tx: DbTransaction,
  ticket: Ticket,
  now: number,
  changes: Pick<
    Partial<Ticket>,
    'status' | 'habitId' | 'offeredHabitIds' | 'expiresAt'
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
