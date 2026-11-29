import {
  commitSchematicWrite,
  ConcurrencyConflictError,
  isSchematicLockedByKicad,
  KicadCliError,
  saveProjectBlueprint,
} from '@labware/core';
import {
  AssistantRequestSchema,
  GenerateRequestSchema,
  ProposalActionRequestSchema,
} from '@labware/core/contracts';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { runAssistantPipeline, type AssistantMode } from '../assistant/orchestrator.js';
import { runGenerationPipeline } from '../generator/orchestrator.js';
import type { SystemArchitectureSpec } from '../generator/schemas.js';
import type { ServerContext } from '../models/serverContext.js';
import { buildOpenProjectResponse } from '../services/projectService.js';
import { mapKicadErrorStatus, parseJsonBody } from './httpErrors.js';

const TERMINAL_RUN_EVENTS = new Set([
  'completed',
  'result',
  'assistant_applied',
  'error',
  'safety_declined',
  'architecture_proposed',
  'architecture_proposal',
  'proposed',
  'assistant_proposal',
  'assistant_answer',
  'conflict',
]);

function streamTrackedRun(
  c: Context,
  ctx: ServerContext,
  runId: string,
  pipelinePromise: Promise<void>,
) {
  return streamSSE(c, async (stream) => {
    let closed = false;
    let writeChain: Promise<void> = Promise.resolve();
    const sendEvent = (eventName: string, payload: unknown): Promise<void> => {
      if (closed) return writeChain;
      writeChain = writeChain.then(async () => {
        if (closed) return;
        try {
          await stream.writeSSE({
            event: eventName,
            data: JSON.stringify(payload),
          });
        } catch {
          closed = true;
        }
      });
      return writeChain;
    };

    const startedAt = Date.now();
    const heartbeat = setInterval(() => {
      if (closed) return;
      void sendEvent('heartbeat', {
        type: 'heartbeat',
        runId,
        elapsedMs: Date.now() - startedAt,
      });
    }, 5_000);

    const unsub = ctx.runRegistry.subscribe(runId, (ev) => {
      void sendEvent(ev.eventName, ev.payload);
    });
    stream.onAbort(() => {
      closed = true;
      clearInterval(heartbeat);
      unsub();
    });

    for (const ev of ctx.runRegistry.getBufferedEvents(runId)) {
      void sendEvent(ev.eventName, ev.payload);
    }

    try {
      await Promise.race([
        pipelinePromise,
        new Promise<void>((resolve) => {
          stream.onAbort(() => resolve());
        }),
      ]);
    } finally {
      clearInterval(heartbeat);
      unsub();
    }
    await writeChain;
  });
}

