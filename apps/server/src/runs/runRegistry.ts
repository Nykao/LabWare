import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface TrackedRunStep {
  timestamp: string;
  phase: string;
  percent: number;
  message: string;
}

export interface TrackedRunSnapshot {
  runId: string;
  kind: 'generate' | 'assistant';
  prompt: string;
  mode?: string;
  schPath?: string;
  resultSchPath?: string;
  startedAt: string;
  updatedAt: string;
  status: 'running' | 'completed' | 'awaiting_review' | 'error' | 'cancelled';
  phase: string;
  percent: number;
  message: string;
  steps: TrackedRunStep[];
  error?: string;
  summary?: string;
}

interface InternalTrackedRun extends TrackedRunSnapshot {
  abortController: AbortController;
  events: Array<{ eventName: string; payload: unknown }>;
  listeners: Set<(ev: { eventName: string; payload: unknown }) => void>;
}

/**
 * In-memory + workspace-persisted registry of live and recent AI runs so closing or refreshing
 * the LabWare IDE browser window can seamlessly recover either the live step-by-step execution
 * stream or the completed schematic/PCB result (notes.md lines 90-93).
 */
export class AiRunRegistry {
  private readonly runs = new Map<string, InternalTrackedRun>();
  private readonly persistPath: string;
  private latestRunId: string | null = null;

  constructor(workspaceDir: string) {
    this.persistPath = path.join(path.resolve(workspaceDir), '.labware-last-run.json');
  }

