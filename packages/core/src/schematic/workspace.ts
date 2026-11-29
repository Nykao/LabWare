import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { getKicadLockFilePath } from '../kicad/cli.js';
import { buildProjectSymLibTable, resolveBundledMakerLibraryPath } from '../symbols/symbolIndex.js';
import {
  buildBlankKicadSchematic,
  buildMinimalKicadProjectJson,
  parseKicadSchematic,
  type ParsedSchematic,
} from './engine.js';
import { CircuitBlueprintSchema, type CircuitBlueprint } from './blueprintCompiler.js';

export interface PersistentDiagnostic {
  id: string;
  code: string;
  severity: 'error' | 'warning' | 'info';
  source: 'synthesis' | 'repair' | 'safety' | 'sync';
  message: string;
  targetRefs?: string[];
  createdAt: string;
}

export interface SnapshotRecord {
  id: string;
  timestamp: string;
  source:
    | 'create'
    | 'ai-generate'
    | 'ai-edit'
    | 'manual-kicad'
    | 'manual-checkpoint'
    | 'pre-restore'
    | 'op';
  summary: string;
  fileName: string;
  sha256: string;
}

export interface ProjectLabwareState {
  version: 2;
  lastKnownDiskSha256?: string;
  lockedRefs: string[];
  diagnostics: PersistentDiagnostic[];
  snapshots: SnapshotRecord[];
  notes?: string;
  notesUpdatedAt?: string;
}

export const BreadboardWireStepSchema = z.object({
  step: z.number().int().positive(),
  fromRef: z.string(),
  fromPin: z.string(),
  toRef: z.string(),
  toPin: z.string(),
  netName: z.string(),
  wireColor: z.enum(['Red', 'Black', 'Yellow', 'Blue', 'Green', 'Orange', 'White', 'Purple']),
  note: z.string(),
});

export const BreadboardSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  targetRefs: z.array(z.string()),
  placementTip: z.string(),
  wires: z.array(BreadboardWireStepSchema),
  verificationCheck: z.string(),
});

export const BreadboardGuideSchema = z.object({
  projectName: z.string(),
  generatedAt: z.string(),
  schematicSha256: z.string(),
  overview: z.string(),
  safetyChecklist: z.array(z.string()),
  toolsAndParts: z.array(
    z.object({
      ref: z.string(),
      value: z.string(),
      breadboardNotes: z.string(),
    }),
  ),
  sections: z.array(BreadboardSectionSchema),
  firstPowerOnSteps: z.array(z.string()),
});

export type BreadboardWireStep = z.infer<typeof BreadboardWireStepSchema>;
export type BreadboardSection = z.infer<typeof BreadboardSectionSchema>;
export type BreadboardGuide = z.infer<typeof BreadboardGuideSchema>;

export interface ProjectSchematicEntry {
  name: string;
  schPath: string;
  sha256: string;
  mtimeMs: number;
  lockedByKicad: boolean;
}

export interface ProjectPcbEntry {
  name: string;
  pcbPath: string;
  mtimeMs: number;
}

export interface ProjectSummary {
  name: string;
  projectDir: string;
  schPath: string;
  proPath: string | null;
  sha256: string;
  mtimeMs: number;
  lockedByKicad: boolean;
  snapshotCount: number;
  lockedRefs: string[];
  persistentDiagnosticCount: number;
  notes?: string;
  notesUpdatedAt?: string;
  schematics: ProjectSchematicEntry[];
  pcbs: ProjectPcbEntry[];
}

export interface OpenedProjectSnapshot {
  name: string;
  projectDir: string;
  schPath: string;
  proPath: string | null;
  sha256: string;
  mtimeMs: number;
  lockedByKicad: boolean;
  source: string;
  parsed: ParsedSchematic;
  state: ProjectLabwareState;
}

export interface SchematicDiskChangeEvent {
  schPath: string;
  sha256: string;
  mtimeMs: number;
  lockedByKicad: boolean;
  timestamp: string;
}

export class ConcurrencyConflictError extends Error {
  readonly code = 'CONCURRENCY_CONFLICT' as const;
  readonly expectedSha256: string;
  readonly actualSha256: string;
  readonly schPath: string;

  constructor(schPath: string, expectedSha256: string, actualSha256: string) {
    super(
      `Schematic changed on disk since your action started (expected ${expectedSha256.slice(0, 8)}, found ${actualSha256.slice(0, 8)}). Reload or re-run against the latest saved KiCad file so manual edits are never overwritten.`,
    );
    this.name = 'ConcurrencyConflictError';
    this.schPath = schPath;
    this.expectedSha256 = expectedSha256;
    this.actualSha256 = actualSha256;
  }
}

const PersistentDiagnosticSchema = z.object({
  id: z.string(),
  code: z.string(),
  severity: z.enum(['error', 'warning', 'info']),
  source: z.enum(['synthesis', 'repair', 'safety', 'sync']),
  message: z.string(),
  targetRefs: z.array(z.string()).optional(),
  createdAt: z.string(),
});

const SnapshotRecordSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  source: z.enum([
    'create',
    'ai-generate',
    'ai-edit',
    'manual-kicad',
    'manual-checkpoint',
    'pre-restore',
    'op',
  ]),
  summary: z.string(),
  fileName: z.string(),
  sha256: z.string(),
});

const ProjectLabwareStateSchema = z.object({
  version: z.literal(2),
  lastKnownDiskSha256: z.string().optional(),
  lockedRefs: z.array(z.string()).default([]),
  diagnostics: z.array(PersistentDiagnosticSchema).default([]),
  snapshots: z.array(SnapshotRecordSchema).default([]),
  notes: z.string().optional(),
  notesUpdatedAt: z.string().optional(),
});

export function computeSha256(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function getLabwareMetaDir(schPath: string): string {
  return path.join(path.dirname(path.resolve(schPath)), '.labware');
}

function isPrimarySchematicForDir(schPath: string): boolean {
  const resolved = path.resolve(schPath);
  const dirName = path.basename(path.dirname(resolved));
  const baseName = path.basename(resolved, '.kicad_sch');
  return baseName === dirName;
}

function getStateFilePath(schPath: string): string {
  const metaDir = getLabwareMetaDir(schPath);
  if (isPrimarySchematicForDir(schPath)) {
    return path.join(metaDir, 'state.json');
  }
  const base = sanitizeProjectSlug(path.basename(schPath, '.kicad_sch'));
  return path.join(metaDir, `${base}.state.json`);
}

function getSnapshotsDir(schPath: string): string {
  return path.join(getLabwareMetaDir(schPath), 'snapshots');
}

function getLastSyncedFilePath(schPath: string): string {
  const metaDir = getLabwareMetaDir(schPath);
  if (isPrimarySchematicForDir(schPath)) {
    return path.join(metaDir, 'last-synced.kicad_sch');
  }
  const base = sanitizeProjectSlug(path.basename(schPath, '.kicad_sch'));
  return path.join(metaDir, `${base}.last-synced.kicad_sch`);
}

function getBlueprintFilePath(schPath: string): string {
  const metaDir = getLabwareMetaDir(schPath);
  if (isPrimarySchematicForDir(schPath)) {
    return path.join(metaDir, 'blueprint.json');
  }
  const base = sanitizeProjectSlug(path.basename(schPath, '.kicad_sch'));
  return path.join(metaDir, `${base}.blueprint.json`);
}

const projectFileLocks = new Map<string, Promise<unknown>>();

/**
 * Serializes all mutating LabWare operations on the same canonical schematic path so two
 * simultaneous writes against the same base SHA-256 can never overwrite each other (Audit P0 #1).
 */
async function withProjectFileLock<T>(schPath: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(schPath);
  const prev = projectFileLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  projectFileLocks.set(key, chained);

  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (projectFileLocks.get(key) === chained) {
      projectFileLocks.delete(key);
    }
  }
}

const StoredBlueprintEnvelopeSchema = z.object({
  schemaVersion: z.literal(1),
  sourceSha256: z.string().optional(),
  savedAt: z.string(),
  blueprint: CircuitBlueprintSchema,
});

export async function saveProjectBlueprint(
  schPath: string,
  blueprint: CircuitBlueprint,
  sourceSha256?: string,
): Promise<void> {
  try {
    let resolvedSha = sourceSha256;
    if (!resolvedSha) {
      try {
        const disk = await fs.readFile(path.resolve(schPath), 'utf8');
        resolvedSha = computeSha256(disk);
      } catch {
        // Optional if file is not yet written
      }
    }
    const envelope = {
      schemaVersion: 1 as const,
      sourceSha256: resolvedSha,
      savedAt: new Date().toISOString(),
      blueprint,
    };
    await atomicWriteFile(getBlueprintFilePath(schPath), `${JSON.stringify(envelope, null, 2)}\n`);
  } catch {
    // Ignore read-only directories (e.g. installed KiCad demo folders)
  }
}

/**
 * Reads a persisted `.labware/blueprint.json` ONLY when it matches `expectedSha256` (Audit P0 #2).
 * Returns `null` if missing or stale (after Undo, manual KiCad edits, or surgical delta patches),
 * forcing callers to reconstruct a 100% fresh blueprint from the live KiCad netlist.
 */
export async function readProjectBlueprint(
  schPath: string,
  expectedSha256?: string,
): Promise<CircuitBlueprint | null> {
  try {
    const raw = await fs.readFile(getBlueprintFilePath(schPath), 'utf8');
    const json = JSON.parse(raw) as unknown;

    const envParsed = StoredBlueprintEnvelopeSchema.safeParse(json);
    if (envParsed.success) {
      if (expectedSha256 && envParsed.data.sourceSha256 !== expectedSha256) {
        return null;
      }
      return envParsed.data.blueprint;
    }

    // Legacy unwrapped blueprint.json: treat as stale whenever caller enforces a specific revision hash
    if (expectedSha256) {
      return null;
    }
    const legacy = CircuitBlueprintSchema.safeParse(json);
    return legacy.success ? legacy.data : null;
  } catch {
    return null;
  }
}

