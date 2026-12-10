import type { DayData } from '../../types';

type DayCellProps = {
  dayObj: DayData | null;
  logGoalLevels: Map<string, string>;
  index: number;
  habitId: number;
  habitCreatedAt: string | null;
};

export function DayCell({
  dayObj,
  logGoalLevels,
  index,
  habitId,
  habitCreatedAt,
}: DayCellProps) {
  if (!dayObj || !dayObj.date)
    return <div className='aspect-square' aria-hidden='true' />;
  if (!habitCreatedAt) {
    console.warn('habitCreatedAt is undefined in DayCell', { habitId, index });
    return <div className='aspect-square' aria-hidden='true' />;
  }

  let dayDateStr = dayObj.date;
  let key = `${habitId}_${dayDateStr}`;
  let goalLevel = logGoalLevels.get(key);

  let createdAtDateStr = (habitCreatedAt ?? '1970-01-01').split('T')[0];
  let today = new Date().toISOString().split('T')[0];

  let isToday = dayDateStr === today;
  let isUnavailable =
    (dayDateStr < createdAtDateStr && !goalLevel) || dayDateStr > today;
  let isMiss = !isUnavailable && !goalLevel && !isToday;
  let cellClass = 'bg-c-goal-miss/15 text-c-text-muted';
  let status = 'No progress';

  if (isMiss) {
    cellClass = '';
  } else if (isUnavailable) {
    cellClass = 'bg-c-surface-muted/60 text-c-text-muted';
    status =
      dayDateStr < createdAtDateStr ? 'Before habit started' : 'Upcoming';
  } else if (goalLevel === 'A') {
    cellClass = 'bg-c-goal-a text-white';
    status = 'Goal A';
  } else if (goalLevel === 'B') {
    cellClass = 'bg-c-goal-b text-[#2f2418] dark:text-white';
    status = 'Goal B';
  } else if (goalLevel === 'C') {
    cellClass = 'bg-c-goal-c text-[#2f2418] dark:text-white';
    status = 'Goal C';
  } else if (isToday) {
    cellClass = 'bg-c-surface-muted text-c-text';
  }

  return (
    <div
      className={`grid aspect-square place-items-center rounded-[4px] text-[10px] font-semibold ${cellClass} ${isToday ? 'ring-2 ring-c-accent ring-offset-1 ring-offset-c-surface' : ''}`}
      title={`${dayDateStr}: ${status}`}
      role='img'
      aria-label={`${dayDateStr}: ${status}`}
    >
      {isMiss ? (
        <span
          className='size-1.5 rounded-full bg-c-goal-miss'
          aria-hidden='true'
        />
      ) : (
        <span className={isToday ? '' : 'invisible select-none'}>
          {isToday ? dayDateStr.split('-')[2] : '88'}
        </span>
      )}
    </div>
  );
}
