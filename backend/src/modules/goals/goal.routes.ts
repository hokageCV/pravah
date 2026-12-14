import { Hono } from 'hono';
import { insertGoalSchema, patchGoalSchema } from '@/db/schema';
import { jsonInput } from '@/lib/rpc-validation';
import { validator } from 'hono/validator';
import { create, destroy, index, show, update } from './goal.controllers';

const goalRoutes = new Hono()
  .get(
    '/',
    validator('query', (value) => ({
      habit_id: typeof value.habit_id === 'string' ? value.habit_id : '',
    })),
    (c) => index(c),
  )
  .get('/:id', show)
  .post('/', jsonInput(insertGoalSchema, 'Required fields missing.'), (c) =>
    create(c),
  )
  .patch('/:id', jsonInput(patchGoalSchema, 'Required fields missing.'), (c) =>
    update(c),
  )
  .delete('/:id', destroy);

export default goalRoutes;
