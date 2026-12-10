import type { AppBindings } from '@/lib/types';
import handleCors from '@/middlewares/cors';
import pinoLogger from '@/middlewares/logger';
import ValidateEnv from '@/middlewares/validate-env';
import { Hono } from 'hono';
import { notFound, serveEmojiFavicon } from 'stoker/middlewares';

export default function createApp() {
  const app = new Hono<AppBindings>({ strict: false });

  app.use('*', ValidateEnv);
  app.use('*', handleCors);

  app.use(serveEmojiFavicon('🍀'));
  app.use(pinoLogger);

  app.notFound(notFound);

  return app;
}
