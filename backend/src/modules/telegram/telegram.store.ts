import { and, eq, gt, lt, lte, or, sql } from 'drizzle-orm';
import { createDb, type DbTransaction } from '@/db';
import {
  telegramCoachTickets,
  telegramLinks,
  telegramLinkTokens,
  telegramRateLimits,
  telegramUpdates,
  users,
} from '@/db/schema';
import type { EnvType } from '@/env';

export const UPDATE_RETENTION_SECONDS = 7 * 24 * 60 * 60;
const LINK_TOKEN_SECONDS = 5 * 60;
const RATE_WINDOW_SECONDS = 60;

export function nowInSeconds(): number {
  return Math.floor(Date.now() / 1_000);
}

export function linkingAvailable(env: EnvType): boolean {
  return Boolean(
    env.TELEGRAM_BOT_USERNAME &&
      env.TELEGRAM_BOT_TOKEN &&
      env.TELEGRAM_WEBHOOK_SECRET &&
      env.TELEGRAM_LINKING_ENABLED !== 'false',
  );
}

export async function hashLinkToken(token: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export async function takeRateLimit(
  tx: DbTransaction,
  key: string,
  now: number,
  limit: number,
): Promise<boolean> {
  const windowStart = now - (now % RATE_WINDOW_SECONDS);
  const [updated] = await tx
    .insert(telegramRateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: telegramRateLimits.key,
      set: {
        windowStart,
        count: sql`case when ${telegramRateLimits.windowStart} = ${windowStart}
                   then ${telegramRateLimits.count} + 1 else 1 end`,
      },
      setWhere: or(
        lt(telegramRateLimits.windowStart, windowStart),
        and(
          eq(telegramRateLimits.windowStart, windowStart),
          lt(telegramRateLimits.count, limit),
        ),
      ),
    })
    .returning({ count: telegramRateLimits.count });
  return Boolean(updated);
}

export async function getTelegramLink(tx: DbTransaction, sender: string) {
  const [link] = await tx
    .select({
      userId: telegramLinks.userId,
      createdAt: telegramLinks.createdAt,
    })
    .from(telegramLinks)
    .where(eq(telegramLinks.telegramUserId, sender));
  return link;
}

export async function getLinkStatus(env: EnvType, userId: number) {
  const db = createDb(env);
  try {
    const [status] = await db
      .select({
        linkedUserId: telegramLinks.userId,
        reminderTime: telegramLinks.reminderTime,
        reminderTimeZone: telegramLinks.reminderTimeZone,
        pending: sql<number>`exists (
          select 1 from ${telegramLinkTokens}
          where ${telegramLinkTokens.userId} = ${userId}
            and ${telegramLinkTokens.expiresAt} > ${nowInSeconds()}
        )`,
      })
      .from(users)
      .leftJoin(telegramLinks, eq(users.id, telegramLinks.userId))
      .where(eq(users.id, userId));
    return {
      linked: Boolean(status?.linkedUserId),
      pending: Boolean(status?.pending),
      available: linkingAvailable(env),
      reminder:
        status?.reminderTime && status.reminderTimeZone
          ? { time: status.reminderTime, timeZone: status.reminderTimeZone }
          : null,
    };
  } finally {
    db.$client.close();
  }
}

export async function issueLink(env: EnvType, userId: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Buffer.from(bytes).toString('base64url');
  const tokenHash = await hashLinkToken(token);
  const db = createDb(env);

  try {
    return await db.transaction(async (tx) => {
      if (!(await takeRateLimit(tx, `account:${userId}`, nowInSeconds(), 3)))
        return { status: 'rate-limited' } as const;

      const [link] = await tx
        .select({ userId: telegramLinks.userId })
        .from(telegramLinks)
        .where(eq(telegramLinks.userId, userId));
      if (link) return { status: 'linked' } as const;

      const createdAt = nowInSeconds();
      const values = {
        tokenHash,
        createdAt,
        expiresAt: createdAt + LINK_TOKEN_SECONDS,
      };
      await tx
        .insert(telegramLinkTokens)
        .values({ userId, ...values })
        .onConflictDoUpdate({ target: telegramLinkTokens.userId, set: values });
      return {
        status: 'issued',
        url: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=${token}`,
      } as const;
    });
  } finally {
    db.$client.close();
  }
}

export async function redeemLink(
  tx: DbTransaction,
  tokenHash: string,
  telegramUserId: string,
  messageDate: number,
) {
  const now = nowInSeconds();
  const [token] = await tx
    .select({ userId: telegramLinkTokens.userId })
    .from(telegramLinkTokens)
    .where(
      and(
        eq(telegramLinkTokens.tokenHash, tokenHash),
        gt(telegramLinkTokens.expiresAt, now),
      ),
    );
  if (!token) return 'invalid';

  const [link] = await tx
    .insert(telegramLinks)
    .values({
      userId: token.userId,
      telegramUserId,
      createdAt: Math.max(now, messageDate),
    })
    .onConflictDoNothing()
    .returning({ userId: telegramLinks.userId });
  if (!link) return 'linked';

  await tx
    .delete(telegramLinkTokens)
    .where(eq(telegramLinkTokens.userId, token.userId));
  return 'redeemed';
}

export async function revokeLink(tx: DbTransaction, userId: number) {
  await tx.delete(telegramLinks).where(eq(telegramLinks.userId, userId));
  await tx
    .delete(telegramLinkTokens)
    .where(eq(telegramLinkTokens.userId, userId));
}

export async function pruneExpiredCoachTickets(
  db: ReturnType<typeof createDb>,
) {
  await db
    .delete(telegramCoachTickets)
    .where(lte(telegramCoachTickets.expiresAt, nowInSeconds()));
}

export async function pruneTelegramData(env: EnvType) {
  const now = nowInSeconds();
  const db = createDb(env);
  try {
    await db.batch([
      db
        .delete(telegramLinkTokens)
        .where(lte(telegramLinkTokens.expiresAt, now)),
      db
        .delete(telegramUpdates)
        .where(lt(telegramUpdates.processedAt, now - UPDATE_RETENTION_SECONDS)),
      db
        .delete(telegramRateLimits)
        .where(lt(telegramRateLimits.windowStart, now - 24 * 60 * 60)),
    ]);
  } finally {
    db.$client.close();
  }
}
