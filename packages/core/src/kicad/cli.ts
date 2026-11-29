import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { detectKicadEnvironment } from './detect.js';

const execFileAsync = promisify(execFile);

export class KicadCliError extends Error {
  readonly code:
    | 'KICAD_NOT_INSTALLED'
    | 'INVALID_SCHEMATIC_PATH'
    | 'CLI_EXECUTION_FAILED'
    | 'OUTPUT_PARSE_FAILED';
  readonly command?: string;
  readonly exitCode?: number | null;
  readonly stderr?: string;

  constructor(
    code: KicadCliError['code'],
    message: string,
    details?: { command?: string; exitCode?: number | null; stderr?: string },
  ) {
    super(message);
    this.name = 'KicadCliError';
    this.code = code;
    this.command = details?.command;
    this.exitCode = details?.exitCode;
    this.stderr = details?.stderr;
  }
}

export interface KicadCliOptions {
  cliPath?: string | null;
  timeoutMs?: number;
}

const ErcItemSchema = z.object({
  description: z.string(),
  pos: z
    .object({
      x: z.number(),
      y: z.number(),
    })
    .optional(),
  uuid: z.string().optional(),
});

const ErcViolationRawSchema = z.object({
  type: z.string(),
  severity: z.enum(['error', 'warning', 'exclusion']).or(z.string()),
  description: z.string(),
  items: z.array(ErcItemSchema).default([]),
});

const ErcSheetRawSchema = z.object({
  path: z.string(),
  uuid_path: z.string().optional(),
  violations: z.array(ErcViolationRawSchema).default([]),
});

const KicadErcRawSchema = z.object({
  $schema: z.string().optional(),
  coordinate_units: z.string().default('mm'),
  date: z.string().optional(),
  kicad_version: z.string().optional(),
  sheets: z.array(ErcSheetRawSchema).default([]),
});

export interface KicadErcViolation {
  sheetPath: string;
  type: string;
  severity: 'error' | 'warning' | 'exclusion' | string;
  description: string;
  items: Array<{
    description: string;
    pos?: { x: number; y: number };
    uuid?: string;
  }>;
}

export interface KicadErcReport {
  sourcePath: string;
  kicadVersion: string;
  coordinateUnits: string;
  date: string | null;
  violations: KicadErcViolation[];
  errorCount: number;
  warningCount: number;
  exclusionCount: number;
  durationMs: number;
}

export interface SvgExportFile {
  name: string;
  path: string;
  svg: string;
}

export interface SvgExportResult {
  sourcePath: string;
  files: SvgExportFile[];
  durationMs: number;
}

export interface PdfExportResult {
  sourcePath: string;
  outputPath: string;
  bytes: number;
  durationMs: number;
}

export interface BomRow {
  refs: string;
  value: string;
  footprint: string;
  datasheet: string;
  qty: number;
  dnp: string;
}

export interface BomExportResult {
  sourcePath: string;
  csv: string;
  rows: BomRow[];
  durationMs: number;
}

export interface NetlistExportResult {
  sourcePath: string;
  rawSexpr: string;
  bytes: number;
  lineCount: number;
  durationMs: number;
}

export interface OpenInKicadResult {
  launched: boolean;
  schPath: string;
  command: string;
  restartedExisting?: boolean;
}

export interface InstalledDemoSchematic {
  name: string;
  project: string;
  path: string;
}

const CLI_CACHE_TTL_MS = 60_000;
const cliPathCache = new Map<string, { cliPath: string; expiresAt: number }>();

export function clearKicadCliCache(): void {
  cliPathCache.clear();
}

async function resolveVerifiedCliPath(explicitPath?: string | null): Promise<string> {
  const key = explicitPath?.trim() || '__auto__';
  const cached = cliPathCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.cliPath;
  }

  const env = await detectKicadEnvironment(explicitPath);
  if (!env.installed || !env.cliPath) {
    cliPathCache.delete(key);
    throw new KicadCliError(
      'KICAD_NOT_INSTALLED',
      env.error ?? 'kicad-cli is not installed or could not be executed.',
    );
  }
  cliPathCache.set(key, { cliPath: env.cliPath, expiresAt: Date.now() + CLI_CACHE_TTL_MS });
  return env.cliPath;
}

