import { createOpenAI } from '@ai-sdk/openai';
import {
  generateText,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  stepCountIs,
} from 'ai';
import { type AgentConfig, inputTokenReserve } from './agent.config';
import { inputFramingOverhead, type ModelContext } from './agent.model-context';

// The pinned SDK's default warning handler can print raw provider metadata.
globalThis.AI_SDK_LOG_WARNINGS = false;

type AgentUsage = {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
};

type ModelResult = (
  | { status: 'output'; output: unknown }
  | { status: 'refusal' | 'timeout' | 'invalid_output' | 'provider_error' }
) & { usage?: AgentUsage };

export type AgentModel = (
  config: AgentConfig,
  content: ModelContext['content'],
) => Promise<ModelResult>;

export function createAgentModel(fetcher: typeof fetch = fetch): AgentModel {
  return async (config, content) => {
    const signal = AbortSignal.timeout(config.AGENT_TIMEOUT_MS);
    const openai = createOpenAI({
      apiKey: config.AGENT_OPENAI_API_KEY,
      baseURL: 'https://api.openai.com/v1',
      fetch: (input, init) => {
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
    try {
      const result = await generateText({
        model: openai.chat(config.AGENT_OPENAI_MODEL),
        system: content.system,
        messages: [{ role: 'user', content: content.user }],
        output: content.output,
        stopWhen: stepCountIs(1),
        maxRetries: 0,
        maxOutputTokens: content.maxOutputTokens,
        abortSignal: signal,
        providerOptions: {
          openai: content.providerOptions,
        },
        experimental_telemetry: { isEnabled: false },
        experimental_include: { requestBody: false, responseBody: false },
        onStepFinish: ({
          finishReason,
          usage: { inputTokens, outputTokens },
        }) => {
          // Structured parsing can throw after a completed/billable step.
          refused = finishReason === 'content-filter';
          usage = { inputTokens, outputTokens };
        },
      });
      if (refused) return { status: 'refusal', usage };
      if (result.finishReason !== 'stop' || result.toolCalls.length)
        return { status: 'invalid_output', usage };
      return { status: 'output', output: result.output, usage };
    } catch (error) {
      if (signal.aborted) return { status: 'timeout', usage };
      if (refused) return { status: 'refusal', usage };
      if (
        NoObjectGeneratedError.isInstance(error) ||
        NoOutputGeneratedError.isInstance(error)
      )
        return { status: 'invalid_output', usage };
      return { status: 'provider_error', usage };
    }
  };
}
