import { z } from 'zod';
import type { EnvType } from '@/env';
import { createHabitAnalysis } from '@/modules/agent/agent.analysis';
import { runDeadline } from '@/modules/agent/agent.deadline';
import { renderAnalysis } from '@/modules/agent/agent.observations';
import { editTelegramReply } from './telegram.bot';
import {
  type CoachActor,
  type ConfirmedTelegramCoach,
  getTelegramCoachTicketUser,
} from './telegram.coach';
import { nowInSeconds } from './telegram.store';

const analyze = createHabitAnalysis();
const unavailable = 'Habit analysis is unavailable.';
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
});

function formatWindow(label: string, period: z.infer<typeof window>) {
  const { from, through, loggedDays, eligibleDays, daysByLevel } = period;
  return `${label} (${from} to ${through} UTC): ${loggedDays}/${eligibleDays} eligible dates logged (A: ${daysByLevel.A}, B: ${daysByLevel.B}, C: ${daysByLevel.C}).`;
}

function renderTelegramAnalysis(env: EnvType, habitId: number, body: unknown) {
  const parsed = analysisFacts.safeParse(body);
  if (!parsed.success) return unavailable;
  const { facts } = parsed.data;
  const { observation, limitation } = renderAnalysis(facts);
  const frontend = new URL(env.FRONTEND_URLS.split(',')[0].trim());
  const link =
    frontend.protocol === 'https:' || frontend.protocol === 'http:'
      ? new URL(`/habits/${habitId}`, frontend.origin).href
      : null;
  return [
    observation.text,
    formatWindow('Recent', facts.recent),
    formatWindow('Prior', facts.prior),
    limitation,
    ...(link ? [`Habit details: ${link}`] : []),
  ].join('\n\n');
}

export async function runTelegramCoach(
  env: EnvType,
  token: string,
  actor: CoachActor,
  messageId: number,
  confirmation: ConfirmedTelegramCoach,
) {
  // Independent of the request signal. The agent has its own shorter budget;
  // leave time for the final access check and one Telegram edit.
  const deadline = runDeadline(new AbortController().signal, 25_000);
  const { input, requestKey, ticketId, userId } = confirmation;
  const getUser = () =>
    getTelegramCoachTicketUser(
      env,
      actor,
      { id: ticketId, status: 'confirmed', habitId: input.habitId },
      nowInSeconds(),
    );
  try {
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
      });
      text =
        outcome.kind === 'pending'
          ? 'Habit analysis did not finish. No result is available yet.'
          : renderTelegramAnalysis(env, input.habitId, outcome.body);
    } catch {
      // The result and provider errors are never logged or sent verbatim.
    }

    if ((await deadline.wait(getUser))?.id !== userId) return;
    await editTelegramReply(
      token,
      actor.chatId,
      messageId,
      { text },
      AbortSignal.any([deadline.signal, AbortSignal.timeout(5_000)]),
    );
  } catch {
    console.warn('Telegram habit analysis task failed');
  }
}
