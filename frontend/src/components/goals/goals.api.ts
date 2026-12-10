import type { Goal } from '../../types';
import { api, responseData } from '../../utils/api';

export async function fetchGoals(habitId: number): Promise<Goal[]> {
  return responseData(
    api.goals.index.$get({ query: { habit_id: String(habitId) } }),
  );
}

export async function createGoal(data: Partial<Goal>): Promise<Goal> {
  if (
    data.habitId === undefined ||
    data.level === undefined ||
    data.description === undefined
  )
    throw new Error('Goal habit, level, and description are required');
  return responseData(
    api.goals.index.$post({
      json: {
        habitId: data.habitId,
        level: data.level,
        description: data.description,
        targetValue: data.targetValue,
        unit: data.unit,
      },
    }),
  );
}

export async function fetchGoal(goalId: number): Promise<Goal> {
  return responseData(api.goals[':id'].$get({ param: { id: String(goalId) } }));
}

export async function updateGoal(goal: Goal): Promise<Goal> {
  return responseData(
    api.goals[':id'].$patch({
      param: { id: String(goal.id) },
      json: {
        habitId: goal.habitId,
        level: goal.level,
        description: goal.description,
        targetValue: goal.targetValue,
        unit: goal.unit,
      },
    }),
  );
}

export async function deleteGoal(goalId: number): Promise<number> {
  return responseData(
    api.goals[':id'].$delete({ param: { id: String(goalId) } }),
  );
}
