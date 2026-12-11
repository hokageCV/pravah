import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { fetchGoals } from '../goals/goals.api';
import { CreateLog } from '../logs/create-log';
import { fetchWeeklyLogs } from '../logs/log.api';
import { WeeklyMiniGrid } from '../logs/weekly-mini-grid';
import { useHabitStore } from './habit.store';
import { fetchHabits } from './habits.api';

const secondaryAction =
  'inline-flex items-center justify-center rounded-lg border border-c-border bg-c-surface px-3 py-2 text-sm font-semibold text-c-text hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent';

function HabitAction({ habit }: { habit: Habit }) {
  const goals = useQuery({
    queryKey: ['goals', habit.id],
    queryFn: () => fetchGoals(habit.id),
    staleTime: 5 * 60 * 1000,
  });
  if (!goals.data) {
    return goals.isError ? (
      <button
        type='button'
        className={secondaryAction}
        onClick={() => goals.refetch()}
      >
        Retry goals
      </button>
    ) : (
      <span className='text-sm text-c-text-muted'>Loading goals…</span>
    );
  }
  if (goals.data.length) return <CreateLog habit={habit} />;
  return (
    <Link
      to='/goals/create'
      search={{ habitId: habit.id }}
      className={secondaryAction}
    >
      Set goal
    </Link>
  );
}

export function HabitList() {
  let habits = useHabitStore((state) => state.habits);
  let setHabits = useHabitStore((state) => state.setHabits);
  let user = useAuthStore((state) => state.user);

  let { data, isError, refetch } = useQuery({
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

  const today = new Date().toISOString().slice(0, 10);
  const week = useQuery({
    queryKey: ['habits', 'weekly-logs', habitIds, today],
    queryFn: () => fetchWeeklyLogs(habitIds),
    enabled: habitIds.length > 0,
    staleTime: 5 * 60 * 1000,
  });

  const loggedToday = new Set(
    week.data?.filter((log) => log.date === today).map((log) => log.habitId),
  );
  return (
    <>
      <header className='mb-4'>
        <div className='flex items-baseline justify-between gap-3'>
          <h1 className='text-xl font-semibold tracking-tight text-c-text'>
            Your habits
          </h1>
          {!!data?.length && (
            <Link
              to='/habits/create'
              className='py-2 text-sm text-c-text-muted hover:text-c-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
            >
              + Create Habit
            </Link>
          )}
        </div>
        {week.data && !!data?.length && (
          <p aria-live='polite' className='text-sm text-c-text-muted'>
            {loggedToday.size} of {data.length}{' '}
            {data.length === 1 ? 'habit' : 'habits'} logged today
          </p>
        )}
      </header>
      {!data &&
        (isError ? (
          <p>
            Couldn’t load habits.{' '}
            <button
              type='button'
              className={secondaryAction}
              onClick={() => refetch()}
            >
              Try again
            </button>
          </p>
        ) : (
          <output>Loading habits…</output>
        ))}
      {data?.length === 0 && (
        <section className='rounded-2xl border border-c-border bg-c-surface px-6 py-12 text-center'>
          <h2 className='font-serif text-2xl text-c-text'>
            What would you like to do regularly?
          </h2>
          <p className='my-4 text-c-text-muted'>
            Create your first habit, then set a goal to start logging.
          </p>
          <Link to='/habits/create' className={secondaryAction}>
            + Create Habit
          </Link>
        </section>
      )}
      {!!data?.length && (
        <>
          {week.isError && (
            <p className='mb-3'>
              Couldn’t load weekly history.{' '}
              <button
                type='button'
                className={secondaryAction}
                onClick={() => week.refetch()}
              >
                Retry history
              </button>
            </p>
          )}
          <ul className='divide-y divide-c-border rounded-2xl border border-c-border bg-c-surface px-4 sm:px-6'>
            {data.map((habit) => (
              <li
                key={habit.id}
                className='grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto_8rem] sm:items-center'
              >
                <div className='min-w-0'>
                  <h2>
                    <Link
                      to='/habits/$habitId'
                      params={{ habitId: String(habit.id) }}
                      className='break-words text-lg font-semibold text-c-text hover:underline'
                    >
                      {capitalize(habit.name)}
                    </Link>
                  </h2>
                  {habit.description && (
                    <p className='truncate text-sm text-c-text-muted'>
                      {capitalize(habit.description)}
                    </p>
                  )}
                </div>
                <div>
                  {week.data ? (
                    <WeeklyMiniGrid
                      today={today}
                      logs={week.data.filter((log) => log.habitId === habit.id)}
                      habitCreatedAt={habit.createdAt}
                    />
                  ) : (
                    !week.isError && (
                      <span className='text-sm text-c-text-muted'>
                        Loading history…
                      </span>
                    )
                  )}
                </div>
                <div className='justify-self-start sm:justify-self-end'>
                  {loggedToday.has(habit.id) ? (
                    <span className='text-sm font-semibold text-c-text'>
                      ✓ Logged today
                    </span>
                  ) : (
                    <HabitAction habit={habit} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
