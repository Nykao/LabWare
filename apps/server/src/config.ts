import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load server-local .env first, then workspace root .env
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export interface ServerConfig {
  port: number;
  geminiApiKey: string | null;
  geminiModel: string;
  geminiProModel: string;
  kicadCliPath: string | null;
  workspaceDir: string;
}

function expandHomeDir(rawPath: string): string {
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/')) {
    return path.join(os.homedir(), rawPath.slice(2));
  }
  return path.resolve(rawPath);
}

export function loadServerConfig(): ServerConfig {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  const rawWorkspace = (process.env.LABWARE_WORKSPACE_DIR ?? '').trim();
  const workspaceDir = rawWorkspace
    ? expandHomeDir(rawWorkspace)
    : path.join(os.homedir(), 'Documents', 'LabWareProjects');

  return {
    port: Number.parseInt(process.env.PORT ?? '8787', 10) || 8787,
    geminiApiKey: apiKey.length > 0 ? apiKey : null,
    geminiModel: (process.env.GEMINI_MODEL ?? 'gemini-4-hydrogen').trim(),
    geminiProModel: (process.env.GEMINI_PRO_MODEL ?? 'gemini-4-hydrogen').trim(),
    kicadCliPath: (process.env.KICAD_CLI_PATH ?? '').trim() || null,
    workspaceDir,
  };
}
