import { timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb, type DbTransaction } from '@/db';
import { telegramLinks, telegramUpdates } from '@/db/schema';
import type { EnvType } from '@/env';
import type { AppBindings } from '@/lib/types';
import {
  type CallbackReply,
  sendCallbackReply,
  sendReplies,
} from './telegram.bot';
import {
  getTelegramCoachTicketUser,
  handleTelegramCoachCallback,
  isTelegramCoachCallback,
  isTelegramCoachDeleteCallback,
  isTelegramCoachQuestion,
  startTelegramCoachQuestion,
} from './telegram.coach';
import { runTelegramCoach } from './telegram.coach-run';
import { handleCommand, parseCommand } from './telegram.commands';
import { handlePickerCallback, parsePickerData } from './telegram.picker';
import {
  getLinkStatus,
  issueLink,
  linkingAvailable,
  nowInSeconds,
  revokeLink,
  takeRateLimit,
  UPDATE_RETENTION_SECONDS,
} from './telegram.store';

const positiveInteger = z.number().int().positive().safe();
const person = z.object({ id: positiveInteger, is_bot: z.literal(false) });
const privateChat = z.object({
  id: positiveInteger,
  type: z.literal('private'),
});
const textMessage = z.object({
  date: positiveInteger,
  from: person,
  chat: privateChat,
  text: z.string(),
});
const questionMessage = textMessage.extend({ message_id: positiveInteger });
const messageUpdateSchema = z.object({
  update_id: positiveInteger,
  message: textMessage.extend({ message_id: positiveInteger.optional() }),
});

const callbackUpdateSchema = z.object({
  update_id: positiveInteger,
  callback_query: z.object({
    id: z.string().min(1).max(256),
    from: person,
    data: z.string().optional(),
    inline_message_id: z.never().optional(),
    message: z.object({
      message_id: positiveInteger,
      date: positiveInteger,
      chat: privateChat,
      reply_to_message: z.unknown().optional(),
      reply_markup: z
        .object({
          inline_keyboard: z.array(
            z.array(z.object({ callback_data: z.string().optional() })),
          ),
        })
        .optional(),
    }),
  }),
});

type CallbackUpdate = z.infer<typeof callbackUpdateSchema>;

function coachOriginal(message: z.infer<typeof questionMessage>) {
  return {
    id: message.message_id,
    date: message.date,
    senderId: message.from.id,
    chatId: message.chat.id,
    chatType: message.chat.type,
    text: message.text,
  };
}

function validSecret(
  received: string | undefined,
  expected: string | undefined,
) {
  if (!received || !expected) return false;
  const provided = Buffer.from(received);
  const configured = Buffer.from(expected);
  return (
    provided.length === configured.length &&
    timingSafeEqual(provided, configured)
  );
}

async function processUpdate<Result>(
  env: EnvType,
  updateId: number,
  rate: { key: string; limit: number; limitedReply?: Result },
  handle: (tx: DbTransaction, now: number) => Promise<Result>,
): Promise<Result | undefined> {
  const db = createDb(env);
  try {
    return await db.transaction(async (tx) => {
      const [claim] = await tx
        .insert(telegramUpdates)
        .values({ updateId, processedAt: nowInSeconds() })
        .onConflictDoNothing()
        .returning({ updateId: telegramUpdates.updateId });
      if (!claim) return;

      const now = nowInSeconds();
      if (!(await takeRateLimit(tx, rate.key, now, rate.limit)))
        return rate.limitedReply;
      return handle(tx, now);
    });
  } finally {
    db.$client.close();
  }
}

