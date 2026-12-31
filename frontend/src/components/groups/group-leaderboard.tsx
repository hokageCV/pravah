import { useQuery } from '@tanstack/react-query';
import { fetchGroupGrades } from './groups.api';

type GroupLeaderboardProps = {
  groupId: number;
  currentMonth: Date;
};

export function GroupLeaderboard({
  groupId,
  currentMonth,
}: GroupLeaderboardProps) {
  const year = currentMonth.getUTCFullYear();
  const month = currentMonth.getUTCMonth() + 1;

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
    return <p className='text-sm text-c-text-muted'>Loading leaderboard...</p>;
  if (isError)
    return (
      <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
        Error: {(error as Error).message}
      </p>
    );
  if (!grades || grades.length === 0)
    return (
      <p className='text-sm text-c-text-muted'>
        No points recorded this month.
      </p>
    );

  return (
    <ol className='max-w-xl divide-y divide-c-border/70'>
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
          <span className='shrink-0 text-sm font-semibold tabular-nums text-c-text'>
            {gradeEntry.grade} pts
          </span>
        </li>
      ))}
    </ol>
  );
}
