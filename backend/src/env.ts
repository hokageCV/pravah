import { type ZodError, z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .url('DATABASE_URL must be a valid URL')
    .min(1, 'DATABASE_URL is required'),
  DATABASE_AUTH_TOKEN: z.string(),
  FRONTEND_URLS: z
    .string()
    .min(1, 'At least one FRONTEND_URL is required')
    .refine((val) => {
      return val.split(',').every((url) => {
        try {
          new URL(url.trim());
          return true;
        } catch {
          return false;
        }
      });
    }, 'FRONTEND_URLS must be a comma-separated list of valid URLs'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is required').optional(),
  BREVO_API_KEY: z.string().min(1, 'BREVO_API_KEY is required'),
  BREVO_FROM_EMAIL: z.string().email('BREVO_FROM_EMAIL must be a valid email'),
  PORT: z
    .string()
    .regex(/^\d+$/, 'PORT must be a valid number')
    .transform(Number) // string to number
    .refine((val) => val >= 1000 && val <= 65535, {
      message: 'PORT must be between 1000 and 65535',
    }),
  APIKEY: z.string().min(1, 'APIKEY is required'),
  APP_ENV: z.enum(['production', 'development']),
  DB_SEEDING: z.string(),
  DB_MIGRATING: z.string(),
  TELEGRAM_BOT_TOKEN: z
    .string()
    .regex(/^\d+:[A-Za-z0-9_-]+$/)
    .optional(),
  TELEGRAM_WEBHOOK_SECRET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,256}$/)
    .optional(),
  TELEGRAM_BOT_USERNAME: z
    .string()
    .regex(/^[A-Za-z0-9_]{5,32}$/)
    .optional(),
  TELEGRAM_LINKING_ENABLED: z.enum(['true', 'false']).optional(),
  // The agent validates these separately so a bad setting disables only it.
  AGENT_ENABLED: z.unknown().optional(),
  AGENT_OPENAI_API_KEY: z.unknown().optional(),
  AGENT_OPENAI_MODEL: z.unknown().optional(),
  AGENT_TIMEOUT_MS: z.unknown().optional(),
  AGENT_MAX_OUTPUT_TOKENS: z.unknown().optional(),
  AGENT_USER_DAILY_CALLS: z.unknown().optional(),
  AGENT_DAILY_BUDGET_MICRO_USD: z.unknown().optional(),
  AGENT_INPUT_MICRO_USD_PER_MILLION: z.unknown().optional(),
  AGENT_OUTPUT_MICRO_USD_PER_MILLION: z.unknown().optional(),
});

export function validateEnv(env: Record<string, unknown>): EnvType {
  try {
    return envSchema.parse(env);
  } catch (e) {
    const error = e as ZodError;
    console.error(error.flatten().fieldErrors);
    throw new Error('❌ Invalid environment variables');
  }
}

export type EnvType = z.infer<typeof envSchema>;
