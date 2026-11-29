import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  applyProposalApi,
  cancelRunApi,
  discardProposalApi,
  fetchActiveRunApi,
  openProjectApi,
  streamAssistantTurn,
  streamGenerateSchematic,
  streamRecoveredRun,
  type AssistantStreamEvent,
  type GenerationStreamEvent,
  type OpenProjectPayload,
} from '../models/apiClient';
import {
  loadWorkspaceSession,
  nowTimeStr,
  serializeCustomRules,
} from '../models/sessionStorage';
import type {
  ActiveAiRun,
  AgentActivityItem,
  AgentMode,
  AiEffortLevel,
  BottomPanelTab,
  CanvasViewMode,
  CustomSchematicRulesConfig,
  GeminiQuotaStatus,
  GeneratePromptPayload,
  InlineImageAttachment,
  OpenSchematicTab,
  OutputLogEntry,
  PendingArchitecturePlan,
  PendingReviewProposal,
  RetryableAiAction,
  TerminalTraceEntry,
  VoiceSettings,
} from '../types/ide';

export function useAgentController(params: {
  tabs: OpenSchematicTab[];
  activeTab: OpenSchematicTab | null;
  agentMode: AgentMode;
  setAgentMode: Dispatch<SetStateAction<AgentMode>>;
  selectedModel: string;
  selectedEffort: AiEffortLevel;
  customRules: CustomSchematicRulesConfig;
  voiceSettings: VoiceSettings;
  speakText: (text: string) => void;
  sessionRestoredRef: MutableRefObject<boolean>;
  activeRunIdRef: MutableRefObject<string | null>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setActivity: Dispatch<SetStateAction<AgentActivityItem[]>>;
  setActivePath: Dispatch<SetStateAction<string | null>>;
  setViewMode: Dispatch<SetStateAction<CanvasViewMode>>;
  setRightOpen: Dispatch<SetStateAction<boolean>>;
  setBottomOpen: Dispatch<SetStateAction<boolean>>;
  setBottomTab: Dispatch<SetStateAction<BottomPanelTab>>;
  appendLog: (level: OutputLogEntry['level'], source: string, message: string) => void;
  appendTerminalTrace: (
    kind: TerminalTraceEntry['kind'],
    title: string,
    detail?: string,
    meta?: string,
  ) => void;
  refreshProjects: () => Promise<void>;
  upsertTabFromPayload: (
    payload: OpenProjectPayload,
    opts?: { syncNote?: string | null; focus?: boolean; kicadOutOfSync?: boolean },
  ) => void;
  openSchematic: (
    schPath: string,
    opts?: { silent?: boolean; syncNote?: string; focus?: boolean },
  ) => Promise<OpenProjectPayload | null>;
  saveProjectNotes: (schPath: string, notes: string) => Promise<void>;
}) {
  const {
    tabs,
    activeTab,
    agentMode,
    setAgentMode,
    selectedModel,
    selectedEffort,
    customRules,
    voiceSettings,
    speakText,
    sessionRestoredRef,
    activeRunIdRef,
    setBusy,
    setError,
    setActivity,
    setActivePath,
    setViewMode,
    setRightOpen,
    setBottomOpen,
    setBottomTab,
    appendLog,
    appendTerminalTrace,
    refreshProjects,
    upsertTabFromPayload,
    openSchematic,
    saveProjectNotes,
  } = params;

  const [lastFailedAction, setLastFailedAction] = useState<RetryableAiAction | null>(null);
  const [activeAiRun, setActiveAiRun] = useState<ActiveAiRun | null>(null);
  const [geminiQuota, setGeminiQuota] = useState<GeminiQuotaStatus>({ exhausted: false });
  const [pendingProposals, setPendingProposals] = useState<Record<string, PendingReviewProposal>>(
    {},
  );

  const inspectErrorForQuota = useCallback((message: string) => {
    if (/\b429\b|quota\s+exceeded|RESOURCE_EXHAUSTED|rate\s*limit|tokens?\s+exhausted/i.test(message)) {
      setGeminiQuota({
        exhausted: true,
        reason: message,
        updatedAt: nowTimeStr(),
      });
    }
  }, []);

  const clearGeminiQuotaFlag = useCallback(() => {
    setGeminiQuota((prev) => (prev.exhausted ? { exhausted: false } : prev));
  }, []);
  const [pendingArchitecture, setPendingArchitecture] = useState<PendingArchitecturePlan | null>(
    null,
  );
  const [diffViewMode, setDiffViewMode] = useState<'before' | 'after'>('after');

  const aiAbortRef = useRef<AbortController | null>(null);

  const handleCancelAiRun = useCallback(() => {
    const runId = activeRunIdRef.current;
    if (runId) {
      cancelRunApi(runId);
      activeRunIdRef.current = null;
    }
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
  }, [activeRunIdRef]);

  // Recover full window state (open schematics + live server AI run) on startup/reload
  useEffect(() => {
    if (sessionRestoredRef.current) return;
    let cancelled = false;

    const restoreSessionAndRuns = async () => {
      try {
        const activeServerRun = await fetchActiveRunApi();
        const saved = loadWorkspaceSession();

        if (saved && Array.isArray(saved.openTabPaths) && saved.openTabPaths.length > 0) {
          for (const p of saved.openTabPaths.slice(0, 8)) {
            if (cancelled) return;
            await openSchematic(p, {
              silent: true,
              focus: p === saved.activePath,
            });
          }
          if (!cancelled && saved.viewMode) {
            setViewMode('schematic');
          }
        }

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
  }, [
    appendLog,
    openSchematic,
    refreshProjects,
    sessionRestoredRef,
    setActivePath,
    setBusy,
    setError,
    setRightOpen,
    setViewMode,
    upsertTabFromPayload,
  ]);

  const handleGenerateFromPrompt = useCallback(
    async (input: GeneratePromptPayload) => {
      const prompt = input.prompt;
      const retryAction: RetryableAiAction = { kind: 'generate', payload: input };
      setBusy(true);
      setError(null);
      setLastFailedAction(null);
      setActivePath(null);
      setViewMode('schematic');
      setRightOpen(true);
      setActiveAiRun({
        kind: 'generate',
        schPath: '',
        prompt,
        startedAtMs: Date.now(),
        lastHeartbeatAtMs: Date.now(),
        stages: [],
        repairs: [],
      });
      appendLog('info', 'gemini', `Starting live schematic generation: "${prompt}"`);
      appendTerminalTrace(
        'prompt',
        `PROMPT · Generate Schematic`,
        prompt,
        `${selectedModel || 'default'} (${selectedEffort})`,
      );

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
              setActiveAiRun((prev) =>
                prev ? { ...prev, runId: ev.runId, lastHeartbeatAtMs: Date.now() } : null,
              );
            } else if (ev.type === 'heartbeat') {
              setActiveAiRun((prev) => (prev ? { ...prev, lastHeartbeatAtMs: Date.now() } : null));
            } else if (ev.type === 'stage_start') {
              setActiveAiRun((prev) =>
                prev
                  ? {
                      ...prev,
                      lastHeartbeatAtMs: Date.now(),
                      stages: [
                        ...prev.stages,
                        { stage: ev.stage, status: 'running', detail: ev.detail },
                      ],
                    }
                  : null,
              );
              appendLog('info', 'gemini', `[${ev.stage}] ${ev.detail}`);
              appendTerminalTrace('stage_start', ev.stage, ev.detail);
            } else if (ev.type === 'stage_complete') {
              collectedSteps.push(`${ev.stage} (${ev.durationMs}ms): ${ev.detail}`);
              setActiveAiRun((prev) => {
                if (!prev) return null;
                const nextStages = [...prev.stages];
                const idx = [...nextStages].reverse().findIndex((s) => s.stage === ev.stage);
                if (idx !== -1) {
                  nextStages[nextStages.length - 1 - idx] = {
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
                return { ...prev, lastHeartbeatAtMs: Date.now(), stages: nextStages };
              });
              appendLog('ok', 'gemini', `[${ev.stage}] ${ev.detail} (${ev.durationMs}ms)`);
              appendTerminalTrace(
                'stage_done',
                ev.stage,
                ev.detail,
                `${(ev.durationMs / 1000).toFixed(1)}s`,
              );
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
              appendTerminalTrace(
                'repair',
                `Repair ${ev.attempt}/${ev.maxAttempts} (${ev.errorCount} err)`,
                ev.summary,
              );
            } else if (ev.type === 'safety_declined') {
              setPendingArchitecture(null);
              appendLog('err', 'safety', `Declined: ${ev.reason}`);
              appendTerminalTrace(
                'error',
                `Safety Guard Declined (${ev.detectedHazard})`,
                `${ev.reason}\nSafe alternative: ${ev.safeAlternative}`,
              );
              setActivity((prev) => [
                ...prev,
                {
                  id: `safety-${Date.now()}`,
                  timestamp: nowTimeStr(),
                  schPath: '',
                  title: 'Safety Guard Declined Prompt',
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
              clearGeminiQuotaFlag();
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
              appendTerminalTrace(
                'answer',
                `Generated ${ev.project.name}.kicad_sch — ${ev.blueprint.title}`,
                `${ev.blueprint.summary || `Built ${ev.blueprint.parts.length} parts.`}\nParts (${ev.blueprint.parts.length}): ${ev.blueprint.parts.map((p) => `${p.ref} ${p.value}`).join(', ')}\nERC & Safety: ${ev.validation.errorCount} errors, ${ev.validation.warningCount} warnings`,
                `${ev.telemetry.model}${ev.telemetry.fallbackUsed ? ' (fallback)' : ''} · ${(ev.telemetry.totalMs / 1000).toFixed(1)}s`,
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
              inspectErrorForQuota(ev.message);
              setError(ev.message);
              setLastFailedAction(retryAction);
              appendLog('err', 'gemini', ev.message);
              appendTerminalTrace('error', 'Generation Failed', ev.message);
              setActivity((prev) => [
                ...prev,
                {
                  id: `gen-err-${Date.now()}`,
                  timestamp: nowTimeStr(),
                  schPath: '',
                  title: 'Generation Failed',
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
          appendTerminalTrace('info', 'Generation cancelled by user');
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          setError(msg);
          setLastFailedAction(retryAction);
          appendLog('err', 'gemini', msg);
          appendTerminalTrace('error', 'Generation Interrupted', msg);
          setActivity((prev) => [
            ...prev,
            {
              id: `gen-catch-${Date.now()}`,
              timestamp: nowTimeStr(),
              schPath: '',
              title: 'Generation Interrupted',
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
    },
    [
      activeRunIdRef,
      agentMode,
      appendLog,
      appendTerminalTrace,
      customRules,
      refreshProjects,
      selectedEffort,
      selectedModel,
      setActivePath,
      setActivity,
      setBottomOpen,
      setBottomTab,
      setBusy,
      setError,
      setRightOpen,
      setViewMode,
      upsertTabFromPayload,
    ],
  );

  const handleSendAssistantPrompt = useCallback(
    async (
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
        lastHeartbeatAtMs: Date.now(),
        stages: [],
        repairs: [],
      });
      appendLog('info', 'assistant', `[${effectiveMode.toUpperCase()}] ${target.name}: "${prompt}"`);
      appendTerminalTrace(
        'prompt',
        `PROMPT · ${effectiveMode.toUpperCase()} (${target.name}.kicad_sch)`,
        prompt,
        `${selectedModel || 'default'} (${selectedEffort})`,
      );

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
              setActiveAiRun((prev) =>
                prev ? { ...prev, runId: ev.runId, lastHeartbeatAtMs: Date.now() } : null,
              );
            } else if (ev.type === 'heartbeat') {
              setActiveAiRun((prev) => (prev ? { ...prev, lastHeartbeatAtMs: Date.now() } : null));
            } else if (ev.type === 'stage_start') {
              setActiveAiRun((prev) =>
                prev
                  ? {
                      ...prev,
                      lastHeartbeatAtMs: Date.now(),
                      stages: [
                        ...prev.stages,
                        { stage: ev.stage, status: 'running', detail: ev.detail },
                      ],
                    }
                  : null,
              );
              appendLog('info', 'assistant', `[${ev.stage}] ${ev.detail}`);
              appendTerminalTrace('stage_start', ev.stage, ev.detail);
            } else if (ev.type === 'stage_complete') {
              collectedSteps.push(`${ev.stage} (${ev.durationMs}ms): ${ev.detail}`);
              setActiveAiRun((prev) => {
                if (!prev) return null;
                const nextStages = [...prev.stages];
                const idx = [...nextStages].reverse().findIndex((s) => s.stage === ev.stage);
                if (idx !== -1) {
                  nextStages[nextStages.length - 1 - idx] = {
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
                return { ...prev, lastHeartbeatAtMs: Date.now(), stages: nextStages };
              });
              appendLog('ok', 'assistant', `[${ev.stage}] ${ev.detail} (${ev.durationMs}ms)`);
              appendTerminalTrace(
                'stage_done',
                ev.stage,
                ev.detail,
                `${(ev.durationMs / 1000).toFixed(1)}s`,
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
                `Assistant repair ${ev.attempt}/${ev.maxAttempts}: ${ev.summary}`,
              );
              appendTerminalTrace(
                'repair',
                `Assistant Repair ${ev.attempt}/${ev.maxAttempts} (${ev.errorCount} err)`,
                ev.summary,
              );
            } else if (ev.type === 'safety_declined') {
              appendLog('err', 'safety', `Declined: ${ev.reason}`);
              appendTerminalTrace(
                'error',
                `Safety Guard Declined (${ev.detectedHazard})`,
                `${ev.reason}\nSafe alternative: ${ev.safeAlternative}`,
              );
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
              if (ev.telemetry.model !== 'scope-guard' && ev.telemetry.model !== 'input-guard') {
                clearGeminiQuotaFlag();
              }
              setLastFailedAction(null);
              if (voiceSettings.autoSpeak && ev.reply) speakText(ev.reply);
              appendLog(
                'ok',
                'assistant',
                ev.inScope
                  ? `Answered in ${(ev.telemetry.totalMs / 1000).toFixed(1)}s (${ev.telemetry.model})`
                  : 'Declined off-topic request (strict open-schematic scope)',
              );
              appendTerminalTrace(
                'answer',
                ev.inScope ? `ANSWER (${target.name}.kicad_sch)` : `Out of Scope (${target.name}.kicad_sch)`,
                ev.reply,
                `${ev.telemetry.model}${ev.telemetry.fallbackUsed ? ' (fallback)' : ''} · ${(ev.telemetry.totalMs / 1000).toFixed(1)}s`,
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
              if (voiceSettings.autoSpeak && ev.proposal.reply) speakText(ev.proposal.reply);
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
              if (ev.telemetry.model !== 'local-exact-edit') {
                clearGeminiQuotaFlag();
              }
              setLastFailedAction(null);
              if (voiceSettings.autoSpeak && ev.reply) speakText(ev.reply);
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
              appendTerminalTrace(
                'answer',
                `APPLIED · ${ev.summary}`,
                `${ev.reply}\nChanges: ${ev.changes.join(' · ')}\nERC: ${ev.beforeErrorCount} -> ${ev.afterErrorCount} errors (snapshot ${ev.snapshot.id})`,
                `${ev.telemetry.model}${ev.telemetry.fallbackUsed ? ' (fallback)' : ''} · ${(ev.telemetry.totalMs / 1000).toFixed(1)}s`,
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
                      ? [
                          'Desktop KiCad stayed untouched in background — click "Reload in KiCad" when ready',
                        ]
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
              appendTerminalTrace('error', `Guard Blocked (${ev.code})`, ev.message);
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
              inspectErrorForQuota(ev.message);
              setError(ev.message);
              setLastFailedAction(retryAction);
              appendLog('err', 'assistant', ev.message);
              appendTerminalTrace('error', 'Assistant Error', ev.message);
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
          appendTerminalTrace('info', 'Assistant request cancelled by user');
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          setError(msg);
          setLastFailedAction(retryAction);
          appendLog('err', 'assistant', msg);
          appendTerminalTrace('error', 'Assistant Interrupted', msg);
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
    },
    [
      activeRunIdRef,
      activeTab,
      agentMode,
      appendLog,
      appendTerminalTrace,
      customRules,
      refreshProjects,
      selectedEffort,
      selectedModel,
      setActivity,
      setBottomOpen,
      setBottomTab,
      setBusy,
      setError,
      setRightOpen,
      speakText,
      upsertTabFromPayload,
      voiceSettings.autoSpeak,
    ],
  );

  const handleRetryAction = useCallback(
    (action: RetryableAiAction) => {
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
    },
    [activeTab, handleGenerateFromPrompt, handleSendAssistantPrompt, setError, tabs],
  );

  const handleSuggestNextStepsFromNotes = useCallback(
    async (schPath: string, notes: string) => {
      await saveProjectNotes(schPath, notes);
      let tab = tabs.find((t) => t.schPath === schPath);
      if (!tab) {
        const { ok, data } = await openProjectApi(schPath);
        if (!ok) return;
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
    },
    [
      handleSendAssistantPrompt,
      saveProjectNotes,
      setActivePath,
      setAgentMode,
      setRightOpen,
      tabs,
      upsertTabFromPayload,
    ],
  );

  const handleApplyProposal = useCallback(
    async (proposal: PendingReviewProposal) => {
      setBusy(true);
      setError(null);
      try {
        const { ok, status, data } = await applyProposalApi(proposal.id);
        if (status === 409 && data.code === 'CONCURRENCY_CONFLICT') {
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
        if (!ok) {
          const msg = data.error ?? `Failed to apply proposal (HTTP ${status})`;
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
                ? [
                    'Desktop KiCad stayed untouched in background — click "Reload in KiCad" when ready',
                  ]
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
    },
    [appendLog, refreshProjects, setActivity, setBusy, setError, upsertTabFromPayload],
  );

  const handleDiscardProposal = useCallback(
    async (proposal: PendingReviewProposal) => {
      setPendingProposals((prev) => {
        const next = { ...prev };
        delete next[proposal.schPath];
        return next;
      });
      await discardProposalApi(proposal.id);
      appendLog('info', 'assistant', `Discarded review proposal (${proposal.summary})`);
    },
    [appendLog],
  );

  const handleReloadAndRerunProposal = useCallback(
    async (proposal: PendingReviewProposal) => {
      await handleDiscardProposal(proposal);
      setBusy(true);
      try {
        const { ok, data } = await openProjectApi(proposal.schPath);
        if (!ok) {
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
    },
    [handleDiscardProposal, handleSendAssistantPrompt, setBusy, setError, upsertTabFromPayload],
  );

  const handleFixErrorsWithAi = useCallback(() => {
    if (!activeTab) return;
    void handleSendAssistantPrompt(
      'Fix all current KiCad ERC and Maker Safety errors on this schematic while preserving existing working circuitry.',
      agentMode === 'ask' ? 'review' : agentMode,
    );
  }, [activeTab, agentMode, handleSendAssistantPrompt]);

  return {
    lastFailedAction,
    activeAiRun,
    geminiQuota,
    clearGeminiQuotaFlag,
    pendingProposals,
    pendingArchitecture,
    setPendingArchitecture,
    diffViewMode,
    setDiffViewMode,
    handleCancelAiRun,
    handleGenerateFromPrompt,
    handleSendAssistantPrompt,
    handleRetryAction,
    handleSuggestNextStepsFromNotes,
    handleApplyProposal,
    handleDiscardProposal,
    handleReloadAndRerunProposal,
    handleFixErrorsWithAi,
  };
}
