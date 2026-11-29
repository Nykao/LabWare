import type { InstalledDemoSchematic, ProjectSummary } from '@labware/core';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Columns2,
  ExternalLink,
  Eye,
  FileCode2,
  FlaskConical,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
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
  InlineImageAttachment,
  OpenSchematicTab,
  PendingArchitecturePlan,
  PendingReviewProposal,
  RetryableAiAction,
} from '../../types/ide';
import { BoardPlacementView } from './BoardPlacementView';
import { BreadboardGuideView } from './BreadboardGuideView';
import { LongRunStatusNotice } from './LongRunStatusNotice';

const EXAMPLE_PROMPTS = [
  'Voltage divider from 12V to 3.3V for an ADC input with a 100nF filter capacitor',
  'ESP32-S3 with BME280 I2C sensor and a 330 ohm status LED',
  'Arduino Uno driving a 12V DC motor via N-MOSFET with a flyback diode',
  'Dim a 230V AC lamp with an ESP32',
];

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
  onViewModeChange,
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
  onOpenSchematic,
  onGenerateFromPrompt,
  onZoomChange,
  onSheetChange,
  onRefreshTab,
  onOpenInPcbnew,
}: CenterCanvasProps) {
  const [welcomePrompt, setWelcomePrompt] = useState('');
  const [welcomeSpecUrl, setWelcomeSpecUrl] = useState('');
  const [welcomeBom, setWelcomeBom] = useState('');
  const [welcomeImage, setWelcomeImage] = useState<InlineImageAttachment | null>(null);
  const [showContextInputs, setShowContextInputs] = useState(false);
  const [planFirst, setPlanFirst] = useState(false);
  const [archTweaksDraft, setArchTweaksDraft] = useState('');
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const [welcomeNewName, setWelcomeNewName] = useState('');
  const [welcomePath, setWelcomePath] = useState('');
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

  const handleWelcomeImagePick = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return;
      setWelcomeImage({
        mimeType: file.type || 'image/png',
        dataBase64: dataUrl.slice(commaIdx + 1),
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const submitWelcomeGenerate = () => {
    if (!welcomePrompt.trim() || busy) return;
    setArchTweaksDraft('');
    onGenerateFromPrompt({
      prompt: welcomePrompt.trim(),
      specUrl: welcomeSpecUrl.trim() || undefined,
      bomText: welcomeBom.trim() || undefined,
      image: welcomeImage ?? undefined,
      planFirst,
    });
  };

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
          <div className="welcome-card">
            {error && lastFailedAction && (
              <div className="banner-err" role="alert" style={{ flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start' }}>
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                  <div style={{ fontSize: '0.78rem', lineHeight: 1.45 }}>
                    <strong>Last generation failed:</strong> {error}
                  </div>
                </div>
                <div className="btn-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => {
                      onClearError();
                      onRetryAction(lastFailedAction);
                    }}
                  >
                    <RefreshCw size={12} aria-hidden="true" /> Restart / Retry
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      onDebugWithAi(
                        error,
                        lastFailedAction.kind === 'generate'
                          ? lastFailedAction.payload.prompt
                          : lastFailedAction.prompt,
                      )
                    }
                  >
                    <Bug size={12} aria-hidden="true" /> Debug with AI
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void onCopyDebugReport()}
                  >
                    <ClipboardCopy size={12} aria-hidden="true" /> Copy Debug Report
                  </button>
                  <button type="button" className="btn" onClick={onClearError}>
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            <div>
              <h1>LabWare IDE for KiCad</h1>
              <p className="muted" style={{ margin: '6px 0 0' }}>
                Describe a circuit in plain language to generate a real, ERC-validated native KiCad{' '}
                <code>.kicad_sch</code> schematic, or open existing schematics side-by-side in tabs.
              </p>
            </div>

            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <Sparkles size={15} aria-hidden="true" /> Start a circuit from prompt
                </span>
                <button
                  type="button"
                  className={`badge ${
                    geminiQuota.exhausted
                      ? 'badge-quota-err'
                      : geminiQuota.warning
                        ? 'badge-warn'
                        : geminiConfigured
                          ? 'badge-ok'
                          : 'badge-quota-err'
                  }`}
                  style={{ border: 0, cursor: 'pointer' }}
                  title={
                    geminiQuota.exhausted
                      ? geminiQuota.reason || 'Gemini quota reached — click to open Settings and switch API key'
                      : geminiQuota.warning
                        ? geminiQuota.reason || 'Approaching Gemini rate or quota limit'
                        : geminiConfigured
                          ? 'Gemini API verified ready'
                          : 'GEMINI_API_KEY not set — click to configure in Settings'
                  }
                  onClick={() => onOpenSettings?.()}
                >
                  {geminiQuota.state === 'auth_error'
                    ? '✕ Invalid Gemini API Key'
                    : geminiQuota.exhausted
                      ? '✕ Gemini Quota Exceeded — Update Key'
                      : geminiQuota.warning
                        ? '⚠ Gemini Nearing Limit'
                        : geminiConfigured
                          ? '✓ Live Gemini Ready'
                          : '✕ GEMINI_API_KEY Unset'}
                </button>
              </div>
              {geminiQuota.exhausted && (
                <div
                  className="banner-err"
                  role="alert"
                  style={{ flexDirection: 'column', gap: 6, fontSize: '0.8rem' }}
                >
                  <div>
                    <strong>
                      {geminiQuota.state === 'auth_error'
                        ? 'Invalid Gemini API Key:'
                        : 'Gemini API Quota Exhausted:'}
                    </strong>{' '}
                    {geminiQuota.reason ||
                      `Your current API key reached its token/rate limit (${geminiQuota.updatedAt ?? 'recent'}). You cannot run AI generation until you switch keys or quota resets.`}
                  </div>
                  <div className="btn-row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onOpenSettings?.()}
                    >
                      Open Settings &amp; Switch Key
                    </button>
                    {onRecheckQuota && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={onRecheckQuota}
                      >
                        <RefreshCw size={13} aria-hidden="true" /> Re-check Quota
                      </button>
                    )}
                  </div>
                </div>
              )}
              {!geminiQuota.exhausted && geminiQuota.warning && (
                <div className="banner-info" role="status" style={{ fontSize: '0.78rem' }}>
                  <strong>⚠ Early Quota Warning:</strong>{' '}
                  {geminiQuota.reason || 'High recent API usage — approaching Gemini rate/quota limit.'}
                </div>
              )}
              <textarea
                id="welcome-generate-prompt"
                name="welcomePrompt"
                aria-label="Describe a circuit to generate"
                className="composer-box"
                rows={3}
                value={welcomePrompt}
                disabled={busy}
                onChange={(e) => setWelcomePrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && welcomePrompt.trim() && !busy) {
                    e.preventDefault();
                    submitWelcomeGenerate();
                  }
                }}
                placeholder="e.g. ESP32-S3 with BME280 I2C sensor and a 330 ohm status LED… (Enter to generate, Shift+Enter for new line)"
              />

              {/* Multimodal Reference Image / Spec URL / BOM Drawer (notes.md #20-22) */}
              <div className="btn-row">
                <input
                  ref={imgInputRef}
                  id="welcome-reference-image"
                  name="welcomeReferenceImage"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleWelcomeImagePick(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: '0.71rem', padding: '3px 8px' }}
                  disabled={busy}
                  onClick={() => imgInputRef.current?.click()}
                >
                  <ImagePlus size={12} aria-hidden="true" />{' '}
                  {welcomeImage ? `Image: ${welcomeImage.name}` : 'Attach Schematic Image'}
                </button>
                {welcomeImage && (
                  <button
                    type="button"
                    className="btn btn-icon"
                    title="Remove image"
                    onClick={() => setWelcomeImage(null)}
                  >
                    <X size={11} />
                  </button>
                )}
                <button
                  type="button"
                  className={`btn ${showContextInputs ? 'btn-icon-active' : ''}`}
                  style={{ fontSize: '0.71rem', padding: '3px 8px' }}
                  disabled={busy}
                  onClick={() => setShowContextInputs((v) => !v)}
                >
                  <Link2 size={12} aria-hidden="true" /> Spec URL / Parts BOM
                </button>
              </div>

              {showContextInputs && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <input
                    id="welcome-spec-url"
                    name="welcomeSpecUrl"
                    aria-label="Specification or datasheet URL"
                    type="url"
                    className="input-sm input-mono"
                    value={welcomeSpecUrl}
                    disabled={busy}
                    onChange={(e) => setWelcomeSpecUrl(e.target.value)}
                    placeholder="Optional spec / datasheet URL (https://…)"
                  />
                  <textarea
                    id="welcome-parts-bom"
                    name="welcomePartsBom"
                    aria-label="Parts BOM"
                    className="composer-box"
                    rows={2}
                    value={welcomeBom}
                    disabled={busy}
                    onChange={(e) => setWelcomeBom(e.target.value)}
                    placeholder="Optional parts BOM (e.g. ESP32, BME280, SSD1306, 330R, Red LED — suggest alternatives for missing parts)…"
                  />
                </div>
              )}

              <div className="row-between">
                <label
                  htmlFor="welcome-plan-first"
                  className="btn-row muted"
                  style={{ cursor: 'pointer', fontSize: '0.72rem', gap: 5, flexWrap: 'nowrap' }}
                  title="Review System Architecture (MCU, voltage domains, ICs, support passives & tradeoffs) before wiring the schematic"
                >
                  <input
                    id="welcome-plan-first"
                    name="planFirst"
                    type="checkbox"
                    disabled={busy}
                    checked={planFirst}
                    onChange={(e) => setPlanFirst(e.target.checked)}
                  />
                  <span>Plan First (Review Architecture)</span>
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !welcomePrompt.trim()}
                  onClick={submitWelcomeGenerate}
                >
                  {activeAiRun ? (
                    <>
                      <Loader2 size={13} className="spin-icon" aria-hidden="true" />{' '}
                      {planFirst ? 'Planning…' : 'Generating…'}
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} aria-hidden="true" />{' '}
                      {planFirst ? 'Propose Architecture' : 'Generate Schematic'}
                    </>
                  )}
                </button>
              </div>

              {/* Interactive Plan-First Architecture Review Card (v2.3 Pillar #6) */}
              {pendingArchitecture && (
                <div
                  className="section-card"
                  style={{ borderColor: 'var(--accent)', background: 'var(--bg-elevated)' }}
                >
                  <div className="section-title">
                    <span className="btn-row">
                      <Eye size={13} aria-hidden="true" /> Architecture Review —{' '}
                      {pendingArchitecture.architecture.title}
                    </span>
                    <span className="badge badge-info">
                      {pendingArchitecture.model} · {(pendingArchitecture.totalMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: '0.74rem' }}>
                    {pendingArchitecture.architecture.summary}
                  </div>
                  <div className="muted" style={{ fontSize: '0.72rem' }}>
                    <strong>Voltage &amp; Power Plan:</strong>{' '}
                    {pendingArchitecture.architecture.voltageDomainPlan}
                    {pendingArchitecture.architecture.powerBudgetNote
                      ? ` · ${pendingArchitecture.architecture.powerBudgetNote}`
                      : ''}
                  </div>
                  {pendingArchitecture.architecture.requirements.length > 0 && (
                    <div style={{ fontSize: '0.71rem' }}>
                      <strong>Requirements Checklist:</strong>{' '}
                      <span className="muted">
                        {pendingArchitecture.architecture.requirements.join(' · ')}
                      </span>
                    </div>
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {pendingArchitecture.architecture.subsystems.map((sub, idx) => (
                      <div
                        key={idx}
                        className="section-card"
                        style={{ padding: '6px 8px', gap: 2, background: 'var(--bg-surface)' }}
                      >
                        <div className="row-between">
                          <strong style={{ fontSize: '0.73rem' }}>
                            {sub.subsystem}: <span className="mono">{sub.chosenPart}</span>
                          </strong>
                        </div>
                        <div className="muted" style={{ fontSize: '0.7rem' }}>
                          {sub.why}
                        </div>
                        {sub.mandatorySupportParts.length > 0 && (
                          <div className="mono muted" style={{ fontSize: '0.67rem' }}>
                            Support parts: {sub.mandatorySupportParts.join(', ')}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  {pendingArchitecture.architecture.tradeoffs.length > 0 && (
                    <div className="muted" style={{ fontSize: '0.7rem' }}>
                      <strong>Tradeoffs:</strong>{' '}
                      {pendingArchitecture.architecture.tradeoffs.join(' · ')}
                    </div>
                  )}
                  <input
                    id="welcome-arch-tweaks"
                    name="architectureTweaks"
                    aria-label="Optional architecture tweaks before building"
                    type="text"
                    className="input-sm"
                    disabled={busy}
                    value={archTweaksDraft}
                    onChange={(e) => setArchTweaksDraft(e.target.value)}
                    placeholder="Optional tweak before building (e.g. Use LM386 mono instead of PAM8403, or ESP32 instead of Nano)…"
                  />
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() => {
                        const tweaks = archTweaksDraft.trim() || undefined;
                        setArchTweaksDraft('');
                        onApproveArchitecture(pendingArchitecture, tweaks);
                      }}
                    >
                      <Check size={12} aria-hidden="true" /> Approve &amp; Build Schematic
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setArchTweaksDraft('');
                        onDiscardArchitecture();
                      }}
                    >
                      <X size={12} aria-hidden="true" /> Discard Plan
                    </button>
                  </div>
                </div>
              )}
              <div className="btn-row">
                <span className="muted" style={{ fontSize: '0.71rem' }}>
                  Try a prompt:
                </span>
                {EXAMPLE_PROMPTS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    className="btn"
                    style={{ fontSize: '0.71rem', padding: '3px 8px' }}
                    disabled={busy}
                    onClick={() => setWelcomePrompt(sample)}
                  >
                    {sample.length > 44 ? `${sample.slice(0, 44)}…` : sample}
                  </button>
                ))}
              </div>
              {activeAiRun && activeAiRun.kind === 'generate' && (
                <div className="banner-info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="row-between">
                    <span className="btn-row">
                      <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                      <strong>Generating real KiCad schematic…</strong>
                    </span>
                    <span className="badge badge-info mono">{elapsedSec.toFixed(1)}s</span>
                  </div>
                  {activeAiRun.stages.map((st, idx) => (
                    <div key={idx} className="mono" style={{ fontSize: '0.71rem' }}>
                      {st.status === 'done' ? '✓' : '…'} {st.stage}
                      {st.durationMs !== undefined ? ` (${st.durationMs}ms)` : ''} — {st.detail}
                    </div>
                  ))}
                  {activeAiRun.repairs.map((rp) => (
                    <div key={rp.attempt} className="mono" style={{ fontSize: '0.71rem', color: 'var(--warn)' }}>
                      ↻ Repair {rp.attempt}/{rp.maxAttempts} ({rp.errorCount} err): {rp.summary}
                    </div>
                  ))}
                  <LongRunStatusNotice
                    run={activeAiRun}
                    elapsedSec={elapsedSec}
                    onOpenTerminal={onOpenTerminal}
                    onCancelAiRun={onCancelAiRun}
                  />
                </div>
              )}
            </div>

            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <FolderPlus size={14} aria-hidden="true" /> Create New KiCad Project
                </span>
              </div>
              <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="welcome-new-project-name"
                  name="welcomeNewProjectName"
                  aria-label="New KiCad project name"
                  type="text"
                  className="input-sm"
                  value={welcomeNewName}
                  onChange={(e) => setWelcomeNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && welcomeNewName.trim()) {
                      onCreateProject(welcomeNewName.trim());
                      setWelcomeNewName('');
                    }
                  }}
                  placeholder="e.g. led-sync-test"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !welcomeNewName.trim()}
                  onClick={() => {
                    onCreateProject(welcomeNewName.trim());
                    setWelcomeNewName('');
                  }}
                >
                  <Plus size={13} aria-hidden="true" /> Create
                </button>
              </div>
            </div>

            {projects.length > 0 && (
              <div className="section-card">
                <div className="section-title">
                  <span>Recent Workspace Projects</span>
                </div>
                <div className="btn-row">
                  {projects.slice(0, 6).map((p) => (
                    <button
                      key={p.schPath}
                      type="button"
                      className="btn"
                      onClick={() => onOpenSchematic(p.schPath)}
                    >
                      <FileCode2 size={13} aria-hidden="true" />
                      <span>{p.name}.kicad_sch</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <FolderOpen size={14} aria-hidden="true" /> Open Existing .kicad_sch
                </span>
              </div>
              <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="welcome-open-sch-path"
                  name="welcomeOpenSchematicPath"
                  aria-label="Existing schematic file path"
                  type="text"
                  className="input-sm input-mono"
                  value={welcomePath}
                  onChange={(e) => setWelcomePath(e.target.value)}
                  placeholder="/path/to/schematic.kicad_sch"
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !welcomePath.trim()}
                  onClick={() => onOpenSchematic(welcomePath.trim())}
                >
                  Open
                </button>
              </div>
              {demos.length > 0 && (
                <div className="btn-row">
                  <span className="muted">Installed KiCad demos:</span>
                  {Array.from(
                    new Map(demos.map((d) => [d.project, d])).values(),
                  )
                    .slice(0, 4)
                    .map((d) => (
                      <button
                        key={d.path}
                        type="button"
                        className="btn"
                        title={`${d.project} / ${d.name}`}
                        onClick={() => setWelcomePath(d.path)}
                      >
                        {d.project} / {d.name.replace(/\.kicad_sch$/, '')}
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>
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
