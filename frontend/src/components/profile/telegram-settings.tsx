import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  createTelegramLink,
  deleteTelegramLink,
  fetchTelegramLink,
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

  async function changeLink(action: 'connect' | 'remove') {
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
      } else {
        const nextStatus = await deleteTelegramLink(signal);
        if (signal.aborted) return;
        await queryClient.cancelQueries({ queryKey, exact: true });
        if (!signal.aborted) queryClient.setQueryData(queryKey, nextStatus);
      }
    } catch {
      if (!signal.aborted) {
        setActionError(
          action === 'connect'
            ? 'Could not open Telegram. Try again.'
            : 'Could not update your Telegram connection. Try again.',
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
              ? 'Updating connection…'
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
              onClick={() => void changeLink('connect')}
              disabled={isUpdating}
              className={buttonClass}
            >
              {status.pending ? 'Open Telegram again' : 'Connect Telegram'}
            </button>
          )}
          {(status?.linked || status?.pending) && (
            <button
              type='button'
              onClick={() => void changeLink('remove')}
              disabled={isUpdating}
              className={buttonClass}
            >
              {status.linked ? 'Disconnect Telegram' : 'Cancel pending link'}
            </button>
          )}
        </div>
      </div>
      {actionError && (
        <p role='alert' className='text-sm text-c-primary'>
          {actionError}
        </p>
      )}
    </section>
  );
}
