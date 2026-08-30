import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useSound } from 'react-sounds';
import type { Group } from '../../types';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { DeleteSvg } from '../svgs/delete';
import { AddHabits } from './add-habits';
import { AddMembers } from './add-members';
import { useGroupStore } from './group.store';
import { deleteGroup, fetchJoinedGroups } from './groups.api';

export function GroupList() {
  let queryClient = useQueryClient();
  let { play: playDelete } = useSound('notification/popup');

  let {
    groups: storedGroups,
    setGroups,
    lastUpdated,
    setLastUpdated,
  } = useGroupStore();
  let userId = useAuthStore((state) => state.user?.id);

  let isStale =
    Date.now() - new Date(lastUpdated).getTime() > 6 * 60 * 60 * 1000; // Check if data is stale (>6 hours old)

  let {
    data: fetchedGroups,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['groups', userId],
    queryFn: fetchJoinedGroups,
    enabled: isStale,
    staleTime: 6 * 60 * 60 * 1000,
  });

  let groups = (storedGroups?.length ? storedGroups : fetchedGroups) || [];

  useEffect(() => {
    if (fetchedGroups) {
      setGroups(fetchedGroups);
      setLastUpdated(new Date().toISOString());
    }
  }, [fetchedGroups]);

  let handleDelete = async (group: Group) => {
    if (confirm(`Are you sure you want to delete "${group.name}"?`)) {
      try {
        await deleteGroup(group.id);
        setGroups(storedGroups.filter((g) => g.id !== group.id));
        queryClient.invalidateQueries({ queryKey: ['groups'] });
        playDelete();
      } catch (err) {
        alert((err as Error).message);
      }
    }
  };

  if (isLoading && !storedGroups?.length)
    return <p className='py-6 text-sm text-c-text-muted'>Loading groups...</p>;
  if (isError)
    return (
      <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
        Error loading groups: {error?.message}
      </p>
    );
  if (!groups || groups.length === 0)
    return (
      <section className='rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <p className='text-sm text-c-text-muted'>No groups found.</p>
      </section>
    );

  return (
    <ul className='divide-y divide-c-border/70 rounded-xl border border-c-border bg-c-surface px-4 shadow-sm sm:px-5'>
      {groups
        .filter((group) => group && group.id != null)
        .map((group) => (
          <li
            key={group.id}
            className='grid grid-cols-[1fr_auto_auto] items-center gap-2 py-3'
          >
            <Link
              to='/groups/$groupId'
              params={{ groupId: group.id.toString() }}
              className='min-w-0 rounded-md text-sm font-medium text-c-text transition-colors hover:text-c-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
            >
              <span className='block truncate'>{capitalize(group.name)}</span>
            </Link>

            <div className='flex max-w-sm items-center gap-0.5'>
              {group.ownerId == userId && <AddMembers group={group} />}
              <AddHabits group={group} />
            </div>

            {group.ownerId == userId && (
              <button
                type='button'
                onClick={() => handleDelete(group)}
                className='grid size-8 cursor-pointer place-items-center rounded-md text-c-text-muted transition-colors hover:bg-c-primary/10 hover:text-c-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-c-primary'
                aria-label={`Delete ${group.name}`}
              >
                <DeleteSvg className='w-4 h-4' />
              </button>
            )}
          </li>
        ))}
    </ul>
  );
}
