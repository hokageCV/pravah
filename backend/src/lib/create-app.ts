import { Hono } from 'hono';
import { except } from 'hono/combine';
import { notFound, serveEmojiFavicon } from 'stoker/middlewares';
import type { AppBindings } from '@/lib/types';
import handleCors from '@/middlewares/cors';
import pinoLogger from '@/middlewares/logger';
import ValidateEnv from '@/middlewares/validate-env';

export default function createApp() {
  const app = new Hono<AppBindings>({ strict: false });

  app.use('*', ValidateEnv);
  app.use('*', handleCors);

  app.use(serveEmojiFavicon('🍀'));
  app.use(except(['/telegram/*', '/agent', '/agent/*'], pinoLogger));

  app.notFound(notFound);

  return app;
}
