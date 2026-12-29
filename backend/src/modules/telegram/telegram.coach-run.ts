import { and, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createDb } from '@/db';
import { agentRuns, telegramCoachTickets } from '@/db/schema';
import type { EnvType } from '@/env';
import { createHabitAnalysis } from '@/modules/agent/agent.analysis';
import { runDeadline } from '@/modules/agent/agent.deadline';
import {
  clarificationCode,
  groundObservation,
  renderAnalysis,
} from '@/modules/agent/agent.observations';
import { editTelegramReply } from './telegram.bot';
import {
  type CoachActor,
  type ConfirmedTelegramCoach,
  coachEditAvailable,
  coachEditClock,
  getTelegramCoachTicketUser,
  telegramCoachControls,
} from './telegram.coach';
import { nowInSeconds } from './telegram.store';

const analyze = createHabitAnalysis();
const unavailable = 'Habit analysis is unavailable.';
const running =
  'Analysis was requested. If no result appears, tap Retry to check or continue this same analysis.';
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().min(0).max(7);
const window = z.object({
  from: date,
  through: date,
  eligibleDays: count,
  partialHistory: z.boolean(),
  loggedDays: count,
  daysByLevel: z.object({ A: count, B: count, C: count }),
});
const analysisFacts = z.object({
  source: z.enum(['model', 'facts']),
  facts: z.object({ recent: window, prior: window }),
  scaleBack: z.unknown().optional(),
  clarificationCode: z.unknown().optional(),
});

function formatWindow(label: string, period: z.infer<typeof window>) {
  const { from, through, loggedDays, eligibleDays, daysByLevel } = period;
  if (eligibleDays === 0)
    return `${label} (${from} to ${through} UTC): no eligible dates; the habit had not been created yet.`;
  return `${label} (${from} to ${through} UTC): ${loggedDays}/${eligibleDays} eligible dates logged (A: ${daysByLevel.A}, B: ${daysByLevel.B}, C: ${daysByLevel.C}).`;
}

function renderTelegramAnalysis(env: EnvType, habitId: number, body: unknown) {
  const parsed = analysisFacts.safeParse(body);
  if (!parsed.success) return unavailable;
  const { facts, source } = parsed.data;
  const baseline = renderAnalysis(facts);
  const code = clarificationCode
    .nullable()
    .safeParse(parsed.data.clarificationCode);
  const grounded =
    source === 'model' && code.success
      ? groundObservation(facts, {
          observation: baseline.observation.code,
          evidence: ['prior', 'recent'],
          clarification: code.data,
        })
      : null;
  const { observation, scaleBack, limitation, clarification } = grounded
    ? renderAnalysis(facts, grounded.clarification)
    : baseline;
  const frontend = new URL(env.FRONTEND_URLS.split(',')[0].trim());
  const link =
    frontend.protocol === 'https:' || frontend.protocol === 'http:'
      ? new URL(`/habits/${habitId}`, frontend.origin).href
      : null;
  return [
    grounded ? observation.text : `Factual fallback: ${observation.text}`,
    // Recompute from counts, but preserve older saved replies without this field.
    ...(scaleBack && parsed.data.scaleBack !== undefined ? [scaleBack] : []),
    formatWindow('Recent', facts.recent),
    formatWindow('Prior', facts.prior),
    limitation,
    ...(clarification ? [`Reflection: ${clarification}`] : []),
    ...(link ? [`Habit details: ${link}`] : []),
  ].join('\n\n');
}

