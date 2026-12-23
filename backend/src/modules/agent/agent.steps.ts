import { z } from 'zod';
import {
  type AgentModel,
  providerStatusSchema,
  providerCodeSchema,
} from './agent.model';
import { agentTools } from './agent.tools';

type ModelResult = Awaited<ReturnType<AgentModel>>;
type Policy = 'allowed' | 'rejected' | 'failed';
type Step =
  | {
      type: 'model' | 'final';
      outcome:
        | Exclude<ModelResult['status'], 'provider_error'>
        | 'limited'
        | 'admission_unavailable'
        | 'disabled';
      inputTokens: number | null;
      outputTokens: number | null;
    }
  | {
      type: 'model' | 'final';
      outcome: 'provider_error';
      inputTokens: number | null;
      outputTokens: number | null;
      providerStatus?: z.infer<typeof providerStatusSchema>;
      providerCode?: z.infer<typeof providerCodeSchema>;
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
const modelFields = {
  type: z.enum(['model', 'final']),
  durationMs,
  inputTokens: tokens,
  outputTokens: tokens,
};
const stepEvent = z.union([
  z.object({
    ...modelFields,
    outcome: z.enum([
      'tool_call',
      'tool_calls',
      'output',
      'refusal',
      'timeout',
      'invalid_output',
      'limited',
      'admission_unavailable',
      'disabled',
    ]),
  }),
  z.object({
    ...modelFields,
    outcome: z.literal('provider_error'),
    providerStatus: providerStatusSchema.optional().catch(undefined),
    providerCode: providerCodeSchema.optional().catch(undefined),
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
export function redactStep(step: unknown): AgentStepEvent {
  const event = stepEvent.parse(step);
  if (event.outcome === 'provider_error') {
    if (event.providerStatus === undefined) delete event.providerStatus;
    if (event.providerCode === undefined) delete event.providerCode;
  }
  return event;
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
