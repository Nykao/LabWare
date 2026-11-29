import {
  addPcbToProject,
  addSchematicToProject,
  applySchematicOperations,
  commitSchematicWrite,
  computeBoardPlacementLayout,
  ConcurrencyConflictError,
  createKicadProject,
  exportPcbSvg,
  generateFirmwareStarter,
  generatePcbStackupOptions,
  isSchematicLockedByKicad,
  KicadCliError,
  listWorkspaceProjects,
  openKicadProject,
  parseKicadNetlist,
  readBreadboardGuide,
  restoreProjectSnapshot,
  SchematicEngineError,
  setLockedComponentRefs,
  setProjectNotes,
  watchSchematicOnDisk,
  type SchematicOperation,
} from '@labware/core';
import {
  AddPcbRequestSchema,
  AddSchematicRequestSchema,
  ApplyOpsRequestSchema,
  BreadboardGenerateRequestSchema,
  CloneProjectRequestSchema,
  CreateProjectRequestSchema,
  FirmwareStarterRequestSchema,
  OpenProjectRequestSchema,
  PcbGenerateRequestSchema,
  RestoreSnapshotRequestSchema,
  UpdateLocksRequestSchema,
  UpdateNotesRequestSchema,
} from '@labware/core/contracts';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import fs from 'node:fs/promises';
import path from 'node:path';
import { generateBreadboardGuide } from '../breadboard/breadboardGenerator.js';
import type { ServerContext } from '../models/serverContext.js';
import {
  buildOpenProjectResponse,
  cloneGitRepositoryToWorkspace,
  ensureStarterPcbLayout,
  GitCloneError,
} from '../services/projectService.js';
import { mapKicadErrorStatus, parseJsonBody } from './httpErrors.js';

