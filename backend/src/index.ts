import app from './app';
import type { EnvType } from './env';
import {
  REMINDER_CRON,
  sendDailyReminders,
} from './modules/telegram/telegram.reminders';
import { pruneTelegramData } from './modules/telegram/telegram.store';

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: EnvType) {
    if (event.cron === REMINDER_CRON) {
      try {
        await sendDailyReminders(env, new Date(event.scheduledTime));
      } catch {
        throw new Error('Telegram daily reminder job failed');
      }
      return;
    }
    try {
      await pruneTelegramData(env);
    } catch {
      console.error('Telegram data pruning failed');
    }
  },
};
