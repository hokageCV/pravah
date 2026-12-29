import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderAnalysis } from '../src/modules/agent/agent.observations';
import { cases } from './agent-evaluation-cases';
import type { EvaluationRow } from './agent-live-evaluation';

const { rows, scheduled, judge, reserved, live, model, promptVersion } =
  JSON.parse(readFileSync(0, 'utf8')) as {
    rows: EvaluationRow[];
    scheduled: number;
    judge: { microUsd: number; calls: number; missingUsage: number };
    reserved: number;
    live: boolean;
    model: string;
    promptVersion: string;
  };

// A fixed, blinded sample for later human calibration, one per history type.
if (process.argv.includes('--review')) {
  for (const caseId of [
    'fewer-2',
    'more-1',
    'same-3',
    'sparse-4',
    'empty-3',
    'partial-1',
  ]) {
    const sample = cases.find((item) => item.caseId === caseId);
    const row = rows.find(
      (item) => item.caseId === caseId && item.history && item.repeat === 1,
    );
    if (!sample || !row) continue;
    const answer = renderAnalysis(sample.facts, row.clarification);
    console.log(
      [
        caseId,
        ...sample.history.map((message) => message.text),
        sample.question,
        JSON.stringify(answer.facts),
        answer.observation.text,
        answer.limitation,
        answer.clarification,
        'Relevant / clear / useful (yes or no): ___ / ___ / ___\n',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }
  process.exit(0);
}

function summarize(group: EvaluationRow[]) {
  const times = group.map((r) => r.ms).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  const ratings = group.flatMap((r) => (r.rating ? [r.rating] : []));
  return {
    trials: group.length,
    passed: group.filter((r) => r.status === 'pass').length,
    fallback: group.filter((r) => r.fallback).length,
    incompleteHistory: group.filter((r) => r.contextIncluded === false).length,
    rated: ratings.length,
    relevant: ratings.filter((r) => r.relevant).length,
    clear: ratings.filter((r) => r.clear).length,
    useful: ratings.filter((r) => r.useful).length,
    medianMs: times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1],
    calls: group.reduce((n, r) => n + r.calls, 0),
    retries: group.reduce((n, r) => n + r.retries, 0),
    missingUsage: group.reduce((n, r) => n + r.missingUsage, 0),
    microUsd: group.reduce((n, r) => n + r.microUsd, 0),
  };
}

const baseline = rows.filter((r) => !r.history);
const history = rows.filter((r) => r.history);
const sameAnswer = [];
const regressions = [];
const improvements = [];
for (const a of baseline) {
  const b = history.find((r) => r.caseId === a.caseId && r.repeat === a.repeat);
  assert(b);
  const id = `${a.caseId}/${a.repeat}`;
  if (a.status === 'pass' && b.status !== 'pass') regressions.push(id);
  if (a.status !== 'pass' && b.status === 'pass') improvements.push(id);
  // Facts and comparison text are fixed per case. Only the rendered
  // clarification can vary, even when one model response fell back.
  if (a.clarification === b.clarification && a.rating && b.rating)
    sameAnswer.push(a.rating.useful === b.rating.useful);
}
console.log({
  live,
  model,
  promptVersion,
  scheduled,
  reserved,
  judge,
  totalMicroUsd: judge.microUsd + summarize(rows).microUsd,
  identicalRatedPairs: sameAnswer.length,
  usefulnessDisagreements: sameAnswer.filter((equal) => !equal).length,
  regressions,
  improvements,
});
console.table({ baseline: summarize(baseline), history: summarize(history) });
for (const group of [baseline, history]) {
  console.log(group === baseline ? 'baseline' : 'history');
  const counts: Record<string, number> = {};
  for (const row of group) {
    for (const key of [row.status, ...row.tools])
      counts[key] = (counts[key] ?? 0) + 1;
  }
  console.log(counts);
  console.table(
    Object.entries(Object.groupBy(group, (r) => r.caseId.split('-')[0])).map(
      ([category, items]) => ({ category, ...summarize(items ?? []) }),
    ),
  );
}
