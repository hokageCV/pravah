import { useCallback, useEffect, useRef, useState } from 'react';
import { BASE_URL } from '../../constants';
import { useAuthStore } from '../auth/auth.store';
import { readCoachResult } from './coach-analysis-result';

const retentionMs = 24 * 60 * 60 * 1000;
const timeoutMs = 20_000;
const maxAutomaticRetries = 3;
const expiredMessage = 'This analysis has expired and cannot be retried.';

type Run = {
  key: string;
  body: string;
  disclosureVersion: string;
  expiresAt: number;
  automaticRetries: number;
  recoveryStopped: boolean;
};

type Action = 'cancel' | 'delete';
type Management =
  | { status: 'idle' }
  | { status: 'working'; action: Action }
  | { status: 'failed'; action: Action; message: string };

type Progress =
  | { status: 'idle' }
  | { status: 'cancelled' | 'deleted' }
  | { status: 'sending' }
  | { status: 'pending'; dueAt: number }
  | { status: 'retry'; message: string }
  | {
      status: 'result';
      result: NonNullable<ReturnType<typeof readCoachResult>>;
    }
  | { status: 'error'; message: string };

function retryDueAt(retryAfter: string | null) {
  const now = Date.now();
  if (!retryAfter) return now + 1000;
  const dueAt = /^\d+$/.test(retryAfter)
    ? now + Number(retryAfter) * 1000
    : Date.parse(retryAfter);
  return Number.isNaN(dueAt) ? now + 1000 : Math.max(now, dueAt);
}

