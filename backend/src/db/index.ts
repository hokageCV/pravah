import { drizzle } from 'drizzle-orm/libsql';
import type { EnvType } from '@/env';

import * as schema from './schema';

export function createDb(env: EnvType) {
  const db = drizzle({
    connection: {
      url: env.DATABASE_URL,
      authToken: env.DATABASE_AUTH_TOKEN,
    },
    casing: 'snake_case',
    schema,
  });

  return db;
}

export type DbTransaction = Parameters<
  Parameters<ReturnType<typeof createDb>['transaction']>[0]
>[0];
