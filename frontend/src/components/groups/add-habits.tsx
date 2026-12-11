import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Group } from '../../types';
import { useAuthStore } from '../auth/auth.store';
import { AddHabitsModal } from './add-habits-modal';
import { fetchExistingHabits } from './group_habits.api';

type AddHabitsProp = {
  group: Group;
  iconOnly?: boolean;
};

export function AddHabits({ group, iconOnly = false }: AddHabitsProp) {
  let [showModal, setShowModal] = useState(false);
  let handleClose = () => setShowModal(false);

  let userId = useAuthStore((state) => state?.user?.id);

  let { data, isLoading, isError } = useQuery({
    queryKey: ['group_habits', group.id, userId],
    queryFn: () => fetchExistingHabits(group.id, Number(userId)),
    enabled: !!userId,
  });

  if (!userId || isLoading || isError || data?.length) return null;

  return (
    <div>
      <button
        type='button'
        onClick={() => setShowModal(true)}
        className={`text-sm text-c-text-muted hover:text-c-text ${iconOnly ? 'grid size-9 place-items-center rounded-md hover:bg-c-surface-muted' : 'py-2 hover:underline'}`}
        title={iconOnly ? 'Share habit' : undefined}
        aria-label={`Add a habit to ${group.name}`}
      >
        {iconOnly ? (
          <svg
            aria-hidden='true'
            viewBox='0 0 24 24'
            className='size-5'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.6'
          >
            <path d='m7.6 10.8 8.8-5m-8.8 7.4 8.8 5' />
            <circle cx='5.5' cy='12' r='2.5' />
            <circle cx='18.5' cy='4.5' r='2.5' />
            <circle cx='18.5' cy='19.5' r='2.5' />
          </svg>
        ) : (
          'Share habit'
        )}
      </button>

      {showModal && <AddHabitsModal group={group} close={handleClose} />}
    </div>
  );
}
