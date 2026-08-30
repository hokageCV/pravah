import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { useGoalStore } from '../goals/goal.store';
import { CreateLog } from '../logs/create-log';
import { fetchWeeklyLogs } from '../logs/log.api';
import { WeeklyMiniGrid } from '../logs/weekly-mini-grid';
import { useHabitStore } from './habit.store';
import { fetchHabits } from './habits.api';

export function HabitList() {
  let habits = useHabitStore((state) => state.habits);
  let setHabits = useHabitStore((state) => state.setHabits);
  let user = useAuthStore((state) => state.user);
  let goals = useGoalStore((state) => state.goals);

  let { data, isError, error } = useQuery({
    queryKey: ['habits', user?.id],
    queryFn: () => {
      if (user?.id) return fetchHabits();
      return Promise.reject(new Error('User is not logged in.'));
    },
    initialData: habits.length ? habits : undefined,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 30 * 1000,
  });

  useEffect(() => {
    if (data) setHabits(data);
  }, [data, setHabits]);

  let habitIds = data?.map((h) => h.id) ?? [];

  let { data: weeklyLogs } = useQuery({
    queryKey: ['habits', 'weekly-logs', habitIds],
    queryFn: () => fetchWeeklyLogs(habitIds),
    enabled: habitIds.length > 0,
    staleTime: 5 * 60 * 1000,
  });

  if (isError)
    return (
      <div className='rounded-2xl border border-c-primary/30 bg-c-surface px-6 py-10 text-center text-c-primary shadow-sm'>
        Error: {(error as Error).message}
      </div>
    );
  if (!data?.length)
    return (
      <div className='rounded-2xl border border-dashed border-c-border bg-c-surface px-6 py-16 text-center text-c-text-muted shadow-sm'>
        No habits found
      </div>
    );

  return (
    <ul className='grid items-stretch gap-4 sm:grid-cols-2'>
      {data.map((habit) => {
        let hasGoal = goals.some((goal) => goal.habitId === habit.id);

        return (
          <li
            key={habit.id}
            className='group relative flex min-h-44 flex-col overflow-hidden rounded-2xl border border-c-border bg-c-surface p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-c-accent/40 hover:shadow-md focus-within:border-c-accent/50 focus-within:shadow-md motion-reduce:transform-none'
          >
            <Link
              to='/habits/$habitId'
              params={{ habitId: habit.id.toString() }}
              className='min-w-0 focus-visible:rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-c-accent'
            >
              <h2 className='truncate text-lg font-semibold tracking-tight text-c-text transition-colors group-hover:text-c-accent-hover'>
                {capitalize(habit.name)}
              </h2>
              {habit.description && (
                <p className='mt-0.5 truncate text-sm text-c-text-muted'>
                  {capitalize(habit.description)}
                </p>
              )}
              <div className='mt-4'>
                <WeeklyMiniGrid
                  logs={weeklyLogs ?? []}
                  habitId={habit.id}
                  habitCreatedAt={habit.createdAt}
                />
              </div>
            </Link>
            {hasGoal && (
              <div className='mt-auto flex shrink-0 justify-end pt-4 font-semibold'>
                <CreateLog habit={habit} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
