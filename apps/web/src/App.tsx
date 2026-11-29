import { ChevronUp, ShieldAlert, Terminal } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AgentPanel } from './components/ide/AgentPanel';
import { BottomPanel } from './components/ide/BottomPanel';
import { CenterCanvas } from './components/ide/CenterCanvas';
import { LeftSidebar } from './components/ide/LeftSidebar';
import { useAgentController } from './controllers/useAgentController';
import { useDebugController } from './controllers/useDebugController';
import { useSettingsController } from './controllers/useSettingsController';
import { useWorkspaceController } from './controllers/useWorkspaceController';
import type {
  ActivityView,
  AgentActivityItem,
  AgentMode,
  BottomPanelTab,
} from './types/ide';
import { ActivityBar } from './views/layout/ActivityBar';
import { ShortcutsModal } from './views/layout/ShortcutsModal';
import { StatusBar } from './views/layout/StatusBar';
import { TopBar } from './views/layout/TopBar';

type ViewportTier = 'wide' | 'medium' | 'narrow';
type NarrowPane = 'projects' | 'schematic' | 'assistant' | 'checks';

function getViewportTier(width: number): ViewportTier {
  if (width >= 1360) return 'wide';
  if (width >= 1024) return 'medium';
  return 'narrow';
}

export function App() {
  const [viewportTier, setViewportTier] = useState<ViewportTier>(() =>
    getViewportTier(typeof window !== 'undefined' ? window.innerWidth : 1440),
  );
  const [narrowPane, setNarrowPane] = useState<NarrowPane>('schematic');
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1360 : true,
  );
  const [rightOpen, setRightOpen] = useState(true);
  // Start with Bottom Checks drawer collapsed to a 1-line summary bar (canvas-first P1)
  const [bottomOpen, setBottomOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activityView, setActivityView] = useState<ActivityView>('explorer');
  const [bottomTab, setBottomTab] = useState<BottomPanelTab>('problems');
  const [agentMode, setAgentMode] = useState<AgentMode>('auto');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<AgentActivityItem[]>([]);

  const sessionRestoredRef = useRef(false);
  const activeRunIdRef = useRef<string | null>(null);

  const settings = useSettingsController();
  const debug = useDebugController({
    activeRunIdRef,
    selectedModel: settings.selectedModel,
    agentMode,
    error,
    setBusy,
    setError,
    setRightOpen,
    setActivity,
  });

  const workspace = useWorkspaceController({
    agentMode,
    sessionRestoredRef,
    appendLog: debug.appendLog,
    applyDefaultModelCatalog: settings.applyDefaultModelCatalog,
    setBusy,
    setError,
    setActivity,
  });

  const agent = useAgentController({
    tabs: workspace.tabs,
    activeTab: workspace.activeTab,
    agentMode,
    setAgentMode,
    selectedModel: settings.selectedModel,
    selectedEffort: settings.selectedEffort,
    customRules: settings.customRules,
    voiceSettings: settings.voiceSettings,
    speakText: settings.voice.speak,
    sessionRestoredRef,
    activeRunIdRef,
    setBusy,
    setError,
    setActivity,
    setActivePath: workspace.setActivePath,
    setViewMode: workspace.setViewMode,
    setRightOpen,
    setBottomOpen,
    setBottomTab,
    appendLog: debug.appendLog,
    appendTerminalTrace: debug.appendTerminalTrace,
    refreshProjects: workspace.refreshProjects,
    upsertTabFromPayload: workspace.upsertTabFromPayload,
    openSchematic: workspace.openSchematic,
    saveProjectNotes: workspace.handleSaveProjectNotes,
  });

  // Track responsive viewport tier (wide >=1360px, medium 1024-1359px, narrow <1024px)
  useEffect(() => {
    const onResize = () => {
      const next = getViewportTier(window.innerWidth);
      setViewportTier(next);
      if (next === 'medium') {
        setLeftOpen((prevLeft) => (prevLeft && rightOpen ? false : prevLeft));
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [rightOpen]);

  // Global keyboard shortcuts: Cmd/Ctrl+`, Cmd/Ctrl+B, Cmd/Ctrl+/, and ? (outside inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key === '`') {
        e.preventDefault();
        setBottomOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setLeftOpen((v) => {
          const next = !v;
          if (next && viewportTier === 'medium') setRightOpen(false);
          return next;
        });
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (!inEditable && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewportTier]);

  const startHorizontalResize = (side: 'left' | 'right', startX: number) => {
    const initial =
      side === 'left' ? settings.layoutDims.leftWidth : settings.layoutDims.rightWidth;
    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      settings.handleUpdateLayoutDims((prev) => ({
        ...prev,
        ...(side === 'left'
          ? { leftWidth: Math.min(440, Math.max(220, initial + delta)) }
          : { rightWidth: Math.min(500, Math.max(290, initial - delta)) }),
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startBottomResize = (startY: number) => {
    const initial = settings.layoutDims.bottomHeight;
    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      settings.handleUpdateLayoutDims((prev) => ({
        ...prev,
        bottomHeight: Math.min(440, Math.max(150, initial + delta)),
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const activeSchPath = workspace.activeTab?.schPath;
  const totalErrors = workspace.activeTab?.validation.errorCount ?? 0;
  const totalWarnings = workspace.activeTab?.validation.warningCount ?? 0;
  const activePendingProposal = workspace.activeTab
    ? (agent.pendingProposals[workspace.activeTab.schPath] ?? null)
    : null;

  // Merge server proactive quota probe/telemetry with live client 429 detection
  const serverQuota = workspace.health?.gemini.quota;
  const effectiveGeminiQuota = (() => {
    const serverState = serverQuota?.state;
    const isExhausted =
      agent.geminiQuota.exhausted ||
      serverState === 'quota_exceeded' ||
      serverState === 'auth_error';
    const isWarning = !isExhausted && serverState === 'warning';
    return {
      state: isExhausted
        ? serverState === 'auth_error'
          ? ('auth_error' as const)
          : ('quota_exceeded' as const)
        : isWarning
          ? ('warning' as const)
          : workspace.health?.gemini.configured
            ? ('ready' as const)
            : ('unconfigured' as const),
      exhausted: isExhausted,
      warning: isWarning,
      reason: agent.geminiQuota.reason ?? serverQuota?.reason,
      updatedAt:
        agent.geminiQuota.updatedAt ??
        (serverQuota?.checkedAt ? new Date(serverQuota.checkedAt).toLocaleTimeString() : undefined),
      recentRequests1m: serverQuota?.recentRequests1m,
      recentTokens1h: serverQuota?.recentTokens1h,
      coolingModels: serverQuota?.coolingModels,
    };
  })();

  const openLeftView = (view: ActivityView) => {
    setActivityView(view);
    if (viewportTier === 'narrow') {
      setNarrowPane('projects');
      setLeftOpen(true);
      return;
    }
    setLeftOpen(true);
    if (viewportTier === 'medium') setRightOpen(false);
  };

  const handleToggleSidebarView = (view: ActivityView) => {
    if (viewportTier === 'narrow') {
      setActivityView(view);
      setNarrowPane('projects');
      setLeftOpen(true);
      return;
    }
    if (leftOpen && activityView === view) {
      setLeftOpen(false);
    } else {
      openLeftView(view);
    }
  };

  const handleOpenBottomTab = (tab: BottomPanelTab) => {
    setBottomTab(tab);
    if (viewportTier === 'narrow') {
      setNarrowPane('checks');
    }
    setBottomOpen(true);
  };

  const handleToggleRightDock = () => {
    if (viewportTier === 'narrow') {
      setNarrowPane((p) => (p === 'assistant' ? 'schematic' : 'assistant'));
      setRightOpen(true);
      return;
    }
    setRightOpen((v) => {
      const next = !v;
      if (next && viewportTier === 'medium') setLeftOpen(false);
      return next;
    });
  };

  const showLeftSidebar =
    viewportTier === 'narrow' ? narrowPane === 'projects' : leftOpen;
  const showCenterPane =
    viewportTier === 'narrow'
      ? narrowPane === 'schematic' || narrowPane === 'checks'
      : true;
  const showRightSidebar =
    viewportTier === 'narrow' ? narrowPane === 'assistant' : rightOpen;
  const showBottomDrawer =
    viewportTier === 'narrow' ? narrowPane === 'checks' : bottomOpen;

  const layoutVars = {
    '--left-dock-width':
      viewportTier === 'narrow' ? '100%' : `${settings.layoutDims.leftWidth}px`,
    '--right-dock-width':
      viewportTier === 'narrow' ? '100%' : `${settings.layoutDims.rightWidth}px`,
    '--bottom-drawer-height':
      viewportTier === 'narrow' ? '100%' : `${settings.layoutDims.bottomHeight}px`,
  } as CSSProperties;

  return (
    <div className="ide-root" style={layoutVars}>
      <TopBar
        activeTab={workspace.activeTab}
        latestUndoSnap={workspace.latestUndoSnap}
        busy={busy}
        leftOpen={showLeftSidebar}
        bottomOpen={showBottomDrawer}
        rightOpen={showRightSidebar}
        onRestoreSnapshot={(id) => void workspace.handleRestoreSnapshot(id)}
        onExportPdf={() => void workspace.handleExportPdf()}
        onDownloadBomCsv={workspace.handleDownloadBomCsv}
        onOpenInKicad={() => void workspace.handleOpenInKicad()}
        onToggleLeft={() => {
          if (viewportTier === 'narrow') {
            setNarrowPane((p) => (p === 'projects' ? 'schematic' : 'projects'));
          } else {
            setLeftOpen((v) => {
              const next = !v;
              if (next && viewportTier === 'medium') setRightOpen(false);
              return next;
            });
          }
        }}
        onToggleBottom={() => {
          if (viewportTier === 'narrow') {
            setNarrowPane((p) => (p === 'checks' ? 'schematic' : 'checks'));
          } else {
            setBottomOpen((v) => !v);
          }
        }}
        onToggleRight={handleToggleRightDock}
      />

      {viewportTier === 'narrow' && (
        <nav className="narrow-view-switcher" aria-label="Narrow viewport pane switcher">
          {(
            [
              { id: 'projects', label: 'Projects' },
              { id: 'schematic', label: 'Schematic' },
              { id: 'assistant', label: 'Assistant' },
              {
                id: 'checks',
                label: totalErrors > 0 ? `Checks (${totalErrors})` : 'Checks & Terminal',
              },
            ] as const
          ).map((pane) => (
            <button
              key={pane.id}
              type="button"
              className={`btn ${narrowPane === pane.id ? 'btn-primary' : ''}`}
              onClick={() => setNarrowPane(pane.id)}
            >
              {pane.label}
            </button>
          ))}
        </nav>
      )}

      <div className="ide-body">
        {viewportTier !== 'narrow' && (
          <ActivityBar
            leftOpen={leftOpen}
            activityView={activityView}
            onSelectView={handleToggleSidebarView}
            onToggleLeftPanel={() => {
              setLeftOpen((v) => {
                const next = !v;
                if (next && viewportTier === 'medium') setRightOpen(false);
                return next;
              });
            }}
          />
        )}

        {showLeftSidebar && (
          <>
            <LeftSidebar
              view={activityView}
              workspaceDir={workspace.workspaceDir}
              projects={workspace.projects}
              demos={workspace.demos}
              activeTab={workspace.activeTab}
              openSchPaths={workspace.tabs.map((t) => t.schPath)}
              health={workspace.health}
              geminiQuota={effectiveGeminiQuota}
              density={settings.density}
              busy={busy}
              customRules={settings.customRules}
              voiceSettings={settings.voiceSettings}
              sttSupported={settings.voice.sttSupported}
              ttsSupported={settings.voice.ttsSupported}
              onDensityChange={settings.handleDensityChange}
              onClearGeminiQuotaFlag={agent.clearGeminiQuotaFlag}
              onUpdateCustomRules={settings.handleUpdateCustomRules}
              onUpdateVoiceSettings={settings.handleUpdateVoiceSettings}
              onTestSpeak={() =>
                settings.voice.speak(
                  'LabWare voice assistant is ready to help with your KiCad schematics.',
                )
              }
              onRefreshProjects={() => void workspace.refreshProjects()}
              onRefreshHealth={() => void workspace.refreshHealth(true)}
              onCreateProject={(name) => void workspace.handleCreateProject(name)}
              onAddSchematicToProject={(dir, name) =>
                void workspace.handleAddSchematicToProject(dir, name)
              }
              onAddPcbToProject={(dir, name) => void workspace.handleAddPcbToProject(dir, name)}
              onOpenPcbFile={(pcbPath, schPath) =>
                void workspace.handleOpenPcbInIde(pcbPath, schPath)
              }
              onOpenSchematic={(schPath) => {
                workspace.setActivePcbPath(null);
                if (viewportTier === 'narrow') setNarrowPane('schematic');
                void workspace.openSchematic(schPath);
              }}
              onSaveProjectNotes={workspace.handleSaveProjectNotes}
              onSuggestNextStepsFromNotes={(schPath, notes) => {
                if (viewportTier === 'narrow') setNarrowPane('assistant');
                void agent.handleSuggestNextStepsFromNotes(schPath, notes);
              }}
              onToggleLockRef={(ref) => void workspace.handleToggleLockRef(ref)}
              onAskAboutComponent={(ref, value) => {
                setAgentMode('ask');
                if (viewportTier === 'narrow') setNarrowPane('assistant');
                setRightOpen(true);
                void agent.handleSendAssistantPrompt(
                  `Explain the role, pin connections, and sizing/ratings of ${ref} (${value}) in this schematic.`,
                  'ask',
                );
              }}
              onTryBeginnerPrompt={(samplePrompt) => {
                workspace.setActivePath(null);
                if (viewportTier === 'narrow') setNarrowPane('schematic');
                void agent.handleGenerateFromPrompt({ prompt: samplePrompt });
              }}
              onRestoreSnapshot={(snapId) => void workspace.handleRestoreSnapshot(snapId)}
            />
            {viewportTier !== 'narrow' && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize left sidebar"
                tabIndex={0}
                className="ide-resize-v"
                onPointerDown={(e) => {
                  e.preventDefault();
                  startHorizontalResize('left', e.clientX);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    settings.handleUpdateLayoutDims((p) => ({
                      ...p,
                      leftWidth: Math.max(220, p.leftWidth - 20),
                    }));
                  } else if (e.key === 'ArrowRight') {
                    settings.handleUpdateLayoutDims((p) => ({
                      ...p,
                      leftWidth: Math.min(440, p.leftWidth + 20),
                    }));
                  }
                }}
              />
            )}
          </>
        )}

        {showCenterPane && (
          <main className="ide-center">
            {(viewportTier !== 'narrow' || narrowPane === 'schematic') && (
              <CenterCanvas
                tabs={workspace.tabs}
                activePath={workspace.activePath}
                viewMode={workspace.viewMode}
                activePcbPath={workspace.activePcbPath}
                selectedModel={settings.selectedModel}
                selectedEffort={settings.selectedEffort}
                projects={workspace.projects}
                demos={workspace.demos}
                busy={busy}
                error={error}
                lastFailedAction={agent.lastFailedAction}
                geminiConfigured={Boolean(workspace.health?.gemini.configured)}
                geminiQuota={effectiveGeminiQuota}
                onOpenSettings={() => openLeftView('settings')}
                onRecheckQuota={() => void workspace.refreshHealth(true)}
                activeAiRun={agent.activeAiRun}
                pendingArchitecture={agent.pendingArchitecture}
                pendingProposal={activePendingProposal}
                diffViewMode={agent.diffViewMode}
                onViewModeChange={(nextMode) => {
                  if (nextMode !== 'pcb') workspace.setActivePcbPath(null);
                  workspace.setViewMode(nextMode);
                }}
                onRetryAction={agent.handleRetryAction}
                onCopyDebugReport={() => debug.handleCopyDebugReport(activeSchPath)}
                onDebugWithAi={(errMsg, failedPrompt) =>
                  void debug.handleDebugWithAi(activeSchPath, errMsg, failedPrompt)
                }
                onOpenTerminal={() => handleOpenBottomTab('terminal')}
                onCancelAiRun={agent.handleCancelAiRun}
                onClearError={() => setError(null)}
                onDiffViewModeChange={agent.setDiffViewMode}
                onApproveArchitecture={(plan, tweaks) => {
                  agent.setPendingArchitecture(null);
                  void agent.handleGenerateFromPrompt({
                    prompt: plan.prompt,
                    bomText: plan.bomText,
                    specUrl: plan.specUrl,
                    image: plan.image,
                    architecturePlanId: plan.planId,
                    approvedArchitecture: plan.architecture,
                    userTweaks: tweaks,
                  });
                }}
                onDiscardArchitecture={() => agent.setPendingArchitecture(null)}
                onApplyProposal={(prop) => void agent.handleApplyProposal(prop)}
                onDiscardProposal={(prop) => void agent.handleDiscardProposal(prop)}
                onReloadAndRerunProposal={(prop) => void agent.handleReloadAndRerunProposal(prop)}
                onSelectTab={(schPath) => workspace.setActivePath(schPath)}
                onCloseTab={workspace.handleCloseTab}
                onOpenNewProjectPrompt={() => workspace.setActivePath(null)}
                onCreateProject={(name) => void workspace.handleCreateProject(name)}
                onCloneProject={workspace.handleCloneProject}
                onOpenSchematic={(schPath) => void workspace.openSchematic(schPath)}
                onGenerateFromPrompt={(payload) => void agent.handleGenerateFromPrompt(payload)}
                onZoomChange={workspace.handleZoomChange}
                onSheetChange={workspace.handleSheetChange}
                onRefreshTab={(schPath) => void workspace.openSchematic(schPath)}
                onOpenInPcbnew={() => void workspace.handleOpenInPcbnew()}
              />
            )}

            {showBottomDrawer ? (
              <>
                {viewportTier !== 'narrow' && (
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize bottom checks and terminal panel"
                    tabIndex={0}
                    className="ide-resize-h"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      startBottomResize(e.clientY);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp') {
                        settings.handleUpdateLayoutDims((p) => ({
                          ...p,
                          bottomHeight: Math.min(440, p.bottomHeight + 20),
                        }));
                      } else if (e.key === 'ArrowDown') {
                        settings.handleUpdateLayoutDims((p) => ({
                          ...p,
                          bottomHeight: Math.max(150, p.bottomHeight - 20),
                        }));
                      }
                    }}
                  />
                )}
                <BottomPanel
                  activePanelTab={bottomTab}
                  activeSchematic={workspace.activeTab}
                  workspaceDir={workspace.workspaceDir}
                  logs={debug.logs}
                  terminalTrace={debug.terminalTrace}
                  busy={busy}
                  onSelectPanelTab={setBottomTab}
                  onClearLogs={debug.clearLogs}
                  onClearTerminalTrace={debug.clearTerminalTrace}
                  onCopyDebugReport={() => debug.handleCopyDebugReport(activeSchPath)}
                  onDebugWithAi={() => void debug.handleDebugWithAi(activeSchPath)}
                  onDownloadBomCsv={workspace.handleDownloadBomCsv}
                  onFixErrorsWithAi={agent.handleFixErrorsWithAi}
                  onAskAboutFinding={(promptText) => {
                    setAgentMode('ask');
                    if (viewportTier === 'narrow') setNarrowPane('assistant');
                    setRightOpen(true);
                    void agent.handleSendAssistantPrompt(promptText, 'ask');
                  }}
                  onOpenInPcbnew={() => void workspace.handleOpenInPcbnew()}
                  onClose={() => {
                    if (viewportTier === 'narrow') setNarrowPane('schematic');
                    setBottomOpen(false);
                  }}
                />
              </>
            ) : (
              viewportTier !== 'narrow' && (
                <div className="checks-summary-strip">
                  <div className="btn-row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ minBlockSize: 26, padding: '2px 8px' }}
                      onClick={() => handleOpenBottomTab('problems')}
                    >
                      <ShieldAlert
                        size={13}
                        style={{
                          color:
                            totalErrors > 0
                              ? 'var(--err)'
                              : totalWarnings > 0
                                ? 'var(--warn)'
                                : 'var(--ok)',
                        }}
                        aria-hidden="true"
                      />
                      <span>
                        {!workspace.activeTab
                          ? 'Checks'
                          : totalErrors > 0
                            ? `✕ ${totalErrors} issue${totalErrors === 1 ? '' : 's'} to fix`
                            : totalWarnings > 0
                              ? `△ ${totalWarnings} warning${totalWarnings === 1 ? '' : 's'}`
                              : '✓ Electrical checks passed'}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ minBlockSize: 26, padding: '2px 8px' }}
                      onClick={() => handleOpenBottomTab('terminal')}
                    >
                      <Terminal size={13} aria-hidden="true" />
                      <span>
                        Terminal
                        {debug.terminalTrace.length > 0 ? ` (${debug.terminalTrace.length})` : ''}
                      </span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-icon"
                    style={{ inlineSize: 26, blockSize: 26 }}
                    aria-label="Expand Checks and Terminal panel"
                    title="Expand Checks & Terminal panel (Cmd/Ctrl+`)"
                    onClick={() => setBottomOpen(true)}
                  >
                    <ChevronUp size={14} aria-hidden="true" />
                  </button>
                </div>
              )
            )}
          </main>
        )}

        {showRightSidebar && (
          <>
            {viewportTier !== 'narrow' && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize AI assistant panel"
                tabIndex={0}
                className="ide-resize-v"
                onPointerDown={(e) => {
                  e.preventDefault();
                  startHorizontalResize('right', e.clientX);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    settings.handleUpdateLayoutDims((p) => ({
                      ...p,
                      rightWidth: Math.min(500, p.rightWidth + 20),
                    }));
                  } else if (e.key === 'ArrowRight') {
                    settings.handleUpdateLayoutDims((p) => ({
                      ...p,
                      rightWidth: Math.max(290, p.rightWidth - 20),
                    }));
                  }
                }}
              />
            )}
            <AgentPanel
              mode={agentMode}
              density={settings.density}
              activeTab={workspace.activeTab}
              health={workspace.health}
              geminiQuota={effectiveGeminiQuota}
              onOpenSettings={() => openLeftView('settings')}
              onRecheckQuota={() => void workspace.refreshHealth(true)}
              modelCatalog={settings.modelCatalog}
              selectedModel={settings.selectedModel}
              selectedEffort={settings.selectedEffort}
              activity={activity}
              activeAiRun={agent.activeAiRun}
              pendingProposal={activePendingProposal}
              busy={busy}
              error={error}
              lastFailedAction={agent.lastFailedAction}
              onRetryAction={agent.handleRetryAction}
              onCopyDebugReport={() => debug.handleCopyDebugReport(activeSchPath)}
              onDebugWithAi={(errMsg, failedPrompt) =>
                void debug.handleDebugWithAi(activeSchPath, errMsg, failedPrompt)
              }
              onModeChange={setAgentMode}
              onModelChange={settings.handleModelChange}
              onEffortChange={settings.handleEffortChange}
              onGenerateFromPrompt={(payload) => void agent.handleGenerateFromPrompt(payload)}
              onSendAssistantPrompt={(prompt, overrideMode, image) =>
                void agent.handleSendAssistantPrompt(prompt, overrideMode, undefined, image)
              }
              onApplyProposal={(prop) => void agent.handleApplyProposal(prop)}
              onDiscardProposal={(prop) => void agent.handleDiscardProposal(prop)}
              onReloadAndRerunProposal={(prop) => void agent.handleReloadAndRerunProposal(prop)}
              onOpenNewProjectPrompt={() => workspace.setActivePath(null)}
              onOpenTerminal={() => handleOpenBottomTab('terminal')}
              onCancelAiRun={agent.handleCancelAiRun}
              onRestoreSnapshot={(snapId) => void workspace.handleRestoreSnapshot(snapId)}
              onClearError={() => setError(null)}
              isListening={settings.voice.isListening}
              isSpeaking={settings.voice.isSpeaking}
              sttSupported={settings.voice.sttSupported}
              ttsSupported={settings.voice.ttsSupported}
              voiceError={settings.voice.voiceError}
              onClearVoiceError={settings.voice.clearVoiceError}
              onToggleVoiceInput={settings.voice.toggleListening}
              onSpeakText={settings.voice.speak}
              onStopSpeaking={settings.voice.stopSpeaking}
            />
          </>
        )}
      </div>

      <StatusBar
        health={workspace.health}
        geminiQuota={effectiveGeminiQuota}
        activeTab={workspace.activeTab}
        totalErrors={totalErrors}
        totalWarnings={totalWarnings}
        bottomOpen={showBottomDrawer}
        theme={settings.theme}
        agentMode={agentMode}
        selectedModel={settings.selectedModel}
        selectedEffort={settings.selectedEffort}
        onOpenSidebarView={openLeftView}
        onOpenBottomTab={handleOpenBottomTab}
        onToggleBottom={() => setBottomOpen((v) => !v)}
        onToggleTheme={settings.toggleTheme}
        onToggleRight={handleToggleRightDock}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
