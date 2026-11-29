import {
  Download,
  ExternalLink,
  PanelBottom,
  PanelLeft,
  PanelRight,
  RotateCcw,
} from 'lucide-react';
import type { OpenSchematicTab } from '../../types/ide';

interface TopBarProps {
  activeTab: OpenSchematicTab | null;
  latestUndoSnap: { id: string; summary: string } | null;
  busy: boolean;
  leftOpen: boolean;
  bottomOpen: boolean;
  rightOpen: boolean;
  onRestoreSnapshot: (snapId: string) => void;
  onExportPdf: () => void;
  onOpenInKicad: () => void;
  onToggleLeft: () => void;
  onToggleBottom: () => void;
  onToggleRight: () => void;
}

export function TopBar({
  activeTab,
  latestUndoSnap,
  busy,
  leftOpen,
  bottomOpen,
  rightOpen,
  onRestoreSnapshot,
  onExportPdf,
  onOpenInKicad,
  onToggleLeft,
  onToggleBottom,
  onToggleRight,
}: TopBarProps) {
  return (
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
            onClick={() => onRestoreSnapshot(latestUndoSnap.id)}
          >
            <RotateCcw size={13} aria-hidden="true" /> Undo
          </button>
        )}
        {activeTab && (
          <>
            <button type="button" className="btn" onClick={onExportPdf}>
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
              onClick={onOpenInKicad}
            >
              <ExternalLink size={13} aria-hidden="true" />{' '}
              {activeTab.kicadOutOfSync ? 'Reload in KiCad' : 'Open in KiCad'}
            </button>
          </>
        )}

        <div className="btn-row" style={{ gap: 4, marginInlineStart: 4 }}>
          <button
            type="button"
            className={`btn btn-icon ${leftOpen ? 'btn-icon-active' : ''}`}
            title="Toggle Left Explorer (Cmd/Ctrl+B)"
            aria-label="Toggle Left Explorer"
            onClick={onToggleLeft}
          >
            <PanelLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`btn btn-icon ${bottomOpen ? 'btn-icon-active' : ''}`}
            title="Toggle Bottom Panel — Problems / KiCad Output / BOM (Cmd/Ctrl+`)"
            aria-label="Toggle Bottom Panel"
            onClick={onToggleBottom}
          >
            <PanelBottom size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`btn btn-icon ${rightOpen ? 'btn-icon-active' : ''}`}
            title="Toggle AI Agent Panel"
            aria-label="Toggle AI Agent Panel"
            onClick={onToggleRight}
          >
            <PanelRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
