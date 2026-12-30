import { notFound } from 'stoker/middlewares';
import createApp from '@/lib/create-app';
import { currentUser, jwtMiddleware } from './middlewares/auth';
import agentRoutes from './modules/agent/agent.routes';
import authRoutes from './modules/auth/auth.routes';
import goalRoutes from './modules/goals/goal.routes';
import groupRoutes from './modules/groups/group.routes';
import habitLogRoutes from './modules/habit_logs/habit_logs.routes';
import habitRoutes from './modules/habits/habit.routes';
import telegramRoutes from './modules/telegram/telegram.routes';

declare const __GIT_REVISION__: string | undefined;

const app = createApp();

app.get('/', (c) => {
  c.header('Cache-Control', 'no-store');
  if (typeof __GIT_REVISION__ === 'string' && __GIT_REVISION__) {
    c.header('X-Revision', __GIT_REVISION__);
  }
  return c.text('OK');
});

app
  .route('/auth', authRoutes)
  .route('/telegram', telegramRoutes)
  .route('/agent', agentRoutes)
  .use('/habits/*', jwtMiddleware(), currentUser())
  .use('/goals/*', jwtMiddleware(), currentUser())
  .use('/habit_logs/*', jwtMiddleware(), currentUser())
  .use('/groups/*', jwtMiddleware(), currentUser())
  .route('/habits', habitRoutes)
  .route('/goals', goalRoutes)
  .route('/habit_logs', habitLogRoutes)
  .route('/groups', groupRoutes);

app.notFound(notFound);

export default app;