async function coachCallbackWebhook(
  c: Context<AppBindings>,
  token: string,
  { update_id: updateId, callback_query: query }: CallbackUpdate,
) {
  const { message, data } = query;
  const actor = {
    senderId: query.from.id,
    chatId: message.chat.id,
    chatType: message.chat.type,
  };
  const original = questionMessage.safeParse(message.reply_to_message);
  const presentedButtons =
    message.reply_markup?.inline_keyboard.flatMap((row) =>
      row.flatMap(({ callback_data }) => callback_data ?? []),
    ) ?? [];
  let reply: CallbackReply | undefined;
  try {
    if (
      c.env.TELEGRAM_COACH_ENABLED === 'true' &&
      data &&
      (original.success || isTelegramCoachDeleteCallback(data))
    ) {
      const outcome = await processUpdate<
        | Awaited<ReturnType<typeof handleTelegramCoachCallback>>
        | { kind: 'limited' }
      >(
        c.env,
        updateId,
        {
          key: `coach-callback:${actor.senderId}`,
          limit: 30,
          limitedReply: { kind: 'limited' },
        },
        (tx, now) =>
          handleTelegramCoachCallback(
            tx,
            c.env,
            {
              ...actor,
              data,
              messageId: message.message_id,
              presentedButtons,
              original: original.success
                ? coachOriginal(original.data)
                : undefined,
            },
            now,
          ),
      );
      if (outcome?.kind === 'confirmed') {
        c.executionCtx.waitUntil(
          Promise.all([
            sendCallbackReply(
              token,
              query.id,
              actor.chatId,
              message.message_id,
              {
                notice:
                  outcome.mode === 'start'
                    ? 'Analyzing habit…'
                    : outcome.mode === 'dates'
                      ? 'Checking saved dates…'
                      : 'Checking analysis…',
              },
            ),
            runTelegramCoach(c.env, token, actor, outcome),
          ]),
        );
        return c.body(null, HttpStatusCodes.OK);
      }
      if (
        outcome?.kind === 'edit' &&
        (!outcome.ticket ||
          (await getTelegramCoachTicketUser(
            c.env,
            actor,
            outcome.ticket,
            nowInSeconds(),
          )))
      ) {
        reply = { edit: outcome.message };
      } else if (outcome?.kind === 'deleted') {
        reply = { notice: 'Deleted from Pravah.', edit: outcome.message };
      } else if (outcome?.kind === 'busy') {
        reply = { notice: 'An update is being sent. Try again shortly.' };
      } else if (outcome?.kind === 'limited') {
        reply = { notice: 'Too many Telegram actions. Try again in a minute.' };
      } else if (outcome) {
        reply = { notice: 'This analysis button is no longer available.' };
      }
    } else {
      reply = { notice: 'This analysis button is no longer available.' };
    }
  } catch {
    console.warn('Telegram coach update failed');
    return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);
  }

  await sendCallbackReply(
    token,
    query.id,
    actor.chatId,
    message.message_id,
    reply,
  );
  return c.body(null, HttpStatusCodes.OK);
}

async function callbackWebhook(
  c: Context<AppBindings>,
  token: string,
  update: CallbackUpdate,
) {
  const { update_id: updateId, callback_query: query } = update;
  const { message } = query;
  if (query.from.id !== message.chat.id)
    return c.body(null, HttpStatusCodes.OK);

  let reply: CallbackReply | undefined;
  const data = parsePickerData(query.data);
  if (!data && isTelegramCoachCallback(query.data))
    return coachCallbackWebhook(c, token, update);
  // A custom client can submit data for a button no longer on this message.
  const hasButton = message.reply_markup?.inline_keyboard.some((row) =>
    row.some((button) => button.callback_data === query.data),
  );
  if (!data || !hasButton) {
    reply = {
      notice: 'This button is no longer available. Send /log to start again.',
    };
  } else {
    try {
      const sender = String(query.from.id);
      reply = await processUpdate(
        c.env,
        updateId,
        {
          key: `callback:${sender}`,
          limit: 30,
          limitedReply: {
            notice: 'Too many Telegram actions. Try again in a minute.',
          },
        },
        (tx, now) => handlePickerCallback(tx, sender, message.date, now, data),
      );
    } catch {
      console.warn('Telegram update transaction failed');
      return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);
    }
  }

  await sendCallbackReply(
    token,
    query.id,
    message.chat.id,
    message.message_id,
    reply,
  );
  return c.body(null, HttpStatusCodes.OK);
}