async function assertValidSchematicPath(schPath: string): Promise<string> {
  const trimmed = schPath.trim();
  if (!trimmed) {
    throw new KicadCliError('INVALID_SCHEMATIC_PATH', 'Schematic file path is required.');
  }
  const resolved = path.resolve(trimmed);
  if (!resolved.endsWith('.kicad_sch')) {
    throw new KicadCliError(
      'INVALID_SCHEMATIC_PATH',
      `Expected a .kicad_sch file, got: ${resolved}`,
    );
  }
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) {
      throw new KicadCliError('INVALID_SCHEMATIC_PATH', `Path is not a file: ${resolved}`);
    }
  } catch (err) {
    if (err instanceof KicadCliError) throw err;
    throw new KicadCliError(
      'INVALID_SCHEMATIC_PATH',
      `Schematic file does not exist or cannot be read: ${resolved}`,
    );
  }
  return resolved;
}

async function execKicadCli(
  cliPath: string,
  args: string[],
  timeoutMs = 30_000,
): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cliPath, args, {
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
    });
    return { stdout, stderr };
  } catch (err) {
    const e = err as {
      message?: string;
      code?: number | string;
      stderr?: string;
      stdout?: string;
    };
    if (e.code === 'ENOENT' || e.code === 'EACCES') {
      cliPathCache.clear();
    }
    const stderr = (e.stderr ?? '').trim();
    const detail = stderr || e.message || String(err);
    throw new KicadCliError(
      'CLI_EXECUTION_FAILED',
      `kicad-cli failed (${args.slice(0, 3).join(' ')}): ${detail}`,
      {
        command: `${cliPath} ${args.join(' ')}`,
        exitCode: typeof e.code === 'number' ? e.code : null,
        stderr,
      },
    );
  }
}

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Parses RFC-4180 CSV text (supporting quoted commas and escaped double quotes).
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (csvText[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

/**
 * Runs real `kicad-cli sch erc --format json --severity-all` on a `.kicad_sch` file.
 */
export async function runKicadErc(
  schPath: string,
  options: KicadCliOptions = {},
): Promise<KicadErcReport> {
  const start = performance.now();
  const [cliPath, resolvedPath] = await Promise.all([
    resolveVerifiedCliPath(options.cliPath),
    assertValidSchematicPath(schPath),
  ]);

  return withTempDir('labware-erc-', async (tmpDir) => {
    const outPath = path.join(tmpDir, 'erc.json');
    await execKicadCli(
      cliPath,
      ['sch', 'erc', '--format', 'json', '--severity-all', '--output', outPath, resolvedPath],
      options.timeoutMs,
    );

    let rawJson: unknown;
    try {
      const content = await fs.readFile(outPath, 'utf8');
      rawJson = JSON.parse(content);
    } catch (err) {
      throw new KicadCliError(
        'OUTPUT_PARSE_FAILED',
        `Failed to read or parse KiCad ERC JSON output: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const parsed = KicadErcRawSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new KicadCliError(
        'OUTPUT_PARSE_FAILED',
        `KiCad ERC JSON did not match expected schema: ${parsed.error.message}`,
      );
    }

    const violations: KicadErcViolation[] = [];
    for (const sheet of parsed.data.sheets) {
      for (const v of sheet.violations) {
        violations.push({
          sheetPath: sheet.path,
          type: v.type,
          severity: v.severity,
          description: v.description,
          items: v.items,
        });
      }
    }

    const errorCount = violations.filter((v) => v.severity === 'error').length;
    const warningCount = violations.filter((v) => v.severity === 'warning').length;
    const exclusionCount = violations.filter((v) => v.severity === 'exclusion').length;

    return {
      sourcePath: resolvedPath,
      kicadVersion: parsed.data.kicad_version ?? 'unknown',
      coordinateUnits: parsed.data.coordinate_units,
      date: parsed.data.date ?? null,
      violations,
      errorCount,
      warningCount,
      exclusionCount,
      durationMs: Math.round(performance.now() - start),
    };
  });
}

/**
 * Runs real `kicad-cli sch export svg` and returns all rendered SVG sheets.
 */
export async function exportSchematicSvg(
  schPath: string,
  outDir?: string,
  options: KicadCliOptions & { noBackgroundColor?: boolean } = {},
): Promise<SvgExportResult> {
  const start = performance.now();
  const [cliPath, resolvedPath] = await Promise.all([
    resolveVerifiedCliPath(options.cliPath),
    assertValidSchematicPath(schPath),
  ]);

  const executeIntoDir = async (targetDir: string): Promise<SvgExportResult> => {
    await fs.mkdir(targetDir, { recursive: true });
    const args = ['sch', 'export', 'svg', '--output', targetDir];
    if (options.noBackgroundColor) {
      args.push('--no-background-color');
    }
    args.push(resolvedPath);

    await execKicadCli(cliPath, args, options.timeoutMs);

    const entries = await fs.readdir(targetDir, { withFileTypes: true });
    const svgNames = entries
      .filter((e) => e.isFile() && e.name.endsWith('.svg'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));

    if (svgNames.length === 0) {
      throw new KicadCliError(
        'OUTPUT_PARSE_FAILED',
        `kicad-cli sch export svg produced no SVG files for ${resolvedPath}`,
      );
    }

    const files: SvgExportFile[] = await Promise.all(
      svgNames.map(async (name) => {
        const filePath = path.join(targetDir, name);
        const svg = await fs.readFile(filePath, 'utf8');
        return { name, path: filePath, svg };
      }),
    );

    return {
      sourcePath: resolvedPath,
      files,
      durationMs: Math.round(performance.now() - start),
    };
  };

  if (outDir) {
    return executeIntoDir(path.resolve(outDir));
  }
  return withTempDir('labware-svg-', executeIntoDir);
}

/**
 * Runs real `kicad-cli sch export pdf` to the specified output file path.
 */
export async function exportSchematicPdf(
  schPath: string,
  outPath: string,
  options: KicadCliOptions = {},
): Promise<PdfExportResult> {
  const start = performance.now();
  const [cliPath, resolvedPath] = await Promise.all([
    resolveVerifiedCliPath(options.cliPath),
    assertValidSchematicPath(schPath),
  ]);

  const resolvedOut = path.resolve(outPath);
  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });

  await execKicadCli(
    cliPath,
    ['sch', 'export', 'pdf', '--output', resolvedOut, resolvedPath],
    options.timeoutMs,
  );

  const stat = await fs.stat(resolvedOut);
  if (!stat.isFile() || stat.size === 0) {
    throw new KicadCliError(
      'OUTPUT_PARSE_FAILED',
      `kicad-cli sch export pdf produced an empty file at ${resolvedOut}`,
    );
  }

  return {
    sourcePath: resolvedPath,
    outputPath: resolvedOut,
    bytes: stat.size,
    durationMs: Math.round(performance.now() - start),
  };
}

/**
 * Runs real `kicad-cli sch export bom` and parses the resulting CSV into structured BOM rows.
 */
export async function exportSchematicBom(
  schPath: string,
  outPath?: string,
  options: KicadCliOptions = {},
): Promise<BomExportResult> {
  const start = performance.now();
  const [cliPath, resolvedPath] = await Promise.all([
    resolveVerifiedCliPath(options.cliPath),
    assertValidSchematicPath(schPath),
  ]);

  const executeToFile = async (targetPath: string): Promise<BomExportResult> => {
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await execKicadCli(
      cliPath,
      [
        'sch',
        'export',
        'bom',
        '--fields',
        'Reference,Value,Footprint,Datasheet,QUANTITY,DNP',
        '--labels',
        'Refs,Value,Footprint,Datasheet,Qty,DNP',
        '--group-by',
        'Value,Footprint',
        '--output',
        targetPath,
        resolvedPath,
      ],
      options.timeoutMs,
    );

    const csv = await fs.readFile(targetPath, 'utf8');
    const matrix = parseCsvRows(csv);
    const dataRows = matrix.slice(1);
    const rows: BomRow[] = dataRows.map((cols) => ({
      refs: cols[0] ?? '',
      value: cols[1] ?? '',
      footprint: cols[2] ?? '',
      datasheet: cols[3] ?? '',
      qty: Number.parseInt(cols[4] ?? '1', 10) || 1,
      dnp: cols[5] ?? '',
    }));

    return {
      sourcePath: resolvedPath,
      csv,
      rows,
      durationMs: Math.round(performance.now() - start),
    };
  };

  if (outPath) {
    return executeToFile(path.resolve(outPath));
  }
  return withTempDir('labware-bom-', (tmpDir) => executeToFile(path.join(tmpDir, 'bom.csv')));
}

/**
 * Runs real `kicad-cli sch export netlist --format kicadsexpr` and returns the S-expression netlist.
 */
export async function exportSchematicNetlist(
  schPath: string,
  outPath?: string,
  options: KicadCliOptions = {},
): Promise<NetlistExportResult> {
  const start = performance.now();
  const [cliPath, resolvedPath] = await Promise.all([
    resolveVerifiedCliPath(options.cliPath),
    assertValidSchematicPath(schPath),
  ]);

  const executeToFile = async (targetPath: string): Promise<NetlistExportResult> => {
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await execKicadCli(
      cliPath,
      [
        'sch',
        'export',
        'netlist',
        '--format',
        'kicadsexpr',
        '--output',
        targetPath,
        resolvedPath,
      ],
      options.timeoutMs,
    );

    const rawSexpr = await fs.readFile(targetPath, 'utf8');
    if (!rawSexpr.trim().startsWith('(export')) {
      throw new KicadCliError(
        'OUTPUT_PARSE_FAILED',
        `Unexpected netlist output format from kicad-cli for ${resolvedPath}`,
      );
    }

    return {
      sourcePath: resolvedPath,
      rawSexpr,
      bytes: Buffer.byteLength(rawSexpr, 'utf8'),
      lineCount: rawSexpr.split(/\r?\n/).length,
      durationMs: Math.round(performance.now() - start),
    };
  };

  if (outPath) {
    return executeToFile(path.resolve(outPath));
  }
  return withTempDir('labware-netlist-', (tmpDir) =>
    executeToFile(path.join(tmpDir, 'schematic.net')),
  );
}

/**
 * Resolves the macOS KiCad Schematic Editor (`eeschema.app`) bundle path so schematics open
 * directly in the Schematic Editor rather than stopping at the KiCad Project Manager.
 */
export async function resolveMacSchematicEditorApp(): Promise<string | null> {
  const candidates = [
    '/Applications/KiCad/KiCad.app/Contents/Applications/eeschema.app',
    '/Applications/KiCad/Schematic Editor.app',
    '/Applications/KiCad/KiCad.app',
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function isProcessRunning(exactName: string): Promise<boolean> {
  try {
    await execFileAsync('pgrep', ['-x', exactName], { timeout: 2_000 });
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessExit(exactName: string, timeoutMs = 2_500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isProcessRunning(exactName))) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return !(await isProcessRunning(exactName));
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes KiCad's lockfile path for a schematic (`~<basename>.lck` in the same directory).
 */
export function getKicadLockFilePath(schPath: string): string {
  const resolved = path.resolve(schPath);
  return path.join(path.dirname(resolved), `~${path.basename(resolved)}.lck`);
}

async function tryGracefulQuitMacApp(
  bundleId: string,
  processName: string,
): Promise<'not-running' | 'exited' | 'permission-denied' | 'still-running'> {
  if (!(await isProcessRunning(processName))) return 'not-running';
  try {
    await execFileAsync(
      'osascript',
      ['-e', `tell application id "${bundleId}" to quit`],
      { timeout: 5_000 },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/-1743|not authorized|permission/i.test(msg)) {
      return 'permission-denied';
    }
  }
  const exited = await waitForProcessExit(processName, 2_500);
  return exited ? 'exited' : 'still-running';
}

/**
 * Launches the schematic directly in the user's desktop KiCad Schematic Editor (`eeschema`).
 * On macOS, KiCad's Schematic Editor is single-document per process and ignores new file requests
 * while already running. To avoid forcing the user to close KiCad manually:
 * 1. If `eeschema` is already running, request a graceful quit (preserving KiCad's native Save
 *    prompt if there are unsaved edits) and reopen cleanly on the requested `.kicad_sch`.
 * 2. If macOS Automation permission blocks graceful quit and the file is unlocked, fall back to
 *    `open -n -a eeschema.app` so the schematic still opens directly.
 */
export async function openInKicad(schPath: string): Promise<OpenInKicadResult> {
  const resolvedPath = await assertValidSchematicPath(schPath);

  if (process.platform === 'darwin') {
    const editorApp = await resolveMacSchematicEditorApp();
    const lockPath = getKicadLockFilePath(resolvedPath);
    let restartedExisting = false;
    let useNewInstanceFlag = false;

    const eeschemaState = await tryGracefulQuitMacApp('org.kicad.eeschema', 'eeschema');
    if (eeschemaState === 'exited') {
      restartedExisting = true;
    } else if (eeschemaState === 'permission-denied') {
      if (!(await fileExists(lockPath))) {
        useNewInstanceFlag = true;
      } else {
        throw new KicadCliError(
          'CLI_EXECUTION_FAILED',
          'KiCad Schematic Editor already has this schematic open and macOS denied automatic reload permission. Close the window in KiCad or grant Automation permission, then retry.',
        );
      }
    } else if (eeschemaState === 'still-running') {
      throw new KicadCliError(
        'CLI_EXECUTION_FAILED',
        'KiCad Schematic Editor stayed open (likely waiting for you to save or discard unsaved changes). Finish the prompt in KiCad, then click Open in KiCad again.',
      );
    }

    // If KiCad Project Manager (`kicad`) holds a lock on this exact schematic, gracefully quit it too
    if (await fileExists(lockPath)) {
      const kicadState = await tryGracefulQuitMacApp('org.kicad.kicad', 'kicad');
      if (kicadState === 'exited') {
        restartedExisting = true;
      } else if (kicadState === 'still-running') {
        throw new KicadCliError(
          'CLI_EXECUTION_FAILED',
          'KiCad still holds a lock on this schematic (likely unsaved changes). Save or close it in KiCad, then click Open in KiCad again.',
        );
      }
    }

    const args = editorApp
      ? [...(useNewInstanceFlag ? ['-n'] : []), '-a', editorApp, resolvedPath]
      : [resolvedPath];
    await execFileAsync('open', args, { timeout: 10_000 });
    return {
      launched: true,
      schPath: resolvedPath,
      command: `open ${args.join(' ')}`,
      restartedExisting,
    };
  }

  const launcher = process.platform === 'win32' ? 'cmd' : 'eeschema';
  const args = process.platform === 'win32' ? ['/c', 'start', '', resolvedPath] : [resolvedPath];
  await execFileAsync(launcher, args, { timeout: 10_000 });
  return {
    launched: true,
    schPath: resolvedPath,
    command: `${launcher} ${args.join(' ')}`,
    restartedExisting: false,
  };
}

/**
 * Runs real `kicad-cli pcb export svg` in single-file board-cropped mode and returns the SVG.
 */
export async function exportPcbSvg(
  pcbPath: string,
  options: KicadCliOptions & { layers?: string } = {},
): Promise<{
  sourcePath: string;
  svg: string;
  durationMs: number;
}> {
  const start = performance.now();
  const cliPath = await resolveVerifiedCliPath(options.cliPath);
  const resolvedPath = path.resolve(pcbPath.trim());
  if (!resolvedPath.toLowerCase().endsWith('.kicad_pcb') || !(await fileExists(resolvedPath))) {
    throw new KicadCliError(
      'INVALID_SCHEMATIC_PATH',
      `PCB file does not exist or is not a .kicad_pcb file: ${resolvedPath}`,
    );
  }

  return withTempDir('labware-pcb-svg-', async (tmpDir) => {
    const outPath = path.join(tmpDir, 'board.svg');
    const layers =
      options.layers ?? 'F.Cu,B.Cu,F.SilkS,B.SilkS,F.Fab,F.CrtYd,Edge.Cuts';
    await execKicadCli(
      cliPath,
      [
        'pcb',
        'export',
        'svg',
        '--mode-single',
        '--page-size-mode',
        '2',
        '--exclude-drawing-sheet',
        '--drill-shape-opt',
        '2',
        '--layers',
        layers,
        '--output',
        outPath,
        resolvedPath,
      ],
      options.timeoutMs,
    );

    const svg = await fs.readFile(outPath, 'utf8');
    if (!svg.includes('<svg')) {
      throw new KicadCliError(
        'OUTPUT_PARSE_FAILED',
        `kicad-cli pcb export svg produced invalid SVG output for ${resolvedPath}`,
      );
    }

    return {
      sourcePath: resolvedPath,
      svg,
      durationMs: Math.round(performance.now() - start),
    };
  });
}

/**
 * Ensures a minimal `.kicad_pcb` file exists alongside the given `.kicad_sch` and launches
 * desktop KiCad PCB Editor (`pcbnew`) for board layout handoff.
 */
export async function openInPcbnew(targetPath: string): Promise<{
  launched: boolean;
  pcbPath: string;
  createdNewPcb: boolean;
  command: string;
}> {
  const trimmed = targetPath.trim();
  let pcbPath: string;
  if (trimmed.toLowerCase().endsWith('.kicad_pcb')) {
    pcbPath = path.resolve(trimmed);
  } else {
    const resolvedSch = await assertValidSchematicPath(trimmed);
    pcbPath = resolvedSch.replace(/\.kicad_sch$/i, '.kicad_pcb');
  }
  let createdNewPcb = false;

  if (!(await fileExists(pcbPath))) {
    const minimalPcb = `(kicad_pcb
\t(version 20241229)
\t(generator "labware")
\t(generator_version "2.1")
\t(general
\t\t(thickness 1.6)
\t)
\t(paper "A4")
\t(layers
\t\t(0 "F.Cu" signal)
\t\t(31 "B.Cu" signal)
\t\t(44 "Edge.Cuts" user)
\t)
)
`;
    await fs.writeFile(pcbPath, minimalPcb, 'utf8');
    createdNewPcb = true;
  }

  if (process.platform === 'darwin') {
    const pcbApp = '/Applications/KiCad/KiCad.app/Contents/Applications/pcbnew.app';
    const hasPcbApp = await fileExists(pcbApp);
    const args = hasPcbApp ? ['-a', pcbApp, pcbPath] : [pcbPath];
    await execFileAsync('open', args, { timeout: 10_000 });
    return {
      launched: true,
      pcbPath,
      createdNewPcb,
      command: `open ${args.join(' ')}`,
    };
  }

  const cmd = process.platform === 'win32' ? 'cmd' : 'pcbnew';
  const args = process.platform === 'win32' ? ['/c', 'start', '', pcbPath] : [pcbPath];
  await execFileAsync(cmd, args, { timeout: 10_000 });
  return {
    launched: true,
    pcbPath,
    createdNewPcb,
    command: `${cmd} ${args.join(' ')}`,
  };
}

/**
 * Discovers real `.kicad_sch` demo files installed by KiCad on this machine (never hardcoded fake files).
 */
export async function listInstalledKicadDemoSchematics(
  limit = 12,
): Promise<InstalledDemoSchematic[]> {
  const demoRoots = [
    '/Library/Application Support/kicad/demos',
    '/Applications/KiCad/KiCad.app/Contents/SharedSupport/demos',
    '/usr/share/kicad/demos',
  ];

  const found: InstalledDemoSchematic[] = [];

  for (const root of demoRoots) {
    try {
      const projects = await fs.readdir(root, { withFileTypes: true });
      for (const proj of projects) {
        if (!proj.isDirectory()) continue;
        const projDir = path.join(root, proj.name);
        const files = await fs.readdir(projDir, { withFileTypes: true }).catch(() => []);
        for (const f of files) {
          if (f.isFile() && f.name.endsWith('.kicad_sch')) {
            found.push({
              name: f.name,
              project: proj.name,
              path: path.join(projDir, f.name),
            });
            if (found.length >= limit) {
              return found.sort((a, b) => a.project.localeCompare(b.project));
            }
          }
        }
      }
    } catch {
      // Directory not present on this OS/install
    }
  }

  return found.sort((a, b) => a.project.localeCompare(b.project));
}
