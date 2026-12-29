import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { Habit } from '../../types';
import { capitalize } from '../../utils/text';
import { useAuthStore } from '../auth/auth.store';
import { type CoachDisclosure, coachAccess } from '../profile/coach-access.api';
import { CoachAnalysisResult } from './coach-analysis-result';
import { useCoachAnalysis } from './use-coach-analysis';

const workoutQuestion =
  "I've been struggling to stay consistent with workouts lately. What should I change?";
const actionButton =
  'rounded-md border border-c-border px-3 py-2 font-medium disabled:opacity-50';

export function HabitCoach({ habit }: { habit: Habit }) {
  const panelId = useId();
  const titleId = useId();
  const [open, setOpen] = useState<boolean | null>(null);
  const signedIn = useAuthStore(
    (state) => state.user?.id === habit.userId && !!state.token,
  );
  const access = useQuery({
    queryKey: ['coach-access', habit.userId],
    queryFn: ({ signal }) => coachAccess.status(signal),
    retry: false,
    gcTime: 0,
  });
  const eligible =
    signedIn &&
    access.isFetchedAfterMount &&
    access.isSuccess &&
    access.data.status === 'approved' &&
    access.data.available === true;
  const disclosure = useQuery({
    queryKey: ['coach-disclosure', 'analysis'],
    queryFn: ({ signal }) => coachAccess.disclosure(signal),
    enabled: eligible && open !== null,
    retry: false,
    gcTime: 0,
  });
  const currentDisclosure =
    eligible &&
    access.fetchStatus === 'idle' &&
    disclosure.fetchStatus === 'idle' &&
    disclosure.isSuccess &&
    disclosure.isFetchedAfterMount
      ? disclosure.data
      : undefined;
  const analysis = useCoachAnalysis(habit.userId, currentDisclosure?.version);
  if (!signedIn || (!eligible && analysis.progress.status === 'idle'))
    return null;

  return (
    <div className='ph-no-capture mt-5' data-sentry-block>
      <button
        type='button'
        aria-expanded={open === true}
        aria-controls={panelId}
        className='rounded-md border border-c-border px-3 py-2 text-sm font-medium text-c-text hover:bg-c-surface-muted focus-visible:outline-c-accent'
        onClick={() => {
          if (open === false && eligible) void disclosure.refetch();
          setOpen(!open);
        }}
      >
        {eligible ? 'Habit coach' : 'View habit analysis'}{' '}
        <span aria-hidden='true'>{open ? '−' : '+'}</span>
      </button>
      <section
        id={panelId}
        hidden={!open}
        aria-labelledby={titleId}
        className='mt-3 max-w-2xl rounded-lg border border-c-border border-l-4 border-l-c-accent bg-c-surface px-4 py-4 text-sm text-c-text sm:px-5'
      >
        <h2 id={titleId} className='text-lg font-semibold tracking-tight'>
          Review a habit with the coach
        </h2>
        <p className='mt-1 wrap-anywhere text-c-text-muted'>
          Selected habit:{' '}
          <span className='font-medium text-c-text'>
            {capitalize(habit.name)}
          </span>
        </p>
        {analysis.progress.status !== 'idle' ? (
          <CoachAnalysisProgress
            analysis={analysis}
            canAccessCoach={eligible}
            onStartNew={() => {
              analysis.startNew();
              void disclosure.refetch();
            }}
          />
        ) : (
          open &&
          (disclosure.isError ? (
            <div className='mt-4 space-y-2'>
              <p role='alert'>Could not load the current privacy disclosure.</p>
              <button
                type='button'
                className='font-medium underline underline-offset-4'
                onClick={() => void disclosure.refetch()}
              >
                Try again
              </button>
            </div>
          ) : disclosure.isSuccess && disclosure.isFetchedAfterMount ? (
            <CoachConsentForm
              key={disclosure.data.version}
              disclosure={disclosure.data}
              habitId={habit.id}
              ready={!!currentDisclosure}
              submit={analysis.submit}
            />
          ) : (
            <p role='status' className='mt-4 text-c-text-muted'>
              Loading privacy disclosure…
            </p>
          ))
        )}
        {analysis.canDelete && (
          <p className='mt-3 text-xs text-c-text-muted'>
            You can delete this analysis until you leave or start a new one.
          </p>
        )}
      </section>
    </div>
  );
}