export function createAgentController(ctx: ServerContext) {
  return {
    getActiveRun: async (c: Context) => {
      const run = await ctx.runRegistry.getLatestRun();
      return c.json({ run });
    },

    cancelRun: (c: Context) => {
      const runId = c.req.param('runId') ?? '';
      const result = ctx.runRegistry.cancelRun(runId);
      return c.json(result, result.status === 'not_found' ? 404 : 200);
    },

    streamRun: async (c: Context) => {
      const runId = c.req.param('runId') ?? '';
      const existing = ctx.runRegistry.getRun(runId);
      if (!existing) {
        return c.json({ error: `Run "${runId}" not found` }, 404);
      }

      return streamSSE(c, async (stream) => {
        let writeChain: Promise<void> = Promise.resolve();
        let closed = false;
        const send = (eventName: string, payload: unknown) => {
          if (closed) return;
          writeChain = writeChain.then(async () => {
            if (closed) return;
            try {
              await stream.writeSSE({
                event: eventName,
                data: JSON.stringify(payload),
              });
            } catch {
              closed = true;
            }
          });
        };

        for (const ev of ctx.runRegistry.getBufferedEvents(runId)) {
          send(ev.eventName, ev.payload);
        }

        const current = ctx.runRegistry.getRun(runId);
        if (!current || current.status !== 'running') {
          await writeChain;
          return;
        }

        await new Promise<void>((resolve) => {
          const unsub = ctx.runRegistry.subscribe(runId, (ev) => {
            send(ev.eventName, ev.payload);
            if (TERMINAL_RUN_EVENTS.has(ev.eventName)) {
              unsub();
              resolve();
            }
          });
          stream.onAbort(() => {
            closed = true;
            unsub();
            resolve();
          });
        });

        await writeChain;
      });
    },

    generateSchematic: async (c: Context) => {
      const parsed = await parseJsonBody(c, GenerateRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const body = parsed.data;
      const stagedPlan = body.architecturePlanId?.trim()
        ? ctx.architectureStore.get(body.architecturePlanId.trim())
        : null;
      const prompt = (body.prompt ?? stagedPlan?.prompt ?? '').trim();
      if (!prompt) {
        return c.json({ error: 'prompt is required' }, 400);
      }
      const approvedArchitecture =
        (body.approvedArchitecture as SystemArchitectureSpec | undefined) ??
        stagedPlan?.architecture;
      if (body.architecturePlanId?.trim() && stagedPlan) {
        ctx.architectureStore.delete(body.architecturePlanId.trim());
      }

      const trackedRun = ctx.runRegistry.startRun({
        kind: 'generate',
        prompt,
        mode: body.planFirst && !approvedArchitecture ? 'plan-first' : 'generate',
      });

      const runStartMs = performance.now();
      const runSignal = ctx.runRegistry.getAbortSignal(trackedRun.runId);
      const pipelinePromise = (async () => {
        let lastSchPath: string | undefined;
        let lastModelUsed: string | undefined;
        let lastFallbackUsed = false;
        let ercAfter: { errors: number; warnings: number } | undefined;
        try {
          const symbolIndex = await ctx.getSymbolIndex();
          const hasYouTubeUrl = /(?:youtube\.com\/|youtu\.be\/)/i.test(
            `${prompt} ${body.specUrl ?? ''}`,
          );
          await runGenerationPipeline({
            prompt,
            workspaceDir: ctx.config.workspaceDir,
            symbolIndex,
            transport: ctx.transport,
            architectureStore: ctx.architectureStore,
            kicadCliPath: ctx.config.kicadCliPath,
            model: body.model?.trim() || undefined,
            effort: body.effort,
            bomText: body.bomText,
            specUrl: body.specUrl,
            image: body.image,
            customRules: body.customRules,
            planFirst: Boolean(body.planFirst) && !approvedArchitecture,
            approvedArchitecture,
            userTweaks: body.userTweaks,
            signal: runSignal,
            deadlineMs: Date.now() + (hasYouTubeUrl ? 180_000 : 110_000),
            onEvent: (ev) => {
              if (ev.type === 'result') {
                lastSchPath = String(ev.project.schPath ?? '');
                lastModelUsed = ev.telemetry.model;
                lastFallbackUsed = Boolean(ev.telemetry.fallbackUsed);
                ercAfter = {
                  errors: ev.validation.errorCount,
                  warnings: ev.validation.warningCount,
                };
              }
              ctx.runRegistry.recordEvent(trackedRun.runId, ev.type, ev);
            },
          });
          await ctx.debugLogger.log({
            runId: trackedRun.runId,
            kind: 'generate',
            schPath: lastSchPath,
            prompt,
            mode: body.planFirst && !approvedArchitecture ? 'plan-first' : 'generate',
            editPath: 'generate',
            modelRequested: body.model?.trim() || ctx.transport.defaultModel,
            modelUsed: lastModelUsed,
            fallbackUsed: lastFallbackUsed,
            durationMs: Math.round(performance.now() - runStartMs),
            status: ercAfter && ercAfter.errors > 0 ? 'warn' : 'ok',
            ercAfter,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const isCancelled = Boolean(runSignal?.aborted) || /cancelled by user/i.test(message);
          if (!isCancelled) {
            ctx.runRegistry.recordEvent(trackedRun.runId, 'error', { type: 'error', message });
          }
          await ctx.debugLogger.log({
            runId: trackedRun.runId,
            kind: 'generate',
            schPath: lastSchPath,
            prompt,
            mode: body.planFirst && !approvedArchitecture ? 'plan-first' : 'generate',
            editPath: 'generate',
            modelRequested: body.model?.trim() || ctx.transport.defaultModel,
            durationMs: Math.round(performance.now() - runStartMs),
            status: isCancelled ? 'cancelled' : 'error',
            errorMessage: message,
            errorStack: err instanceof Error ? err.stack : undefined,
          });
        }
      })();

      return streamTrackedRun(c, ctx, trackedRun.runId, pipelinePromise);
    },

    runAssistant: async (c: Context) => {
      const parsed = await parseJsonBody(c, AssistantRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const body = parsed.data;
      const rawMode = (body.mode ?? 'auto').trim().toLowerCase();
      const mode: AssistantMode =
        rawMode === 'review' || rawMode === 'ask' ? rawMode : 'auto';

      const trackedRun = ctx.runRegistry.startRun({
        kind: 'assistant',
        prompt: body.prompt,
        mode,
        schPath: body.schPath,
      });

      const runStartMs = performance.now();
      const runSignal = ctx.runRegistry.getAbortSignal(trackedRun.runId);
      const pipelinePromise = (async () => {
        let lastModelUsed: string | undefined;
        let lastFallbackUsed = false;
        let lastFallbackEvents: string[] | undefined;
        let ercBefore: { errors: number; warnings: number } | undefined;
        let ercAfter: { errors: number; warnings: number } | undefined;
        let changesSummary: string[] | undefined;
        let status: 'ok' | 'warn' | 'error' | 'cancelled' = 'ok';
        let loggedError: string | undefined;
        try {
          const symbolIndex = await ctx.getSymbolIndex();
          await runAssistantPipeline({
            schPath: body.schPath,
            prompt: body.prompt,
            mode,
            expectedSha256: body.expectedSha256?.trim() || undefined,
            model: body.model?.trim() || undefined,
            effort: body.effort,
            image: body.image,
            customRules: body.customRules,
            symbolIndex,
            transport: ctx.transport,
            proposalStore: ctx.proposalStore,
            kicadCliPath: ctx.config.kicadCliPath,
            signal: runSignal,
            deadlineMs: Date.now() + 65_000,
            onEvent: (ev) => {
              if (ev.type === 'assistant_applied') {
                lastModelUsed = ev.telemetry.model;
                lastFallbackUsed = Boolean(ev.telemetry.fallbackUsed);
                lastFallbackEvents = ev.telemetry.fallbackEvents;
                ercBefore = { errors: ev.beforeErrorCount, warnings: 0 };
                ercAfter = {
                  errors: ev.afterErrorCount,
                  warnings: ev.validation.warningCount,
                };
                changesSummary = ev.changes;
                if (ev.afterErrorCount > 0) status = 'warn';
              } else if (ev.type === 'assistant_answer') {
                lastModelUsed = ev.telemetry.model;
                lastFallbackUsed = Boolean(ev.telemetry.fallbackUsed);
                lastFallbackEvents = ev.telemetry.fallbackEvents;
              } else if (ev.type === 'assistant_proposal') {
                lastModelUsed = ev.telemetry.model;
                lastFallbackUsed = Boolean(ev.telemetry.fallbackUsed);
                lastFallbackEvents = ev.telemetry.fallbackEvents;
                changesSummary = ev.proposal.changes;
              } else if (ev.type === 'conflict' || ev.type === 'error') {
                status = 'error';
                loggedError = ev.message;
              }
              ctx.runRegistry.recordEvent(trackedRun.runId, ev.type, ev);
            },
          });
          await ctx.debugLogger.log({
            runId: trackedRun.runId,
            kind: 'assistant',
            schPath: body.schPath,
            baseSha256: body.expectedSha256?.trim() || undefined,
            prompt: body.prompt,
            mode,
            editPath:
              lastModelUsed === 'local-exact-edit'
                ? 'exact-local'
                : mode === 'ask'
                  ? 'ask'
                  : 'delta',
            modelRequested: body.model?.trim() || ctx.transport.defaultModel,
            modelUsed: lastModelUsed,
            fallbackUsed: lastFallbackUsed,
            fallbackEvents: lastFallbackEvents,
            durationMs: Math.round(performance.now() - runStartMs),
            status,
            ercBefore,
            ercAfter,
            changesSummary,
            errorMessage: loggedError,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const isCancelled = Boolean(runSignal?.aborted) || /cancelled by user/i.test(message);
          if (!isCancelled) {
            ctx.runRegistry.recordEvent(trackedRun.runId, 'error', { type: 'error', message });
          }
          await ctx.debugLogger.log({
            runId: trackedRun.runId,
            kind: 'assistant',
            schPath: body.schPath,
            baseSha256: body.expectedSha256?.trim() || undefined,
            prompt: body.prompt,
            mode,
            modelRequested: body.model?.trim() || ctx.transport.defaultModel,
            durationMs: Math.round(performance.now() - runStartMs),
            status: isCancelled ? 'cancelled' : 'error',
            errorMessage: message,
            errorStack: err instanceof Error ? err.stack : undefined,
          });
        }
      })();

      return streamTrackedRun(c, ctx, trackedRun.runId, pipelinePromise);
    },

    applyProposal: async (c: Context) => {
      const parsed = await parseJsonBody(c, ProposalActionRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const proposal = ctx.proposalStore.get(parsed.data.proposalId);
      if (!proposal) {
        return c.json(
          { error: 'Proposal not found or expired. Re-run the assistant on the latest schematic.' },
          404,
        );
      }
      try {
        const committed = await commitSchematicWrite({
          schPath: proposal.schPath,
          newSource: proposal.stagedSource,
          expectedSha256: proposal.baseSha256,
          source: 'ai-edit',
          summary: proposal.summary,
        });
        if (proposal.updatedBlueprint) {
          await saveProjectBlueprint(
            proposal.schPath,
            proposal.updatedBlueprint,
            committed.opened.sha256,
          );
        }
        ctx.proposalStore.delete(parsed.data.proposalId);
        const kicadOutOfSync = await isSchematicLockedByKicad(committed.opened.schPath);
        const refreshed = await buildOpenProjectResponse(ctx, committed.opened.schPath);
        return c.json({
          ...refreshed,
          changes: proposal.changes,
          summary: proposal.summary,
          snapshot: committed.snapshot,
          kicadOutOfSync,
        });
      } catch (err) {
        if (err instanceof ConcurrencyConflictError) {
          return c.json(
            {
              error: err.message,
              code: err.code,
              expectedSha256: err.expectedSha256,
              actualSha256: err.actualSha256,
            },
            409,
          );
        }
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 500);
      }
    },

    discardProposal: async (c: Context) => {
      const body = (await c.req.json().catch(() => ({}))) as { proposalId?: string };
      const proposalId = (body.proposalId ?? '').trim();
      if (proposalId) ctx.proposalStore.delete(proposalId);
      return c.json({ ok: true });
    },
  };
}
