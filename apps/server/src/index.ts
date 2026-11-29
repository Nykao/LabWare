import { serve } from '@hono/node-server';
import {
  addPcbToProject,
  addSchematicToProject,
  applySchematicOperations,
  captureExternalKicadSnapshotIfChanged,
  commitSchematicWrite,
  compileBoardLayoutToKicadPcb,
  computeBoardPlacementLayout,
  ConcurrencyConflictError,
  createKicadProject,
  detectKicadEnvironment,
  exportPcbSvg,
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicPdf,
  exportSchematicSvg,
  generateFirmwareStarter,
  generatePcbStackupOptions,
  isBlankKicadPcb,
  isSchematicLockedByKicad,
  KicadCliError,
  listInstalledKicadDemoSchematics,
  listWorkspaceProjects,
  openInKicad,
  openInPcbnew,
  openKicadProject,
  parseKicadNetlist,
  readBreadboardGuide,
  restoreProjectSnapshot,
  runKicadErc,
  runUnifiedValidation,
  saveProjectBlueprint,
  SchematicEngineError,
  setLockedComponentRefs,
  setProjectNotes,
  SymbolLibraryIndex,
  watchSchematicOnDisk,
  type FirmwareFramework,
  type KicadEnvironmentInfo,
  type LabWareHealthResponse,
  type SchematicOperation,
  type SymbolSourceKind,
} from '@labware/core';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { loadServerConfig, type ServerConfig } from './config.js';
import {
  CURATED_GEMINI_MODELS,
  GoogleGenAiTransport,
  type AiEffortLevel,
  type GeminiTransport,
  type InlineImageAttachment,
} from './gemini/client.js';
import { ArchitecturePlanStore } from './generator/architectureStore.js';
import { runGenerationPipeline } from './generator/orchestrator.js';
import type { SystemArchitectureSpec } from './generator/schemas.js';
import { runAssistantPipeline, type AssistantMode } from './assistant/orchestrator.js';
import { AssistantProposalStore } from './assistant/proposalStore.js';
import { generateBreadboardGuide } from './breadboard/breadboardGenerator.js';
import { diagnoseFailureWithAi, LabWareDebugLogger } from './debug/debugLogger.js';
import { AiRunRegistry } from './runs/runRegistry.js';

export interface ServerDeps {
  config?: ServerConfig;
  transport?: GeminiTransport;
  detectKicad?: (cliPath?: string | null) => Promise<KicadEnvironmentInfo>;
  symbolIndex?: SymbolLibraryIndex;
}

function mapKicadErrorStatus(err: KicadCliError): 400 | 422 | 503 {
  if (err.code === 'KICAD_NOT_INSTALLED') return 503;
  if (err.code === 'INVALID_SCHEMATIC_PATH') return 400;
  return 422;
}

