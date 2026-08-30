import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { MemberHabit, StreakInfo } from '../../types';
import { getMonthData, mapLogToLevels } from '../../utils/date';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { DayCell } from '../logs/graph-day-cell';
import { fetchGroupLogs, fetchStreaks } from '../logs/log.api';
import { DeleteGroupHabit } from './delete-group-habit';

type GroupLogGraphProps = {
  groupId: number;
  usersData: MemberHabit[];
};

export function GroupLogGraph({ groupId, usersData }: GroupLogGraphProps) {
  let userId = useAuthStore((state) => state.user?.id);

  let {
    data: logs,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['group_logs', groupId],
    queryFn: () => fetchGroupLogs(groupId),
  });

  let [filteredUsersData, setFilteredUsersData] = useState(usersData);

  let handleHabitDelete = (deletedHabitId: number) => {
    setFilteredUsersData((prev) =>
      prev.filter((user) => user.habitId !== deletedHabitId),
    );
  };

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

  let now = new Date();
  let year = now.getFullYear();
  let monthName = now.toLocaleString('default', { month: 'long' });
  let monthIndex = now.getMonth();
  let monthData = getMonthData({ year, monthName, index: monthIndex });

  return (
    <section className='mt-3 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
      <div className='mb-4'>
        <p className='mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-c-text-muted'>
          {monthName} activity
        </p>
        <h2 className='text-lg font-semibold tracking-tight text-c-text'>
          Shared progress
        </h2>
      </div>
      <div className='grid-flex'>
        {filteredUsersData.map((userData, idx) => (
          <div
            key={`${userData.habitId}-${idx}`}
            className='grid min-h-[290px] min-w-0 grid-rows-[auto,1fr] gap-3 rounded-lg border border-c-border bg-c-background/40 p-3'
          >
            <HeaderSection userData={userData} />

            <DeleteHabitButton
              userId={userId}
              userData={userData}
              groupId={groupId}
              onDelete={() => handleHabitDelete(userData.habitId)}
            />

            <div className='col-span-2 row-start-2'>
              <div className='grid grid-cols-7 gap-1 text-sm max-w-cell-w max-h-cell-h m-auto'>
                {monthData.days.map((dayObj, i) => (
                  <DayCell
                    key={i}
                    dayObj={dayObj}
                    logGoalLevels={logGoalLevels}
                    index={i}
                    habitId={userData.habitId}
                    habitCreatedAt={userData.habitCreatedAt}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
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
  onDelete,
}: {
  userId?: number;
  userData: MemberHabit;
  groupId: number;
  onDelete: () => void;
}) {
  if (userId !== userData.userId) return null;

  return (
    <div className='col-start-2 row-start-1 flex gap-2 shrink-0 justify-self-end self-start'>
      <DeleteGroupHabit
        groupId={groupId}
        habitId={userData.habitId}
        onDelete={onDelete}
      />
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

  return (
    <p className='mt-2 text-sm text-c-text'>
      <span className='text-xs font-medium tracking-wide text-c-text-muted'>
        Streak:
      </span>{' '}
      <span>{streakData?.currentStreak || 0}d</span>{' '}
      <span className='text-xs text-c-text-muted'>(current)</span> |{' '}
      <span>{streakData?.longestStreak || 0}d</span>{' '}
      <span className='text-xs text-c-text-muted'>(best)</span>
    </p>
  );
}
