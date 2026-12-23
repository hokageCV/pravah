import { z } from 'zod';
import {
  type AgentToolCall,
  maxToolCallsPerRun,
  maxToolCallsPerStep,
  promptVersion,
  validAgentToolCall,
} from './agent.model-context';
import type { AgentRunCheckpoint } from './agent.run-store';
import { agentTools } from './agent.tools';

export const maxModelAttempts = 4;

const savedCall = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.enum(['list_my_habits', 'get_habit_summary', 'rejected_tool']),
  valid: z.boolean(),
});
export type LoopToolCall = z.infer<typeof savedCall>;

const days = z.number().int().min(0).max(7);
const window = z.strictObject({
  eligibleDays: days,
  loggedDays: days,
  daysByLevel: z.strictObject({ A: days, B: days, C: days }),
});
const toolResult = z.union([
  z.strictObject({
    error: z.enum([
      'duplicate_request',
      'habit_unavailable',
      'invalid_arguments',
      'tool_failed',
      'unknown_tool',
    ]),
  }),
  z.strictObject({ habits: z.array(z.literal('selected')).max(1) }),
  z.strictObject({
    summary: z.strictObject({ prior: window, recent: window }),
  }),
]);
export type LoopToolResult = z.infer<typeof toolResult>;

const batch = z.strictObject({
  calls: z.array(savedCall).min(1).max(maxToolCallsPerStep),
  results: z.array(toolResult).max(maxToolCallsPerStep),
});
const loopCheckpoint = z
  .strictObject({
    version: z.literal(1),
    remaining: z.strictObject({
      modelCalls: z.number().int().min(0).max(maxModelAttempts),
      toolCalls: z.number().int().min(0).max(maxToolCallsPerRun),
    }),
    state: z.strictObject({
      promptVersion: z.literal(promptVersion),
      binding: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .nullable(),
      mode: z.enum(['initial', 'tools', 'final']),
      retried: z.boolean(),
      retryAt: z.number().int().nonnegative().nullable(),
      batches: z.array(batch).max(maxToolCallsPerRun),
    }),
  })
  .refine(({ state, remaining }) => {
    const calls = state.batches.flatMap((batch) => batch.calls);
    const completed = state.batches.reduce(
      (total, batch) => total + batch.results.length,
      0,
    );
    const partial = state.batches.some(
      ({ calls, results }) => results.length < calls.length,
    );
    return (
      calls.length <= maxToolCallsPerRun &&
      state.batches.length + remaining.modelCalls <= maxModelAttempts &&
      new Set(calls.map(({ id }) => id)).size === calls.length &&
      calls.every(({ name, valid }) => name !== 'rejected_tool' || !valid) &&
      completed + remaining.toolCalls === maxToolCallsPerRun &&
      (!partial || remaining.modelCalls > 0) &&
      state.batches.every(({ calls, results }, index) =>
        index === state.batches.length - 1
          ? results.length <= calls.length
          : results.length === calls.length,
      ) &&
      (state.retryAt === null ||
        (state.retried && !partial && remaining.modelCalls > 0))
    );
  });

type LoopCheckpoint = z.infer<typeof loopCheckpoint>;

export function initialAgentLoopCheckpoint(
  binding: string | null = null,
): LoopCheckpoint {
  return {
    version: 1,
    remaining: { modelCalls: maxModelAttempts, toolCalls: maxToolCallsPerRun },
    state: {
      promptVersion,
      binding,
      mode: 'initial',
      retried: false,
      retryAt: null,
      batches: [],
    },
  };
}

export function decodeAgentLoopCheckpoint(
  checkpoint: AgentRunCheckpoint,
): LoopCheckpoint {
  const parsed = loopCheckpoint.safeParse(checkpoint);
  if (!parsed.success)
    throw new Error('Invalid or incompatible agent loop checkpoint');
  return parsed.data;
}

export function encodeAgentLoopCheckpoint(
  checkpoint: LoopCheckpoint,
): AgentRunCheckpoint {
  // Parsing also takes a snapshot; the loop can mutate its own state after save.
  return decodeAgentLoopCheckpoint(checkpoint);
}

export function checkedToolResult(result: unknown): LoopToolResult {
  const parsed = toolResult.safeParse(result);
  if (!parsed.success) throw new Error('Invalid agent tool result');
  return parsed.data;
}

export function safeLoopCall(call: AgentToolCall, id: string): LoopToolCall {
  return {
    id,
    name: Object.hasOwn(agentTools, call.name)
      ? (call.name as keyof typeof agentTools)
      : 'rejected_tool',
    valid: validAgentToolCall(call),
  };
}

export function restoreLoopCall({
  id,
  name,
  valid,
}: LoopToolCall): AgentToolCall {
  return {
    id,
    name,
    input: !valid
      ? null
      : name === 'get_habit_summary'
        ? { habit: 'selected' }
        : {},
  };
}
