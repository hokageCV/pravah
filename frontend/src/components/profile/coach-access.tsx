import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import {
  type AccessStatus,
  coachAccess,
  type Review,
} from './coach-access.api';

const button =
  'rounded-md border border-c-border px-3 py-2 text-sm font-medium text-c-text hover:bg-c-surface-muted focus-visible:outline-c-accent disabled:opacity-50';
const primary =
  'rounded-md bg-c-text px-3 py-2 text-sm font-medium text-c-surface hover:opacity-90 focus-visible:outline-c-accent disabled:opacity-50';
const messages: Record<AccessStatus, string> = {
  none: 'An admin reviews each request before you can use the coach.',
  pending: 'Your request is pending admin review.',
  approved:
    'Your request was approved. Each analysis still needs your consent.',
  rejected: 'Your request was declined. You can request another review.',
  revoked: 'Your access was revoked. You can request another review.',
};

export function CoachAccess({ userId }: { userId: number }) {
  const client = useQueryClient();
  const key = ['coach-access', userId];
  const access = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => coachAccess.status(signal),
    retry: false,
    gcTime: 0,
  });
  const status = access.data?.status;
  const canRequest =
    status === 'none' || status === 'rejected' || status === 'revoked';
  const disclosure = useQuery({
    queryKey: ['coach-disclosure'],
    queryFn: ({ signal }) => coachAccess.disclosure(signal),
    enabled: canRequest,
    retry: false,
  });
  const request = useMutation({
    mutationFn: coachAccess.request,
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });

  return (
    <section
      aria-labelledby='coach-heading'
      className='ph-no-capture space-y-4 rounded-xl border border-c-border bg-c-surface p-4 text-sm text-c-text shadow-sm sm:p-5'
    >
      <div className='flex items-center justify-between gap-3'>
        <h2 id='coach-heading' className='text-lg font-semibold tracking-tight'>
          Habit coach
        </h2>
        <button
          type='button'
          className={button}
          disabled={access.isFetching || request.isPending}
          onClick={() => {
            request.reset();
            void client.invalidateQueries({ queryKey: key });
            if (canRequest) void disclosure.refetch();
          }}
        >
          Refresh
        </button>
      </div>
      {access.isError ? (
        <p role='alert'>Could not load coach access. Try refreshing.</p>
      ) : (
        <output className='block'>
          {status ? messages[status] : 'Checking access…'}
        </output>
      )}
      {!access.isError && canRequest && (
        <div className='space-y-3'>
          <p className='text-c-text-muted'>
            Requesting access sends nothing to OpenAI. If you later agree to an
            analysis, OpenAI receives your question and two weeks of summarized
            logs for one habit.
          </p>
          {disclosure.isError ? (
            <p role='alert'>
              Could not load the privacy details. Try refreshing.
            </p>
          ) : (
            disclosure.data && (
              <details className='rounded-lg bg-c-background/60 p-3'>
                <summary className='cursor-pointer font-medium'>
                  Review privacy details and request access
                </summary>
                <div className='mt-3 space-y-3 wrap-anywhere leading-relaxed text-c-text-muted'>
                  <ul className='list-disc space-y-1 pl-5'>
                    {disclosure.data.sends.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                  <p>{disclosure.data.excludes}</p>
                  <p>{disclosure.data.processing}</p>
                  <p>{disclosure.data.recovery}</p>
                  <button
                    type='button'
                    className={primary}
                    disabled={request.isPending || access.isFetching}
                    onClick={() => request.mutate(disclosure.data.version)}
                  >
                    Request access
                  </button>
                </div>
              </details>
            )
          )}
          {request.isError && (
            <p role='alert'>
              Could not submit the request. Refresh and try again.
            </p>
          )}
        </div>
      )}
      {!access.isError && access.data?.isAdmin && (
        <CoachReviews userId={userId} />
      )}
    </section>
  );
}

function CoachReviews({ userId }: { userId: number }) {
  const client = useQueryClient();
  const [status, setStatus] = useState<'pending' | 'approved'>('pending');
  const list = useInfiniteQuery({
    queryKey: ['coach-access', userId, status],
    queryFn: ({ pageParam, signal }) =>
      coachAccess.list(status, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextAfter,
    retry: false,
    gcTime: 0,
  });
  const review = useMutation({
    mutationFn: coachAccess.review,
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['coach-access', userId] }),
  });
  const applicants = list.data?.pages.flatMap((page) => page.requests);
  return (
    <div className='space-y-3 border-t border-c-border pt-4' data-sentry-block>
      <h3 className='font-semibold'>Manage coach access</h3>
      <div className='flex gap-2'>
        {(['pending', 'approved'] as const).map((tab) => (
          <button
            key={tab}
            type='button'
            aria-pressed={status === tab}
            className={status === tab ? primary : button}
            disabled={review.isPending}
            onClick={() => {
              setStatus(tab);
              review.reset();
            }}
          >
            {tab === 'pending' ? 'Pending' : 'Approved'}
          </button>
        ))}
      </div>
      {review.isError && (
        <p role='alert'>
          Could not save this decision. Refresh to check the latest status.
        </p>
      )}
      {list.isError ? (
        <p role='alert'>Could not load requests. Try refreshing.</p>
      ) : !applicants ? (
        <p>Loading requests…</p>
      ) : applicants.length === 0 ? (
        <p className='text-c-text-muted'>No {status} requests.</p>
      ) : (
        <ul className='divide-y divide-c-border'>
          {applicants.map(
            ({ userId, username, email, emailVerified, requestedAt }) => {
              const decide = (decision: Review['decision']) =>
                review.mutate({ userId, requestedAt, decision });
              return (
                <li
                  key={userId}
                  className='flex flex-wrap items-center justify-between gap-3 py-3'
                >
                  <div className='min-w-0 space-y-1 break-all'>
                    <p className='font-medium'>{username}</p>
                    <p>{email}</p>
                    <p className='text-xs text-c-text-muted'>
                      {emailVerified ? 'Email verified' : 'Email unverified'} ·
                      Requested {new Date(requestedAt).toLocaleString()}
                    </p>
                  </div>
                  <fieldset
                    disabled={review.isPending || list.isFetching}
                    className='flex gap-2'
                  >
                    <legend className='sr-only'>Review {email}</legend>
                    {status === 'pending' ? (
                      <>
                        <button
                          type='button'
                          className={primary}
                          onClick={() => decide('approve')}
                        >
                          Approve
                        </button>
                        <button
                          type='button'
                          className={button}
                          onClick={() => decide('reject')}
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <button
                        type='button'
                        className={button}
                        onClick={() => decide('revoke')}
                      >
                        Revoke
                      </button>
                    )}
                  </fieldset>
                </li>
              );
            },
          )}
        </ul>
      )}
      {list.hasNextPage && (
        <button
          type='button'
          className={button}
          disabled={list.isFetching}
          onClick={() => void list.fetchNextPage()}
        >
          Load more
        </button>
      )}
    </div>
  );
}
