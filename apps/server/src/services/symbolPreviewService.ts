import { exportSchematicSvg, type KiCadSymbolDetail } from '@labware/core';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ServerContext } from '../models/serverContext.js';

export async function renderSymbolPreviewSvg(
  ctx: ServerContext,
  libId: string,
  detail: KiCadSymbolDetail,
): Promise<{ previewSvg: string | null; previewError: string | null }> {
  const idx = await ctx.getSymbolIndex();
  const standaloneSexpr = await idx.extractLibSymbolSexpr(libId);
  if (!standaloneSexpr) {
    return { previewSvg: null, previewError: null };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-sym-svg-'));
  try {
    const refLabel = detail.isPower ? '#PWR01' : `${detail.referencePrefix || 'U'}1`;
    const schUuid = crypto.randomUUID();
    const symUuid = crypto.randomUUID();
    const escapedLibId = libId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const escapedVal = detail.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const centerX = 148.59;
    const centerY = 105.41;
    const pinXs = detail.pins.map((p) => centerX + p.x);
    const pinYs = detail.pins.map((p) => centerY - p.y);
    const symMinX = pinXs.length > 0 ? Math.min(...pinXs, centerX - 6) : centerX - 10;
    const symMaxX = pinXs.length > 0 ? Math.max(...pinXs, centerX + 6) : centerX + 10;
    const symMinY = pinYs.length > 0 ? Math.min(...pinYs, centerY - 6) : centerY - 10;
    const symMaxY = pinYs.length > 0 ? Math.max(...pinYs, centerY + 6) : centerY + 10;
    const refY = Number((symMinY - 3.81).toFixed(2));
    const valY = Number((symMaxY + 3.81).toFixed(2));

    const schText = `(kicad_sch
\t(version 20250114)
\t(generator "labware-symbol-preview")
\t(generator_version "2.0")
\t(uuid "${schUuid}")
\t(paper "A4")
\t(lib_symbols
${standaloneSexpr}
\t)
\t(symbol
\t\t(lib_id "${escapedLibId}")
\t\t(at ${centerX} ${centerY} 0)
\t\t(unit 1)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(uuid "${symUuid}")
\t\t(property "Reference" "${refLabel}" (at ${centerX} ${refY} 0) (effects (font (size 1.27 1.27))))
\t\t(property "Value" "${escapedVal}" (at ${centerX} ${valY} 0) (effects (font (size 1.27 1.27))))
\t\t(property "Footprint" "" (at ${centerX} ${centerY} 0) (effects (font (size 1.27 1.27)) (hide yes)))
\t\t(property "Datasheet" "" (at ${centerX} ${centerY} 0) (effects (font (size 1.27 1.27)) (hide yes)))
\t)
\t(sheet_instances
\t\t(path "/" (page "1"))
\t)
)
`;
    const schPath = path.join(tmpDir, 'preview.kicad_sch');
    await fs.writeFile(schPath, schText, 'utf8');
    const svgOut = await exportSchematicSvg(schPath, undefined, {
      cliPath: ctx.config.kicadCliPath,
      noBackgroundColor: true,
    });
    const rawSvg = svgOut.files[0]?.svg ?? null;
    if (!rawSvg) return { previewSvg: null, previewError: null };

    const padX = Math.max(10, (symMaxX - symMinX) * 0.28);
    const padY = Math.max(9, (symMaxY - symMinY) * 0.22);
    const vbMinX = Math.max(0, symMinX - padX);
    const vbMinY = Math.max(0, refY - padY);
    const vbW = Math.max(28, symMaxX - symMinX + padX * 2);
    const vbH = Math.max(22, valY - refY + padY * 2);
    const croppedViewBox = `${vbMinX.toFixed(2)} ${vbMinY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`;
    const previewSvg = rawSvg.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => {
      const cleaned = attrs
        .replace(/\s+viewBox="[^"]*"/g, '')
        .replace(/\s+width="[^"]*"/g, '')
        .replace(/\s+height="[^"]*"/g, '');
      return `<svg${cleaned} viewBox="${croppedViewBox}" preserveAspectRatio="xMidYMid meet">`;
    });
    return { previewSvg, previewError: null };
  } catch (err) {
    return {
      previewSvg: null,
      previewError: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
