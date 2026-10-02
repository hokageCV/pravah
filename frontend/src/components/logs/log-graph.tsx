import { useQuery } from '@tanstack/react-query';
import type { Habit, Log } from '../../types';
import { getCalendarData, mapLogToLevels } from '../../utils/date';
import { DayCell } from './graph-day-cell';
import { fetchLogs } from './log.api';

type LogGraphProps = {
  habit: Habit;
  year?: number;
  showStreak?: boolean;
};

export function LogGraph({ habit, year, showStreak = true }: LogGraphProps) {
  let currentYear = new Date().getUTCFullYear();
  let targetYear = year ?? currentYear;
  let habitId = habit.id;

  let {
    data: logResponse,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['logs', habitId, targetYear],
    queryFn: () => fetchLogs(habitId, targetYear),
    staleTime: targetYear < currentYear ? Number.POSITIVE_INFINITY : 60_000,
    gcTime: 1000 * 60 * 60 * 24 * 30,
  });

  if (isLoading)
    return (
      <p className='py-8 text-sm text-c-text-muted'>Loading progress...</p>
    );
  if (isError)
    return (
      <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
        Error loading progress: {error?.message}
      </p>
    );

  let logs = logResponse?.logs ?? [];
  let streakInfo = logResponse?.streakInfo;
  if (!logResponse || !streakInfo)
    return (
      <p className='py-8 text-sm text-c-text-muted'>Loading progress...</p>
    );
  if (logs.length === 0)
    return (
      <p className='py-8 text-center text-sm text-c-text-muted'>
        No progress recorded yet.
      </p>
    );

  return (
    <>
      {showStreak && <StreakDisplay streakInfo={streakInfo} />}
      <YearMonthGrid habit={habit} logs={logs} year={targetYear} />
    </>
  );
}

type YearMonthGridProps = {
  habit: Habit;
  logs: Log[];
  year: number;
};

export function YearMonthGrid({ habit, logs, year }: YearMonthGridProps) {
  let logGoalLevels = mapLogToLevels(logs);
  let results = getCalendarData(year);

  return (
    <div className='grid grid-cols-1 gap-x-5 gap-y-8 min-[360px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'>
      {results.map((month) => (
        <section key={month.name} aria-label={`${month.name} ${year} activity`}>
          <h3 className='mb-3 text-sm font-semibold text-c-text'>
            {month.name}
          </h3>
          <div className='grid grid-cols-7 gap-1'>
            {month.days.map((dayObj, i) => (
              <DayCell
                key={dayObj?.date ?? `${month.name}-${i}`}
                dayObj={dayObj}
                logGoalLevels={logGoalLevels}
                index={i}
                habitId={habit.id}
                habitCreatedAt={habit.createdAt}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function StreakDisplay({
  streakInfo,
}: {
  streakInfo: { currentStreak: number; longestStreak: number };
}) {
  return (
    <div className='mb-8 grid grid-cols-2 gap-3 sm:flex'>
      <div className='rounded-xl bg-c-background/60 px-4 py-3 sm:min-w-36'>
        <p className='text-2xl font-bold tracking-tight text-c-accent'>
          {streakInfo.currentStreak}
        </p>
        <p className='mt-0.5 text-xs font-medium text-c-text-muted'>
          Current streak
        </p>
      </div>
      <div className='rounded-xl bg-c-background/60 px-4 py-3 sm:min-w-36'>
        <p className='text-2xl font-bold tracking-tight text-c-text'>
          {streakInfo.longestStreak}
        </p>
        <p className='mt-0.5 text-xs font-medium text-c-text-muted'>
          Longest streak
        </p>
      </div>
    </div>
  );
}
