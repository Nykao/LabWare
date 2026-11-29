import type { Hono } from 'hono';
import { createTerminalController } from '../controllers/terminalController.js';
import type { ServerContext } from '../models/serverContext.js';

export function registerTerminalRoutes(app: Hono, ctx: ServerContext): void {
  const ctrl = createTerminalController(ctx);
  app.post('/api/terminal/run', ctrl.runCommand);
}
