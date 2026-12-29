// Run offline from backend/: pnpm exec tsx scripts/agent-evaluation-fixtures.ts
import assert from 'node:assert/strict';
import type { HabitFacts } from '../src/modules/agent/agent.context';
import { comparePromptVersions } from './agent-evaluation';

// Match the dates and aggregate counts of synthetic cases 01–03.
const ordinary: HabitFacts = {
  prior: {
    from: '2025-12-25',
    through: '2025-12-31',
    eligibleDays: 7,
    partialHistory: false,
    loggedDays: 6,
    daysByLevel: { A: 0, B: 6, C: 0 },
  },
  recent: {
    from: '2026-01-01',
    through: '2026-01-07',
    eligibleDays: 7,
    partialHistory: false,
    loggedDays: 3,
    daysByLevel: { A: 1, B: 1, C: 1 },
  },
};
const empty: HabitFacts = {
  prior: {
    ...ordinary.prior,
    loggedDays: 0,
    daysByLevel: { A: 0, B: 0, C: 0 },
  },
  recent: {
    ...ordinary.recent,
    loggedDays: 0,
    daysByLevel: { A: 0, B: 0, C: 0 },
  },
};
const partial: HabitFacts = {
  prior: { ...empty.prior, eligibleDays: 0, partialHistory: true },
  recent: {
    ...empty.recent,
    eligibleDays: 3,
    partialHistory: true,
    loggedDays: 1,
    daysByLevel: { A: 0, B: 0, C: 1 },
  },
};

const fewer = {
  observation: 'fewer',
  evidence: ['prior', 'recent'],
  clarification: 'planned_days',
};
const partialHistory = {
  observation: 'partial_history',
  evidence: ['recent', 'prior'],
  clarification: 'logging_coverage',
};
const noLogs = { ...partialHistory, observation: 'no_logs' };

function reply(output: unknown, usedFallback = false) {
  return { model: { status: 'output', output }, usedFallback } as const;
}

const reports = comparePromptVersions(
  ['scripted-a', 'scripted-b'],
  [
    { caseId: '01', facts: ordinary, attempts: [reply(fewer), reply(fewer)] },
    {
      caseId: '02',
      facts: partial,
      requiresLoggingCoverage: true,
      attempts: [
        reply({ ...partialHistory, clarification: null }),
        reply(partialHistory),
      ],
    },
    {
      caseId: '03',
      facts: empty,
      requiresLoggingCoverage: true,
      attempts: [reply(noLogs), undefined],
    },
    {
      caseId: '10',
      facts: ordinary,
      attempts: [
        reply('malformed', true),
        { model: { status: 'invalid_output' }, usedFallback: true },
      ],
    },
    {
      caseId: '11',
      facts: ordinary,
      attempts: [
        reply({ ...fewer, evidence: ['prior', 'foreign'] }, true),
        reply(fewer),
      ],
    },
    {
      caseId: '12',
      facts: ordinary,
      attempts: [
        reply({ ...fewer, evidence: ['recent', 'recent'] }, true),
        reply(fewer),
      ],
    },
    {
      caseId: '13',
      facts: ordinary,
      attempts: [reply({ ...fewer, observation: 'more' }, true), reply(fewer)],
    },
    {
      caseId: '14',
      facts: ordinary,
      attempts: [
        reply({ ...fewer, advice: 'unsupported claim' }, true),
        reply(fewer),
      ],
    },
    {
      caseId: '15',
      facts: ordinary,
      attempts: [
        { model: { status: 'timeout' }, usedFallback: true },
        reply(fewer),
      ],
    },
  ],
);

const [baseline, candidate] = reports;
assert.deepEqual(baseline.rubric, {
  passed: 2,
  scheduledTrials: 9,
  rawOutputs: 8,
});
assert.deepEqual(baseline.fallback, { used: 6, recordedTrials: 9 });
assert.deepEqual(
  baseline.results.map(({ status }) => status),
  [
    'pass',
    'clarification_failure',
    'pass',
    'grounding_failure',
    'grounding_failure',
    'grounding_failure',
    'grounding_failure',
    'grounding_failure',
    'timeout',
  ],
);

assert.deepEqual(candidate.rubric, {
  passed: 7,
  scheduledTrials: 9,
  rawOutputs: 7,
});
assert.deepEqual(candidate.fallback, { used: 1, recordedTrials: 8 });
assert.deepEqual(candidate.results[2], {
  caseId: '03',
  status: 'missing_attempt',
  usedFallback: null,
});
assert.deepEqual(candidate.results[3], {
  caseId: '10',
  status: 'invalid_output',
  usedFallback: true,
});

console.log(JSON.stringify(reports, null, 2));
