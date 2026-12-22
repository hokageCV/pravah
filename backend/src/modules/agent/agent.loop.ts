import { type HabitFacts, modelFacts } from './agent.context';
import type { runDeadline } from './agent.deadline';
import type { AgentModel } from './agent.model';
import {
  type AgentToolCall,
  type AgentToolHistory,
  type AgentToolRecord,
  type buildModelContext,
  type ModelContext,
  maxToolCallsPerRun,
  validAgentToolBatch,
  validAgentToolCall,
} from './agent.model-context';
import {
  type AgentStep,
  recordStep,
  recordTool,
  safeUsage,
} from './agent.steps';
import type { dispatchAgentTool } from './agent.tools';

const maxModelAttempts = 4;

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
}) {
  let step = initial;
  const history: AgentToolRecord[][] = [];
  const seenIds = new Set<string>();
  const seenRequests = new Set<string>();
  const attemptedTools = new Set<string>();
  let retried = false;

  for (let attempt = 1; attempt <= maxModelAttempts; attempt++) {
    const started = performance.now();
    const result = await callModel(step);
    recordStep(steps, started, {
      type: step.content.tools ? 'model' : 'final',
      outcome: result.status,
      ...safeUsage(result.usage),
    });
    if (
      result.status === 'provider_error' &&
      result.retryInMs !== undefined &&
      !retried &&
      attempt < maxModelAttempts &&
      // Keep the last attempt available for a tools-disabled answer.
      (!step.content.tools || attempt + 1 < maxModelAttempts)
    ) {
      const pauseStart = performance.now();
      const ready = await deadline.pause(result.retryInMs);
      recordStep(steps, pauseStart, {
        type: 'retry',
        outcome: ready ? 'ready' : 'stopped',
      });
      if (ready) {
        retried = true;
        continue;
      }
      if (deadline.expired()) return { status: 'timeout' } as const;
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
    if (!step.content.tools || attempt === maxModelAttempts)
      return { status: 'invalid_output' } as const;

    const calls = result.status === 'tool_call' ? [result.call] : result.calls;
    if (!validAgentToolBatch(calls) || calls.some(({ id }) => seenIds.has(id)))
      return { status: 'invalid_output' } as const;

    let progressed = false;
    let hasSummary = false;
    // Keep a batch whole. If it cannot fit, finalize with the prior history.
    if (seenIds.size + calls.length <= maxToolCallsPerRun) {
      const batch: AgentToolRecord[] = [];
      for (const call of calls) {
        if (deadline.expired()) return { status: 'timeout' } as const;
        const toolStart = performance.now();
        seenIds.add(call.id);
        if (validAgentToolCall(call)) {
          const key = `${call.name}:${JSON.stringify(call.input)}`;
          if (seenRequests.has(key)) {
            recordTool(steps, toolStart, call.name, 'rejected');
            batch.push({ call, result: { error: 'duplicate_request' } });
            continue;
          }
          seenRequests.add(key);
          attemptedTools.add(call.name);
        }
        let read: Awaited<ReturnType<typeof readTool>>;
        try {
          read = await deadline.wait(() => readTool(call));
        } catch (error) {
          recordTool(steps, toolStart, call.name, 'failed');
          throw error;
        }
        // A concurrent edit must not mix two versions of the evidence.
        if (
          read.habits?.length === 0 ||
          (read.summary &&
            JSON.stringify(read.summary) !== JSON.stringify(modelFacts(facts)))
        ) {
          recordTool(steps, toolStart, call.name, 'failed');
          return { status: 'habit_changed' } as const;
        }
        recordTool(
          steps,
          toolStart,
          call.name,
          !read.error
            ? 'allowed'
            : read.error === 'tool_failed'
              ? 'failed'
              : 'rejected',
        );
        if (!read.error) progressed = true;
        if (read.summary) hasSummary = true;
        batch.push({ call, result: read });
      }
      history.push(batch);
    }

    const finalize =
      !progressed ||
      hasSummary ||
      (attemptedTools.has('list_my_habits') &&
        attemptedTools.has('get_habit_summary')) ||
      seenIds.size === maxToolCallsPerRun ||
      attempt + 1 === maxModelAttempts;
    let next = await deadline.wait(() => buildStep(history, finalize));
    if (next.status === 'overflow' && !finalize)
      next = await deadline.wait(() => buildStep(history, true));
    if (next.status === 'overflow')
      return { status: 'context_overflow' } as const;
    step = next;
  }
  return { status: 'model_limit' } as const;
}
