import app from './app';
import { createDb } from './db';
import type { EnvType } from './env';
import { pruneExpiredAgentRuns } from './modules/agent/agent.run-store';
import {
  REMINDER_CRON,
  sendDailyReminders,
} from './modules/telegram/telegram.reminders';
import {
  pruneExpiredCoachTickets,
  pruneTelegramData,
} from './modules/telegram/telegram.store';

const DAILY_PRUNE_CRON = '17 3 * * *';
const AGENT_PRUNE_CRON = '*/15 * * * *';

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: EnvType) {
    if (event.cron === AGENT_PRUNE_CRON) {
      const db = createDb(env);
      try {
        await pruneExpiredAgentRuns(db);
        await pruneExpiredCoachTickets(db);
      } catch {
        throw new Error('Agent data pruning failed');
      } finally {
        db.$client.close();
      }
      return;
    }
    if (event.cron === REMINDER_CRON) {
      try {
        await sendDailyReminders(env, new Date(event.scheduledTime));
      } catch {
        throw new Error('Telegram daily reminder job failed');
      }
      return;
    }
    if (event.cron !== DAILY_PRUNE_CRON) return;
    try {
      await pruneTelegramData(env);
    } catch {
      console.error('Telegram data pruning failed');
    }
  },
};
