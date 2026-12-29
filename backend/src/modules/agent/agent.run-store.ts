import { and, eq, gt, inArray, lte, or, type SQL, sql } from 'drizzle-orm';
import { SERVICE_UNAVAILABLE } from 'stoker/http-status-codes';
import { z } from 'zod';
import type { createDb } from '@/db';
import { agentRuns, agentSteps } from '@/db/schema';
import { type AgentStep, type AgentStepEvent, redactStep } from './agent.steps';

type Db = ReturnType<typeof createDb>;
export type AgentRun = typeof agentRuns.$inferSelect;
type Lease = Pick<AgentRun, 'id' | 'version'>;

export const agentRunRetentionMs = 24 * 60 * 60 * 1000;
export const agentRunLeaseMs = 30_000;
export const maxAgentRunAttempts = 3;
// A rolling day can span two UTC admission windows of up to 100 calls.
export const maxStoredRunsPerOwner = 200;
const maxPruneBatch = 100;
const checkpointVersion = 1;

export const agentRequestKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,128}$/);
export const webAgentRequestKeySchema = agentRequestKeySchema.refine(
  (key) => !/^tc1:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key),
);

const checkpointSchema = z.strictObject({
  version: z.literal(checkpointVersion),
  remaining: z.strictObject({
    modelCalls: z.number().int().nonnegative(),
    toolCalls: z.number().int().nonnegative(),
  }),
  // Only the minimum resumable state (e.g. completed tool results) belongs
  // here. Build model context from the resubmitted question; do not save it.
  state: z.json(),
});
export type AgentRunCheckpoint = z.infer<typeof checkpointSchema>;
type ResultJson =
  | string
  | number
  | boolean
  | null
  | readonly ResultJson[]
  | { readonly [key: string]: ResultJson };
export type AgentRunResult = {
  status: number;
  body: ResultJson;
};

type Progress =
  | { status: 'running'; checkpoint: AgentRunCheckpoint }
  | { status: 'queued'; checkpoint: AgentRunCheckpoint; dueAt: number }
  | { status: 'completed' | 'failed'; result: AgentRunResult };

// The SQLite primary decides whether a lease is active, including if a write
// had to wait for another connection. A custom clock is for local fixtures.
function clock(now?: () => number) {
  return now
    ? sql<number>`${now()}`
    : sql<number>`CAST(unixepoch('subsec') * 1000 AS INTEGER)`;
}

