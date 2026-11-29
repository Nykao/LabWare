import { TerminalRunRequestSchema } from '@labware/core/contracts';
import type { Context } from 'hono';
import type { ServerContext } from '../models/serverContext.js';
import { runSafeWorkspaceCommand } from '../services/terminalService.js';
import { parseJsonBody } from './httpErrors.js';

export function createTerminalController(ctx: ServerContext) {
  return {
    runCommand: async (c: Context) => {
      const parsed = await parseJsonBody(c, TerminalRunRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const result = await runSafeWorkspaceCommand(
        ctx,
        parsed.data.command,
        parsed.data.cwd,
      );
      return c.json(result);
    },
  };
}
