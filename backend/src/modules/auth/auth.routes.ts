import { Hono } from 'hono';
import {
  forgotPassword,
  login,
  profile,
  resetPassword,
  signup,
} from './auth.controllers';

const authRoutes = new Hono();

authRoutes.post('/signup', signup);
authRoutes.post('/login', login);
authRoutes.post('/forgot-password', forgotPassword);
authRoutes.post('/reset-password', resetPassword);
authRoutes.get('/profile', profile);

export default authRoutes;
