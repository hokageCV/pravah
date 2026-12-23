import { createRequire } from 'node:module';

const requireBackend = createRequire(
  new URL('../../backend/package.json', import.meta.url),
);
const { createClient } = requireBackend('@libsql/client') as {
  createClient: (options: { url: string; authToken: string }) => {
    execute: (query: {
      sql: string;
      args: (string | number)[];
    }) => Promise<{ rowsAffected: number; rows: Record<string, unknown>[] }>;
    close: () => void;
  };
};

async function executeFixture(sql: string, args: (string | number)[]) {
  if (process.env.PRAVAH_E2E !== 'true') {
    throw new Error('Database fixtures require the disposable E2E runner');
  }

  const db = createClient({
    url: 'http://127.0.0.1:8080',
    authToken: 'local-e2e-token',
  });
  try {
    return await db.execute({ sql, args });
  } finally {
    db.close();
  }
}

export async function seedInactiveHabit(
  id: number,
  createdAt: string,
): Promise<void> {
  const result = await executeFixture(
    'UPDATE habits SET created_at = ?, is_active = 0 WHERE id = ?',
    [createdAt, id],
  );
  if (result.rowsAffected !== 1)
    throw new Error(`Habit fixture ${id} not found`);
}

export async function seedAdmin(email: string): Promise<void> {
  const result = await executeFixture(
    "UPDATE users SET role = 'admin' WHERE email = ?",
    [email],
  );
  if (result.rowsAffected !== 1) throw new Error('Admin fixture not found');
}

export async function approveCoach(email: string) {
  const result = await executeFixture(
    "UPDATE users SET coach_access = 'approved', coach_requested_at = unixepoch() * 1000 WHERE email = ?",
    [email],
  );
  if (result.rowsAffected !== 1) throw new Error('Coach fixture not found');
}

export async function coachCounts(email: string) {
  const { rows } = await executeFixture(
    `SELECT
      (SELECT count(*) FROM agent_runs WHERE user_id = users.id) AS runs,
      (SELECT count(*) FROM agent_reservations WHERE user_id = users.id) AS reservations,
      (SELECT count(*) FROM goals JOIN habits ON habits.id = goals.habit_id WHERE habits.user_id = users.id) AS goals,
      (SELECT count(*) FROM habit_logs JOIN habits ON habits.id = habit_logs.habit_id WHERE habits.user_id = users.id) AS logs
     FROM users WHERE email = ?`,
    [email],
  );
  return rows[0];
}

export async function seedTelegramLink(email: string): Promise<void> {
  const result = await executeFixture(
    `INSERT INTO telegram_links (user_id, telegram_user_id, created_at)
     SELECT id, id, unixepoch() FROM users WHERE email = ?`,
    [email],
  );
  if (result.rowsAffected !== 1)
    throw new Error('Account for Telegram fixture not found');
}
