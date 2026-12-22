import assert from 'node:assert/strict';
import { inArray } from 'drizzle-orm';
import type { createDb } from '../src/db';
import { habits } from '../src/db/schema';

export async function runMatchFixtures(
  db: ReturnType<typeof createDb>,
  request: (input: unknown, actor?: number | null) => Promise<Response>,
) {
  const ids = [101, 102, 103, 104, 105, 106];
  await db
    .insert(habits)
    .values(ids.map((id) => ({ id, userId: 1, name: `Workout ${id}` })));
  try {
    assert.equal((await request({ name: ' ' })).status, 400);
    assert.equal((await request({ name: 'foreign', userId: 2 })).status, 400);
    assert.equal((await request({ name: 'workout' }, null)).status, 401);
    for (const name of ['foreign', 'inactive', '%', '_']) {
      const response = await request({ name });
      assert.equal(response.status, 200);
      const result = (await response.json()) as { matches: unknown[] };
      assert.deepEqual(result.matches, []);
    }
    const response = await request({ name: ' workout ' });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      matches: ids.slice(0, 5).map((id) => ({ id, name: `Workout ${id}` })),
      hasMore: true,
      clarification: 'Which habit did you mean?',
    });
    const unique = await request({ name: 'Workout 106' });
    assert.deepEqual(await unique.json(), {
      matches: [{ id: 106, name: 'Workout 106' }],
      hasMore: false,
      clarification: null,
    });
  } finally {
    await db.delete(habits).where(inArray(habits.id, ids));
  }
}
