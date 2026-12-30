import { useState } from 'react';
import type { renderAnalysis } from '../../../../backend/src/modules/agent/agent.observations';

type HabitWindow = ReturnType<typeof renderAnalysis>['facts']['prior'];
type HabitDay = NonNullable<HabitWindow['days']>[number];

type AnalysisResult = {
  summary: string;
  scaleBack?: string;
  evidence?: { prior: HabitWindow; recent: HabitWindow };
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

const dayLevels = {
  A: { mark: 'A', label: 'Logged at level A' },
  B: { mark: 'B', label: 'Logged at level B' },
  C: { mark: 'C', label: 'Logged at level C' },
  unknown: { mark: '?', label: 'Logged, but the level is unknown' },
  unlogged: { mark: '–', label: 'No log recorded' },
  unavailable: { mark: '×', label: 'The habit had not been created yet' },
};

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function readEvidenceWindow(period: HabitWindow): HabitWindow | undefined {
  const { from, through, days, eligibleDays, loggedDays, daysByLevel } = period;
  if (
    !isoDate.test(from) ||
    !isoDate.test(through) ||
    !daysByLevel ||
    ![
      eligibleDays,
      loggedDays,
      daysByLevel.A,
      daysByLevel.B,
      daysByLevel.C,
    ].every((count) => Number.isInteger(count) && count >= 0 && count <= 7)
  )
    return;

  // Only complete seven-day strips explicitly saved within this window.
  const savedDays =
    Array.isArray(days) &&
    days.length === 7 &&
    days[0]?.date === from &&
    days[6]?.date === through &&
    days.every(
      (day, index) =>
        day &&
        isoDate.test(day.date) &&
        Object.hasOwn(dayLevels, day.level) &&
        Date.parse(day.date) === Date.parse(from) + index * 86_400_000,
    );
  return { ...period, days: savedDays ? days : undefined };
}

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
  const priorEvidence = prior && readEvidenceWindow(prior);
  const recentEvidence = recent && readEvidenceWindow(recent);
  const evidence =
    priorEvidence && recentEvidence
      ? { prior: priorEvidence, recent: recentEvidence }
      : undefined;
  return { summary, scaleBack, followUp, evidence };
}

export function CoachAnalysisResult({ result }: { result: AnalysisResult }) {
  return (
    <div className='space-y-3 leading-relaxed'>
      <p role='status' className='text-base font-semibold'>
        {result.summary}
      </p>
      {result.scaleBack && <p>{result.scaleBack}</p>}
      <CoachEvidence evidence={result.evidence} />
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

function CoachEvidence({ evidence }: { evidence: AnalysisResult['evidence'] }) {
  const [selected, setSelected] = useState<HabitDay>();
  const windows = [
    { label: 'Prior window', period: evidence?.prior },
    { label: 'Recent window', period: evidence?.recent },
  ];
  const hasDates = windows.some(({ period }) => period?.days);

  return (
    <details className='rounded-md border border-c-border'>
      <summary className='cursor-pointer rounded-md px-3 py-2 font-medium hover:bg-c-surface-muted focus-visible:outline-c-accent'>
        Show evidence
      </summary>
      <div className='space-y-3 border-t border-c-border p-3'>
        <p className='text-xs text-c-text-muted'>
          This evidence is from the two completed UTC windows used for this
          answer. Dates outside those windows aren’t included.
        </p>
        {!evidence && <p>No window evidence was saved for this answer.</p>}
        {windows.map(({ label, period }) =>
          period ? (
            <div key={label} className='min-w-0 space-y-1'>
              <h3 className='font-medium'>{label}</h3>
              <p className='text-xs tabular-nums text-c-text-muted'>
                <time dateTime={period.from}>{period.from}</time> to{' '}
                <time dateTime={period.through}>{period.through}</time> UTC
              </p>
              <p className='text-xs'>
                {period.eligibleDays === 0
                  ? 'No eligible days. The habit had not been created yet.'
                  : `${period.loggedDays} of ${period.eligibleDays} eligible days logged · A: ${period.daysByLevel.A} · B: ${period.daysByLevel.B} · C: ${period.daysByLevel.C}`}
              </p>
              {period.days ? (
                <fieldset
                  aria-label={`${label} dates`}
                  className='grid min-w-0 max-w-sm grid-cols-7 gap-1 pt-1'
                >
                  {period.days.map((day) => (
                    <button
                      key={day.date}
                      type='button'
                      aria-label={`${day.date} UTC: ${dayLevels[day.level].label}`}
                      aria-pressed={selected?.date === day.date}
                      onClick={() => setSelected(day)}
                      className='flex min-h-11 min-w-0 flex-col items-center justify-center rounded-md border border-c-border px-0.5 text-xs leading-tight hover:bg-c-surface-muted focus-visible:outline-c-accent aria-pressed:border-c-accent aria-pressed:bg-c-surface-muted'
                    >
                      <time
                        dateTime={day.date}
                        className='tabular-nums text-c-text-muted'
                      >
                        {day.date.slice(-2)}
                      </time>
                      <span className='font-semibold'>
                        {dayLevels[day.level].mark}
                      </span>
                    </button>
                  ))}
                </fieldset>
              ) : (
                <p className='text-xs text-c-text-muted'>
                  Day-level evidence wasn’t saved for this window.
                </p>
              )}
            </div>
          ) : null,
        )}
        {hasDates && (
          <>
            <p role='status' className='text-xs font-medium'>
              {selected ? (
                <>
                  <time dateTime={selected.date}>{selected.date}</time> UTC:{' '}
                  {dayLevels[selected.level].label}.
                </>
              ) : (
                'Select a date to see its recorded status.'
              )}
            </p>
            <p className='text-xs text-c-text-muted'>
              ? = logged, level unknown. – = no log recorded; what happened is
              unknown. × = before habit creation.
            </p>
          </>
        )}
      </div>
    </details>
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
