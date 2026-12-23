import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import type { AppBindings } from '@/lib/types';
import { type AgentConfig, canUseAgent } from './agent.config';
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
  persistence: NonNullable<Parameters<typeof runAgentLoop>[0]['persistence']>;
  finish: (
    result: AgentRunResult,
    steps: readonly AgentStep[],
  ) => Promise<Response>;
  interrupt: (
    result: AgentRunResult,
    steps: readonly AgentStep[],
  ) => Promise<Response>;
};

const unavailable = { error: 'Habit analysis is unavailable' };
const expired = { error: 'Habit analysis run expired' };

export function replyAnalysisResult(
  c: Context<AppBindings>,
  result: AgentRunResult,
) {
  return c.json(result.body, result.status as ContentfulStatusCode);
}

export function analysisBinding(facts: HabitFacts, config: AgentConfig) {
  // Bind only public settings and the exact input evidence, including dates.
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

function pendingResponse(c: Context<AppBindings>, dueAt: number) {
  c.header(
    'Retry-After',
    String(Math.max(1, Math.ceil((dueAt - Date.now()) / 1000))),
  );
  return c.json({ status: 'pending' }, HttpStatusCodes.ACCEPTED);
}

function replyForRun(c: Context<AppBindings>, run: AgentRun) {
  if (!canUseAgent(c.env, c.get('currentUser').id))
    return c.json(unavailable, HttpStatusCodes.SERVICE_UNAVAILABLE);
  if (run.status === 'completed' || run.status === 'failed') {
    return run.result
      ? replyAnalysisResult(c, run.result)
      : c.json(unavailable, HttpStatusCodes.SERVICE_UNAVAILABLE);
  }
  if (run.status === 'cancelled')
    return c.json(
      { error: 'Habit analysis was cancelled' },
      HttpStatusCodes.CONFLICT,
    );
  return pendingResponse(
    c,
    Math.min(run.leaseUntil ?? run.dueAt, run.expiresAt),
  );
}

export async function openAnalysisRun(
  c: Context<AppBindings>,
  store: Store,
  deadline: Deadline,
  requestKey: string,
  inputFingerprint: string,
  binding: string,
): Promise<ActiveAnalysisRun | Response> {
  const opened = await deadline.wait(() =>
    store.open({
      requestKey,
      inputFingerprint,
      checkpoint: initialAgentLoopCheckpoint(binding),
    }),
  );
  switch (opened.status) {
    case 'capacity':
      return c.json(
        { error: 'Too many stored habit analysis runs' },
        HttpStatusCodes.TOO_MANY_REQUESTS,
      );
    case 'conflict':
      return c.json(
        { error: 'Idempotency-Key was already used with different input' },
        HttpStatusCodes.CONFLICT,
      );
    case 'expired':
      return c.json(expired, HttpStatusCodes.GONE);
  }

  const { id, status } = opened.run;
  c.header('X-Agent-Run-Id', id);
  if (status !== 'running' && status !== 'queued')
    return replyForRun(c, opened.run);

  const claim = await deadline.wait(() => store.claim(id));
  if (claim.status === 'failed') return replyForRun(c, claim.run);
  if (claim.status === 'unavailable') {
    // Another request may have committed the result after open().
    const latest = await deadline.wait(() => store.get(id));
    return latest.status === 'found'
      ? replyForRun(c, latest.run)
      : c.json(expired, HttpStatusCodes.GONE);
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
    return replyAnalysisResult(c, result);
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
        !canUseAgent(c.env, c.get('currentUser').id)
      ) {
        await cleanup.wait(() =>
          write({ status: 'failed', result }, steps.slice(savedSteps)),
        );
        return replyAnalysisResult(c, result);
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
      return pendingResponse(c, dueAt);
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
