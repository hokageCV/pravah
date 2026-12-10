import type { Habit } from '../../types';
import { api, responseData } from '../../utils/api';

export async function searchHabits(
  groupId: number,
  query: string,
): Promise<Pick<Habit, 'id' | 'name'>[]> {
  return responseData(
    api.groups[':groupId'].habits.search.$get({
      param: { groupId: String(groupId) },
      query: { query },
    }),
  );
}

export async function addHabitToGroup(groupId: number, habitId: number) {
  return responseData(
    api.groups[':groupId'].habits.$post({
      param: { groupId: String(groupId) },
      json: { habitId },
    }),
  );
}

export async function fetchExistingHabits(groupId: number, userId: number) {
  return responseData(
    api.groups[':groupId'].habits[':userId'].$get({
      param: { groupId: String(groupId), userId: String(userId) },
    }),
  );
}

export async function deleteGroupHabit(
  groupId: number,
  habitId: number,
): Promise<number> {
  return responseData(
    api.groups[':groupId'].habits[':habitId'].$delete({
      param: { groupId: String(groupId), habitId: String(habitId) },
    }),
  );
}
