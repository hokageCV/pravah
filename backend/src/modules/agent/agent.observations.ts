import { z } from 'zod';
import type { HabitFacts } from './agent.context';

const observationCode = z.enum([
  'fewer',
  'more',
  'same',
  'no_logs',
  'partial_history',
]);
const evidenceRef = z.enum(['prior', 'recent']);
export const clarificationCode = z.enum(['logging_coverage', 'planned_days']);

export const observationSchema = z.strictObject({
  observation: observationCode,
  evidence: z.array(evidenceRef).length(2),
  clarification: clarificationCode.nullable(),
});

function observationFor(facts: HabitFacts): z.infer<typeof observationCode> {
  const { prior, recent } = facts;
  if (prior.partialHistory || recent.partialHistory) return 'partial_history';
  if (prior.loggedDays + recent.loggedDays === 0) return 'no_logs';
  if (recent.loggedDays < prior.loggedDays) return 'fewer';
  if (recent.loggedDays > prior.loggedDays) return 'more';
  return 'same';
}

export function groundObservation(facts: HabitFacts, output: unknown) {
  const result = observationSchema.safeParse(output);
  if (!result.success) return null;
  const { observation, evidence, clarification } = result.data;
  if (
    observation !== observationFor(facts) ||
    new Set(evidence).size !== 2 ||
    (clarification === 'planned_days' &&
      (observation === 'partial_history' || observation === 'no_logs'))
  )
    return null;
  return result.data;
}

export function renderAnalysis(
  facts: HabitFacts,
  clarification?: z.infer<typeof clarificationCode> | null,
) {
  const { prior, recent } = facts;
  const difference = recent.loggedDays - prior.loggedDays;
  const dayLabel = Math.abs(difference) === 1 ? 'day' : 'days';
  const code = observationFor(facts);
  const comparisons = {
    fewer: `${Math.abs(difference)} fewer logged ${dayLabel} in the recent window (${recent.loggedDays} vs. ${prior.loggedDays}).`,
    more: `${difference} more logged ${dayLabel} in the recent window (${recent.loggedDays} vs. ${prior.loggedDays}).`,
    same: `Both windows have the same number of logged days (${recent.loggedDays} each).`,
    no_logs: 'There are no logged days in either window.',
    partial_history: `The recent window has ${recent.loggedDays} logged days and the prior window has ${prior.loggedDays}. At least one window has partial history since habit creation, so the windows are not directly comparable.`,
  };
  const questions = {
    logging_coverage: 'Were there days you did this habit but did not log it?',
    planned_days: 'How many days per week did you plan to do this habit?',
  };
  const sparse =
    code === 'partial_history' || prior.loggedDays + recent.loggedDays <= 1;
  const followUp = clarification ?? (sparse ? 'logging_coverage' : null);

  return {
    facts,
    observation: {
      code,
      text: comparisons[code],
      evidence: ['prior', 'recent'] as const,
    },
    limitation:
      'These are recorded dates and levels. They do not establish what happened on unlogged days, the quantities completed, or why the counts changed.',
    clarification: followUp ? questions[followUp] : null,
    clarificationCode: followUp,
  };
}
