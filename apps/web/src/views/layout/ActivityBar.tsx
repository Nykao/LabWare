import {
  BookOpen,
  ChevronsLeft,
  ChevronsRight,
  Cpu,
  FolderOpen,
  GraduationCap,
  History,
  PenLine,
  Settings,
} from 'lucide-react';
import type { ActivityView, WorkspaceDensity } from '../../types/ide';

interface ActivityBarProps {
  leftOpen: boolean;
  activityView: ActivityView;
  density: WorkspaceDensity;
  onSelectView: (view: ActivityView) => void;
  onToggleDensity: () => void;
}

const TOP_ITEMS: Array<{
  id: ActivityView;
  label: string;
  title: string;
  Icon: typeof FolderOpen;
}> = [
  { id: 'explorer', label: 'Projects', title: 'Projects & Active Components', Icon: FolderOpen },
  { id: 'symbols', label: 'Symbols', title: 'Real KiCad & Maker Symbol Catalog', Icon: BookOpen },
  { id: 'history', label: 'History', title: 'Snapshot History & Undo', Icon: History },
  { id: 'learn', label: 'Learn', title: 'Interactive Beginner Schematic Guide', Icon: GraduationCap },
  { id: 'notes', label: 'Notes', title: 'Project Notes & Ideas (Shared with LabWare AI)', Icon: PenLine },
];

const BOTTOM_ITEMS: Array<{
  id: ActivityView;
  label: string;
  title: string;
  Icon: typeof Settings;
}> = [
  { id: 'settings', label: 'Settings', title: 'Settings — API Keys, Density, Voice & Rules', Icon: Settings },
  { id: 'status', label: 'Status', title: 'Environment Readiness & Build Gates', Icon: Cpu },
];

export function ActivityBar({
  leftOpen,
  activityView,
  density,
  onSelectView,
  onToggleDensity,
}: ActivityBarProps) {
  const isCompact = density === 'compact';
  const isActive = (v: ActivityView) => leftOpen && activityView === v;

  const renderBtn = ({
    id,
    label,
    title,
    Icon,
  }: {
    id: ActivityView;
    label: string;
    title: string;
    Icon: typeof FolderOpen;
  }) => (
    <button
      key={id}
      type="button"
      className={`activity-btn ${!isCompact ? 'activity-btn-labeled' : ''} ${
        isActive(id) ? 'activity-btn-active' : ''
      }`}
      aria-label={title}
      aria-pressed={isActive(id)}
      title={title}
      onClick={() => onSelectView(id)}
    >
      <Icon size={18} aria-hidden="true" />
      {!isCompact && <span className="activity-label">{label}</span>}
    </button>
  );

  return (
    <nav
      className={`ide-activity-bar ${!isCompact ? 'ide-activity-bar-labeled' : ''}`}
      aria-label="Primary workspace navigation"
    >
      <div className="activity-group">{TOP_ITEMS.map(renderBtn)}</div>

      <div className="activity-group">
        {BOTTOM_ITEMS.map(renderBtn)}
        <button
          type="button"
          className={`activity-btn ${!isCompact ? 'activity-btn-labeled' : ''}`}
          aria-label={isCompact ? 'Expand navigation labels (Default mode)' : 'Collapse to Compact icon rail'}
          title={isCompact ? 'Switch to Default labeled dock' : 'Switch to Compact Maker icon rail'}
          onClick={onToggleDensity}
        >
          {isCompact ? (
            <ChevronsRight size={16} aria-hidden="true" />
          ) : (
            <>
              <ChevronsLeft size={16} aria-hidden="true" />
              <span className="activity-label">Compact</span>
            </>
          )}
        </button>
      </div>
    </nav>
  );
}
