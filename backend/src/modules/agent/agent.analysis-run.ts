import type { SQL } from 'drizzle-orm';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import type { AgentConfig } from './agent.config';
import type { HabitFacts } from './agent.context';
import { runDeadline } from './agent.deadline';
import { agentFingerprint } from './agent.fingerprint';
import type { runAgentLoop } from './agent.loop';
import {
  decodeAgentLoopCheckpoint,
  initialAgentLoopCheckpoint,
} from './agent.loop-checkpoint';
import { promptVersion } from './agent.model-context';
import {
  type AgentRun,
  type AgentRunResult,
  type createAgentRunStore,
  maxAgentRunAttempts,
} from './agent.run-store';
import type { AgentStep } from './agent.steps';

type Store = ReturnType<typeof createAgentRunStore>;
type Progress = Parameters<Store['commit']>[1];
type Deadline = ReturnType<typeof runDeadline>;

export type ActiveAnalysisRun = {
  kind: 'active';
  persistence: NonNullable<Parameters<typeof runAgentLoop>[0]['persistence']>;
  finish: (
    result: AgentRunResult,
    steps: readonly AgentStep[],
  ) => Promise<AnalysisRunOutcome>;
  interrupt: (
    result: AgentRunResult,
    steps: readonly AgentStep[],
  ) => Promise<AnalysisRunOutcome>;
};

export type AnalysisRunOutcome =
  ({ kind: 'result' } & AgentRunResult) | { kind: 'pending'; dueAt: number };

const unavailable = { error: 'Habit analysis is unavailable' };
const expired = { error: 'Habit analysis run expired' };

export function analysisResult(
  status: AgentRunResult['status'],
  body: AgentRunResult['body'],
): AnalysisRunOutcome {
  return { kind: 'result', status, body };
}

export function analysisBinding(facts: HabitFacts, config: AgentConfig) {
  // Bind public settings and the exact evidence, including each day's level.
  // Credentials stay out of the digest; the current admission limits still apply.
  return agentFingerprint(
    JSON.stringify([
      facts,
      promptVersion,
      config.AGENT_MODEL,
      config.AGENT_MAX_OUTPUT_TOKENS,
      config.AGENT_TIMEOUT_MS,
      config.AGENT_USER_DAILY_CALLS,
      config.dailyBudgetMicroUsd,
      config.inputMicroUsdPerMillion,
      config.outputMicroUsdPerMillion,
    ]),
  );
}

function outcomeForRun(
  run: AgentRun,
  canUse: () => boolean,
): AnalysisRunOutcome {
  if (!canUse())
    return analysisResult(HttpStatusCodes.SERVICE_UNAVAILABLE, unavailable);
  if (run.status === 'completed' || run.status === 'failed') {
    return run.result
      ? analysisResult(run.result.status, run.result.body)
      : analysisResult(HttpStatusCodes.SERVICE_UNAVAILABLE, unavailable);
  }
  if (run.status === 'cancelled')
    return analysisResult(HttpStatusCodes.CONFLICT, {
      error: 'Habit analysis was cancelled',
    });
  return {
    kind: 'pending',
    dueAt: Math.min(run.leaseUntil ?? run.dueAt, run.expiresAt),
  };
}

export async function openAnalysisRun({
  store,
  deadline,
  requestKey,
  inputFingerprint,
  binding,
  canUse,
  onRun,
  createGuard,
}: {
  store: Store;
  deadline: Deadline;
  requestKey: string;
  inputFingerprint: string;
  binding: string;
  canUse: () => boolean;
  onRun?: (id: string) => void;
  createGuard?: SQL;
}): Promise<ActiveAnalysisRun | AnalysisRunOutcome> {
  const opened = await deadline.wait(() =>
    store.open({
      requestKey,
      inputFingerprint,
      checkpoint: initialAgentLoopCheckpoint(binding),
      createGuard,
    }),
  );
  switch (opened.status) {
    case 'capacity':
      return analysisResult(HttpStatusCodes.TOO_MANY_REQUESTS, {
        error: 'Too many stored habit analysis runs',
      });
    case 'conflict':
      return analysisResult(HttpStatusCodes.CONFLICT, {
        error: 'Idempotency-Key was already used with different input',
      });
    case 'expired':
      return analysisResult(HttpStatusCodes.GONE, expired);
  }

  const { id, status } = opened.run;
  // Expose the run ID even when claiming or finalizing it fails.
  onRun?.(id);
  if (status !== 'running' && status !== 'queued')
    return outcomeForRun(opened.run, canUse);

  const claim = await deadline.wait(() => store.claim(id));
  if (claim.status === 'failed') return outcomeForRun(claim.run, canUse);
  if (claim.status === 'unavailable') {
    // Another request may have committed the result after open().
    const latest = await deadline.wait(() => store.get(id));
    return latest.status === 'found'
      ? outcomeForRun(latest.run, canUse)
      : analysisResult(HttpStatusCodes.GONE, expired);
  }

  let lease = claim.run;
  let savedSteps = 0;
  let writeUnconfirmed = false;

  async function write(progress: Progress, steps: readonly AgentStep[] = []) {
    writeUnconfirmed = true;
    const next = await store.commit(lease, progress, steps);
    if (!next) throw new Error('Habit analysis lease lost');
    lease = next;
    writeUnconfirmed = false;
  }

  async function finish(result: AgentRunResult, steps: readonly AgentStep[]) {
    await deadline.wait(() =>
      write(
        { status: result.status < 400 ? 'completed' : 'failed', result },
        steps.slice(savedSteps),
      ),
    );
    return analysisResult(result.status, result.body);
  }

  const { checkpoint } = lease;
  const decoded = validCheckpoint(checkpoint);
  if (!checkpoint || !decoded || decoded.state.binding !== binding)
    return finish(
      {
        status: HttpStatusCodes.CONFLICT,
        body: {
          error:
            'Habit analysis context changed or is incompatible; use a new key',
        },
      },
      [],
    );

  return {
    kind: 'active',
    finish,
    persistence: {
      checkpoint,
      async save(checkpoint, steps) {
        await write({ status: 'running', checkpoint }, steps);
        savedSteps += steps.length;
      },
    },
    async interrupt(result, steps) {
      // A timed-out checkpoint write may still settle. Never queue an older
      // snapshot in that case; leave recovery to lease expiry.
      if (writeUnconfirmed || lease.status !== 'running' || !lease.checkpoint)
        throw new Error('Habit analysis cannot release the lease');
      const durable = decodeAgentLoopCheckpoint(lease.checkpoint);
      const cleanup = runDeadline(new AbortController().signal, 1000);
      if (
        durable.remaining.modelCalls === 0 ||
        lease.attempts >= maxAgentRunAttempts ||
        !canUse()
      ) {
        await cleanup.wait(() =>
          write({ status: 'failed', result }, steps.slice(savedSteps)),
        );
        return analysisResult(result.status, result.body);
      }
      const dueAt = Math.min(
        lease.expiresAt,
        Math.max(Date.now() + 1000, durable.state.retryAt ?? 0),
      );
      await cleanup.wait(() =>
        write(
          { status: 'queued', checkpoint: durable, dueAt },
          steps.slice(savedSteps),
        ),
      );
      return { kind: 'pending', dueAt };
    },
  };
}

function validCheckpoint(checkpoint: AgentRun['checkpoint']) {
  if (!checkpoint) return null;
  try {
    return decodeAgentLoopCheckpoint(checkpoint);
  } catch {
    return null;
  }
}
