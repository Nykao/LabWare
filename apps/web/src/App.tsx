import { useEffect, useRef, useState } from 'react';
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
import { StatusBar } from './views/layout/StatusBar';
import { TopBar } from './views/layout/TopBar';

export function App() {
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [bottomOpen, setBottomOpen] = useState(true);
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

  // Keyboard shortcuts: Cmd/Ctrl+` toggles bottom panel, Cmd/Ctrl+B toggles left sidebar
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

  const activeSchPath = workspace.activeTab?.schPath;
  const totalErrors = workspace.activeTab?.validation.errorCount ?? 0;
  const totalWarnings = workspace.activeTab?.validation.warningCount ?? 0;
  const activePendingProposal = workspace.activeTab
    ? (agent.pendingProposals[workspace.activeTab.schPath] ?? null)
    : null;

  const handleToggleSidebarView = (view: ActivityView) => {
    if (leftOpen && activityView === view) {
      setLeftOpen(false);
    } else {
      setActivityView(view);
      setLeftOpen(true);
    }
  };

  return (
    <div className="ide-root">
      <TopBar
        activeTab={workspace.activeTab}
        latestUndoSnap={workspace.latestUndoSnap}
        busy={busy}
        leftOpen={leftOpen}
        bottomOpen={bottomOpen}
        rightOpen={rightOpen}
        onRestoreSnapshot={(id) => void workspace.handleRestoreSnapshot(id)}
        onExportPdf={() => void workspace.handleExportPdf()}
        onOpenInKicad={() => void workspace.handleOpenInKicad()}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleBottom={() => setBottomOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
      />

      <div className="ide-body">
        <ActivityBar
          leftOpen={leftOpen}
          activityView={activityView}
          onSelectView={handleToggleSidebarView}
        />

        {leftOpen && (
          <LeftSidebar
            view={activityView}
            workspaceDir={workspace.workspaceDir}
            projects={workspace.projects}
            demos={workspace.demos}
            activeTab={workspace.activeTab}
            openSchPaths={workspace.tabs.map((t) => t.schPath)}
            health={workspace.health}
            busy={busy}
            customRules={settings.customRules}
            voiceSettings={settings.voiceSettings}
            sttSupported={settings.voice.sttSupported}
            ttsSupported={settings.voice.ttsSupported}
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
              void workspace.openSchematic(schPath);
            }}
            onSaveProjectNotes={workspace.handleSaveProjectNotes}
            onSuggestNextStepsFromNotes={(schPath, notes) =>
              void agent.handleSuggestNextStepsFromNotes(schPath, notes)
            }
            onToggleLockRef={(ref) => void workspace.handleToggleLockRef(ref)}
            onAskAboutComponent={(ref, value) => {
              setAgentMode('ask');
              setRightOpen(true);
              void agent.handleSendAssistantPrompt(
                `Explain the role, pin connections, and sizing/ratings of ${ref} (${value}) in this schematic.`,
                'ask',
              );
            }}
            onTryBeginnerPrompt={(samplePrompt) => {
              workspace.setActivePath(null);
              void agent.handleGenerateFromPrompt({ prompt: samplePrompt });
            }}
            onRestoreSnapshot={(snapId) => void workspace.handleRestoreSnapshot(snapId)}
          />
        )}

        <main className="ide-center">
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
            onOpenTerminal={() => {
              setBottomTab('terminal');
              setBottomOpen(true);
            }}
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
            onOpenSchematic={(schPath) => void workspace.openSchematic(schPath)}
            onGenerateFromPrompt={(payload) => void agent.handleGenerateFromPrompt(payload)}
            onZoomChange={workspace.handleZoomChange}
            onSheetChange={workspace.handleSheetChange}
            onRefreshTab={(schPath) => void workspace.openSchematic(schPath)}
            onOpenInPcbnew={() => void workspace.handleOpenInPcbnew()}
          />

          {bottomOpen && (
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
                setRightOpen(true);
                void agent.handleSendAssistantPrompt(promptText, 'ask');
              }}
              onOpenInPcbnew={() => void workspace.handleOpenInPcbnew()}
              onClose={() => setBottomOpen(false)}
            />
          )}
        </main>

        {rightOpen && (
          <AgentPanel
            mode={agentMode}
            activeTab={workspace.activeTab}
            health={workspace.health}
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
            onOpenTerminal={() => {
              setBottomTab('terminal');
              setBottomOpen(true);
            }}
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
        )}
      </div>

      <StatusBar
        health={workspace.health}
        activeTab={workspace.activeTab}
        totalErrors={totalErrors}
        totalWarnings={totalWarnings}
        bottomOpen={bottomOpen}
        theme={settings.theme}
        agentMode={agentMode}
        selectedModel={settings.selectedModel}
        selectedEffort={settings.selectedEffort}
        onOpenSidebarView={(view) => {
          setActivityView(view);
          setLeftOpen(true);
        }}
        onOpenBottomTab={(tab) => {
          setBottomTab(tab);
          setBottomOpen(true);
        }}
        onToggleBottom={() => setBottomOpen((v) => !v)}
        onToggleTheme={settings.toggleTheme}
        onToggleRight={() => setRightOpen((v) => !v)}
      />
    </div>
  );
}
