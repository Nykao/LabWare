import type { Hono } from 'hono';
import { createDebugController } from '../controllers/debugController.js';
import type { ServerContext } from '../models/serverContext.js';

export function registerDebugRoutes(app: Hono, ctx: ServerContext): void {
  const ctrl = createDebugController(ctx);
  app.get('/api/debug/report', ctrl.getReport);
  app.post('/api/debug/ai-diagnose', ctrl.aiDiagnose);
}
