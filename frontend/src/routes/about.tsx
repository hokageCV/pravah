import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

export const Route = createFileRoute('/about')({
  component: AboutPage,
});

const readingGoals = [
  { level: 'A', description: 'Read 10 pages', color: 'bg-c-goal-a' },
  { level: 'B', description: 'Read 5 pages', color: 'bg-c-goal-b' },
  { level: 'C', description: 'Read 1 page', color: 'bg-c-goal-c' },
];

function AboutPage() {
  return (
    <main className='mx-auto max-w-2xl px-4 py-8 text-c-text sm:px-6 sm:py-10'>
      <h1 className='text-2xl font-semibold tracking-tight'>About Pravah</h1>

      <section className='mt-8'>
        <h2 className='text-lg font-semibold'>What do A, B, and C mean?</h2>
        <p className='mt-2 leading-relaxed text-c-text-muted'>
          Set up to three levels for a habit. A is your ambitious goal, B is
          your baseline, and C is the smallest step worth taking. Log the one
          you reached.
        </p>
        <figure className='my-5 rounded-xl bg-c-surface p-4 sm:p-5'>
          <figcaption className='mb-3 flex items-center gap-2 font-semibold'>
            <svg
              aria-hidden='true'
              viewBox='0 0 24 24'
              fill='none'
              stroke='currentColor'
              strokeWidth='1.5'
              strokeLinejoin='round'
              className='size-4 text-c-text-muted'
            >
              <path d='M12 6Q8 3 3 4v14q5-1 9 2 4-3 9-2V4q-5-1-9 2Zm0 0v14' />
            </svg>
            Daily reading
          </figcaption>
          <ul className='space-y-2'>
            {readingGoals.map(({ level, description, color }) => (
              <li key={level} className='flex items-center gap-3 text-sm'>
                <span
                  aria-hidden='true'
                  className={`size-3 rounded-sm ${color}`}
                />
                <span className='font-semibold'>{level}</span>
                {description}
              </li>
            ))}
          </ul>
          <p className='mt-4 text-sm text-c-text-muted'>
            Read one page? Log C. That day takes the C color on your calendar.
          </p>
        </figure>
        <p className='text-sm text-c-text-muted'>
          More on the ABC method:{' '}
          <a
            className='underline underline-offset-4 hover:text-c-text'
            href='https://www.sahilbloom.com/newsletter/the-abc-goal-system'
          >
            read the article
          </a>
          {' or '}
          <a
            className='underline underline-offset-4 hover:text-c-text'
            href='https://www.youtube.com/watch?v=JvYsD_bM-RM'
          >
            watch the video
          </a>
          .
        </p>
      </section>

      <section className='my-8'>
        <h2 className='text-lg font-semibold'>How groups work</h2>
        <p className='mt-2 leading-relaxed text-c-text-muted'>
          A group owner adds members by username. Each member can choose one
          habit to share with that group. Members see each other’s monthly
          progress and a leaderboard.
        </p>
      </section>

      <details className='border-y border-c-border py-4'>
        <summary className='cursor-pointer font-medium'>
          How to install Pravah
        </summary>
        <dl className='mt-4 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-y-3'>
          <dt className='font-semibold'>iPhone</dt>
          <dd className='mb-2 text-c-text-muted sm:mb-0'>
            In Safari, open Share, then choose Add to Home Screen.
          </dd>
          <dt className='font-semibold'>Android</dt>
          <dd className='mb-2 text-c-text-muted sm:mb-0'>
            In Chrome, open the ⋮ menu and choose Install app or Add to Home
            screen.
          </dd>
          <dt className='font-semibold'>Desktop</dt>
          <dd className='text-c-text-muted'>
            In Chrome or Edge, look for the install icon in the address bar.
          </dd>
        </dl>
      </details>
      <SharePravah />
    </main>
  );
}

function SharePravah() {
  const [message, setMessage] = useState('');
  async function share() {
    setMessage('');
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Pravah', url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setMessage('Link copied.');
    } catch {
      setMessage(
        'Couldn’t copy the link. Copy the address from your browser instead.',
      );
    }
  }
  return (
    <div className='mt-5 flex flex-wrap items-baseline gap-3 text-sm'>
      <button
        type='button'
        onClick={share}
        className='py-1 font-medium text-c-text-muted underline underline-offset-4 hover:text-c-text'
      >
        <svg
          aria-hidden='true'
          viewBox='0 0 24 24'
          fill='none'
          stroke='currentColor'
          strokeWidth='1.6'
          className='mr-2 inline size-4 align-text-bottom'
        >
          <path d='m7.6 10.8 8.8-5m-8.8 7.4 8.8 5' />
          <circle cx='5.5' cy='12' r='2.5' />
          <circle cx='18.5' cy='4.5' r='2.5' />
          <circle cx='18.5' cy='19.5' r='2.5' />
        </svg>
        Share Pravah
      </button>
      <output className='text-c-text-muted'>{message}</output>
    </div>
  );
}
