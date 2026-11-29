import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type KicadCompatibilityStatus = 'supported' | 'untested-newer' | 'too-old' | 'missing';

export interface KicadEnvironmentInfo {
  installed: boolean;
  cliPath: string | null;
  version: string | null;
  majorVersion: number | null;
  compatibility: KicadCompatibilityStatus;
  compatibilityNote: string;
  installCommand: string;
  downloadUrl: string;
  symbolsDir: string | null;
  symbolLibraryCount: number;
  error: string | null;
}

export function evaluateKicadCompatibility(version: string | null): {
  majorVersion: number | null;
  compatibility: KicadCompatibilityStatus;
  compatibilityNote: string;
} {
  if (!version) {
    return {
      majorVersion: null,
      compatibility: 'missing',
      compatibilityNote:
        'KiCad is not installed or kicad-cli is not on PATH. Install KiCad 9 or 10 (recommended) or set KICAD_CLI_PATH in .env.',
    };
  }
  const match = version.match(/(\d+)\.(\d+)/);
  const major = match ? Number.parseInt(match[1]!, 10) : null;
  if (major === null || !Number.isFinite(major)) {
    return {
      majorVersion: null,
      compatibility: 'untested-newer',
      compatibilityNote: `Detected KiCad version string "${version}" (could not parse major version).`,
    };
  }
  if (major < 9) {
    return {
      majorVersion: major,
      compatibility: 'too-old',
      compatibilityNote: `KiCad ${version} is older than LabWare's tested KiCad 9–10 CLI format. Upgrade to KiCad 10 or point KICAD_CLI_PATH to a newer install.`,
    };
  }
  if (major <= 10) {
    return {
      majorVersion: major,
      compatibility: 'supported',
      compatibilityNote: `KiCad ${version} is officially verified with LabWare v2.1 (ERC JSON v1, S-expr netlist, SVG/PDF/BOM).`,
    };
  }
  return {
    majorVersion: major,
    compatibility: 'untested-newer',
    compatibilityNote: `KiCad ${version} is newer than LabWare's verified KiCad 10 baseline. If CLI exports change, you can pin KiCad 10 via KICAD_CLI_PATH in .env.`,
  };
}

function defaultInstallCommand(): string {
  if (process.platform === 'darwin') return 'brew install --cask kicad';
  if (process.platform === 'win32') return 'winget install KiCad.KiCad';
  return 'sudo apt install kicad';
}

export type GeminiQuotaHealthLevel =
  | 'ready'
  | 'warning'
  | 'quota_exceeded'
  | 'auth_error'
  | 'unconfigured';

export interface GeminiQuotaHealth {
  state: GeminiQuotaHealthLevel;
  reason?: string;
  checkedAt?: string;
  cooldownUntil?: string;
  coolingModels: string[];
  recentRequests1m: number;
  recentTokens1h: number;
}

export interface LabWareHealthResponse {
  ok: true;
  version: string;
  phase: string;
  workspaceDir: string;
  kicad: KicadEnvironmentInfo;
  gemini: {
    configured: boolean;
    model: string;
    proModel: string;
    quota?: GeminiQuotaHealth;
  };
}

const DEFAULT_KICAD_CLI_CANDIDATES = [
  '/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli',
  '/opt/homebrew/bin/kicad-cli',
  '/usr/local/bin/kicad-cli',
  '/usr/bin/kicad-cli',
  'kicad-cli',
];

const DEFAULT_SYMBOLS_DIR_CANDIDATES = [
  '/Applications/KiCad/KiCad.app/Contents/SharedSupport/symbols',
  '/Library/Application Support/kicad/symbols',
  '/usr/share/kicad/symbols',
  '/usr/local/share/kicad/symbols',
];

async function isExecutableOrPathCommand(candidate: string): Promise<boolean> {
  if (!candidate.includes('/')) {
    return true;
  }
  try {
    await fs.access(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveKicadCli(explicitPath?: string | null): Promise<{
  cliPath: string | null;
  version: string | null;
  error: string | null;
}> {
  const candidates = explicitPath?.trim()
    ? [explicitPath.trim()]
    : DEFAULT_KICAD_CLI_CANDIDATES;

  let lastError: string | null = null;

  for (const candidate of candidates) {
    if (!(await isExecutableOrPathCommand(candidate))) {
      continue;
    }
    try {
      const { stdout } = await execFileAsync(candidate, ['--version'], {
        timeout: 10_000,
      });
      const version = stdout.trim().split(/\r?\n/)[0]?.trim() || null;
      if (version) {
        return { cliPath: candidate, version, error: null };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    cliPath: null,
    version: null,
    error:
      lastError ??
      'kicad-cli was not found. Install KiCad 9+ or set KICAD_CLI_PATH in .env.',
  };
}

async function resolveOfficialSymbolsDir(cliPath: string | null): Promise<{
  symbolsDir: string | null;
  symbolLibraryCount: number;
}> {
  const candidates: string[] = [];

  if (cliPath && cliPath.includes('/Contents/MacOS/')) {
    const appContentsDir = path.resolve(path.dirname(cliPath), '..');
    candidates.push(path.join(appContentsDir, 'SharedSupport', 'symbols'));
  }

  candidates.push(...DEFAULT_SYMBOLS_DIR_CANDIDATES);

  const uniqueCandidates = Array.from(new Set(candidates));

  for (const dir of uniqueCandidates) {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const symFiles = entries.filter(
        (entry) => entry.isFile() && entry.name.endsWith('.kicad_sym'),
      );
      if (symFiles.length > 0) {
        return {
          symbolsDir: dir,
          symbolLibraryCount: symFiles.length,
        };
      }
    } catch {
      // Directory does not exist or is unreadable; continue searching
    }
  }

  return {
    symbolsDir: null,
    symbolLibraryCount: 0,
  };
}

/**
 * Inspects the local machine for a real KiCad installation and official .kicad_sym libraries.
 * Never fabricates fallback version numbers or symbol counts.
 */
export async function detectKicadEnvironment(
  explicitCliPath?: string | null,
): Promise<KicadEnvironmentInfo> {
  const installCommand = defaultInstallCommand();
  const downloadUrl = 'https://www.kicad.org/download/';

  const cli = await resolveKicadCli(explicitCliPath);
  if (!cli.cliPath || !cli.version) {
    const compat = evaluateKicadCompatibility(null);
    return {
      installed: false,
      cliPath: null,
      version: null,
      ...compat,
      installCommand,
      downloadUrl,
      symbolsDir: null,
      symbolLibraryCount: 0,
      error: cli.error,
    };
  }

  const symbols = await resolveOfficialSymbolsDir(cli.cliPath);
  const compat = evaluateKicadCompatibility(cli.version);
  return {
    installed: true,
    cliPath: cli.cliPath,
    version: cli.version,
    ...compat,
    installCommand,
    downloadUrl,
    symbolsDir: symbols.symbolsDir,
    symbolLibraryCount: symbols.symbolLibraryCount,
    error:
      symbols.symbolLibraryCount > 0
        ? null
        : 'kicad-cli is installed, but no official .kicad_sym symbol libraries were found.',
  };
}
