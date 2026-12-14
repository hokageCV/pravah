import { createDb } from '@/db';
import { insertUserSchema, users } from '@/db/schema';
import { sendPasswordResetEmail } from '@/lib/email';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { sign, verify } from 'hono/jwt';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { z } from 'zod';

export async function signup(c: Context) {
  let body = await c.req.json();
  let db = createDb(c.env);

  let parseResult = insertUserSchema.safeParse(body);
  if (!parseResult.success)
    return c.json(
      { error: 'Required fields missing' },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );

  let { username, email, password } = parseResult.data;
  let hashedPassword = await bcrypt.hash(password, 10);

  try {
    let [newUser] = await db
      .insert(users)
      .values({
        username,
        email,
        password: hashedPassword,
      })
      .returning();

    let token = await sign({ userId: newUser.id }, c.env.JWT_SECRET);

    return c.json(
      { token, user: sanitizeUser(newUser) },
      HttpStatusCodes.CREATED,
    );
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error ? error.message : 'Error on creating user',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

export async function login(c: Context) {
  let { email, password } = await c.req.json<{
    email: string;
    password: string;
  }>();
  let db = createDb(c.env);
  let JWT_SECRET = c.env.JWT_SECRET;

  let user = await db.select().from(users).where(eq(users.email, email)).get();
  if (!user)
    return c.json(
      { error: 'Invalid email or password' },
      HttpStatusCodes.UNAUTHORIZED,
    );

  let isValid = await bcrypt.compare(password, user.password);
  if (!isValid)
    return c.json(
      { error: 'Invalid email or password' },
      HttpStatusCodes.UNAUTHORIZED,
    );

  let token = await sign({ userId: user.id }, JWT_SECRET);

  return c.json({ token, user: sanitizeUser(user) }, HttpStatusCodes.OK);
}

export async function profile(c: Context) {
  let db = createDb(c.env);
  let JWT_SECRET = c.env.JWT_SECRET;

  let authHeader = c.req.header('Authorization');
  if (!authHeader)
    return c.json({ error: 'Unauthorized' }, HttpStatusCodes.UNAUTHORIZED);

  try {
    let token = authHeader.split(' ')[1];
    let decoded = await verify(token, JWT_SECRET, 'HS256');
    if (!decoded)
      return c.json({ error: 'Invalid token' }, HttpStatusCodes.UNAUTHORIZED);

    let user = await db
      .select()
      .from(users)
      .where(eq(users.id, Number(decoded.userId)))
      .get();
    if (!user)
      return c.json({ error: 'User not found' }, HttpStatusCodes.NOT_FOUND);

    return c.json(user, HttpStatusCodes.OK);
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Some error while fetching user data',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}

function sanitizeUser(user: typeof users.$inferSelect) {
  let { id, username, email, createdAt, updatedAt } = user;
  return { id, username, email, createdAt, updatedAt };
}

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export async function forgotPassword(c: Context) {
  let body = await c.req.json();

  let parseResult = forgotPasswordSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json(
      { error: 'A valid email is required' },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );
  }

  let { email } = parseResult.data;
  let db = createDb(c.env);

  let user = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .get();

  const genericMessage =
    'If an account exists, we have sent a password reset link.';

  if (!user) {
    return c.json({ message: genericMessage }, HttpStatusCodes.OK);
  }

  const token = await sign(
    {
      userId: user.id,
      purpose: 'password-reset',
      exp: Math.floor(Date.now() / 1000) + 60 * 60,
    },
    c.env.JWT_SECRET,
  );

  try {
    const frontendUrl = c.env.FRONTEND_URLS.split(',')[0].trim();
    if (c.env.APP_ENV === 'development') {
      console.log(
        `[forgot-password] dev reset link: ${frontendUrl}/auth/reset-password?token=${token}`,
      );
    }
    await sendPasswordResetEmail(c.env, frontendUrl, email, token);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    c.var.logger.error(
      { error: message },
      'Failed to send password reset email',
    );
    console.error('[forgot-password] email send failed:', message);
  }

  return c.json({ message: genericMessage }, HttpStatusCodes.OK);
}

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

type ResetTokenPayload = { userId: number; purpose: string };

export async function resetPassword(c: Context) {
  let body = await c.req.json();

  let parseResult = resetPasswordSchema.safeParse(body);
  if (!parseResult.success) {
    return c.json(
      {
        error: 'A valid token and password (min 6 characters) are required',
      },
      HttpStatusCodes.UNPROCESSABLE_ENTITY,
    );
  }

  let { token, password } = parseResult.data;
  let db = createDb(c.env);

  let payload: ResetTokenPayload;
  try {
    payload = (await verify(
      token,
      c.env.JWT_SECRET,
      'HS256',
    )) as ResetTokenPayload;
  } catch {
    return c.json(
      { error: 'Invalid or expired reset token' },
      HttpStatusCodes.UNAUTHORIZED,
    );
  }

  if (!payload || payload.purpose !== 'password-reset' || !payload.userId) {
    return c.json(
      { error: 'Invalid or expired reset token' },
      HttpStatusCodes.UNAUTHORIZED,
    );
  }

  let hashedPassword = await bcrypt.hash(password, 10);

  try {
    await db
      .update(users)
      .set({ password: hashedPassword })
      .where(eq(users.id, payload.userId));

    return c.json(
      { message: 'Password updated successfully' },
      HttpStatusCodes.OK,
    );
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error ? error.message : 'Failed to reset password',
      },
      HttpStatusCodes.INTERNAL_SERVER_ERROR,
    );
  }
}
