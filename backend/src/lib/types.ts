import type { PinoLogger } from 'hono-pino';
import type { EnvType } from '@/env';

export type AppBindings = {
  Bindings: EnvType;
  Variables: {
    logger: PinoLogger;
    currentUser: typeof users.$inferSelect;
  };
};

import type { users } from '@/db/schema';
