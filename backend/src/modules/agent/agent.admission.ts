import { eq, sql } from 'drizzle-orm';
import type { createDb } from '@/db';
import { agentReservations, users } from '@/db/schema';
import {
  type AgentConfig,
  estimatedCost,
  inputTokenReserve,
} from './agent.config';

export async function reserveModelCall(
  db: ReturnType<typeof createDb>,
  config: AgentConfig,
  userId: number,
): Promise<number | null | 'disabled'> {
  const reserve = estimatedCost(
    config,
    inputTokenReserve,
    config.AGENT_MAX_OUTPUT_TOKENS,
  );
  // One statement on the shared SQLite primary. The UTC budget day comes from
  // the database clock, independent of request start time or Worker isolate.
  const result = await db.run(sql`
    INSERT INTO ${agentReservations} (day, user_id, reserved_micro_usd)
    SELECT CURRENT_DATE, ${userId}, ${reserve}
    WHERE EXISTS (
      SELECT 1 FROM ${users} WHERE id = ${userId} AND coach_access = 'approved'
    ) AND (
      SELECT COUNT(*) FROM ${agentReservations}
      WHERE day = CURRENT_DATE AND user_id = ${userId}
    ) < ${config.AGENT_USER_DAILY_CALLS}
    AND (
      SELECT COALESCE(SUM(reserved_micro_usd), 0) FROM ${agentReservations}
      WHERE day = CURRENT_DATE
    ) + ${reserve} <= ${config.dailyBudgetMicroUsd}
  `);
  if (result.rowsAffected === 1) return reserve;
  // Distinguish a mid-run revocation from a budget denial without adding a
  // round trip to successful calls.
  const user = await db
    .select({ access: users.coachAccess })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return user?.access === 'approved' ? null : 'disabled';
}
