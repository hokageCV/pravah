import { useMemo } from 'react';
import type { Log } from '../../types';

type WeeklyMiniGridProps = {
  logs: Log[];
  habitId: number;
  habitCreatedAt: string | null;
};

function getWeekDates(): string[] {
  let dates: string[] = [];
  let today = new Date();
  for (let i = 6; i >= 0; i--) {
    let date = new Date(today);
    date.setDate(date.getDate() - i);
    dates.push(date.toISOString().split('T')[0]);
  }
  return dates;
}

function getGoalClass(goalLevel: string | undefined): string {
  if (!goalLevel) return '';
  if (goalLevel === 'A') return 'bg-c-goal-a';
  if (goalLevel === 'B') return 'bg-c-goal-b';
  if (goalLevel === 'C') return 'bg-c-goal-c';
  return '';
}

export function WeeklyMiniGrid({
  logs,
  habitId,
  habitCreatedAt,
}: WeeklyMiniGridProps) {
  let weekDates = useMemo(() => getWeekDates(), []);
  let logMap = useMemo(() => {
    let map = new Map<string, string>();
    logs.forEach((log) => {
      if (!log.goalLevel) return;
      let key = `${log.habitId}_${log.date}`;
      map.set(key, log.goalLevel);
    });
    return map;
  }, [logs]);

  let createdAtDateStr = (habitCreatedAt ?? '1970-01-01').split('T')[0];
  let today = new Date().toISOString().split('T')[0];

  return (
    <div className='flex gap-1.5'>
      {weekDates.map((date) => {
        let key = `${habitId}_${date}`;
        let goalLevel = logMap.get(key);

        let bgClass = '';
        let showLevel = false;
        let isDot = false;
        let isToday = date === today;
        let isFuture = date > today;
        let isBeforeCreation = date < createdAtDateStr;

        if (isFuture || (isBeforeCreation && !goalLevel)) {
          bgClass = 'bg-c-surface-muted opacity-60';
        } else if (goalLevel) {
          bgClass = getGoalClass(goalLevel);
          showLevel = true;
        } else {
          bgClass = 'bg-c-goal-miss';
          isDot = true;
        }

        let dayLabel = isToday ? date.split('-')[2] : '';
        let innerOpacity = isDot ? 'opacity-40' : '';
        let showNumber = isToday;

        return (
          <div
            key={date}
            className={`grid size-7 place-items-center rounded-lg text-center text-[11px] font-semibold transition-colors ${isDot ? '' : bgClass} ${isToday ? 'ring-2 ring-c-accent ring-offset-2 ring-offset-c-surface' : ''} ${!showLevel && !isFuture && !isBeforeCreation ? 'text-c-goal-miss' : 'text-white'}`}
            title={date}
          >
            {isDot ? (
              <span
                className='size-1.5 rounded-full bg-c-goal-miss'
                aria-hidden='true'
              />
            ) : (
              <span
                className={`${innerOpacity} ${showNumber ? '' : 'invisible select-none'}`}
              >
                {dayLabel || '88'}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