  startRun(params: {
    kind: 'generate' | 'assistant';
    prompt: string;
    mode?: string;
    schPath?: string;
  }): TrackedRunSnapshot {
    const runId = `run-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const run: InternalTrackedRun = {
      runId,
      kind: params.kind,
      prompt: params.prompt,
      mode: params.mode,
      schPath: params.schPath,
      startedAt: now,
      updatedAt: now,
      status: 'running',
      phase: 'starting',
      percent: 4,
      message: params.kind === 'generate' ? 'Starting circuit synthesis…' : 'Analyzing open schematic…',
      steps: [
        {
          timestamp: now,
          phase: 'starting',
          percent: 4,
          message: params.kind === 'generate' ? 'Starting circuit synthesis…' : 'Analyzing open schematic…',
        },
      ],
      abortController: new AbortController(),
      events: [],
      listeners: new Set(),
    };

    this.runs.set(runId, run);
    this.latestRunId = runId;

    // Trim oldest finished runs beyond 12
    if (this.runs.size > 12) {
      const oldestKey = Array.from(this.runs.keys())[0];
      if (oldestKey && oldestKey !== runId) {
        this.runs.delete(oldestKey);
      }
    }

    this.recordEvent(runId, 'run_started', {
      type: 'run_started',
      runId,
      kind: params.kind,
      prompt: params.prompt,
      mode: params.mode,
      schPath: params.schPath,
    });

    void this.persistSnapshot(run);
    return this.toSnapshot(run);
  }

  recordEvent(runId: string, eventName: string, payload: unknown): void {
    const run = this.runs.get(runId);
    if (!run) return;

    const now = new Date().toISOString();
    run.updatedAt = now;
    run.events.push({ eventName, payload });

    const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    if (eventName === 'progress' && obj) {
      const phase = typeof obj.phase === 'string' ? obj.phase : run.phase;
      const percent = typeof obj.percent === 'number' ? obj.percent : run.percent;
      const message = typeof obj.message === 'string' ? obj.message : run.message;
      run.phase = phase;
      run.percent = percent;
      run.message = message;
      const last = run.steps[run.steps.length - 1];
      if (!last || last.message !== message) {
        run.steps.push({ timestamp: now, phase, percent, message });
      }
    } else if (eventName === 'stage_start' && obj) {
      const stage = typeof obj.stage === 'string' ? obj.stage : run.phase;
      const detail = typeof obj.detail === 'string' ? obj.detail : stage;
      run.phase = stage;
      run.percent = Math.min(92, Math.max(run.percent + 14, 15));
      run.message = detail;
      run.steps.push({ timestamp: now, phase: stage, percent: run.percent, message: detail });
    } else if (eventName === 'stage_complete' && obj) {
      const stage = typeof obj.stage === 'string' ? obj.stage : run.phase;
      const detail = typeof obj.detail === 'string' ? obj.detail : `${stage} completed`;
      run.phase = stage;
      run.percent = Math.min(96, Math.max(run.percent + 10, 25));
      run.message = detail;
      const last = run.steps[run.steps.length - 1];
      if (!last || last.message !== detail) {
        run.steps.push({ timestamp: now, phase: stage, percent: run.percent, message: detail });
      }
    } else if (
      (eventName === 'architecture_proposed' || eventName === 'architecture_proposal') &&
      obj
    ) {
      run.status = 'awaiting_review';
      run.phase = 'architecture_review';
      run.percent = 45;
      run.message = 'Architecture plan ready for your review';
    } else if ((eventName === 'proposed' || eventName === 'assistant_proposal') && obj) {
      run.status = 'awaiting_review';
      run.phase = 'review_ready';
      run.percent = 95;
      run.message = 'Review proposal ready to inspect & apply';
      const propObj =
        obj.proposal && typeof obj.proposal === 'object'
          ? (obj.proposal as Record<string, unknown>)
          : obj;
      if (typeof propObj.summary === 'string') run.summary = propObj.summary;
    } else if (eventName === 'assistant_answer' && obj) {
      run.status = 'completed';
      run.phase = 'completed';
      run.percent = 100;
      run.message = 'Completed';
      if (typeof obj.reply === 'string') run.summary = obj.reply.slice(0, 220);
    } else if (
      (eventName === 'completed' || eventName === 'result' || eventName === 'assistant_applied') &&
      obj
    ) {
      run.status = 'completed';
      run.phase = 'completed';
      run.percent = 100;
      run.message = 'Completed';
      if (typeof obj.schPath === 'string') run.resultSchPath = obj.schPath;
      const projObj =
        obj.project && typeof obj.project === 'object'
          ? (obj.project as Record<string, unknown>)
          : null;
      if (!run.resultSchPath && projObj && typeof projObj.schPath === 'string') {
        run.resultSchPath = projObj.schPath;
      }
      if (typeof obj.summary === 'string') run.summary = obj.summary;
      if (typeof obj.reply === 'string' && !run.summary) run.summary = obj.reply.slice(0, 220);
    } else if (eventName === 'conflict' && obj) {
      run.status = 'error';
      run.phase = 'conflict';
      run.percent = 100;
      run.error = typeof obj.message === 'string' ? obj.message : 'Schematic changed on disk';
      run.message = run.error;
    } else if (eventName === 'safety_declined' && obj) {
      run.status = 'error';
      run.phase = 'safety_declined';
      run.percent = 100;
      run.error = typeof obj.reason === 'string' ? obj.reason : 'Blocked by Maker Safety';
      run.message = run.error;
    } else if (eventName === 'error' && obj) {
      run.status = 'error';
      run.phase = 'error';
      run.error = typeof obj.message === 'string' ? obj.message : 'Unexpected execution error';
      run.message = run.error;
    }

    for (const listener of run.listeners) {
      try {
        listener({ eventName, payload });
      } catch {
        // Ignore dead listener
      }
    }

    if (run.status !== 'running' || run.steps.length % 2 === 0) {
      void this.persistSnapshot(run);
    }
  }

  getAbortSignal(runId: string): AbortSignal | undefined {
    return this.runs.get(runId)?.abortController.signal;
  }

  cancelRun(runId: string): { cancelled: boolean; status: TrackedRunSnapshot['status'] | 'not_found' } {
    const run = this.runs.get(runId);
    if (!run) return { cancelled: false, status: 'not_found' };
    if (run.status !== 'running') {
      return { cancelled: false, status: run.status };
    }
    run.abortController.abort(new Error('Cancelled by user.'));
    run.status = 'cancelled';
    run.phase = 'cancelled';
    run.message = 'Cancelled by user';
    this.recordEvent(runId, 'error', { type: 'error', message: 'Cancelled by user.' });
    run.status = 'cancelled';
    void this.persistSnapshot(run);
    return { cancelled: true, status: 'cancelled' };
  }

  getRun(runId: string): TrackedRunSnapshot | null {
    const run = this.runs.get(runId);
    return run ? this.toSnapshot(run) : null;
  }

  async getLatestRun(): Promise<TrackedRunSnapshot | null> {
    if (this.latestRunId) {
      const mem = this.runs.get(this.latestRunId);
      if (mem) return this.toSnapshot(mem);
    }
    try {
      const raw = await fs.readFile(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw) as TrackedRunSnapshot;
      if (parsed && typeof parsed.runId === 'string') {
        // If server restarted while an old run was marked running, downgrade to interrupted error so user can 1-click retry
        if (parsed.status === 'running') {
          return {
            ...parsed,
            status: 'error',
            error: 'Server restarted while this run was in progress. Click Retry to restart.',
            message: 'Interrupted by server restart',
          };
        }
        return parsed;
      }
    } catch {
      // No persisted run yet
    }
    return null;
  }

  getBufferedEvents(runId: string): Array<{ eventName: string; payload: unknown }> {
    return this.runs.get(runId)?.events ?? [];
  }

  subscribe(
    runId: string,
    listener: (ev: { eventName: string; payload: unknown }) => void,
  ): () => void {
    const run = this.runs.get(runId);
    if (!run) return () => {};
    run.listeners.add(listener);
    return () => {
      run.listeners.delete(listener);
    };
  }

  private toSnapshot(run: InternalTrackedRun): TrackedRunSnapshot {
    return {
      runId: run.runId,
      kind: run.kind,
      prompt: run.prompt,
      mode: run.mode,
      schPath: run.schPath,
      resultSchPath: run.resultSchPath,
      startedAt: run.startedAt,
      updatedAt: run.updatedAt,
      status: run.status,
      phase: run.phase,
      percent: run.percent,
      message: run.message,
      steps: [...run.steps],
      error: run.error,
      summary: run.summary,
    };
  }

  private async persistSnapshot(run: InternalTrackedRun): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.persistPath), { recursive: true });
      await fs.writeFile(this.persistPath, `${JSON.stringify(this.toSnapshot(run), null, 2)}\n`, 'utf8');
    } catch {
      // Ignore persistence errors
    }
  }
}
