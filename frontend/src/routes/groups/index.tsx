import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { DriveStep } from 'driver.js';
import { useAuthStore } from '../../components/auth/auth.store';
import { GroupList } from '../../components/groups/group-list';
import { fetchJoinedGroups } from '../../components/groups/groups.api';
import { usePageTour } from '../../components/tour/use-page-tour';

const groupSteps: DriveStep[] = [
  {
    element: '[data-tour="groups-heading"]',
    popover: {
      title: 'Your groups',
      description: 'Groups you join or create appear here.',
    },
  },
  {
    element: '[data-tour="groups-create"]',
    popover: {
      title: 'Start a group',
      description: 'Create a group to share habit progress with others.',
    },
  },
];

export const Route = createFileRoute('/groups/')({
  component: Component,
});

function Component() {
  const userId = useAuthStore((state) => state.user?.id);
  const groups = useQuery({
    queryKey: ['groups', userId],
    queryFn: fetchJoinedGroups,
    enabled: !!userId,
    staleTime: 6 * 60 * 60 * 1000,
  });
  usePageTour('groups', groupSteps, groups.isSuccess);

  return (
    <main
      aria-label='Groups'
      className='mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8'
    >
      <div className='mb-5 flex items-center justify-between gap-4'>
        <h1
          data-tour='groups-heading'
          className='text-xl font-semibold tracking-tight text-c-text'
        >
          Your groups
        </h1>
        <Link
          data-tour='groups-create'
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
