import { AiDiagnoseRequestSchema } from '@labware/core/contracts';
import type { Context } from 'hono';
import { diagnoseFailureWithAi } from '../debug/debugLogger.js';
import type { ServerContext } from '../models/serverContext.js';
import { parseJsonBody } from './httpErrors.js';

export function createDebugController(ctx: ServerContext) {
  return {
    getReport: async (c: Context) => {
      const schPath = (c.req.query('schPath') ?? '').trim() || undefined;
      const runId = (c.req.query('runId') ?? '').trim() || undefined;
      const limit = Number.parseInt(c.req.query('limit') ?? '6', 10) || 6;
      const kicad = await ctx.detectKicad(ctx.config.kicadCliPath).catch(() => null);
      const report = await ctx.debugLogger.buildMarkdownReport({
        schPath,
        runId,
        limit,
        kicadVersion: kicad?.version ?? 'unknown',
        defaultModel: ctx.transport.defaultModel,
        kicadCliPath: ctx.config.kicadCliPath,
      });
      return c.json(report);
    },

    aiDiagnose: async (c: Context) => {
      const parsed = await parseJsonBody(c, AiDiagnoseRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const body = parsed.data;
      try {
        const kicad = await ctx.detectKicad(ctx.config.kicadCliPath).catch(() => null);
        const out = await diagnoseFailureWithAi({
          logger: ctx.debugLogger,
          transport: ctx.transport,
          schPath: body.schPath?.trim() || undefined,
          runId: body.runId?.trim() || undefined,
          errorMessage: body.errorMessage?.trim() || undefined,
          prompt: body.prompt?.trim() || undefined,
          kicadCliPath: ctx.config.kicadCliPath,
          kicadVersion: kicad?.version ?? 'unknown',
          model: body.model?.trim() || undefined,
        });
        return c.json(out);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },
  };
}
