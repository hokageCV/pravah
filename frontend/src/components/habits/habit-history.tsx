import { Link, useParams } from '@tanstack/react-router';
import { capitalize } from '../../utils/text';
import { LogGraph } from '../logs/log-graph';
import { useHabitStore } from './habit.store';

function getHabitStartYear(
  createdAt: string | null,
  currentYear: number,
): number {
  let parsed = Number(createdAt?.slice(0, 4));
  if (!Number.isInteger(parsed) || parsed < 1970 || parsed > currentYear)
    return currentYear;
  return parsed;
}

export function HabitHistory() {
  let { habitId } = useParams({ strict: false }) as { habitId: string };
  let id = Number(habitId);
  let habit = useHabitStore((state) => state.habits.find((h) => h.id === id));

  let currentYear = new Date().getUTCFullYear();

  if (!habit) return <p>Habit not found.</p>;

  let startYear = getHabitStartYear(habit.createdAt, currentYear);
  let years: number[] = [];
  for (let y = currentYear; y >= startYear; y--) years.push(y);

  return (
    <main className='mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10'>
      <div className='mb-4 flex items-center gap-4'>
        <Link
          to='/habits/$habitId'
          params={{ habitId: String(habit.id) }}
          className='inline-flex rounded-md text-sm font-medium text-c-text-muted transition-colors hover:text-c-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-c-accent'
        >
          ← Back to habit
        </Link>
      </div>

      <div className='mb-6'>
        <p className='mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-c-text-muted'>
          History
        </p>
        <h1 className='text-2xl font-semibold tracking-tight text-c-text sm:text-3xl'>
          {capitalize(habit.name)}
        </h1>
        <p className='mt-1 text-sm text-c-text-muted'>Year-by-year progress.</p>
      </div>

      <div className='flex flex-col gap-4'>
        {years.map((year) => {
          let isCurrent = year === currentYear;
          return (
            <section
              key={year}
              aria-label={`${year} activity`}
              className='rounded-2xl border border-c-border bg-c-surface p-5 shadow-sm sm:p-6'
            >
              <div className='flex items-center gap-2'>
                <h2 className='text-xl font-semibold tracking-tight text-c-text'>
                  {year}
                </h2>
                {isCurrent && (
                  <span className='rounded-full bg-c-accent-subtle px-2.5 py-0.5 text-xs font-semibold text-[#2f2418]'>
                    Current
                  </span>
                )}
              </div>
              <div className='mt-6'>
                <LogGraph habit={habit} year={year} showStreak={isCurrent} />
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
