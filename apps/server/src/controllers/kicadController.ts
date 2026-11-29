import {
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicPdf,
  exportSchematicSvg,
  KicadCliError,
  listInstalledKicadDemoSchematics,
  openInKicad,
  openInPcbnew,
  runKicadErc,
  type SymbolSourceKind,
} from '@labware/core';
import {
  KicadOpenPcbRequestSchema,
  KicadSchPathRequestSchema,
} from '@labware/core/contracts';
import type { Context } from 'hono';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ServerContext } from '../models/serverContext.js';
import { ensureStarterPcbLayout } from '../services/projectService.js';
import { renderSymbolPreviewSvg } from '../services/symbolPreviewService.js';
import { mapKicadErrorStatus, parseJsonBody } from './httpErrors.js';

export function createKicadController(ctx: ServerContext) {
  return {
    listDemos: async (c: Context) => {
      const demos = await listInstalledKicadDemoSchematics(20);
      return c.json({ demos });
    },

    inspectSchematic: async (c: Context) => {
      const parsed = await parseJsonBody(c, KicadSchPathRequestSchema);
      if (!parsed.ok) {
        return c.json({ error: parsed.error, code: 'INVALID_SCHEMATIC_PATH' }, 400);
      }
      const schPath = parsed.data.schPath;
      try {
        const cliOpts = { cliPath: ctx.config.kicadCliPath };
        const [erc, svg, bom, netlist] = await Promise.all([
          runKicadErc(schPath, cliOpts),
          exportSchematicSvg(schPath, undefined, cliOpts),
          exportSchematicBom(schPath, undefined, cliOpts),
          exportSchematicNetlist(schPath, undefined, cliOpts),
        ]);
        return c.json({
          sourcePath: erc.sourcePath,
          erc,
          svg: {
            durationMs: svg.durationMs,
            files: svg.files.map((f) => ({ name: f.name, svg: f.svg })),
          },
          bom: {
            durationMs: bom.durationMs,
            csv: bom.csv,
            rows: bom.rows,
          },
          netlist: {
            durationMs: netlist.durationMs,
            bytes: netlist.bytes,
            lineCount: netlist.lineCount,
          },
        });
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json(
            { error: err.message, code: err.code, stderr: err.stderr ?? null },
            mapKicadErrorStatus(err),
          );
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
      }
    },

    exportPdf: async (c: Context): Promise<Response> => {
      const parsed = await parseJsonBody(c, KicadSchPathRequestSchema);
      if (!parsed.ok) {
        return c.json({ error: parsed.error, code: 'INVALID_SCHEMATIC_PATH' }, 400);
      }
      const schPath = parsed.data.schPath;
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-pdf-'));
      try {
        const baseName =
          path.basename(schPath, '.kicad_sch').replace(/[^a-zA-Z0-9._-]/g, '_') || 'schematic';
        const outPath = path.join(tmpDir, `${baseName}.pdf`);
        await exportSchematicPdf(schPath, outPath, { cliPath: ctx.config.kicadCliPath });
        const pdfBytes = await fs.readFile(outPath);
        return new Response(new Uint8Array(pdfBytes), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${baseName}.pdf"`,
            'Content-Length': String(pdfBytes.byteLength),
          },
        });
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    },

    openSchematicInKicad: async (c: Context) => {
      const parsed = await parseJsonBody(c, KicadSchPathRequestSchema);
      if (!parsed.ok) {
        return c.json({ error: parsed.error, code: 'INVALID_SCHEMATIC_PATH' }, 400);
      }
      try {
        const result = await openInKicad(parsed.data.schPath);
        return c.json(result);
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
      }
    },

    openPcbInKicad: async (c: Context) => {
      const parsed = await parseJsonBody(c, KicadOpenPcbRequestSchema);
      if (!parsed.ok) {
        return c.json({ error: parsed.error, code: 'INVALID_SCHEMATIC_PATH' }, 400);
      }
      const body = parsed.data;
      const targetPath = (body.pcbPath ?? body.schPath ?? '').trim();
      try {
        let generatedStarterLayout = false;
        const candidateSch =
          body.schPath?.trim() ||
          (targetPath.toLowerCase().endsWith('.kicad_sch')
            ? targetPath
            : targetPath.replace(/\.kicad_pcb$/i, '.kicad_sch'));
        try {
          await fs.access(candidateSch);
          const prep = await ensureStarterPcbLayout(ctx, {
            schPath: candidateSch,
            pcbPath: body.pcbPath?.trim() || undefined,
            force: false,
          });
          generatedStarterLayout = prep.generated;
        } catch {
          // Companion schematic not found; proceed to open existing pcbPath
        }
        const result = await openInPcbnew(targetPath);
        return c.json({ ...result, generatedStarterLayout });
      } catch (err) {
        if (err instanceof KicadCliError) {
          return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
        }
        const message = err instanceof Error ? err.message : String(err);
        return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
      }
    },

    getSymbolStats: async (c: Context) => {
      const idx = await ctx.getSymbolIndex();
      return c.json(idx.getStats());
    },

    searchSymbols: async (c: Context) => {
      const idx = await ctx.getSymbolIndex();
      const query = c.req.query('q') ?? '';
      const library = c.req.query('library') ?? undefined;
      const rawSource = c.req.query('sourceKind');
      const sourceKind: SymbolSourceKind | undefined =
        rawSource === 'official-kicad' || rawSource === 'labware-maker' ? rawSource : undefined;
      const limitRaw = Number.parseInt(c.req.query('limit') ?? '40', 10);
      const limit = Number.isFinite(limitRaw) ? limitRaw : 40;
      const results = idx.searchSymbols({ query, library, sourceKind, limit });
      return c.json({ count: results.length, results });
    },

    getSymbolDetail: async (c: Context) => {
      const libId = (c.req.query('libId') ?? '').trim();
      if (!libId || !libId.includes(':')) {
        return c.json({ error: 'libId query param in "Library:Symbol" format is required' }, 400);
      }
      const idx = await ctx.getSymbolIndex();
      const detail = await idx.getSymbol(libId);
      if (!detail) {
        return c.json({ error: `Symbol "${libId}" not found in indexed KiCad libraries` }, 404);
      }
      const includeSvg = c.req.query('preview') !== '0';
      const { previewSvg, previewError } = includeSvg
        ? await renderSymbolPreviewSvg(ctx, libId, detail)
        : { previewSvg: null, previewError: null };
      return c.json({ symbol: detail, previewSvg, previewError });
    },
  };
}
