import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicPdf,
  exportSchematicSvg,
  getKicadLockFilePath,
  KicadCliError,
  listInstalledKicadDemoSchematics,
  parseCsvRows,
  resolveMacSchematicEditorApp,
  runKicadErc,
} from '../src/index.js';

const MINIMAL_VALID_SCH = `(kicad_sch
  (version 20250114)
  (generator "labware-test")
  (generator_version "2.0")
  (uuid "11111111-1111-4111-8111-111111111111")
  (paper "A4")
  (lib_symbols)
  (sheet_instances
    (path "/"
      (page "1")
    )
  )
)
`;

describe('Phase 1 · Module 1: Real KiCad Runtime & CLI Bridge', () => {
  let tmpDir: string;
  let validSchPath: string;
  let brokenSchPath: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-m1-test-'));
    validSchPath = path.join(tmpDir, 'minimal.kicad_sch');
    brokenSchPath = path.join(tmpDir, 'broken.kicad_sch');
    await fs.writeFile(validSchPath, MINIMAL_VALID_SCH, 'utf8');
    await fs.writeFile(brokenSchPath, 'NOT A VALID KICAD S-EXPRESSION {{{', 'utf8');
  });

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses RFC-4180 CSV rows including quoted commas and escaped quotes', () => {
    const csv = '"Refs","Value","Footprint"\n"R1, R2","10k ""1%""","Resistor_THT:R_Axial"\n';
    const rows = parseCsvRows(csv);
    expect(rows).toEqual([
      ['Refs', 'Value', 'Footprint'],
      ['R1, R2', '10k "1%"', 'Resistor_THT:R_Axial'],
    ]);
  });

  it('runs real kicad-cli sch erc on a minimal valid schematic with 0 errors', async () => {
    const report = await runKicadErc(validSchPath);
    expect(report.sourcePath).toBe(validSchPath);
    expect(report.kicadVersion).toMatch(/^\d+\.\d+/);
    expect(report.errorCount).toBe(0);
    expect(Array.isArray(report.violations)).toBe(true);
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('exports real SVG, PDF, BOM, and netlist via kicad-cli on a real schematic', async () => {
    const demos = await listInstalledKicadDemoSchematics(5);
    const targetSch = demos[0]?.path ?? validSchPath;

    const [svgRes, bomRes, netRes] = await Promise.all([
      exportSchematicSvg(targetSch),
      exportSchematicBom(targetSch),
      exportSchematicNetlist(targetSch),
    ]);

    expect(svgRes.files.length).toBeGreaterThanOrEqual(1);
    expect(svgRes.files[0]!.svg).toContain('<svg');

    expect(bomRes.csv).toContain('"Refs"');
    if (demos.length > 0) {
      expect(bomRes.rows.length).toBeGreaterThan(0);
    }

    expect(netRes.rawSexpr).toContain('(export');
    expect(netRes.bytes).toBeGreaterThan(50);

    const pdfOut = path.join(tmpDir, 'out.pdf');
    const pdfRes = await exportSchematicPdf(targetSch, pdfOut);
    expect(pdfRes.bytes).toBeGreaterThan(500);
    const pdfHeader = (await fs.readFile(pdfOut)).subarray(0, 4).toString('ascii');
    expect(pdfHeader).toBe('%PDF');
  });

  it('returns an honest typed KicadCliError on a broken schematic file (never fabricates success)', async () => {
    await expect(runKicadErc(brokenSchPath)).rejects.toThrow(KicadCliError);
    await expect(exportSchematicSvg(brokenSchPath)).rejects.toThrow(KicadCliError);
  });

  it('rejects non-existent or non-.kicad_sch paths with INVALID_SCHEMATIC_PATH', async () => {
    await expect(runKicadErc('/tmp/does-not-exist-xyz.kicad_sch')).rejects.toMatchObject({
      code: 'INVALID_SCHEMATIC_PATH',
    });
    await expect(runKicadErc('/tmp/not-a-schematic.txt')).rejects.toMatchObject({
      code: 'INVALID_SCHEMATIC_PATH',
    });
  });

  it('fails honestly with KICAD_NOT_INSTALLED when given a bad kicad-cli path', async () => {
    await expect(
      runKicadErc(validSchPath, { cliPath: '/nonexistent/kicad-cli' }),
    ).rejects.toMatchObject({
      code: 'KICAD_NOT_INSTALLED',
    });
  });

  it('resolves KiCad Schematic Editor (eeschema.app) directly on macOS rather than the project manager', async () => {
    if (process.platform === 'darwin') {
      const appPath = await resolveMacSchematicEditorApp();
      expect(appPath).toContain('eeschema.app');
    }
  });

  it('computes KiCad lockfile paths accurately', () => {
    expect(getKicadLockFilePath('/tmp/demo/board.kicad_sch')).toBe(
      path.resolve('/tmp/demo/~board.kicad_sch.lck'),
    );
  });
});
