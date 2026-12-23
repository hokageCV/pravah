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
  maxToolCallsPerStep,
  validAgentToolBatch,
} from './agent.model-context';
import { retryDelayMs } from './agent.retry';

// The pinned SDK's default warning handler can print raw provider metadata.
globalThis.AI_SDK_LOG_WARNINGS = false;

type AgentUsage = {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
};

export const providerStatusSchema = z.union([
  z.number().int().min(400).max(599),
  z.enum(['transport', 'client']),
]);

// Never propagate free-form provider metadata. Only these known categories
// help distinguish credential, request, model and account failures.
export const providerCodeSchema = z.enum([
  'invalid_api_key',
  'insufficient_quota',
  'model_not_found',
  'unsupported_country_region_territory',
  'unsupported_parameter',
  'unsupported_value',
  'invalid_request_error',
  'rate_limit_exceeded',
  'missing_scope',
]);

type ModelResult = (
  | { status: 'tool_call'; call: AgentToolCall }
  | { status: 'tool_calls'; calls: AgentToolCall[] }
  | { status: 'output'; output: unknown }
  | { status: 'refusal' | 'timeout' | 'invalid_output' }
  | {
      status: 'provider_error';
      retryInMs?: number;
      providerStatus?: z.infer<typeof providerStatusSchema>;
      providerCode?: z.infer<typeof providerCodeSchema>;
    }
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
                name: z.string(),
                arguments: z.string(),
              }),
            }),
          )
          .max(maxToolCallsPerStep)
          .nullish(),
      }),
    }),
  ]),
});

export function createAgentModel(fetcher: typeof fetch = fetch): AgentModel {
  return async (config, content, parentSignal) => {
    const signal = parentSignal ?? AbortSignal.timeout(config.AGENT_TIMEOUT_MS);
    if (signal.aborted) return { status: 'timeout' };
    let transportFailed = false;
    const openai = createOpenAI({
      apiKey: config.AGENT_API_KEY,
      baseURL: 'https://api.openai.com/v1',
      fetch: async (input, init) => {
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
        // Workers with our compatibility date reject redirect: 'error'.
        // Never forward the Authorization header or habit data to a new URL.
        let response: Response;
        try {
          response = await fetcher(input, { ...init, redirect: 'manual' });
        } catch (error) {
          transportFailed = true;
          throw error;
        }
        if (response.status >= 300 && response.status < 400)
          throw new Error('Unexpected provider redirect');
        return response;
      },
    });
    let usage: AgentUsage | undefined;
    let refused = false;
    let wire: ReturnType<typeof wireChoice.safeParse> | undefined;
    try {
      const messages: ModelMessage[] = [
        { role: 'user', content: content.user },
      ];
      for (const batch of content.toolHistory) {
        messages.push({
          role: 'assistant',
          content: batch.map(({ call }) => ({
            type: 'tool-call',
            toolCallId: call.id,
            toolName: call.name,
            input: call.input,
          })),
        });
        messages.push({
          role: 'tool',
          content: batch.map(({ call, result }) => ({
            type: 'tool-result',
            toolCallId: call.id,
            toolName: call.name,
            output: { type: 'text', value: result },
          })),
        });
      }
      const result = await generateText({
        model: wrapLanguageModel({
          model: openai.chat(config.AGENT_MODEL),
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
            parallelToolCalls: content.tools ? true : undefined,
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
        const choice = wire.data.choices[0];
        const wireCalls = choice.message.tool_calls;
        if (
          !content.tools ||
          !usage ||
          choice.finish_reason !== 'tool_calls' ||
          !wireCalls ||
          !validAgentToolBatch(wireCalls) ||
          result.toolCalls.length !== wireCalls.length ||
          result.text.length
        )
          return { status: 'invalid_output', usage };
        const calls: AgentToolCall[] = [];
        for (const [index, wireCall] of wireCalls.entries()) {
          const request = result.toolCalls[index];
          const { name, arguments: args } = wireCall.function;
          if (
            !request ||
            request.providerExecuted ||
            request.toolCallId !== wireCall.id ||
            request.toolName !== name
          )
            return { status: 'invalid_output', usage };
          calls.push({
            id: wireCall.id,
            name,
            // Blank input can be accepted by the SDK for an empty schema.
            input:
              request.dynamic || args.length > 256 || !args.trim()
                ? undefined
                : request.input,
          });
        }
        const [call] = calls;
        if (calls.length === 1) return { status: 'tool_call', call, usage };
        return { status: 'tool_calls', calls, usage };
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
      let providerStatus: z.infer<typeof providerStatusSchema> = transportFailed
        ? 'transport'
        : 'client';
      if (APICallError.isInstance(error)) {
        const status = providerStatusSchema.safeParse(error.statusCode);
        if (status.success && typeof status.data === 'number') {
          providerStatus = status.data;
        }
        const delay = retryDelayMs(
          error.statusCode,
          error.responseHeaders?.['retry-after'],
        );
        const metadata = z
          .object({
            error: z.object({ code: providerCodeSchema }),
          })
          .safeParse(error.data);
        return {
          status: 'provider_error',
          usage,
          providerStatus,
          ...(metadata.success && { providerCode: metadata.data.error.code }),
          ...(delay !== null && { retryInMs: delay }),
        };
      }
      return { status: 'provider_error', usage, providerStatus };
    }
  };
}
