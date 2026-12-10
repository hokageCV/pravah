import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSound } from 'react-sounds';
import type { GoalLevel, Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { useGoalStore } from '../goals/goal.store';
import { fetchGoals } from '../goals/goals.api';
import { createLog } from './log.api';

type LogModalProps = {
  habit: Habit;
  onClose: () => void;
  showDate?: boolean;
};

export function LogModal({ habit, onClose, showDate = false }: LogModalProps) {
  let queryClient = useQueryClient();
  let habitId = habit.id;
  let [goalLevel, setGoalLevel] = useState<GoalLevel>('A');
  let { play: playHabitLogged } = useSound('arcade/coin');
  let [selectedDate, setSelectedDate] = useState(
    () => new Date().toISOString().split('T')[0],
  );
  let { play: playError } = useSound('notification/error');

  let { mutate, status, error } = useMutation({
    mutationFn: createLog,
    onSuccess: (newLog) => {
      playHabitLogged();
      let logYear = Number(newLog?.date?.slice(0, 4));
      if (Number.isInteger(logYear)) {
        queryClient.invalidateQueries({
          queryKey: ['logs', habitId, logYear],
        });
      } else {
        queryClient.invalidateQueries({ queryKey: ['logs', habitId] });
      }
      setTimeout(onClose, 1000);
    },
    onError: () => playError(),
  });

  let handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const logData = showDate
      ? { habitId, goalLevel, date: selectedDate }
      : { habitId, goalLevel };

    mutate(logData);
  };

  let storedGoals = useGoalStore((s) => s.goals).filter(
    (goal) => goal.habitId === habit.id,
  );
  let { data: fetchedGoals } = useQuery({
    queryKey: ['goals'],
    queryFn: () => fetchGoals(habitId),
    enabled: !storedGoals,
  });
  let goals = storedGoals || fetchedGoals;

  return createPortal(
    <div className='fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.50)]'>
      <div className='bg-c-surface p-6 rounded-xl shadow-xl w-full max-w-md'>
        <h2 className='text-xl font-semibold mb-4 text-c-text'>
          Add Progress for
          <span className='text-c-primary'> {habit.name}</span>
        </h2>
        <form onSubmit={handleSubmit} className='space-y-4'>
          <input type='hidden' value={habitId} />

          {showDate && (
            <DateSelector
              selectedDate={selectedDate}
              onDateChange={setSelectedDate}
            />
          )}

          <div>
            <ul>
              {goals.map((goal) => (
                <li
                  key={goal.level}
                  className=' grid grid-cols-[auto_auto_1fr] items-center gap-2 py-2'
                >
                  <input
                    type='radio'
                    aria-label={`Goal ${goal.level}`}
                    name='goalLevel'
                    value={goal.level}
                    checked={goalLevel === goal.level}
                    onChange={() => setGoalLevel(goal.level)}
                    className='radio radio-lg bg-c-surface checked:bg-c-accent-subtle'
                  />
                  <div className='font-medium text-sm text-c-text'>
                    {goal.level}
                  </div>
                  <div className='text-sm pl-3 text-c-text-muted'>
                    {capitalize(goal.description)}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className='flex justify-end gap-2 pt-2'>
            <button
              type='submit'
              className='bg-c-accent text-white px-4 py-2 rounded-md hover:bg-c-accent-hover cursor-pointer'
            >
              Submit
            </button>
            <button
              type='button'
              onClick={onClose}
              className='bg-c-surface-muted text-c-text px-4 py-2 rounded-md hover:bg-c-border cursor-pointer'
            >
              Cancel
            </button>
          </div>

          {status === 'pending' && (
            <p className='text-sm text-c-text-muted'>Creating...</p>
          )}
          {status === 'error' && (
            <p className='text-sm text-red-500'>{(error as Error).message}</p>
          )}
        </form>
      </div>
    </div>,
    document.body,
  );
}

function DateSelector({
  selectedDate,
  onDateChange,
}: {
  selectedDate: string;
  onDateChange: (dateString: string) => void;
}) {
  const options = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const value = d.toISOString().split('T')[0];
    let label: string;
    if (i === 0) label = 'Today';
    else if (i === 1) label = 'Yesterday';
    else
      label = d.toLocaleDateString('en-US', {
        weekday: 'short',
        day: 'numeric',
      });
    return { label, value };
  });

  return (
    <div className='mb-4'>
      <span className='block text-sm font-medium text-c-text mb-2'>Date</span>
      <div className='flex gap-2 flex-wrap'>
        {options.map((option) => (
          <button
            key={option.value}
            type='button'
            onClick={() => onDateChange(option.value)}
            className={`px-3 py-2 rounded-md text-sm font-medium cursor-pointer ${
              selectedDate === option.value
                ? 'bg-c-accent text-white'
                : 'bg-c-surface-muted text-c-text hover:bg-c-border'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
