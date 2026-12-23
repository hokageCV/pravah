import { z } from 'zod';
import type { AgentModel } from './agent.model';
import { agentTools } from './agent.tools';

type ModelResult = Awaited<ReturnType<AgentModel>>;
type Policy = 'allowed' | 'rejected' | 'failed';
type Step =
  | {
      type: 'model' | 'final';
      outcome:
        | ModelResult['status']
        | 'limited'
        | 'admission_unavailable'
        | 'disabled';
      inputTokens: number | null;
      outputTokens: number | null;
    }
  | { type: 'retry'; outcome: 'ready' | 'stopped' }
  | {
      type: 'tool';
      tool: keyof typeof agentTools | 'unknown';
      outcome: Policy;
    };

// Sequence and duration are relative to the enclosing request trace. Never
// copy a model-supplied tool name, ID, input, result or provider error here.
export type AgentStepEvent = Step & { durationMs: number };
export type AgentStep = AgentStepEvent & { sequence: number };

const durationMs = z.number().int().nonnegative();
const tokens = z.number().int().nonnegative().nullable();
const stepEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['model', 'final']),
    outcome: z.enum([
      'tool_call',
      'tool_calls',
      'output',
      'refusal',
      'timeout',
      'invalid_output',
      'provider_error',
      'limited',
      'admission_unavailable',
      'disabled',
    ]),
    durationMs,
    inputTokens: tokens,
    outputTokens: tokens,
  }),
  z.object({
    type: z.literal('retry'),
    outcome: z.enum(['ready', 'stopped']),
    durationMs,
  }),
  z.object({
    type: z.literal('tool'),
    outcome: z.enum(['allowed', 'rejected', 'failed']),
    tool: z.enum([
      ...(Object.keys(agentTools) as (keyof typeof agentTools)[]),
      'unknown',
    ]),
    durationMs,
  }),
]);

// Keep the DB trace allowlisted even when a caller passes extra properties.
export function redactStep(step: AgentStepEvent): AgentStepEvent {
  return stepEvent.parse(step);
}

export function recordStep(steps: AgentStep[], start: number, step: Step) {
  steps.push({
    sequence: steps.length + 1,
    durationMs: Math.round(performance.now() - start),
    ...step,
  });
}

export function safeUsage(usage: ModelResult['usage']) {
  const { inputTokens, outputTokens } = usage ?? {};
  return {
    inputTokens:
      inputTokens !== undefined &&
      Number.isSafeInteger(inputTokens) &&
      inputTokens > 0
        ? inputTokens
        : null,
    outputTokens:
      outputTokens !== undefined &&
      Number.isSafeInteger(outputTokens) &&
      outputTokens >= 0
        ? outputTokens
        : null,
  };
}

export function recordTool(
  steps: AgentStep[],
  start: number,
  name: string,
  outcome: Policy,
) {
  recordStep(steps, start, {
    type: 'tool',
    tool: Object.hasOwn(agentTools, name)
      ? (name as keyof typeof agentTools)
      : 'unknown',
    outcome,
  });
}
