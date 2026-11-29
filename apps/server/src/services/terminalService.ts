import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ServerContext } from '../models/serverContext.js';

const execFileAsync = promisify(execFile);
const ALLOWED_BINS = new Set(['kicad-cli', 'ls', 'find', 'cat', 'head', 'tail', 'wc']);

export interface TerminalCommandResult {
  exitCode: number;
  cwd: string;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export async function runSafeWorkspaceCommand(
  ctx: ServerContext,
  rawCmd: string,
  rawCwd?: string,
): Promise<TerminalCommandResult> {
  const tokens: string[] = [];
  const tokenRe = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(rawCmd)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3] ?? '');
  }
  const [binRaw, ...args] = tokens;
  const bin = (binRaw ?? '').trim();

  const workspaceRoot = await fs
    .realpath(path.resolve(ctx.config.workspaceDir))
    .catch(() => path.resolve(ctx.config.workspaceDir));

  let targetCwd = workspaceRoot;
  const trimmedCwd = rawCwd?.trim();
  if (trimmedCwd) {
    const candidateCwd = await fs
      .realpath(path.resolve(trimmedCwd))
      .catch(() => path.resolve(trimmedCwd));
    if (
      candidateCwd === workspaceRoot ||
      candidateCwd.startsWith(`${workspaceRoot}${path.sep}`)
    ) {
      targetCwd = candidateCwd;
    }
  }

  if (bin === 'help') {
    return {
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
    };
  }

  if (bin === 'pwd') {
    return {
      exitCode: 0,
      cwd: targetCwd,
      stdout: `${targetCwd}\n`,
      stderr: '',
      durationMs: 0,
    };
  }

  if (!ALLOWED_BINS.has(bin)) {
    return {
      exitCode: 126,
      cwd: targetCwd,
      stdout: '',
      stderr: `Command "${bin}" is not in the safe LabWare terminal allowlist (${Array.from(ALLOWED_BINS).join(', ')}, pwd, help).`,
      durationMs: 0,
    };
  }

  if (bin !== 'kicad-cli') {
    for (const a of args) {
      if (a.includes('..') || (path.isAbsolute(a) && !path.resolve(a).startsWith(workspaceRoot))) {
        return {
          exitCode: 126,
          cwd: targetCwd,
          stdout: '',
          stderr: `Path argument "${a}" is outside the LabWare workspace (${workspaceRoot}).`,
          durationMs: 0,
        };
      }
    }
  }

  const execBin =
    bin === 'kicad-cli'
      ? ctx.config.kicadCliPath ||
        (await ctx.detectKicad(ctx.config.kicadCliPath)).cliPath ||
        'kicad-cli'
      : bin;

  const started = performance.now();
  try {
    const { stdout, stderr } = await execFileAsync(execBin, args, {
      cwd: targetCwd,
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
    });
    return {
      exitCode: 0,
      cwd: targetCwd,
      stdout: stdout.slice(0, 30_000),
      stderr: stderr.slice(0, 10_000),
      durationMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    return {
      exitCode: typeof e.code === 'number' ? e.code : 1,
      cwd: targetCwd,
      stdout: String(e.stdout ?? '').slice(0, 30_000),
      stderr: String(e.stderr || e.message || 'Command failed').slice(0, 10_000),
      durationMs: Math.round(performance.now() - started),
    };
  }
}
