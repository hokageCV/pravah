import { createRequire } from 'node:module';

const requireBackend = createRequire(
  new URL('../../backend/package.json', import.meta.url),
);
const { createClient } = requireBackend('@libsql/client') as {
  createClient: (options: { url: string; authToken: string }) => {
    execute: (query: {
      sql: string;
      args: (string | number)[];
    }) => Promise<{ rowsAffected: number }>;
    close: () => void;
  };
};

/** Change only a fixture in the database owned by the E2E runner. */
export async function seedInactiveHabit(
  id: number,
  createdAt: string,
): Promise<void> {
  if (process.env.PRAVAH_E2E !== 'true') {
    throw new Error('Database fixtures require the disposable E2E runner');
  }

  const db = createClient({
    url: 'http://127.0.0.1:8080',
    authToken: 'local-e2e-token',
  });
  try {
    const result = await db.execute({
      sql: 'UPDATE habits SET created_at = ?, is_active = 0 WHERE id = ?',
      args: [createdAt, id],
    });
    if (result.rowsAffected !== 1)
      throw new Error(`Habit fixture ${id} not found`);
  } finally {
    db.close();
  }
}
