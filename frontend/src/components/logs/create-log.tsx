import { useState } from 'react';
import type { Habit } from '../../types';
import { LogModal } from './log-modal';

type LogsSectionProps = {
  habit: Habit;
  showDate?: boolean;
};

export function CreateLog({ habit, showDate = false }: LogsSectionProps) {
  let [showModal, setShowModal] = useState(false);

  let handleClose = () => setShowModal(false);

  return (
    <div>
      <button
        type='button'
        onClick={() => setShowModal(true)}
        className='cursor-pointer rounded-lg bg-c-accent-subtle px-3.5 py-2 text-sm font-semibold text-[#2f2418] shadow-sm transition-all hover:-translate-y-0.5 hover:bg-c-accent-hover hover:shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent motion-reduce:transform-none'
      >
        Add Progress
      </button>

      {showModal && (
        <LogModal habit={habit} onClose={handleClose} showDate={showDate} />
      )}
    </div>
  );
}
