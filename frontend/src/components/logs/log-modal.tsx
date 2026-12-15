import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useSound } from 'react-sounds';
import type { GoalLevel, Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { fetchGoals } from '../goals/goals.api';
import { createLog } from './log.api';

const swatches = { A: 'bg-c-goal-a', B: 'bg-c-goal-b', C: 'bg-c-goal-c' };

export function LogModal({
  habit,
  onClose,
  showDate = false,
}: {
  habit: Habit;
  onClose: () => void;
  showDate?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [date, setDate] = useState(today);
  const [choice, setChoice] = useState<GoalLevel>();
  const queryClient = useQueryClient();
  const { play: playLogged } = useSound('arcade/coin');
  const { play: playError } = useSound('notification/error');
  const goals = useQuery({
    queryKey: ['goals', habit.id],
    queryFn: () => fetchGoals(habit.id),
  });
  const options = [...(goals.data ?? [])].sort((a, b) =>
    a.level.localeCompare(b.level),
  );
  const selected =
    options.length === 1
      ? options[0].level
      : options.find((goal) => goal.level === choice)?.level;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function closeDialog() {
    dialog.current?.close();
    onClose();
  }

  const save = useMutation({
    mutationFn: createLog,
    onSuccess: (log) => {
      queryClient.invalidateQueries({ queryKey: ['habits', 'weekly-logs'] });
      queryClient.invalidateQueries({
        queryKey: ['logs', habit.id, Number(log.date.slice(0, 4))],
      });
      playLogged();
      closeDialog();
    },
    onError: () => playError(),
  });

  return (
    <dialog
      ref={dialog}
      aria-labelledby='log-habit-title'
      onCancel={(event) => {
        event.preventDefault();
        if (!save.isPending) closeDialog();
      }}
      className='fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl border border-c-border bg-c-surface p-5 text-left text-c-text shadow-xl backdrop:bg-black/45 sm:p-6'
    >
      <header className='mb-5 flex items-baseline justify-between gap-3'>
        <h2
          id='log-habit-title'
          className='min-w-0 break-words text-xl font-semibold'
        >
          {capitalize(habit.name)}
        </h2>
        {showDate && (
          <select
            aria-label='Log date'
            value={date}
            disabled={save.isPending}
            onChange={(event) => {
              setDate(event.target.value);
              save.reset();
            }}
            className='max-w-36 rounded-md bg-c-surface-muted px-2 py-1 text-sm text-c-text'
          >
            {Array.from({ length: 7 }, (_, index) => {
              const day = new Date(today);
              day.setUTCDate(day.getUTCDate() - index);
              const value = day.toISOString().slice(0, 10);
              const label =
                index === 0
                  ? 'Today'
                  : index === 1
                    ? 'Yesterday'
                    : day.toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        timeZone: 'UTC',
                      });
              return (
                <option key={value} value={value}>
                  {label}
                </option>
              );
            })}
          </select>
        )}
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (selected && !save.isPending)
            save.mutate({
              habitId: habit.id,
              goalLevel: selected,
              ...(showDate && { date }),
            });
        }}
      >
        <fieldset disabled={save.isPending}>
          <legend className='mb-2 text-sm text-c-text-muted'>
            What did you do?
          </legend>
          {options.map((goal) => (
            <label
              key={goal.id}
              className='relative flex cursor-pointer items-center gap-3 rounded-lg px-3 py-3 text-sm hover:bg-c-surface-muted has-checked:bg-c-surface-muted has-focus-visible:outline-2'
            >
              <span
                aria-hidden='true'
                className={`size-3 shrink-0 rounded-sm ${swatches[goal.level]}`}
              />
              <span className='min-w-0 flex-1 break-words'>
                <span className='sr-only'>Goal {goal.level}: </span>
                {capitalize(goal.description)}
              </span>
              <input
                type='radio'
                name='goalLevel'
                value={goal.level}
                checked={selected === goal.level}
                onChange={() => {
                  setChoice(goal.level);
                  save.reset();
                }}
                className='peer absolute inset-0 h-full w-full cursor-pointer opacity-0'
              />
              <span
                aria-hidden='true'
                className='invisible peer-checked:visible'
              >
                ✓
              </span>
            </label>
          ))}
          {goals.isPending && <output>Loading goals…</output>}
          {goals.isError && (
            <button type='button' onClick={() => goals.refetch()}>
              Couldn’t load goals. Try again
            </button>
          )}
          {goals.data?.length === 0 && (
            <p className='text-sm'>
              <Link
                to='/goals/create'
                search={{ habitId: habit.id }}
                className='font-semibold underline'
              >
                Set a goal
              </Link>{' '}
              before logging progress.
            </p>
          )}
        </fieldset>
        {save.error && (
          <p role='alert' className='mt-3 text-sm text-c-primary'>
            {save.error.message}
          </p>
        )}
        <footer className='mt-5 flex items-center justify-end gap-3 border-t border-c-border pt-4'>
          <button
            type='button'
            onClick={closeDialog}
            disabled={save.isPending}
            className='rounded-md px-3 py-2 text-sm text-c-text-muted hover:text-c-text'
          >
            Cancel
          </button>
          <button
            type='submit'
            disabled={!selected || save.isPending}
            className='rounded-lg bg-c-accent px-4 py-2 text-sm font-semibold text-[#2f2418] hover:bg-c-accent-hover disabled:opacity-50'
          >
            {save.isPending ? 'Saving…' : 'Save progress'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
