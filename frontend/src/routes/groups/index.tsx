import { createFileRoute, Link } from '@tanstack/react-router';
import { GroupList } from '../../components/groups/group-list';

export const Route = createFileRoute('/groups/')({
  component: Component,
});

function Component() {
  return (
    <main
      aria-label='Groups'
      className='mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8'
    >
      <div className='mb-5 flex items-center justify-between gap-4'>
        <h1 className='text-xl font-semibold tracking-tight text-c-text'>
          Your groups
        </h1>
        <Link
          to='/groups/create'
          className='shrink-0 py-2 text-sm text-c-text-muted hover:text-c-text hover:underline focus-visible:outline-offset-2'
        >
          + Create Group
        </Link>
      </div>
      <GroupList />
    </main>
  );
}
