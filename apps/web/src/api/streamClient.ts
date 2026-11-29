import type { CircuitBlueprint, UnifiedValidationReport } from '@labware/core';
import type {
  AgentMode,
  AiEffortLevel,
  EeDesignAuditSummary,
  InlineImageAttachment,
  OpenSchematicTab,
  SystemArchitectureSpec,
} from '../types/ide';

export type GenerationStageName =
  | 'Safety'
  | 'Video Analysis'
  | 'System Architecture'
  | 'Symbol Lookup & Synthesis'
  | 'Schematic Compilation'
  | 'KiCad ERC & Maker Safety'
  | 'Repair'
  | 'EE Design Review'
  | 'EE Design Refinement'
  | 'Rendering Preview';

export interface ProjectPayloadShape {
  name: string;
  projectDir: string;
  schPath: string;
  proPath: string | null;
  sha256: string;
  mtimeMs: number;
  lockedByKicad: boolean;
  symbols: OpenSchematicTab['symbols'];
  wireCount: number;
  labelCount: number;
  lockedRefs: string[];
  diagnostics: OpenSchematicTab['diagnostics'];
  snapshots: OpenSchematicTab['snapshots'];
  notes?: string;
  notesUpdatedAt?: string | null;
}

export interface GenerationResultPayload {
  type: 'result';
  blueprint: CircuitBlueprint;
  architecture?: SystemArchitectureSpec | null;
  eeAudit?: EeDesignAuditSummary | null;
  project: ProjectPayloadShape;
  erc: OpenSchematicTab['erc'];
  validation: UnifiedValidationReport;
  svg: OpenSchematicTab['svg'];
  bom: OpenSchematicTab['bom'];
  telemetry: {
    totalMs: number;
    repairAttempts: number;
    toolCallsCount: number;
    initialErrorCount: number;
    finalErrorCount: number;
    model: string;
    requestedModel?: string;
    fallbackUsed?: boolean;
    complexity?: 'simple' | 'complex';
    eeRefined?: boolean;
  };
}

export type GenerationStreamEvent =
  | { type: 'run_started'; runId: string; kind: 'generate'; prompt: string }
  | { type: 'heartbeat'; runId: string; elapsedMs: number }
  | { type: 'stage_start'; stage: GenerationStageName; detail: string }
  | { type: 'stage_complete'; stage: GenerationStageName; durationMs: number; detail: string }
  | {
      type: 'repair_attempt';
      attempt: number;
      maxAttempts: number;
      errorCount: number;
      summary: string;
    }
  | {
      type: 'architecture_proposal';
      planId: string;
      architecture: SystemArchitectureSpec;
      complexity: 'simple' | 'complex';
      subsystemsDetected: string[];
      telemetry: { totalMs: number; model: string };
    }
  | {
      type: 'ee_audit';
      audit: EeDesignAuditSummary;
      refined: boolean;
    }
  | {
      type: 'safety_declined';
      reason: string;
      detectedHazard: string;
      safeAlternative: string;
    }
  | GenerationResultPayload
  | { type: 'error'; message: string };

