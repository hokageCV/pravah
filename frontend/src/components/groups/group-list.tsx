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

  let { groups: storedGroups, setGroups, setLastUpdated } = useGroupStore();
  let userId = useAuthStore((state) => state.user?.id);

  let {
    data: fetchedGroups,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['groups', userId],
    queryFn: fetchJoinedGroups,
    enabled: !!userId,
    staleTime: 6 * 60 * 60 * 1000,
  });

  let groups = fetchedGroups ?? storedGroups;

  useEffect(() => {
    if (fetchedGroups) {
      setGroups(fetchedGroups);
      setLastUpdated(new Date().toISOString());
    }
  }, [fetchedGroups, setGroups, setLastUpdated]);

  let handleDelete = async (group: Group) => {
    if (confirm(`Are you sure you want to delete "${group.name}"?`)) {
      try {
        await deleteGroup(group.id);
        queryClient.setQueryData<Group[]>(['groups', userId], (old) =>
          old?.filter((g) => g.id !== group.id),
        );
        setGroups(groups.filter((g) => g.id !== group.id));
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
      <section className='border-y border-c-border py-8'>
        <p className='text-sm text-c-text-muted'>No groups found.</p>
        <p className='mt-1 text-sm text-c-text-muted'>
          Create a group to share habit progress with others.
        </p>
      </section>
    );

  return (
    <ul className='divide-y divide-c-border border-y border-c-border'>
      {groups
        .filter((group) => group && group.id != null)
        .map((group) => (
          <li
            key={group.id}
            className='flex flex-wrap items-center gap-x-3 gap-y-1 py-4'
          >
            <Link
              to='/groups/$groupId'
              params={{ groupId: group.id.toString() }}
              className='min-w-0 flex-auto rounded-md text-base font-semibold text-c-text hover:underline focus-visible:outline-offset-2'
            >
              <span className='break-words'>{capitalize(group.name)}</span>
            </Link>

            <div className='flex items-center gap-1'>
              {group.ownerId === userId && (
                <AddMembers group={group} iconOnly />
              )}
              <AddHabits group={group} iconOnly />
            </div>

            {group.ownerId === userId && (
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
