import assert from 'node:assert/strict';
import {
  type AgentConfig,
  inputTokenReserve,
} from '../src/modules/agent/agent.config';
import {
  type HabitFacts,
  modelFacts,
} from '../src/modules/agent/agent.context';
import { buildModelContext } from '../src/modules/agent/agent.model-context';
import { runAgentSdkFixtures } from './agent-sdk-fixtures';

export async function runAgentContextFixtures(
  config: AgentConfig,
  facts: HabitFacts,
) {
  const question = 'How often?';
  const baseline = await buildModelContext(config, question, facts);
  assert.equal(baseline.status, 'ready');
  assert.equal(
    baseline.content.user,
    JSON.stringify({ question, facts: modelFacts(facts) }),
  );
  assert.equal(baseline.budget.contextFormatVersion, 'habit-context-v2');
  assert.deepEqual(baseline.budget.exclusions, {
    outOfWindowLogs: 'outside_analysis_windows',
    individualLogs: 'aggregated_into_window_counts',
    privateHabitFields: 'excluded_by_allowlist',
  });

  const definition = { name: 'habit_lookup', description: 'Internal lookup' };
  const pair = { request: 'private request', result: 'private \\"result"\né' };
  const message = { role: 'user', text: 'private recent message' } as const;
  const preference = 'private inferred preference';
  const optional = {
    toolDefinitions: [definition],
    toolRecords: [pair],
    recentMessages: [message],
    inferredPreferences: [preference],
  };
  const full = await buildModelContext(config, question, facts, optional);
  assert.equal(full.status, 'ready');
  assert.deepEqual(JSON.parse(full.content.user), {
    question,
    facts: modelFacts(facts),
    ...optional,
  });
  const outerBytes = (user: string) =>
    new TextEncoder().encode(JSON.stringify(user)).byteLength;
  const addedBytes =
    outerBytes(full.content.user) - outerBytes(baseline.content.user);
  assert.equal(
    full.budget.inputUpperBound - baseline.budget.inputUpperBound,
    addedBytes,
  );
  const { toolDefinitions, toolRecords, recentMessages, inferredPreferences } =
    full.budget.sections;
  assert.equal(
    toolDefinitions.bytes +
      toolRecords.bytes +
      recentMessages.bytes +
      inferredPreferences.bytes,
    addedBytes,
  );
  for (const secret of [
    question,
    definition.name,
    pair.request,
    pair.result,
    message.text,
    preference,
  ])
    assert(!JSON.stringify(full.budget).includes(JSON.stringify(secret)));

  const padding = inputTokenReserve - full.budget.inputUpperBound;
  const exact = await buildModelContext(
    config,
    question + 'x'.repeat(padding),
    facts,
    optional,
  );
  assert.equal(exact.status, 'ready');
  assert.equal(exact.budget.inputUpperBound, inputTokenReserve);
  const messagesFirst = await buildModelContext(
    config,
    question + 'x'.repeat(padding + inferredPreferences.bytes),
    facts,
    optional,
  );
  assert.equal(messagesFirst.status, 'ready');
  assert.equal(messagesFirst.budget.sections.recentMessages.included, 1);
  assert.deepEqual(messagesFirst.budget.sections.inferredPreferences.omitted, {
    input_budget: 1,
  });
  const tight = await buildModelContext(
    config,
    question +
      'x'.repeat(padding + inferredPreferences.bytes + recentMessages.bytes),
    facts,
    optional,
  );
  assert.equal(tight.status, 'ready');
  assert.equal(tight.budget.sections.toolRecords.included, 1);
  assert.deepEqual(tight.budget.sections.recentMessages.omitted, {
    input_budget: 1,
  });
  assert.deepEqual(tight.budget.sections.inferredPreferences.omitted, {
    input_budget: 1,
  });
  assert.deepEqual(JSON.parse(tight.content.user).toolRecords, [pair]);

  const requiredOverflow = await buildModelContext(
    config,
    question + 'x'.repeat(inputTokenReserve - baseline.budget.inputUpperBound),
    facts,
    optional,
  );
  assert.equal(requiredOverflow.status, 'overflow');
  assert.equal(
    requiredOverflow.budget.sections.toolDefinitions.rejectionReason,
    'input_budget',
  );
  assert.deepEqual(requiredOverflow.budget.sections.toolRecords.omitted, {
    required_context_rejected: 1,
  });

  const limited = await buildModelContext(config, question, facts, {
    toolRecords: [
      { ...pair, request: 'é'.repeat(129) },
      { ...pair, result: 'é'.repeat(257) },
      { request: 'unanswered', result: '' },
      pair,
    ],
    inferredPreferences: ['first', 'second', 'third', 'fourth', 'fifth'],
  });
  assert.equal(limited.status, 'ready');
  assert.deepEqual(limited.budget.sections.toolRecords.omitted, {
    text_limit: 1,
    result_limit: 1,
    incomplete_pair: 1,
  });
  assert.deepEqual(JSON.parse(limited.content.user).toolRecords, [pair]);
  assert.deepEqual(limited.budget.sections.inferredPreferences.omitted, {
    record_limit: 1,
  });

  const excessDefinitions = await buildModelContext(config, question, facts, {
    toolDefinitions: Array(5).fill(definition),
  });
  assert.equal(excessDefinitions.status, 'overflow');
  assert.equal(
    excessDefinitions.budget.sections.toolDefinitions.rejectionReason,
    'record_limit',
  );
  await runAgentSdkFixtures(config, facts);
}
