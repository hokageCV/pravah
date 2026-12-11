import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { DriveStep } from 'driver.js';
import { useEffect } from 'react';
import type { Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { fetchGoals } from '../goals/goals.api';
import { CreateLog } from '../logs/create-log';
import { fetchWeeklyLogs } from '../logs/log.api';
import { WeeklyMiniGrid } from '../logs/weekly-mini-grid';
import { usePageTour } from '../tour/use-page-tour';
import { useHabitStore } from './habit.store';
import { fetchHabits } from './habits.api';

const secondaryAction =
  'inline-flex items-center justify-center rounded-lg border border-c-border bg-c-surface px-3 py-2 text-sm font-semibold text-c-text hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent';

const emptyHabitSteps: DriveStep[] = [
  {
    element: '[data-tour="habits-create-first"]',
    popover: {
      title: 'Create your first habit',
      description: 'Add a habit here, then set a goal to start tracking it.',
    },
  },
];
const populatedHabitSteps: DriveStep[] = [
  {
    element: '[data-tour="habits-first-link"]',
    popover: {
      title: 'Open a habit',
      description: 'Select a habit to record progress and see its history.',
    },
  },
];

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
    initialData:
      habits.length && habits.every((habit) => habit.userId === user?.id)
        ? habits
        : undefined,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 30 * 1000,
  });
  usePageTour(
    'habits',
    data?.length ? populatedHabitSteps : emptyHabitSteps,
    !!data && !isError && !!user?.id,
  );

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
          <Link
            to='/habits/create'
            data-tour='habits-create-first'
            className={secondaryAction}
          >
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
            {data.map((habit, index) => (
              <li
                key={habit.id}
                className='grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto_8rem] sm:items-center'
              >
                <div className='min-w-0'>
                  <h2>
                    <Link
                      data-tour={index === 0 ? 'habits-first-link' : undefined}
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
