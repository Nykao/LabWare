import type {
  InstalledDemoSchematic,
  LabWareHealthResponse,
  ProjectSummary,
} from '@labware/core';
import {
  BookOpen,
  Bot,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  GraduationCap,
  History,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PenLine,
  RotateCcw,
  Settings,
  ShieldAlert,
  Sparkles,
  Sun,
  Terminal,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  streamAssistantTurn,
  streamGenerateSchematic,
  streamRecoveredRun,
  type AssistantStreamEvent,
  type GenerationStreamEvent,
} from './api/streamClient';
import { AgentPanel } from './components/ide/AgentPanel';
import { BottomPanel } from './components/ide/BottomPanel';
import { CenterCanvas } from './components/ide/CenterCanvas';
import { LeftSidebar } from './components/ide/LeftSidebar';
import { useVoiceControl } from './hooks/useVoiceControl';
import type {
  ActiveAiRun,
  ActivityView,
  AgentActivityItem,
  AgentMode,
  AiEffortLevel,
  BottomPanelTab,
  CanvasViewMode,
  CustomSchematicRulesConfig,
  GeneratePromptPayload,
  IdeTheme,
  InlineImageAttachment,
  ModelCatalogInfo,
  OpenSchematicTab,
  OutputLogEntry,
  PendingArchitecturePlan,
  PendingReviewProposal,
  RetryableAiAction,
  VoiceSettings,
} from './types/ide';

const SESSION_STORAGE_KEY = 'labware.workspace.session.v2';

interface PersistedWorkspaceSession {
  openTabPaths: string[];
  activePath: string | null;
  viewMode: CanvasViewMode;
  activePcbPath: string | null;
}

const DEFAULT_CUSTOM_RULES: CustomSchematicRulesConfig = {
  enabled: false,
  hideFootprints: true,
  groupFunctionalBlocks: true,
  preferDirectWires: true,
  decoupleEveryIc: true,
  freeformRules: '',
};

const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  autoSpeak: false,
  speechRate: 1.0,
};

function serializeCustomRules(cfg: CustomSchematicRulesConfig): string | undefined {
  if (!cfg.enabled) return undefined;
  const lines: string[] = [];
  if (cfg.hideFootprints) lines.push('- Keep Footprint property labels hidden on the schematic.');
  if (cfg.groupFunctionalBlocks) {
    lines.push('- Group parts by functional blocks left-to-right (Power -> MCU -> Sensors -> Drivers/Loads).');
  }
  if (cfg.preferDirectWires) {
    lines.push('- Prefer clean orthogonal direct wires over net labels wherever non-crossing.');
  }
  if (cfg.decoupleEveryIc) {
    lines.push('- Include a 100nF decoupling capacitor beside every IC power rail.');
  }
  if (cfg.freeformRules.trim()) {
    lines.push(`- User custom rule: ${cfg.freeformRules.trim()}`);
  }
  return lines.length > 0 ? lines.join('\n') : undefined;
}

function nowTimeStr(): string {
  return new Date().toLocaleTimeString();
}

