import type { LabWareHealthResponse } from '@labware/core';
import { ApiKeyUpdateRequestSchema } from '@labware/core/contracts';
import type { Context } from 'hono';
import { CURATED_GEMINI_MODELS, type AiEffortLevel } from '../gemini/client.js';
import type { ServerContext } from '../models/serverContext.js';
import { parseJsonBody } from './httpErrors.js';

export function createSystemController(ctx: ServerContext) {
  return {
    getHealth: async (c: Context) => {
      const shouldProbe = c.req.query('probe') === '1';
      const forceProbe = c.req.query('force') === '1';
      const [kicad, quota] = await Promise.all([
        ctx.detectKicad(ctx.config.kicadCliPath),
        shouldProbe && ctx.transport.probeQuota
          ? ctx.transport.probeQuota(forceProbe)
          : Promise.resolve(ctx.transport.getQuotaHealth?.()),
      ]);
      const payload: LabWareHealthResponse = {
        ok: true,
        version: '2.0.0-phase7',
        phase: 'Phase 7 · Full Antigravity AI Companion',
        workspaceDir: ctx.config.workspaceDir,
        kicad,
        gemini: {
          configured: ctx.transport.isConfigured,
          model: ctx.transport.defaultModel,
          proModel: ctx.transport.proModel,
          ...(quota ? { quota } : {}),
        },
      };
      return c.json(payload);
    },

    getModels: (c: Context) => {
      const models = [...CURATED_GEMINI_MODELS];
      if (
        ctx.transport.defaultModel &&
        !models.some((m) => m.id === ctx.transport.defaultModel)
      ) {
        models.unshift({
          id: ctx.transport.defaultModel,
          label: ctx.transport.defaultModel,
          tier: 'flash',
          description: 'Configured server default model (.env).',
        });
      }
      return c.json({
        defaultModel: ctx.transport.defaultModel,
        defaultEffort: 'high' as AiEffortLevel,
        models,
        efforts: [
          { id: 'minimal', label: 'Minimal (Fastest)' },
          { id: 'low', label: 'Low' },
          { id: 'medium', label: 'Medium (Balanced)' },
          { id: 'high', label: 'High (Default)' },
        ],
      });
    },

    getSettings: (c: Context) => {
      const keySummary = ctx.transport.getKeySummary?.() ?? {
        provider: 'gemini' as const,
        configured: ctx.transport.isConfigured,
        source: ctx.transport.isConfigured ? ('env' as const) : ('none' as const),
        maskedKey: null,
      };
      return c.json({
        llm: keySummary,
        supportedProviders: [
          {
            id: 'gemini',
            label: 'Google Gemini (Active)',
            live: true,
            keyPlaceholder: 'AIzaSy…',
            docsUrl: 'https://aistudio.google.com/apikey',
          },
        ],
      });
    },

    updateApiKey: async (c: Context) => {
      const parsed = await parseJsonBody(c, ApiKeyUpdateRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const body = parsed.data;
      const provider = (body.provider ?? 'gemini').trim().toLowerCase();
      if (provider !== 'gemini') {
        return c.json(
          { error: `Provider "${provider}" is not wired in this build. Use "gemini".` },
          400,
        );
      }
      if (!ctx.transport.setRuntimeApiKey) {
        return c.json({ error: 'Active transport does not support runtime API key updates.' }, 400);
      }
      if (body.clear) {
        ctx.transport.setRuntimeApiKey(null);
      } else {
        const key = (body.apiKey ?? '').trim();
        if (!key || key.length < 10) {
          return c.json(
            { error: 'Please provide a valid Gemini API key (at least 10 characters).' },
            400,
          );
        }
        ctx.transport.setRuntimeApiKey(key);
      }
      const quota = ctx.transport.probeQuota
        ? await ctx.transport.probeQuota(true)
        : ctx.transport.getQuotaHealth?.();
      return c.json({
        ok: true,
        quota,
        llm: ctx.transport.getKeySummary?.() ?? {
          provider: 'gemini',
          configured: ctx.transport.isConfigured,
          source: body.clear ? 'env' : 'custom',
          maskedKey: null,
        },
      });
    },
  };
}
