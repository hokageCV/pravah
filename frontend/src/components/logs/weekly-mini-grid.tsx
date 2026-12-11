import type { Log } from '../../types';

const levelColors = {
  A: 'bg-c-goal-a',
  B: 'bg-c-goal-b',
  C: 'bg-c-goal-c',
};

export function WeeklyMiniGrid({
  today,
  logs,
  habitCreatedAt,
}: {
  today: string;
  logs: Log[];
  habitCreatedAt: string | null;
}) {
  return (
    <ol aria-label='Last seven days' className='flex gap-1'>
      {Array.from({ length: 7 }, (_, index) => {
        const day = new Date(today);
        day.setUTCDate(day.getUTCDate() - 6 + index);
        const date = day.toISOString().slice(0, 10);
        const level = logs.find((log) => log.date === date)?.goalLevel;
        const beforeCreation =
          habitCreatedAt && date < habitCreatedAt.slice(0, 10);
        const status = level
          ? `Level ${level}`
          : beforeCreation
            ? 'Before habit started'
            : 'No log';
        return (
          <li
            key={date}
            title={`${date}: ${status}`}
            className='grid size-6 place-items-center'
          >
            <span className='sr-only'>
              {date}: {status}
            </span>
            {level ? (
              <span
                aria-hidden='true'
                className={`grid size-6 place-items-center rounded-md text-xs font-semibold ${levelColors[level]} ${date === today ? 'ring-2 ring-c-accent ring-offset-2 ring-offset-c-surface' : ''}`}
              >
                {date === today && day.getUTCDate()}
              </span>
            ) : (
              !beforeCreation && (
                <span
                  aria-hidden='true'
                  className='size-1.5 rounded-full bg-c-goal-miss'
                />
              )
            )}
          </li>
        );
      })}
    </ol>
  );
}
