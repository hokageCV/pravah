import { createOpenAI } from '@ai-sdk/openai';
import {
  APICallError,
  generateText,
  InvalidResponseDataError,
  type ModelMessage,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  stepCountIs,
  wrapLanguageModel,
} from 'ai';
import { z } from 'zod';
import { type AgentConfig, inputTokenReserve } from './agent.config';
import {
  type AgentToolCall,
  inputFramingOverhead,
  type ModelContext,
  validAgentToolCall,
} from './agent.model-context';

// The pinned SDK's default warning handler can print raw provider metadata.
globalThis.AI_SDK_LOG_WARNINGS = false;

type AgentUsage = {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
};

type ModelResult = (
  | { status: 'tool_call'; call: AgentToolCall }
  | { status: 'output'; output: unknown }
  | { status: 'refusal' | 'timeout' | 'invalid_output' | 'provider_error' }
) & { usage?: AgentUsage };

export type AgentModel = (
  config: AgentConfig,
  content: ModelContext['content'],
  signal?: AbortSignal,
) => Promise<ModelResult>;

const wireChoice = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.string().nullish(),
      message: z.object({
        tool_calls: z
          .array(
            z.object({
              id: z.string(),
              function: z.object({
                arguments: z.string().max(256).trim().min(1),
              }),
            }),
          )
          .max(1)
          .nullish(),
      }),
    }),
  ]),
});

export function createAgentModel(fetcher: typeof fetch = fetch): AgentModel {
  return async (config, content, parentSignal) => {
    const timeout = AbortSignal.timeout(config.AGENT_TIMEOUT_MS);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeout])
      : timeout;
    if (signal.aborted) return { status: 'timeout' };
    const openai = createOpenAI({
      apiKey: config.AGENT_OPENAI_API_KEY,
      baseURL: 'https://api.openai.com/v1',
      fetch: (input, init) => {
        signal.throwIfAborted();
        // Bound the actual serialized payload (including the structured output
        // schema), leaving room for provider-side token framing.
        if (
          typeof init?.body !== 'string' ||
          new TextEncoder().encode(init.body).byteLength +
            inputFramingOverhead >
            inputTokenReserve
        )
          throw new Error('Agent input budget exceeded');
        return fetcher(input, { ...init, redirect: 'error' });
      },
    });
    let usage: AgentUsage | undefined;
    let refused = false;
    let wire: ReturnType<typeof wireChoice.safeParse> | undefined;
    try {
      const messages: ModelMessage[] = [
        { role: 'user', content: content.user },
      ];
      if (content.pair) {
        const { call, result } = content.pair;
        const { id: toolCallId, name: toolName, input } = call;
        messages.push(
          {
            role: 'assistant',
            content: [{ type: 'tool-call', toolCallId, toolName, input }],
          },
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId,
                toolName,
                output: { type: 'text', value: result },
              },
            ],
          },
        );
      }
      const result = await generateText({
        model: wrapLanguageModel({
          model: openai.chat(config.AGENT_OPENAI_MODEL),
          middleware: {
            specificationVersion: 'v3',
            wrapGenerate: async ({ doGenerate }) => {
              const response = await doGenerate();
              // The SDK synthesizes missing IDs and accepts blank arguments
              // for empty schemas. Require the original Chat call on the wire.
              wire = wireChoice.safeParse(response.response?.body);
              return response;
            },
          },
        }),
        system: content.system,
        messages,
        tools: content.tools,
        toolChoice: content.tools ? 'auto' : undefined,
        output: content.output,
        stopWhen: stepCountIs(1),
        maxRetries: 0,
        maxOutputTokens: content.maxOutputTokens,
        abortSignal: signal,
        providerOptions: {
          openai: {
            ...content.providerOptions,
            parallelToolCalls: content.tools ? false : undefined,
          },
        },
        experimental_telemetry: { isEnabled: false },
        experimental_include: { requestBody: false, responseBody: false },
        onStepFinish: ({
          finishReason,
          usage: { inputTokens, outputTokens },
        }) => {
          // Structured parsing can throw after a completed/billable step.
          refused =
            finishReason === 'content-filter' &&
            wire?.success === true &&
            !wire.data.choices[0].message.tool_calls?.length;
          usage = { inputTokens, outputTokens };
        },
      });
      if (signal.aborted) return { status: 'timeout', usage };
      if (refused) return { status: 'refusal', usage };
      if (!wire?.success) return { status: 'invalid_output', usage };
      if (result.finishReason === 'tool-calls') {
        const [request] = result.toolCalls;
        const choice = wire.data.choices[0];
        const wireCall = choice.message.tool_calls?.[0];
        if (
          !content.tools ||
          !usage ||
          choice.finish_reason !== 'tool_calls' ||
          result.toolCalls.length !== 1 ||
          !request ||
          request.dynamic ||
          request.providerExecuted ||
          result.text.length ||
          wireCall?.id !== request.toolCallId
        )
          return { status: 'invalid_output', usage };
        const call = {
          id: request.toolCallId,
          name: request.toolName,
          input: request.input,
        };
        return validAgentToolCall(call)
          ? { status: 'tool_call', call, usage }
          : { status: 'invalid_output', usage };
      }
      if (result.finishReason !== 'stop' || result.toolCalls.length)
        return { status: 'invalid_output', usage };
      return { status: 'output', output: result.output, usage };
    } catch (error) {
      if (signal.aborted) return { status: 'timeout', usage };
      if (refused) return { status: 'refusal', usage };
      if (
        NoObjectGeneratedError.isInstance(error) ||
        NoOutputGeneratedError.isInstance(error) ||
        InvalidResponseDataError.isInstance(error) ||
        (APICallError.isInstance(error) && error.statusCode === 200)
      )
        return { status: 'invalid_output', usage };
      return { status: 'provider_error', usage };
    }
  };
}
