import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { AddHabits } from './add-habits';
import { AddMembers } from './add-members';
import { fetchMembersWithHabits } from './group_members.api';
import { GroupLeaderboard } from './group-leaderboard';
import { GroupLogGraph } from './group-log-graph';
import { fetchJoinedGroups } from './groups.api';

export function ShowGroup() {
  const { groupId } = useParams({ from: '/groups/$groupId/' });
  const id = Number(groupId);
  const currentMonth = new Date();
  const userId = useAuthStore((state) => state.user?.id);
  const joined = useQuery({
    queryKey: ['groups', userId],
    queryFn: fetchJoinedGroups,
    enabled: !!userId,
  });
  const group = joined.data?.find((item) => item.id === id);
  const activity = useQuery({
    queryKey: ['group_members_with_habits', id],
    queryFn: () => fetchMembersWithHabits(id),
    enabled: !!group,
  });
  return (
    <main className='mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10'>
      <Link
        to='/groups'
        className='text-sm text-c-text-muted hover:text-c-text hover:underline'
      >
        ← All groups
      </Link>
      {group ? (
        <>
          <header className='mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-c-border pb-5'>
            <h1 className='min-w-0 break-words text-2xl font-semibold tracking-tight text-c-text'>
              {capitalize(group.name)}
            </h1>
            <div className='flex items-center gap-4'>
              <AddHabits group={group} />
              {group.ownerId === userId && <AddMembers group={group} />}
            </div>
          </header>
          <section className='py-7 sm:py-9'>
            <div className='mb-4 flex items-baseline justify-between gap-3'>
              <h2 className='font-semibold text-c-text'>Shared progress</h2>
              <span className='text-sm text-c-text-muted'>
                {currentMonth.toLocaleDateString(undefined, {
                  month: 'long',
                  year: 'numeric',
                  timeZone: 'UTC',
                })}
              </span>
            </div>
            {activity.data?.length ? (
              <GroupLogGraph
                groupId={id}
                currentMonth={currentMonth}
                usersData={activity.data}
              />
            ) : (
              <p className='text-sm text-c-text-muted'>
                {activity.error?.message ??
                  (activity.isPending
                    ? 'Loading shared habits…'
                    : 'No shared habits yet.')}
              </p>
            )}
          </section>
          <section className='border-t border-c-border pt-6'>
            <h2 className='mb-3 font-semibold text-c-text'>
              Monthly leaderboard
            </h2>
            <GroupLeaderboard groupId={id} currentMonth={currentMonth} />
          </section>
        </>
      ) : (
        <p className='mt-4 text-c-text-muted'>
          {joined.error?.message ??
            (userId && joined.isPending
              ? 'Loading group…'
              : 'Group not found.')}
        </p>
      )}
    </main>
  );
}
