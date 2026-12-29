import type { HabitFacts } from '../src/modules/agent/agent.context';
import { groundObservation } from '../src/modules/agent/agent.observations';

type Attempt = {
  model:
    | { status: 'output'; output: unknown }
    | { status: 'invalid_output' | 'refusal' | 'timeout' | 'provider_error' };
  usedFallback: boolean;
};

type Trial = {
  caseId: string;
  facts: HabitFacts;
  requiresLoggingCoverage?: boolean;
  attempts: readonly [Attempt | undefined, Attempt | undefined];
};

export function scoreAttempt(
  trial: Omit<Trial, 'attempts'>,
  attempt: Attempt | undefined,
) {
  if (!attempt) return 'missing_attempt';
  if (attempt.model.status !== 'output') return attempt.model.status;

  // The strict schema rules out unsupported claims; grounding also checks
  // that the comparison matches the facts and cites each window once.
  const observation = groundObservation(trial.facts, attempt.model.output);
  if (!observation) return 'grounding_failure';
  if (
    trial.requiresLoggingCoverage &&
    observation.clarification !== 'logging_coverage'
  )
    return 'clarification_failure';
  return 'pass';
}

// Each scheduled trial supplies the same facts and expectations to both
// versions. Repeat a row with the same caseId to schedule another sample.
export function comparePromptVersions(
  versions: readonly [string, string],
  trials: readonly Trial[],
) {
  function scoreVersion(index: 0 | 1) {
    const results = trials.map((trial) => {
      const attempt = trial.attempts[index];
      return {
        caseId: trial.caseId,
        status: scoreAttempt(trial, attempt),
        usedFallback: attempt?.usedFallback ?? null,
      };
    });
    const recorded = results.filter(
      ({ usedFallback }) => usedFallback !== null,
    );
    const passed = results.filter(({ status }) => status === 'pass').length;
    const outputs = trials.filter(
      ({ attempts }) => attempts[index]?.model.status === 'output',
    ).length;
    return {
      version: versions[index],
      rubric: { passed, scheduledTrials: trials.length, rawOutputs: outputs },
      fallback: {
        used: recorded.filter(({ usedFallback }) => usedFallback).length,
        recordedTrials: recorded.length,
      },
      results,
    };
  }

  return [scoreVersion(0), scoreVersion(1)] as const;
}
