import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Group } from '../../types';
import { useAuthStore } from '../auth/auth.store';
import { AddSvg } from '../svgs/add';
import { AddHabitsModal } from './add-habits-modal';
import { fetchExistingHabits } from './group_habits.api';

type AddHabitsProp = {
  group: Group;
};

export function AddHabits({ group }: AddHabitsProp) {
  let [showModal, setShowModal] = useState(false);
  let handleClose = () => setShowModal(false);

  let userId = useAuthStore((state) => state?.user?.id);
  if (!userId) return null;

  let { data, isLoading, isError, error } = useQuery({
    queryKey: ['group_habits', group.id, userId],
    queryFn: () => fetchExistingHabits(group.id, userId),
    enabled: !!userId,
  });

  if (isLoading || isError || (data && data?.length > 0)) return null;

  return (
    <div>
      <button
        type='button'
        onClick={() => setShowModal(true)}
        className='grid size-8 cursor-pointer place-items-center rounded-md text-c-text-muted transition-colors hover:bg-c-surface-muted hover:text-c-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-c-accent'
        aria-label={`Add a habit to ${group.name}`}
      >
        <AddSvg className='w-4 h-4' />
      </button>

      {showModal && <AddHabitsModal group={group} close={handleClose} />}
    </div>
  );
}
