import type {
  BomRow,
  KicadErcReport,
  PersistentDiagnostic,
  PlacedSymbolInfo,
  SnapshotRecord,
  UnifiedValidationReport,
} from '@labware/core';

export type IdeTheme = 'dark' | 'light';
export type WorkspaceDensity = 'default' | 'compact';

export interface GeminiQuotaStatus {
  state?: 'ready' | 'warning' | 'quota_exceeded' | 'auth_error' | 'unconfigured';
  exhausted: boolean;
  warning?: boolean;
  reason?: string;
  updatedAt?: string;
  recentRequests1m?: number;
  recentTokens1h?: number;
  coolingModels?: string[];
}
export type ActivityView = 'explorer' | 'symbols' | 'history' | 'learn' | 'notes' | 'settings' | 'status';
export type BottomPanelTab = 'problems' | 'output' | 'bom' | 'handoff' | 'terminal';
export type AgentMode = 'auto' | 'review' | 'ask';
export type AiEffortLevel = 'minimal' | 'low' | 'medium' | 'high';
export type CanvasViewMode = 'schematic' | 'board-preview' | 'pcb' | 'breadboard';

export type RetryableAiAction =
  | { kind: 'generate'; payload: GeneratePromptPayload }
  | {
      kind: 'assistant';
      schPath: string;
      prompt: string;
      mode: AgentMode;
      image?: InlineImageAttachment;
    };

export interface CustomSchematicRulesConfig {
  enabled: boolean;
  hideFootprints: boolean;
  groupFunctionalBlocks: boolean;
  preferDirectWires: boolean;
  decoupleEveryIc: boolean;
  freeformRules: string;
}

export interface VoiceSettings {
  autoSpeak: boolean;
  speechRate: number;
}

export interface TerminalEntry {
  id: string;
  command: string;
  cwd: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timestamp: string;
}

export interface InlineImageAttachment {
  mimeType: string;
  dataBase64: string;
  name?: string;
}

export interface ModelCatalogInfo {
  defaultModel: string;
  defaultEffort: AiEffortLevel;
  models: Array<{ id: string; label: string; tier: 'flash' | 'lite' | 'pro'; description: string }>;
  efforts: Array<{ id: AiEffortLevel; label: string }>;
}

export interface SystemArchitectureSpec {
  title: string;
  summary: string;
  requirements: string[];
  voltageDomainPlan: string;
  powerBudgetNote: string;
  subsystems: Array<{
    subsystem: string;
    chosenPart: string;
    why: string;
    mandatorySupportParts: string[];
  }>;
  tradeoffs: string[];
}

export interface PendingArchitecturePlan {
  planId: string;
  prompt: string;
  bomText?: string;
  specUrl?: string;
  image?: InlineImageAttachment;
  architecture: SystemArchitectureSpec;
  complexity: 'simple' | 'complex';
  subsystemsDetected: string[];
  model: string;
  totalMs: number;
}

export interface EeDesignAuditSummary {
  approved: boolean;
  score: number;
  criticalIssues: string[];
  advisoryNotes: string[];
  refined?: boolean;
}

export interface GeneratePromptPayload {
  prompt: string;
  bomText?: string;
  specUrl?: string;
  image?: InlineImageAttachment;
  planFirst?: boolean;
  architecturePlanId?: string;
  approvedArchitecture?: SystemArchitectureSpec;
  userTweaks?: string;
}

export interface PendingReviewProposal {
  id: string;
  schPath: string;
  baseSha256: string;
  originalPrompt: string;
  summary: string;
  reply: string;
  changes: string[];
  beforeErrorCount: number;
  afterErrorCount: number;
  beforeWarningCount: number;
  afterWarningCount: number;
  afterSvg: {
    durationMs: number;
    files: Array<{ name: string; svg: string }>;
  };
  /** Set when disk SHA-256 changed before Apply (R13 conflict guard). */
  staleConflict?: string | null;
}

export interface OpenSchematicTab {
  schPath: string;
  name: string;
  projectDir: string;
  proPath: string | null;
  sha256: string;
  mtimeMs: number;
  lockedByKicad: boolean;
  symbols: PlacedSymbolInfo[];
  wireCount: number;
  labelCount: number;
  lockedRefs: string[];
  diagnostics: PersistentDiagnostic[];
  snapshots: SnapshotRecord[];
  notes?: string;
  notesUpdatedAt?: string | null;
  erc: KicadErcReport;
  validation: UnifiedValidationReport;
  svg: {
    durationMs: number;
    files: Array<{ name: string; svg: string }>;
  };
  bom: {
    durationMs: number;
    csv: string;
    rows: BomRow[];
  };
  zoomPct: number;
  activeSheetIdx: number;
  lastSyncNote: string | null;
  kicadOutOfSync: boolean;
}

export interface OutputLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'ok' | 'err';
  source: string;
  message: string;
}

export interface TerminalTraceEntry {
  id: string;
  createdAtMs: number;
  timestamp: string;
  kind: 'prompt' | 'stage_start' | 'stage_done' | 'repair' | 'answer' | 'error' | 'info';
  title: string;
  detail?: string;
  meta?: string;
}

export interface LiveAiStage {
  stage: string;
  status: 'running' | 'done';
  detail: string;
  durationMs?: number;
}

export interface ActiveAiRun {
  runId?: string;
  kind: 'generate' | 'assistant';
  /** Target schematic path for assistant runs, or '' for new-project generation. */
  schPath: string;
  mode?: AgentMode;
  prompt: string;
  startedAtMs: number;
  lastHeartbeatAtMs?: number;
  stages: LiveAiStage[];
  repairs: Array<{ attempt: number; maxAttempts: number; errorCount: number; summary: string }>;
}

export interface AiDebugDiagnosis {
  rootCause: string;
  category:
    | 'schematic_erc'
    | 'blueprint_stale'
    | 'delta_schema'
    | 'symbol_pin'
    | 'provider_quota_503'
    | 'concurrency_lock'
    | 'other';
  affectedRefs: string[];
  technicalEvidence: string[];
  recommendedSteps: string[];
  suggestedRetryPrompt?: string;
}

export interface AgentActivityItem {
  id: string;
  timestamp: string;
  /** Empty string for workspace-level items (e.g. safety-declined prompt before a file is created). */
  schPath: string;
  title: string;
  mode: AgentMode;
  status: 'ok' | 'err' | 'warn';
  reply?: string;
  modelUsed?: string;
  fallbackUsed?: boolean;
  steps: string[];
  undoSnapshotId?: string;
  retryAction?: RetryableAiAction;
  debugDiagnosis?: AiDebugDiagnosis;
  parts?: Array<{ ref: string; value: string; libId: string; why: string }>;
  eeAudit?: EeDesignAuditSummary;
  safetyDeclined?: {
    reason: string;
    detectedHazard: string;
    safeAlternative: string;
  };
}
