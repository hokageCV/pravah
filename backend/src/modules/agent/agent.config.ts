import { z } from 'zod';
import type { EnvType } from '@/env';

const integer = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

// Conservative input reservation (UTF-8 byte bound plus protocol overhead).
export const inputTokenReserve = 4096;

const configSchema = z.object({
  AGENT_ENABLED: z.literal('true'),
  AGENT_OPENAI_API_KEY: z.string().trim().min(1),
  AGENT_OPENAI_MODEL: z.literal('gpt-4.1-mini-2025-04-14'),
  AGENT_TIMEOUT_MS: integer(100, 15_000),
  AGENT_MAX_OUTPUT_TOKENS: integer(96, 512),
  AGENT_USER_DAILY_CALLS: integer(1, 100),
  AGENT_DAILY_BUDGET_MICRO_USD: integer(1, 100_000_000),
  AGENT_INPUT_MICRO_USD_PER_MILLION: integer(400_000, 100_000_000),
  AGENT_OUTPUT_MICRO_USD_PER_MILLION: integer(1_600_000, 100_000_000),
});

export type AgentConfig = z.infer<typeof configSchema>;

export function agentConfig(env: EnvType) {
  const config = configSchema.safeParse(env);
  return config.success ? config.data : null;
}

export function estimatedCost(
  config: AgentConfig,
  inputTokens: number,
  outputTokens: number,
) {
  return Math.ceil(
    (inputTokens * config.AGENT_INPUT_MICRO_USD_PER_MILLION +
      outputTokens * config.AGENT_OUTPUT_MICRO_USD_PER_MILLION) /
      1_000_000,
  );
}
