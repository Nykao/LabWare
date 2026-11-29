import type { Hono } from 'hono';
import { createAgentController } from '../controllers/agentController.js';
import type { ServerContext } from '../models/serverContext.js';

export function registerAgentRoutes(app: Hono, ctx: ServerContext): void {
  const ctrl = createAgentController(ctx);
  app.get('/api/runs/active', ctrl.getActiveRun);
  app.post('/api/runs/:runId/cancel', ctrl.cancelRun);
  app.get('/api/runs/:runId/stream', ctrl.streamRun);
  app.post('/api/generate', ctrl.generateSchematic);
  app.post('/api/assistant', ctrl.runAssistant);
  app.post('/api/assistant/apply-proposal', ctrl.applyProposal);
  app.post('/api/assistant/discard-proposal', ctrl.discardProposal);
}
