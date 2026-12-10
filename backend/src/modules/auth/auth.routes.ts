import { Hono } from 'hono';
import { insertUserSchema } from '@/db/schema';
import { jsonInput } from '@/lib/rpc-validation';
import { z } from 'zod';
import {
  forgotPassword,
  login,
  profile,
  resetPassword,
  signup,
} from './auth.controllers';

const authRoutes = new Hono()
  .post('/signup', jsonInput(insertUserSchema), (c) => signup(c))
  .post(
    '/login',
    jsonInput(z.object({ email: z.string(), password: z.string() })),
    (c) => login(c),
  )
  .post(
    '/forgot-password',
    jsonInput(
      z.object({ email: z.string().email() }),
      'A valid email is required',
    ),
    (c) => forgotPassword(c),
  )
  .post(
    '/reset-password',
    jsonInput(
      z.object({ token: z.string().min(1), password: z.string().min(6) }),
      'A valid token and password (min 6 characters) are required',
    ),
    (c) => resetPassword(c),
  )
  .get('/profile', profile);

export default authRoutes;