export async function runTelegramCoach(
  env: EnvType,
  token: string,
  actor: CoachActor,
  confirmation: ConfirmedTelegramCoach,
) {
  // Independent of the request signal. The agent has its own shorter budget;
  // leave time to publish controls, recheck access, and edit the result.
  const deadline = runDeadline(new AbortController().signal, 28_000);
  const { input, requestKey, ticketId, userId, messageId, mode } = confirmation;
  const scope = and(
    eq(telegramCoachTickets.id, ticketId),
    eq(telegramCoachTickets.userId, userId),
    eq(telegramCoachTickets.habitId, input.habitId),
    eq(telegramCoachTickets.botMessageId, messageId),
    eq(telegramCoachTickets.status, 'confirmed'),
    eq(telegramCoachTickets.disclosureVersion, input.disclosureVersion),
    gt(telegramCoachTickets.expiresAt, sql`unixepoch()`),
  );
  const getUser = () =>
    getTelegramCoachTicketUser(
      env,
      actor,
      {
        id: ticketId,
        status: 'confirmed',
        habitId: input.habitId,
        disclosureVersion: input.disclosureVersion,
        messageId,
      },
      nowInSeconds(),
    );
  const db = createDb(env);
  async function storedResult() {
    const run = await db
      .select({ result: agentRuns.result })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.userId, userId),
          eq(agentRuns.requestKey, requestKey),
          gt(agentRuns.expiresAt, coachEditClock),
        ),
      )
      .get();
    return run?.result
      ? renderTelegramAnalysis(env, input.habitId, run.result.body)
      : undefined;
  }

  // Serialize edits with deletion. An uncertain edit keeps its lease until
  // expiry rather than letting a delete overtake a possibly in-flight result.
  async function edit(text: string | (() => Promise<string>)) {
    const editDeadline = runDeadline(deadline.signal, 10_000);
    const [lease] = await editDeadline.wait(() =>
      db
        .update(telegramCoachTickets)
        .set({ editLeaseUntil: sql`${coachEditClock} + 12000` })
        .where(and(scope, coachEditAvailable))
        .returning({ until: telegramCoachTickets.editLeaseUntil }),
    );
    if (lease?.until == null) return false;
    let keepLease = false;
    try {
      const message =
        typeof text === 'string' ? text : await editDeadline.wait(text);
      if ((await editDeadline.wait(getUser))?.id !== userId) return false;
      keepLease = true;
      const delivered = await editTelegramReply(
        token,
        actor.chatId,
        messageId,
        telegramCoachControls(ticketId, message),
        AbortSignal.any([editDeadline.signal, AbortSignal.timeout(5_000)]),
      );
      keepLease = !delivered;
      return delivered;
    } finally {
      if (!keepLease && !deadline.expired()) {
        const until = lease.until;
        await deadline.wait(() =>
          db
            .update(telegramCoachTickets)
            .set({ editLeaseUntil: null })
            .where(and(scope, eq(telegramCoachTickets.editLeaseUntil, until))),
        );
      }
    }
  }
  try {
    if (mode === 'restore') {
      // A stale Confirm button may only repair delivery, never start work.
      await edit(async () => (await storedResult()) ?? running);
      return;
    }
    if (
      mode === 'start' &&
      !(await edit(async () => (await storedResult()) ?? running))
    )
      return;
    const user = await deadline.wait(getUser);
    if (user?.id !== userId) return;

    let text = unavailable;
    try {
      const outcome = await analyze({
        env,
        user,
        input,
        requestKey,
        signal: deadline.signal,
        authorizeModel: async () => (await getUser())?.id === userId,
        // Insertion and deletion serialize on SQLite. A task that was already
        // queued cannot recreate the run once its confirmed ticket is gone.
        createGuard: sql`exists (select 1 from ${telegramCoachTickets} where ${scope})`,
      });
      // A concurrent attempt may still deliver the result. Don't replace it
      // with a stale pending message; the controls are already visible.
      if (outcome.kind === 'pending') return;
      text = renderTelegramAnalysis(env, input.habitId, outcome.body);
    } catch {
      // The result and provider errors are never logged or sent verbatim.
    }

    await edit(async () => (await storedResult()) ?? text);
  } catch {
    console.warn('Telegram habit analysis task failed');
  } finally {
    db.$client.close();
  }
}
