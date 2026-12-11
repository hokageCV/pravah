import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { isAuthenticated } from '../utils/auth';

export const Route = createFileRoute('/info')({
  beforeLoad: () => {
    if (isAuthenticated()) throw redirect({ to: '/' });
  },
  component: HeroPage,
});

const readingTargets = {
  A: { color: 'bg-c-goal-a', label: '10 pages' },
  B: { color: 'bg-c-goal-b', label: '5 pages' },
  C: { color: 'bg-c-goal-c', label: '1 page' },
};

const exampleWeek = [
  ['Mon', 'B'],
  ['Tue', 'A'],
  ['Wed', null],
  ['Thu', 'C'],
  ['Fri', 'B'],
  ['Sat', null],
  ['Sun', 'A'],
] as const;

export function HeroPage() {
  return (
    <div className='mx-auto min-h-screen max-w-5xl px-5 text-c-text sm:px-8'>
      <header className='flex items-center justify-between border-b border-c-border py-5'>
        <span className='text-xl font-semibold tracking-tight'>Pravah</span>
        <nav
          aria-label='Public navigation'
          className='flex items-center gap-5 text-sm'
        >
          <Link to='/about' className='text-c-text-muted hover:underline'>
            About
          </Link>
          <Link to='/auth/login' className='font-semibold hover:underline'>
            Log in
          </Link>
        </nav>
      </header>
      <main>
        <section className='grid items-center gap-8 py-10 sm:py-16 md:grid-cols-[1fr_0.9fr] md:gap-12 md:py-24'>
          <div>
            <h1 className='max-w-sm text-balance text-4xl font-semibold leading-tight tracking-tight sm:text-5xl'>
              Make room for small habits.
            </h1>
            <p className='mt-4 max-w-md leading-relaxed text-c-text-muted'>
              Ten pages on a quiet Sunday. One page on a busy Thursday. With
              Pravah, you can log both under the same reading habit.
            </p>
            <Link
              to='/auth/signup'
              className='mt-6 inline-flex rounded-lg bg-c-accent px-4 py-2.5 text-sm font-semibold text-[#2f2418] hover:bg-c-accent-hover focus-visible:outline-offset-4'
            >
              Create an account
            </Link>
          </div>
          <figure className='rounded-2xl border border-c-border bg-c-surface p-5 sm:p-6'>
            <figcaption>
              <span className='text-sm text-c-text-muted'>An example week</span>
              <span className='mt-1 block text-xl font-semibold'>
                Daily reading
              </span>
            </figcaption>
            <ol className='my-6 grid grid-cols-7 gap-1'>
              {exampleWeek.map(([day, level]) => (
                <li key={day} className='flex flex-col items-center gap-2'>
                  <span className='text-xs text-c-text-muted'>{day}</span>
                  <span className='sr-only'>
                    {level ? readingTargets[level].label : 'No log'}
                  </span>
                  <span
                    aria-hidden='true'
                    className='grid size-7 place-items-center'
                  >
                    <span
                      className={
                        level
                          ? `size-7 rounded-md ${readingTargets[level].color}`
                          : 'size-1.5 rounded-full bg-c-goal-miss'
                      }
                    />
                  </span>
                </li>
              ))}
            </ol>
            <ul
              aria-label='Reading targets'
              className='flex flex-wrap gap-x-4 gap-y-2 border-t border-c-border pt-3 text-xs text-c-text-muted'
            >
              {Object.values(readingTargets).map(({ color, label }) => (
                <li key={label} className='flex items-center gap-1.5'>
                  <span
                    aria-hidden='true'
                    className={`size-2.5 rounded-sm ${color}`}
                  />
                  {label}
                </li>
              ))}
            </ul>
          </figure>
        </section>
        <section
          aria-label='Using Pravah'
          className='grid gap-6 border-t border-c-border py-8 sm:grid-cols-2 sm:gap-12'
        >
          <div>
            <h2 className='font-semibold'>Set your own targets</h2>
            <p className='mt-1 max-w-sm text-sm leading-relaxed text-c-text-muted'>
              Choose up to three levels for a habit. Each check-in adds its
              color to your calendar.
            </p>
          </div>
          <div>
            <h2 className='font-semibold'>Share a habit with friends</h2>
            <p className='mt-1 max-w-sm text-sm leading-relaxed text-c-text-muted'>
              Choose one habit to share with a group. See each other’s monthly
              calendars and compare points.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
