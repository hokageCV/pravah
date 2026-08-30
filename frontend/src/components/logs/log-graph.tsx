import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Habit, Log } from '../../types';
import { getCalendarData, mapLogToLevels } from '../../utils/date';
import { DayCell } from './graph-day-cell';
import { fetchLogs } from './log.api';

type LogGraphProps = {
  habit: Habit;
};

export function LogGraph({ habit }: LogGraphProps) {
  let [logs, setLogs] = useState<Log[]>([]);
  let [streakInfo, setStreakInfo] = useState({
    currentStreak: 0,
    longestStreak: 0,
  });
  let habitId = habit.id;

  let {
    data: logResponse,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['logs', { habitId }],
    queryFn: () => fetchLogs(habitId),
  });
  useEffect(() => {
    if (!logResponse) return;
    setLogs(logResponse.logs);
    setStreakInfo(logResponse.streakInfo);
  }, [logResponse]);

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
  if (!logs || logs.length === 0)
    return (
      <p className='py-8 text-center text-sm text-c-text-muted'>
        No progress recorded yet.
      </p>
    );

  let logGoalLevels = mapLogToLevels(logs);
  let results = getCalendarData(new Date().getUTCFullYear());

  return (
    <>
      <StreakDisplay streakInfo={streakInfo} />

      <div className='grid grid-cols-1 gap-x-5 gap-y-8 min-[360px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'>
        {results.map((month) => (
          <section key={month.name} aria-label={`${month.name} activity`}>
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
    </>
  );
}

function StreakDisplay({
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
