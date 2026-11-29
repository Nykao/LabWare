import {
  addSchematicToProject,
  captureExternalKicadSnapshotIfChanged,
  compileBoardLayoutToKicadPcb,
  isBlankKicadPcb,
  openKicadProject,
  parseKicadNetlist,
  sanitizeProjectSlug,
} from '@labware/core';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ServerContext } from '../models/serverContext.js';

const execFileAsync = promisify(execFile);

const SAFE_GIT_URL_PATTERNS = [
  /^https?:\/\/[^\s]+$/i,
  /^ssh:\/\/[^\s]+$/i,
  /^git@[a-zA-Z0-9._-]+:[a-zA-Z0-9._/-]+(?:\.git)?$/,
  /^file:\/\/[^\s]+$/i,
];

const SAFE_BRANCH_REGEX = /^[a-zA-Z0-9._/-]{1,120}$/;

function deriveRepoFolderName(repoUrl: string, customName?: string): string {
  if (customName?.trim()) {
    return sanitizeProjectSlug(customName.trim());
  }
  const cleaned = repoUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const lastSegment = cleaned.split(/[/:]/).filter(Boolean).pop() ?? 'cloned-project';
  return sanitizeProjectSlug(lastSegment);
}

async function scanClonedSchematics(rootDir: string, maxDepth = 4): Promise<string[]> {
  const found: string[] = [];
  const skip = new Set(['.git', 'node_modules', '.labware', 'dist', 'build']);

  async function walk(dir: string, depth: number): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (depth >= maxDepth || entry.name.startsWith('.') || skip.has(entry.name)) continue;
        await walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.kicad_sch')) {
        found.push(path.join(dir, entry.name));
      }
    }
  }

  await walk(rootDir, 0);
  found.sort((a, b) => {
    const depthDiff = a.split(path.sep).length - b.split(path.sep).length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });
  return found;
}

export class GitCloneError extends Error {
  readonly status: 400 | 409 | 502;
  constructor(message: string, status: 400 | 409 | 502 = 400) {
    super(message);
    this.name = 'GitCloneError';
    this.status = status;
  }
}

export interface CloneGitProjectResult {
  repoUrl: string;
  slug: string;
  projectDir: string;
  primarySchPath: string;
  discoveredSchematics: string[];
  initializedBlank: boolean;
}

/**
 * Safely clones a Git repository into `workspaceDir/<slug>`, discovers any existing `.kicad_sch`
 * files (including nested hardware/kicad subdirectories), and initializes a blank starter schematic
 * if the repository does not contain one yet.
 */
export async function cloneGitRepositoryToWorkspace(params: {
  workspaceDir: string;
  repoUrl: string;
  name?: string;
  branch?: string;
}): Promise<CloneGitProjectResult> {
  const repoUrl = params.repoUrl.trim();
  if (!repoUrl || repoUrl.startsWith('-')) {
    throw new GitCloneError('Please enter a valid Git repository URL (https://, ssh://, or git@...).', 400);
  }
  if (!SAFE_GIT_URL_PATTERNS.some((re) => re.test(repoUrl))) {
    throw new GitCloneError(
      'Unsupported Git URL format. Use https://github.com/org/repo.git, ssh://..., or git@github.com:org/repo.git.',
      400,
    );
  }

  const branch = params.branch?.trim();
  if (branch && (branch.startsWith('-') || !SAFE_BRANCH_REGEX.test(branch))) {
    throw new GitCloneError('Invalid Git branch name.', 400);
  }

  const resolvedWorkspace = path.resolve(params.workspaceDir);
  await fs.mkdir(resolvedWorkspace, { recursive: true });

  const slug = deriveRepoFolderName(repoUrl, params.name);
  const targetDir = path.resolve(resolvedWorkspace, slug);
  if (!targetDir.startsWith(`${resolvedWorkspace}${path.sep}`)) {
    throw new GitCloneError('Invalid target folder name.', 400);
  }

  const alreadyExists = await fs
    .access(targetDir)
    .then(() => true)
    .catch(() => false);
  if (alreadyExists) {
    throw new GitCloneError(
      `A project folder named "${slug}" already exists in your workspace. Choose a different folder name or open the existing project.`,
      409,
    );
  }

  const gitArgs = ['clone', '--depth', '1'];
  if (branch) {
    gitArgs.push('--branch', branch);
  }
  gitArgs.push('--', repoUrl, targetDir);

  try {
    await execFileAsync('git', gitArgs, {
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  } catch (err) {
    // Clean up any partial clone folder on failure
    await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
    const e = err as { stderr?: string; message?: string; code?: string };
    const stderr = (e.stderr ?? '').trim();
    const detail = stderr || e.message || 'git clone failed';
    if (e.code === 'ENOENT') {
      throw new GitCloneError('`git` CLI is not installed or not available on PATH.', 502);
    }
    throw new GitCloneError(`Git clone failed: ${detail.slice(0, 320)}`, 502);
  }

  const discoveredSchematics = await scanClonedSchematics(targetDir, 4);
  if (discoveredSchematics.length > 0) {
    const preferred =
      discoveredSchematics.find((p) => path.basename(p, '.kicad_sch').toLowerCase() === slug.toLowerCase()) ??
      discoveredSchematics[0]!;
    return {
      repoUrl,
      slug,
      projectDir: targetDir,
      primarySchPath: preferred,
      discoveredSchematics,
      initializedBlank: false,
    };
  }

  // No .kicad_sch found in repo yet — initialize a clean blank schematic so LabWare can open it right away
  const created = await addSchematicToProject({
    projectDir: targetDir,
    name: slug,
    title: slug,
  });
  return {
    repoUrl,
    slug,
    projectDir: targetDir,
    primarySchPath: created.schPath,
    discoveredSchematics: [created.schPath],
    initializedBlank: true,
  };
}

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
