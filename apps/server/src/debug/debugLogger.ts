import { Type, type Schema } from '@google/genai';
import {
  exportSchematicNetlist,
  openKicadProject,
  parseKicadNetlist,
  readProjectBlueprint,
  runUnifiedValidation,
} from '@labware/core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { GeminiTransport } from '../gemini/client.js';

export interface DebugLogRecord {
  id: string;
  timestamp: string;
  runId?: string;
  kind: 'generate' | 'assistant' | 'pcb' | 'breadboard' | 'system';
  schPath?: string;
  projectName?: string;
  baseSha256?: string;
  prompt?: string;
  mode?: string;
  editPath?: 'blueprint' | 'delta' | 'exact-local' | 'ask' | 'generate';
  modelRequested?: string;
  modelUsed?: string;
  fallbackUsed?: boolean;
  fallbackEvents?: string[];
  durationMs?: number;
  status: 'ok' | 'warn' | 'error' | 'cancelled';
  ercBefore?: { errors: number; warnings: number };
  ercAfter?: { errors: number; warnings: number };
  changesSummary?: string[];
  errorMessage?: string;
  errorStack?: string;
  details?: Record<string, unknown>;
}

const MAX_LOG_LINES = 150;

function redactSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/(api[_-]?key["'\s:=]+)[^\s"',}]+/gi, '$1[REDACTED]');
}

function sanitizeRecord(rec: DebugLogRecord): DebugLogRecord {
  return {
    ...rec,
    prompt: rec.prompt ? redactSecrets(rec.prompt).slice(0, 800) : undefined,
    errorMessage: rec.errorMessage ? redactSecrets(rec.errorMessage).slice(0, 1200) : undefined,
    errorStack: rec.errorStack ? redactSecrets(rec.errorStack).slice(0, 2000) : undefined,
    fallbackEvents: rec.fallbackEvents?.map((e) => redactSecrets(e).slice(0, 240)),
  };
}

async function appendJsonlBounded(filePath: string, record: DebugLogRecord): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const line = JSON.stringify(record);
    let existingLines: string[] = [];
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      existingLines = raw.split('\n').filter((l) => l.trim().length > 0);
    } catch {
      existingLines = [];
    }
    existingLines.push(line);
    if (existingLines.length > MAX_LOG_LINES) {
      existingLines = existingLines.slice(-MAX_LOG_LINES);
    }
    await fs.writeFile(filePath, `${existingLines.join('\n')}\n`, 'utf8');
  } catch {
    // Never fail main pipeline because of diagnostic logging
  }
}

async function readJsonlRecords(filePath: string, limit = 20): Promise<DebugLogRecord[]> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const lines = raw.split('\n').filter((l) => l.trim().length > 0);
    const out: DebugLogRecord[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        out.push(JSON.parse(line) as DebugLogRecord);
      } catch {
        // Ignore malformed line
      }
    }
    return out;
  } catch {
    return [];
  }
}

export class LabWareDebugLogger {
  private readonly globalLogPath: string;

  constructor(private readonly workspaceDir: string) {
    this.globalLogPath = path.join(path.resolve(workspaceDir), '.labware-debug.jsonl');
  }

