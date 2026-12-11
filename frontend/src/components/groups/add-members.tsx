import { useState } from 'react';
import type { Group } from '../../types';
import { AddMembersModal } from './add-members-modal';

type AddMembersProp = {
  group: Group;
  iconOnly?: boolean;
};

export function AddMembers({ group, iconOnly = false }: AddMembersProp) {
  let [showModal, setShowModal] = useState(false);
  let handleClose = () => setShowModal(false);

  return (
    <div>
      <button
        type='button'
        onClick={() => setShowModal(true)}
        className={`text-sm text-c-text-muted hover:text-c-text ${iconOnly ? 'grid size-9 place-items-center rounded-md hover:bg-c-surface-muted' : 'py-2 hover:underline'}`}
        title={iconOnly ? 'Add member' : undefined}
        aria-label={`Add a member to ${group.name}`}
      >
        {iconOnly ? (
          <svg
            aria-hidden='true'
            viewBox='0 0 24 24'
            className='size-5'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.6'
            strokeLinecap='round'
          >
            <circle cx='9' cy='7.5' r='3.25' />
            <path d='M2.5 20v-1a6.5 6.5 0 0 1 13 0v1M18.5 7v6m-3-3h6' />
          </svg>
        ) : (
          'Add member'
        )}
      </button>

      {showModal && <AddMembersModal group={group} close={handleClose} />}
    </div>
  );
}
