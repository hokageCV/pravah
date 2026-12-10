import type { Habit } from '../../types';
import { api, responseData } from '../../utils/api';

export async function fetchHabits(): Promise<Habit[]> {
  return responseData(api.habits.index.$get());
}

export async function createHabit(data: Partial<Habit>): Promise<Habit> {
  if (data.name === undefined) throw new Error('Habit name is required');
  return responseData(
    api.habits.index.$post({
      json: { name: data.name, description: data.description },
    }),
  );
}

export async function fetchHabit(id: number): Promise<Habit> {
  return responseData(api.habits[':id'].$get({ param: { id: String(id) } }));
}

export async function updateHabit(habit: Habit): Promise<Habit> {
  return responseData(
    api.habits[':id'].$patch({
      param: { id: String(habit.id) },
      json: { name: habit.name, description: habit.description },
    }),
  );
}

export async function deleteHabit(id: number): Promise<number> {
  return responseData(api.habits[':id'].$delete({ param: { id: String(id) } }));
}
