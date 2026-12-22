import { and, eq, exists } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { createDb } from '@/db';
import { groupMembers } from '@/db/schema';
import type { AppBindings } from '@/lib/types';

export function groupMembership(groupId: number, userId: number) {
  return and(
    eq(groupMembers.groupId, groupId),
    eq(groupMembers.userId, userId),
  );
}

// Keep reads scoped if membership changes after the route guard runs.
export function groupMembershipExists(
  db: ReturnType<typeof createDb>,
  groupId: number,
  userId: number,
) {
  return exists(
    db
      .select({ id: groupMembers.id })
      .from(groupMembers)
      .where(groupMembership(groupId, userId)),
  );
}

export const requireGroupMember = createMiddleware<AppBindings>(
  async (c, next) => {
    const groupId = Number(c.req.param('groupId'));
    if (!Number.isSafeInteger(groupId) || groupId <= 0)
      return c.json({ error: 'Invalid group ID' }, HttpStatusCodes.BAD_REQUEST);

    const db = createDb(c.env);
    let member: { id: number } | undefined;
    try {
      member = await db
        .select({ id: groupMembers.id })
        .from(groupMembers)
        .where(groupMembership(groupId, c.get('currentUser').id))
        .get();
    } finally {
      db.$client.close();
    }

    if (!member)
      return c.json(
        { error: 'Group membership required' },
        HttpStatusCodes.FORBIDDEN,
      );

    await next();
  },
);
