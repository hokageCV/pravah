import { Hono } from 'hono';
import {
  insertGroupHabitSchema,
  insertGroupMemberSchema,
  insertGroupSchema,
} from '@/db/schema';
import { jsonInput } from '@/lib/rpc-validation';
import { validator } from 'hono/validator';
import { z } from 'zod';
import {
  create as habitsCreate,
  destroy as habitsDestroy,
  index as habitsIndex,
  search as habitsSearch,
  show as habitsShow,
} from './group_habits.controllers';
import {
  create as membershipCreate,
  destroy as membershipDestroy,
  index as membershipIndex,
  search as membershipSearch,
  membersWithHabits,
} from './group_member.controllers';
import {
  create,
  destroy,
  getGrades,
  index,
  joined,
} from './groups.controllers';

const groupRoutes = new Hono()
  .get('/joined', joined)
  .post('/', jsonInput(insertGroupSchema), (c) => create(c))
  .get('/', index)
  .delete('/:groupId', destroy)
  .get(
    '/:groupId/members/search',
    validator('query', (value) => ({
      query: typeof value.query === 'string' ? value.query : '',
    })),
    (c) => membershipSearch(c),
  )
  .get('/:groupId/members/with-habits', membersWithHabits)
  .get('/:groupId/members', membershipIndex)
  .post('/:groupId/members', jsonInput(insertGroupMemberSchema), (c) =>
    membershipCreate(c),
  )
  .delete(
    '/:groupId/members',
    jsonInput(z.object({ userId: z.number() })),
    (c) => membershipDestroy(c),
  )
  .get(
    '/:groupId/habits/search',
    validator('query', (value) => ({
      query: typeof value.query === 'string' ? value.query : '',
    })),
    (c) => habitsSearch(c),
  )
  .get('/:groupId/habits/:userId', habitsShow)
  .get('/:groupId/habits', habitsIndex)
  .post('/:groupId/habits', jsonInput(insertGroupHabitSchema), (c) =>
    habitsCreate(c),
  )
  .delete('/:groupId/habits/:habitId', habitsDestroy)
  .get('/:groupId/grades/:year/:month', getGrades);

export default groupRoutes;
