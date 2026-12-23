import { DateTime } from 'luxon';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { CoachAccess } from './coach-access';
import { TelegramSettings } from './telegram-settings';

export function ProfilePage() {
  let user = useAuthStore((state) => state.user);

  return (
    <main
      aria-label='Profile'
      className='mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8'
    >
      <h1 className='mb-5 text-xl font-semibold tracking-tight text-c-text'>
        Profile
      </h1>

      <section className='rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <h2 className='mb-4 text-lg font-semibold tracking-tight text-c-text'>
          Account
        </h2>
        <dl className='divide-y divide-c-border/70'>
          <div className='grid gap-0.5 py-3 first:pt-0 sm:grid-cols-[9rem_1fr] sm:gap-4'>
            <dt className='text-sm text-c-text-muted'>Name</dt>
            <dd className='text-sm font-medium text-c-text'>
              {capitalize(user?.username)}
            </dd>
          </div>
          {user?.email && (
            <div className='grid gap-0.5 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4'>
              <dt className='text-sm text-c-text-muted'>Email</dt>
              <dd className='break-all text-sm font-medium text-c-text'>
                {user.email}
              </dd>
            </div>
          )}
          {user?.createdAt && (
            <div className='grid gap-0.5 pt-3 sm:grid-cols-[9rem_1fr] sm:gap-4'>
              <dt className='text-sm text-c-text-muted'>Joined</dt>
              <dd className='text-sm font-medium text-c-text'>
                {DateTime.fromISO(
                  user.createdAt.replace(' ', 'T'),
                ).toRelative()}
              </dd>
            </div>
          )}
        </dl>
      </section>

      <div className='mt-3 space-y-3'>
        {user && <TelegramSettings key={user.id} userId={user.id} />}
        {user && <CoachAccess key={`coach-${user.id}`} userId={user.id} />}
      </div>
    </main>
  );
}
