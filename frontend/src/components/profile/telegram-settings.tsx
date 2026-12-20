import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  createTelegramLink,
  deleteTelegramLink,
  fetchTelegramLink,
  saveTelegramReminder,
  type TelegramLinkStatus,
  type TelegramReminder,
} from './telegram.api';

const buttonClass =
  'rounded-md border border-c-border px-2.5 py-1.5 text-sm font-medium text-c-text transition-colors hover:bg-c-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-c-accent disabled:opacity-50';

export function TelegramSettings({ userId }: { userId: number }) {
  const queryClient = useQueryClient();
  const queryKey = ['telegram-link', userId];
  const {
    data: status,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchTelegramLink(signal),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    retry: false,
  });
  const [isUpdating, setIsUpdating] = useState(false);
  const [actionError, setActionError] = useState('');
  const update = useRef<AbortController | null>(null);

  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'visible' && !update.current) {
        void refetch();
      }
    }
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      update.current?.abort();
    };
  }, [refetch]);

  async function changeSettings(
    action: 'connect' | 'remove' | { reminder: TelegramReminder | null },
  ) {
    if (update.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    update.current = controller;
    setIsUpdating(true);
    setActionError('');
    let tab: Window | null = null;

    try {
      if (action === 'connect') {
        // Reserve a tab while the click still has browser activation.
        tab = window.open('about:blank', '_blank');
        if (tab) tab.opener = null;

        const destination = await createTelegramLink(signal);
        if (signal.aborted) return;
        if (tab?.closed) {
          setActionError(
            'The Telegram tab was closed. Open Telegram again to continue.',
          );
          return;
        }

        // Keep the temporary credential out of both the app DOM and click tracking.
        // If pop-ups are blocked, continue in this tab.
        const link = (tab?.document ?? document).createElement('a');
        link.href = destination.href;
        link.rel = 'noreferrer noopener';
        link.click();
        tab = null;
      } else if (action === 'remove') {
        const nextStatus = await deleteTelegramLink(signal);
        if (signal.aborted) return;
        await queryClient.cancelQueries({ queryKey, exact: true });
        if (!signal.aborted) queryClient.setQueryData(queryKey, nextStatus);
      } else {
        await saveTelegramReminder(action.reminder, signal);
        if (signal.aborted) return;
        await queryClient.cancelQueries({ queryKey, exact: true });
        if (!signal.aborted) {
          queryClient.setQueryData<TelegramLinkStatus>(queryKey, (current) =>
            current?.linked
              ? { ...current, reminder: action.reminder }
              : current,
          );
        }
      }
    } catch {
      if (!signal.aborted) {
        setActionError(
          action === 'connect'
            ? 'Could not open Telegram. Try again.'
            : action === 'remove'
              ? 'Could not update your Telegram connection. Try again.'
              : 'Could not save your Telegram reminder. Try again.',
        );
      }
    } finally {
      tab?.close();
      if (!signal.aborted) {
        update.current = null;
        setIsUpdating(false);
        void refetch();
      }
    }
  }

  return (
    <section
      aria-labelledby='telegram-settings-heading'
      className='space-y-4 rounded-xl border border-c-border bg-c-surface p-4 shadow-sm sm:p-5'
    >
      <div>
        <h2
          id='telegram-settings-heading'
          className='text-lg font-semibold tracking-tight text-c-text'
        >
          Telegram
        </h2>
        <p className='mt-1 text-sm text-c-text-muted'>
          View and log your habits in a private chat with the Pravah bot.
        </p>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-3 rounded-lg bg-c-background/60 px-3 py-2.5'>
        <div>
          <output className='block text-sm font-medium text-c-text'>
            {isUpdating
              ? 'Updating Telegram settings…'
              : isError
                ? 'Could not check connection'
                : !status
                  ? 'Checking connection…'
                  : status.linked
                    ? 'Connected'
                    : status.pending
                      ? 'Awaiting confirmation'
                      : status.available
                        ? 'Not connected'
                        : 'Unavailable'}
          </output>
          {status?.pending && !status.linked && (
            <p className='mt-0.5 text-xs text-c-text-muted'>
              Tap Start in Telegram within five minutes, then return here.
            </p>
          )}
        </div>

        <div className='flex flex-wrap gap-2'>
          {(status?.pending || isError) && (
            <button
              type='button'
              onClick={() => void refetch()}
              disabled={isUpdating || isFetching}
              className={buttonClass}
            >
              Refresh status
            </button>
          )}
          {status?.available && !status.linked && !isError && (
            <button
              type='button'
              onClick={() => void changeSettings('connect')}
              disabled={isUpdating}
              className={buttonClass}
            >
              {status.pending ? 'Open Telegram again' : 'Connect Telegram'}
            </button>
          )}
          {(status?.linked || status?.pending) && (
            <button
              type='button'
              onClick={() => void changeSettings('remove')}
              disabled={isUpdating}
              className={buttonClass}
            >
              {status.linked ? 'Disconnect Telegram' : 'Cancel pending link'}
            </button>
          )}
        </div>
      </div>
      {status?.linked && (
        <TelegramReminderForm
          key={
            status.reminder
              ? `${status.reminder.timeZone}/${status.reminder.time}`
              : 'off'
          }
          reminder={status.reminder}
          disabled={isUpdating}
          onSave={(reminder) => void changeSettings({ reminder })}
        />
      )}
      {actionError && (
        <p role='alert' className='text-sm text-c-primary'>
          {actionError}
        </p>
      )}
    </section>
  );
}

function TelegramReminderForm({
  reminder,
  disabled,
  onSave,
}: {
  reminder: TelegramReminder | null;
  disabled: boolean;
  onSave: (reminder: TelegramReminder | null) => void;
}) {
  const [enabled, setEnabled] = useState(reminder !== null);
  const [time, setTime] = useState(reminder?.time ?? '20:00');
  const timeZone =
    reminder?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const changed =
    enabled !== Boolean(reminder) || (enabled && time !== reminder?.time);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed && !disabled) onSave(enabled ? { time, timeZone } : null);
  }

  return (
    <form onSubmit={submit}>
      <fieldset disabled={disabled} className='space-y-2.5'>
        <legend className='text-sm font-semibold text-c-text'>
          Daily habit reminder
        </legend>
        <p className='text-sm text-c-text-muted'>
          Get a Telegram message if you still have habits to log for the UTC
          day. Reminders are checked hourly and can arrive up to an hour after
          your chosen time.
        </p>
        <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
          <label className='inline-flex items-center gap-2 text-sm text-c-text'>
            <input
              type='checkbox'
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Enable daily reminder
          </label>
          <label className='inline-flex items-center gap-2 text-sm text-c-text'>
            Reminder time
            <input
              type='time'
              value={time}
              onChange={(event) => setTime(event.target.value)}
              disabled={!enabled}
              required={enabled}
              aria-describedby='telegram-reminder-time-zone'
              className={buttonClass}
            />
          </label>
          <button type='submit' disabled={!changed} className={buttonClass}>
            Save reminder
          </button>
        </div>
        <p
          id='telegram-reminder-time-zone'
          className='text-xs text-c-text-muted'
        >
          Time zone: {timeZone}
        </p>
        <output className='block text-xs text-c-text-muted' aria-live='polite'>
          {reminder ? `Saved for ${reminder.time} daily.` : 'Reminder is off.'}
        </output>
      </fieldset>
    </form>
  );
}
