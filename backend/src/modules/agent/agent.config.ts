import { z } from 'zod';
import type { EnvType } from '@/env';

const integer = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

// Parse decimal digits directly so a budget is never rounded up.
const usdToMicroUsd = (minimum: number) =>
  z
    .string()
    .regex(/^\d+(?:\.\d{1,6})?$/)
    .transform((value) => {
      const [dollars, fraction = ''] = value.split('.');
      return Number(dollars + fraction.padEnd(6, '0'));
    })
    .pipe(z.number().int().min(minimum).max(100_000_000));

// Conservative input reservation (UTF-8 byte bound plus protocol overhead).
export const inputTokenReserve = 4096;

const configSchema = z
  .object({
    AGENT_ENABLED: z.literal('true'),
    AGENT_API_KEY: z.string().trim().min(1),
    AGENT_MODEL: z.literal('gpt-6-luna'),
    AGENT_TIMEOUT_MS: integer(100, 15_000),
    AGENT_MAX_OUTPUT_TOKENS: integer(96, 512),
    AGENT_USER_DAILY_CALLS: integer(1, 100),
    AGENT_DAILY_BUDGET_USD: usdToMicroUsd(1),
    AGENT_INPUT_USD_PER_MILLION: usdToMicroUsd(100_000),
    AGENT_OUTPUT_USD_PER_MILLION: usdToMicroUsd(500_000),
  })
  .transform(
    ({
      AGENT_DAILY_BUDGET_USD: dailyBudgetMicroUsd,
      AGENT_INPUT_USD_PER_MILLION: inputMicroUsdPerMillion,
      AGENT_OUTPUT_USD_PER_MILLION: outputMicroUsdPerMillion,
      ...settings
    }) => ({
      ...settings,
      dailyBudgetMicroUsd,
      inputMicroUsdPerMillion,
      outputMicroUsdPerMillion,
    }),
  );

export type AgentConfig = z.infer<typeof configSchema>;

export function canUseAgent(env: EnvType, userId: number) {
  return (
    env.AGENT_ENABLED === 'true' &&
    Number.isSafeInteger(userId) &&
    userId > 0 &&
    env.AGENT_OWNER_USER_ID === String(userId)
  );
}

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
    (inputTokens * config.inputMicroUsdPerMillion +
      outputTokens * config.outputMicroUsdPerMillion) /
      1_000_000,
  );
}
