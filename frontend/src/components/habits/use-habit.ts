import { useQuery } from '@tanstack/react-query';
import { useHabitStore } from './habit.store';
import { fetchHabit } from './habits.api';

export function useHabit(habitId: string) {
  const id = Number(habitId);
  const storedHabit = useHabitStore((state) =>
    state.habits.find((habit) => habit.id === id),
  );
  return useQuery({
    queryKey: ['habit', habitId],
    queryFn: () => fetchHabit(id),
    placeholderData: storedHabit,
  });
}
