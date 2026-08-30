import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { Goal } from '../../types';
import { capitalize } from '../../utils/text';
import { DeleteSvg } from '../svgs/delete';
import { EditSvg } from '../svgs/edit';
import { useGoalStore } from './goal.store';
import { deleteGoal, fetchGoals } from './goals.api';

export function GoalList() {
  let queryClient = useQueryClient();
  let { habitId: habitIdParam } = useParams({ strict: false });
  let habitId = Number(habitIdParam);

  let { goals: storedGoals, removeGoal } = useGoalStore();

  let currentHabitGoals = storedGoals.filter((g) => g.habitId === habitId);
  let hasGoals = currentHabitGoals.length > 0;

  let {
    data: fetchedGoals,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['goals', habitId],
    queryFn: () => fetchGoals(habitId),
    enabled: !hasGoals,
  });

  useEffect(() => {
    if (fetchedGoals) {
      let goalStore = useGoalStore.getState();
      let otherHabitGoals = goalStore.goals.filter(
        (goal) => goal.habitId !== habitId,
      );
      goalStore.setGoals([...otherHabitGoals, ...fetchedGoals]);
    }
  }, [fetchedGoals, habitId]);

  let handleDelete = async (goal: Goal) => {
    if (confirm(`Delete "${goal.description}"?`)) {
      try {
        await deleteGoal(goal.id);
        removeGoal(goal.id);
        queryClient.setQueryData<Goal[]>(['goals', goal.habitId], (old = []) =>
          old.filter((g) => g.id !== goal.id),
        );
      } catch (err) {
        console.log((err as Error).message);
      }
    }
  };

  let goals = hasGoals ? currentHabitGoals : fetchedGoals || [];

  if (isLoading && !hasGoals)
    return <p className='py-4 text-sm text-c-text-muted'>Loading goals...</p>;
  if (isError)
    return (
      <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
        Error: {(error as Error).message}
      </p>
    );
  if (!goals.length)
    return (
      <p className='py-4 text-sm leading-relaxed text-c-text-muted'>
        No goals yet. Add one to define what progress looks like.
      </p>
    );

  return (
    <ul className='space-y-2'>
      {[...goals]
        .sort((a, b) => a.level.localeCompare(b.level))
        .map((goal) => (
          <li
            key={goal.id}
            className='flex min-w-0 items-center gap-3 rounded-xl border border-c-border bg-c-background/40 px-3 py-2.5'
          >
            <span className='grid size-7 shrink-0 place-items-center rounded-lg border border-c-accent/50 text-xs font-bold text-c-text'>
              {goal.level}
            </span>
            <span className='min-w-0 flex-1 truncate text-sm text-c-text'>
              {capitalize(goal.description)}
            </span>
            <div className='flex shrink-0 items-center gap-1'>
              <Link
                to='/goals/$goalId/edit'
                params={{ goalId: goal.id.toString() }}
                aria-label={`Edit goal ${goal.level}`}
                className='grid size-8 cursor-pointer place-items-center rounded-lg text-c-text-muted transition-colors hover:bg-c-surface-muted hover:text-c-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-c-accent'
              >
                <EditSvg aria-hidden='true' focusable='false' />
              </Link>
              <button
                type='button'
                onClick={() => handleDelete(goal)}
                aria-label={`Delete goal ${goal.level}`}
                className='grid size-8 cursor-pointer place-items-center rounded-lg text-c-text-muted transition-colors hover:bg-c-primary/10 hover:text-c-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-c-primary'
              >
                <DeleteSvg aria-hidden='true' focusable='false' />
              </button>
            </div>
          </li>
        ))}
    </ul>
  );
}
