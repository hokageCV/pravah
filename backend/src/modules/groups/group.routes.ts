import { Hono } from 'hono';
import { validator } from 'hono/validator';
import { z } from 'zod';
import {
  insertGroupHabitSchema,
  insertGroupMemberSchema,
  insertGroupSchema,
} from '@/db/schema';
import { jsonInput } from '@/lib/rpc-validation';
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
import { requireGroupMember } from './group-access';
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
    requireGroupMember,
    validator('query', (value) => ({
      query: typeof value.query === 'string' ? value.query : '',
    })),
    (c) => membershipSearch(c),
  )
  .get('/:groupId/members/with-habits', requireGroupMember, membersWithHabits)
  .get('/:groupId/members', requireGroupMember, membershipIndex)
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
    requireGroupMember,
    validator('query', (value) => ({
      query: typeof value.query === 'string' ? value.query : '',
    })),
    (c) => habitsSearch(c),
  )
  .get('/:groupId/habits/:userId', requireGroupMember, habitsShow)
  .get('/:groupId/habits', requireGroupMember, habitsIndex)
  .post('/:groupId/habits', jsonInput(insertGroupHabitSchema), (c) =>
    habitsCreate(c),
  )
  .delete('/:groupId/habits/:habitId', habitsDestroy)
  .get('/:groupId/grades/:year/:month', requireGroupMember, getGrades);

export default groupRoutes;
