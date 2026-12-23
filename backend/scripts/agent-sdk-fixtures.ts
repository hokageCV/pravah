import assert from 'node:assert/strict';
import {
  type AgentConfig,
  inputTokenReserve,
} from '../src/modules/agent/agent.config';
import {
  type HabitFacts,
  modelFacts,
} from '../src/modules/agent/agent.context';
import { createAgentModel } from '../src/modules/agent/agent.model';
import {
  type AgentToolRecord,
  buildModelContext,
  inputFramingOverhead,
  type ModelContext,
  promptVersion,
} from '../src/modules/agent/agent.model-context';
import { fewerOutput, scriptedOpenAI } from './agent-fixture-data';

export async function runAgentSdkFixtures(
  config: AgentConfig,
  facts: HabitFacts,
) {
  const question = 'What changed? "\né🏋️';
  assert.equal(promptVersion, 'habit-analysis-v4');
  const initial = await buildModelContext(
    config,
    question,
    facts,
    {},
    'initial',
  );
  assert.equal(initial.status, 'ready');
  assert.equal(
    (await buildModelContext(config, 'x'.repeat(800), facts, {}, 'initial'))
      .status,
    'ready',
  );

  async function run(
    context: ModelContext,
    response: () => Response | Promise<Response>,
  ) {
    let body = '';
    let requests = 0;
    const model = createAgentModel(async (url, init) => {
      requests++;
      body = String(init?.body);
      assert.equal(String(url), 'https://api.openai.com/v1/chat/completions');
      assert.equal(init?.redirect, 'manual');
      return response();
    });
    const result = await model(config, context.content);
    assert.equal(requests, 1);
    assert.equal(
      new TextEncoder().encode(body).byteLength + inputFramingOverhead,
      context.budget.inputUpperBound,
    );
    const payload = JSON.parse(body);
    assert.equal(payload.model, 'gpt-6-luna');
    assert.equal(payload.reasoning_effort, 'none');
    assert.equal(payload.max_completion_tokens, config.AGENT_MAX_OUTPUT_TOKENS);
    assert.equal(payload.max_tokens, undefined);
    assert.equal(payload.store, false);
    assert.equal(payload.response_format.type, 'json_schema');
    assert.equal(payload.response_format.json_schema.strict, true);
    return { result, payload };
  }

  const directResponse = () => scriptedOpenAI(JSON.stringify(fewerOutput));
  const redirected = await run(initial, () =>
    Response.redirect('https://example.invalid/redirect', 307),
  );
  assert.equal(redirected.result.status, 'provider_error');
  assert(!JSON.stringify(redirected.result).includes('example.invalid'));
  const { result: direct, payload: initialPayload } = await run(
    initial,
    directResponse,
  );
  const usage = { inputTokens: 420, outputTokens: 24 };
  assert.deepEqual(direct, { status: 'output', output: fewerOutput, usage });
  assert.equal(initialPayload.parallel_tool_calls, true);
  assert.equal(initialPayload.tool_choice, 'auto');
  assert.match(initialPayload.messages[0].content, /call get_habit_summary/);
  assert.deepEqual(JSON.parse(initialPayload.messages[1].content), {
    question,
    facts: {
      prior: {
        eligibleDays: facts.prior.eligibleDays,
        loggedDays: facts.prior.loggedDays,
      },
      recent: {
        eligibleDays: facts.recent.eligibleDays,
        loggedDays: facts.recent.loggedDays,
      },
    },
  });
  assert.deepEqual(
    initialPayload.tools.map(
      ({
        function: { name, parameters, strict },
      }: {
        function: { name: string; parameters: unknown; strict: boolean };
      }) => ({ name, parameters, strict }),
    ),
    [
      {
        name: 'list_my_habits',
        parameters: {
          $schema: 'http://json-schema.org/draft-07/schema#',
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        strict: true,
      },
      {
        name: 'get_habit_summary',
        parameters: {
          $schema: 'http://json-schema.org/draft-07/schema#',
          type: 'object',
          properties: { habit: { type: 'string', const: 'selected' } },
          required: ['habit'],
          additionalProperties: false,
        },
        strict: true,
      },
    ],
  );

  const wireCall = {
    id: 'call_Summary-1',
    type: 'function',
    function: {
      name: 'get_habit_summary',
      arguments: ' {"habit": "selected"} ',
    },
  };
  function toolResponse(
    calls: unknown[],
    content: string | null = null,
    finish = 'tool_calls',
    choiceCount = 1,
  ) {
    return () =>
      Response.json({
        choices: Array.from({ length: choiceCount }, (_, index) => ({
          index,
          message: { role: 'assistant', content, tool_calls: calls },
          finish_reason: finish,
        })),
        usage: { prompt_tokens: 420, completion_tokens: 24, total_tokens: 444 },
      });
  }
  const { result: requested } = await run(initial, toolResponse([wireCall]));
  const call = {
    id: wireCall.id,
    name: 'get_habit_summary',
    input: { habit: 'selected' },
  };
  assert.deepEqual(requested, { status: 'tool_call', call, usage });
  const listCall = {
    ...wireCall,
    id: 'call_List-2',
    function: { name: 'list_my_habits', arguments: '{}' },
  };
  const list = { id: listCall.id, name: 'list_my_habits', input: {} };
  assert.deepEqual((await run(initial, toolResponse([listCall]))).result, {
    status: 'tool_call',
    call: list,
    usage,
  });
  assert.deepEqual(
    (await run(initial, toolResponse([wireCall, listCall]))).result,
    { status: 'tool_calls', calls: [call, list], usage },
  );

  const turn = { call, result: { summary: modelFacts(facts) } };
  const finalTurn = { history: [[turn]], finalize: true };
  const final = await buildModelContext(config, question, facts, {}, finalTurn);
  assert.equal(final.status, 'ready');
  assert.equal(final.budget.sections.toolRecords.included, 1);
  assert.equal(
    (
      await buildModelContext(
        config,
        question,
        facts,
        {},
        {
          history: [[{ ...turn, call: { ...call, id: '' } }]],
          finalize: true,
        },
      )
    ).status,
    'overflow',
  );
  const { result: finalResult, payload: finalPayload } = await run(
    final,
    directResponse,
  );
  assert.deepEqual(finalResult, direct);
  for (const key of ['tools', 'tool_choice', 'parallel_tool_calls'])
    assert.equal(Object.hasOwn(finalPayload, key), false);
  assert.deepEqual(finalPayload.messages.slice(1), [
    initialPayload.messages[1],
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.input) },
        },
      ],
    },
    {
      role: 'tool',
      tool_call_id: call.id,
      content: JSON.stringify(turn.result),
    },
  ]);
  const listRecord: AgentToolRecord = {
    call: list,
    result: { habits: ['selected'] },
  };
  const batch = [turn, listRecord];
  const batchTurn = { history: [batch], finalize: true };
  const batchFinal = await buildModelContext(
    config,
    question,
    facts,
    {},
    batchTurn,
  );
  assert.equal(batchFinal.status, 'ready');
  assert.equal(batchFinal.budget.sections.toolRecords.included, 2);
  const { result: batchResult, payload: batchPayload } = await run(
    batchFinal,
    directResponse,
  );
  assert.deepEqual(batchResult, direct);
  assert.equal(batchPayload.tools, undefined);
  assert.deepEqual(batchPayload.messages.slice(2), [
    {
      role: 'assistant',
      content: null,
      tool_calls: [wireCall, listCall].map((request) => ({
        ...request,
        function: {
          ...request.function,
          arguments: JSON.stringify(JSON.parse(request.function.arguments)),
        },
      })),
    },
    ...batch.map(({ call, result }) => ({
      role: 'tool',
      tool_call_id: call.id,
      content: JSON.stringify(result),
    })),
  ]);

  const nextTurn = { history: [[listRecord]], finalize: false };
  const next = await buildModelContext(config, question, facts, {}, nextTurn);
  assert.equal(next.status, 'ready');
  const { result: nextResult, payload: nextPayload } = await run(
    next,
    toolResponse([wireCall]),
  );
  assert.deepEqual(nextResult, requested);
  assert.deepEqual(nextPayload.tools, initialPayload.tools);
  const multiTurn = { history: [[listRecord], [turn]], finalize: true };
  const multiFinal = await buildModelContext(
    config,
    question,
    facts,
    {},
    multiTurn,
  );
  assert.equal(multiFinal.status, 'ready');
  assert.equal(multiFinal.budget.sections.toolRecords.included, 2);
  const { payload: multiPayload } = await run(multiFinal, directResponse);
  assert.equal(multiPayload.tools, undefined);
  assert.deepEqual(multiPayload.messages.slice(2), [
    ...nextPayload.messages.slice(2),
    ...finalPayload.messages.slice(2),
  ]);
  assert.equal(
    (
      await buildModelContext(
        config,
        question,
        facts,
        {},
        {
          history: [[listRecord], [listRecord]],
          finalize: true,
        },
      )
    ).status,
    'overflow',
  );

  const rejectedName = 'invented_private_tool';
  for (const { name, args, error, safeName } of [
    {
      name: rejectedName,
      args: '{"private":"invented argument"}',
      error: 'unknown_tool',
      safeName: 'rejected_tool',
    },
    ...['', '{', '{"habit":"private habit"}', `{}${' '.repeat(255)}`].map(
      (args) => ({
        name: list.name,
        args,
        error: 'invalid_arguments' as const,
        safeName: list.name,
      }),
    ),
  ] as const) {
    const { result } = await run(
      initial,
      toolResponse([
        wireCall,
        { ...listCall, function: { name, arguments: args } },
      ]),
    );
    assert.deepEqual(result, {
      status: 'tool_calls',
      calls: [call, { id: list.id, name, input: undefined }],
      usage,
    });
    assert.equal(result.status, 'tool_calls');
    const [, rejected] = result.calls;
    assert(rejected);
    const single = await run(
      initial,
      toolResponse([{ ...listCall, function: { name, arguments: args } }]),
    );
    assert.deepEqual(single.result, {
      status: 'tool_call',
      call: rejected,
      usage,
    });
    const rejection = await buildModelContext(
      config,
      question,
      facts,
      {},
      {
        history: [[turn, { call: rejected, result: { error } }]],
        finalize: true,
      },
    );
    assert.equal(rejection.status, 'ready');
    const { payload } = await run(rejection, directResponse);
    assert.deepEqual(payload.messages[2].tool_calls[1], {
      id: list.id,
      type: 'function',
      function: { name: safeName, arguments: '{}' },
    });
    assert.deepEqual(payload.messages[4], {
      role: 'tool',
      tool_call_id: list.id,
      content: JSON.stringify({ error }),
    });
  }
  const invalid = { status: 'invalid_output', usage };
  assert.deepEqual(
    (await run(final, toolResponse([wireCall]))).result,
    invalid,
  );
  for (const response of [
    toolResponse([]),
    toolResponse([wireCall, { ...listCall, id: wireCall.id }]),
    toolResponse([wireCall, { ...listCall, id: undefined }]),
    toolResponse([wireCall, listCall, { ...listCall, id: 'call_third' }]),
    toolResponse([wireCall], null, 'tool_calls', 2),
    toolResponse([wireCall], ' '),
    toolResponse([wireCall], JSON.stringify(fewerOutput), 'stop'),
    toolResponse([wireCall], null, 'function_call'),
    toolResponse([{ ...wireCall, id: undefined }]),
    toolResponse([{ ...wireCall, id: '' }]),
    toolResponse([{ ...wireCall, id: 'call_bad\nid' }]),
    toolResponse([{ ...wireCall, id: 'x'.repeat(129) }]),
  ]) {
    assert.deepEqual((await run(initial, response)).result, invalid);
  }

  for (const [mode, context] of [
    ['initial', initial],
    [finalTurn, final],
    [batchTurn, batchFinal],
    [nextTurn, next],
    [multiTurn, multiFinal],
  ] as const) {
    const padded =
      question + 'x'.repeat(inputTokenReserve - context.budget.inputUpperBound);
    const exact = await buildModelContext(config, padded, facts, {}, mode);
    assert.equal(exact.status, 'ready');
    assert.equal(exact.budget.inputUpperBound, inputTokenReserve);
    await run(exact, directResponse);
    assert.equal(
      (await buildModelContext(config, `${padded}x`, facts, {}, mode)).status,
      'overflow',
    );
    let sent = false;
    const guarded = createAgentModel(async () => {
      sent = true;
      return directResponse();
    });
    assert.deepEqual(
      await guarded(config, {
        ...exact.content,
        system: `${exact.content.system}x`,
      }),
      { status: 'provider_error', providerStatus: 'client', usage: undefined },
    );
    assert.equal(sent, false);
  }

  let failures = 0;
  const failedModel = createAgentModel(async () => {
    failures++;
    return new Response(null, { status: 503 });
  });
  assert.equal(
    (await failedModel(config, initial.content)).status,
    'provider_error',
  );
  assert.equal(failures, 1);
  const abort = new AbortController();
  abort.abort();
  assert.equal(
    (await failedModel(config, initial.content, abort.signal)).status,
    'timeout',
  );
  assert.equal(failures, 1);
}
