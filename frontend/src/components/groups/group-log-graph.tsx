import { useQuery } from '@tanstack/react-query';
import type { MemberHabit, StreakInfo } from '../../types';
import { getMonthData, mapLogToLevels } from '../../utils/date';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { DayCell } from '../logs/graph-day-cell';
import { fetchGroupLogs, fetchStreaks } from '../logs/log.api';
import { DeleteGroupHabit } from './delete-group-habit';

type GroupLogGraphProps = {
  groupId: number;
  currentMonth: Date;
  usersData: MemberHabit[];
};

export function GroupLogGraph({
  groupId,
  currentMonth,
  usersData,
}: GroupLogGraphProps) {
  let userId = useAuthStore((state) => state.user?.id);
  const year = currentMonth.getUTCFullYear();
  const monthIndex = currentMonth.getUTCMonth();

  let {
    data: logs,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['group_logs', groupId, year, monthIndex + 1],
    queryFn: () => fetchGroupLogs(groupId),
  });

  if (isLoading)
    return (
      <p className='py-8 text-sm text-c-text-muted'>Loading activity...</p>
    );
  if (isError)
    return (
      <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
        Error: {(error as Error).message}
      </p>
    );
  if (!logs) return null;

  let logGoalLevels = mapLogToLevels(logs);

  const monthName = currentMonth.toLocaleDateString(undefined, {
    month: 'long',
    timeZone: 'UTC',
  });
  const monthData = getMonthData({ year, monthName, index: monthIndex });

  return (
    <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
      {usersData.map((userData) => (
        <article
          key={userData.habitId}
          className='grid min-w-0 grid-cols-[1fr_auto] content-start gap-3 rounded-xl bg-c-surface p-4'
        >
          <HeaderSection userData={userData} />

          <DeleteHabitButton
            userId={userId}
            userData={userData}
            groupId={groupId}
          />

          <div className='col-span-2 row-start-2'>
            <div className='grid max-w-48 grid-cols-7 gap-1 text-sm'>
              {monthData.days.map((dayObj, i) => (
                <DayCell
                  key={dayObj?.date ?? `blank-${i}`}
                  dayObj={dayObj}
                  logGoalLevels={logGoalLevels}
                  index={i}
                  habitId={userData.habitId}
                  habitCreatedAt={userData.habitCreatedAt}
                />
              ))}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

function HeaderSection({ userData }: { userData: MemberHabit }) {
  return (
    <div className='col-start-1 row-start-1 overflow-hidden'>
      <h3 className='truncate text-base font-semibold tracking-tight text-c-text'>
        {capitalize(userData.userName)}
      </h3>
      <p className='truncate text-sm text-c-text-muted'>
        {capitalize(userData.habitName)}
      </p>

      <HabitStreak habitId={userData.habitId} />
    </div>
  );
}

function DeleteHabitButton({
  userId,
  userData,
  groupId,
}: {
  userId?: number;
  userData: MemberHabit;
  groupId: number;
}) {
  if (userId !== userData.userId) return null;

  return (
    <div className='col-start-2 row-start-1 flex gap-2 shrink-0 justify-self-end self-start'>
      <DeleteGroupHabit groupId={groupId} habitId={userData.habitId} />
    </div>
  );
}

function HabitStreak({ habitId }: { habitId: number }) {
  let { data: streakData, isLoading } = useQuery<StreakInfo>({
    queryKey: ['streaks', habitId],
    queryFn: () => fetchStreaks(habitId),
  });

  if (isLoading) {
    return <p className='text-xs italic text-c-text-muted'>Loading streak…</p>;
  }

  if (!streakData) return null;
  return (
    <p className='mt-2 text-xs text-c-text-muted'>
      {streakData.currentStreak}-day streak · Best: {streakData.longestStreak}d
    </p>
  );
}
