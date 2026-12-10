import { zValidator } from '@hono/zod-validator';
import type { z } from 'zod';

// Keep the existing 422 response shape while exposing validated JSON input to hc.
export function jsonInput<T extends z.ZodTypeAny>(
  schema: T,
  errorMessage = 'Required fields missing',
) {
  return zValidator('json', schema, (result, c) => {
    if (!result.success) return c.json({ error: errorMessage }, 422);
  });
}