function CoachAnalysisProgress({
  analysis,
  canAccessCoach,
  onStartNew,
}: {
  analysis: ReturnType<typeof useCoachAnalysis>;
  canAccessCoach: boolean;
  onStartNew: () => void;
}) {
  const { progress, management } = analysis;
  const recovering = management.status === 'idle';
  return (
    <div className='mt-4 space-y-2 wrap-anywhere'>
      {progress.status === 'result' && (
        <CoachAnalysisResult result={progress.result} />
      )}
      {recovering && progress.status === 'sending' && (
        <p role='status'>Analyzing this habit…</p>
      )}
      {recovering && progress.status === 'pending' && (
        <p role='status'>This analysis is still pending.</p>
      )}
      {progress.status === 'error' && <p role='alert'>{progress.message}</p>}
      {recovering && progress.status === 'retry' && (
        <p role='status'>{progress.message}</p>
      )}
      {recovering &&
        !analysis.canRetry &&
        (progress.status === 'pending' || progress.status === 'retry') && (
          <p className='text-c-text-muted'>
            Recovery is paused until coach access and the original disclosure
            can be verified.
          </p>
        )}
      {management.status === 'working' && (
        <p role='status'>
          {management.action === 'cancel'
            ? 'Cancelling analysis…'
            : 'Deleting analysis…'}
        </p>
      )}
      {(progress.status === 'cancelled' || progress.status === 'deleted') && (
        <p role='status'>
          {progress.status === 'cancelled'
            ? 'Analysis cancelled.'
            : 'Analysis deleted.'}
        </p>
      )}
      {management.status === 'failed' && (
        <p role='alert'>{management.message}</p>
      )}
      <div className='flex flex-wrap gap-2'>
        {recovering && progress.status === 'retry' && (
          <button
            type='button'
            disabled={!analysis.canRetry}
            className={actionButton}
            onClick={analysis.retry}
          >
            Retry analysis
          </button>
        )}
        {analysis.canCancel && (
          <button
            type='button'
            className={actionButton}
            onClick={() => void analysis.manage('cancel')}
          >
            Cancel analysis
          </button>
        )}
        {analysis.canDelete && (
          <button
            type='button'
            className={actionButton}
            onClick={() => void analysis.manage('delete')}
          >
            Delete analysis
          </button>
        )}
        {analysis.canStartNew && canAccessCoach && (
          <button type='button' className={actionButton} onClick={onStartNew}>
            New analysis
          </button>
        )}
      </div>
    </div>
  );
}

function CoachConsentForm({
  disclosure,
  habitId,
  ready,
  submit,
}: {
  disclosure: CoachDisclosure;
  habitId: number;
  ready: boolean;
  submit: (body: string, disclosureVersion: string) => void;
}) {
  const questionId = useId();
  const [question, setQuestion] = useState(workoutQuestion);
  const [consent, setConsent] = useState(false);
  const trimmed = question.trim();
  const encoder = new TextEncoder();
  const questionBytes = encoder.encode(trimmed).byteLength;
  const body = JSON.stringify({
    habitId,
    question: trimmed,
    consent: true,
    disclosureVersion: disclosure.version,
  });
  const fitsBody = encoder.encode(body).byteLength <= disclosure.maxBodyBytes;
  const validQuestion =
    questionBytes > 0 &&
    questionBytes <= disclosure.maxQuestionBytes &&
    fitsBody;
  const canSubmit = ready && validQuestion && consent;

  return (
    <form
      className='mt-5 space-y-4'
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) submit(body, disclosure.version);
      }}
      autoComplete='off'
    >
      <div className='space-y-1.5'>
        <label htmlFor={questionId} className='block font-semibold'>
          Your question
        </label>
        <textarea
          id={questionId}
          aria-describedby={`${questionId}-hint`}
          aria-invalid={!validQuestion}
          className='block min-h-24 w-full resize-y rounded-md border border-c-border bg-c-background px-3 py-2 text-base text-c-text focus-visible:outline-c-accent'
          rows={3}
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
            setConsent(false);
          }}
        />
        <p id={`${questionId}-hint`} className='text-xs text-c-text-muted'>
          {questionBytes === 0
            ? 'Enter a question.'
            : questionBytes > disclosure.maxQuestionBytes
              ? `Shorten your question to ${disclosure.maxQuestionBytes} UTF-8 bytes or fewer.`
              : fitsBody
                ? 'Leave out personal details you don’t want to share.'
                : 'Shorten your question so it fits in the analysis request.'}
        </p>
      </div>
      <fieldset className='min-w-0 space-y-3 rounded-md border border-c-border px-3 pb-3'>
        <legend className='px-1 font-semibold'>
          What {disclosure.provider} receives
        </legend>
        <div className='space-y-2 wrap-anywhere leading-relaxed text-c-text-muted'>
          <p>{disclosure.purpose}</p>
          <ul className='list-disc space-y-1 pl-5'>
            {disclosure.sends.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>{disclosure.excludes}</p>
          <p>{disclosure.processing}</p>
          <p>{disclosure.recovery}</p>
        </div>
        <label className='flex items-start gap-2 border-t border-c-border pt-3 font-medium'>
          <input
            type='checkbox'
            className='mt-0.5 size-4 shrink-0 accent-c-accent'
            checked={consent}
            disabled={!ready || !validQuestion}
            onChange={(event) => setConsent(event.target.checked)}
          />
          <span>
            I agree to send this question and the summarized logs for this habit
            to {disclosure.provider} for this analysis.
          </span>
        </label>
      </fieldset>
      <button
        type='submit'
        disabled={!canSubmit}
        className='rounded-md border border-c-border px-3 py-2 font-semibold text-c-text disabled:opacity-50'
      >
        Analyze habit
      </button>
    </form>
  );
}
