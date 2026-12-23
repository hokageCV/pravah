import { and, asc, eq, exists, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';
import { createDb } from '@/db';
import { users } from '@/db/schema';
import type { AppBindings } from '@/lib/types';
import { agentConfig, canUseAgent } from './agent.config';
import { disclosure } from './agent.controllers';

export const coachAccessInput = z.strictObject({
  disclosureVersion: z.literal(disclosure.version),
});

export const coachReviewInput = z.strictObject({
  userId: z.number().int().positive(),
  requestedAt: z.number().int().positive(),
  decision: z.enum(['approve', 'reject', 'revoke']),
});

const requestsQuery = z.object({
  status: z.enum(['pending', 'approved']),
  after: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(0),
});
const pageSize = 25;

export const requireCoachAdmin: MiddlewareHandler<AppBindings> = async (
  c,
  next,
) => {
  if (c.get('currentUser').role !== 'admin') {
    return c.json(
      { error: 'Admin access required' },
      HttpStatusCodes.FORBIDDEN,
    );
  }
  await next();
};

export function getCoachAccess(c: Context<AppBindings>) {
  const user = c.get('currentUser');
  return c.json({
    status: user.coachAccess,
    isAdmin: user.role === 'admin',
    available: canUseAgent(c.env, user) && agentConfig(c.env) !== null,
  });
}

export async function requestCoachAccess(c: Context<AppBindings>) {
  const db = createDb(c.env);
  try {
    const [changed] = await db
      .update(users)
      .set({
        coachAccess: 'pending',
        // A new request must have a different timestamp even within the same millisecond.
        coachRequestedAt: sql`max(${Date.now()}, coalesce(${users.coachRequestedAt}, 0) + 1)`,
      })
      .where(
        and(
          eq(users.id, c.get('currentUser').id),
          inArray(users.coachAccess, ['none', 'rejected', 'revoked']),
        ),
      )
      .returning({ status: users.coachAccess });
    if (!changed) {
      return c.json(
        { error: 'Coach access is already pending or approved' },
        HttpStatusCodes.CONFLICT,
      );
    }
    return c.json(changed);
  } finally {
    db.$client.close();
  }
}

export async function listCoachRequests(c: Context<AppBindings>) {
  const parsed = requestsQuery.safeParse(c.req.query());
  if (!parsed.success) {
    return c.json(
      { error: 'Invalid status or cursor' },
      HttpStatusCodes.BAD_REQUEST,
    );
  }
  const { status, after } = parsed.data;
  const db = createDb(c.env);
  try {
    const rows = await db
      .select({
        userId: users.id,
        username: users.username,
        email: users.email,
        emailVerified: users.emailVerified,
        requestedAt: sql<number>`${users.coachRequestedAt}`,
      })
      .from(users)
      .where(
        and(
          eq(users.coachAccess, status),
          gt(users.id, after),
          isNotNull(users.coachRequestedAt),
        ),
      )
      .orderBy(asc(users.id))
      .limit(pageSize + 1);
    const requests = rows.slice(0, pageSize);
    const nextAfter =
      rows.length > pageSize ? (requests.at(-1)?.userId ?? null) : null;
    return c.json({ requests, nextAfter });
  } finally {
    db.$client.close();
  }
}

const reviews = {
  approve: { from: 'pending', to: 'approved' },
  reject: { from: 'pending', to: 'rejected' },
  revoke: { from: 'approved', to: 'revoked' },
} as const;

export async function reviewCoachAccess(
  c: Context<AppBindings>,
  input: z.infer<typeof coachReviewInput>,
) {
  const { userId, requestedAt, decision } = input;
  const { from, to } = reviews[decision];
  const db = createDb(c.env);
  try {
    const reviewerIsAdmin = db
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(users.id, c.get('currentUser').id), eq(users.role, 'admin')),
      );
    const [changed] = await db
      .update(users)
      .set({ coachAccess: to })
      .where(
        and(
          eq(users.id, userId),
          eq(users.coachAccess, from),
          eq(users.coachRequestedAt, requestedAt),
          exists(reviewerIsAdmin),
        ),
      )
      .returning({ status: users.coachAccess });
    if (!changed) {
      return c.json(
        { error: 'Coach access request changed' },
        HttpStatusCodes.CONFLICT,
      );
    }
    return c.json(changed);
  } finally {
    db.$client.close();
  }
}
