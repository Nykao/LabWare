import {
  BookOpen,
  Cpu,
  FolderOpen,
  GraduationCap,
  History,
  PenLine,
  Settings,
} from 'lucide-react';
import type { ActivityView } from '../../types/ide';

interface ActivityBarProps {
  leftOpen: boolean;
  activityView: ActivityView;
  onSelectView: (view: ActivityView) => void;
}

export function ActivityBar({ leftOpen, activityView, onSelectView }: ActivityBarProps) {
  const isActive = (v: ActivityView) => leftOpen && activityView === v;

  return (
    <nav className="ide-activity-bar" aria-label="IDE Activity Bar">
      <div className="activity-group">
        <button
          type="button"
          className={`activity-btn ${isActive('explorer') ? 'activity-btn-active' : ''}`}
          title="Explorer — Projects & Active Components"
          onClick={() => onSelectView('explorer')}
        >
          <FolderOpen size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`activity-btn ${isActive('symbols') ? 'activity-btn-active' : ''}`}
          title="Real KiCad & Maker Symbol Catalog"
          onClick={() => onSelectView('symbols')}
        >
          <BookOpen size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`activity-btn ${isActive('history') ? 'activity-btn-active' : ''}`}
          title="Snapshot History & Undo"
          onClick={() => onSelectView('history')}
        >
          <History size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`activity-btn ${isActive('learn') ? 'activity-btn-active' : ''}`}
          title="Beginner's Step-by-Step Schematic Guide"
          onClick={() => onSelectView('learn')}
        >
          <GraduationCap size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`activity-btn ${isActive('notes') ? 'activity-btn-active' : ''}`}
          title="Project Notes & Ideas (Shared with LabWare AI)"
          aria-label="Project Notes"
          onClick={() => onSelectView('notes')}
        >
          <PenLine size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="activity-group">
        <button
          type="button"
          className={`activity-btn ${isActive('settings') ? 'activity-btn-active' : ''}`}
          title="Settings — API Keys, Voice Control & Advanced Schematic Rules"
          onClick={() => onSelectView('settings')}
        >
          <Settings size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`activity-btn ${isActive('status') ? 'activity-btn-active' : ''}`}
          title="Environment Readiness & Build Gates"
          onClick={() => onSelectView('status')}
        >
          <Cpu size={18} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
