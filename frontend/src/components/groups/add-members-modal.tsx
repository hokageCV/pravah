import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Group, User } from '../../types';
import { createMembership, searchUsers } from './group_members.api';

type AddMembersProps = {
  group: Group;
  close: () => void;
};

type UserOption = Pick<User, 'id' | 'username'>;

export function AddMembersModal({ group, close }: AddMembersProps) {
  const queryClient = useQueryClient();
  let [query, setQuery] = useState('');
  let [results, setResults] = useState<UserOption[]>([]);
  let [selectedUser, setSelectedUser] = useState<UserOption | null>(null);
  let [showDropdown, setShowDropdown] = useState(false);

  let dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (query.length < 3) {
      setResults([]);
      return;
    }

    let controller = new AbortController();

    searchUsers(group.id, query)
      .then((res) => setResults(res))
      .catch(console.error);

    return () => controller.abort();
  }, [query, group.id]);

  useEffect(() => {
    let handleClickOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      )
        setShowDropdown(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  let handleSelect = (user: UserOption) => {
    setSelectedUser(user);
    setQuery(user.username);
    setShowDropdown(false);
  };

  let { mutate, status, error } = useMutation({
    mutationFn: () => {
      if (!selectedUser) throw new Error('No user selected');
      return createMembership(group.id, selectedUser.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['group_members_with_habits', group.id],
      });
      queryClient.invalidateQueries({ queryKey: ['group_grades', group.id] });
      close();
    },
    onError: (err) => console.error('Membership creation failed:', err),
  });

  let handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    mutate();
  };

  return (
    <div className='fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.50)]'>
      <div className='bg-c-surface p-6 rounded-xl shadow-xl w-full max-w-md'>
        <h2 className='text-xl font-semibold mb-4 text-c-text'>
          Add members to {group.name}
        </h2>

        <form onSubmit={handleSubmit} className='space-y-4'>
          <div className='relative' ref={dropdownRef}>
            <input
              type='text'
              aria-label='Search by username'
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowDropdown(true);
              }}
              placeholder='Search by username'
              className='w-full border border-c-border px-3 py-2 rounded-md bg-c-surface text-c-text'
            />
            {showDropdown && query.length >= 3 && (
              <ul className='absolute z-10 w-full bg-c-surface border border-c-border mt-1 rounded-md shadow max-h-60 overflow-y-auto'>
                {results.map((user) => (
                  <li key={user.id}>
                    <button
                      type='button'
                      onClick={() => handleSelect(user)}
                      className='w-full p-2 text-left hover:bg-c-surface-muted cursor-pointer text-c-text'
                    >
                      {user.username}
                    </button>
                  </li>
                ))}

                {results.length === 0 && (
                  <li className='p-2 text-c-text-muted cursor-default'>
                    No results found
                  </li>
                )}
              </ul>
            )}
          </div>

          <div className='flex justify-end gap-2 pt-2'>
            <button
              type='submit'
              disabled={!selectedUser || status === 'pending'}
              className='bg-c-accent text-white px-4 py-2 rounded-md hover:bg-c-accent-hover cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
            >
              {status === 'pending' ? 'Adding...' : 'Submit'}
            </button>
            <button
              type='button'
              onClick={close}
              className='bg-c-surface-muted text-c-text px-4 py-2 rounded-md hover:bg-c-border cursor-pointer'
            >
              Cancel
            </button>
          </div>
          {error && (
            <p role='alert' className='text-sm text-c-primary'>
              {error.message}
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
