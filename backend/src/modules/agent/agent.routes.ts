import { type Context, Hono } from 'hono';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { createDb } from '@/db';
import type { AppBindings } from '@/lib/types';
import { currentUser } from '@/middlewares/auth';
import {
  analyzeHabit,
  disclosure,
  findHabitMatches,
} from './agent.controllers';
import { agentRequestKeySchema, createAgentRunStore } from './agent.run-store';

function manageAnalysis(action: 'cancel' | 'remove') {
  return async (c: Context<AppBindings>) => {
    const key = agentRequestKeySchema.safeParse(
      c.req.header('Idempotency-Key'),
    );
    if (!key.success)
      return c.json(
        { error: 'Invalid Idempotency-Key' },
        HttpStatusCodes.BAD_REQUEST,
      );
    const db = createDb(c.env);
    try {
      const store = createAgentRunStore(db, c.get('currentUser').id);
      const changed = await store[action](key.data);
      if (!changed)
        return c.json({ error: 'Run not found' }, HttpStatusCodes.NOT_FOUND);
      return c.body(null, HttpStatusCodes.NO_CONTENT);
    } finally {
      db.$client.close();
    }
  };
}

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
    .post('/analysis', currentUser(), analyzeHabit(dependencies))
    .post('/analysis/cancel', currentUser(), manageAnalysis('cancel'))
    .delete('/analysis', currentUser(), manageAnalysis('remove'));
}

export default createAgentRoutes();
