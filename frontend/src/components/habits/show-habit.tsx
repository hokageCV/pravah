import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import type { Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { GoalList } from '../goals/goal-list';
import { useGoalStore } from '../goals/goal.store';
import { fetchGoals } from '../goals/goals.api';
import { CreateLog } from '../logs/create-log';
import { LogGraph } from '../logs/log-graph';
import { useHabitStore } from './habit.store';
import { deleteHabit } from './habits.api';
import { useHabit } from './use-habit';

const textLink =
  'text-sm font-medium text-c-text-muted hover:text-c-text hover:underline focus-visible:outline-offset-4';

export default function ShowHabit() {
  const { habitId } = useParams({ from: '/habits/$habitId/' });
  const id = Number(habitId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const habitQuery = useHabit(habitId);
  const habit = habitQuery.data;
  const goals = useQuery({
    queryKey: ['goals', id],
    queryFn: () => fetchGoals(id),
    enabled: !!habit,
  });
  const deletion = useMutation({
    mutationFn: deleteHabit,
    onSuccess: () => {
      queryClient.setQueryData<Habit[]>(['habits', user?.id], (old) =>
        old?.filter((item) => item.id !== id),
      );
      useHabitStore.getState().removeHabit(id);
      const goalStore = useGoalStore.getState();
      goalStore.setGoals(goalStore.goals.filter((goal) => goal.habitId !== id));
      queryClient.removeQueries({ queryKey: ['goals', id] });
      navigate({ to: '/' });
    },
  });

  return (
    <main className='mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10'>
      <Link to='/' className={textLink}>
        ← All habits
      </Link>
      {!habit && (
        <p className='mt-4'>{habitQuery.error?.message ?? 'Loading habit…'}</p>
      )}
      {habit && (
        <>
          <header className='mt-4 flex flex-wrap items-start justify-between gap-4 border-b border-c-border pb-5'>
            <div className='min-w-0'>
              <h1 className='break-words text-2xl font-semibold tracking-tight text-c-text sm:text-3xl'>
                {capitalize(habit.name)}
              </h1>
              {habit.description && (
                <p className='mt-1 break-words text-c-text-muted'>
                  {capitalize(habit.description)}
                </p>
              )}
            </div>
            <div className='ml-auto flex items-center gap-2'>
              {goals.data &&
                (goals.data.length ? (
                  <CreateLog habit={habit} showDate />
                ) : (
                  <Link
                    to='/goals/create'
                    search={{ habitId: id }}
                    className='rounded-lg bg-c-accent-subtle px-3.5 py-2 text-sm font-semibold text-[#2f2418] hover:bg-c-accent-hover'
                  >
                    Set first goal
                  </Link>
                ))}
              <details>
                <summary
                  aria-label='Habit actions'
                  className='grid size-10 cursor-pointer list-none place-items-center rounded-lg text-xl hover:bg-c-surface-muted'
                >
                  ⋯
                </summary>
                <div className='mt-1 grid rounded-lg border border-c-border bg-c-surface p-1 text-sm'>
                  <Link
                    to='/habits/$habitId/edit'
                    params={{ habitId }}
                    className='rounded px-3 py-2 hover:bg-c-surface-muted'
                  >
                    Edit
                  </Link>
                  <button
                    type='button'
                    disabled={deletion.isPending}
                    onClick={() => {
                      if (
                        confirm(
                          `Are you sure you want to delete "${habit.name}"?`,
                        )
                      )
                        deletion.mutate(id);
                    }}
                    className='rounded px-3 py-2 text-left text-c-primary hover:bg-c-surface-muted'
                  >
                    Delete
                  </button>
                </div>
              </details>
            </div>
          </header>
          {deletion.error && <p role='alert'>{deletion.error.message}</p>}
          <section className='pt-6 pb-8 sm:pb-10'>
            <div className='mb-2 flex items-baseline justify-between gap-4'>
              <h2 className='font-semibold text-c-text'>
                {new Date().getUTCFullYear()} progress
              </h2>
              <Link
                to='/habits/$habitId/history'
                params={{ habitId }}
                className={textLink}
              >
                View all years
              </Link>
            </div>
            <LogGraph habit={habit} />
          </section>
          <section className='border-t border-c-border pt-6'>
            {goals.data ? (
              <GoalList key={id} habitId={id} goals={goals.data} />
            ) : (
              <p>{goals.error?.message ?? 'Loading goals…'}</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
