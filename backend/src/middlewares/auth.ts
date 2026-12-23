import { eq } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { verify } from 'hono/jwt';
import { createDb } from '@/db';
import { users } from '@/db/schema';
import type { AppBindings } from '@/lib/types';

async function verifySession(token: string, secret: string | undefined) {
  if (!secret) return null;
  try {
    const { userId, purpose } = await verify(token, secret, 'HS256');
    // Existing session tokens carry only a user ID. Purpose-bound tokens are
    // accepted only by the endpoint for that purpose.
    return purpose === undefined &&
      typeof userId === 'number' &&
      Number.isSafeInteger(userId) &&
      userId > 0
      ? userId
      : null;
  } catch {
    return null;
  }
}

export const jwtMiddleware = (): MiddlewareHandler<AppBindings> => {
  return async (c, next) => {
    const token = c.req.header('Authorization')?.split(' ')[1];
    if (!token) return c.json({ error: 'Unauthorized' }, 401);

    const userId = await verifySession(token, c.env.JWT_SECRET);
    if (userId === null) return c.json({ error: 'Invalid token' }, 401);
    await next();
  };
};

export const currentUser = (): MiddlewareHandler<AppBindings> => {
  return async (c, next) => {
    const token = c.req.header('Authorization')?.split(' ')[1];
    if (!token) return c.json({ error: 'Unauthorized' }, 401);

    const userId = await verifySession(token, c.env.JWT_SECRET);
    if (userId === null) return c.json({ error: 'Invalid token' }, 401);

    const db = createDb(c.env);
    let user: typeof users.$inferSelect | undefined;
    try {
      user = await db.select().from(users).where(eq(users.id, userId)).get();
    } finally {
      db.$client.close();
    }

    if (!user) return c.json({ error: 'User not found' }, 401);

    c.set('currentUser', user);
    await next();
  };
};
