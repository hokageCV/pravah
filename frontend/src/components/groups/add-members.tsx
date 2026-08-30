import { useState } from 'react';
import type { Group } from '../../types';
import { AddSvg } from '../svgs/add';
import { AddMembersModal } from './add-members-modal';

type AddMembersProp = {
  group: Group;
};

export function AddMembers({ group }: AddMembersProp) {
  let [showModal, setShowModal] = useState(false);
  let handleClose = () => setShowModal(false);

  return (
    <div>
      <button
        type='button'
        onClick={() => setShowModal(true)}
        className='grid size-8 cursor-pointer place-items-center rounded-md text-c-text-muted transition-colors hover:bg-c-surface-muted hover:text-c-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-c-accent'
        aria-label={`Add a member to ${group.name}`}
      >
        <AddSvg className='w-4 h-4' />
      </button>

      {showModal && <AddMembersModal group={group} close={handleClose} />}
    </div>
  );
}
