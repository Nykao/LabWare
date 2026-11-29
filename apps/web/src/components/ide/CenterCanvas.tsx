import type { InstalledDemoSchematic, ProjectSummary } from '@labware/core';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  Columns2,
  ExternalLink,
  Eye,
  FileCode2,
  FlaskConical,
  Layers,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Square,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveAiRun,
  AiEffortLevel,
  CanvasViewMode,
  GeminiQuotaStatus,
  GeneratePromptPayload,
  OpenSchematicTab,
  PendingArchitecturePlan,
  PendingReviewProposal,
  RetryableAiAction,
} from '../../types/ide';
import { BoardPlacementView } from './BoardPlacementView';
import { BreadboardGuideView } from './BreadboardGuideView';
import { LongRunStatusNotice } from './LongRunStatusNotice';
import { WelcomeScreen } from './WelcomeScreen';

interface CenterCanvasProps {
  tabs: OpenSchematicTab[];
  activePath: string | null;
  viewMode: CanvasViewMode;
  activePcbPath: string | null;
  selectedModel: string;
  selectedEffort: AiEffortLevel;
  projects: ProjectSummary[];
  demos: InstalledDemoSchematic[];
  busy: boolean;
  error: string | null;
  lastFailedAction: RetryableAiAction | null;
  geminiConfigured: boolean;
  geminiQuota: GeminiQuotaStatus;
  onOpenSettings?: () => void;
  onRecheckQuota?: () => void;
  activeAiRun: ActiveAiRun | null;
  pendingArchitecture: PendingArchitecturePlan | null;
  pendingProposal: PendingReviewProposal | null;
  diffViewMode: 'before' | 'after';
  onViewModeChange: (mode: CanvasViewMode) => void;
  onRetryAction: (action: RetryableAiAction) => void;
  onCopyDebugReport: () => Promise<boolean>;
  onDebugWithAi: (errorMessage?: string, failedPrompt?: string) => void;
  onOpenTerminal?: () => void;
  onCancelAiRun: () => void;
  onClearError: () => void;
  onDiffViewModeChange: (mode: 'before' | 'after') => void;
  onApproveArchitecture: (plan: PendingArchitecturePlan, userTweaks?: string) => void;
  onDiscardArchitecture: () => void;
  onApplyProposal: (proposal: PendingReviewProposal) => void;
  onDiscardProposal: (proposal: PendingReviewProposal) => void;
  onReloadAndRerunProposal: (proposal: PendingReviewProposal) => void;
  onSelectTab: (schPath: string) => void;
  onCloseTab: (schPath: string) => void;
  onOpenNewProjectPrompt: () => void;
  onCreateProject: (name: string) => void;
  onCloneProject: (params: {
    repoUrl: string;
    name?: string;
    branch?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onOpenSchematic: (schPath: string) => void;
  onGenerateFromPrompt: (payload: GeneratePromptPayload) => void;
  onZoomChange: (schPath: string, nextZoom: number) => void;
  onSheetChange: (schPath: string, idx: number) => void;
  onRefreshTab: (schPath: string) => void;
  onOpenInPcbnew: () => void;
}

export function CenterCanvas({
  tabs,
  activePath,
  viewMode,
  activePcbPath,
  selectedModel,
  selectedEffort,
  projects,
  demos,
  busy,
  error,
  lastFailedAction,
  geminiConfigured,
  geminiQuota,
  onOpenSettings,
  onRecheckQuota,
  activeAiRun,
  pendingArchitecture,
  pendingProposal,
  diffViewMode,
  onViewModeChange: _onViewModeChange,
  onRetryAction,
  onCopyDebugReport,
  onDebugWithAi,
  onOpenTerminal,
  onCancelAiRun,
  onClearError,
  onDiffViewModeChange,
  onApproveArchitecture,
  onDiscardArchitecture,
  onApplyProposal,
  onDiscardProposal,
  onReloadAndRerunProposal,
  onSelectTab,
  onCloseTab,
  onOpenNewProjectPrompt,
  onCreateProject,
  onCloneProject,
  onOpenSchematic,
  onGenerateFromPrompt,
  onZoomChange,
  onSheetChange,
  onRefreshTab,
  onOpenInPcbnew,
}: CenterCanvasProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [showBetaMenu, setShowBetaMenu] = useState(false);
  const [selectedPartRef, setSelectedPartRef] = useState('');
  const tabButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  // Real KiCad PCB Mode SVG state (notes.md lines 92 & 104)
  const [pcbSvgData, setPcbSvgData] = useState<{
    pcbPath: string;
    svg: string;
    durationMs: number;
    boardWidthMm?: number;
    boardHeightMm?: number;
    footprintCount?: number;
    netCount?: number;
    padCount?: number;
  } | null>(null);
  const [pcbLoading, setPcbLoading] = useState(false);
  const [pcbError, setPcbError] = useState<string | null>(null);

  // Smooth CAD Mouse-Wheel Zoom + Click-and-Drag Pan (notes.md #46)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const schematicViewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeAiRun) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, (Date.now() - activeAiRun.startedAtMs) / 1000));
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [activeAiRun]);

  const activeTab = tabs.find((t) => t.schPath === activePath) ?? null;

  const loadPcbSvg = useCallback(
    async (forceRegenerate = false) => {
      if (!activeTab) return;
      setPcbLoading(true);
      setPcbError(null);
      try {
        if (forceRegenerate) {
          const res = await fetch('/api/projects/pcb/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              schPath: activeTab.schPath,
              pcbPath: activePcbPath || undefined,
              force: true,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as typeof pcbSvgData & {
            error?: string;
          };
          if (!res.ok || !data.svg) {
            throw new Error(data.error ?? `PCB layout generation failed (HTTP ${res.status})`);
          }
          setPcbSvgData(data);
        } else {
          const params = new URLSearchParams({ schPath: activeTab.schPath });
          if (activePcbPath) params.set('pcbPath', activePcbPath);
          const res = await fetch(`/api/projects/pcb/svg?${params.toString()}`, {
            cache: 'no-store',
          });
          const data = (await res.json().catch(() => ({}))) as typeof pcbSvgData & {
            error?: string;
          };
          if (!res.ok || !data.svg) {
            throw new Error(data.error ?? `Could not render PCB SVG (HTTP ${res.status})`);
          }
          setPcbSvgData(data);
        }
      } catch (err) {
        setPcbError(err instanceof Error ? err.message : String(err));
      } finally {
        setPcbLoading(false);
      }
    },
    [activeTab?.schPath, activePcbPath],
  );

  useEffect(() => {
    if (viewMode === 'pcb' && activeTab) {
      void loadPcbSvg(false);
    }
  }, [viewMode, activeTab?.schPath, activeTab?.sha256, activePcbPath, loadPcbSvg]);

  // Reset pan smoothly when switching schematics, sheets, or view mode
  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [activeTab?.schPath, activeTab?.activeSheetIdx, viewMode]);

  // Attach non-passive mouse-wheel zoom directly on the schematic viewport (notes.md #46)
  useEffect(() => {
    const el = schematicViewportRef.current;
    if (!el || !activeTab) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaY < 0 ? 12 : -12;
      const nextZoom = Math.max(25, Math.min(400, Math.round(activeTab.zoomPct + step)));
      if (nextZoom !== activeTab.zoomPct) {
        onZoomChange(activeTab.schPath, nextZoom);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeTab?.schPath, activeTab?.zoomPct, onZoomChange]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeTab) return;
    if (e.button !== 0 && e.button !== 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    panStartRef.current = { x: e.clientX, y: e.clientY, origX: pan.x, origY: pan.y };
    setIsPanning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({ x: panStartRef.current.origX + dx, y: panStartRef.current.origY + dy });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panStartRef.current) return;
    panStartRef.current = null;
    setIsPanning(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
  };

  const resetView = () => {
    if (!activeTab) return;
    setPan({ x: 0, y: 0 });
    onZoomChange(activeTab.schPath, 100);
  };

  const fitToViewport = () => {
    if (!activeTab) return;
    const viewport = schematicViewportRef.current;
    const svgEl = viewport?.querySelector('svg');
    setPan({ x: 0, y: 0 });
    if (!viewport || !svgEl) {
      onZoomChange(activeTab.schPath, 100);
      return;
    }
    const vb = svgEl.viewBox?.baseVal;
    const rect = viewport.getBoundingClientRect();
    const availW = Math.max(240, rect.width - 48);
    const availH = Math.max(200, rect.height - 64);
    if (vb && vb.width > 0 && vb.height > 0) {
      const aspect = vb.width / vb.height;
      // Paper width at 100% equals availW; height at zoom z% is (availW * z/100) / aspect
      const maxZoomByHeight = Math.floor(((availH * aspect) / availW) * 100);
      const bestZoom = Math.max(40, Math.min(180, Math.min(100, maxZoomByHeight)));
      onZoomChange(activeTab.schPath, bestZoom);
    } else {
      onZoomChange(activeTab.schPath, 95);
    }
  };

  const nudgePan = (dx: number, dy: number) => {
    setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  };

  const handleCloseTabWithFocus = (tabIdx: number, schPath: string) => {
    const remaining = tabs.filter((t) => t.schPath !== schPath);
    const fallbackTab = remaining[Math.min(tabIdx, remaining.length - 1)];
    onCloseTab(schPath);
    if (fallbackTab) {
      requestAnimationFrame(() => {
        tabButtonRefs.current.get(fallbackTab.schPath)?.focus();
      });
    }
  };
  const activeProposal =
    activeTab && pendingProposal && pendingProposal.schPath === activeTab.schPath
      ? pendingProposal
      : null;

  const displayedSvgFiles =
    activeProposal && diffViewMode === 'after' && activeProposal.afterSvg.files.length > 0
      ? activeProposal.afterSvg.files
      : activeTab?.svg.files ?? [];

  const currentSvg = activeTab
    ? displayedSvgFiles[activeTab.activeSheetIdx] ?? displayedSvgFiles[0]
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minBlockSize: 0 }}>
      {/* Multi-Tab Editor Bar (WCAG-compliant sibling select + 24x24 keyboard close) */}
      <div className="editor-tabbar" role="tablist" aria-label="Open KiCad schematics">
        {tabs.map((tab, tabIdx) => {
          const isActive = tab.schPath === activePath;
          const totalErrs = tab.validation.errorCount;
          const statusIcon =
            totalErrs > 0 ? '✕' : tab.kicadOutOfSync ? '↻' : tab.lockedByKicad ? '⚠' : '✓';
          const statusColor =
            totalErrs > 0
              ? 'var(--err)'
              : tab.kicadOutOfSync || tab.lockedByKicad
                ? 'var(--warn)'
                : 'var(--ok)';
          const statusLabel =
            totalErrs > 0
              ? `${totalErrs} check issue${totalErrs === 1 ? '' : 's'}`
              : tab.kicadOutOfSync
                ? 'KiCad needs reload'
                : tab.lockedByKicad
                  ? 'Open in KiCad'
                  : 'Electrical checks passed';

          return (
            <div
              key={tab.schPath}
              className={`editor-tab-wrap ${isActive ? 'editor-tab-wrap-active' : ''}`}
            >
              <button
                ref={(el) => {
                  tabButtonRefs.current.set(tab.schPath, el);
                }}
                type="button"
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                className={`editor-tab ${isActive ? 'editor-tab-active' : ''}`}
                onClick={() => onSelectTab(tab.schPath)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    const next = tabs[(tabIdx + 1) % tabs.length];
                    if (next) {
                      onSelectTab(next.schPath);
                      tabButtonRefs.current.get(next.schPath)?.focus();
                    }
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    const prev = tabs[(tabIdx - 1 + tabs.length) % tabs.length];
                    if (prev) {
                      onSelectTab(prev.schPath);
                      tabButtonRefs.current.get(prev.schPath)?.focus();
                    }
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    const first = tabs[0];
                    if (first) {
                      onSelectTab(first.schPath);
                      tabButtonRefs.current.get(first.schPath)?.focus();
                    }
                  } else if (e.key === 'End') {
                    e.preventDefault();
                    const last = tabs[tabs.length - 1];
                    if (last) {
                      onSelectTab(last.schPath);
                      tabButtonRefs.current.get(last.schPath)?.focus();
                    }
                  }
                }}
                title={`${tab.name}.kicad_sch — ${statusLabel} (${tab.schPath})`}
              >
                <span
                  aria-hidden="true"
                  style={{ color: statusColor, fontWeight: 700, fontSize: '0.78rem' }}
                >
                  {statusIcon}
                </span>
                <FileCode2 size={14} aria-hidden="true" />
                <span>{tab.name}.kicad_sch</span>
                <span className="sr-only"> ({statusLabel})</span>
              </button>
              <button
                type="button"
                aria-label={`Close ${tab.name}.kicad_sch`}
                title={`Close ${tab.name}.kicad_sch`}
                className="tab-close"
                onClick={() => handleCloseTabWithFocus(tabIdx, tab.schPath)}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="editor-tab-add"
          aria-label="Start a new design or open schematic"
          title="Start a new design or open another schematic"
          onClick={onOpenNewProjectPrompt}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>

      {/* Active Tab Toolbar */}
      {activeTab && (
        <div className="canvas-toolbar" role="toolbar" aria-label="Schematic canvas tools">
          <div className="btn-row">
            {activeTab.svg.files.length > 1 && (
              <select
                id="canvas-sheet-select"
                name="schematicSheet"
                aria-label="Schematic sheet"
                className="select-sm"
                style={{ inlineSize: 'auto' }}
                value={activeTab.activeSheetIdx}
                onChange={(e) => onSheetChange(activeTab.schPath, Number(e.target.value))}
              >
                {activeTab.svg.files.map((f, idx) => (
                  <option key={f.name} value={idx}>
                    Sheet: {f.name}
                  </option>
                ))}
              </select>
            )}

            {/* Find Part quick lookup */}
            {(() => {
              const nonPowerParts = activeTab.symbols.filter((s) => !s.isPower);
              const foundPart = selectedPartRef
                ? nonPowerParts.find((p) => p.ref === selectedPartRef) ?? null
                : null;
              return (
                <>
                  <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                    <Search
                      size={13}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        insetInlineStart: 8,
                        color: 'var(--text-muted)',
                        pointerEvents: 'none',
                      }}
                    />
                    <select
                      id="canvas-find-part"
                      name="findPart"
                      aria-label="Find part in schematic"
                      className="select-sm"
                      style={{
                        inlineSize: 'auto',
                        minInlineSize: 130,
                        maxInlineSize: 190,
                        paddingInlineStart: 26,
                      }}
                      value={selectedPartRef}
                      onChange={(e) => setSelectedPartRef(e.target.value)}
                    >
                      <option value="">Find part ({nonPowerParts.length})…</option>
                      {nonPowerParts.map((p) => (
                        <option key={p.ref} value={p.ref}>
                          {p.ref} · {p.value}
                        </option>
                      ))}
                    </select>
                  </div>
                  {foundPart && (
                    <span className="badge badge-info mono">
                      {foundPart.ref} ({foundPart.value}) · {foundPart.libId.split(':')[1] ?? foundPart.libId}
                      <button
                        type="button"
                        aria-label="Clear selected part"
                        style={{
                          border: 0,
                          background: 'transparent',
                          color: 'inherit',
                          cursor: 'pointer',
                          padding: 0,
                          display: 'inline-flex',
                        }}
                        onClick={() => setSelectedPartRef('')}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </span>
                  )}
                </>
              );
            })()}

            <span className="muted" title={`Rendered via kicad-cli in ${activeTab.svg.durationMs} ms`}>
              <strong>{activeTab.symbols.filter((s) => !s.isPower).length}</strong> parts ·{' '}
              <strong>{activeTab.wireCount}</strong> wires
            </span>
            {activeTab.lastSyncNote && (
              <span className="badge badge-ok">{activeTab.lastSyncNote}</span>
            )}
          </div>

          <div className="btn-row">
            {/* Compact Beta Modes menu (keeps active schematic toolbar uncluttered) */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn"
                aria-haspopup="menu"
                aria-expanded={showBetaMenu}
                title="Paused beta workspace modes (Board Preview, PCB Mode, Breadboard)"
                onClick={() => setShowBetaMenu((v) => !v)}
              >
                <FlaskConical size={13} aria-hidden="true" />
                <span>Beta</span>
                <ChevronDown size={12} aria-hidden="true" />
              </button>
              {showBetaMenu && (
                <div
                  role="menu"
                  className="section-card"
                  style={{
                    position: 'absolute',
                    insetInlineEnd: 0,
                    top: 'calc(100% + 4px)',
                    zIndex: 30,
                    minInlineSize: 220,
                    background: 'var(--bg-elevated)',
                    borderColor: 'var(--control-border)',
                    boxShadow: 'var(--shadow-md)',
                    gap: 4,
                  }}
                >
                  <div className="muted" style={{ fontSize: '0.74rem', padding: '2px 4px' }}>
                    Paused while core schematic workflows mature:
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    disabled
                    className="btn"
                    style={{ justifyContent: 'flex-start', opacity: 0.55 }}
                  >
                    <Columns2 size={13} aria-hidden="true" /> Board Preview (Paused)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled
                    className="btn"
                    style={{ justifyContent: 'flex-start', opacity: 0.55 }}
                  >
                    <Layers size={13} aria-hidden="true" /> PCB Mode (Paused)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled
                    className="btn"
                    style={{ justifyContent: 'flex-start', opacity: 0.55 }}
                  >
                    <Wrench size={13} aria-hidden="true" /> Breadboard Guide (Paused)
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn btn-icon"
              aria-label="Refresh schematic from disk"
              title="Refresh schematic from disk"
              disabled={busy}
              onClick={() => onRefreshTab(activeTab.schPath)}
            >
              <RefreshCw size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Zoom out"
              title="Zoom out (-)"
              onClick={() => onZoomChange(activeTab.schPath, Math.max(25, activeTab.zoomPct - 20))}
            >
              <ZoomOut size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn mono"
              title="Reset zoom to 100% and recenter (0)"
              onClick={resetView}
            >
              {activeTab.zoomPct}%
            </button>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Zoom in"
              title="Zoom in (+)"
              onClick={() => onZoomChange(activeTab.schPath, Math.min(400, activeTab.zoomPct + 20))}
            >
              <ZoomIn size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn"
              title="Fit entire schematic cleanly inside viewport (F)"
              onClick={fitToViewport}
            >
              <Maximize2 size={14} aria-hidden="true" /> Fit
            </button>
          </div>
        </div>
      )}

      {/* Review-First Before/After Real KiCad SVG Diff Banner */}
      {activeTab && activeProposal && (
        <div className="review-diff-bar">
          <div className="btn-row">
            <span className="badge badge-info">
              <Eye size={11} aria-hidden="true" /> Review Diff
            </span>
            <div
              className="btn-row"
              role="group"
              aria-label="Toggle Before and After KiCad SVG preview"
              style={{
                background: 'var(--bg-app)',
                padding: 2,
                borderRadius: 'var(--radius-xs)',
                border: '1px solid var(--border-strong)',
                gap: 2,
              }}
            >
              <button
                type="button"
                className={`tab-pill ${diffViewMode === 'before' ? 'tab-pill-active' : ''}`}
                onClick={() => onDiffViewModeChange('before')}
              >
                Before (Current Disk)
              </button>
              <button
                type="button"
                className={`tab-pill ${diffViewMode === 'after' ? 'tab-pill-active' : ''}`}
                onClick={() => onDiffViewModeChange('after')}
              >
                After (Proposed Edit)
              </button>
            </div>
            <span
              className={`badge ${
                activeProposal.afterErrorCount === 0 ? 'badge-ok' : 'badge-warn'
              }`}
            >
              ERC: {activeProposal.beforeErrorCount} → {activeProposal.afterErrorCount} err
            </span>
            {activeProposal.changes.length > 0 && (
              <span className="mono muted" style={{ fontSize: '0.71rem' }}>
                {activeProposal.changes[0]}
                {activeProposal.changes.length > 1
                  ? ` (+${activeProposal.changes.length - 1} more)`
                  : ''}
              </span>
            )}
          </div>

          <div className="btn-row">
            {activeProposal.staleConflict ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => onReloadAndRerunProposal(activeProposal)}
              >
                <RefreshCw size={12} aria-hidden="true" /> Reload Latest &amp; Re-run
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => onApplyProposal(activeProposal)}
              >
                <Check size={12} aria-hidden="true" /> Apply to Schematic
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => onDiscardProposal(activeProposal)}
            >
              <X size={12} aria-hidden="true" /> Discard
            </button>
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <div className="canvas-viewport">
        {/* Immediate Welcome Replacement: Live LLM Step-by-Step Execution Canvas (notes.md lines 90-93) */}
        {!activeTab && activeAiRun && activeAiRun.kind === 'generate' && !pendingArchitecture ? (
          <div className="welcome-card" style={{ maxInlineSize: 720 }}>
            <div className="row-between" style={{ gap: 10 }}>
              <div className="btn-row" style={{ gap: 8 }}>
                <Loader2 size={18} className="spin-icon" style={{ color: 'var(--accent)' }} />
                <h1 style={{ fontSize: '1.15rem', margin: 0 }}>Building Real KiCad Schematic…</h1>
              </div>
              <div className="btn-row" style={{ gap: 6 }}>
                <span className="badge badge-info mono">{elapsedSec.toFixed(1)}s</span>
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ fontSize: '0.72rem', padding: '3px 9px' }}
                  onClick={onCancelAiRun}
                >
                  <Square size={11} aria-hidden="true" /> Stop
                </button>
              </div>
            </div>

            <div className="section-card" style={{ gap: 8 }}>
              <div className="muted" style={{ fontSize: '0.76rem' }}>
                <strong>Prompt:</strong> {activeAiRun.prompt}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                {activeAiRun.stages.length === 0 ? (
                  <div className="muted mono" style={{ fontSize: '0.74rem' }}>
                    … Starting synthesis pipeline…
                  </div>
                ) : (
                  activeAiRun.stages.map((st, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        padding: '6px 9px',
                        borderRadius: 'var(--radius-xs)',
                        background: 'var(--bg-app)',
                        border: `1px solid ${st.status === 'done' ? 'var(--border-subtle)' : 'var(--accent)'}`,
                      }}
                    >
                      {st.status === 'done' ? (
                        <CheckCircle2
                          size={14}
                          style={{ color: 'var(--ok)', flexShrink: 0, marginTop: 1 }}
                          aria-hidden="true"
                        />
                      ) : (
                        <Loader2
                          size={14}
                          className="spin-icon"
                          style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 1 }}
                          aria-hidden="true"
                        />
                      )}
                      <div style={{ flex: 1 }}>
                        <div className="row-between">
                          <strong style={{ fontSize: '0.77rem' }}>{st.stage}</strong>
                          {st.durationMs !== undefined && (
                            <span className="mono muted" style={{ fontSize: '0.69rem' }}>
                              {(st.durationMs / 1000).toFixed(1)}s
                            </span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>
                          {st.detail}
                        </div>
                      </div>
                    </div>
                  ))
                )}

                {activeAiRun.repairs.map((rp) => (
                  <div
                    key={rp.attempt}
                    className="mono"
                    style={{
                      fontSize: '0.72rem',
                      color: 'var(--warn)',
                      padding: '5px 8px',
                      background: 'var(--bg-app)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    ↻ ERC Repair {rp.attempt}/{rp.maxAttempts} ({rp.errorCount} err): {rp.summary}
                  </div>
                ))}
              </div>
              <LongRunStatusNotice
                run={activeAiRun}
                elapsedSec={elapsedSec}
                onOpenTerminal={onOpenTerminal}
                onCancelAiRun={onCancelAiRun}
              />
            </div>

            <div className="muted" style={{ fontSize: '0.72rem' }}>
              Your schematic will open here automatically once KiCad ERC and preview rendering
              finish. You can safely reload this window and LabWare will recover this live run.
            </div>
          </div>
        ) : !activeTab ? (
          <WelcomeScreen
            projects={projects}
            demos={demos}
            busy={busy}
            error={error}
            lastFailedAction={lastFailedAction}
            geminiConfigured={geminiConfigured}
            geminiQuota={geminiQuota}
            activeAiRun={activeAiRun}
            elapsedSec={elapsedSec}
            pendingArchitecture={pendingArchitecture}
            onOpenSettings={onOpenSettings}
            onRecheckQuota={onRecheckQuota}
            onRetryAction={onRetryAction}
            onCopyDebugReport={onCopyDebugReport}
            onDebugWithAi={onDebugWithAi}
            onOpenTerminal={onOpenTerminal}
            onCancelAiRun={onCancelAiRun}
            onClearError={onClearError}
            onApproveArchitecture={onApproveArchitecture}
            onDiscardArchitecture={onDiscardArchitecture}
            onCreateProject={onCreateProject}
            onCloneProject={onCloneProject}
            onOpenSchematic={onOpenSchematic}
            onGenerateFromPrompt={onGenerateFromPrompt}
          />
        ) : viewMode === 'pcb' ? (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minBlockSize: 0 }}>
            <div
              className="row-between"
              style={{
                padding: '6px 12px',
                borderBottom: '1px solid var(--border-subtle)',
                background: 'var(--bg-elevated)',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <div className="btn-row" style={{ gap: 6 }}>
                <Layers size={14} style={{ color: 'var(--ok)' }} aria-hidden="true" />
                <strong style={{ fontSize: '0.78rem' }}>
                  KiCad PCB Layout —{' '}
                  {pcbSvgData?.pcbPath
                    ? pcbSvgData.pcbPath.split(/[\\/]/).pop()
                    : `${activeTab.name}.kicad_pcb`}
                </strong>
                {pcbSvgData?.boardWidthMm && pcbSvgData?.boardHeightMm && (
                  <span className="badge badge-muted mono">
                    {pcbSvgData.boardWidthMm} × {pcbSvgData.boardHeightMm} mm
                  </span>
                )}
                {pcbSvgData?.footprintCount !== undefined && (
                  <span className="badge badge-ok mono">
                    {pcbSvgData.footprintCount} footprints · {pcbSvgData.netCount ?? 0} nets
                  </span>
                )}
              </div>
              <div className="btn-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: '0.71rem', padding: '3px 8px' }}
                  disabled={pcbLoading}
                  onClick={() => void loadPcbSvg(true)}
                >
                  {pcbLoading ? (
                    <Loader2 size={12} className="spin-icon" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={12} aria-hidden="true" />
                  )}{' '}
                  Sync Layout from Schematic
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ fontSize: '0.71rem', padding: '3px 9px' }}
                  onClick={onOpenInPcbnew}
                >
                  <ExternalLink size={12} aria-hidden="true" /> Open in KiCad PCB Editor
                </button>
              </div>
            </div>

            {pcbError ? (
              <div style={{ padding: 16 }}>
                <div className="banner-err" style={{ flexDirection: 'column', gap: 6 }}>
                  <div>
                    <strong>PCB render failed:</strong> {pcbError}
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void loadPcbSvg(true)}
                    >
                      <RefreshCw size={12} aria-hidden="true" /> Generate Starter PCB &amp; Retry
                    </button>
                  </div>
                </div>
              </div>
            ) : pcbLoading && !pcbSvgData ? (
              <div className="muted" style={{ margin: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
                <Loader2 size={15} className="spin-icon" aria-hidden="true" /> Generating real
                KiCad .kicad_pcb layout &amp; rendering via kicad-cli…
              </div>
            ) : pcbSvgData ? (
              <div
                ref={schematicViewportRef}
                className={`schematic-pan-surface ${isPanning ? 'is-panning' : ''}`}
                title="Scroll mouse wheel to zoom · Drag to pan · Double-click to reset view"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={resetView}
              >
                <div
                  className="canvas-paper"
                  style={{
                    inlineSize: `${activeTab.zoomPct}%`,
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
                    background: '#11161c',
                  }}
                >
                  <div dangerouslySetInnerHTML={{ __html: pcbSvgData.svg }} />
                </div>
                <div className="canvas-nav-hint" aria-hidden="true">
                  Real KiCad PCB SVG ({pcbSvgData.durationMs} ms) · Scroll to zoom · Drag to pan
                </div>
              </div>
            ) : null}
          </div>
        ) : currentSvg ? (
          <div
            className={`canvas-split-layout ${
              viewMode === 'board-preview' || viewMode === 'breadboard' ? 'canvas-split-active' : ''
            }`}
          >
            <div
              ref={schematicViewportRef}
              tabIndex={0}
              role="region"
              aria-label={`Schematic canvas for ${activeTab.name}. Use arrow keys to pan, plus and minus to zoom, F to fit, 0 to reset.`}
              className={`schematic-pan-surface ${isPanning ? 'is-panning' : ''}`}
              title="Scroll mouse wheel to zoom · Drag or use Arrow keys to pan · Double-click to reset view"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onDoubleClick={resetView}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  nudgePan(48, 0);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  nudgePan(-48, 0);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  nudgePan(0, 48);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  nudgePan(0, -48);
                } else if (e.key === '+' || e.key === '=') {
                  e.preventDefault();
                  onZoomChange(activeTab.schPath, Math.min(400, activeTab.zoomPct + 20));
                } else if (e.key === '-') {
                  e.preventDefault();
                  onZoomChange(activeTab.schPath, Math.max(25, activeTab.zoomPct - 20));
                } else if (e.key === '0') {
                  e.preventDefault();
                  resetView();
                } else if (e.key.toLowerCase() === 'f') {
                  e.preventDefault();
                  fitToViewport();
                }
              }}
            >
              <div
                className="canvas-paper"
                style={{
                  inlineSize: `${activeTab.zoomPct}%`,
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
                  borderColor:
                    activeProposal && diffViewMode === 'after'
                      ? 'var(--accent)'
                      : 'var(--border-strong)',
                  boxShadow:
                    activeProposal && diffViewMode === 'after'
                      ? '0 0 0 2px var(--accent-soft)'
                      : undefined,
                }}
              >
                <div dangerouslySetInnerHTML={{ __html: currentSvg.svg }} />
              </div>
              <div
                className="btn-row"
                role="group"
                aria-label="Single-pointer canvas pan controls"
                style={{
                  position: 'absolute',
                  insetBlockEnd: 12,
                  insetInlineEnd: 12,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--control-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 3,
                  gap: 2,
                  boxShadow: 'var(--shadow-sm)',
                }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ inlineSize: 28, blockSize: 28, border: 0 }}
                  aria-label="Pan left"
                  title="Pan left"
                  onClick={() => nudgePan(64, 0)}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ inlineSize: 28, blockSize: 28, border: 0 }}
                  aria-label="Pan up"
                  title="Pan up"
                  onClick={() => nudgePan(0, 64)}
                >
                  <ArrowUp size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ inlineSize: 28, blockSize: 28, border: 0 }}
                  aria-label="Pan down"
                  title="Pan down"
                  onClick={() => nudgePan(0, -64)}
                >
                  <ArrowDown size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ inlineSize: 28, blockSize: 28, border: 0 }}
                  aria-label="Pan right"
                  title="Pan right"
                  onClick={() => nudgePan(-64, 0)}
                >
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
              <div className="canvas-nav-hint" aria-hidden="true">
                Scroll to zoom · Drag or Arrow keys to pan · F to fit
              </div>
            </div>

            {viewMode === 'board-preview' && (
              <BoardPlacementView
                schPath={activeTab.schPath}
                sha256={activeTab.sha256}
                aiThinking={Boolean(activeAiRun)}
                proposalActive={Boolean(activeProposal)}
                onOpenInPcbnew={onOpenInPcbnew}
              />
            )}

            {viewMode === 'breadboard' && (
              <BreadboardGuideView
                schPath={activeTab.schPath}
                projectName={activeTab.name}
                sha256={activeTab.sha256}
                symbols={activeTab.symbols}
                selectedModel={selectedModel}
                selectedEffort={selectedEffort}
              />
            )}
          </div>
        ) : (
          <div className="muted" style={{ margin: 'auto' }}>
            No SVG output available for this schematic.
          </div>
        )}
      </div>
    </div>
  );
}
