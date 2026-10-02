import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import type { Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { useGoalStore } from '../goals/goal.store';
import { GoalList } from '../goals/goal-list';
import { CreateLog } from '../logs/create-log';
import { LogGraph } from '../logs/log-graph';
import { DeleteSvg } from '../svgs/delete';
import { EditSvg } from '../svgs/edit';
import { GoalSvg } from '../svgs/goal';
import { useHabitStore } from './habit.store';
import { deleteHabit } from './habits.api';

export default function ShowHabit() {
  let queryClient = useQueryClient();
  let { habitId } = useParams({ strict: false }) as { habitId: string };
  let id = Number(habitId);
  let navigate = useNavigate();

  let habit = useHabitStore((state) => state.habits.find((h) => h.id === id));
  let goals = useGoalStore((state) => state.goals);
  let user = useAuthStore((state) => state.user);

  let { mutate: deleteMutate } = useMutation({
    mutationFn: deleteHabit,
    onSuccess: () => {
      let cacheKey = ['habits', user?.id];
      let cached = queryClient.getQueryData<Habit[]>(cacheKey);
      if (cached) {
        queryClient.setQueryData(
          cacheKey,
          cached.filter((h) => h.id !== id),
        );
      }
      useHabitStore.getState().removeHabit(id);
      useGoalStore.getState().setGoals(goals.filter((g) => g.habitId !== id));
      queryClient.removeQueries({ queryKey: ['goals', id] });
      navigate({ to: '/' });
    },
  });

  if (!habit) return <p>Habit not found.</p>;

  let handleEditClick = () => navigate({ to: `/habits/${habit.id}/edit` });

  let handleDeleteClick = () => {
    if (confirm(`Are you sure you want to delete "${habit.name}"?`))
      deleteMutate(habit.id);
  };

  let habitGoals = goals.filter((goal) => goal.habitId === habit.id);
  let showCreateGoal = habitGoals.length < 3;

  return (
    <main className='mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10'>
      <Link
        to='/'
        className='mb-4 inline-flex rounded-md text-sm font-medium text-c-text-muted transition-colors hover:text-c-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-c-accent'
      >
        ← All habits
      </Link>

      <div className='grid items-stretch gap-4 lg:grid-cols-2'>
        <section className='flex min-h-52 flex-col justify-between rounded-2xl border border-c-border bg-c-surface p-5 shadow-sm sm:p-6'>
          <div>
            <p className='mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-c-text-muted'>
              Habit
            </p>
            <div className='max-w-xl'>
              <h1 className='text-2xl font-semibold tracking-tight text-c-text sm:text-3xl'>
                {capitalize(habit.name)}
              </h1>
              {habit.description && (
                <p className='mt-2 break-words leading-relaxed text-c-text-muted'>
                  {capitalize(habit.description)}
                </p>
              )}
            </div>

            <div className='mt-8 flex flex-wrap items-center gap-2'>
              <button
                type='button'
                onClick={handleEditClick}
                className='inline-flex cursor-pointer items-center gap-2 rounded-lg border border-c-border px-3.5 py-2 text-sm font-semibold text-c-text transition-colors hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
              >
                <EditSvg aria-hidden='true' focusable='false' />
                Edit
              </button>
              <button
                type='button'
                onClick={handleDeleteClick}
                className='inline-flex cursor-pointer items-center gap-2 rounded-lg border border-c-primary/30 px-3.5 py-2 text-sm font-semibold text-c-primary transition-colors hover:bg-c-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-primary'
              >
                <DeleteSvg aria-hidden='true' focusable='false' />
                Delete
              </button>
            </div>
          </div>
        </section>

        <section className='flex min-h-52 flex-col rounded-2xl border border-c-border bg-c-surface p-5 shadow-sm sm:p-6'>
          <div className='mb-4 flex items-center justify-between gap-4'>
            <h2 className='inline-flex items-center gap-2 text-xl font-semibold tracking-tight text-c-text'>
              <GoalSvg
                aria-hidden='true'
                focusable='false'
                className='text-c-accent'
              />
              Goals
            </h2>
            <span className='text-xs font-medium text-c-text-muted'>
              {habitGoals.length}/3
            </span>
          </div>

          <div className='flex flex-1 flex-col justify-between gap-4'>
            <GoalList />
            {showCreateGoal && (
              <Link
                to='/goals/create'
                search={{ habitId: habit.id }}
                className='inline-flex self-start rounded-lg border border-c-border px-3.5 py-2 text-sm font-semibold text-c-text transition-colors hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent sm:self-end'
              >
                + Create Goal
              </Link>
            )}
          </div>
        </section>
      </div>

      <section className='mt-4 rounded-2xl border border-c-border bg-c-surface p-5 shadow-sm sm:p-6'>
        <div className='mb-6 flex items-center justify-between gap-4'>
          <div>
            <p className='mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-c-text-muted'>
              This year
            </p>
            <h2 className='text-xl font-semibold tracking-tight text-c-text'>
              Progress
            </h2>
          </div>
          <div className='flex items-center gap-2'>
            <Link
              to='/habits/$habitId/history'
              params={{ habitId: String(habit.id) }}
              className='inline-flex rounded-lg border border-c-border px-3.5 py-2 text-sm font-semibold text-c-text transition-colors hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
            >
              View all years
            </Link>
            <CreateLog habit={habit} showDate={true} />
          </div>
        </div>
        <LogGraph habit={habit} />
      </section>
    </main>
  );
}