  async log(record: Omit<DebugLogRecord, 'id' | 'timestamp'>): Promise<DebugLogRecord> {
    const full: DebugLogRecord = sanitizeRecord({
      ...record,
      id: `dbg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    });
    await appendJsonlBounded(this.globalLogPath, full);
    if (full.schPath) {
      const projLogPath = path.join(
        path.dirname(path.resolve(full.schPath)),
        '.labware',
        'debug-log.jsonl',
      );
      await appendJsonlBounded(projLogPath, full);
    }
    return full;
  }

  async getRecentRecords(options: {
    schPath?: string;
    runId?: string;
    limit?: number;
  } = {}): Promise<DebugLogRecord[]> {
    const limit = Math.max(1, Math.min(50, options.limit ?? 10));
    const targetPath = options.schPath
      ? path.join(path.dirname(path.resolve(options.schPath)), '.labware', 'debug-log.jsonl')
      : this.globalLogPath;
    let records = await readJsonlRecords(targetPath, 50);
    if (records.length === 0 && options.schPath) {
      records = await readJsonlRecords(this.globalLogPath, 50);
    }
    if (options.runId) {
      const matching = records.filter((r) => r.runId === options.runId);
      if (matching.length > 0) return matching.slice(-limit);
    }
    return records.slice(-limit);
  }

  async buildMarkdownReport(options: {
    schPath?: string;
    runId?: string;
    limit?: number;
    kicadVersion?: string;
    defaultModel?: string;
    kicadCliPath?: string | null;
  }): Promise<{ markdown: string; recordCount: number }> {
    const records = await this.getRecentRecords({
      schPath: options.schPath,
      runId: options.runId,
      limit: options.limit ?? 6,
    });

    const lines: string[] = [
      `# LabWare Diagnostic Report`,
      `- **Generated:** ${new Date().toISOString()}`,
      `- **KiCad:** ${options.kicadVersion ?? 'unknown'}`,
      `- **Default Model:** ${options.defaultModel ?? 'unknown'}`,
    ];

    if (options.schPath) {
      try {
        const opened = await openKicadProject(options.schPath);
        const [bpMatched, validation] = await Promise.all([
          readProjectBlueprint(opened.schPath, opened.sha256),
          runUnifiedValidation(opened.schPath, { cliPath: options.kicadCliPath }).catch(() => null),
        ]);
        const nonPower = opened.parsed.symbols.filter((s) => !s.isPower);
        lines.push(
          ``,
          `## Open Schematic Context`,
          `- **File:** \`${opened.name}.kicad_sch\` (sha \`${opened.sha256.slice(0, 12)}\`)`,
          `- **Components:** ${nonPower.length} (${nonPower.map((s) => `${s.ref}=${s.value}`).slice(0, 14).join(', ')})`,
          `- **Wires / Labels:** ${opened.parsed.wires.length} wires, ${opened.parsed.labels.length} labels`,
          `- **Blueprint Cache Status:** ${bpMatched ? 'In sync with schematic hash' : 'Not cached or stale (will reconstruct cleanly from live netlist)'}`,
          `- **Locked Refs:** ${opened.state.lockedRefs.length ? opened.state.lockedRefs.join(', ') : '(none)'}`,
        );
        if (validation) {
          lines.push(
            `- **Live Validation:** ${validation.errorCount} error(s), ${validation.warningCount} warning(s)`,
          );
          if (validation.findings.length > 0) {
            lines.push(``, `### Active Validation Findings`);
            for (const f of validation.findings.slice(0, 12)) {
              lines.push(
                `- [${f.severity.toUpperCase()} · ${f.source}/${f.code}] ${f.message}${
                  f.targetRefs.length ? ` (refs: ${f.targetRefs.join(', ')})` : ''
                }`,
              );
            }
          }
        }
      } catch (err) {
        lines.push(`- **Schematic load error:** ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    lines.push(``, `## Recent Operations & Errors (${records.length})`);
    if (records.length === 0) {
      lines.push(`_(No diagnostic log entries recorded yet.)_`);
    } else {
      for (const r of [...records].reverse()) {
        lines.push(
          ``,
          `### [${r.status.toUpperCase()}] ${r.kind}${r.mode ? ` (${r.mode})` : ''} · ${r.timestamp}`,
        );
        if (r.prompt) lines.push(`- **Prompt:** ${r.prompt}`);
        if (r.editPath) lines.push(`- **Edit Path:** \`${r.editPath}\``);
        if (r.modelRequested || r.modelUsed) {
          lines.push(
            `- **Model:** requested \`${r.modelRequested ?? 'default'}\` → used \`${r.modelUsed ?? 'none'}\`${
              r.fallbackUsed ? ' *(FALLBACK)*' : ''
            }`,
          );
        }
        if (r.durationMs !== undefined) lines.push(`- **Duration:** ${(r.durationMs / 1000).toFixed(2)}s`);
        if (r.ercBefore || r.ercAfter) {
          lines.push(
            `- **ERC:** ${r.ercBefore?.errors ?? '?'} → ${r.ercAfter?.errors ?? '?'} errors, ${r.ercBefore?.warnings ?? '?'} → ${r.ercAfter?.warnings ?? '?'} warnings`,
          );
        }
        if (r.fallbackEvents?.length) {
          lines.push(`- **Fallbacks:** ${r.fallbackEvents.join(' | ')}`);
        }
        if (r.errorMessage) {
          lines.push(`- **Error:** \`${r.errorMessage}\``);
        }
        if (r.errorStack) {
          lines.push('```', r.errorStack.split('\n').slice(0, 8).join('\n'), '```');
        }
      }
    }

    return { markdown: lines.join('\n'), recordCount: records.length };
  }
}

export const AiDebugDiagnosisSchema = z.object({
  rootCause: z.string().min(5),
  category: z.enum([
    'schematic_erc',
    'blueprint_stale',
    'delta_schema',
    'symbol_pin',
    'provider_quota_503',
    'concurrency_lock',
    'other',
  ]),
  affectedRefs: z.array(z.string()).default([]),
  technicalEvidence: z.array(z.string()).default([]),
  recommendedSteps: z.array(z.string()).min(1),
  suggestedRetryPrompt: z.string().optional(),
});

export type AiDebugDiagnosis = z.infer<typeof AiDebugDiagnosisSchema>;

const AI_DEBUG_DIAGNOSIS_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    rootCause: { type: Type.STRING, description: 'Clear 1-2 sentence explanation of the root cause' },
    category: {
      type: Type.STRING,
      enum: [
        'schematic_erc',
        'blueprint_stale',
        'delta_schema',
        'symbol_pin',
        'provider_quota_503',
        'concurrency_lock',
        'other',
      ],
    },
    affectedRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
    technicalEvidence: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendedSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    suggestedRetryPrompt: {
      type: Type.STRING,
      description: 'Optional concise prompt the user can click to retry and fix the schematic',
    },
  },
  required: ['rootCause', 'category', 'affectedRefs', 'technicalEvidence', 'recommendedSteps'],
};

/**
 * Runs a fast, read-only AI diagnostic analysis over the real debug report, live KiCad netlist,
 * and recent error logs to explain WHY an edit or ERC check failed and how to recover.
 */
export async function diagnoseFailureWithAi(params: {
  logger: LabWareDebugLogger;
  transport: GeminiTransport;
  schPath?: string;
  runId?: string;
  errorMessage?: string;
  prompt?: string;
  kicadCliPath?: string | null;
  kicadVersion?: string;
  model?: string;
}): Promise<{ diagnosis: AiDebugDiagnosis; reportMarkdown: string; modelUsed: string }> {
  const { markdown } = await params.logger.buildMarkdownReport({
    schPath: params.schPath,
    runId: params.runId,
    limit: 5,
    kicadVersion: params.kicadVersion,
    defaultModel: params.transport.defaultModel,
    kicadCliPath: params.kicadCliPath,
  });

  // Deterministic fast diagnosis for obvious quota / API key / missing KiCad errors (0 LLM calls needed!)
  const errLower = (params.errorMessage ?? '').toLowerCase();
  if (/429|quota|resource_exhausted/.test(errLower)) {
    return {
      diagnosis: {
        rootCause:
          'Your Gemini API key hit its Google AI Studio quota limit (HTTP 429 RESOURCE_EXHAUSTED).',
        category: 'provider_quota_503',
        affectedRefs: [],
        technicalEvidence: [params.errorMessage ?? 'HTTP 429 quota exceeded'],
        recommendedSteps: [
          'Open Settings (gear icon on the left bar) and paste a billed or fresh Gemini API key — it applies immediately without restarting.',
          'Or wait for your daily/minute quota window in Google AI Studio to reset.',
          'Note: exact single-part value changes (e.g. "Set R1 to 470") run locally with 0 API quota.',
        ],
      },
      reportMarkdown: markdown,
      modelUsed: 'deterministic-diagnostics',
    };
  }

  if (!params.transport.isConfigured) {
    return {
      diagnosis: {
        rootCause: 'GEMINI_API_KEY is not configured, so AI diagnosis cannot call Gemini.',
        category: 'provider_quota_503',
        affectedRefs: [],
        technicalEvidence: ['GEMINI_API_KEY missing in server config / Settings'],
        recommendedSteps: ['Add a valid GEMINI_API_KEY in Settings or .env and retry.'],
      },
      reportMarkdown: markdown,
      modelUsed: 'deterministic-diagnostics',
    };
  }

  let netlistSnippet = '';
  if (params.schPath) {
    try {
      const nl = await exportSchematicNetlist(params.schPath, undefined, {
        cliPath: params.kicadCliPath,
      });
      const parsed = parseKicadNetlist(nl.rawSexpr);
      netlistSnippet = `\nLIVE NETLIST SUMMARY (${parsed.nets.length} nets):\n${parsed.nets
        .slice(0, 25)
        .map((n) => `- ${n.name}: ${n.nodes.map((nd) => `${nd.ref}.${nd.pin}`).join(', ')}`)
        .join('\n')}`;
    } catch {
      // Optional
    }
  }

  const userPrompt = `DIAGNOSTIC REPORT:
${markdown}${netlistSnippet}

LATEST REPORTED ERROR: ${params.errorMessage ?? '(see report above)'}
USER PROMPT THAT FAILED: ${params.prompt ?? '(see report above)'}

Diagnose the exact root cause concisely and propose actionable recovery steps.`;

  const res = await params.transport.generateStructured<AiDebugDiagnosis>({
    stageName: 'AI Debug Diagnosis',
    systemInstruction:
      'You are LabWare Diagnostic Engineer. Analyze the real KiCad diagnostic report and error trace concisely. Identify the root cause, affected component refs, concrete evidence, and 2-4 crisp recovery steps. If a better retry prompt would fix the schematic cleanly, include it in suggestedRetryPrompt.',
    prompt: userPrompt,
    responseSchema: AI_DEBUG_DIAGNOSIS_GEMINI_SCHEMA,
    zodSchema: AiDebugDiagnosisSchema,
    modelOverride: params.model,
    effort: 'low',
    maxRetries: 1,
  });

  return {
    diagnosis: res.data,
    reportMarkdown: markdown,
    modelUsed: res.meta.model,
  };
}
