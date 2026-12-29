import { type ZodError, z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .url('DATABASE_URL must be a valid URL')
    .min(1, 'DATABASE_URL is required')
    .describe('libSQL database connection URL.'),
  DATABASE_AUTH_TOKEN: z.string().describe('libSQL database access token.'),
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
    }, 'FRONTEND_URLS must be a comma-separated list of valid URLs')
    .describe(
      'Comma-separated CORS origins; the first URL is used in auth links.',
    ),
  JWT_SECRET: z
    .string()
    .min(1, 'JWT_SECRET is required')
    .optional()
    .describe('Secret for signing and verifying authentication JWTs.'),
  BREVO_API_KEY: z
    .string()
    .min(1, 'BREVO_API_KEY is required')
    .describe('Brevo API key for sending transactional email.'),
  BREVO_FROM_EMAIL: z
    .string()
    .email('BREVO_FROM_EMAIL must be a valid email')
    .describe('Sender address for Brevo transactional email.'),
  PORT: z
    .string()
    .regex(/^\d+$/, 'PORT must be a valid number')
    .transform(Number) // string to number
    .refine((val) => val >= 1000 && val <= 65535, {
      message: 'PORT must be between 1000 and 65535',
    })
    .describe('Backend port setting (1000–65535); unused by the Worker.'),
  APIKEY: z
    .string()
    .min(1, 'APIKEY is required')
    .describe('Legacy test key; unused at runtime.'),
  APP_ENV: z
    .enum(['production', 'development'])
    .describe('Deployment mode; controls development behavior in auth flows.'),
  DB_SEEDING: z.string().describe('Database seeding flag; unused at runtime.'),
  DB_MIGRATING: z
    .string()
    .describe('Database migration flag; unused at runtime.'),
  TELEGRAM_BOT_TOKEN: z
    .string()
    .regex(/^\d+:[A-Za-z0-9_-]+$/)
    .optional()
    .describe('BotFather token for authenticating Telegram Bot API requests.'),
  TELEGRAM_WEBHOOK_SECRET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,256}$/)
    .optional()
    .describe(
      'Secret used to verify incoming Telegram webhook requests (1–256 characters).',
    ),
  TELEGRAM_BOT_USERNAME: z
    .string()
    .regex(/^[A-Za-z0-9_]{5,32}$/)
    .optional()
    .describe('Telegram bot username without @ (5–32 characters).'),
  TELEGRAM_LINKING_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .describe('Set to false to disable Telegram account linking.'),
  TELEGRAM_COACH_ENABLED: z
    .unknown()
    .optional()
    .describe('Set to true to enable the Telegram coach for the pilot owner.'),
  TELEGRAM_COACH_OWNER_USER_ID: z
    .unknown()
    .optional()
    .describe('Pravah user ID of the sole Telegram coach pilot owner.'),
  // The agent validates these separately so a bad setting disables only it.
  AGENT_ENABLED: z
    .unknown()
    .optional()
    .describe(
      'Set to true to enable the agent when its configuration is valid.',
    ),
  AGENT_API_KEY: z
    .unknown()
    .optional()
    .describe('Secret API key for the agent’s model provider.'),
  AGENT_MODEL: z
    .unknown()
    .optional()
    .describe('Model ID for the agent. Currently supports gpt-6-luna.'),
  AGENT_TIMEOUT_MS: z
    .unknown()
    .optional()
    .describe(
      'Deadline shared by both model calls in milliseconds (100–15,000).',
    ),
  AGENT_MAX_OUTPUT_TOKENS: z
    .unknown()
    .optional()
    .describe('Maximum output tokens per agent model call (96–512).'),
  AGENT_USER_DAILY_CALLS: z
    .unknown()
    .optional()
    .describe('Agent model call limit per user per UTC day (1–100).'),
  AGENT_DAILY_BUDGET_USD: z
    .unknown()
    .optional()
    .describe(
      'Daily spending cap across all users in USD. For example, 0.25 allows 25 cents per UTC day.',
    ),
  AGENT_INPUT_USD_PER_MILLION: z
    .unknown()
    .optional()
    .describe(
      'Provider price in USD per million input tokens. Enter 0.10 for Luna at standard rates.',
    ),
  AGENT_OUTPUT_USD_PER_MILLION: z
    .unknown()
    .optional()
    .describe(
      'Provider price in USD per million output tokens. Enter 0.50 for Luna at standard rates.',
    ),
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
