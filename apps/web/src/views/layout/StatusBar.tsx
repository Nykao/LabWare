import type { LabWareHealthResponse } from '@labware/core';
import {
  Bot,
  FolderOpen,
  GraduationCap,
  Moon,
  PanelBottom,
  Settings,
  ShieldAlert,
  Sparkles,
  Sun,
  Terminal,
  Wrench,
} from 'lucide-react';
import type {
  ActivityView,
  AgentMode,
  AiEffortLevel,
  BottomPanelTab,
  IdeTheme,
  OpenSchematicTab,
} from '../../types/ide';

interface StatusBarProps {
  health: LabWareHealthResponse | null;
  activeTab: OpenSchematicTab | null;
  totalErrors: number;
  totalWarnings: number;
  bottomOpen: boolean;
  theme: IdeTheme;
  agentMode: AgentMode;
  selectedModel: string;
  selectedEffort: AiEffortLevel;
  onOpenSidebarView: (view: ActivityView) => void;
  onOpenBottomTab: (tab: BottomPanelTab) => void;
  onToggleBottom: () => void;
  onToggleTheme: () => void;
  onToggleRight: () => void;
}

export function StatusBar({
  health,
  activeTab,
  totalErrors,
  totalWarnings,
  bottomOpen,
  theme,
  agentMode,
  selectedModel,
  selectedEffort,
  onOpenSidebarView,
  onOpenBottomTab,
  onToggleBottom,
  onToggleTheme,
  onToggleRight,
}: StatusBarProps) {
  return (
    <footer className="ide-statusbar">
      <div className="status-bar-group">
        <button
          type="button"
          className="status-bar-btn"
          title="Open Explorer (Files & Projects)"
          onClick={() => onOpenSidebarView('explorer')}
        >
          <FolderOpen size={12} aria-hidden="true" />
          <span>Explorer</span>
        </button>

        <button
          type="button"
          className="status-bar-btn"
          onClick={() => onOpenSidebarView('status')}
        >
          <Wrench size={12} aria-hidden="true" />
          <span>
            {health?.kicad.installed ? `KiCad ${health.kicad.version}` : 'KiCad Missing'}
          </span>
        </button>

        {activeTab && (
          <button
            type="button"
            className="status-bar-btn"
            onClick={() => onOpenBottomTab('problems')}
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
          onClick={() => onOpenBottomTab('terminal')}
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
          onClick={() => onOpenSidebarView('learn')}
        >
          <GraduationCap size={12} aria-hidden="true" />
          <span>Guide</span>
        </button>

        <button
          type="button"
          className="status-bar-btn"
          title="Open Settings (API Key, Voice, Schematic Rules)"
          onClick={() => onOpenSidebarView('settings')}
        >
          <Settings size={12} aria-hidden="true" />
          <span>Settings</span>
        </button>

        <button
          type="button"
          className="status-bar-btn"
          title="Toggle Bottom Panel (Cmd/Ctrl+`)"
          onClick={onToggleBottom}
        >
          <PanelBottom size={12} aria-hidden="true" />
          <span>{bottomOpen ? 'Hide' : 'Panel'}</span>
        </button>

        <button
          type="button"
          className="status-bar-btn"
          title="Toggle Dark / Light Theme"
          onClick={onToggleTheme}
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

        <button type="button" className="status-bar-btn" onClick={onToggleRight}>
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
  );
}