export function createProjectController(ctx: ServerContext) {
  return {
    listProjects: async (c: Context) => {
      const projects = await listWorkspaceProjects(ctx.config.workspaceDir);
      return c.json({ workspaceDir: ctx.config.workspaceDir, projects });
    },

    createProject: async (c: Context) => {
      const parsed = await parseJsonBody(c, CreateProjectRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const created = await createKicadProject({
          workspaceDir: ctx.config.workspaceDir,
          name: parsed.data.name,
          title: parsed.data.title?.trim() || parsed.data.name,
        });
        const payload = await buildOpenProjectResponse(ctx, created.schPath);
        return c.json(payload, 201);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const status = message.includes('already exists') ? 409 : 400;
        return c.json({ error: message }, status);
      }
    },

    cloneProject: async (c: Context) => {
      const parsed = await parseJsonBody(c, CloneProjectRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const cloned = await cloneGitRepositoryToWorkspace({
          workspaceDir: ctx.config.workspaceDir,
          repoUrl: parsed.data.repoUrl,
          name: parsed.data.name,
          branch: parsed.data.branch,
        });
        const payload = await buildOpenProjectResponse(ctx, cloned.primarySchPath);
        return c.json(
          {
            ...payload,
            clonedRepo: {
              repoUrl: cloned.repoUrl,
              slug: cloned.slug,
              projectDir: cloned.projectDir,
              discoveredSchematics: cloned.discoveredSchematics,
              initializedBlank: cloned.initializedBlank,
            },
          },
          201,
        );
      } catch (err) {
        if (err instanceof GitCloneError) {
          return c.json({ error: err.message }, err.status);
        }
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    addSchematic: async (c: Context) => {
      const parsed = await parseJsonBody(c, AddSchematicRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const created = await addSchematicToProject({
          projectDir: parsed.data.projectDir,
          name: parsed.data.name,
          title: parsed.data.title?.trim() || parsed.data.name,
        });
        const payload = await buildOpenProjectResponse(ctx, created.schPath);
        return c.json(payload, 201);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const status = message.includes('already exists') ? 409 : 400;
        return c.json({ error: message }, status);
      }
    },

    addPcb: async (c: Context) => {
      const parsed = await parseJsonBody(c, AddPcbRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const created = await addPcbToProject({
          projectDir: parsed.data.projectDir,
          name: parsed.data.name,
        });
        try {
          const dirFiles = await fs.readdir(parsed.data.projectDir);
          const primarySch =
            dirFiles.find((f) => f === `${path.basename(parsed.data.projectDir)}.kicad_sch`) ??
            dirFiles.find((f) => f.endsWith('.kicad_sch'));
          if (primarySch) {
            await ensureStarterPcbLayout(ctx, {
              schPath: path.join(parsed.data.projectDir, primarySch),
              pcbPath: created.pcbPath,
              force: true,
            });
          }
        } catch {
          // Keep blank .kicad_pcb if schematic has no parts yet
        }
        return c.json(created, 201);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const status = message.includes('already exists') ? 409 : 400;
        return c.json({ error: message }, status);
      }
    },

    openProject: async (c: Context) => {
      const parsed = await parseJsonBody(c, OpenProjectRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const payload = await buildOpenProjectResponse(ctx, parsed.data.schPath);
        return c.json(payload);
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    applyOps: async (c: Context) => {
      const parsed = await parseJsonBody(c, ApplyOpsRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const { schPath, expectedSha256, operations, summary } = parsed.data;
      try {
        const [opened, symbolIndex] = await Promise.all([
          openKicadProject(schPath),
          ctx.getSymbolIndex(),
        ]);
        if (opened.sha256 !== expectedSha256) {
          throw new ConcurrencyConflictError(opened.schPath, expectedSha256, opened.sha256);
        }
        const applied = await applySchematicOperations(
          opened.source,
          operations as unknown as SchematicOperation[],
          symbolIndex,
          {
            projectName: opened.name,
            lockedRefs: opened.state.lockedRefs,
          },
        );
        const committed = await commitSchematicWrite({
          schPath: opened.schPath,
          newSource: applied.source,
          expectedSha256,
          source: 'op',
          summary: summary?.trim() || applied.changes.join('; '),
        });
        const kicadOutOfSync = await isSchematicLockedByKicad(committed.opened.schPath);
        const refreshed = await buildOpenProjectResponse(ctx, committed.opened.schPath);
        return c.json({
          ...refreshed,
          changes: applied.changes,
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
        if (err instanceof SchematicEngineError) {
          const status = err.code === 'LOCK_CONFLICT' || err.code === 'DUPLICATE_REF' ? 409 : 400;
          return c.json(
            { error: err.message, code: err.code, lockedRefs: err.lockedRefs ?? [] },
            status,
          );
        }
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 500);
      }
    },

    restoreSnapshot: async (c: Context) => {
      const parsed = await parseJsonBody(c, RestoreSnapshotRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const restored = await restoreProjectSnapshot(
          parsed.data.schPath,
          parsed.data.snapshotId,
        );
        const kicadOutOfSync = await isSchematicLockedByKicad(restored.opened.schPath);
        const refreshed = await buildOpenProjectResponse(ctx, restored.opened.schPath);
        return c.json({
          ...refreshed,
          restoredSnapshot: restored.restoredSnapshot,
          kicadOutOfSync,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    updateNotes: async (c: Context) => {
      const parsed = await parseJsonBody(c, UpdateNotesRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const state = await setProjectNotes(parsed.data.schPath, parsed.data.notes);
        return c.json({
          notes: state.notes ?? '',
          notesUpdatedAt: state.notesUpdatedAt ?? null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    updateLocks: async (c: Context) => {
      const parsed = await parseJsonBody(c, UpdateLocksRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const state = await setLockedComponentRefs(parsed.data.schPath, parsed.data.lockedRefs);
        return c.json({ lockedRefs: state.lockedRefs });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    watchProject: async (c: Context) => {
      const schPath = (c.req.query('schPath') ?? '').trim();
      if (!schPath) {
        return c.json({ error: 'schPath query param is required' }, 400);
      }
      return streamSSE(c, async (stream) => {
        let closed = false;
        const watcher = watchSchematicOnDisk(schPath, (event) => {
          if (closed) return;
          void stream.writeSSE({
            event: 'schematic_changed',
            data: JSON.stringify(event),
          });
        });

        const heartbeat = setInterval(() => {
          if (closed) return;
          void stream.writeSSE({ event: 'ping', data: String(Date.now()) });
        }, 15_000);

        stream.onAbort(() => {
          closed = true;
          clearInterval(heartbeat);
          watcher.close();
        });

        await stream.writeSSE({
          event: 'watching',
          data: JSON.stringify({ schPath: path.resolve(schPath) }),
        });

        await new Promise<void>((resolve) => {
          stream.onAbort(() => resolve());
        });
      });
    },

    generatePcb: async (c: Context) => {
      const parsed = await parseJsonBody(c, PcbGenerateRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const prep = await ensureStarterPcbLayout(ctx, {
          schPath: parsed.data.schPath,
          pcbPath: parsed.data.pcbPath,
          force: parsed.data.force !== false,
        });
        const svgOut = await exportPcbSvg(prep.pcbPath, { cliPath: ctx.config.kicadCliPath });
        return c.json({
          pcbPath: prep.pcbPath,
          generated: prep.generated,
          ...(prep.compiledMeta ?? {}),
          svg: svgOut.svg,
          durationMs: svgOut.durationMs,
        });
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    getPcbSvg: async (c: Context) => {
      const pcbPathQuery = (c.req.query('pcbPath') ?? '').trim();
      const schPathQuery = (c.req.query('schPath') ?? '').trim();
      if (!pcbPathQuery && !schPathQuery) {
        return c.json({ error: 'pcbPath or schPath query param is required' }, 400);
      }
      try {
        let targetPcb = pcbPathQuery ? path.resolve(pcbPathQuery) : '';
        let autoGenerated = false;
        let compiledMeta = null;

        if (schPathQuery) {
          const prep = await ensureStarterPcbLayout(ctx, {
            schPath: schPathQuery,
            pcbPath: targetPcb || undefined,
            force: false,
          });
          targetPcb = prep.pcbPath;
          autoGenerated = prep.generated;
          compiledMeta = prep.compiledMeta;
        } else if (targetPcb) {
          const companionSch = targetPcb.replace(/\.kicad_pcb$/i, '.kicad_sch');
          try {
            await fs.access(companionSch);
            const prep = await ensureStarterPcbLayout(ctx, {
              schPath: companionSch,
              pcbPath: targetPcb,
              force: false,
            });
            autoGenerated = prep.generated;
            compiledMeta = prep.compiledMeta;
          } catch {
            // Standalone PCB
          }
        }

        const svgOut = await exportPcbSvg(targetPcb, { cliPath: ctx.config.kicadCliPath });
        return c.json({
          pcbPath: targetPcb,
          autoGenerated,
          ...(compiledMeta ?? {}),
          svg: svgOut.svg,
          durationMs: svgOut.durationMs,
        });
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    computeBoardPlacement: async (c: Context) => {
      const parsed = await parseJsonBody(c, OpenProjectRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const opened = await openKicadProject(parsed.data.schPath);
        const netlistOut = await ctx.analysisCache.getNetlist(opened.schPath, opened.sha256);
        const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
        const layout = computeBoardPlacementLayout(opened.parsed.symbols, parsedNetlist);
        return c.json(layout);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    generateFirmware: async (c: Context) => {
      const parsed = await parseJsonBody(c, FirmwareStarterRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const opened = await openKicadProject(parsed.data.schPath);
        const netlistOut = await ctx.analysisCache.getNetlist(opened.schPath, opened.sha256);
        const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
        const starter = generateFirmwareStarter({
          projectName: opened.name,
          symbols: opened.parsed.symbols,
          netlist: parsedNetlist,
          framework: parsed.data.framework,
        });
        return c.json(starter);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    getPcbAdvisor: async (c: Context) => {
      const parsed = await parseJsonBody(c, OpenProjectRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      try {
        const opened = await openKicadProject(parsed.data.schPath);
        const netlistOut = await ctx.analysisCache.getNetlist(opened.schPath, opened.sha256);
        const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
        const advisor = generatePcbStackupOptions(opened.parsed.symbols, parsedNetlist);
        return c.json(advisor);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    getBreadboardGuide: async (c: Context) => {
      const schPath = (c.req.query('schPath') ?? '').trim();
      if (!schPath) {
        return c.json({ error: 'schPath query param is required' }, 400);
      }
      try {
        const [opened, guide] = await Promise.all([
          openKicadProject(schPath),
          readBreadboardGuide(schPath),
        ]);
        return c.json({
          guide,
          isStale: Boolean(guide && guide.schematicSha256 !== opened.sha256),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },

    generateBreadboard: async (c: Context) => {
      const parsed = await parseJsonBody(c, BreadboardGenerateRequestSchema);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const body = parsed.data;
      try {
        const result = await generateBreadboardGuide({
          schPath: body.schPath,
          transport: ctx.transport,
          kicadCliPath: ctx.config.kicadCliPath,
          model: body.model?.trim() || undefined,
          effort: body.effort,
          scope: body.scope === 'partial' ? 'partial' : 'full',
          sectionId: body.sectionId?.trim() || undefined,
          targetRefs: body.targetRefs,
          userInstruction: body.userInstruction?.trim() || undefined,
        });
        return c.json(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message }, 400);
      }
    },
  };
}
