import { createDb } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { verify } from 'hono/jwt';

type UserTokenPayload = { userId: number };

export const jwtMiddleware = (): MiddlewareHandler => {
  return async (c, next) => {
    const token = c.req.header('Authorization')?.split(' ')[1];
    if (!token) return c.json({ error: 'Unauthorized' }, 401);

    try {
      await verify(token, c.env.JWT_SECRET, 'HS256');
      await next();
    } catch {
      return c.json({ error: 'Invalid token' }, 401);
    }
  };
};

export const currentUser = (): MiddlewareHandler => {
  return async (c: Context, next) => {
    const token = c.req.header('Authorization')?.split(' ')[1];
    if (!token) return c.json({ error: 'Unauthorized' }, 401);

    let payload: UserTokenPayload;
    try {
      payload = (await verify(
        token,
        c.env.JWT_SECRET,
        'HS256',
      )) as UserTokenPayload;
    } catch {
      return c.json({ error: 'Invalid token' }, 401);
    }

    const db = createDb(c.env);
    let user: typeof users.$inferSelect | undefined;
    try {
      user = await db
        .select()
        .from(users)
        .where(eq(users.id, payload.userId))
        .get();
    } finally {
      db.$client.close();
    }

    if (!user) return c.json({ error: 'User not found' }, 401);

    c.set('currentUser', user);
    await next();
  };
};
