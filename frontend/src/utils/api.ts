import type authRoutes from '../../../backend/src/modules/auth/auth.routes';
import type goalRoutes from '../../../backend/src/modules/goals/goal.routes';
import type groupRoutes from '../../../backend/src/modules/groups/group.routes';
import type habitLogRoutes from '../../../backend/src/modules/habit_logs/habit_logs.routes';
import type habitRoutes from '../../../backend/src/modules/habits/habit.routes';
import { hc } from 'hono/client';
import { useAuthStore } from '../components/auth/auth.store';
import { BASE_URL } from '../constants';

const options = {
  headers: (): Record<string, string> => {
    const token = useAuthStore.getState().token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  },
};

// Module clients avoid repeatedly instantiating the entire API's type in the editor.
export const api = {
  auth: hc<typeof authRoutes>(`${BASE_URL}/auth`, options),
  goals: hc<typeof goalRoutes>(`${BASE_URL}/goals`, options),
  groups: hc<typeof groupRoutes>(`${BASE_URL}/groups`, options),
  habit_logs: hc<typeof habitLogRoutes>(`${BASE_URL}/habit_logs`, options),
  habits: hc<typeof habitRoutes>(`${BASE_URL}/habits`, options),
};

export async function responseData<T>(
  request: Promise<{
    ok: boolean;
    json(): Promise<{ data: T } | { error: string }>;
  }>,
): Promise<T> {
  const response = await request;
  const body = await response.json();
  if (!response.ok || 'error' in body)
    throw new Error('error' in body ? body.error : 'Unknown error');
  return body.data;
}

export async function responseBody<T>(
  request: Promise<{ ok: boolean; json(): Promise<T | { error: string }> }>,
): Promise<T> {
  const response = await request;
  const body = await response.json();
  if (
    !response.ok ||
    (typeof body === 'object' && body !== null && 'error' in body)
  )
    throw new Error(
      typeof body === 'object' && body !== null && 'error' in body
        ? String(body.error)
        : 'Unknown error',
    );
  return body as T;
}
