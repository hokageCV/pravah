import { sql } from 'drizzle-orm';
import type { createDb } from '@/db';
import { agentReservations } from '@/db/schema';
import {
  type AgentConfig,
  estimatedCost,
  inputTokenReserve,
} from './agent.config';

export async function reserveModelCall(
  db: ReturnType<typeof createDb>,
  config: AgentConfig,
  userId: number,
) {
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
    WHERE (
      SELECT COUNT(*) FROM ${agentReservations}
      WHERE day = CURRENT_DATE AND user_id = ${userId}
    ) < ${config.AGENT_USER_DAILY_CALLS}
    AND (
      SELECT COALESCE(SUM(reserved_micro_usd), 0) FROM ${agentReservations}
      WHERE day = CURRENT_DATE
    ) + ${reserve} <= ${config.AGENT_DAILY_BUDGET_MICRO_USD}
  `);
  return result.rowsAffected === 1 ? reserve : null;
}
