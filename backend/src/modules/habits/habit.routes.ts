import { Hono } from 'hono';
import { insertHabitSchema, patchHabitSchema } from '@/db/schema';
import { jsonInput } from '@/lib/rpc-validation';
import { create, destroy, index, show, update } from './habit.controllers';

const habitRoutes = new Hono()
  .get('/', index)
  .get('/:id', show)
  .post('/', jsonInput(insertHabitSchema), (c) => create(c))
  .patch('/:id', jsonInput(patchHabitSchema), (c) => update(c))
  .delete('/:id', destroy);

export default habitRoutes;
