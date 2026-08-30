import { useQuery } from '@tanstack/react-query';
import { fetchGroupGrades } from './groups.api';

type GroupLeaderboardProps = {
  groupId: number;
};

export function GroupLeaderboard({ groupId }: GroupLeaderboardProps) {
  let now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth() + 1; // Months are 1-indexed in the backend

  let {
    data: grades,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['group_grades', groupId, year, month],
    queryFn: () => fetchGroupGrades(groupId, year, month),
  });

  if (isLoading)
    return (
      <section className='mt-3 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <p className='text-sm text-c-text-muted'>Loading leaderboard...</p>
      </section>
    );
  if (isError)
    return (
      <section className='mt-3 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
          Error: {(error as Error).message}
        </p>
      </section>
    );
  if (!grades || grades.length === 0)
    return (
      <section className='mt-3 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <p className='text-sm text-c-text-muted'>
          No points recorded this month.
        </p>
      </section>
    );

  return (
    <section className='mt-3 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
      <div className='mb-3 flex items-end justify-between gap-4'>
        <div>
          <h2 className='text-lg font-semibold tracking-tight text-c-text'>
            Leaderboard
          </h2>
        </div>
        <span className='text-xs font-medium text-c-text-muted'>
          {grades.length} {grades.length === 1 ? 'member' : 'members'}
        </span>
      </div>
      <ol className='divide-y divide-c-border/70'>
        {grades.map((gradeEntry, index) => (
          <li
            key={gradeEntry.userId}
            className='flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0'
          >
            <span className='flex min-w-0 items-center gap-3'>
              <span className='grid size-6 shrink-0 place-items-center rounded-full bg-c-background text-xs font-bold text-c-text'>
                {index + 1}
              </span>
              <span className='truncate text-sm text-c-text'>
                {gradeEntry.username}
              </span>
            </span>
            <span className='shrink-0 text-sm font-semibold text-c-accent'>
              {gradeEntry.grade} pts
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
