import app from './app';
import type { EnvType } from './env';
import { pruneTelegramData } from './modules/telegram/telegram.store';

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: EnvType) {
    try {
      await pruneTelegramData(env);
    } catch {
      console.error('Telegram data pruning failed');
    }
  },
};
