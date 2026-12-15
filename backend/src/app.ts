import { notFound } from 'stoker/middlewares';
import createApp from '@/lib/create-app';
import { currentUser, jwtMiddleware } from './middlewares/auth';
import authRoutes from './modules/auth/auth.routes';
import goalRoutes from './modules/goals/goal.routes';
import groupRoutes from './modules/groups/group.routes';
import habitLogRoutes from './modules/habit_logs/habit_logs.routes';
import habitRoutes from './modules/habits/habit.routes';
import telegramRoutes from './modules/telegram/telegram.routes';

const app = createApp();

app.get('/', (c) => {
  return c.text(`test key: ${c.env.APIKEY}`);
});

app
  .route('/auth', authRoutes)
  .route('/telegram', telegramRoutes)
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