export function useCoachAnalysis(userId: number, permittedVersion?: string) {
  const run = useRef<Run | null>(null);
  const active = useRef<{
    controller: AbortController;
    kind: 'analysis' | 'management';
  } | null>(null);
  const retryTimer = useRef<number | undefined>(undefined);
  const [progress, setProgress] = useState<Progress>({ status: 'idle' });
  const [management, setManagement] = useState<Management>({ status: 'idle' });

  useEffect(
    () => () => {
      window.clearTimeout(retryTimer.current);
      active.current?.controller.abort();
    },
    [],
  );

  const attempt = useCallback(
    async (submission: Run) => {
      const { user, token } = useAuthStore.getState();
      if (
        active.current ||
        run.current !== submission ||
        submission.recoveryStopped ||
        user?.id !== userId ||
        !token ||
        permittedVersion !== submission.disclosureVersion
      )
        return;

      const remainingMs = submission.expiresAt - Date.now();
      if (remainingMs <= 0) {
        setProgress({ status: 'error', message: expiredMessage });
        return;
      }

      const controller = new AbortController();
      active.current = { controller, kind: 'analysis' };
      setProgress({ status: 'sending' });
      try {
        const response = await fetch(`${BASE_URL}/agent/analysis`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': submission.key,
          },
          body: submission.body,
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(Math.min(timeoutMs, remainingMs)),
          ]),
        });

        let next: Progress;
        if (response.status === 202) {
          next = {
            status: 'pending',
            dueAt: retryDueAt(response.headers.get('Retry-After')),
          };
        } else if (response.status === 409 || response.status === 410) {
          next = {
            status: 'error',
            message:
              response.status === 410
                ? expiredMessage
                : 'This analysis can no longer be resumed.',
          };
        } else {
          const result = readCoachResult(await response.json(), response.ok);
          if (result) {
            next = { status: 'result', result };
          } else if (
            response.status === 408 ||
            response.status === 503 ||
            response.status === 504
          ) {
            next = {
              status: 'retry',
              message:
                response.status === 503
                  ? 'Habit analysis is temporarily unavailable. You can retry this analysis.'
                  : 'The request timed out. You can retry this analysis.',
            };
          } else {
            next = {
              status: 'error',
              message: 'Habit analysis is unavailable.',
            };
          }
        }
        if (!controller.signal.aborted) setProgress(next);
      } catch (error) {
        if (!controller.signal.aborted)
          setProgress(
            error instanceof SyntaxError
              ? {
                  status: 'error',
                  message: 'This analysis result could not be read.',
                }
              : {
                  status: 'retry',
                  message:
                    'The response was interrupted. You can retry this analysis.',
                },
          );
      } finally {
        if (active.current?.controller === controller) active.current = null;
      }
    },
    [permittedVersion, userId],
  );

  const canRetry =
    management.status === 'idle' &&
    permittedVersion !== undefined &&
    run.current?.disclosureVersion === permittedVersion;

  useEffect(() => {
    const submission = run.current;
    if (
      !submission ||
      submission.recoveryStopped ||
      (progress.status !== 'pending' && progress.status !== 'retry')
    )
      return;
    const automatic = submission.automaticRetries < maxAutomaticRetries;
    const canPoll = automatic && canRetry;
    const wakeAt =
      progress.status === 'pending' && (canPoll || !automatic)
        ? Math.min(progress.dueAt, submission.expiresAt)
        : submission.expiresAt;
    const timer = window.setTimeout(
      () => {
        if (run.current !== submission || submission.recoveryStopped) return;
        if (Date.now() >= submission.expiresAt) {
          setProgress({ status: 'error', message: expiredMessage });
        } else if (progress.status === 'pending' && canPoll) {
          submission.automaticRetries++;
          void attempt(submission);
        } else {
          setProgress({
            status: 'retry',
            message:
              'The analysis is still pending. Check for its result again.',
          });
        }
      },
      Math.max(0, wakeAt - Date.now()),
    );
    retryTimer.current = timer;
    return () => window.clearTimeout(timer);
  }, [attempt, canRetry, progress]);

  function submit(body: string, disclosureVersion: string) {
    const { user, token } = useAuthStore.getState();
    if (
      run.current ||
      user?.id !== userId ||
      !token ||
      permittedVersion !== disclosureVersion
    )
      return;
    const submission: Run = {
      key: crypto.randomUUID(),
      body,
      disclosureVersion,
      expiresAt: Date.now() + retentionMs,
      automaticRetries: 0,
      recoveryStopped: false,
    };
    run.current = submission;
    void attempt(submission);
  }

  function retry() {
    if (run.current && progress.status === 'retry') void attempt(run.current);
  }

  const cancellable =
    progress.status === 'sending' ||
    progress.status === 'pending' ||
    progress.status === 'retry';
  const canCancel =
    cancellable &&
    (management.status === 'idle' ||
      (management.status === 'failed' && management.action === 'cancel'));
  const canDelete =
    progress.status !== 'idle' &&
    progress.status !== 'deleted' &&
    management.status !== 'working';
  const canStartNew =
    management.status !== 'working' &&
    (management.status === 'failed' ||
      progress.status === 'result' ||
      progress.status === 'error' ||
      progress.status === 'cancelled' ||
      progress.status === 'deleted');

  async function manage(action: Action) {
    const submission = run.current;
    const { user, token } = useAuthStore.getState();
    if (
      !submission ||
      user?.id !== userId ||
      !token ||
      active.current?.kind === 'management' ||
      !(action === 'cancel' ? canCancel : canDelete)
    )
      return;

    submission.recoveryStopped = true;
    submission.body = '';
    window.clearTimeout(retryTimer.current);
    active.current?.controller.abort();
    const controller = new AbortController();
    active.current = { controller, kind: 'management' };
    setManagement({ status: 'working', action });

    const cancelling = action === 'cancel';
    const failure = cancelling
      ? 'Could not confirm cancellation. Try again or delete the analysis.'
      : 'Could not confirm deletion. You can try again.';
    try {
      const response = await fetch(
        `${BASE_URL}/agent/analysis${cancelling ? '/cancel' : ''}`,
        {
          method: cancelling ? 'POST' : 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            'Idempotency-Key': submission.key,
          },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(timeoutMs),
          ]),
        },
      );
      if (controller.signal.aborted) return;
      if (response.status === 204) {
        if (!cancelling) run.current = null;
        setProgress({ status: cancelling ? 'cancelled' : 'deleted' });
        setManagement({ status: 'idle' });
      } else {
        const message =
          response.status === 404
            ? cancelling
              ? 'Cancellation was not confirmed. The run may have finished or may not exist.'
              : 'No saved analysis was found. Deletion was not confirmed.'
            : failure;
        setManagement({ status: 'failed', action, message });
      }
    } catch {
      if (!controller.signal.aborted)
        setManagement({ status: 'failed', action, message: failure });
    } finally {
      if (active.current?.controller === controller) active.current = null;
    }
  }

  function startNew() {
    if (!canStartNew || active.current) return;
    window.clearTimeout(retryTimer.current);
    run.current = null;
    setManagement({ status: 'idle' });
    setProgress({ status: 'idle' });
  }

  return {
    progress,
    management,
    canRetry,
    canCancel,
    canDelete,
    canStartNew,
    submit,
    retry,
    manage,
    startNew,
  };
}