export function App() {
  const [theme, setTheme] = useState<IdeTheme>('dark');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [bottomOpen, setBottomOpen] = useState(true);
  const [activityView, setActivityView] = useState<ActivityView>('explorer');
  const [bottomTab, setBottomTab] = useState<BottomPanelTab>('problems');
  const [agentMode, setAgentMode] = useState<AgentMode>('auto');

  const [health, setHealth] = useState<LabWareHealthResponse | null>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalogInfo | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>(
    () => localStorage.getItem('labware_model_v2') ?? '',
  );
  const [selectedEffort, setSelectedEffort] = useState<AiEffortLevel>(
    () => (localStorage.getItem('labware_effort_v2') as AiEffortLevel) || 'high',
  );
  const [customRules, setCustomRules] = useState<CustomSchematicRulesConfig>(() => {
    try {
      const raw = localStorage.getItem('labware_custom_rules');
      return raw ? { ...DEFAULT_CUSTOM_RULES, ...(JSON.parse(raw) as Partial<CustomSchematicRulesConfig>) } : DEFAULT_CUSTOM_RULES;
    } catch {
      return DEFAULT_CUSTOM_RULES;
    }
  });
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => {
    try {
      const raw = localStorage.getItem('labware_voice_settings');
      return raw ? { ...DEFAULT_VOICE_SETTINGS, ...(JSON.parse(raw) as Partial<VoiceSettings>) } : DEFAULT_VOICE_SETTINGS;
    } catch {
      return DEFAULT_VOICE_SETTINGS;
    }
  });
  const voice = useVoiceControl(voiceSettings);

  const handleUpdateCustomRules = useCallback((next: CustomSchematicRulesConfig) => {
    setCustomRules(next);
    try {
      localStorage.setItem('labware_custom_rules', JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const handleUpdateVoiceSettings = useCallback((next: VoiceSettings) => {
    setVoiceSettings(next);
    try {
      localStorage.setItem('labware_voice_settings', JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);
  const [workspaceDir, setWorkspaceDir] = useState('');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [demos, setDemos] = useState<InstalledDemoSchematic[]>([]);

  const [tabs, setTabs] = useState<OpenSchematicTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<CanvasViewMode>('schematic');
  const [activePcbPath, setActivePcbPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<RetryableAiAction | null>(null);
  const [logs, setLogs] = useState<OutputLogEntry[]>([]);
  const [activity, setActivity] = useState<AgentActivityItem[]>([]);
  const [activeAiRun, setActiveAiRun] = useState<ActiveAiRun | null>(null);
  const [pendingProposals, setPendingProposals] = useState<Record<string, PendingReviewProposal>>(
    {},
  );
  const [pendingArchitecture, setPendingArchitecture] = useState<PendingArchitecturePlan | null>(
    null,
  );
  const [diffViewMode, setDiffViewMode] = useState<'before' | 'after'>('after');

  // Per-tab SSE file watchers so ALL open schematic tabs sync live on KiCad Cmd+S
  const watchersRef = useRef<Map<string, EventSource>>(new Map());
  // Active AI request AbortController so the user can Stop/Cancel anytime
  const aiAbortRef = useRef<AbortController | null>(null);
  // Deduplicate React StrictMode double-mount startup log & session restore in dev mode
  const didInitialHealthLogRef = useRef(false);
  const sessionRestoredRef = useRef(false);

  const activeRunIdRef = useRef<string | null>(null);

  const handleCancelAiRun = useCallback(() => {
    const runId = activeRunIdRef.current;
    if (runId) {
      void fetch(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }).catch(
        () => {},
      );
      activeRunIdRef.current = null;
    }
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
  }, []);

  const appendLog = useCallback(
    (level: OutputLogEntry['level'], source: string, message: string) => {
      setLogs((prev) => [
        ...prev.slice(-149),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowTimeStr(),
          level,
          source,
          message,
        },
      ]);
    },
    [],
  );

  // Clear per-tab error banner whenever the user switches tabs or opens the New Project screen
  useEffect(() => {
    setError(null);
  }, [activePath]);

  // Sync theme attribute on documentElement
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Antigravity-style keyboard shortcuts: Ctrl/Cmd+` toggles bottom panel, Ctrl/Cmd+B toggles left sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '`') {
        e.preventDefault();
        setBottomOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setLeftOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const refreshHealth = useCallback(async (manual = false) => {
    try {
      const [hRes, dRes, mRes] = await Promise.all([
        fetch('/api/health', { cache: 'no-store' }),
        fetch('/api/kicad/demos', { cache: 'no-store' }),
        fetch('/api/models', { cache: 'no-store' }),
      ]);
      if (hRes.ok) {
        const hData = (await hRes.json()) as LabWareHealthResponse;
        setHealth(hData);
        setWorkspaceDir(hData.workspaceDir);
        if (manual || !didInitialHealthLogRef.current) {
          didInitialHealthLogRef.current = true;
          appendLog(
            'ok',
            'kicad-cli',
            hData.kicad.installed
              ? `Detected KiCad ${hData.kicad.version} (${hData.kicad.symbolLibraryCount} symbol libs · ${hData.kicad.compatibility})`
              : `KiCad missing: ${hData.kicad.error ?? 'not detected'}`,
          );
        }
      }
      if (dRes.ok) {
        const dData = (await dRes.json()) as { demos: InstalledDemoSchematic[] };
        setDemos(dData.demos);
      }
      if (mRes.ok) {
        const mData = (await mRes.json()) as ModelCatalogInfo;
        setModelCatalog(mData);
        setSelectedModel((prev) => prev || mData.defaultModel);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`Backend unavailable: ${msg}`);
      appendLog('err', 'server', msg);
    }
  }, [appendLog]);

  const refreshProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/projects', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { workspaceDir: string; projects: ProjectSummary[] };
      setWorkspaceDir(data.workspaceDir);
      setProjects(data.projects);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    void refreshProjects();
  }, [refreshHealth, refreshProjects]);

  const upsertTabFromPayload = useCallback(
    (
      payload: {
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
        };
        erc: OpenSchematicTab['erc'];
        validation: OpenSchematicTab['validation'];
        svg: OpenSchematicTab['svg'];
        bom: OpenSchematicTab['bom'];
      },
      opts?: { syncNote?: string | null; focus?: boolean; kicadOutOfSync?: boolean },
    ) => {
      setTabs((prev) => {
        const existing = prev.find((t) => t.schPath === payload.project.schPath);
        const nextTab: OpenSchematicTab = {
          ...payload.project,
          erc: payload.erc,
          validation: payload.validation,
          svg: payload.svg,
          bom: payload.bom,
          zoomPct: existing?.zoomPct ?? 100,
          activeSheetIdx: existing?.activeSheetIdx ?? 0,
          lastSyncNote:
            opts?.syncNote !== undefined ? opts.syncNote : (existing?.lastSyncNote ?? null),
          kicadOutOfSync:
            opts?.kicadOutOfSync !== undefined
              ? opts.kicadOutOfSync
              : payload.project.lockedByKicad
                ? (existing?.kicadOutOfSync ?? false)
                : false,
        };
        if (existing) {
          return prev.map((t) => (t.schPath === nextTab.schPath ? nextTab : t));
        }
        return [...prev, nextTab];
      });
      if (opts?.focus !== false) {
        setActivePath(payload.project.schPath);
      }
    },
    [],
  );

  const openSchematic = useCallback(
    async (schPath: string, opts?: { silent?: boolean; syncNote?: string; focus?: boolean }) => {
      if (!opts?.silent) {
        setBusy(true);
        setError(null);
      }
      try {
        const res = await fetch('/api/projects/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ schPath }),
        });
        const data = await res.json();
        if (!res.ok) {
          const msg = data.error ?? `Failed to open ${schPath} (HTTP ${res.status})`;
          setError(msg);
          appendLog('err', 'open', msg);
          return;
        }
        upsertTabFromPayload(data, {
          syncNote: opts?.syncNote ?? null,
          focus: opts?.focus ?? true,
          kicadOutOfSync: data.capturedExternalSnapshot ? false : undefined,
        });
        if (data.capturedExternalSnapshot) {
          const snap = data.capturedExternalSnapshot as {
            id: string;
            summary: string;
            undoSnapshotId?: string | null;
          };
          appendLog(
            'ok',
            'snapshot',
            `Captured KiCad manual edit in History: ${snap.summary}`,
          );
          setActivity((prev) => [
            {
              id: `ext-${Date.now()}`,
              timestamp: nowTimeStr(),
              schPath: data.project.schPath,
              title: snap.summary,
              mode: 'auto',
              status: 'ok',
              steps: [
                'Detected manual Cmd+S save from desktop KiCad',
                `Saved snapshot ${snap.id} in History`,
                `Re-ran real kicad-cli ERC: ${data.erc.errorCount} err / ${data.erc.warningCount} warn`,
              ],
              undoSnapshotId: snap.undoSnapshotId ?? undefined,
            },
            ...prev,
          ]);
        }
        appendLog(
          'ok',
          'kicad-cli',
          `Loaded ${data.project.name}.kicad_sch (sha ${data.project.sha256.slice(0, 8)} · ERC ${data.erc.errorCount} err / ${data.erc.warningCount} warn · SVG ${data.svg.durationMs}ms)`,
        );
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'open', msg);
      } finally {
        if (!opts?.silent) setBusy(false);
      }
    },
    [appendLog, refreshProjects, upsertTabFromPayload],
  );

  // Manage one SSE disk watcher per open schematic tab (wait until backend health is ready to avoid startup ECONNREFUSED)
  useEffect(() => {
    if (!health) return;
    const currentPaths = new Set(tabs.map((t) => t.schPath));
    const map = watchersRef.current;

    for (const [watchedPath, es] of map.entries()) {
      if (!currentPaths.has(watchedPath)) {
        es.close();
        map.delete(watchedPath);
      }
    }

    for (const schPath of currentPaths) {
      if (map.has(schPath)) continue;
      const es = new EventSource(`/api/projects/watch?schPath=${encodeURIComponent(schPath)}`);
      es.addEventListener('schematic_changed', (ev) => {
        try {
          const info = JSON.parse((ev as MessageEvent).data) as {
            sha256: string;
            lockedByKicad: boolean;
            timestamp: string;
          };
          const timeLabel = new Date(info.timestamp).toLocaleTimeString();
          appendLog(
            'info',
            'fs-watch',
            `Disk update on ${schPath.split('/').pop()} (sha ${info.sha256.slice(0, 8)}${info.lockedByKicad ? ', KiCad open' : ''})`,
          );
          void openSchematic(schPath, {
            silent: true,
            focus: false,
            syncNote: `Synced ${timeLabel}`,
          });
        } catch {
          // Ignore malformed event
        }
      });
      map.set(schPath, es);
    }
  }, [tabs, health, appendLog, openSchematic]);

  // Clean up all watchers on unmount
  useEffect(() => {
    const map = watchersRef.current;
    return () => {
      for (const es of map.values()) es.close();
      map.clear();
    };
  }, []);

  // Persist workspace window state (open tabs, active schematic/PCB, canvas mode) across browser reloads (notes.md #90-93)
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    const payload: PersistedWorkspaceSession = {
      openTabPaths: tabs.map((t) => t.schPath),
      activePath,
      viewMode,
      activePcbPath,
    };
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [tabs, activePath, viewMode, activePcbPath]);

  // Recover full window state (open schematics, PCB mode, AND any live server AI run) on startup/reload!
  useEffect(() => {
    if (sessionRestoredRef.current) return;
    let cancelled = false;

    const restoreSessionAndRuns = async () => {
      try {
        // 1. Check for any live or just-completed server AI run first
        const runRes = await fetch('/api/runs/active', { cache: 'no-store' }).catch(() => null);
        const runData = runRes?.ok
          ? ((await runRes.json().catch(() => ({}))) as {
              run?: {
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
              } | null;
            })
          : null;
        const activeServerRun = runData?.run ?? null;

        // 2. Restore saved tabs & viewMode from localStorage
        let saved: PersistedWorkspaceSession | null = null;
        try {
          const raw = localStorage.getItem(SESSION_STORAGE_KEY);
          if (raw) saved = JSON.parse(raw) as PersistedWorkspaceSession;
        } catch {
          saved = null;
        }

        if (saved && Array.isArray(saved.openTabPaths) && saved.openTabPaths.length > 0) {
          for (const p of saved.openTabPaths.slice(0, 8)) {
            if (cancelled) return;
            await openSchematic(p, {
              silent: true,
              focus: p === saved.activePath,
            });
          }
          if (!cancelled && saved.viewMode) {
            // Keep secondary beta view modes (PCB / Board Preview / Breadboard) paused; always resume in Schematic view.
            setViewMode('schematic');
          }
        }

        // 3. Re-attach seamlessly if a server AI run is STILL running AND relevant to the active workspace/tabs!
        const isRelevantRunningJob =
          activeServerRun &&
          activeServerRun.status === 'running' &&
          (activeServerRun.kind === 'generate' ||
            !activeServerRun.schPath ||
            (saved?.openTabPaths ?? []).includes(activeServerRun.schPath));
        if (!cancelled && isRelevantRunningJob) {
          appendLog(
            'info',
            'recovery',
            `Recovered live ${activeServerRun.kind} run (${activeServerRun.runId}) in progress…`,
          );
          if (activeServerRun.kind === 'generate') {
            setActivePath(null);
            setViewMode('schematic');
          }
          setBusy(true);
          setRightOpen(true);
          setActiveAiRun({
            runId: activeServerRun.runId,
            kind: activeServerRun.kind,
            schPath: activeServerRun.schPath ?? '',
            mode: (activeServerRun.mode as AgentMode) || undefined,
            prompt: activeServerRun.prompt,
            startedAtMs: Date.parse(activeServerRun.startedAt) || Date.now(),
            stages: activeServerRun.steps.map((s, idx) => ({
              stage: s.phase,
              status: idx === activeServerRun.steps.length - 1 ? 'running' : 'done',
              detail: s.message,
            })),
            repairs: [],
          });

          const controller = new AbortController();
          aiAbortRef.current = controller;
          void streamRecoveredRun<GenerationStreamEvent | AssistantStreamEvent>(
            activeServerRun.runId,
            (ev) => {
              if (ev.type === 'stage_start') {
                setActiveAiRun((prev) =>
                  prev
                    ? {
                        ...prev,
                        stages: [
                          ...prev.stages,
                          { stage: ev.stage, status: 'running', detail: ev.detail },
                        ],
                      }
                    : null,
                );
              } else if (ev.type === 'stage_complete') {
                setActiveAiRun((prev) => {
                  if (!prev) return null;
                  const next = [...prev.stages];
                  const revIdx = [...next].reverse().findIndex((s) => s.stage === ev.stage);
                  if (revIdx !== -1) {
                    next[next.length - 1 - revIdx] = {
                      stage: ev.stage,
                      status: 'done',
                      detail: ev.detail,
                      durationMs: ev.durationMs,
                    };
                  } else {
                    next.push({
                      stage: ev.stage,
                      status: 'done',
                      detail: ev.detail,
                      durationMs: ev.durationMs,
                    });
                  }
                  return { ...prev, stages: next };
                });
              } else if (ev.type === 'result') {
                upsertTabFromPayload(ev, { focus: true, syncNote: `Recovered ${nowTimeStr()}` });
                setViewMode('schematic');
                void refreshProjects();
              } else if (ev.type === 'assistant_applied') {
                upsertTabFromPayload(ev, { focus: true, syncNote: `Recovered ${nowTimeStr()}` });
                void refreshProjects();
              } else if (ev.type === 'error') {
                setError(ev.message);
                setLastFailedAction(
                  activeServerRun.kind === 'generate'
                    ? { kind: 'generate', payload: { prompt: activeServerRun.prompt } }
                    : activeServerRun.schPath
                      ? {
                          kind: 'assistant',
                          schPath: activeServerRun.schPath,
                          prompt: activeServerRun.prompt,
                          mode: (activeServerRun.mode as AgentMode) || 'auto',
                        }
                      : null,
                );
              }
            },
            controller.signal,
          )
            .catch(() => {})
            .finally(() => {
              if (aiAbortRef.current === controller) aiAbortRef.current = null;
              setActiveAiRun(null);
              setBusy(false);
            });
        } else if (
          !cancelled &&
          activeServerRun &&
          activeServerRun.status === 'completed' &&
          activeServerRun.resultSchPath &&
          (!saved || saved.openTabPaths.length === 0)
        ) {
          await openSchematic(activeServerRun.resultSchPath, { silent: true, focus: true });
        }
      } finally {
        sessionRestoredRef.current = true;
      }
    };

    void restoreSessionAndRuns();
    return () => {
      cancelled = true;
    };
  }, [appendLog, openSchematic, refreshProjects, upsertTabFromPayload]);

  const handleCreateProject = async (name: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, title: name }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? `Failed to create project (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'create', msg);
        return;
      }
      upsertTabFromPayload(data, { focus: true });
      appendLog('ok', 'workspace', `Created KiCad project ${data.project.schPath}`);
      void refreshProjects();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'create', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleCloseTab = (schPath: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.schPath !== schPath);
      if (activePath === schPath) {
        setActivePath(next[next.length - 1]?.schPath ?? null);
      }
      return next;
    });
  };

  const handleModelChange = (nextModel: string) => {
    setSelectedModel(nextModel);
    localStorage.setItem('labware_model_v2', nextModel);
  };

  const handleEffortChange = (nextEffort: AiEffortLevel) => {
    setSelectedEffort(nextEffort);
    localStorage.setItem('labware_effort_v2', nextEffort);
  };

  const handleGenerateFromPrompt = async (input: GeneratePromptPayload) => {
    const prompt = input.prompt;
    const retryAction: RetryableAiAction = { kind: 'generate', payload: input };
    setBusy(true);
    setError(null);
    setLastFailedAction(null);
    // Immediately replace Welcome / current view with Live LLM Step-by-Step Execution Canvas (notes.md #90-91)
    setActivePath(null);
    setViewMode('schematic');
    setRightOpen(true);
    setActiveAiRun({
      kind: 'generate',
      schPath: '',
      prompt,
      startedAtMs: Date.now(),
      stages: [],
      repairs: [],
    });
    appendLog('info', 'gemini', `Starting live schematic generation: "${prompt}"`);

    const collectedSteps: string[] = [];

    const controller = new AbortController();
    aiAbortRef.current = controller;

    try {
      await streamGenerateSchematic(
        {
          prompt,
          model: selectedModel || undefined,
          effort: selectedEffort,
          bomText: input.bomText,
          specUrl: input.specUrl,
          image: input.image,
          customRules: serializeCustomRules(customRules),
          planFirst: input.planFirst,
          architecturePlanId: input.architecturePlanId,
          approvedArchitecture: input.approvedArchitecture,
          userTweaks: input.userTweaks,
        },
        (ev) => {
        if (ev.type === 'run_started') {
          activeRunIdRef.current = ev.runId;
          setActiveAiRun((prev) => (prev ? { ...prev, runId: ev.runId } : null));
        } else if (ev.type === 'stage_start') {
          setActiveAiRun((prev) =>
            prev
              ? {
                  ...prev,
                  stages: [
                    ...prev.stages,
                    { stage: ev.stage, status: 'running', detail: ev.detail },
                  ],
                }
              : null,
          );
          appendLog('info', 'gemini', `[${ev.stage}] ${ev.detail}`);
        } else if (ev.type === 'stage_complete') {
          collectedSteps.push(`${ev.stage} (${ev.durationMs}ms): ${ev.detail}`);
          setActiveAiRun((prev) => {
            if (!prev) return null;
            const nextStages = [...prev.stages];
            const idx = [...nextStages].reverse().findIndex((s) => s.stage === ev.stage);
            if (idx !== -1) {
              const realIdx = nextStages.length - 1 - idx;
              nextStages[realIdx] = {
                stage: ev.stage,
                status: 'done',
                detail: ev.detail,
                durationMs: ev.durationMs,
              };
            } else {
              nextStages.push({
                stage: ev.stage,
                status: 'done',
                detail: ev.detail,
                durationMs: ev.durationMs,
              });
            }
            return { ...prev, stages: nextStages };
          });
          appendLog('ok', 'gemini', `[${ev.stage}] ${ev.detail} (${ev.durationMs}ms)`);
        } else if (ev.type === 'architecture_proposal') {
          setPendingArchitecture({
            planId: ev.planId,
            prompt,
            bomText: input.bomText,
            specUrl: input.specUrl,
            image: input.image,
            architecture: ev.architecture,
            complexity: ev.complexity,
            subsystemsDetected: ev.subsystemsDetected,
            model: ev.telemetry.model,
            totalMs: ev.telemetry.totalMs,
          });
          appendLog(
            'ok',
            'architect',
            `Architecture proposal ready (${ev.architecture.subsystems.length} subsystems via ${ev.telemetry.model}) — review & approve to wire schematic.`,
          );
        } else if (ev.type === 'ee_audit') {
          appendLog(
            ev.audit.approved ? 'ok' : 'info',
            'ee-critic',
            `Senior EE Design Review: ${ev.audit.score}/10 (${ev.audit.approved ? 'Approved' : 'Needs follow-up'}${ev.refined ? ' · refined' : ''})`,
          );
        } else if (ev.type === 'repair_attempt') {
          collectedSteps.push(
            `Repair ${ev.attempt}/${ev.maxAttempts} (${ev.errorCount} err): ${ev.summary}`,
          );
          setActiveAiRun((prev) =>
            prev
              ? {
                  ...prev,
                  repairs: [
                    ...prev.repairs,
                    {
                      attempt: ev.attempt,
                      maxAttempts: ev.maxAttempts,
                      errorCount: ev.errorCount,
                      summary: ev.summary,
                    },
                  ],
                }
              : null,
          );
          appendLog(
            'info',
            'repair',
            `Repair attempt ${ev.attempt}/${ev.maxAttempts} (${ev.errorCount} errors): ${ev.summary}`,
          );
        } else if (ev.type === 'safety_declined') {
          setPendingArchitecture(null);
          appendLog('err', 'safety', `Declined: ${ev.reason}`);
          setActivity((prev) => [
            ...prev,
            {
              id: `safety-${Date.now()}`,
              timestamp: nowTimeStr(),
              schPath: '',
              title: `Safety Guard Declined Prompt`,
              mode: agentMode,
              status: 'warn',
              steps: [`Prompt: "${prompt}"`],
              safetyDeclined: {
                reason: ev.reason,
                detectedHazard: ev.detectedHazard,
                safeAlternative: ev.safeAlternative,
              },
            },
          ]);
        } else if (ev.type === 'result') {
          setPendingArchitecture(null);
          setLastFailedAction(null);
          setViewMode('schematic');
          upsertTabFromPayload(ev, {
            focus: true,
            syncNote: `Generated ${nowTimeStr()}`,
            kicadOutOfSync: false,
          });
          appendLog(
            ev.validation.errorCount === 0 ? 'ok' : 'err',
            'gemini',
            `Generated ${ev.project.name}.kicad_sch in ${(ev.telemetry.totalMs / 1000).toFixed(1)}s — ${ev.validation.errorCount} errors, ${ev.validation.warningCount} warnings (${ev.telemetry.repairAttempts} repairs)`,
          );
          setActivity((prev) => [
            ...prev,
            {
              id: `gen-${Date.now()}`,
              timestamp: nowTimeStr(),
              schPath: ev.project.schPath,
              title: ev.blueprint.title,
              mode: agentMode,
              status: ev.validation.errorCount === 0 ? 'ok' : 'warn',
              modelUsed: ev.telemetry.model,
              fallbackUsed: Boolean(ev.telemetry.fallbackUsed),
              reply:
                ev.blueprint.summary ||
                `Built ${ev.blueprint.parts.length} parts with ${ev.validation.errorCount} ERC error(s).`,
              eeAudit: ev.eeAudit
                ? { ...ev.eeAudit, refined: Boolean(ev.telemetry.eeRefined) }
                : undefined,
              steps: [
                ...collectedSteps,
                `Model: ${ev.telemetry.model} · ${(ev.telemetry.totalMs / 1000).toFixed(1)}s · ${ev.telemetry.toolCallsCount} symbol lookups · ${ev.telemetry.repairAttempts} repair(s)`,
                `Validation: ${ev.validation.errorCount} errors (${ev.validation.kicadErcErrorCount} ERC, ${ev.validation.makerSafetyErrorCount} Maker Safety, ${ev.validation.persistentErrorCount} synthesis), ${ev.validation.warningCount} warnings`,
              ],
              parts: ev.blueprint.parts.map((p) => ({
                ref: p.ref,
                value: p.value,
                libId: p.libId,
                why: p.why,
              })),
            },
          ]);
          if (ev.validation.errorCount > 0) {
            setBottomTab('problems');
            setBottomOpen(true);
          }
          void refreshProjects();
        } else if (ev.type === 'error') {
          setError(ev.message);
          setLastFailedAction(retryAction);
          appendLog('err', 'gemini', ev.message);
          setActivity((prev) => [
            ...prev,
            {
              id: `gen-err-${Date.now()}`,
              timestamp: nowTimeStr(),
              schPath: '',
              title: `Generation Failed`,
              mode: agentMode,
              status: 'err',
              reply: ev.message,
              retryAction,
              steps: [`Prompt: "${prompt}"`],
            },
          ]);
        }
      },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        appendLog('info', 'gemini', 'Generation cancelled by user.');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setLastFailedAction(retryAction);
        appendLog('err', 'gemini', msg);
        setActivity((prev) => [
          ...prev,
          {
            id: `gen-catch-${Date.now()}`,
            timestamp: nowTimeStr(),
            schPath: '',
            title: `Generation Interrupted`,
            mode: agentMode,
            status: 'err',
            reply: msg,
            retryAction,
            steps: [`Prompt: "${prompt}"`],
          },
        ]);
      }
    } finally {
      if (aiAbortRef.current === controller) aiAbortRef.current = null;
      setActiveAiRun(null);
      setBusy(false);
    }
  };

  const activeTab = tabs.find((t) => t.schPath === activePath) ?? null;

  const handleSendAssistantPrompt = async (
    prompt: string,
    overrideMode?: AgentMode,
    overrideTarget?: { schPath: string; sha256: string; name: string },
    image?: InlineImageAttachment,
  ) => {
    const target = overrideTarget ?? activeTab;
    if (!target) return;
    const effectiveMode = overrideMode ?? agentMode;
    const retryAction: RetryableAiAction = {
      kind: 'assistant',
      schPath: target.schPath,
      prompt,
      mode: effectiveMode,
      image,
    };

    setBusy(true);
    setError(null);
    setLastFailedAction(null);
    setRightOpen(true);
    setActiveAiRun({
      kind: 'assistant',
      schPath: target.schPath,
      mode: effectiveMode,
      prompt,
      startedAtMs: Date.now(),
      stages: [],
      repairs: [],
    });
    appendLog('info', 'assistant', `[${effectiveMode.toUpperCase()}] ${target.name}: "${prompt}"`);

    const collectedSteps: string[] = [];

    const controller = new AbortController();
    aiAbortRef.current = controller;

    try {
      await streamAssistantTurn(
        {
          schPath: target.schPath,
          prompt,
          mode: effectiveMode,
          expectedSha256: target.sha256,
          model: selectedModel || undefined,
          effort: selectedEffort,
          image,
          customRules: serializeCustomRules(customRules),
        },
        (ev) => {
          if (ev.type === 'run_started') {
            activeRunIdRef.current = ev.runId;
            setActiveAiRun((prev) => (prev ? { ...prev, runId: ev.runId } : null));
          } else if (ev.type === 'stage_start') {
            setActiveAiRun((prev) =>
              prev
                ? {
                    ...prev,
                    stages: [
                      ...prev.stages,
                      { stage: ev.stage, status: 'running', detail: ev.detail },
                    ],
                  }
                : null,
            );
            appendLog('info', 'assistant', `[${ev.stage}] ${ev.detail}`);
          } else if (ev.type === 'stage_complete') {
            collectedSteps.push(`${ev.stage} (${ev.durationMs}ms): ${ev.detail}`);
            setActiveAiRun((prev) => {
              if (!prev) return null;
              const nextStages = [...prev.stages];
              const idx = [...nextStages].reverse().findIndex((s) => s.stage === ev.stage);
              if (idx !== -1) {
                const realIdx = nextStages.length - 1 - idx;
                nextStages[realIdx] = {
                  stage: ev.stage,
                  status: 'done',
                  detail: ev.detail,
                  durationMs: ev.durationMs,
                };
              } else {
                nextStages.push({
                  stage: ev.stage,
                  status: 'done',
                  detail: ev.detail,
                  durationMs: ev.durationMs,
                });
              }
              return { ...prev, stages: nextStages };
            });
            appendLog('ok', 'assistant', `[${ev.stage}] ${ev.detail} (${ev.durationMs}ms)`);
          } else if (ev.type === 'repair_attempt') {
            collectedSteps.push(
              `Repair ${ev.attempt}/${ev.maxAttempts} (${ev.errorCount} err): ${ev.summary}`,
            );
            setActiveAiRun((prev) =>
              prev
                ? {
                    ...prev,
                    repairs: [
                      ...prev.repairs,
                      {
                        attempt: ev.attempt,
                        maxAttempts: ev.maxAttempts,
                        errorCount: ev.errorCount,
                        summary: ev.summary,
                      },
                    ],
                  }
                : null,
            );
            appendLog(
              'info',
              'repair',
              `Assistant repair ${ev.attempt}/${ev.maxAttempts}: ${ev.summary}`,
            );
          } else if (ev.type === 'safety_declined') {
            appendLog('err', 'safety', `Declined: ${ev.reason}`);
            setActivity((prev) => [
              ...prev,
              {
                id: `asst-safety-${Date.now()}`,
                timestamp: nowTimeStr(),
                schPath: target.schPath,
                title: 'Safety Guard Declined Request',
                mode: effectiveMode,
                status: 'warn',
                steps: [`Prompt: "${prompt}"`],
                safetyDeclined: {
                  reason: ev.reason,
                  detectedHazard: ev.detectedHazard,
                  safeAlternative: ev.safeAlternative,
                },
              },
            ]);
          } else if (ev.type === 'assistant_answer') {
            setLastFailedAction(null);
            if (voiceSettings.autoSpeak && ev.reply) voice.speak(ev.reply);
            appendLog(
              'ok',
              'assistant',
              ev.inScope
                ? `Answered in ${(ev.telemetry.totalMs / 1000).toFixed(1)}s (${ev.telemetry.model})`
                : `Declined off-topic request (strict open-schematic scope)`,
            );
            setActivity((prev) => [
              ...prev,
              {
                id: `asst-ans-${Date.now()}`,
                timestamp: nowTimeStr(),
                schPath: target.schPath,
                title: ev.inScope
                  ? prompt.slice(0, 56)
                  : `Out of Scope (${target.name}.kicad_sch)`,
                mode: effectiveMode,
                status: ev.inScope ? 'ok' : 'warn',
                modelUsed: ev.telemetry.model,
                fallbackUsed: Boolean(ev.telemetry.fallbackUsed),
                reply: ev.reply,
                steps: [
                  ...collectedSteps,
                  `Read-only (${ev.telemetry.model} · ${(ev.telemetry.totalMs / 1000).toFixed(1)}s) — zero files modified`,
                ],
              },
            ]);
          } else if (ev.type === 'assistant_proposal') {
            setLastFailedAction(null);
            if (voiceSettings.autoSpeak && ev.proposal.reply) voice.speak(ev.proposal.reply);
            setDiffViewMode('after');
            setPendingProposals((prev) => ({
              ...prev,
              [target.schPath]: {
                id: ev.proposal.id,
                schPath: ev.proposal.schPath,
                baseSha256: ev.proposal.baseSha256,
                originalPrompt: prompt,
                summary: ev.proposal.summary,
                reply: ev.proposal.reply,
                changes: ev.proposal.changes,
                beforeErrorCount: ev.proposal.beforeErrorCount,
                afterErrorCount: ev.proposal.afterErrorCount,
                beforeWarningCount: ev.proposal.beforeWarningCount,
                afterWarningCount: ev.proposal.afterWarningCount,
                afterSvg: ev.proposal.afterSvg,
                staleConflict: null,
              },
            }));
            appendLog(
              'ok',
              'assistant',
              `Review proposal ${ev.proposal.id} ready (${ev.proposal.beforeErrorCount} -> ${ev.proposal.afterErrorCount} err · Before/After SVG preview loaded)`,
            );
          } else if (ev.type === 'assistant_applied') {
            setLastFailedAction(null);
            if (voiceSettings.autoSpeak && ev.reply) voice.speak(ev.reply);
            setPendingProposals((prev) => {
              const next = { ...prev };
              delete next[target.schPath];
              return next;
            });
            upsertTabFromPayload(ev, {
              focus: true,
              syncNote: `AI Edited ${nowTimeStr()}`,
              kicadOutOfSync: ev.kicadOutOfSync,
            });
            appendLog(
              ev.afterErrorCount === 0 ? 'ok' : 'err',
              'assistant',
              `Applied: ${ev.summary} (ERC ${ev.beforeErrorCount} -> ${ev.afterErrorCount} err · snap ${ev.snapshot.id})`,
            );
            setActivity((prev) => [
              ...prev,
              {
                id: `asst-app-${Date.now()}`,
                timestamp: nowTimeStr(),
                schPath: target.schPath,
                title: ev.summary,
                mode: 'auto',
                status: ev.afterErrorCount === 0 ? 'ok' : 'warn',
                modelUsed: ev.telemetry.model,
                fallbackUsed: Boolean(ev.telemetry.fallbackUsed),
                reply: ev.reply,
                steps: [
                  ...ev.changes,
                  `ERC & Maker Safety: ${ev.beforeErrorCount} -> ${ev.afterErrorCount} errors (${ev.telemetry.repairAttempts} repair(s) · ${(ev.telemetry.totalMs / 1000).toFixed(1)}s)`,
                  ...(ev.kicadOutOfSync
                    ? ['Desktop KiCad stayed untouched in background — click "Reload in KiCad" when ready']
                    : []),
                ],
                undoSnapshotId: ev.snapshot.id,
              },
            ]);
            if (ev.afterErrorCount > 0) {
              setBottomTab('problems');
              setBottomOpen(true);
            }
            void refreshProjects();
          } else if (ev.type === 'conflict') {
            setError(ev.message);
            setLastFailedAction(retryAction);
            appendLog('err', 'guard', `[${ev.code}] ${ev.message}`);
            setActivity((prev) => [
              ...prev,
              {
                id: `asst-conf-${Date.now()}`,
                timestamp: nowTimeStr(),
                schPath: target.schPath,
                title:
                  ev.code === 'LOCK_CONFLICT'
                    ? 'Blocked by Locked Component'
                    : 'Blocked by Newer KiCad Save (R13)',
                mode: effectiveMode,
                status: 'err',
                reply: ev.message,
                retryAction,
                steps: [ev.code],
              },
            ]);
          } else if (ev.type === 'error') {
            setError(ev.message);
            setLastFailedAction(retryAction);
            appendLog('err', 'assistant', ev.message);
            setActivity((prev) => [
              ...prev,
              {
                id: `asst-err-${Date.now()}`,
                timestamp: nowTimeStr(),
                schPath: target.schPath,
                title: 'Assistant Error',
                mode: effectiveMode,
                status: 'err',
                reply: ev.message,
                retryAction,
                steps: [`Prompt: "${prompt}"`],
              },
            ]);
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        appendLog('info', 'assistant', 'Assistant request cancelled by user.');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setLastFailedAction(retryAction);
        appendLog('err', 'assistant', msg);
        setActivity((prev) => [
          ...prev,
          {
            id: `asst-catch-${Date.now()}`,
            timestamp: nowTimeStr(),
            schPath: target.schPath,
            title: 'Assistant Interrupted',
            mode: effectiveMode,
            status: 'err',
            reply: msg,
            retryAction,
            steps: [`Prompt: "${prompt}"`],
          },
        ]);
      }
    } finally {
      if (aiAbortRef.current === controller) aiAbortRef.current = null;
      setActiveAiRun(null);
      setBusy(false);
    }
  };

  const handleRetryAction = (action: RetryableAiAction) => {
    setError(null);
    setLastFailedAction(null);
    if (action.kind === 'generate') {
      void handleGenerateFromPrompt(action.payload);
      return;
    }
    const tab = tabs.find((t) => t.schPath === action.schPath) ?? activeTab;
    if (!tab) return;
    void handleSendAssistantPrompt(
      action.prompt,
      action.mode,
      { schPath: tab.schPath, sha256: tab.sha256, name: tab.name },
      action.image,
    );
  };

  const handleSaveProjectNotes = async (schPath: string, notes: string) => {
    try {
      const res = await fetch('/api/projects/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath, notes }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        notes?: string;
        notesUpdatedAt?: string | null;
        error?: string;
      };
      if (!res.ok) {
        const msg = data.error ?? `Failed to save project notes (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'notes', msg);
        return;
      }
      setProjects((prev) =>
        prev.map((p) =>
          p.schPath === schPath
            ? { ...p, notes: data.notes ?? '', notesUpdatedAt: data.notesUpdatedAt ?? undefined }
            : p,
        ),
      );
      setTabs((prev) =>
        prev.map((t) =>
          t.schPath === schPath
            ? { ...t, notes: data.notes ?? '', notesUpdatedAt: data.notesUpdatedAt ?? null }
            : t,
        ),
      );
      appendLog('ok', 'notes', `Saved notes for ${schPath.split(/[\\/]/).pop()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'notes', msg);
    }
  };

  const handleSuggestNextStepsFromNotes = async (schPath: string, notes: string) => {
    await handleSaveProjectNotes(schPath, notes);
    let tab = tabs.find((t) => t.schPath === schPath);
    if (!tab) {
      const res = await fetch('/api/projects/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath }),
      });
      if (!res.ok) return;
      const data = await res.json();
      upsertTabFromPayload(data, { focus: true });
      tab = {
        ...data.project,
        erc: data.erc,
        validation: data.validation,
        svg: data.svg,
        bom: data.bom,
        zoomPct: 100,
        activeSheetIdx: 0,
        lastSyncNote: null,
        kicadOutOfSync: false,
      };
    } else {
      setActivePath(schPath);
    }
    if (!tab) return;
    setAgentMode('ask');
    setRightOpen(true);
    void handleSendAssistantPrompt(
      'Review my project notes and current project status (schematic components, ERC findings, PCB layout status, and breadboard guide). Concisely summarize what is done vs pending, and propose the best concrete next steps (e.g., adding components, fixing ERC, generating PCB layout, or breadboard wiring).',
      'ask',
      { schPath: tab.schPath, sha256: tab.sha256, name: tab.name },
    );
  };

  const handleOpenPcbInIde = async (pcbPath: string, companionSchPath?: string) => {
    setActivePcbPath(pcbPath);
    if (companionSchPath) {
      const existing = tabs.find((t) => t.schPath === companionSchPath);
      if (existing) {
        setActivePath(companionSchPath);
      } else {
        await openSchematic(companionSchPath, { focus: true });
      }
    }
    setViewMode('pcb');
  };

  const handleCopyDebugReport = async (): Promise<boolean> => {
    try {
      const params = new URLSearchParams();
      if (activeTab?.schPath) params.set('schPath', activeTab.schPath);
      if (activeRunIdRef.current) params.set('runId', activeRunIdRef.current);
      const res = await fetch(`/api/debug/report?${params.toString()}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { markdown?: string; error?: string };
      if (!res.ok || !data.markdown) {
        throw new Error(data.error ?? `Failed to build debug report (HTTP ${res.status})`);
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(data.markdown);
      } else {
        const ta = document.createElement('textarea');
        ta.value = data.markdown;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      appendLog('ok', 'debug', `Copied Markdown diagnostic report to clipboard (${data.markdown.length} chars).`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog('err', 'debug', `Copy debug report failed: ${msg}`);
      return false;
    }
  };

  const handleDebugWithAi = async (errorMessage?: string, failedPrompt?: string) => {
    setBusy(true);
    setRightOpen(true);
    appendLog('info', 'debug', 'Running AI diagnostic report over recent logs & KiCad netlist…');
    try {
      const res = await fetch('/api/debug/ai-diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schPath: activeTab?.schPath,
          runId: activeRunIdRef.current ?? undefined,
          errorMessage: errorMessage ?? error ?? undefined,
          prompt: failedPrompt,
          model: selectedModel || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        diagnosis?: AgentActivityItem['debugDiagnosis'];
        modelUsed?: string;
        error?: string;
      };
      if (!res.ok || !data.diagnosis) {
        throw new Error(data.error ?? `AI debug report failed (HTTP ${res.status})`);
      }
      setActivity((prev) => [
        ...prev,
        {
          id: `dbg-ai-${Date.now()}`,
          timestamp: nowTimeStr(),
          schPath: activeTab?.schPath ?? '',
          title: 'AI Diagnostic Report',
          mode: agentMode,
          status: 'ok',
          modelUsed: data.modelUsed,
          reply: data.diagnosis!.rootCause,
          debugDiagnosis: data.diagnosis,
          steps: data.diagnosis!.technicalEvidence,
        },
      ]);
      appendLog('ok', 'debug', `AI diagnosis ready (${data.diagnosis.category} via ${data.modelUsed}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'debug', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleApplyProposal = async (proposal: PendingReviewProposal) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/assistant/apply-proposal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId: proposal.id }),
      });
      const data = await res.json();
      if (res.status === 409 && data.code === 'CONCURRENCY_CONFLICT') {
        // R13: File was modified on disk (e.g. Cmd+S in KiCad) while proposal was open!
        const msg =
          data.error ??
          'Schematic changed on disk since this preview was generated. Reload latest and re-run to avoid overwriting manual edits.';
        appendLog('err', 'R13-guard', msg);
        setPendingProposals((prev) => ({
          ...prev,
          [proposal.schPath]: { ...proposal, staleConflict: msg },
        }));
        return;
      }
      if (!res.ok) {
        const msg = data.error ?? `Failed to apply proposal (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'assistant', msg);
        return;
      }

      setPendingProposals((prev) => {
        const next = { ...prev };
        delete next[proposal.schPath];
        return next;
      });
      setDiffViewMode('after');
      const kicadOutOfSync = Boolean(data.kicadOutOfSync);
      upsertTabFromPayload(data, {
        focus: true,
        syncNote: `Applied ${nowTimeStr()}`,
        kicadOutOfSync,
      });
      appendLog(
        'ok',
        'assistant',
        `Applied reviewed proposal: ${proposal.summary} (snap ${data.snapshot?.id})`,
      );
      setActivity((prev) => [
        ...prev,
        {
          id: `prop-applied-${Date.now()}`,
          timestamp: nowTimeStr(),
          schPath: proposal.schPath,
          title: `Applied: ${proposal.summary}`,
          mode: 'review',
          status: data.validation.errorCount === 0 ? 'ok' : 'warn',
          reply: proposal.reply,
          steps: [
            ...proposal.changes,
            `Verified via real kicad-cli ERC: ${data.validation.errorCount} errors, ${data.validation.warningCount} warnings`,
            ...(kicadOutOfSync
              ? ['Desktop KiCad stayed untouched in background — click "Reload in KiCad" when ready']
              : []),
          ],
          undoSnapshotId: data.snapshot?.id,
        },
      ]);
      void refreshProjects();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'assistant', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardProposal = async (proposal: PendingReviewProposal) => {
    setPendingProposals((prev) => {
      const next = { ...prev };
      delete next[proposal.schPath];
      return next;
    });
    await fetch('/api/assistant/discard-proposal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId: proposal.id }),
    }).catch(() => {});
    appendLog('info', 'assistant', `Discarded review proposal (${proposal.summary})`);
  };

  const handleReloadAndRerunProposal = async (proposal: PendingReviewProposal) => {
    await handleDiscardProposal(proposal);
    setBusy(true);
    try {
      const res = await fetch('/api/projects/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: proposal.schPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Failed to reload latest schematic');
        return;
      }
      upsertTabFromPayload(data, { focus: true, syncNote: `Reloaded ${nowTimeStr()}` });
      await handleSendAssistantPrompt(proposal.originalPrompt, 'review', {
        schPath: data.project.schPath,
        sha256: data.project.sha256,
        name: data.project.name,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFixErrorsWithAi = () => {
    if (!activeTab) return;
    void handleSendAssistantPrompt(
      'Fix all current KiCad ERC and Maker Safety errors on this schematic while preserving existing working circuitry.',
      agentMode === 'ask' ? 'review' : agentMode,
    );
  };

  const handleAddSchematicToProject = async (projectDir: string, name: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/projects/schematics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectDir, name }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? `Failed to add schematic (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'project', msg);
        return;
      }
      upsertTabFromPayload(data, { focus: true, syncNote: 'Created' });
      appendLog('ok', 'project', `Added schematic ${data.project.name}.kicad_sch`);
      void refreshProjects();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'project', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleAddPcbToProject = async (projectDir: string, name: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/projects/pcbs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectDir, name }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? `Failed to add PCB (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'project', msg);
        return;
      }
      appendLog('ok', 'project', `Created PCB file ${data.name}.kicad_pcb`);
      void refreshProjects();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'project', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenInPcbnew = async (overridePcbPath?: string) => {
    if (!overridePcbPath && !activeTab) return;
    setError(null);
    try {
      const res = await fetch('/api/kicad/open-pcb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          overridePcbPath ? { pcbPath: overridePcbPath } : { schPath: activeTab!.schPath },
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? `Failed to launch KiCad PCB Editor (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'kicad-pcb', msg);
        return;
      }
      appendLog(
        'ok',
        'kicad-pcb',
        data.createdNewPcb
          ? `Created & opened ${data.pcbPath} in KiCad PCB Editor`
          : `Opened ${data.pcbPath} in KiCad PCB Editor`,
      );
      void refreshProjects();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'kicad-pcb', msg);
    }
  };

  const handleToggleLockRef = async (ref: string) => {
    if (!activeTab) return;
    const isLocked = activeTab.lockedRefs.includes(ref);
    const nextLocks = isLocked
      ? activeTab.lockedRefs.filter((r) => r !== ref)
      : [...activeTab.lockedRefs, ref];
    try {
      const res = await fetch('/api/projects/locks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: activeTab.schPath, lockedRefs: nextLocks }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { lockedRefs: string[] };
      setTabs((prev) =>
        prev.map((t) =>
          t.schPath === activeTab.schPath ? { ...t, lockedRefs: data.lockedRefs } : t,
        ),
      );
      appendLog('info', 'locks', `${isLocked ? 'Unlocked' : 'Locked'} ${ref} in ${activeTab.name}`);
    } catch {
      // Ignore transient lock update failure
    }
  };

  const handleRestoreSnapshot = async (snapshotId: string) => {
    if (!activeTab) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/projects/restore-snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: activeTab.schPath, snapshotId }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? `Restore failed (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'snapshot', msg);
        return;
      }
      const kicadOutOfSync = Boolean(data.kicadOutOfSync);
      upsertTabFromPayload(data, {
        focus: true,
        syncNote: `Restored ${nowTimeStr()}`,
        kicadOutOfSync,
      });
      if (kicadOutOfSync) {
        appendLog(
          'info',
          'kicad-sync',
          `Snapshot restored on disk — click "Reload in KiCad" when ready to refresh KiCad.`,
        );
      }
      appendLog('ok', 'snapshot', `Restored snapshot ${snapshotId} on ${activeTab.name}.kicad_sch`);
      setActivity((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          timestamp: nowTimeStr(),
          schPath: activeTab.schPath,
          title: `Restored snapshot ${snapshotId}`,
          mode: agentMode,
          status: 'ok',
          steps: [
            'Reverted .kicad_sch cleanly and re-ran real kicad-cli ERC & SVG preview',
            ...(kicadOutOfSync
              ? ['Desktop KiCad stayed untouched in background — click "Reload in KiCad" when ready']
              : []),
          ],
        },
      ]);
      void refreshProjects();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'snapshot', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenInKicad = async () => {
    if (!activeTab) return;
    setError(null);
    try {
      const res = await fetch('/api/kicad/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: activeTab.schPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error ?? `Failed to launch KiCad (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'kicad', msg);
        return;
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.schPath === activeTab.schPath ? { ...t, kicadOutOfSync: false } : t,
        ),
      );
      appendLog(
        'ok',
        'kicad',
        data.restartedExisting
          ? `Reloaded ${activeTab.name}.kicad_sch in KiCad Schematic Editor`
          : `Opened ${activeTab.name}.kicad_sch directly in KiCad Schematic Editor`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'kicad', msg);
    }
  };

  const handleExportPdf = async () => {
    if (!activeTab) return;
    try {
      const res = await fetch('/api/kicad/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: activeTab.schPath }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const msg = errData.error ?? `PDF export failed (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'export', msg);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeTab.name}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      appendLog('ok', 'export', `Exported ${activeTab.name}.pdf (${Math.round(blob.size / 1024)} KB)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'export', msg);
    }
  };

  const handleDownloadBomCsv = () => {
    if (!activeTab) return;
    const blob = new Blob([activeTab.bom.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTab.name}-bom.csv`;
    a.click();
    URL.revokeObjectURL(url);
    appendLog('ok', 'export', `Exported ${activeTab.name}-bom.csv`);
  };

  const latestUndoSnap = activeTab
    ? [...activeTab.snapshots].reverse().find((s) => s.sha256 !== activeTab.sha256) ?? null
    : null;

  const totalErrors = activeTab?.validation.errorCount ?? 0;
  const totalWarnings = activeTab?.validation.warningCount ?? 0;

  return (
    <div className="ide-root">
      {/* Top IDE Command Bar */}
      <header className="ide-topbar">
        <div className="ide-topbar-group">
          <div className="brand-chip">
            <div className="brand-mark" aria-hidden="true">
              LW
            </div>
            <span className="brand-name">LabWare IDE</span>
          </div>

          {activeTab ? (
            <>
              <span className="mono" style={{ fontWeight: 600 }}>
                {activeTab.name}.kicad_sch
              </span>
              <span className="badge badge-muted">sha {activeTab.sha256.slice(0, 8)}</span>
              {activeTab.kicadOutOfSync ? (
                <span className="badge badge-warn">KiCad out of sync</span>
              ) : activeTab.lockedByKicad ? (
                <span className="badge badge-info">KiCad open (.lck)</span>
              ) : null}
            </>
          ) : (
            <span className="muted">KiCad Companion Workspace</span>
          )}
        </div>

        <div className="ide-topbar-group">
          {activeTab && latestUndoSnap && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              title={`Restore previous snapshot (${latestUndoSnap.summary})`}
              onClick={() => void handleRestoreSnapshot(latestUndoSnap.id)}
            >
              <RotateCcw size={13} aria-hidden="true" /> Undo
            </button>
          )}
          {activeTab && (
            <>
              <button type="button" className="btn" onClick={() => void handleExportPdf()}>
                <Download size={13} aria-hidden="true" /> PDF
              </button>
              <button
                type="button"
                className="btn btn-primary"
                title={
                  activeTab.kicadOutOfSync
                    ? 'Reload desktop KiCad Schematic Editor with the latest saved schematic'
                    : 'Open this schematic directly in desktop KiCad Schematic Editor'
                }
                onClick={() => void handleOpenInKicad()}
              >
                <ExternalLink size={13} aria-hidden="true" />{' '}
                {activeTab.kicadOutOfSync ? 'Reload in KiCad' : 'Open in KiCad'}
              </button>
            </>
          )}

          {/* Antigravity-style Layout Toggles */}
          <div className="btn-row" style={{ gap: 4, marginInlineStart: 4 }}>
            <button
              type="button"
              className={`btn btn-icon ${leftOpen ? 'btn-icon-active' : ''}`}
              title="Toggle Left Explorer (Cmd/Ctrl+B)"
              aria-label="Toggle Left Explorer"
              onClick={() => setLeftOpen((v) => !v)}
            >
              <PanelLeft size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`btn btn-icon ${bottomOpen ? 'btn-icon-active' : ''}`}
              title="Toggle Bottom Panel — Problems / KiCad Output / BOM (Cmd/Ctrl+`)"
              aria-label="Toggle Bottom Panel"
              onClick={() => setBottomOpen((v) => !v)}
            >
              <PanelBottom size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`btn btn-icon ${rightOpen ? 'btn-icon-active' : ''}`}
              title="Toggle AI Agent Panel"
              aria-label="Toggle AI Agent Panel"
              onClick={() => setRightOpen((v) => !v)}
            >
              <PanelRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Pane Antigravity IDE Body */}
      <div className="ide-body">
        {/* Far-Left Activity Bar */}
        <nav className="ide-activity-bar" aria-label="IDE Activity Bar">
          <div className="activity-group">
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'explorer' ? 'activity-btn-active' : ''
              }`}
              title="Explorer — Projects & Active Components"
              onClick={() => {
                if (leftOpen && activityView === 'explorer') setLeftOpen(false);
                else {
                  setActivityView('explorer');
                  setLeftOpen(true);
                }
              }}
            >
              <FolderOpen size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'symbols' ? 'activity-btn-active' : ''
              }`}
              title="Real KiCad & Maker Symbol Catalog"
              onClick={() => {
                if (leftOpen && activityView === 'symbols') setLeftOpen(false);
                else {
                  setActivityView('symbols');
                  setLeftOpen(true);
                }
              }}
            >
              <BookOpen size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'history' ? 'activity-btn-active' : ''
              }`}
              title="Snapshot History & Undo"
              onClick={() => {
                if (leftOpen && activityView === 'history') setLeftOpen(false);
                else {
                  setActivityView('history');
                  setLeftOpen(true);
                }
              }}
            >
              <History size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'learn' ? 'activity-btn-active' : ''
              }`}
              title="Beginner's Step-by-Step Schematic Guide"
              onClick={() => {
                if (leftOpen && activityView === 'learn') setLeftOpen(false);
                else {
                  setActivityView('learn');
                  setLeftOpen(true);
                }
              }}
            >
              <GraduationCap size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'notes' ? 'activity-btn-active' : ''
              }`}
              title="Project Notes & Ideas (Shared with LabWare AI)"
              aria-label="Project Notes"
              onClick={() => {
                if (leftOpen && activityView === 'notes') setLeftOpen(false);
                else {
                  setActivityView('notes');
                  setLeftOpen(true);
                }
              }}
            >
              <PenLine size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="activity-group">
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'settings' ? 'activity-btn-active' : ''
              }`}
              title="Settings — API Keys, Voice Control & Advanced Schematic Rules"
              onClick={() => {
                if (leftOpen && activityView === 'settings') setLeftOpen(false);
                else {
                  setActivityView('settings');
                  setLeftOpen(true);
                }
              }}
            >
              <Settings size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`activity-btn ${
                leftOpen && activityView === 'status' ? 'activity-btn-active' : ''
              }`}
              title="Environment Readiness & Build Gates"
              onClick={() => {
                if (leftOpen && activityView === 'status') setLeftOpen(false);
                else {
                  setActivityView('status');
                  setLeftOpen(true);
                }
              }}
            >
              <Cpu size={18} aria-hidden="true" />
            </button>
          </div>
        </nav>

        {/* Left Collapsible Sidebar */}
        {leftOpen && (
          <LeftSidebar
            view={activityView}
            workspaceDir={workspaceDir}
            projects={projects}
            demos={demos}
            activeTab={activeTab}
            openSchPaths={tabs.map((t) => t.schPath)}
            health={health}
            busy={busy}
            customRules={customRules}
            voiceSettings={voiceSettings}
            sttSupported={voice.sttSupported}
            ttsSupported={voice.ttsSupported}
            onUpdateCustomRules={handleUpdateCustomRules}
            onUpdateVoiceSettings={handleUpdateVoiceSettings}
            onTestSpeak={() =>
              voice.speak('LabWare voice assistant is ready to help with your KiCad schematics.')
            }
            onRefreshProjects={() => void refreshProjects()}
            onRefreshHealth={() => void refreshHealth(true)}
            onCreateProject={(name) => void handleCreateProject(name)}
            onAddSchematicToProject={(dir, name) => void handleAddSchematicToProject(dir, name)}
            onAddPcbToProject={(dir, name) => void handleAddPcbToProject(dir, name)}
            onOpenPcbFile={(pcbPath, schPath) => void handleOpenPcbInIde(pcbPath, schPath)}
            onOpenSchematic={(schPath) => {
              setActivePcbPath(null);
              void openSchematic(schPath);
            }}
            onSaveProjectNotes={handleSaveProjectNotes}
            onSuggestNextStepsFromNotes={(schPath, notes) =>
              void handleSuggestNextStepsFromNotes(schPath, notes)
            }
            onToggleLockRef={(ref) => void handleToggleLockRef(ref)}
            onAskAboutComponent={(ref, value) => {
              setAgentMode('ask');
              setRightOpen(true);
              void handleSendAssistantPrompt(
                `Explain the role, pin connections, and sizing/ratings of ${ref} (${value}) in this schematic.`,
                'ask',
              );
            }}
            onTryBeginnerPrompt={(samplePrompt) => {
              setActivePath(null);
              void handleGenerateFromPrompt({ prompt: samplePrompt });
            }}
            onRestoreSnapshot={(snapId) => void handleRestoreSnapshot(snapId)}
          />
        )}

        {/* Center Multi-Tab Schematic Canvas + Toggleable Bottom Drawer */}
        <main className="ide-center">
          <CenterCanvas
            tabs={tabs}
            activePath={activePath}
            viewMode={viewMode}
            activePcbPath={activePcbPath}
            selectedModel={selectedModel}
            selectedEffort={selectedEffort}
            projects={projects}
            demos={demos}
            busy={busy}
            error={error}
            lastFailedAction={lastFailedAction}
            geminiConfigured={Boolean(health?.gemini.configured)}
            activeAiRun={activeAiRun}
            pendingArchitecture={pendingArchitecture}
            pendingProposal={activeTab ? (pendingProposals[activeTab.schPath] ?? null) : null}
            diffViewMode={diffViewMode}
            onViewModeChange={(nextMode) => {
              if (nextMode !== 'pcb') setActivePcbPath(null);
              setViewMode(nextMode);
            }}
            onRetryAction={handleRetryAction}
            onCopyDebugReport={handleCopyDebugReport}
            onDebugWithAi={(errMsg, failedPrompt) => void handleDebugWithAi(errMsg, failedPrompt)}
            onCancelAiRun={handleCancelAiRun}
            onClearError={() => setError(null)}
            onDiffViewModeChange={setDiffViewMode}
            onApproveArchitecture={(plan, tweaks) => {
              setPendingArchitecture(null);
              void handleGenerateFromPrompt({
                prompt: plan.prompt,
                bomText: plan.bomText,
                specUrl: plan.specUrl,
                image: plan.image,
                architecturePlanId: plan.planId,
                approvedArchitecture: plan.architecture,
                userTweaks: tweaks,
              });
            }}
            onDiscardArchitecture={() => setPendingArchitecture(null)}
            onApplyProposal={(prop) => void handleApplyProposal(prop)}
            onDiscardProposal={(prop) => void handleDiscardProposal(prop)}
            onReloadAndRerunProposal={(prop) => void handleReloadAndRerunProposal(prop)}
            onSelectTab={(schPath) => setActivePath(schPath)}
            onCloseTab={handleCloseTab}
            onOpenNewProjectPrompt={() => setActivePath(null)}
            onCreateProject={(name) => void handleCreateProject(name)}
            onOpenSchematic={(schPath) => void openSchematic(schPath)}
            onGenerateFromPrompt={(payload) => void handleGenerateFromPrompt(payload)}
            onZoomChange={(schPath, nextZoom) =>
              setTabs((prev) =>
                prev.map((t) => (t.schPath === schPath ? { ...t, zoomPct: nextZoom } : t)),
              )
            }
            onSheetChange={(schPath, idx) =>
              setTabs((prev) =>
                prev.map((t) => (t.schPath === schPath ? { ...t, activeSheetIdx: idx } : t)),
              )
            }
            onRefreshTab={(schPath) => void openSchematic(schPath)}
            onOpenInPcbnew={() => void handleOpenInPcbnew()}
          />

          {bottomOpen && (
            <BottomPanel
              activePanelTab={bottomTab}
              activeSchematic={activeTab}
              workspaceDir={workspaceDir}
              logs={logs}
              busy={busy}
              onSelectPanelTab={setBottomTab}
              onClearLogs={() => setLogs([])}
              onCopyDebugReport={handleCopyDebugReport}
              onDebugWithAi={() => void handleDebugWithAi()}
              onDownloadBomCsv={handleDownloadBomCsv}
              onFixErrorsWithAi={handleFixErrorsWithAi}
              onAskAboutFinding={(promptText) => {
                setAgentMode('ask');
                setRightOpen(true);
                void handleSendAssistantPrompt(promptText, 'ask');
              }}
              onOpenInPcbnew={() => void handleOpenInPcbnew()}
              onClose={() => setBottomOpen(false)}
            />
          )}
        </main>

        {/* Right Docked Antigravity AI Agent Panel */}
        {rightOpen && (
          <AgentPanel
            mode={agentMode}
            activeTab={activeTab}
            health={health}
            modelCatalog={modelCatalog}
            selectedModel={selectedModel}
            selectedEffort={selectedEffort}
            activity={activity}
            activeAiRun={activeAiRun}
            pendingProposal={activeTab ? (pendingProposals[activeTab.schPath] ?? null) : null}
            busy={busy}
            error={error}
            lastFailedAction={lastFailedAction}
            onRetryAction={handleRetryAction}
            onCopyDebugReport={handleCopyDebugReport}
            onDebugWithAi={(errMsg, failedPrompt) => void handleDebugWithAi(errMsg, failedPrompt)}
            onModeChange={setAgentMode}
            onModelChange={handleModelChange}
            onEffortChange={handleEffortChange}
            onGenerateFromPrompt={(payload) => void handleGenerateFromPrompt(payload)}
            onSendAssistantPrompt={(prompt, overrideMode, image) =>
              void handleSendAssistantPrompt(prompt, overrideMode, undefined, image)
            }
            onApplyProposal={(prop) => void handleApplyProposal(prop)}
            onDiscardProposal={(prop) => void handleDiscardProposal(prop)}
            onReloadAndRerunProposal={(prop) => void handleReloadAndRerunProposal(prop)}
            onOpenNewProjectPrompt={() => setActivePath(null)}
            onCancelAiRun={handleCancelAiRun}
            onRestoreSnapshot={(snapId) => void handleRestoreSnapshot(snapId)}
            onClearError={() => setError(null)}
            isListening={voice.isListening}
            isSpeaking={voice.isSpeaking}
            sttSupported={voice.sttSupported}
            ttsSupported={voice.ttsSupported}
            voiceError={voice.voiceError}
            onClearVoiceError={voice.clearVoiceError}
            onToggleVoiceInput={voice.toggleListening}
            onSpeakText={voice.speak}
            onStopSpeaking={voice.stopSpeaking}
          />
        )}
      </div>

      {/* Bottom IDE Status Bar — Antigravity-style quick window toggles (notes.md #8) */}
      <footer className="ide-statusbar">
        <div className="status-bar-group">
          <button
            type="button"
            className="status-bar-btn"
            title="Open Explorer (Files & Projects)"
            onClick={() => {
              setActivityView('explorer');
              setLeftOpen(true);
            }}
          >
            <FolderOpen size={12} aria-hidden="true" />
            <span>Explorer</span>
          </button>

          <button
            type="button"
            className="status-bar-btn"
            onClick={() => {
              setActivityView('status');
              setLeftOpen(true);
            }}
          >
            <Wrench size={12} aria-hidden="true" />
            <span>
              {health?.kicad.installed
                ? `KiCad ${health.kicad.version}`
                : 'KiCad Missing'}
            </span>
          </button>

          {activeTab && (
            <button
              type="button"
              className="status-bar-btn"
              onClick={() => {
                setBottomTab('problems');
                setBottomOpen(true);
              }}
            >
              <ShieldAlert
                size={12}
                style={{ color: totalErrors > 0 ? 'var(--err)' : 'var(--ok)' }}
                aria-hidden="true"
              />
              <span>
                Problems: {totalErrors} err · {totalWarnings} warn
              </span>
            </button>
          )}

          <button
            type="button"
            className="status-bar-btn"
            title="Open Safe Workspace Terminal"
            onClick={() => {
              setBottomTab('terminal');
              setBottomOpen(true);
            }}
          >
            <Terminal size={12} aria-hidden="true" />
            <span>Terminal</span>
          </button>
        </div>

        <div className="status-bar-group">
          <button
            type="button"
            className="status-bar-btn"
            title="Open Beginner Schematic Guide"
            onClick={() => {
              setActivityView('learn');
              setLeftOpen(true);
            }}
          >
            <GraduationCap size={12} aria-hidden="true" />
            <span>Guide</span>
          </button>

          <button
            type="button"
            className="status-bar-btn"
            title="Open Settings (API Key, Voice, Schematic Rules)"
            onClick={() => {
              setActivityView('settings');
              setLeftOpen(true);
            }}
          >
            <Settings size={12} aria-hidden="true" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            className="status-bar-btn"
            title="Toggle Bottom Panel (Cmd/Ctrl+`)"
            onClick={() => setBottomOpen((v) => !v)}
          >
            <PanelBottom size={12} aria-hidden="true" />
            <span>{bottomOpen ? 'Hide' : 'Panel'}</span>
          </button>

          <button
            type="button"
            className="status-bar-btn"
            title="Toggle Dark / Light Theme"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? (
              <>
                <Sun size={12} aria-hidden="true" /> Light
              </>
            ) : (
              <>
                <Moon size={12} aria-hidden="true" /> Dark
              </>
            )}
          </button>

          <button
            type="button"
            className="status-bar-btn"
            onClick={() => setRightOpen((v) => !v)}
          >
            <Bot size={12} aria-hidden="true" />
            <span>Agent: {agentMode.toUpperCase()}</span>
          </button>

          <span className="status-bar-btn" style={{ cursor: 'default' }}>
            <Sparkles size={12} aria-hidden="true" />
            <span>
              {health?.gemini.configured
                ? `${selectedModel || health.gemini.model} (${selectedEffort})`
                : 'Gemini unset'}
            </span>
          </span>
        </div>
      </footer>
    </div>
  );
}
