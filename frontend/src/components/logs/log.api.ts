import type { Log, LogResponse, StreakInfo } from '../../types';
import { api, responseData } from '../../utils/api';

export async function fetchLogs(
  habitId: number,
  year?: number,
): Promise<LogResponse> {
  return responseData(
    api.habit_logs.index.$get({
      query: {
        habit_id: String(habitId),
        ...(year === undefined ? {} : { year: String(year) }),
      },
    }),
  );
}

export async function createLog(data: Partial<Log>): Promise<Log> {
  if (data.habitId === undefined || data.goalLevel === undefined)
    throw new Error('Habit and goal level are required');
  return responseData(
    api.habit_logs.index.$post({
      json: {
        habitId: data.habitId,
        goalLevel: data.goalLevel,
        date: data.date,
      },
    }),
  );
}

export async function deleteLog(logId: number): Promise<number> {
  return responseData(
    api.habit_logs[':id'].$delete({ param: { id: String(logId) } }),
  );
}

export async function fetchGroupLogs(groupId: number): Promise<Log[]> {
  return responseData(
    api.habit_logs['grouped-logs'].$get({
      query: { group_id: String(groupId) },
    }),
  );
}

export async function fetchStreaks(habitId: number): Promise<StreakInfo> {
  return responseData(
    api.habit_logs.streaks.$get({ query: { habit_id: String(habitId) } }),
  );
}

export async function fetchWeeklyLogs(habitIds: number[]): Promise<Log[]> {
  return responseData(
    api.habit_logs.weekly.$get({ query: { habit_ids: habitIds.join(',') } }),
  );
}
