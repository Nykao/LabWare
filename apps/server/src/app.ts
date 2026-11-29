import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createServerContext, type ServerDeps } from './models/serverContext.js';
import { registerRoutes } from './routes/index.js';

export type { ServerDeps };

export function createServerApp(deps: ServerDeps = {}) {
  const ctx = createServerContext(deps);
  const app = new Hono();

  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return 'http://127.0.0.1:5173';
        return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );

  registerRoutes(app, ctx);

  return { app, config: ctx.config, ctx };
}
