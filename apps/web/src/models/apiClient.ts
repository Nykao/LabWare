import type {
  InstalledDemoSchematic,
  LabWareHealthResponse,
  ProjectSummary,
} from '@labware/core';
import type {
  AgentActivityItem,
  ModelCatalogInfo,
  OpenSchematicTab,
} from '../types/ide';

export {
  streamAssistantTurn,
  streamGenerateSchematic,
  streamRecoveredRun,
  type AssistantStreamEvent,
  type GenerationStreamEvent,
} from '../api/streamClient';

export interface OpenProjectPayload {
  capturedExternalSnapshot?: {
    id: string;
    summary: string;
    undoSnapshotId?: string | null;
  } | null;
  project: {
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
  };
  erc: OpenSchematicTab['erc'];
  validation: OpenSchematicTab['validation'];
  svg: OpenSchematicTab['svg'];
  bom: OpenSchematicTab['bom'];
  kicadOutOfSync?: boolean;
  snapshot?: { id: string; summary: string; sha256: string; timestamp: string };
  error?: string;
  code?: string;
}

export interface ActiveServerRunPayload {
  runId: string;
  kind: 'generate' | 'assistant';
  prompt: string;
  mode?: string;
  schPath?: string;
  resultSchPath?: string;
  startedAt: string;
  status: 'running' | 'completed' | 'awaiting_review' | 'error';
  steps: Array<{ phase: string; message: string }>;
  error?: string;
}

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

export async function fetchSystemBootstrap(opts?: { probe?: boolean; force?: boolean }) {
  const healthParams = new URLSearchParams();
  if (opts?.probe) healthParams.set('probe', '1');
  if (opts?.force) healthParams.set('force', '1');
  const healthUrl = healthParams.toString() ? `/api/health?${healthParams.toString()}` : '/api/health';

  const [hRes, dRes, mRes] = await Promise.all([
    fetch(healthUrl, { cache: 'no-store' }),
    fetch('/api/kicad/demos', { cache: 'no-store' }),
    fetch('/api/models', { cache: 'no-store' }),
  ]);
  const health = hRes.ok ? ((await hRes.json()) as LabWareHealthResponse) : null;
  const demos = dRes.ok
    ? ((await dRes.json()) as { demos: InstalledDemoSchematic[] }).demos
    : null;
  const models = mRes.ok ? ((await mRes.json()) as ModelCatalogInfo) : null;
  return { health, demos, models };
}

export async function probeGeminiHealthApi(force = false): Promise<LabWareHealthResponse | null> {
  const url = force ? '/api/health?probe=1&force=1' : '/api/health?probe=1';
  const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json()) as LabWareHealthResponse;
}

export async function fetchWorkspaceProjects() {
  const res = await fetch('/api/projects', { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as { workspaceDir: string; projects: ProjectSummary[] };
}

export async function openProjectApi(schPath: string) {
  return postJson<OpenProjectPayload>('/api/projects/open', { schPath });
}

export interface CloneProjectPayload extends OpenProjectPayload {
  clonedRepo?: {
    repoUrl: string;
    slug: string;
    projectDir: string;
    discoveredSchematics: string[];
    initializedBlank: boolean;
  };
}

export async function createProjectApi(name: string) {
  return postJson<OpenProjectPayload>('/api/projects', { name, title: name });
}

export async function cloneProjectApi(params: {
  repoUrl: string;
  name?: string;
  branch?: string;
}) {
  return postJson<CloneProjectPayload>('/api/projects/clone', params);
}

export async function addSchematicApi(projectDir: string, name: string) {
  return postJson<OpenProjectPayload>('/api/projects/schematics', { projectDir, name });
}

export async function addPcbApi(projectDir: string, name: string) {
  return postJson<{ name?: string; pcbPath?: string; error?: string }>('/api/projects/pcbs', {
    projectDir,
    name,
  });
}

export async function saveProjectNotesApi(schPath: string, notes: string) {
  return postJson<{ notes?: string; notesUpdatedAt?: string | null; error?: string }>(
    '/api/projects/notes',
    { schPath, notes },
  );
}

export async function updateProjectLocksApi(schPath: string, lockedRefs: string[]) {
  return postJson<{ lockedRefs?: string[]; error?: string }>('/api/projects/locks', {
    schPath,
    lockedRefs,
  });
}

export async function restoreSnapshotApi(schPath: string, snapshotId: string) {
  return postJson<OpenProjectPayload>('/api/projects/restore-snapshot', {
    schPath,
    snapshotId,
  });
}

export async function openInKicadApi(schPath: string) {
  return postJson<{ restartedExisting?: boolean; error?: string }>('/api/kicad/open', {
    schPath,
  });
}

export async function openInPcbnewApi(payload: { schPath?: string; pcbPath?: string }) {
  return postJson<{ createdNewPcb?: boolean; pcbPath?: string; error?: string }>(
    '/api/kicad/open-pcb',
    payload,
  );
}

export async function exportPdfApi(schPath: string) {
  return fetch('/api/kicad/export-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schPath }),
  });
}

export async function applyProposalApi(proposalId: string) {
  return postJson<OpenProjectPayload>('/api/assistant/apply-proposal', { proposalId });
}

export async function discardProposalApi(proposalId: string) {
  await fetch('/api/assistant/discard-proposal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposalId }),
  }).catch(() => {});
}

export async function fetchActiveRunApi(): Promise<ActiveServerRunPayload | null> {
  const res = await fetch('/api/runs/active', { cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { run?: ActiveServerRunPayload | null };
  return data.run ?? null;
}

export function cancelRunApi(runId: string): void {
  void fetch(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }).catch(() => {});
}

export async function fetchDebugReportApi(schPath?: string, runId?: string | null) {
  const params = new URLSearchParams();
  if (schPath) params.set('schPath', schPath);
  if (runId) params.set('runId', runId);
  const res = await fetch(`/api/debug/report?${params.toString()}`, { cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as { markdown?: string; error?: string };
  return { ok: res.ok, status: res.status, data };
}

export async function diagnoseWithAiApi(payload: {
  schPath?: string;
  runId?: string;
  errorMessage?: string;
  prompt?: string;
  model?: string;
}) {
  return postJson<{
    diagnosis?: AgentActivityItem['debugDiagnosis'];
    modelUsed?: string;
    error?: string;
  }>('/api/debug/ai-diagnose', payload);
}
