import assert from 'node:assert/strict';
import type { AgentStep } from '../src/modules/agent/agent.steps';

export function checkSteps(steps: AgentStep[]) {
  const models = steps.filter(
    ({ type }) => type === 'model' || type === 'final',
  );
  const tools = steps.filter(({ type }) => type === 'tool');
  const retries = steps.filter(({ type }) => type === 'retry');
  assert(models.length <= 4);
  assert(tools.length <= 4);
  assert(retries.length <= 1);
  for (const [index, step] of steps.entries()) {
    assert.equal(step.sequence, index + 1);
    assert(Number.isSafeInteger(step.durationMs) && step.durationMs >= 0);
    const common = ['sequence', 'durationMs', 'type', 'outcome'];
    if (step.type === 'tool') {
      assert(
        ['unknown', 'get_habit_summary', 'list_my_habits'].includes(step.tool),
      );
      common.push('tool');
    } else if (step.type !== 'retry') {
      common.push('inputTokens', 'outputTokens');
      if (
        step.outcome === 'provider_error' &&
        step.providerStatus !== undefined
      ) {
        common.push('providerStatus');
      }
      if (step.outcome === 'provider_error' && step.providerCode !== undefined)
        common.push('providerCode');
    }
    assert.deepEqual(Object.keys(step).sort(), common.sort());
  }
}
