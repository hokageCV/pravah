import { Hono } from 'hono';
import type { AppBindings } from '@/lib/types';
import { currentUser, jwtMiddleware } from '@/middlewares/auth';
import {
  connect,
  disconnect,
  linkStatus,
  webhook,
} from './telegram.controllers';

const app = new Hono<AppBindings>();

app.post('/webhook', webhook);
app.use(
  '/link',
  async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  },
  jwtMiddleware(),
  currentUser(),
);
app.get('/link', linkStatus);
app.post('/link', connect);
app.delete('/link', disconnect);

export default app;