function getBreadboardGuideFilePath(schPath: string): string {
  const metaDir = getLabwareMetaDir(schPath);
  if (isPrimarySchematicForDir(schPath)) {
    return path.join(metaDir, 'breadboard-guide.json');
  }
  const base = sanitizeProjectSlug(path.basename(schPath, '.kicad_sch'));
  return path.join(metaDir, `${base}.breadboard-guide.json`);
}

export async function saveBreadboardGuide(
  schPath: string,
  guide: BreadboardGuide,
): Promise<void> {
  await atomicWriteFile(
    getBreadboardGuideFilePath(schPath),
    `${JSON.stringify(guide, null, 2)}\n`,
  );
}

export async function readBreadboardGuide(schPath: string): Promise<BreadboardGuide | null> {
  try {
    const raw = await fs.readFile(getBreadboardGuideFilePath(schPath), 'utf8');
    const parsed = BreadboardGuideSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
  );
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function readProjectLabwareState(schPath: string): Promise<ProjectLabwareState> {
  const statePath = getStateFilePath(schPath);
  try {
    const raw = await fs.readFile(statePath, 'utf8');
    const parsed = ProjectLabwareStateSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // Missing or unreadable state file: initialize cleanly without losing .kicad_sch
  }
  return {
    version: 2,
    lockedRefs: [],
    diagnostics: [],
    snapshots: [],
  };
}

export async function writeProjectLabwareState(
  schPath: string,
  state: ProjectLabwareState,
): Promise<void> {
  await atomicWriteFile(getStateFilePath(schPath), `${JSON.stringify(state, null, 2)}\n`);
}

export async function isSchematicLockedByKicad(schPath: string): Promise<boolean> {
  return fileExists(getKicadLockFilePath(schPath));
}

export function sanitizeProjectSlug(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'untitled-circuit';
}

/**
 * Creates a standard KiCad project folder (`<name>.kicad_pro`, `<name>.kicad_sch`,
 * `sym-lib-table`, and `.labware/state.json`) cleanly on disk.
 */
export async function createKicadProject(options: {
  workspaceDir: string;
  name: string;
  title?: string;
  makerLibraryPath?: string | null;
}): Promise<OpenedProjectSnapshot> {
  const slug = sanitizeProjectSlug(options.name);
  const projectDir = path.join(path.resolve(options.workspaceDir), slug);
  await fs.mkdir(projectDir, { recursive: true });

  const schPath = path.join(projectDir, `${slug}.kicad_sch`);
  const proPath = path.join(projectDir, `${slug}.kicad_pro`);

  if (await fileExists(schPath)) {
    throw new Error(`Project already exists at ${schPath}`);
  }

  const schContent = buildBlankKicadSchematic({ title: options.title ?? options.name });
  await atomicWriteFile(proPath, buildMinimalKicadProjectJson(slug));
  await atomicWriteFile(schPath, schContent);

  const makerLibPath =
    options.makerLibraryPath !== undefined
      ? options.makerLibraryPath
      : await resolveBundledMakerLibraryPath();
  if (makerLibPath) {
    await atomicWriteFile(
      path.join(projectDir, 'sym-lib-table'),
      buildProjectSymLibTable(makerLibPath),
    );
  }

  const sha256 = computeSha256(schContent);
  const initialSnap = await saveSnapshot(schPath, schContent, {
    source: 'create',
    summary: `Initial project created (${slug})`,
  });

  const state: ProjectLabwareState = {
    version: 2,
    lastKnownDiskSha256: sha256,
    lockedRefs: [],
    diagnostics: [],
    snapshots: [initialSnap],
  };
  await atomicWriteFile(getLastSyncedFilePath(schPath), schContent);
  await writeProjectLabwareState(schPath, state);

  return openKicadProject(schPath);
}

/**
 * Generates a clean, valid minimal native KiCad `.kicad_pcb` S-expression file.
 */
export function buildBlankKicadPcb(): string {
  return `(kicad_pcb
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
\t\t(36 "B.SilkS" user "B.Silkscreen")
\t\t(37 "F.SilkS" user "F.Silkscreen")
\t\t(38 "B.Mask" user)
\t\t(39 "F.Mask" user)
\t\t(44 "Edge.Cuts" user)
\t)
)
`;
}

/**
 * Adds an additional `.kicad_sch` schematic file inside an existing KiCad project folder (notes.md #43).
 */
export async function addSchematicToProject(options: {
  projectDir: string;
  name: string;
  title?: string;
}): Promise<OpenedProjectSnapshot> {
  const resolvedDir = path.resolve(options.projectDir);
  if (!(await fileExists(resolvedDir))) {
    throw new Error(`Project directory does not exist: ${resolvedDir}`);
  }
  const slug = sanitizeProjectSlug(options.name.replace(/\.kicad_sch$/i, ''));
  const schPath = path.join(resolvedDir, `${slug}.kicad_sch`);
  if (await fileExists(schPath)) {
    throw new Error(`Schematic "${slug}.kicad_sch" already exists in this project.`);
  }

  const schContent = buildBlankKicadSchematic({ title: options.title ?? slug });
  await atomicWriteFile(schPath, schContent);
  const sha256 = computeSha256(schContent);
  const initialSnap = await saveSnapshot(schPath, schContent, {
    source: 'create',
    summary: `Added schematic (${slug}.kicad_sch)`,
  });
  const state: ProjectLabwareState = {
    version: 2,
    lastKnownDiskSha256: sha256,
    lockedRefs: [],
    diagnostics: [],
    snapshots: [initialSnap],
  };
  await atomicWriteFile(getLastSyncedFilePath(schPath), schContent);
  await writeProjectLabwareState(schPath, state);
  return openKicadProject(schPath);
}

/**
 * Adds a real native `.kicad_pcb` board file inside an existing KiCad project folder (notes.md #43).
 */
export async function addPcbToProject(options: {
  projectDir: string;
  name: string;
}): Promise<ProjectPcbEntry> {
  const resolvedDir = path.resolve(options.projectDir);
  if (!(await fileExists(resolvedDir))) {
    throw new Error(`Project directory does not exist: ${resolvedDir}`);
  }
  const slug = sanitizeProjectSlug(options.name.replace(/\.kicad_pcb$/i, ''));
  const pcbPath = path.join(resolvedDir, `${slug}.kicad_pcb`);
  if (await fileExists(pcbPath)) {
    throw new Error(`PCB "${slug}.kicad_pcb" already exists in this project.`);
  }
  await atomicWriteFile(pcbPath, buildBlankKicadPcb());
  const stat = await fs.stat(pcbPath);
  return { name: slug, pcbPath, mtimeMs: stat.mtimeMs };
}

const SKIP_SCAN_DIRS = new Set(['.git', 'node_modules', '.labware', 'dist', 'build', '.cache']);

async function discoverKicadFilesInDir(
  rootDir: string,
  maxDepth: number,
): Promise<{ schPaths: string[]; pcbPaths: string[] }> {
  const schPaths: string[] = [];
  const pcbPaths: string[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (depth >= maxDepth || entry.name.startsWith('.') || SKIP_SCAN_DIRS.has(entry.name)) {
          continue;
        }
        await walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.kicad_sch')) {
          schPaths.push(path.join(dir, entry.name));
        } else if (entry.name.endsWith('.kicad_pcb')) {
          pcbPaths.push(path.join(dir, entry.name));
        }
      }
    }
  }

  await walk(rootDir, 0);
  schPaths.sort((a, b) => {
    const depthDiff = a.split(path.sep).length - b.split(path.sep).length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });
  pcbPaths.sort((a, b) => a.localeCompare(b));
  return { schPaths, pcbPaths };
}

