import { useEffect, useState } from 'react';
import {
  checkPeriodicSyncStatus,
  initializeNotifications,
  registerPeriodicSync,
  unregisterPeriodicSync,
  updateServiceWorkerPrefs,
  useNotificationStore,
} from './notification-prefs.store';

function formatTime(hour: number, minute: number): string {
  const h = hour % 12 || 12;
  const m = minute.toString().padStart(2, '0');
  const ampm = hour < 12 ? 'AM' : 'PM';
  return `${h}:${m} ${ampm}`;
}

function showNotificationNow(title: string, body: string): void {
  if (Notification.permission !== 'granted') return;

  try {
    new Notification(title, {
      body,
      icon: '/favicon/maskable-icon.png',
    });
  } catch (error) {
    console.error('Failed to show notification:', error);
  }
}

interface SyncStatus {
  registered: boolean;
  permission: string;
  apiAvailable: boolean;
}

export function NotificationToggle() {
  let {
    prefs,
    isSupported,
    permission,
    checkSupport,
    requestPermission,
    setEnabled,
    setTime,
  } = useNotificationStore();
  let [isLoading, setIsLoading] = useState(false);
  let [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  let [showDebug, setShowDebug] = useState(false);

  useEffect(() => {
    checkSupport();
    initializeNotifications();
  }, [checkSupport]);

  useEffect(() => {
    if (isSupported && prefs.enabled) {
      checkPeriodicSyncStatus().then(setSyncStatus);
    } else {
      setSyncStatus(null);
    }
  }, [isSupported, prefs.enabled]);

  let handleToggle = async (e: React.ChangeEvent<HTMLInputElement>) => {
    let shouldEnable = e.target.checked;
    setIsLoading(true);

    try {
      if (shouldEnable) {
        let success = await requestPermission();

        setEnabled(true);
        await updateServiceWorkerPrefs();

        if (success) {
          const result = await registerPeriodicSync();
          console.log(
            '[Notification] Periodic sync registration result:',
            result,
          );

          const status = await checkPeriodicSyncStatus();
          setSyncStatus(status);

          new Notification('Notifications Enabled', {
            body: 'You will receive daily reminders to track your habits.',
            icon: '/favicon/maskable-icon.png',
          });
        }

        if (!success && e.target) {
          e.target.checked = false;
        }
      } else {
        setEnabled(false);
        setTime(20, 0);
        setSyncStatus(null);
        await unregisterPeriodicSync();
      }
    } finally {
      setIsLoading(false);
    }
  };

  let handleTimeChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const [hour, minute] = e.target.value.split(':').map(Number);
    setTime(hour, minute);
    await updateServiceWorkerPrefs();
  };

  let handleRefreshSync = async () => {
    const result = await registerPeriodicSync();
    console.log('[Notification] Manual sync registration:', result);
    const status = await checkPeriodicSyncStatus();
    setSyncStatus(status);
  };

  if (!isSupported) {
    return (
      <section className='rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
        <h2 className='text-lg font-semibold tracking-tight text-c-text'>
          Notifications
        </h2>
        <p className='mt-3 text-sm text-c-primary'>
          Your browser doesn't support notifications.
        </p>
      </section>
    );
  }

  const syncActive =
    syncStatus?.registered && syncStatus?.permission === 'granted';

  return (
    <section className='space-y-4 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'>
      <div>
        <h2 className='text-lg font-semibold tracking-tight text-c-text'>
          Notifications
        </h2>
        <p className='mt-1 text-sm text-c-text-muted'>
          Get a daily reminder to log your habits.
        </p>
      </div>

      <div className='flex items-center justify-between gap-4 rounded-lg bg-c-background/60 px-3 py-2.5'>
        <span className='text-sm font-medium text-c-text'>Daily reminders</span>
        <label className='relative inline-flex cursor-pointer items-center'>
          <input
            type='checkbox'
            className='sr-only peer'
            checked={prefs.enabled}
            onChange={handleToggle}
            disabled={isLoading || permission === 'denied'}
          />
          <span className='h-6 w-11 rounded-full bg-c-surface-muted transition-colors peer-checked:bg-c-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-c-accent after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-c-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-5'></span>
          <span className='sr-only'>
            {prefs.enabled ? 'Enabled' : 'Disabled'}
          </span>
        </label>
      </div>

      {permission === 'denied' && (
        <p className='rounded-lg bg-c-primary/10 px-3 py-2 text-sm text-c-primary'>
          You've blocked notifications at browser level. Please reset them in
          browser settings.
        </p>
      )}

      {prefs.enabled && (
        <div className='space-y-3'>
          <div className='flex flex-wrap items-center justify-between gap-3 rounded-lg bg-c-background/60 px-3 py-2.5'>
            <div>
              <label
                htmlFor='reminder-time'
                className='text-sm font-medium text-c-text'
              >
                Daily reminder time
              </label>
              <p className='mt-0.5 text-xs text-c-text-muted'>
                Current: {formatTime(prefs.hour, prefs.minute)}
              </p>
            </div>
            <input
              id='reminder-time'
              type='time'
              value={`${prefs.hour.toString().padStart(2, '0')}:${prefs.minute.toString().padStart(2, '0')}`}
              onChange={handleTimeChange}
              className='rounded-md border border-c-border bg-c-surface px-2 py-1 text-sm text-c-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
            />
          </div>

          {syncActive && (
            <p className='text-xs text-c-text-muted'>
              Background sync is active. You’ll receive reminders even when the
              app is closed.
            </p>
          )}

          {!syncActive && prefs.enabled && permission === 'granted' && (
            <div className='space-y-1'>
              <p className='text-xs text-c-primary'>
                Background sync not active. This may be because:
              </p>
              <ul className='list-inside list-disc text-xs text-c-primary'>
                {!syncStatus?.apiAvailable && (
                  <li>Browser doesn't support Periodic Background Sync</li>
                )}
                {syncStatus?.permission === 'denied' && (
                  <li>Background sync permission was denied</li>
                )}
                {syncStatus?.permission === 'prompt' && (
                  <li>Background sync permission needs to be granted</li>
                )}
                {!syncStatus?.registered && syncStatus?.apiAvailable && (
                  <li>Sync not registered - tap refresh below</li>
                )}
              </ul>
              <button
                type='button'
                onClick={handleRefreshSync}
                className='mt-2 rounded-md border border-c-border px-2.5 py-1.5 text-xs font-medium text-c-text transition-colors hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
              >
                Refresh Background Sync
              </button>
            </div>
          )}

          {prefs.enabled && permission === 'granted' && (
            <button
              type='button'
              onClick={() =>
                showNotificationNow(
                  'Time to track your habits!',
                  "Don't forget to log your daily habits.",
                )
              }
              className='mt-2 rounded-md border border-c-border px-2.5 py-1.5 text-sm font-medium text-c-text transition-colors hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
            >
              Test Reminder Now
            </button>
          )}

          <button
            type='button'
            onClick={() => setShowDebug(!showDebug)}
            className='text-xs text-c-text-muted transition-colors hover:text-c-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent'
          >
            {showDebug ? 'Hide' : 'Show'} debug info
          </button>

          {showDebug && syncStatus && (
            <pre className='overflow-auto rounded-md bg-c-background/60 p-2 text-xs text-c-text'>
              {JSON.stringify(syncStatus, null, 2)}
            </pre>
          )}
        </div>
      )}

      {isLoading && (
        <p className='text-sm text-c-text-muted'>
          Updating notification settings...
        </p>
      )}
    </section>
  );
}