export type AssistantStreamEvent =
  | { type: 'run_started'; runId: string; kind: 'assistant'; prompt: string; schPath?: string }
  | { type: 'heartbeat'; runId: string; elapsedMs: number }
  | { type: 'stage_start'; stage: string; detail: string }
  | { type: 'stage_complete'; stage: string; durationMs: number; detail: string }
  | {
      type: 'repair_attempt';
      attempt: number;
      maxAttempts: number;
      errorCount: number;
      summary: string;
    }
  | {
      type: 'safety_declined';
      reason: string;
      detectedHazard: string;
      safeAlternative: string;
    }
  | {
      type: 'assistant_answer';
      inScope: boolean;
      mode: AgentMode;
      reply: string;
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
      };
    }
  | {
      type: 'assistant_proposal';
      proposal: {
        id: string;
        schPath: string;
        baseSha256: string;
        summary: string;
        reply: string;
        changes: string[];
        beforeErrorCount: number;
        afterErrorCount: number;
        beforeWarningCount: number;
        afterWarningCount: number;
        afterValidation: UnifiedValidationReport;
        afterSvg: OpenSchematicTab['svg'];
      };
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
        repairAttempts: number;
      };
    }
  | {
      type: 'assistant_applied';
      reply: string;
      summary: string;
      changes: string[];
      snapshot: { id: string; summary: string; sha256: string; timestamp: string };
      kicadOutOfSync: boolean;
      beforeErrorCount: number;
      afterErrorCount: number;
      project: ProjectPayloadShape;
      erc: OpenSchematicTab['erc'];
      validation: UnifiedValidationReport;
      svg: OpenSchematicTab['svg'];
      bom: OpenSchematicTab['bom'];
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
        repairAttempts: number;
      };
    }
  | {
      type: 'conflict';
      code: 'CONCURRENCY_CONFLICT' | 'LOCK_CONFLICT';
      message: string;
      lockedRefs?: string[];
      expectedSha256?: string;
      actualSha256?: string;
    }
  | { type: 'error'; message: string };

async function consumePostSse<T>(
  url: string,
  body: Record<string, unknown>,
  onEvent: (event: T) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error ?? `Request to ${url} failed (HTTP ${res.status})`);
  }

  if (!res.body) {
    throw new Error('Server did not return a readable SSE stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const TERMINAL_EVENT_TYPES = new Set([
    'result',
    'architecture_proposal',
    'assistant_answer',
    'assistant_proposal',
    'assistant_applied',
    'conflict',
    'safety_declined',
    'error',
  ]);
  let sawTerminalEvent = false;

  const flushBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    try {
      const parsed = JSON.parse(dataLines.join('\n')) as T & { type?: string };
      if (parsed && typeof parsed.type === 'string' && TERMINAL_EVENT_TYPES.has(parsed.type)) {
        sawTerminalEvent = true;
      }
      onEvent(parsed);
    } catch {
      // Ignore malformed chunk
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx: number;
    while ((sepIdx = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const block = buffer.slice(0, sepIdx);
      const matchLen = buffer.slice(sepIdx).match(/^\r?\n\r?\n/)?.[0].length ?? 2;
      buffer = buffer.slice(sepIdx + matchLen);
      if (block.trim()) flushBlock(block);
    }
  }

  if (buffer.trim()) {
    flushBlock(buffer);
  }

  if (!sawTerminalEvent && !signal?.aborted) {
    throw new Error('Server stream disconnected before completing the request. Click Restart / Retry to resume.');
  }
}

export function streamGenerateSchematic(
  params: {
    prompt: string;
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
  },
  onEvent: (event: GenerationStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return consumePostSse<GenerationStreamEvent>('/api/generate', params, onEvent, signal);
}

export function streamAssistantTurn(
  params: {
    schPath: string;
    prompt: string;
    mode: AgentMode;
    expectedSha256: string;
    model?: string;
    effort?: AiEffortLevel;
    image?: InlineImageAttachment;
    customRules?: string;
  },
  onEvent: (event: AssistantStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return consumePostSse<AssistantStreamEvent>('/api/assistant', params, onEvent, signal);
}

export async function streamRecoveredRun<T>(
  runId: string,
  onEvent: (event: T) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/stream`, {
    method: 'GET',
    signal,
  });
  if (!res.ok) {
    throw new Error(`Could not reconnect to run ${runId} (HTTP ${res.status})`);
  }
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flushBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    try {
      onEvent(JSON.parse(dataLines.join('\n')) as T);
    } catch {
      // Ignore malformed chunk
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx: number;
    while ((sepIdx = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const block = buffer.slice(0, sepIdx);
      const matchLen = buffer.slice(sepIdx).match(/^\r?\n\r?\n/)?.[0].length ?? 2;
      buffer = buffer.slice(sepIdx + matchLen);
      if (block.trim()) flushBlock(block);
    }
  }
  if (buffer.trim()) flushBlock(buffer);
}
