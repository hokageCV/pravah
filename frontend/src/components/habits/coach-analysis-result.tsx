import type { renderAnalysis } from '../../../../backend/src/modules/agent/agent.observations';

type AnalysisResult = {
  summary: string;
  clarification?: string;
};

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
  }

  return {
    summary,
    clarification:
      typeof result.clarification === 'string'
        ? result.clarification
        : undefined,
  };
}

export function CoachAnalysisResult({ result }: { result: AnalysisResult }) {
  return (
    <div role='status' className='space-y-1.5 leading-relaxed'>
      <p className='text-base font-semibold'>{result.summary}</p>
      {result.clarification && (
        <p className='text-c-text-muted'>{result.clarification}</p>
      )}
    </div>
  );
}
