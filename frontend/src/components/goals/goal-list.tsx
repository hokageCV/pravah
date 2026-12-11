import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import type { Goal } from '../../types';
import { capitalize } from '../../utils/text';
import { DeleteSvg } from '../svgs/delete';
import { EditSvg } from '../svgs/edit';
import { useGoalStore } from './goal.store';
import { deleteGoal } from './goals.api';

const swatches = { A: 'bg-c-goal-a', B: 'bg-c-goal-b', C: 'bg-c-goal-c' };
const iconAction =
  'grid size-9 shrink-0 place-items-center rounded-md text-base text-c-text-muted hover:bg-c-surface-muted hover:text-c-text focus-visible:outline-offset-2';
const action =
  'text-sm font-medium text-c-text-muted hover:text-c-text hover:underline';

export function GoalList({
  habitId,
  goals,
}: {
  habitId: number;
  goals: Goal[];
}) {
  const [managing, setManaging] = useState(false);
  const queryClient = useQueryClient();
  useEffect(() => {
    const store = useGoalStore.getState();
    store.setGoals([
      ...store.goals.filter((goal) => goal.habitId !== habitId),
      ...goals,
    ]);
  }, [goals, habitId]);
  const deletion = useMutation({
    mutationFn: deleteGoal,
    onSuccess: (_, id) => {
      queryClient.setQueryData<Goal[]>(['goals', habitId], (old) =>
        old?.filter((goal) => goal.id !== id),
      );
    },
  });

  return (
    <>
      <div className='flex items-center justify-between'>
        <h2 className='font-semibold text-c-text'>Goals</h2>
        {!!goals.length && (
          <button
            type='button'
            aria-expanded={managing}
            onClick={() => setManaging(!managing)}
            className={action}
          >
            {managing ? 'Done' : 'Manage'}
          </button>
        )}
      </div>
      {!goals.length ? (
        <p className='mt-2 text-sm text-c-text-muted'>
          Set a goal to start logging progress.
        </p>
      ) : (
        <ul
          className={
            managing ? 'mt-3 grid gap-3' : 'mt-3 flex flex-wrap gap-x-6 gap-y-2'
          }
        >
          {[...goals]
            .sort((a, b) => a.level.localeCompare(b.level))
            .map((goal) => (
              <li
                key={goal.id}
                className='flex min-w-0 items-center gap-2 text-sm'
              >
                <span
                  aria-hidden='true'
                  className={`size-3 shrink-0 rounded-sm ${swatches[goal.level]}`}
                />
                <span className='min-w-0 break-words'>
                  <span className='sr-only'>Goal {goal.level}: </span>
                  {capitalize(goal.description)}
                </span>
                {managing && (
                  <>
                    <Link
                      to='/goals/$goalId/edit'
                      params={{ goalId: String(goal.id) }}
                      aria-label={`Edit goal ${goal.level}`}
                      title='Edit goal'
                      className={`ml-auto ${iconAction}`}
                    >
                      <EditSvg aria-hidden='true' />
                    </Link>
                    <button
                      type='button'
                      disabled={deletion.isPending}
                      aria-label={`Delete goal ${goal.level}`}
                      onClick={() => {
                        if (confirm(`Delete "${goal.description}"?`))
                          deletion.mutate(goal.id);
                      }}
                      title='Delete goal'
                      className={iconAction}
                    >
                      <DeleteSvg aria-hidden='true' />
                    </button>
                  </>
                )}
              </li>
            ))}
        </ul>
      )}
      {managing && goals.length > 0 && goals.length < 3 && (
        <Link
          to='/goals/create'
          search={{ habitId }}
          className={`mt-3 inline-block ${action}`}
        >
          + Create Goal
        </Link>
      )}
      {deletion.error && <p role='alert'>{deletion.error.message}</p>}
    </>
  );
}