/**
 * Lists real KiCad projects inside `workspaceDir` (each folder containing one or more `.kicad_sch` & `.kicad_pcb` files,
 * including cloned Git repositories whose schematics live in subdirectories up to depth 3).
 */
export async function listWorkspaceProjects(workspaceDir: string): Promise<ProjectSummary[]> {
  const resolvedRoot = path.resolve(workspaceDir);
  if (!(await fileExists(resolvedRoot))) {
    return [];
  }

  const entries = await fs.readdir(resolvedRoot, { withFileTypes: true }).catch(() => []);
  const summaries: ProjectSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const projDir = path.join(resolvedRoot, entry.name);
    const files = await fs.readdir(projDir, { withFileTypes: true }).catch(() => []);
    let allSchPaths = files
      .filter((f) => f.isFile() && f.name.endsWith('.kicad_sch'))
      .map((f) => path.join(projDir, f.name));
    let allPcbPaths = files
      .filter((f) => f.isFile() && f.name.endsWith('.kicad_pcb'))
      .map((f) => path.join(projDir, f.name));

    // Support cloned Git repositories where KiCad schematics live inside subfolders (e.g. hardware/, kicad/)
    if (allSchPaths.length === 0) {
      const discovered = await discoverKicadFilesInDir(projDir, 3);
      allSchPaths = discovered.schPaths;
      if (allPcbPaths.length === 0) {
        allPcbPaths = discovered.pcbPaths;
      }
    }

    const schPath =
      allSchPaths.find((p) => path.basename(p) === `${entry.name}.kicad_sch`) ?? allSchPaths[0];
    if (!schPath) continue;

    try {
      const [content, stat, lockedByKicad, state] = await Promise.all([
        fs.readFile(schPath, 'utf8'),
        fs.stat(schPath),
        isSchematicLockedByKicad(schPath),
        readProjectLabwareState(schPath),
      ]);
      const baseName = path.basename(schPath, '.kicad_sch');
      const candidatePro = path.join(path.dirname(schPath), `${baseName}.kicad_pro`);
      const proPath = (await fileExists(candidatePro)) ? candidatePro : null;

      // Enumerate all schematics & PCBs belonging to this project (notes.md #43)
      const schematics: ProjectSchematicEntry[] = [];
      for (const sPath of allSchPaths) {
        if (sPath === schPath) {
          schematics.push({
            name: baseName,
            schPath,
            sha256: computeSha256(content),
            mtimeMs: stat.mtimeMs,
            lockedByKicad,
          });
        } else {
          try {
            const [sContent, sStat, sLock] = await Promise.all([
              fs.readFile(sPath, 'utf8'),
              fs.stat(sPath),
              isSchematicLockedByKicad(sPath),
            ]);
            schematics.push({
              name: path.basename(sPath, '.kicad_sch'),
              schPath: sPath,
              sha256: computeSha256(sContent),
              mtimeMs: sStat.mtimeMs,
              lockedByKicad: sLock,
            });
          } catch {
            // Skip unreadable secondary schematic
          }
        }
      }
      schematics.sort((a, b) => (a.schPath === schPath ? -1 : b.schPath === schPath ? 1 : a.name.localeCompare(b.name)));

      const pcbs: ProjectPcbEntry[] = [];
      for (const pPath of allPcbPaths) {
        try {
          const pStat = await fs.stat(pPath);
          pcbs.push({
            name: path.basename(pPath, '.kicad_pcb'),
            pcbPath: pPath,
            mtimeMs: pStat.mtimeMs,
          });
        } catch {
          // Skip unreadable PCB
        }
      }
      pcbs.sort((a, b) => a.name.localeCompare(b.name));

      summaries.push({
        name: baseName,
        projectDir: projDir,
        schPath,
        proPath,
        sha256: computeSha256(content),
        mtimeMs: stat.mtimeMs,
        lockedByKicad,
        snapshotCount: state.snapshots.length,
        lockedRefs: state.lockedRefs,
        persistentDiagnosticCount: state.diagnostics.length,
        notes: state.notes,
        notesUpdatedAt: state.notesUpdatedAt,
        schematics,
        pcbs,
      });
    } catch {
      // Skip unreadable project
    }
  }

  return summaries.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Opens ANY real `.kicad_sch` anywhere on disk without mutating it.
 */
