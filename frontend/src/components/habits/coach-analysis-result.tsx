import type { HabitFacts } from '../../../../backend/src/modules/agent/agent.context';
import type { renderAnalysis } from '../../../../backend/src/modules/agent/agent.observations';

type Window = HabitFacts['prior'];

type AnalysisResult = {
  source: 'facts' | 'model';
  observation: string;
  prior?: Window;
  recent?: Window;
  limitation?: string;
  clarification?: string;
};

function isUtcDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function isWindow(window: Window | null | undefined): window is Window {
  return (
    !!window &&
    isUtcDate(window.from) &&
    isUtcDate(window.through) &&
    window.from <= window.through &&
    typeof window.partialHistory === 'boolean' &&
    [
      window.eligibleDays,
      window.loggedDays,
      window.daysByLevel?.A,
      window.daysByLevel?.B,
      window.daysByLevel?.C,
    ].every((count) => Number.isInteger(count) && count >= 0 && count <= 7)
  );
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

  return {
    source: result.source,
    observation,
    prior: isWindow(result.facts?.prior) ? result.facts.prior : undefined,
    recent: isWindow(result.facts?.recent) ? result.facts.recent : undefined,
    limitation:
      typeof result.limitation === 'string' ? result.limitation : undefined,
    clarification:
      typeof result.clarification === 'string'
        ? result.clarification
        : undefined,
  };
}

export function CoachAnalysisResult({ result }: { result: AnalysisResult }) {
  return (
    <div className='space-y-3'>
      <div role='status' className='space-y-1'>
        <p className='text-xs font-semibold text-c-text-muted'>
          {result.source === 'model' ? 'Model-assisted' : 'Facts only'}
        </p>
        <p className='font-semibold'>{result.observation}</p>
      </div>
      <div className='grid gap-2 sm:grid-cols-2'>
        <EvidenceWindow label='Prior window' window={result.prior} />
        <EvidenceWindow label='Recent window' window={result.recent} />
      </div>
      {result.limitation && (
        <p className='text-c-text-muted'>
          <span className='font-semibold'>Evidence limits: </span>
          {result.limitation}
        </p>
      )}
      {result.clarification && (
        <p>
          <span className='font-semibold'>Clarification: </span>
          {result.clarification}
        </p>
      )}
    </div>
  );
}

function EvidenceWindow({ label, window }: { label: string; window?: Window }) {
  return (
    <div className='space-y-1 rounded-md border border-c-border p-3'>
      <h3 className='font-semibold'>{label}</h3>
      {window ? (
        <>
          <p className='text-c-text-muted'>
            <time dateTime={window.from}>{window.from}</time> to{' '}
            <time dateTime={window.through}>{window.through}</time> (UTC)
          </p>
          <p>
            {window.loggedDays} logged{' '}
            {window.loggedDays === 1 ? 'day' : 'days'}
            {' · '}
            {window.eligibleDays} of 7 days eligible
          </p>
          <p className='tabular-nums'>
            Level A: {window.daysByLevel.A} · Level B: {window.daysByLevel.B} ·
            Level C: {window.daysByLevel.C}
          </p>
          {window.partialHistory && (
            <p className='text-c-text-muted'>
              Partial history: this habit did not exist for the full window.
            </p>
          )}
        </>
      ) : (
        <p className='text-c-text-muted'>Evidence details are unavailable.</p>
      )}
    </div>
  );
}
