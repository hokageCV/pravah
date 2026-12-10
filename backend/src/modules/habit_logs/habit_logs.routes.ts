import { Hono } from 'hono';
import { insertHabitLogSchema, patchHabitLogSchema } from '@/db/schema';
import { jsonInput } from '@/lib/rpc-validation';
import { validator } from 'hono/validator';
import {
  create,
  destroy,
  getStreaks,
  getWeeklyLogs,
  groupLogs,
  index,
  show,
  update,
} from './habit_logs.controllers';

const habitLogRoutes = new Hono()
  .get(
    '/grouped-logs',
    validator('query', (value: { group_id: string }) => value),
    (c) => groupLogs(c),
  )
  .get(
    '/streaks',
    validator('query', (value: { habit_id: string }) => value),
    (c) => getStreaks(c),
  )
  .get(
    '/weekly',
    validator('query', (value: { habit_ids: string }) => value),
    (c) => getWeeklyLogs(c),
  )
  .get(
    '/',
    validator('query', (value: { habit_id: string; year?: string }) => value),
    (c) => index(c),
  )
  .get('/:id', show)
  .post(
    '/',
    jsonInput(
      insertHabitLogSchema,
      'Required fields missing or invalid date format',
    ),
    (c) => create(c),
  )
  .patch('/:id', jsonInput(patchHabitLogSchema), (c) => update(c))
  .delete('/:id', destroy);

export default habitLogRoutes;
