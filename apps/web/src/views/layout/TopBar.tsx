import {
  ChevronDown,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  PanelBottom,
  PanelLeft,
  PanelRight,
  RotateCcw,
} from 'lucide-react';
import { useState } from 'react';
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
  onDownloadBomCsv: () => void;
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
  onDownloadBomCsv,
  onOpenInKicad,
  onToggleLeft,
  onToggleBottom,
  onToggleRight,
}: TopBarProps) {
  const [showExportMenu, setShowExportMenu] = useState(false);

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
            {activeTab.kicadOutOfSync ? (
              <span className="badge badge-warn">↻ KiCad needs reload</span>
            ) : activeTab.lockedByKicad ? (
              <span className="badge badge-info">KiCad open</span>
            ) : (
              <span className="badge badge-ok">✓ Synced</span>
            )}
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
            <RotateCcw size={14} aria-hidden="true" /> Undo
          </button>
        )}
        {activeTab && (
          <>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn"
                aria-haspopup="menu"
                aria-expanded={showExportMenu}
                onClick={() => setShowExportMenu((v) => !v)}
              >
                <Download size={14} aria-hidden="true" /> Export
                <ChevronDown size={12} aria-hidden="true" />
              </button>
              {showExportMenu && (
                <div
                  role="menu"
                  className="section-card"
                  style={{
                    position: 'absolute',
                    insetInlineEnd: 0,
                    top: 'calc(100% + 4px)',
                    zIndex: 40,
                    minInlineSize: 185,
                    background: 'var(--bg-elevated)',
                    borderColor: 'var(--control-border)',
                    boxShadow: 'var(--shadow-md)',
                    gap: 4,
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="btn"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      setShowExportMenu(false);
                      onExportPdf();
                    }}
                  >
                    <FileText size={14} aria-hidden="true" /> Export Schematic PDF
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="btn"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      setShowExportMenu(false);
                      onDownloadBomCsv();
                    }}
                  >
                    <FileSpreadsheet size={14} aria-hidden="true" /> Export BOM CSV
                  </button>
                </div>
              )}
            </div>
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
              <ExternalLink size={14} aria-hidden="true" />{' '}
              {activeTab.kicadOutOfSync ? 'Reload in KiCad' : 'Open in KiCad'}
            </button>
          </>
        )}

        <div className="btn-row" style={{ gap: 4, marginInlineStart: 4 }}>
          <button
            type="button"
            className={`btn btn-icon ${leftOpen ? 'btn-icon-active' : ''}`}
            title="Toggle Left Projects Dock (Cmd/Ctrl+B)"
            aria-label="Toggle Left Projects Dock"
            onClick={onToggleLeft}
          >
            <PanelLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`btn btn-icon ${bottomOpen ? 'btn-icon-active' : ''}`}
            title="Toggle Checks & Terminal Drawer (Cmd/Ctrl+`)"
            aria-label="Toggle Checks and Terminal Drawer"
            onClick={onToggleBottom}
          >
            <PanelBottom size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`btn btn-icon ${rightOpen ? 'btn-icon-active' : ''}`}
            title="Toggle AI Assistant Dock"
            aria-label="Toggle AI Assistant Dock"
            onClick={onToggleRight}
          >
            <PanelRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
