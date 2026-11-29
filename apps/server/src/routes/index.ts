import type { Hono } from 'hono';
import type { ServerContext } from '../models/serverContext.js';
import { registerAgentRoutes } from './agentRoutes.js';
import { registerDebugRoutes } from './debugRoutes.js';
import { registerKicadRoutes } from './kicadRoutes.js';
import { registerProjectRoutes } from './projectRoutes.js';
import { registerSystemRoutes } from './systemRoutes.js';
import { registerTerminalRoutes } from './terminalRoutes.js';

export function registerRoutes(app: Hono, ctx: ServerContext): void {
  registerSystemRoutes(app, ctx);
  registerKicadRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerAgentRoutes(app, ctx);
  registerDebugRoutes(app, ctx);
  registerTerminalRoutes(app, ctx);
}
