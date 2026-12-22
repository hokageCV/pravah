import { Hono } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import type { AppBindings } from '@/lib/types';
import { currentUser } from '@/middlewares/auth';
import {
  analyzeHabit,
  disclosure,
  findHabitMatches,
} from './agent.controllers';

export function createAgentRoutes(
  dependencies?: Parameters<typeof analyzeHabit>[0],
) {
  return new Hono<AppBindings>()
    .onError((_error, c) =>
      c.json(
        { error: 'Habit analysis is unavailable' },
        HttpStatusCodes.SERVICE_UNAVAILABLE,
      ),
    )
    .use('*', async (c, next) => {
      c.header('Cache-Control', 'no-store');
      await next();
    })
    .get('/disclosure', (c) => c.json(disclosure))
    .post('/matches', currentUser(), findHabitMatches)
    .post('/analysis', currentUser(), analyzeHabit(dependencies));
}

export default createAgentRoutes();
