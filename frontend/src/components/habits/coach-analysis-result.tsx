import { useState } from 'react';
import type { renderAnalysis } from '../../../../backend/src/modules/agent/agent.observations';

type AnalysisResult = {
  summary: string;
  scaleBack?: string;
  followUp?:
    | { kind: 'logging_coverage' }
    | { kind: 'planned_days'; loggedDays: number };
};

// Saved runs and older Workers only return the question text.
const legacyClarifications = new Map([
  [
    'Were there days you did this habit but did not log it?',
    'logging_coverage',
  ],
  ['How many days per week did you plan to do this habit?', 'planned_days'],
]);

function dayCount(count: number): string {
  return `${count} ${count === 1 ? 'day' : 'days'}`;
}

export function readCoachResult(
  value: unknown,
  responseOk: boolean,
): AnalysisResult | null {
  const result = value as
    | (Partial<ReturnType<typeof renderAnalysis>> & { source?: unknown })
    | null;
  const observation = result?.observation?.text;
  if (
    !result ||
    (result.source !== 'facts' && !(responseOk && result.source === 'model')) ||
    typeof observation !== 'string' ||
    !observation.trim()
  )
    return null;

  const { prior, recent } = result.facts ?? {};
  const clarification =
    result.clarificationCode ??
    legacyClarifications.get(result.clarification ?? '');
  let followUp: AnalysisResult['followUp'] =
    clarification === 'logging_coverage' ? { kind: clarification } : undefined;
  let summary = observation;
  if (
    prior &&
    recent &&
    [prior, recent].every(
      ({ loggedDays, partialHistory }) =>
        typeof partialHistory === 'boolean' &&
        Number.isInteger(loggedDays) &&
        loggedDays >= 0 &&
        loggedDays <= 7,
    )
  ) {
    if (prior.partialHistory || recent.partialHistory) {
      summary = 'This habit is too new to compare two full weeks.';
    } else if (prior.loggedDays === 0 && recent.loggedDays === 0) {
      summary = 'No days logged in the last two weeks.';
    } else if (prior.loggedDays === recent.loggedDays) {
      summary = `You logged this habit on ${dayCount(recent.loggedDays)} in each of the last two weeks.`;
    } else {
      summary = `You logged this habit on ${dayCount(recent.loggedDays)} in the last week, compared with ${dayCount(prior.loggedDays)} the week before.`;
    }
    if (
      clarification === 'planned_days' &&
      !prior.partialHistory &&
      !recent.partialHistory
    )
      followUp = { kind: clarification, loggedDays: recent.loggedDays };
  }

  const scaleBack =
    typeof result.scaleBack === 'string' ? result.scaleBack : undefined;
  return { summary, scaleBack, followUp };
}

export function CoachAnalysisResult({ result }: { result: AnalysisResult }) {
  return (
    <div className='space-y-3 leading-relaxed'>
      <p role='status' className='text-base font-semibold'>
        {result.summary}
      </p>
      {result.scaleBack && <p>{result.scaleBack}</p>}
      {result.followUp && (
        <div className='border-t border-c-border pt-3'>
          {result.followUp.kind === 'logging_coverage' ? (
            <LoggingFollowUp />
          ) : (
            <PlanFollowUp loggedDays={result.followUp.loggedDays} />
          )}
        </div>
      )}
    </div>
  );
}

const loggingReplies = [
  ['Yes', 'Your logs undercount how often you did this habit.'],
  ['No', 'Your logs reflect how often you did this habit.'],
  ['Not sure', 'Treat the totals as logged days only.'],
] as const;

function LoggingFollowUp() {
  const [answer, setAnswer] = useState<(typeof loggingReplies)[number]>();

  return (
    <fieldset className='min-w-0'>
      <legend className='mb-2 font-medium'>
        Were there days you did this habit but did not log it?
      </legend>
      <div className='flex flex-wrap gap-2'>
        {loggingReplies.map((reply) => (
          <button
            key={reply[0]}
            type='button'
            aria-pressed={answer === reply}
            className='min-h-11 rounded-md border border-c-border px-3 font-medium hover:bg-c-surface-muted focus-visible:outline-c-accent aria-pressed:border-c-accent'
            onClick={() => setAnswer(reply)}
          >
            {reply[0]}
          </button>
        ))}
      </div>
      <div role='status'>
        {answer && <p className='mt-2 text-c-text-muted'>{answer[1]}</p>}
      </div>
    </fieldset>
  );
}

function PlanFollowUp({ loggedDays }: { loggedDays: number }) {
  const [plannedDays, setPlannedDays] = useState('');
  const difference = loggedDays - Number(plannedDays);

  return (
    <>
      <label className='block font-medium'>
        How many days did you plan to do this habit last week?
        <select
          className='mt-2 block min-h-11 rounded-md border border-c-border bg-c-background px-3 text-c-text focus-visible:outline-c-accent'
          value={plannedDays}
          onChange={(event) => setPlannedDays(event.target.value)}
        >
          <option value=''>Choose days</option>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((days) => (
            <option key={days} value={days}>
              {dayCount(days)}
            </option>
          ))}
        </select>
      </label>
      <div role='status'>
        {plannedDays !== '' && (
          <p className='mt-2 text-c-text-muted'>
            {difference === 0
              ? 'You logged as many days as you planned last week.'
              : `Last week, you logged ${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'} ${Math.abs(difference) === 1 ? 'day' : 'days'} than planned.`}
          </p>
        )}
      </div>
    </>
  );
}