export function createAgentRunStore(
  db: Db,
  userId: number,
  now?: () => number,
) {
  const ownedRun = (id: string) =>
    and(eq(agentRuns.userId, userId), eq(agentRuns.id, id));
  const ownedRequest = (key: string) =>
    and(eq(agentRuns.userId, userId), eq(agentRuns.requestKey, key));

  async function open({
    requestKey,
    inputFingerprint,
    checkpoint,
    createGuard,
  }: {
    requestKey: string;
    inputFingerprint: string;
    checkpoint: AgentRunCheckpoint;
    createGuard?: SQL;
  }) {
    // The caller supplies a fingerprint of the validated, canonical input.
    agentRequestKeySchema.parse(requestKey);
    z.string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(inputFingerprint);
    const time = clock(now);
    const id = crypto.randomUUID();
    // Limit even requests that will fail model admission. Check and insert
    // on the primary in one statement so concurrent opens cannot overfill it.
    await db.run(sql`
      INSERT INTO ${agentRuns}
        (id, user_id, request_key, input_fingerprint, status, checkpoint, due_at, expires_at)
      SELECT ${id}, ${userId}, ${requestKey}, ${inputFingerprint}, 'queued',
        ${JSON.stringify(checkpointSchema.parse(checkpoint))}, ${time}, ${time} + ${agentRunRetentionMs}
      WHERE (SELECT COUNT(*) FROM ${agentRuns} WHERE user_id = ${userId}) < ${maxStoredRunsPerOwner}
        AND (${createGuard ?? sql`1`})
      ON CONFLICT(user_id, request_key) DO NOTHING
    `);

    const [existing] = await db
      .select({ run: agentRuns, expired: lte(agentRuns.expiresAt, clock(now)) })
      .from(agentRuns)
      .where(ownedRequest(requestKey));
    // A concurrent deletion also fails closed; never recreate in this open.
    if (!existing) return { status: 'capacity' } as const;
    if (existing.expired) return { status: 'expired' } as const;
    if (existing.run.inputFingerprint !== inputFingerprint)
      return { status: 'conflict' } as const;
    if (existing.run.id === id)
      return { status: 'created', run: existing.run } as const;
    return { status: 'existing', run: existing.run } as const;
  }

  async function claim(id: string) {
    const time = clock(now);
    const canResume = sql`(${agentRuns.attempts} < ${maxAgentRunAttempts}
      AND json_extract(${agentRuns.checkpoint}, '$.version') = ${checkpointVersion})`;
    const failure: AgentRunResult = {
      status: SERVICE_UNAVAILABLE,
      body: { error: 'Habit analysis could not resume' },
    };
    const [run] = await db
      .update(agentRuns)
      .set({
        status: sql`CASE WHEN ${canResume} THEN 'running' ELSE 'failed' END`,
        attempts: sql`${agentRuns.attempts} + CASE WHEN ${canResume} THEN 1 ELSE 0 END`,
        version: sql`${agentRuns.version} + 1`,
        leaseUntil: sql`CASE WHEN ${canResume}
          THEN min(${time} + ${agentRunLeaseMs}, ${agentRuns.expiresAt}) END`,
        checkpoint: sql`CASE WHEN ${canResume} THEN ${agentRuns.checkpoint} END`,
        result: sql`CASE WHEN ${canResume} THEN NULL ELSE ${JSON.stringify(failure)} END`,
      })
      .where(
        and(
          ownedRun(id),
          gt(agentRuns.expiresAt, time),
          or(
            and(eq(agentRuns.status, 'queued'), lte(agentRuns.dueAt, time)),
            and(
              eq(agentRuns.status, 'running'),
              lte(agentRuns.leaseUntil, time),
            ),
          ),
        ),
      )
      .returning();
    if (!run) return { status: 'unavailable' } as const;
    if (run.status === 'failed') return { status: 'failed', run } as const;
    return { status: 'claimed', run } as const;
  }

  async function get(id: string) {
    const [existing] = await db
      .select({ run: agentRuns, expired: lte(agentRuns.expiresAt, clock(now)) })
      .from(agentRuns)
      .where(ownedRun(id));
    if (!existing) return { status: 'missing' } as const;
    if (existing.expired) return { status: 'expired' } as const;
    return { status: 'found', run: existing.run } as const;
  }

  // Pass the version returned by claim/the previous commit. A running commit
  // leaves the lease deadline unchanged; queued and terminal commits release it.
  async function commit(
    lease: Lease,
    progress: Progress,
    steps: readonly AgentStepEvent[] = [],
  ) {
    return db.transaction(async (tx) => {
      const time = clock(now);
      const [run] = await tx
        .update(agentRuns)
        .set({
          status: progress.status,
          checkpoint:
            'checkpoint' in progress
              ? checkpointSchema.parse(progress.checkpoint)
              : null,
          result: 'result' in progress ? progress.result : null,
          leaseUntil:
            progress.status === 'running' ? sql`${agentRuns.leaseUntil}` : null,
          dueAt:
            progress.status === 'queued'
              ? z.number().int().nonnegative().parse(progress.dueAt)
              : undefined,
          stepCount: sql`${agentRuns.stepCount} + ${steps.length}`,
          version: sql`${agentRuns.version} + 1`,
        })
        .where(
          and(
            ownedRun(lease.id),
            eq(agentRuns.status, 'running'),
            eq(agentRuns.version, lease.version),
            gt(agentRuns.leaseUntil, time),
            gt(agentRuns.expiresAt, time),
          ),
        )
        .returning();
      if (!run) return null;
      if (steps.length) {
        const first = run.stepCount - steps.length + 1;
        await tx.insert(agentSteps).values(
          steps.map((step, index) => ({
            runId: run.id,
            sequence: first + index,
            event: redactStep(step),
          })),
        );
      }
      return run;
    });
  }

  async function readSteps(id: string): Promise<AgentStep[]> {
    const rows = await db
      .select({ sequence: agentSteps.sequence, event: agentSteps.event })
      .from(agentSteps)
      .innerJoin(agentRuns, eq(agentRuns.id, agentSteps.runId))
      .where(and(ownedRun(id), gt(agentRuns.expiresAt, clock(now))))
      .orderBy(agentSteps.sequence);
    return rows.map(({ sequence, event }) => ({ ...event, sequence }));
  }

  // The client knows its request key even if the original connection dropped
  // before it received a run ID.
  async function cancel(requestKey: string) {
    const [run] = await db
      .update(agentRuns)
      .set({
        status: 'cancelled',
        checkpoint: null,
        leaseUntil: null,
        version: sql`${agentRuns.version} + 1`,
      })
      .where(
        and(
          ownedRequest(requestKey),
          gt(agentRuns.expiresAt, clock(now)),
          inArray(agentRuns.status, ['queued', 'running']),
        ),
      )
      .returning();
    return run ?? null;
  }

  async function remove(requestKey: string) {
    const result = await db.delete(agentRuns).where(ownedRequest(requestKey));
    return result.rowsAffected === 1;
  }

  return { open, claim, get, commit, readSteps, cancel, remove };
}

export async function pruneExpiredAgentRuns(
  db: Db,
  limit = maxPruneBatch,
  now?: () => number,
) {
  const size = z.number().int().min(1).max(maxPruneBatch).parse(limit);
  const expired = db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(lte(agentRuns.expiresAt, clock(now)))
    .orderBy(agentRuns.expiresAt, agentRuns.id)
    .limit(size);
  const result = await db
    .delete(agentRuns)
    .where(inArray(agentRuns.id, expired));
  return result.rowsAffected;
}