export async function openKicadProject(schPath: string): Promise<OpenedProjectSnapshot> {
  const resolved = path.resolve(schPath.trim());
  if (!resolved.endsWith('.kicad_sch')) {
    throw new Error(`Expected a .kicad_sch file, got: ${resolved}`);
  }

  const [source, stat, lockedByKicad, state] = await Promise.all([
    fs.readFile(resolved, 'utf8'),
    fs.stat(resolved),
    isSchematicLockedByKicad(resolved),
    readProjectLabwareState(resolved),
  ]);

  const parsed = parseKicadSchematic(source);
  const projectDir = path.dirname(resolved);
  const name = path.basename(resolved, '.kicad_sch');
  const candidatePro = path.join(projectDir, `${name}.kicad_pro`);
  const proPath = (await fileExists(candidatePro)) ? candidatePro : null;

  return {
    name,
    projectDir,
    schPath: resolved,
    proPath,
    sha256: computeSha256(source),
    mtimeMs: stat.mtimeMs,
    lockedByKicad,
    source,
    parsed,
    state,
  };
}

async function saveSnapshot(
  schPath: string,
  content: string,
  meta: { source: SnapshotRecord['source']; summary: string },
): Promise<SnapshotRecord> {
  const snapsDir = getSnapshotsDir(schPath);
  await fs.mkdir(snapsDir, { recursive: true });
  const timestamp = new Date().toISOString();
  const id = `snap-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const fileName = `${id}.kicad_sch`;
  await atomicWriteFile(path.join(snapsDir, fileName), content);

  return {
    id,
    timestamp,
    source: meta.source,
    summary: meta.summary,
    fileName,
    sha256: computeSha256(content),
  };
}

/**
 * Safely writes a new `.kicad_sch` revision with:
 * 1. Strict SHA-256 optimistic concurrency guard (prevents overwriting concurrent manual KiCad edits — R13)
 * 2. Automatic pre-write snapshot in `.labware/snapshots/` (enables 1-click Undo across sessions — R12)
 * 3. Atomic temp-file rename (prevents file corruption)
 * 4. Optional persistent revision diagnostics update (R9)
 */
export async function commitSchematicWrite(options: {
  schPath: string;
  newSource: string;
  expectedSha256: string;
  source: SnapshotRecord['source'];
  summary: string;
  diagnostics?: PersistentDiagnostic[];
}): Promise<{
  snapshot: SnapshotRecord;
  opened: OpenedProjectSnapshot;
}> {
  const resolved = path.resolve(options.schPath);
  return withProjectFileLock(resolved, async () => {
    const currentDiskSource = await fs.readFile(resolved, 'utf8');
    const actualSha256 = computeSha256(currentDiskSource);

    if (actualSha256 !== options.expectedSha256) {
      throw new ConcurrencyConflictError(resolved, options.expectedSha256, actualSha256);
    }

    // Validate newSource parses cleanly as a KiCad schematic before touching disk
    parseKicadSchematic(options.newSource);

    // Save pre-write snapshot so 1-click Undo always restores the exact pre-edit schematic
    const snapshot = await saveSnapshot(resolved, currentDiskSource, {
      source: options.source,
      summary: `Before: ${options.summary}`,
    });

    const state = await readProjectLabwareState(resolved);
    state.snapshots.push(snapshot);
    // Retain the latest 50 snapshots cleanly
    if (state.snapshots.length > 50) {
      state.snapshots = state.snapshots.slice(-50);
    }
    state.lastKnownDiskSha256 = computeSha256(options.newSource);
    if (options.diagnostics !== undefined) {
      state.diagnostics = options.diagnostics;
    }

    await atomicWriteFile(resolved, options.newSource);
    await atomicWriteFile(getLastSyncedFilePath(resolved), options.newSource);
    await writeProjectLabwareState(resolved, state);

    const opened = await openKicadProject(resolved);
    return { snapshot, opened };
  });
}

/**
 * Computes a concise, deterministic human-readable summary of real changes between two `.kicad_sch`
 * snapshots (added/removed/moved/value-changed components, wire/label/text deltas).
 */
export function summarizeSchematicDiff(beforeSource: string, afterSource: string): string {
  try {
    const before = parseKicadSchematic(beforeSource);
    const after = parseKicadSchematic(afterSource);

    const beforeSyms = new Map(
      before.symbols.filter((s) => !s.isPower).map((s) => [s.ref, s]),
    );
    const afterSyms = new Map(
      after.symbols.filter((s) => !s.isPower).map((s) => [s.ref, s]),
    );

    const parts: string[] = [];

    const added: string[] = [];
    const removed: string[] = [];
    const valueChanged: string[] = [];
    const moved: string[] = [];

    for (const [ref, sym] of afterSyms) {
      const prev = beforeSyms.get(ref);
      if (!prev) {
        added.push(`${ref} (${sym.value || sym.libId})`);
      } else {
        if (prev.value !== sym.value) {
          valueChanged.push(`${ref}: ${prev.value} → ${sym.value}`);
        }
        if (
          Math.abs(prev.x - sym.x) > 0.05 ||
          Math.abs(prev.y - sym.y) > 0.05 ||
          prev.rotation !== sym.rotation ||
          prev.mirror !== sym.mirror
        ) {
          moved.push(ref);
        }
      }
    }
    for (const ref of beforeSyms.keys()) {
      if (!afterSyms.has(ref)) removed.push(ref);
    }

    if (added.length > 0) parts.push(`added ${added.slice(0, 3).join(', ')}${added.length > 3 ? ` (+${added.length - 3})` : ''}`);
    if (removed.length > 0) parts.push(`removed ${removed.slice(0, 3).join(', ')}${removed.length > 3 ? ` (+${removed.length - 3})` : ''}`);
    if (valueChanged.length > 0) parts.push(`value ${valueChanged.slice(0, 3).join(', ')}`);
    if (moved.length > 0) parts.push(`moved ${moved.slice(0, 4).join(', ')}${moved.length > 4 ? ` (+${moved.length - 4})` : ''}`);

    const wireDelta = after.wires.length - before.wires.length;
    if (wireDelta > 0) parts.push(`+${wireDelta} wire${wireDelta === 1 ? '' : 's'}`);
    else if (wireDelta < 0) parts.push(`${wireDelta} wire${wireDelta === -1 ? '' : 's'}`);

    const labelDelta = after.labels.length - before.labels.length;
    if (labelDelta > 0) parts.push(`+${labelDelta} label${labelDelta === 1 ? '' : 's'}`);
    else if (labelDelta < 0) parts.push(`${labelDelta} label${labelDelta === -1 ? '' : 's'}`);

    const beforeTextCount = (beforeSource.match(/\(\s*text\s+"/g) ?? []).length;
    const afterTextCount = (afterSource.match(/\(\s*text\s+"/g) ?? []).length;
    const textDelta = afterTextCount - beforeTextCount;
    if (textDelta > 0) parts.push(`+${textDelta} note${textDelta === 1 ? '' : 's'}`);
    else if (textDelta < 0) parts.push(`${textDelta} note${textDelta === -1 ? '' : 's'}`);

    if (before.paper !== after.paper) {
      parts.push(`paper ${before.paper} → ${after.paper}`);
    }

    return parts.length > 0
      ? `KiCad save: ${parts.join('; ')}`
      : 'KiCad save: layout/formatting updated';
  } catch {
    return 'KiCad save: schematic updated';
  }
}

/**
 * Captures external manual edits saved directly in desktop KiCad (`Cmd+S`) into `.labware/snapshots/`
 * whenever the disk SHA-256 differs from `state.lastKnownDiskSha256`. Safe to call on every disk
 * watch event or reload — never creates duplicate snapshots for unchanged or LabWare-committed files.
 */
export async function captureExternalKicadSnapshotIfChanged(
  schPath: string,
): Promise<{
  captured: SnapshotRecord | null;
  undoSnapshotId: string | null;
  opened: OpenedProjectSnapshot;
}> {
  const resolved = path.resolve(schPath);
  const currentContent = await fs.readFile(resolved, 'utf8');
  const currentSha = computeSha256(currentContent);
  const state = await readProjectLabwareState(resolved);

  // Only capture if we already tracked a prior revision for this project and disk genuinely changed
  if (state.lastKnownDiskSha256 && state.lastKnownDiskSha256 !== currentSha) {
    // Make sure we don't duplicate if the very latest snapshot already has this exact hash
    const latest = state.snapshots[state.snapshots.length - 1];
    let captured: SnapshotRecord | null = null;
    let undoSnapshotId: string | null = latest?.id ?? null;

    if (!latest || latest.sha256 !== currentSha) {
      let summary = `KiCad save (${currentSha.slice(0, 8)})`;
      // Compare against exact `.labware/last-synced.kicad_sch` first (falls back to latest snapshot)
      let baselineContent: string | null = null;
      try {
        baselineContent = await fs.readFile(getLastSyncedFilePath(resolved), 'utf8');
      } catch {
        if (latest) {
          baselineContent = await fs
            .readFile(path.join(getSnapshotsDir(resolved), latest.fileName), 'utf8')
            .catch(() => null);
        }
      }
      if (baselineContent !== null) {
        const baselineSha = computeSha256(baselineContent);
        const existingBaseline = [...state.snapshots].reverse().find((s) => s.sha256 === baselineSha);
        if (existingBaseline) {
          undoSnapshotId = existingBaseline.id;
        } else {
          const preSnap = await saveSnapshot(resolved, baselineContent, {
            source: 'manual-checkpoint',
            summary: `State before KiCad edit (${baselineSha.slice(0, 8)})`,
          });
          state.snapshots.push(preSnap);
          undoSnapshotId = preSnap.id;
        }
        summary = summarizeSchematicDiff(baselineContent, currentContent);
      }
      captured = await saveSnapshot(resolved, currentContent, {
        source: 'manual-kicad',
        summary,
      });
      state.snapshots.push(captured);
      if (state.snapshots.length > 50) {
        state.snapshots = state.snapshots.slice(-50);
      }
    }
    state.lastKnownDiskSha256 = currentSha;
    await atomicWriteFile(getLastSyncedFilePath(resolved), currentContent);
    await writeProjectLabwareState(resolved, state);
    return { captured, undoSnapshotId, opened: await openKicadProject(resolved) };
  }

  // Initialize tracking baseline for externally created KiCad projects opened for the first time
  if (!state.lastKnownDiskSha256) {
    // Only create `.labware/` metadata if project directory is writable (avoid touching read-only KiCad system demos!)
    try {
      state.lastKnownDiskSha256 = currentSha;
      await atomicWriteFile(getLastSyncedFilePath(resolved), currentContent);
      await writeProjectLabwareState(resolved, state);
    } catch {
      // Read-only system demo folder — skip writing metadata cleanly
    }
  } else if (!(await fileExists(getLastSyncedFilePath(resolved)))) {
    try {
      await atomicWriteFile(getLastSyncedFilePath(resolved), currentContent);
    } catch {
      // Ignore read-only folder
    }
  }

  return { captured: null, undoSnapshotId: null, opened: await openKicadProject(resolved) };
}

/**
 * Restores a previously saved snapshot (also checkpointing the current disk file first so
 * Undo itself is reversible).
 */
export async function restoreProjectSnapshot(
  schPath: string,
  snapshotId: string,
  expectedSha256?: string,
): Promise<{
  restoredSnapshot: SnapshotRecord;
  safetyCheckpoint: SnapshotRecord;
  opened: OpenedProjectSnapshot;
}> {
  const resolved = path.resolve(schPath);
  return withProjectFileLock(resolved, async () => {
    const state = await readProjectLabwareState(resolved);
    const target = state.snapshots.find((s) => s.id === snapshotId);
    if (!target) {
      throw new Error(`Snapshot "${snapshotId}" not found for ${resolved}`);
    }

    const snapPath = path.join(getSnapshotsDir(resolved), target.fileName);
    const snapContent = await fs.readFile(snapPath, 'utf8');
    const currentContent = await fs.readFile(resolved, 'utf8');
    const actualSha = computeSha256(currentContent);
    if (expectedSha256 && actualSha !== expectedSha256) {
      throw new ConcurrencyConflictError(resolved, expectedSha256, actualSha);
    }

    const safetyCheckpoint = await saveSnapshot(resolved, currentContent, {
      source: 'pre-restore',
      summary: `Safety checkpoint before restoring ${target.id}`,
    });

    state.snapshots.push(safetyCheckpoint);
    state.lastKnownDiskSha256 = computeSha256(snapContent);
    await atomicWriteFile(resolved, snapContent);
    await atomicWriteFile(getLastSyncedFilePath(resolved), snapContent);
    await writeProjectLabwareState(resolved, state);

    const opened = await openKicadProject(resolved);
    return { restoredSnapshot: target, safetyCheckpoint, opened };
  });
}

export async function setLockedComponentRefs(
  schPath: string,
  lockedRefs: string[],
): Promise<ProjectLabwareState> {
  const resolved = path.resolve(schPath);
  return withProjectFileLock(resolved, async () => {
    const state = await readProjectLabwareState(resolved);
    state.lockedRefs = Array.from(new Set(lockedRefs.map((r) => r.trim()).filter(Boolean))).sort();
    await writeProjectLabwareState(resolved, state);
    return state;
  });
}

export async function setPersistentDiagnostics(
  schPath: string,
  diagnostics: PersistentDiagnostic[],
): Promise<ProjectLabwareState> {
  const resolved = path.resolve(schPath);
  return withProjectFileLock(resolved, async () => {
    const state = await readProjectLabwareState(resolved);
    state.diagnostics = diagnostics;
    await writeProjectLabwareState(resolved, state);
    return state;
  });
}

export async function setProjectNotes(
  schPath: string,
  notes: string,
): Promise<ProjectLabwareState> {
  const resolved = path.resolve(schPath);
  return withProjectFileLock(resolved, async () => {
    const state = await readProjectLabwareState(resolved);
    const trimmed = notes.trim();
    state.notes = trimmed.length > 0 ? notes : undefined;
    state.notesUpdatedAt = new Date().toISOString();
    await writeProjectLabwareState(resolved, state);
    return state;
  });
}

/**
 * Watches a `.kicad_sch` file and its `.lck` lockfile on disk with clean debouncing,
 * error handling, and automatic bounded polling fallback (e.g. on EMFILE — Audit P0 #4).
 */
export function watchSchematicOnDisk(
  schPath: string,
  onChange: (event: SchematicDiskChangeEvent) => void,
  debounceMs = 150,
): { close: () => void } {
  const resolved = path.resolve(schPath);
  const dir = path.dirname(resolved);
  const baseName = path.basename(resolved);
  const lockBaseName = path.basename(getKicadLockFilePath(resolved));

  let lastSha = '';
  let lastLocked: boolean | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pollInterval: ReturnType<typeof setInterval> | null = null;
  let watcher: fsSync.FSWatcher | null = null;
  let closed = false;

  const checkNow = async () => {
    if (closed) return;
    try {
      const [content, stat, lockedByKicad] = await Promise.all([
        fs.readFile(resolved, 'utf8'),
        fs.stat(resolved),
        isSchematicLockedByKicad(resolved),
      ]);
      const sha256 = computeSha256(content);
      if (sha256 !== lastSha || lockedByKicad !== lastLocked) {
        lastSha = sha256;
        lastLocked = lockedByKicad;
        onChange({
          schPath: resolved,
          sha256,
          mtimeMs: stat.mtimeMs,
          lockedByKicad,
          timestamp: new Date().toISOString(),
        });
      }
    } catch {
      // File may be mid-rename during atomic write; next watcher/poll tick will capture it
    }
  };

  const startPollingFallback = () => {
    if (closed || pollInterval) return;
    pollInterval = setInterval(() => {
      void checkNow();
    }, 1500);
    if (typeof pollInterval.unref === 'function') pollInterval.unref();
  };

  // Seed initial hash/lock state without firing spurious initial event
  void fs
    .readFile(resolved, 'utf8')
    .then(async (content) => {
      lastSha = computeSha256(content);
      lastLocked = await isSchematicLockedByKicad(resolved);
    })
    .catch(() => {});

  try {
    watcher = fsSync.watch(dir, (_eventType, filename) => {
      if (closed) return;
      if (filename && filename !== baseName && filename !== lockBaseName) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void checkNow();
      }, debounceMs);
    });
    watcher.on('error', () => {
      try {
        watcher?.close();
      } catch {
        // Ignore close error
      }
      watcher = null;
      startPollingFallback();
    });
  } catch {
    startPollingFallback();
  }

  return {
    close: () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (pollInterval) clearInterval(pollInterval);
      try {
        watcher?.close();
      } catch {
        // Ignore close error
      }
    },
  };
}
