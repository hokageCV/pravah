import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { capitalize } from '../../utils/text';
import { useGroupStore } from './group.store';
import { fetchMembersWithHabits } from './group_members.api';
import { GroupLeaderboard } from './group-leaderboard';
import { GroupLogGraph } from './group-log-graph';

export function ShowGroup() {
  let { groupId } = useParams({ strict: false }) as { groupId: string };
  let id = Number(groupId);
  let group = useGroupStore((state) => state.groups.find((g) => g.id === id));

  let { data, isLoading, isError, error } = useQuery({
    queryKey: ['groups', id],
    queryFn: () => fetchMembersWithHabits(id),
  });

  if (isLoading)
    return (
      <main className='mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8'>
        <p className='py-8 text-sm text-c-text-muted'>Loading group...</p>
      </main>
    );
  if (isError)
    return (
      <main className='mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8'>
        <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
          Error: {(error as Error).message}
        </p>
      </main>
    );
  if (!data || data.length === 0)
    return (
      <main className='mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8'>
        <Link
          to='/groups'
          className='mb-3 inline-flex rounded-md text-sm font-medium text-c-text-muted transition-colors hover:text-c-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-c-accent'
        >
          ← All groups
        </Link>
        <section className='rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
          <p className='text-sm leading-relaxed text-c-text-muted'>
            No members or shared habits found for this group yet.
          </p>
        </section>
      </main>
    );

  return (
    <main className='mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8'>
      <Link
        to='/groups'
        className='mb-3 inline-flex rounded-md text-sm font-medium text-c-text-muted transition-colors hover:text-c-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-c-accent'
      >
        ← All groups
      </Link>

      <section className='rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <h1 className='text-xl font-semibold tracking-tight text-c-text sm:text-2xl'>
          {capitalize(group?.name)}
        </h1>
      </section>
      <GroupLeaderboard groupId={id} />
      <GroupLogGraph groupId={id} usersData={data} />
    </main>
  );
}
