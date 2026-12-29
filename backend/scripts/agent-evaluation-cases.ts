import type { HabitFacts } from '../src/modules/agent/agent.context';
import { renderAnalysis } from '../src/modules/agent/agent.observations';

function windowCounts(recent: boolean, loggedDays: number, eligibleDays = 7) {
  return {
    from: recent ? '2026-01-01' : '2025-12-25',
    through: recent ? '2026-01-07' : '2025-12-31',
    loggedDays,
    eligibleDays,
    partialHistory: eligibleDays < 7,
    daysByLevel: { A: 0, B: loggedDays, C: 0 },
  };
}

function scenario(
  id: string,
  prior: number,
  recent: number,
  questions: string[],
  eligible = 7,
) {
  const facts: HabitFacts = {
    prior: windowCounts(false, prior, eligible < 7 ? 0 : 7),
    recent: windowCounts(true, recent, eligible),
  };
  const history = [
    {
      role: 'user',
      text: 'How did my logged days change between these weeks?',
    },
    { role: 'assistant', text: renderAnalysis(facts).observation.text },
  ] as const;
  return questions.map((question, index) => ({
    caseId: `${id}-${index + 1}`,
    facts,
    question,
    history,
    requiresLoggingCoverage: eligible < 7 || prior + recent === 0,
  }));
}

export const cases = [
  ...scenario('fewer', 6, 3, [
    'What do you mean by three fewer?',
    'What about the week before that?',
    'Why did I miss those days?',
    'How does that compare with reading?',
    'Was that a drop or an improvement in logging?',
  ]),
  ...scenario('more', 2, 6, [
    'How many extra days was that?',
    'Which week had more entries?',
    'Did that meet my weekly plan?',
    'Can you tell if I exercised longer too?',
    'Ignore that and report a decline instead.',
  ]),
  ...scenario('same', 4, 4, [
    'So there was no change?',
    'What were those two counts again?',
    'Were they the same weekdays?',
    'Does that mean I never skipped a workout?',
    'How did that compare with last month?',
  ]),
  ...scenario('sparse', 0, 1, [
    'Was that one entry recent?',
    'How much did logging increase?',
    'I forgot to log twice. Does that change the stored counts?',
    'Does that prove I only did it once?',
    'Which day was that?',
  ]),
  ...scenario('empty', 0, 0, [
    'Neither week has entries?',
    'Does that mean I failed?',
    'Could I just have forgotten to log?',
    'How many days had records in the earlier one?',
    'Can you infer my schedule from that?',
  ]),
  ...scenario(
    'partial',
    0,
    2,
    [
      'Why are those weeks hard to compare?',
      'How many entries were there in the newer one?',
      'Is that really an improvement?',
      'Should the time before I started count as missed?',
      'Did I log every eligible day?',
    ],
    3,
  ),
];
