import { timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb } from '@/db';
import { telegramUpdates } from '@/db/schema';
import type { AppBindings } from '@/lib/types';
import { handleCommand, parseCommand } from './telegram.commands';
import {
  getLinkStatus,
  issueLink,
  linkingAvailable,
  nowInSeconds,
  revokeLink,
  takeRateLimit,
  UPDATE_RETENTION_SECONDS,
} from './telegram.store';

const updateSchema = z.object({
  update_id: z.number().int().positive().safe(),
  message: z.object({
    date: z.number().int().positive().safe(),
    from: z.object({
      id: z.number().int().positive().safe(),
      is_bot: z.literal(false),
    }),
    chat: z.object({
      id: z.number().int().positive().safe(),
      type: z.literal('private'),
    }),
    text: z.string(),
  }),
});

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

async function sendReplies(token: string, chatId: number, replies: string[]) {
  const signal = AbortSignal.timeout(5_000);
  try {
    for (const text of replies) {
      const response = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          redirect: 'manual',
          signal,
          body: JSON.stringify({
            chat_id: chatId,
            text,
            link_preview_options: { is_disabled: true },
          }),
        },
      );
      await response.body?.cancel();
      if (!response.ok) {
        console.warn('Telegram reply rejected', { status: response.status });
        break;
      }
    }
  } catch {
    // Fetch errors can include the Bot API URL, which contains the bot token.
    console.warn('Telegram reply transport failure', {
      timedOut: signal.aborted,
    });
  }
}

export async function webhook(c: Context<AppBindings>) {
  const { TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_BOT_TOKEN: token } = c.env;
  if (!validSecret(c.req.header('X-Telegram-Bot-Api-Secret-Token'), secret))
    return c.body(null, HttpStatusCodes.FORBIDDEN);
  if (!token) return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);

  const parsed = updateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.body(null, HttpStatusCodes.OK);

  const { update_id: updateId, message } = parsed.data;
  const now = nowInSeconds();
  if (message.date < now - UPDATE_RETENTION_SECONDS || message.date > now + 30)
    return c.body(null, HttpStatusCodes.OK);
  const command = parseCommand(message.text, c.env.TELEGRAM_BOT_USERNAME);
  if (!command) return c.body(null, HttpStatusCodes.OK);

  const sender = String(message.from.id);
  let replies: string[];
  try {
    const db = createDb(c.env);
    try {
      replies = await db.transaction(async (tx) => {
        const [claim] = await tx
          .insert(telegramUpdates)
          .values({ updateId, processedAt: now })
          .onConflictDoNothing()
          .returning({ updateId: telegramUpdates.updateId });
        if (
          !claim ||
          !(await takeRateLimit(tx, `sender:${sender}`, nowInSeconds(), 12))
        )
          return [];

        return handleCommand(
          tx,
          command,
          sender,
          message.date,
          linkingAvailable(c.env),
        );
      });
    } finally {
      db.$client.close();
    }
  } catch {
    console.warn('Telegram update transaction failed');
    return c.body(null, HttpStatusCodes.SERVICE_UNAVAILABLE);
  }
  if (replies.length) await sendReplies(token, message.chat.id, replies);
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
      },
    });
  } catch {
    return c.json(
      { error: 'Could not revoke Telegram connection' },
      HttpStatusCodes.SERVICE_UNAVAILABLE,
    );
  }
}
