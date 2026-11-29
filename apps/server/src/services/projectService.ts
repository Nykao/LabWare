import {
  captureExternalKicadSnapshotIfChanged,
  compileBoardLayoutToKicadPcb,
  isBlankKicadPcb,
  openKicadProject,
  parseKicadNetlist,
} from '@labware/core';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerContext } from '../models/serverContext.js';

export async function buildOpenProjectResponse(ctx: ServerContext, schPath: string) {
  const { captured, undoSnapshotId, opened } = await captureExternalKicadSnapshotIfChanged(schPath);
  const { validation, svg, bom } = await ctx.analysisCache.getOpenArtifacts(
    opened.schPath,
    opened.sha256,
  );
  return {
    capturedExternalSnapshot: captured ? { ...captured, undoSnapshotId } : null,
    project: {
      name: opened.name,
      projectDir: opened.projectDir,
      schPath: opened.schPath,
      proPath: opened.proPath,
      sha256: opened.sha256,
      mtimeMs: opened.mtimeMs,
      lockedByKicad: opened.lockedByKicad,
      symbols: opened.parsed.symbols,
      wireCount: opened.parsed.wires.length,
      labelCount: opened.parsed.labels.length,
      lockedRefs: opened.state.lockedRefs,
      diagnostics: opened.state.diagnostics,
      snapshots: opened.state.snapshots,
      notes: opened.state.notes ?? '',
      notesUpdatedAt: opened.state.notesUpdatedAt ?? null,
    },
    erc: validation.rawKicadErc,
    validation,
    svg: {
      durationMs: svg.durationMs,
      files: svg.files.map((f) => ({ name: f.name, svg: f.svg })),
    },
    bom: {
      durationMs: bom.durationMs,
      csv: bom.csv,
      rows: bom.rows,
    },
  };
}

export async function ensureStarterPcbLayout(
  ctx: ServerContext,
  params: {
    schPath: string;
    pcbPath?: string;
    force?: boolean;
  },
) {
  const opened = await openKicadProject(params.schPath);
  const pcbPath = params.pcbPath?.trim()
    ? path.resolve(params.pcbPath.trim())
    : opened.schPath.replace(/\.kicad_sch$/i, '.kicad_pcb');
  let existing = '';
  let exists = false;
  try {
    existing = await fs.readFile(pcbPath, 'utf8');
    exists = true;
  } catch {
    exists = false;
  }

  let generated = false;
  let compiledMeta: {
    boardWidthMm: number;
    boardHeightMm: number;
    footprintCount: number;
    netCount: number;
    padCount: number;
    ratsnestConnections: number;
  } | null = null;

  if (params.force || !exists || isBlankKicadPcb(existing)) {
    const nonPower = opened.parsed.symbols.filter((s) => !s.isPower);
    if (nonPower.length > 0) {
      const netlistOut = await ctx.analysisCache.getNetlist(opened.schPath, opened.sha256);
      const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
      const compiled = compileBoardLayoutToKicadPcb({
        symbols: opened.parsed.symbols,
        netlist: parsedNetlist,
        projectName: opened.name,
      });
      await fs.mkdir(path.dirname(pcbPath), { recursive: true });
      await fs.writeFile(pcbPath, compiled.pcbSource, 'utf8');
      generated = true;
      compiledMeta = {
        boardWidthMm: compiled.boardWidthMm,
        boardHeightMm: compiled.boardHeightMm,
        footprintCount: compiled.footprintCount,
        netCount: compiled.netCount,
        padCount: compiled.padCount,
        ratsnestConnections: compiled.ratsnestConnections,
      };
    }
  }

  return { pcbPath, generated, compiledMeta };
}