export async function webhook(c: Context<AppBindings>) {
  const { TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_BOT_TOKEN: token } = c.env;
  if (!validSecret(c.req.header('X-Telegram-Bot-Api-Secret-Token'), secret))
    return c.body(null, HttpStatusCodes.FORBIDDEN);
  if (!token) return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);

  const update = await c.req.json().catch(() => null);
  const callback = callbackUpdateSchema.safeParse(update);
  if (callback.success) return callbackWebhook(c, token, callback.data);

  const parsed = messageUpdateSchema.safeParse(update);
  if (!parsed.success) return c.body(null, HttpStatusCodes.OK);

  const { update_id: updateId, message } = parsed.data;
  const now = nowInSeconds();
  if (message.date < now - UPDATE_RETENTION_SECONDS || message.date > now + 30)
    return c.body(null, HttpStatusCodes.OK);
  const command = parseCommand(message.text, c.env.TELEGRAM_BOT_USERNAME);
  if (!command) {
    const original = questionMessage.safeParse(message);
    if (
      c.env.TELEGRAM_COACH_ENABLED !== 'true' ||
      !original.success ||
      !isTelegramCoachQuestion(message.text, c.env.TELEGRAM_BOT_USERNAME) ||
      message.chat.id !== message.from.id
    )
      return c.body(null, HttpStatusCodes.OK);

    const question = coachOriginal(original.data);
    try {
      const outcome = await processUpdate(
        c.env,
        updateId,
        { key: `coach-sender:${question.senderId}`, limit: 12 },
        (tx, receivedAt) =>
          startTelegramCoachQuestion(tx, c.env, question, receivedAt),
      );
      if (
        outcome?.kind === 'reply' &&
        (!outcome.ticket ||
          (await getTelegramCoachTicketUser(
            c.env,
            question,
            outcome.ticket,
            nowInSeconds(),
          )))
      )
        await sendReplies(
          token,
          question.chatId,
          [outcome.message],
          outcome.replyToMessageId,
        );
    } catch {
      console.warn('Telegram coach update failed');
      return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);
    }
    return c.body(null, HttpStatusCodes.OK);
  }

  const sender = String(message.from.id);
  try {
    const replies = await processUpdate(
      c.env,
      updateId,
      { key: `sender:${sender}`, limit: 12 },
      (tx) =>
        handleCommand(
          tx,
          command,
          sender,
          message.date,
          linkingAvailable(c.env),
        ),
    );
    if (replies?.length) await sendReplies(token, message.chat.id, replies);
  } catch {
    console.warn('Telegram update transaction failed');
    return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);
  }
  return c.body(null, HttpStatusCodes.OK);
}

export async function linkStatus(c: Context<AppBindings>) {
  try {
    return c.json({
      data: await getLinkStatus(c.env, c.get('currentUser').id),
    });
  } catch {
    return c.json(
      { error: 'Could not load Telegram connection' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  }
}

const reminderSettingsSchema = z.object({
  reminder: z
    .object({
      time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      timeZone: z
        .string()
        .max(100)
        .regex(/^[a-z]/i)
        .refine((timeZone) => {
          try {
            new Intl.DateTimeFormat('en', { timeZone });
            return true;
          } catch {
            return false;
          }
        }),
    })
    .nullable(),
});

export async function updateReminder(c: Context<AppBindings>) {
  const parsed = reminderSettingsSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success)
    return c.json(
      { error: 'Choose a valid reminder time and time zone' },
      HttpStatusCodes.BAD_REQUEST,
    );

  const { reminder } = parsed.data;
  try {
    const db = createDb(c.env);
    try {
      const [link] = await db
        .update(telegramLinks)
        .set({
          reminderTime: reminder?.time ?? null,
          reminderTimeZone: reminder?.timeZone ?? 'UTC',
        })
        .where(eq(telegramLinks.userId, c.get('currentUser').id))
        .returning({ userId: telegramLinks.userId });
      if (!link)
        return c.json(
          { error: 'Connect Telegram before setting a reminder' },
          HttpStatusCodes.CONFLICT,
        );
      return c.json({ data: { reminder } });
    } finally {
      db.$client.close();
    }
  } catch {
    return c.json(
      { error: 'Could not update Telegram reminder' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  }
}

export async function connect(c: Context<AppBindings>) {
  if (!linkingAvailable(c.env))
    return c.json(
      { error: 'Telegram linking is unavailable' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  try {
    const result = await issueLink(c.env, c.get('currentUser').id);
    switch (result.status) {
      case 'issued':
        return c.json({ data: { url: result.url } });
      case 'linked':
        return c.json(
          { error: 'Disconnect your Telegram account first' },
          HttpStatusCodes.CONFLICT,
        );
      case 'rate-limited':
        c.header('Retry-After', String(60 - (nowInSeconds() % 60)));
        return c.json(
          { error: 'Too many link requests. Try again in a minute.' },
          HttpStatusCodes.TOO_MANY_REQUESTS,
        );
    }
  } catch {
    return c.json(
      { error: 'Could not create Telegram link' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  }
}

export async function disconnect(c: Context<AppBindings>) {
  const userId = c.get('currentUser').id;
  try {
    const db = createDb(c.env);
    try {
      await db.transaction((tx) => revokeLink(tx, userId));
    } finally {
      db.$client.close();
    }
    return c.json({
      data: {
        linked: false,
        pending: false,
        available: linkingAvailable(c.env),
        reminder: null,
      },
    });
  } catch {
    return c.json(
      { error: 'Could not revoke Telegram connection' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  }
}
