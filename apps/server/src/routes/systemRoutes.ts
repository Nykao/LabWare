import type { Hono } from 'hono';
import { createSystemController } from '../controllers/systemController.js';
import type { ServerContext } from '../models/serverContext.js';

export function registerSystemRoutes(app: Hono, ctx: ServerContext): void {
  const ctrl = createSystemController(ctx);
  app.get('/api/health', ctrl.getHealth);
  app.get('/api/models', ctrl.getModels);
  app.get('/api/settings', ctrl.getSettings);
  app.post('/api/settings/api-key', ctrl.updateApiKey);
}
