import { type HabitFacts, modelFacts } from './agent.context';
import type { runDeadline } from './agent.deadline';
import { agentFingerprint } from './agent.fingerprint';
import {
  checkedToolResult,
  decodeAgentLoopCheckpoint,
  encodeAgentLoopCheckpoint,
  initialAgentLoopCheckpoint,
  type LoopToolResult,
  restoreLoopCall,
  safeLoopCall,
} from './agent.loop-checkpoint';
import {
  type AgentModel,
  providerStatusSchema,
  providerCodeSchema,
} from './agent.model';
import {
  type AgentToolCall,
  type AgentToolHistory,
  type AgentToolRecord,
  type buildModelContext,
  type ModelContext,
  validAgentToolBatch,
} from './agent.model-context';
import type { AgentRunCheckpoint } from './agent.run-store';
import {
  type AgentStep,
  recordStep,
  recordTool,
  safeUsage,
} from './agent.steps';
import type { dispatchAgentTool } from './agent.tools';

type StepResult =
  | Awaited<ReturnType<AgentModel>>
  | { status: 'limited' | 'admission_unavailable' | 'disabled'; usage?: never };

export async function runAgentLoop({
  initial,
  steps,
  facts,
  deadline,
  callModel,
  readTool,
  buildStep,
  persistence,
}: {
  initial: ModelContext;
  steps: AgentStep[];
  facts: HabitFacts;
  deadline: ReturnType<typeof runDeadline>;
  callModel: (step: ModelContext) => Promise<StepResult>;
  readTool: (call: AgentToolCall) => ReturnType<typeof dispatchAgentTool>;
  buildStep: (
    history: AgentToolHistory,
    finalize: boolean,
  ) => ReturnType<typeof buildModelContext>;
  persistence?: {
    checkpoint: AgentRunCheckpoint;
    // Reject on a lost lease or failed write. Only new steps are supplied.
    save: (
      checkpoint: AgentRunCheckpoint,
      steps: readonly AgentStep[],
    ) => Promise<void>;
    now?: () => number;
  };
}) {
  const checkpoint = persistence
    ? decodeAgentLoopCheckpoint(persistence.checkpoint)
    : initialAgentLoopCheckpoint();
  const { state, remaining } = checkpoint;
  const now = persistence?.now ?? Date.now;
  let savedSteps = steps.length;
  let step: ModelContext | undefined;
  let retryFailure: StepResult | undefined;

  async function save() {
    if (!persistence) return;
    const end = steps.length;
    await deadline.wait(() =>
      persistence.save(
        encodeAgentLoopCheckpoint(checkpoint),
        steps.slice(savedSteps, end),
      ),
    );
    savedSteps = end;
  }

  const expectedSummary = JSON.stringify(modelFacts(facts));
  const changed = (result: LoopToolResult) =>
    ('habits' in result && result.habits.length === 0) ||
    ('summary' in result && JSON.stringify(result.summary) !== expectedSummary);

  while (true) {
    const batch = state.batches.at(-1);
    if (state.batches.some(({ results }) => results.some(changed))) {
      return { status: 'habit_changed' } as const;
    }

    if (batch && batch.results.length < batch.calls.length) {
      if (deadline.expired()) return { status: 'timeout' } as const;
      const toolStart = performance.now();
      const next = batch.calls[batch.results.length];
      const duplicate =
        next.valid &&
        state.batches.some(({ calls, results }) =>
          calls
            .slice(0, results.length)
            .some((call) => call.valid && call.name === next.name),
        );
      let read: LoopToolResult;
      try {
        if (!next.valid) {
          read = {
            error:
              next.name === 'rejected_tool'
                ? 'unknown_tool'
                : 'invalid_arguments',
          };
        } else if (duplicate) {
          read = { error: 'duplicate_request' };
        } else {
          read = checkedToolResult(
            await deadline.wait(() => readTool(restoreLoopCall(next))),
          );
        }
      } catch (error) {
        recordTool(steps, toolStart, next.name, 'failed');
        throw error;
      }
      const habitChanged = changed(read);
      recordTool(
        steps,
        toolStart,
        next.name,
        habitChanged || ('error' in read && read.error === 'tool_failed')
          ? 'failed'
          : 'error' in read
            ? 'rejected'
            : 'allowed',
      );
      if (habitChanged) return { status: 'habit_changed' } as const;
      batch.results.push(read);
      remaining.toolCalls--;
      if (batch.calls.length === batch.results.length) {
        const attempted = new Set(
          state.batches.flatMap(({ calls }) =>
            calls.filter(({ valid }) => valid).map(({ name }) => name),
          ),
        );
        const progressed = batch.results.some((result) => !('error' in result));
        const hasSummary = batch.results.some((result) => 'summary' in result);
        state.mode =
          !progressed ||
          hasSummary ||
          (attempted.has('list_my_habits') &&
            attempted.has('get_habit_summary')) ||
          remaining.toolCalls === 0 ||
          remaining.modelCalls === 1
            ? 'final'
            : 'tools';
      }
      await save();
      continue;
    }

    if (remaining.modelCalls === 0) return { status: 'model_limit' } as const;
    if (state.retryAt !== null) {
      const pauseStart = performance.now();
      const ready = await deadline.pause(Math.max(0, state.retryAt - now()));
      recordStep(steps, pauseStart, {
        type: 'retry',
        outcome: ready ? 'ready' : 'stopped',
      });
      if (!ready)
        return deadline.expired()
          ? ({ status: 'timeout' } as const)
          : (retryFailure ?? ({ status: 'provider_error' } as const));
      state.retryAt = null;
      retryFailure = undefined;
      await save();
    }

    if (!step) {
      // A crash can leave just one attempt even if the saved mode had tools.
      const finalize = state.mode === 'final' || remaining.modelCalls === 1;
      if (state.mode === 'initial' && (!finalize || !initial.content.tools)) {
        step = initial;
      } else {
        const history = state.batches.map(({ calls, results }) =>
          results.map(
            (result, index): AgentToolRecord => ({
              call: restoreLoopCall(calls[index]),
              result,
            }),
          ),
        );
        let next = await deadline.wait(() => buildStep(history, finalize));
        if (next.status === 'overflow' && !finalize)
          next = await deadline.wait(() => buildStep(history, true));
        if (next.status === 'overflow')
          return { status: 'context_overflow' } as const;
        step = next;
        if (!step.content.tools) state.mode = 'final';
      }
    }

    remaining.modelCalls--;
    await save();
    const started = performance.now();
    const result = await callModel(step);
    const providerStatus =
      result.status === 'provider_error'
        ? providerStatusSchema.safeParse(result.providerStatus).data
        : undefined;
    const providerCode =
      result.status === 'provider_error'
        ? providerCodeSchema.safeParse(result.providerCode).data
        : undefined;
    recordStep(steps, started, {
      type: step.content.tools ? 'model' : 'final',
      outcome: result.status,
      ...safeUsage(result.usage),
      ...(providerStatus === undefined ? {} : { providerStatus }),
      ...(providerCode === undefined ? {} : { providerCode }),
    });
    if (
      result.status === 'provider_error' &&
      result.retryInMs !== undefined &&
      !state.retried &&
      remaining.modelCalls > 0 &&
      // Keep the last attempt available for a tools-disabled answer.
      (!step.content.tools || remaining.modelCalls > 1)
    ) {
      retryFailure = result;
      state.retried = true;
      state.retryAt = Math.min(
        Number.MAX_SAFE_INTEGER,
        now() + result.retryInMs,
      );
      await save();
      continue;
    }
    if (
      result.status !== 'output' &&
      result.status !== 'tool_call' &&
      result.status !== 'tool_calls'
    )
      return result;
    if (
      (result.usage?.inputTokens ?? 0) > step.budget.inputReserve ||
      (result.usage?.outputTokens ?? 0) > step.content.maxOutputTokens
    )
      return { status: 'usage_overflow' } as const;
    if (result.status === 'output') return result;
    if (!step.content.tools || remaining.modelCalls === 0)
      return { status: 'invalid_output' } as const;

    const calls = result.status === 'tool_call' ? [result.call] : result.calls;
    if (!validAgentToolBatch(calls))
      return { status: 'invalid_output' } as const;
    // Keep stable correlation without storing the provider's arbitrary ID text.
    const safeCalls = await Promise.all(
      calls.map(async (call) =>
        safeLoopCall(
          call,
          persistence ? await agentFingerprint(call.id) : call.id,
        ),
      ),
    );
    const seenIds = new Set(
      state.batches.flatMap(({ calls }) => calls.map(({ id }) => id)),
    );
    if (safeCalls.some(({ id }) => seenIds.has(id)))
      return { status: 'invalid_output' } as const;
    // Keep a batch whole. If it cannot fit, finalize with the prior history.
    if (safeCalls.length <= remaining.toolCalls) {
      state.batches.push({ calls: safeCalls, results: [] });
    } else {
      state.mode = 'final';
    }
    step = undefined;
    await save();
  }
}