export function createServerApp(deps: ServerDeps = {}) {
  const config = deps.config ?? loadServerConfig();
  const transport = deps.transport ?? new GoogleGenAiTransport(config);
  const detectKicad = deps.detectKicad ?? detectKicadEnvironment;
  const proposalStore = new AssistantProposalStore();
  const architectureStore = new ArchitecturePlanStore();
  const runRegistry = new AiRunRegistry(config.workspaceDir);
  const debugLogger = new LabWareDebugLogger(config.workspaceDir);

  let cachedSymbolIndexPromise: Promise<SymbolLibraryIndex> | null = deps.symbolIndex
    ? Promise.resolve(deps.symbolIndex)
    : null;

  const getSymbolIndex = (): Promise<SymbolLibraryIndex> => {
    if (!cachedSymbolIndexPromise) {
      cachedSymbolIndexPromise = SymbolLibraryIndex.build({
        kicadCliPath: config.kicadCliPath,
      });
    }
    return cachedSymbolIndexPromise;
  };

  const buildOpenProjectResponse = async (schPath: string) => {
    const { captured, undoSnapshotId, opened } = await captureExternalKicadSnapshotIfChanged(schPath);
    const cliOpts = { cliPath: config.kicadCliPath };
    const [validation, svg, bom] = await Promise.all([
      runUnifiedValidation(opened.schPath, cliOpts),
      exportSchematicSvg(opened.schPath, undefined, cliOpts),
      exportSchematicBom(opened.schPath, undefined, cliOpts),
    ]);
    return {
      capturedExternalSnapshot: captured
        ? { ...captured, undoSnapshotId }
        : null,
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
  };

  const app = new Hono();

  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return 'http://127.0.0.1:5173';
        return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );

  // Live, honest environment readiness check (no fake/mocked status)
  app.get('/api/health', async (c) => {
    const kicad = await detectKicad(config.kicadCliPath);
    const payload: LabWareHealthResponse = {
      ok: true,
      version: '2.0.0-phase7',
      phase: 'Phase 7 · Full Antigravity AI Companion',
      workspaceDir: config.workspaceDir,
      kicad,
      gemini: {
        configured: transport.isConfigured,
        model: transport.defaultModel,
        proModel: transport.proModel,
      },
    };
    return c.json(payload);
  });

  // Model & Effort Catalog for IDE selector (notes.md #10)
  app.get('/api/models', (c) => {
    const models = [...CURATED_GEMINI_MODELS];
    if (
      transport.defaultModel &&
      !models.some((m) => m.id === transport.defaultModel)
    ) {
      models.unshift({
        id: transport.defaultModel,
        label: transport.defaultModel,
        tier: 'flash',
        description: 'Configured server default model (.env).',
      });
    }
    return c.json({
      defaultModel: transport.defaultModel,
      defaultEffort: 'high' as AiEffortLevel,
      models,
      efforts: [
        { id: 'minimal', label: 'Minimal (Fastest)' },
        { id: 'low', label: 'Low' },
        { id: 'medium', label: 'Medium (Balanced)' },
        { id: 'high', label: 'High (Default)' },
      ],
    });
  });

  // Settings: inspect masked LLM API key status (notes.md #31)
  app.get('/api/settings', (c) => {
    const keySummary = transport.getKeySummary?.() ?? {
      provider: 'gemini' as const,
      configured: transport.isConfigured,
      source: transport.isConfigured ? ('env' as const) : ('none' as const),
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
  });

  // Settings: set or clear runtime LLM API key (never echoes plaintext back)
  app.post('/api/settings/api-key', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: string;
      apiKey?: string;
      clear?: boolean;
    };
    const provider = (body.provider ?? 'gemini').trim().toLowerCase();
    if (provider !== 'gemini') {
      return c.json(
        { error: `Provider "${provider}" is not wired in this build. Use "gemini".` },
        400,
      );
    }
    if (!transport.setRuntimeApiKey) {
      return c.json({ error: 'Active transport does not support runtime API key updates.' }, 400);
    }
    if (body.clear) {
      transport.setRuntimeApiKey(null);
    } else {
      const key = (body.apiKey ?? '').trim();
      if (!key || key.length < 10) {
        return c.json({ error: 'Please provide a valid Gemini API key (at least 10 characters).' }, 400);
      }
      transport.setRuntimeApiKey(key);
    }
    return c.json({
      ok: true,
      llm: transport.getKeySummary?.() ?? {
        provider: 'gemini',
        configured: transport.isConfigured,
        source: body.clear ? 'env' : 'custom',
        maskedKey: null,
      },
    });
  });

  const ensureStarterPcbLayout = async (params: {
    schPath: string;
    pcbPath?: string;
    force?: boolean;
  }) => {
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
        const netlistOut = await exportSchematicNetlist(opened.schPath, undefined, {
          cliPath: config.kicadCliPath,
        });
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
  };

  // Module 1: Launch desktop KiCad PCB Editor (pcbnew) — auto-populating real starter layout if blank! (notes.md #104)
  app.post('/api/kicad/open-pcb', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string; pcbPath?: string };
    const targetPath = (body.pcbPath ?? body.schPath ?? '').trim();
    if (!targetPath) {
      return c.json({ error: 'schPath or pcbPath is required', code: 'INVALID_SCHEMATIC_PATH' }, 400);
    }
    try {
      let generatedStarterLayout = false;
      const candidateSch =
        body.schPath?.trim() ||
        (targetPath.toLowerCase().endsWith('.kicad_sch')
          ? targetPath
          : targetPath.replace(/\.kicad_pcb$/i, '.kicad_sch'));
      try {
        await fs.access(candidateSch);
        const prep = await ensureStarterPcbLayout({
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
  });

  // Real KiCad .kicad_pcb Starter Layout Generator & SVG Renderer (notes.md lines 92 & 104)
  app.post('/api/projects/pcb/generate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      pcbPath?: string;
      force?: boolean;
    };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }
    try {
      const prep = await ensureStarterPcbLayout({
        schPath,
        pcbPath: body.pcbPath,
        force: body.force !== false,
      });
      const svgOut = await exportPcbSvg(prep.pcbPath, { cliPath: config.kicadCliPath });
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
  });

  app.get('/api/projects/pcb/svg', async (c) => {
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
        const prep = await ensureStarterPcbLayout({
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
          const prep = await ensureStarterPcbLayout({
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

      const svgOut = await exportPcbSvg(targetPcb, { cliPath: config.kicadCliPath });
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
  });

  // Live 2D Board Component Placement Preview computed strictly from real KiCad netlist (notes.md #40)
  app.post('/api/projects/board-placement', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }
    try {
      const opened = await openKicadProject(schPath);
      const netlistOut = await exportSchematicNetlist(opened.schPath, undefined, {
        cliPath: config.kicadCliPath,
      });
      const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
      const layout = computeBoardPlacementLayout(opened.parsed.symbols, parsedNetlist);
      return c.json(layout);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Workspace CLI Terminal Runner — safe allowlisted execFile (no shell injection, notes.md #8)
  app.post('/api/terminal/run', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { command?: string; cwd?: string };
    const rawCmd = (body.command ?? '').trim();
    if (!rawCmd) {
      return c.json({ error: 'command is required' }, 400);
    }
    // Tokenize basic quoted arguments safely without invoking a shell
    const tokens: string[] = [];
    const tokenRe = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(rawCmd)) !== null) {
      tokens.push(m[1] ?? m[2] ?? m[3] ?? '');
    }
    const [binRaw, ...args] = tokens;
    const bin = (binRaw ?? '').trim();

    const workspaceRoot = await fs
      .realpath(path.resolve(config.workspaceDir))
      .catch(() => path.resolve(config.workspaceDir));
    let targetCwd = workspaceRoot;
    const rawCwd = body.cwd?.trim();
    if (rawCwd) {
      const candidateCwd = await fs
        .realpath(path.resolve(rawCwd))
        .catch(() => path.resolve(rawCwd));
      if (
        candidateCwd === workspaceRoot ||
        candidateCwd.startsWith(`${workspaceRoot}${path.sep}`)
      ) {
        targetCwd = candidateCwd;
      }
    }

    if (bin === 'help') {
      return c.json({
        exitCode: 0,
        cwd: targetCwd,
        stdout:
          'LabWare Safe Workspace Terminal (allowlisted commands, no shell injection):\n' +
          '  kicad-cli --version              Check installed KiCad CLI version\n' +
          '  kicad-cli sch erc <file>         Run real KiCad ERC on a schematic\n' +
          '  ls [-la] [dir]                   List files in the workspace\n' +
          '  pwd                              Show current workspace directory\n' +
          '  find [dir] -maxdepth 2           Find schematics & PCBs\n' +
          '  cat / head / tail / wc <file>    Inspect text files inside workspace\n',
        stderr: '',
        durationMs: 0,
      });
    }

    if (bin === 'pwd') {
      return c.json({ exitCode: 0, cwd: targetCwd, stdout: `${targetCwd}\n`, stderr: '', durationMs: 0 });
    }

    const ALLOWED_BINS = new Set(['kicad-cli', 'ls', 'find', 'cat', 'head', 'tail', 'wc']);
    if (!ALLOWED_BINS.has(bin)) {
      return c.json({
        exitCode: 126,
        cwd: targetCwd,
        stdout: '',
        stderr: `Command "${bin}" is not in the safe LabWare terminal allowlist (${Array.from(ALLOWED_BINS).join(', ')}, pwd, help).`,
        durationMs: 0,
      });
    }

    // Block parent-directory traversal outside workspace for filesystem inspection commands
    if (bin !== 'kicad-cli') {
      for (const a of args) {
        if (a.includes('..') || (path.isAbsolute(a) && !path.resolve(a).startsWith(workspaceRoot))) {
          return c.json({
            exitCode: 126,
            cwd: targetCwd,
            stdout: '',
            stderr: `Path argument "${a}" is outside the LabWare workspace (${workspaceRoot}).`,
            durationMs: 0,
          });
        }
      }
    }

    const execBin =
      bin === 'kicad-cli'
        ? config.kicadCliPath || (await detectKicad(config.kicadCliPath)).cliPath || 'kicad-cli'
        : bin;
    const started = performance.now();
    try {
      const { stdout, stderr } = await execFileAsync(execBin, args, {
        cwd: targetCwd,
        timeout: 15_000,
        maxBuffer: 1024 * 1024,
      });
      return c.json({
        exitCode: 0,
        cwd: targetCwd,
        stdout: stdout.slice(0, 30_000),
        stderr: stderr.slice(0, 10_000),
        durationMs: Math.round(performance.now() - started),
      });
    } catch (err) {
      const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
      return c.json({
        exitCode: typeof e.code === 'number' ? e.code : 1,
        cwd: targetCwd,
        stdout: String(e.stdout ?? '').slice(0, 30_000),
        stderr: String(e.stderr || e.message || 'Command failed').slice(0, 10_000),
        durationMs: Math.round(performance.now() - started),
      });
    }
  });

  // Post-ERC MCU Firmware Starter generated strictly from real KiCad netlist (notes.md #24)
  app.post('/api/projects/firmware-starter', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      framework?: FirmwareFramework;
    };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }
    try {
      const opened = await openKicadProject(schPath);
      const netlistOut = await exportSchematicNetlist(opened.schPath, undefined, {
        cliPath: config.kicadCliPath,
      });
      const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
      const starter = generateFirmwareStarter({
        projectName: opened.name,
        symbols: opened.parsed.symbols,
        netlist: parsedNetlist,
        framework: body.framework,
      });
      return c.json(starter);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Post-ERC PCB Stackup & Board Advisor generated strictly from real KiCad netlist (notes.md #27)
  app.post('/api/projects/pcb-advisor', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }
    try {
      const opened = await openKicadProject(schPath);
      const netlistOut = await exportSchematicNetlist(opened.schPath, undefined, {
        cliPath: config.kicadCliPath,
      });
      const parsedNetlist = parseKicadNetlist(netlistOut.rawSexpr);
      const advisor = generatePcbStackupOptions(opened.parsed.symbols, parsedNetlist);
      return c.json(advisor);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Module 1: Discover real installed KiCad demo schematics on disk
  app.get('/api/kicad/demos', async (c) => {
    const demos = await listInstalledKicadDemoSchematics(20);
    return c.json({ demos });
  });

  // Module 1: Run real kicad-cli ERC + SVG + BOM + Netlist on any real .kicad_sch file
  app.post('/api/kicad/inspect', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required', code: 'INVALID_SCHEMATIC_PATH' }, 400);
    }

    try {
      const cliOpts = { cliPath: config.kicadCliPath };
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
  });

  // Module 1: Export real PDF via kicad-cli sch export pdf
  app.post('/api/kicad/export-pdf', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required', code: 'INVALID_SCHEMATIC_PATH' }, 400);
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-pdf-'));
    try {
      const baseName =
        path.basename(schPath, '.kicad_sch').replace(/[^a-zA-Z0-9._-]/g, '_') || 'schematic';
      const outPath = path.join(tmpDir, `${baseName}.pdf`);
      await exportSchematicPdf(schPath, outPath, { cliPath: config.kicadCliPath });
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
  });

  // Module 1: Launch real desktop KiCad Schematic Editor on the given .kicad_sch file
  app.post('/api/kicad/open', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required', code: 'INVALID_SCHEMATIC_PATH' }, 400);
    }

    try {
      const result = await openInKicad(schPath);
      return c.json(result);
    } catch (err) {
      if (err instanceof KicadCliError) {
        return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
      }
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
    }
  });

  // Module 2: Real KiCad + LabWare Maker symbol index statistics
  app.get('/api/symbols/stats', async (c) => {
    const idx = await getSymbolIndex();
    return c.json(idx.getStats());
  });

  // Module 2: Search indexed official KiCad + Maker symbols
  app.get('/api/symbols/search', async (c) => {
    const idx = await getSymbolIndex();
    const query = c.req.query('q') ?? '';
    const library = c.req.query('library') ?? undefined;
    const rawSource = c.req.query('sourceKind');
    const sourceKind: SymbolSourceKind | undefined =
      rawSource === 'official-kicad' || rawSource === 'labware-maker' ? rawSource : undefined;
    const limitRaw = Number.parseInt(c.req.query('limit') ?? '40', 10);
    const limit = Number.isFinite(limitRaw) ? limitRaw : 40;

    const results = idx.searchSymbols({ query, library, sourceKind, limit });
    return c.json({ count: results.length, results });
  });

  // Module 2: Full real pinout, properties, and optional real kicad-cli SVG preview for a symbol
  app.get('/api/symbols/detail', async (c) => {
    const libId = (c.req.query('libId') ?? '').trim();
    if (!libId || !libId.includes(':')) {
      return c.json({ error: 'libId query param in "Library:Symbol" format is required' }, 400);
    }

    const idx = await getSymbolIndex();
    const detail = await idx.getSymbol(libId);
    if (!detail) {
      return c.json({ error: `Symbol "${libId}" not found in indexed KiCad libraries` }, 404);
    }

    const includeSvg = c.req.query('preview') !== '0';
    let previewSvg: string | null = null;
    let previewError: string | null = null;

    if (includeSvg) {
      const standaloneSexpr = await idx.extractLibSymbolSexpr(libId);
      if (standaloneSexpr) {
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
            cliPath: config.kicadCliPath,
            noBackgroundColor: true,
          });
          const rawSvg = svgOut.files[0]?.svg ?? null;
          if (rawSvg) {
            // Crop A4 viewBox tightly around the placed symbol so both small passives and large MCUs render legibly
            const padX = Math.max(10, (symMaxX - symMinX) * 0.28);
            const padY = Math.max(9, (symMaxY - symMinY) * 0.22);
            const vbMinX = Math.max(0, symMinX - padX);
            const vbMinY = Math.max(0, refY - padY);
            const vbW = Math.max(28, symMaxX - symMinX + padX * 2);
            const vbH = Math.max(22, valY - refY + padY * 2);
            const croppedViewBox = `${vbMinX.toFixed(2)} ${vbMinY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`;
            previewSvg = rawSvg.replace(
              /<svg\b([^>]*)>/,
              (_m, attrs: string) => {
                const cleaned = attrs
                  .replace(/\s+viewBox="[^"]*"/g, '')
                  .replace(/\s+width="[^"]*"/g, '')
                  .replace(/\s+height="[^"]*"/g, '');
                return `<svg${cleaned} viewBox="${croppedViewBox}" preserveAspectRatio="xMidYMid meet">`;
              },
            );
          }
        } catch (err) {
          previewError = err instanceof Error ? err.message : String(err);
        } finally {
          await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }

    return c.json({ symbol: detail, previewSvg, previewError });
  });

  // Module 3: List real KiCad projects in workspaceDir
  app.get('/api/projects', async (c) => {
    const projects = await listWorkspaceProjects(config.workspaceDir);
    return c.json({ workspaceDir: config.workspaceDir, projects });
  });

  // Module 3: Create a new real KiCad project folder (.kicad_pro, .kicad_sch, sym-lib-table, .labware/)
  app.post('/api/projects', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string; title?: string };
    const name = (body.name ?? '').trim();
    if (!name) {
      return c.json({ error: 'Project name is required' }, 400);
    }

    try {
      const created = await createKicadProject({
        workspaceDir: config.workspaceDir,
        name,
        title: body.title?.trim() || name,
      });
      const payload = await buildOpenProjectResponse(created.schPath);
      return c.json(payload, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = message.includes('already exists') ? 409 : 400;
      return c.json({ error: message }, status);
    }
  });

  // Multi-schematic support: add another .kicad_sch to an existing project folder (notes.md #43)
  app.post('/api/projects/schematics', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string;
      name?: string;
      title?: string;
    };
    const projectDir = (body.projectDir ?? '').trim();
    const name = (body.name ?? '').trim();
    if (!projectDir || !name) {
      return c.json({ error: 'projectDir and name are required' }, 400);
    }
    try {
      const created = await addSchematicToProject({
        projectDir,
        name,
        title: body.title?.trim() || name,
      });
      const payload = await buildOpenProjectResponse(created.schPath);
      return c.json(payload, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = message.includes('already exists') ? 409 : 400;
      return c.json({ error: message }, status);
    }
  });

  // Multi-PCB support: add a native .kicad_pcb board file to an existing project folder (notes.md #43)
  app.post('/api/projects/pcbs', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string;
      name?: string;
    };
    const projectDir = (body.projectDir ?? '').trim();
    const name = (body.name ?? '').trim();
    if (!projectDir || !name) {
      return c.json({ error: 'projectDir and name are required' }, 400);
    }
    try {
      const created = await addPcbToProject({ projectDir, name });
      // Auto-populate starter layout from primary project schematic if components exist
      try {
        const dirFiles = await fs.readdir(projectDir);
        const primarySch =
          dirFiles.find((f) => f === `${path.basename(projectDir)}.kicad_sch`) ??
          dirFiles.find((f) => f.endsWith('.kicad_sch'));
        if (primarySch) {
          await ensureStarterPcbLayout({
            schPath: path.join(projectDir, primarySch),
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
  });

  // Module 3: Open ANY real .kicad_sch file on disk with live SVG, ERC, BOM, snapshots & lock state
  app.post('/api/projects/open', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { schPath?: string };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }

    try {
      const payload = await buildOpenProjectResponse(schPath);
      return c.json(payload);
    } catch (err) {
      if (err instanceof KicadCliError) {
        return c.json({ error: err.message, code: err.code }, mapKicadErrorStatus(err));
      }
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Module 3: Apply typed lossless schematic operations with SHA-256 concurrency & lock guards (R11, R12, R13)
  app.post('/api/projects/apply-ops', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      expectedSha256?: string;
      operations?: SchematicOperation[];
      summary?: string;
    };
    const schPath = (body.schPath ?? '').trim();
    const expectedSha256 = (body.expectedSha256 ?? '').trim();
    if (!schPath || !expectedSha256 || !Array.isArray(body.operations) || body.operations.length === 0) {
      return c.json(
        { error: 'schPath, expectedSha256, and non-empty operations[] are required' },
        400,
      );
    }

    try {
      const [opened, symbolIndex] = await Promise.all([
        openKicadProject(schPath),
        getSymbolIndex(),
      ]);

      // Reject stale base hash immediately before even transforming
      if (opened.sha256 !== expectedSha256) {
        throw new ConcurrencyConflictError(opened.schPath, expectedSha256, opened.sha256);
      }

      const applied = await applySchematicOperations(
        opened.source,
        body.operations,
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
        summary: body.summary?.trim() || applied.changes.join('; '),
      });

      const kicadOutOfSync = await isSchematicLockedByKicad(committed.opened.schPath);
      const refreshed = await buildOpenProjectResponse(committed.opened.schPath);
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
  });

  // Module 3: 1-click Snapshot Undo / Restore (R12)
  app.post('/api/projects/restore-snapshot', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      snapshotId?: string;
    };
    const schPath = (body.schPath ?? '').trim();
    const snapshotId = (body.snapshotId ?? '').trim();
    if (!schPath || !snapshotId) {
      return c.json({ error: 'schPath and snapshotId are required' }, 400);
    }

    try {
      const restored = await restoreProjectSnapshot(schPath, snapshotId);
      const kicadOutOfSync = await isSchematicLockedByKicad(restored.opened.schPath);
      const refreshed = await buildOpenProjectResponse(restored.opened.schPath);
      return c.json({
        ...refreshed,
        restoredSnapshot: restored.restoredSnapshot,
        kicadOutOfSync,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Project Notes metadata persistence (notes.md line 107)
  app.post('/api/projects/notes', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      notes?: string;
    };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }
    try {
      const state = await setProjectNotes(schPath, String(body.notes ?? ''));
      return c.json({
        notes: state.notes ?? '',
        notesUpdatedAt: state.notesUpdatedAt ?? null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Real Hardware Breadboard Setup & Wiring Guide (full & partial regeneration — notes.md lines 95-97)
  app.get('/api/projects/breadboard-guide', async (c) => {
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
  });

  app.post('/api/projects/breadboard-guide/generate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      scope?: 'full' | 'partial';
      sectionId?: string;
      targetRefs?: string[];
      userInstruction?: string;
      model?: string;
      effort?: AiEffortLevel;
    };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath) {
      return c.json({ error: 'schPath is required' }, 400);
    }
    try {
      const result = await generateBreadboardGuide({
        schPath,
        transport,
        kicadCliPath: config.kicadCliPath,
        model: body.model?.trim() || undefined,
        effort: body.effort,
        scope: body.scope === 'partial' ? 'partial' : 'full',
        sectionId: body.sectionId?.trim() || undefined,
        targetRefs: Array.isArray(body.targetRefs) ? body.targetRefs : undefined,
        userInstruction: body.userInstruction?.trim() || undefined,
      });
      return c.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Active & Recent AI Run State Recovery + Real Server-Side Cancellation (Audit P0 #4)
  app.get('/api/runs/active', async (c) => {
    const run = await runRegistry.getLatestRun();
    return c.json({ run });
  });

  app.post('/api/runs/:runId/cancel', async (c) => {
    const runId = c.req.param('runId');
    const result = runRegistry.cancelRun(runId);
    return c.json(result, result.status === 'not_found' ? 404 : 200);
  });

  // Persistent Diagnostic Logs: 1-Click Markdown Report & AI Root-Cause Debugger (v2.5)
  app.get('/api/debug/report', async (c) => {
    const schPath = (c.req.query('schPath') ?? '').trim() || undefined;
    const runId = (c.req.query('runId') ?? '').trim() || undefined;
    const limit = Number.parseInt(c.req.query('limit') ?? '6', 10) || 6;
    const kicad = await detectKicad(config.kicadCliPath).catch(() => null);
    const report = await debugLogger.buildMarkdownReport({
      schPath,
      runId,
      limit,
      kicadVersion: kicad?.version ?? 'unknown',
      defaultModel: transport.defaultModel,
      kicadCliPath: config.kicadCliPath,
    });
    return c.json(report);
  });

  app.post('/api/debug/ai-diagnose', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      runId?: string;
      errorMessage?: string;
      prompt?: string;
      model?: string;
    };
    try {
      const kicad = await detectKicad(config.kicadCliPath).catch(() => null);
      const out = await diagnoseFailureWithAi({
        logger: debugLogger,
        transport,
        schPath: body.schPath?.trim() || undefined,
        runId: body.runId?.trim() || undefined,
        errorMessage: body.errorMessage?.trim() || undefined,
        prompt: body.prompt?.trim() || undefined,
        kicadCliPath: config.kicadCliPath,
        kicadVersion: kicad?.version ?? 'unknown',
        model: body.model?.trim() || undefined,
      });
      return c.json(out);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  app.get('/api/runs/:runId/stream', async (c) => {
    const runId = c.req.param('runId');
    const existing = runRegistry.getRun(runId);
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

      const buffered = runRegistry.getBufferedEvents(runId);
      for (const ev of buffered) {
        send(ev.eventName, ev.payload);
      }

      const current = runRegistry.getRun(runId);
      if (!current || current.status !== 'running') {
        await writeChain;
        return;
      }

      await new Promise<void>((resolve) => {
        const unsub = runRegistry.subscribe(runId, (ev) => {
          send(ev.eventName, ev.payload);
          if (
            ev.eventName === 'completed' ||
            ev.eventName === 'result' ||
            ev.eventName === 'assistant_applied' ||
            ev.eventName === 'error' ||
            ev.eventName === 'safety_declined' ||
            ev.eventName === 'architecture_proposed' ||
            ev.eventName === 'architecture_proposal' ||
            ev.eventName === 'proposed' ||
            ev.eventName === 'assistant_proposal' ||
            ev.eventName === 'assistant_answer' ||
            ev.eventName === 'conflict'
          ) {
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
  });

  // Module 3: Update locked/pinned component refs (R13)
  app.post('/api/projects/locks', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      lockedRefs?: string[];
    };
    const schPath = (body.schPath ?? '').trim();
    if (!schPath || !Array.isArray(body.lockedRefs)) {
      return c.json({ error: 'schPath and lockedRefs[] are required' }, 400);
    }

    try {
      const state = await setLockedComponentRefs(schPath, body.lockedRefs);
      return c.json({ lockedRefs: state.lockedRefs });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
  });

  // Module 3: Live SSE watcher stream emitting disk saves (Cmd+S in KiCad) & .lck status changes
  app.get('/api/projects/watch', async (c) => {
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

      // Keep SSE connection open until client disconnects
      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
    });
  });

  // Module 6: Live Gemini Prompt-to-Schematic Generation Pipeline (Architect -> Engineer -> ERC -> EE Critic + Plan-First)
  app.post('/api/generate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      model?: string;
      effort?: AiEffortLevel;
      bomText?: string;
      specUrl?: string;
      image?: InlineImageAttachment;
      customRules?: string;
      planFirst?: boolean;
      architecturePlanId?: string;
      approvedArchitecture?: SystemArchitectureSpec;
      userTweaks?: string;
    };
    const stagedPlan = body.architecturePlanId?.trim()
      ? architectureStore.get(body.architecturePlanId.trim())
      : null;
    const prompt = (body.prompt ?? stagedPlan?.prompt ?? '').trim();
    if (!prompt) {
      return c.json({ error: 'prompt is required' }, 400);
    }
    const approvedArchitecture = body.approvedArchitecture ?? stagedPlan?.architecture;
    if (body.architecturePlanId?.trim() && stagedPlan) {
      architectureStore.delete(body.architecturePlanId.trim());
    }

    const trackedRun = runRegistry.startRun({
      kind: 'generate',
      prompt,
      mode: body.planFirst && !approvedArchitecture ? 'plan-first' : 'generate',
    });

    // Decouple pipeline execution from HTTP disconnect so closing/reloading browser recovers live progress,
    // while explicit Stop calls POST /api/runs/:runId/cancel to abort server-side work!
    const runStartMs = performance.now();
    const runSignal = runRegistry.getAbortSignal(trackedRun.runId);
    const pipelinePromise = (async () => {
      let lastSchPath: string | undefined;
      let lastModelUsed: string | undefined;
      let lastFallbackUsed = false;
      let ercAfter: { errors: number; warnings: number } | undefined;
      try {
        const symbolIndex = await getSymbolIndex();
        await runGenerationPipeline({
          prompt,
          workspaceDir: config.workspaceDir,
          symbolIndex,
          transport,
          architectureStore,
          kicadCliPath: config.kicadCliPath,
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
          deadlineMs: Date.now() + 110_000,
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
            runRegistry.recordEvent(trackedRun.runId, ev.type, ev);
          },
        });
        await debugLogger.log({
          runId: trackedRun.runId,
          kind: 'generate',
          schPath: lastSchPath,
          prompt,
          mode: body.planFirst && !approvedArchitecture ? 'plan-first' : 'generate',
          editPath: 'generate',
          modelRequested: body.model?.trim() || transport.defaultModel,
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
          runRegistry.recordEvent(trackedRun.runId, 'error', { type: 'error', message });
        }
        await debugLogger.log({
          runId: trackedRun.runId,
          kind: 'generate',
          schPath: lastSchPath,
          prompt,
          mode: body.planFirst && !approvedArchitecture ? 'plan-first' : 'generate',
          editPath: 'generate',
          modelRequested: body.model?.trim() || transport.defaultModel,
          durationMs: Math.round(performance.now() - runStartMs),
          status: isCancelled ? 'cancelled' : 'error',
          errorMessage: message,
          errorStack: err instanceof Error ? err.stack : undefined,
        });
      }
    })();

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

      const unsub = runRegistry.subscribe(trackedRun.runId, (ev) => {
        void sendEvent(ev.eventName, ev.payload);
      });
      stream.onAbort(() => {
        closed = true;
        unsub();
      });

      // Replay initial run_started event immediately
      for (const ev of runRegistry.getBufferedEvents(trackedRun.runId)) {
        void sendEvent(ev.eventName, ev.payload);
      }

      await Promise.race([
        pipelinePromise,
        new Promise<void>((resolve) => {
          stream.onAbort(() => resolve());
        }),
      ]);
      unsub();
      await writeChain;
    });
  });

  // Module 7: Open-Schematic AI Assistant (Auto | Review | Ask — strictly scoped to open .kicad_sch)
  app.post('/api/assistant', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      schPath?: string;
      prompt?: string;
      mode?: string;
      expectedSha256?: string;
      model?: string;
      effort?: AiEffortLevel;
      image?: InlineImageAttachment;
      customRules?: string;
    };
    const schPath = (body.schPath ?? '').trim();
    const prompt = (body.prompt ?? '').trim();
    const rawMode = (body.mode ?? 'auto').trim().toLowerCase();
    const mode: AssistantMode =
      rawMode === 'review' || rawMode === 'ask' ? rawMode : 'auto';

    if (!schPath || !prompt) {
      return c.json({ error: 'schPath and prompt are required' }, 400);
    }

    const trackedRun = runRegistry.startRun({
      kind: 'assistant',
      prompt,
      mode,
      schPath,
    });

    const runStartMs = performance.now();
    const runSignal = runRegistry.getAbortSignal(trackedRun.runId);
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
        const symbolIndex = await getSymbolIndex();
        await runAssistantPipeline({
          schPath,
          prompt,
          mode,
          expectedSha256: body.expectedSha256?.trim() || undefined,
          model: body.model?.trim() || undefined,
          effort: body.effort,
          image: body.image,
          customRules: body.customRules,
          symbolIndex,
          transport,
          proposalStore,
          kicadCliPath: config.kicadCliPath,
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
            runRegistry.recordEvent(trackedRun.runId, ev.type, ev);
          },
        });
        await debugLogger.log({
          runId: trackedRun.runId,
          kind: 'assistant',
          schPath,
          baseSha256: body.expectedSha256?.trim() || undefined,
          prompt,
          mode,
          editPath:
            lastModelUsed === 'local-exact-edit'
              ? 'exact-local'
              : mode === 'ask'
                ? 'ask'
                : 'delta',
          modelRequested: body.model?.trim() || transport.defaultModel,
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
          runRegistry.recordEvent(trackedRun.runId, 'error', { type: 'error', message });
        }
        await debugLogger.log({
          runId: trackedRun.runId,
          kind: 'assistant',
          schPath,
          baseSha256: body.expectedSha256?.trim() || undefined,
          prompt,
          mode,
          modelRequested: body.model?.trim() || transport.defaultModel,
          durationMs: Math.round(performance.now() - runStartMs),
          status: isCancelled ? 'cancelled' : 'error',
          errorMessage: message,
          errorStack: err instanceof Error ? err.stack : undefined,
        });
      }
    })();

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

      const unsub = runRegistry.subscribe(trackedRun.runId, (ev) => {
        void sendEvent(ev.eventName, ev.payload);
      });
      stream.onAbort(() => {
        closed = true;
        unsub();
      });

      for (const ev of runRegistry.getBufferedEvents(trackedRun.runId)) {
        void sendEvent(ev.eventName, ev.payload);
      }

      await Promise.race([
        pipelinePromise,
        new Promise<void>((resolve) => {
          stream.onAbort(() => resolve());
        }),
      ]);
      unsub();
      await writeChain;
    });
  });

  // Module 7: Apply a staged Review-mode proposal with strict R13 SHA-256 concurrency check
  app.post('/api/assistant/apply-proposal', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { proposalId?: string };
    const proposalId = (body.proposalId ?? '').trim();
    if (!proposalId) {
      return c.json({ error: 'proposalId is required' }, 400);
    }

    const proposal = proposalStore.get(proposalId);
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

      proposalStore.delete(proposalId);
      const kicadOutOfSync = await isSchematicLockedByKicad(committed.opened.schPath);
      const refreshed = await buildOpenProjectResponse(committed.opened.schPath);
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
  });

  // Module 7: Discard a staged Review-mode proposal
  app.post('/api/assistant/discard-proposal', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { proposalId?: string };
    const proposalId = (body.proposalId ?? '').trim();
    if (proposalId) proposalStore.delete(proposalId);
    return c.json({ ok: true });
  });

  return { app, config };
}

const isMain = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isMain) {
  const { app, config } = createServerApp();
  serve({ fetch: app.fetch, port: config.port, hostname: '127.0.0.1' }, async (info) => {
    const kicad = await detectKicadEnvironment(config.kicadCliPath);
    console.log(
      `[LabWare v2 Server] http://127.0.0.1:${info.port} | KiCad: ${
        kicad.installed ? `${kicad.version} (${kicad.symbolLibraryCount} symbol libs)` : 'NOT DETECTED'
      } | Gemini: ${config.geminiApiKey ? `configured (${config.geminiModel})` : 'NOT SET'}`,
    );
  });
}
