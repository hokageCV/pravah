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
export type AgentStep = Step & { sequence: number; durationMs: number };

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
