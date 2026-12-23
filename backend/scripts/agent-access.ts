import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { Hono } from 'hono';
import { sign } from 'hono/jwt';
import { createDb } from '../src/db';
import { users } from '../src/db/schema';
import type { AppBindings } from '../src/lib/types';
import agentRoutes from '../src/modules/agent/agent.routes';
import authRoutes from '../src/modules/auth/auth.routes';
import { fixtureEnv } from './agent-fixture-data';

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-agent-access-'));
  const env = {
    ...fixtureEnv(`file:${join(directory, 'data.sqlite')}`),
    AGENT_ENABLED: 'false',
  };
  const db = createDb(env);
  const app = new Hono<AppBindings>()
    .route('/auth', authRoutes)
    .route('/agent', agentRoutes);
  const request = (path: string, token?: string, body?: object | string) =>
    app.request(
      path,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      },
      env,
    );
  const access = '/agent/access';
  const reviewPath = `${access}/review`;
  const pending = `${access}/requests?status=pending&after=0`;
  const approved = `${access}/requests?status=approved&after=0`;
  const findUser = (id: number) =>
    db.select().from(users).where(eq(users.id, id)).get();
  const jwtSecret = env.JWT_SECRET;
  assert(jwtSecret);

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await db.insert(users).values({
      id: 1,
      username: 'reviewer',
      email: 'reviewer@example.test',
      password: 'synthetic',
      role: 'admin',
    });
    const admin = await sign({ userId: 1 }, jwtSecret, 'HS256');
    const resetToken = await sign(
      {
        userId: 1,
        purpose: 'password-reset',
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      jwtSecret,
      'HS256',
    );
    const disclosure = await (await request('/agent/disclosure')).json<{
      version: string;
    }>();
    const optIn = { disclosureVersion: disclosure.version };
    const adminDecision = { userId: 1, requestedAt: 1, decision: 'approve' };
    for (const token of [undefined, resetToken]) {
      assert.equal((await request(access, token)).status, 401);
      assert.equal((await request(access, token, optIn)).status, 401);
      assert.equal((await request(pending, token)).status, 401);
      assert.equal(
        (await request(reviewPath, token, adminDecision)).status,
        401,
      );
    }

    const signup = await request('/auth/signup', undefined, {
      username: 'applicant',
      email: 'applicant@example.test',
      password: 'synthetic-password',
      role: 'admin',
      coachAccess: 'approved',
      coachRequestedAt: 123,
      emailVerified: true,
    });
    assert.equal(signup.status, 201);
    const {
      token: applicant,
      user: { id: userId },
    } = await signup.json<{ token: string; user: { id: number } }>();
    const status = async (token: string) => {
      const response = await request(access, token);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      return response.json();
    };
    assert.deepEqual(await status(applicant), {
      status: 'none',
      available: false,
      isAdmin: false,
    });
    assert.deepEqual(await status(admin), {
      status: 'none',
      isAdmin: true,
      available: false,
    });
    assert.equal((await request(pending, applicant)).status, 403);
    assert.equal(
      (await request(reviewPath, applicant, adminDecision)).status,
      403,
    );
    assert.equal(
      (await request(access, applicant, { ...optIn, userId: 1 })).status,
      422,
    );
    assert.equal(
      (await request(access, applicant, { ...optIn, status: 'approved' }))
        .status,
      422,
    );
    assert.equal(
      (await request(access, applicant, { disclosureVersion: 'obsolete' }))
        .status,
      422,
    );
    assert.equal((await request(access, applicant, '{')).status, 400);
    assert.equal((await findUser(userId))?.coachRequestedAt, null);
    assert.equal(
      (await request(`${access}/requests?status=revoked`, admin)).status,
      400,
    );
    for (const cursor of ['-1', '1.5', '9007199254740992']) {
      assert.equal(
        (
          await request(
            `${access}/requests?status=pending&after=${cursor}`,
            admin,
          )
        ).status,
        400,
      );
    }

    const fixedTime = Date.now();
    const clock = mock.method(Date, 'now', () => fixedTime);
    try {
      const attempts = await Promise.all([
        request(access, applicant, optIn),
        request(access, applicant, optIn),
      ]);
      assert.deepEqual(
        attempts.map((response) => response.status).sort(),
        [200, 409],
      );
      const accepted = attempts.find((response) => response.ok);
      assert(accepted);
      assert.deepEqual(await accepted.json(), { status: 'pending' });
      assert.deepEqual(await status(applicant), {
        status: 'pending',
        available: false,
        isAdmin: false,
      });
      assert.deepEqual(await status(admin), {
        status: 'none',
        isAdmin: true,
        available: false,
      });
      const firstList = await request(pending, admin);
      assert.equal(firstList.status, 200);
      assert.equal(firstList.headers.get('Cache-Control'), 'no-store');
      assert.deepEqual(await firstList.json(), {
        requests: [
          {
            userId,
            username: 'applicant',
            email: 'applicant@example.test',
            emailVerified: false,
            requestedAt: fixedTime,
          },
        ],
        nextAfter: null,
      });
      const decide = (decision: string, requestedAt: number) =>
        request(reviewPath, admin, { userId, requestedAt, decision });
      assert.equal((await decide('approve', fixedTime - 1)).status, 409);
      assert.equal((await decide('revoke', fixedTime)).status, 409);
      assert.equal(
        (
          await request(reviewPath, admin, {
            userId,
            requestedAt: fixedTime,
            decision: 'approve',
            role: 'admin',
          })
        ).status,
        422,
      );
      const rejected = await decide('reject', fixedTime);
      assert.equal(rejected.status, 200);
      assert.deepEqual(await rejected.json(), { status: 'rejected' });
      assert.equal((await request(access, applicant, optIn)).status, 200);
      assert.equal((await findUser(userId))?.coachRequestedAt, fixedTime + 1);
      assert.equal((await decide('approve', fixedTime)).status, 409);
      assert.equal((await request(access, applicant, optIn)).status, 409);
      assert.equal((await findUser(userId))?.coachRequestedAt, fixedTime + 1);
      const approvedResponse = await decide('approve', fixedTime + 1);
      assert.equal(approvedResponse.status, 200);
      assert.deepEqual(await approvedResponse.json(), { status: 'approved' });
      const approvedList = await (await request(approved, admin)).json<{
        requests: { userId: number }[];
      }>();
      assert.deepEqual(
        approvedList.requests.map((row) => row.userId),
        [userId],
      );
      assert.equal((await request(access, applicant, optIn)).status, 409);
      assert.equal((await decide('reject', fixedTime + 1)).status, 409);
      const revoked = await decide('revoke', fixedTime + 1);
      assert.equal(revoked.status, 200);
      assert.deepEqual(await revoked.json(), { status: 'revoked' });
      assert.equal((await request(access, applicant, optIn)).status, 200);
      assert.equal((await findUser(userId))?.coachRequestedAt, fixedTime + 2);
      assert.equal((await decide('approve', fixedTime + 1)).status, 409);

      assert.equal((await request(access, admin, optIn)).status, 200);
      const selfReview = await request(reviewPath, admin, {
        ...adminDecision,
        requestedAt: fixedTime,
      });
      assert.equal(selfReview.status, 200);
      assert.deepEqual(await status(admin), {
        status: 'approved',
        isAdmin: true,
        available: false,
      });
      env.AGENT_ENABLED = 'true';
      assert.deepEqual(await status(admin), {
        status: 'approved',
        isAdmin: true,
        available: true,
      });
      assert.deepEqual(await status(applicant), {
        status: 'pending',
        isAdmin: false,
        available: false,
      });
      env.AGENT_ENABLED = 'false';
    } finally {
      clock.mock.restore();
    }

    await db.insert(users).values(
      Array.from({ length: 55 }, (_, index) => ({
        username: `queued-${index}`,
        email: `queued-${index}@example.test`,
        password: 'synthetic',
        coachAccess: 'pending' as const,
        coachRequestedAt: fixedTime,
      })),
    );
    const expectedIds = (
      await db
        .select({ userId: users.id })
        .from(users)
        .where(eq(users.coachAccess, 'pending'))
        .orderBy(users.id)
    ).map((row) => row.userId);
    const listed: number[] = [];
    let after: number | null = 0;
    for (let page = 0; page < expectedIds.length && after !== null; page++) {
      const response = await request(
        `${access}/requests?status=pending&after=${after}`,
        admin,
      );
      assert.equal(response.status, 200);
      const { requests, nextAfter } = await response.json<{
        requests: { userId: number }[];
        nextAfter: number | null;
      }>();
      assert(requests.length > 0 && requests.length <= 25);
      listed.push(...requests.map((row) => row.userId));
      if (nextAfter !== null) assert.equal(nextAfter, listed.at(-1));
      after = nextAfter;
    }
    assert.deepEqual(listed, expectedIds);
    assert.equal(after, null);

    await db.update(users).set({ role: 'user' }).where(eq(users.id, 1));
    assert.deepEqual(await status(admin), {
      status: 'approved',
      isAdmin: false,
      available: false,
    });
    assert.equal((await request(pending, admin)).status, 403);
    assert.equal(
      (
        await request(reviewPath, admin, {
          userId,
          requestedAt: fixedTime + 2,
          decision: 'approve',
        })
      ).status,
      403,
    );
    assert.equal((await findUser(userId))?.coachAccess, 'pending');
    console.log('Coach access HTTP regression checks passed.');
  } finally {
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
