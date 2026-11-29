import type {
  InstalledDemoSchematic,
  KiCadSymbolDetail,
  KiCadSymbolSummary,
  LabWareHealthResponse,
  ProjectSummary,
  SymbolIndexStats,
  SymbolSourceKind,
} from '@labware/core';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActivityView,
  CustomSchematicRulesConfig,
  GeminiQuotaStatus,
  OpenSchematicTab,
  VoiceSettings,
  WorkspaceDensity,
} from '../../types/ide';
import { BeginnerGuideView } from './BeginnerGuideView';
import { ProjectNotesView } from './ProjectNotesView';
import { SettingsView } from './SettingsView';

interface LeftSidebarProps {
  view: ActivityView;
  workspaceDir: string;
  projects: ProjectSummary[];
  demos: InstalledDemoSchematic[];
  activeTab: OpenSchematicTab | null;
  openSchPaths: string[];
  health: LabWareHealthResponse | null;
  geminiQuota: GeminiQuotaStatus;
  density: WorkspaceDensity;
  busy: boolean;
  customRules: CustomSchematicRulesConfig;
  voiceSettings: VoiceSettings;
  sttSupported: boolean;
  ttsSupported: boolean;
  onDensityChange: (density: WorkspaceDensity) => void;
  onClearGeminiQuotaFlag: () => void;
  onUpdateCustomRules: (next: CustomSchematicRulesConfig) => void;
  onUpdateVoiceSettings: (next: VoiceSettings) => void;
  onTestSpeak: () => void;
  onRefreshProjects: () => void;
  onRefreshHealth: () => void;
  onCreateProject: (name: string) => void;
  onAddSchematicToProject: (projectDir: string, name: string) => void;
  onAddPcbToProject: (projectDir: string, name: string) => void;
  onOpenPcbFile: (pcbPath: string, companionSchPath?: string) => void;
  onOpenSchematic: (schPath: string) => void;
  onSaveProjectNotes: (schPath: string, notes: string) => Promise<void>;
  onSuggestNextStepsFromNotes: (schPath: string, notes: string) => void;
  onToggleLockRef: (ref: string) => void;
  onAskAboutComponent: (ref: string, value: string) => void;
  onTryBeginnerPrompt: (prompt: string) => void;
  onRestoreSnapshot: (snapshotId: string) => void;
}

export function LeftSidebar({
  view,
  workspaceDir,
  projects,
  demos,
  activeTab,
  openSchPaths,
  health,
  geminiQuota,
  density,
  busy,
  customRules,
  voiceSettings,
  sttSupported,
  ttsSupported,
  onDensityChange,
  onClearGeminiQuotaFlag,
  onUpdateCustomRules,
  onUpdateVoiceSettings,
  onTestSpeak,
  onRefreshProjects,
  onRefreshHealth,
  onCreateProject,
  onAddSchematicToProject,
  onAddPcbToProject,
  onOpenPcbFile,
  onOpenSchematic,
  onSaveProjectNotes,
  onSuggestNextStepsFromNotes,
  onToggleLockRef,
  onAskAboutComponent,
  onTryBeginnerPrompt,
  onRestoreSnapshot,
}: LeftSidebarProps) {
  const [newName, setNewName] = useState('');
  const [showNewProjectInput, setShowNewProjectInput] = useState(false);
  const [customPath, setCustomPath] = useState('');
  const [addingInProject, setAddingInProject] = useState<{
    projectDir: string;
    kind: 'sch' | 'pcb';
  } | null>(null);
  const [subFileName, setSubFileName] = useState('');

  // Compact project list (last 3 by default) + live filter (notes.md line 88)
  const [projectFilter, setProjectFilter] = useState('');
  const [showAllProjects, setShowAllProjects] = useState<boolean>(() => {
    try {
      return localStorage.getItem('labware.sidebar.showAllProjects') === '1';
    } catch {
      return false;
    }
  });
  const toggleShowAllProjects = () => {
    setShowAllProjects((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('labware.sidebar.showAllProjects', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Collapsible hierarchy tree expansion state per project folder (New_2 line 118)
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (activeTab?.projectDir) {
      setExpandedDirs((prev) =>
        prev[activeTab.projectDir] ? prev : { ...prev, [activeTab.projectDir]: true },
      );
    }
  }, [activeTab?.projectDir]);

  const toggleProjectExpand = (projectDir: string) => {
    setExpandedDirs((prev) => ({ ...prev, [projectDir]: !(prev[projectDir] ?? false) }));
  };

  const trimmedProjectFilter = projectFilter.trim().toLowerCase();
  const filteredProjects = trimmedProjectFilter
    ? projects.filter(
        (p) =>
          p.name.toLowerCase().includes(trimmedProjectFilter) ||
          (p.notes ?? '').toLowerCase().includes(trimmedProjectFilter),
      )
    : showAllProjects
      ? projects
      : projects.slice(0, 3);

  // Symbol Catalog state (lazy-loaded when Symbols view is opened)
  const [symStats, setSymStats] = useState<SymbolIndexStats | null>(null);
  const [symQuery, setSymQuery] = useState('');
  const [symSource, setSymSource] = useState<'all' | SymbolSourceKind>('all');
  const [symResults, setSymResults] = useState<KiCadSymbolSummary[]>([]);
  const [selectedSym, setSelectedSym] = useState<{
    symbol: KiCadSymbolDetail;
    previewSvg: string | null;
  } | null>(null);
  const [loadingSym, setLoadingSym] = useState(false);
  const symPreviewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (view !== 'symbols' || symStats) return;
    void fetch('/api/symbols/stats', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setSymStats(d as SymbolIndexStats);
      })
      .catch(() => {});
  }, [view, symStats]);

  const searchSymbols = useCallback(async (q: string, src: 'all' | SymbolSourceKind) => {
    const params = new URLSearchParams({ limit: '40' });
    if (q.trim()) params.set('q', q.trim());
    if (src !== 'all') params.set('sourceKind', src);
    try {
      const res = await fetch(`/api/symbols/search?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { results: KiCadSymbolSummary[] };
      setSymResults(data.results);
    } catch {
      // Ignore transient search errors
    }
  }, []);

  useEffect(() => {
    if (view !== 'symbols') return;
    const t = setTimeout(() => void searchSymbols(symQuery, symSource), 120);
    return () => clearTimeout(t);
  }, [view, symQuery, symSource, searchSymbols]);

  const inspectSymbol = async (libId: string) => {
    setLoadingSym(true);
    try {
      const res = await fetch(`/api/symbols/detail?libId=${encodeURIComponent(libId)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        symbol: KiCadSymbolDetail;
        previewSvg: string | null;
      };
      setSelectedSym(data);
      requestAnimationFrame(() => {
        symPreviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } finally {
      setLoadingSym(false);
    }
  };

  const titleByView: Record<ActivityView, string> = {
    explorer: 'Explorer',
    symbols: 'Real KiCad Symbols',
    history: 'Snapshot History',
    learn: 'Beginner Guide',
    notes: 'Project Notes',
    settings: 'Settings & Rules',
    status: 'Environment & Gates',
  };

  const nonPowerSymbols = activeTab?.symbols.filter((s) => !s.isPower) ?? [];

  return (
    <aside className="ide-left-sidebar" aria-label={titleByView[view]}>
      <div className="pane-header">
        <span>{titleByView[view]}</span>
        {view === 'explorer' && (
          <div className="btn-row" style={{ gap: 3 }}>
            <button
              type="button"
              className={`btn btn-icon ${showNewProjectInput ? 'btn-icon-active' : ''}`}
              title="Create new KiCad project"
              aria-label="Create new KiCad project"
              onClick={() => setShowNewProjectInput((v) => !v)}
            >
              <FolderPlus size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-icon"
              title="Refresh workspace projects"
              onClick={onRefreshProjects}
            >
              <RefreshCw size={13} aria-hidden="true" />
            </button>
          </div>
        )}
        {view === 'status' && (
          <button
            type="button"
            className="btn btn-icon"
            title="Re-check KiCad & Gemini"
            onClick={onRefreshHealth}
          >
            <RefreshCw size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="pane-scroll">
        {view === 'explorer' && (
          <>
            {/* Compact icon-triggered New Project input (New_2 line 119) */}
            {showNewProjectInput && (
              <div className="section-card" style={{ gap: 6, borderColor: 'var(--accent)' }}>
                <div className="row-between" style={{ fontSize: '0.72rem' }}>
                  <strong>New KiCad Project</strong>
                  <button
                    type="button"
                    className="btn btn-icon"
                    style={{ inlineSize: 20, blockSize: 20 }}
                    title="Close"
                    onClick={() => setShowNewProjectInput(false)}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </div>
                <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                  <input
                    id="sidebar-new-project-name"
                    name="newProjectName"
                    type="text"
                    autoFocus
                    className="input-sm"
                    aria-label="New KiCad project name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newName.trim()) {
                        onCreateProject(newName.trim());
                        setNewName('');
                        setShowNewProjectInput(false);
                      } else if (e.key === 'Escape') {
                        setShowNewProjectInput(false);
                      }
                    }}
                    placeholder="my-circuit-project"
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !newName.trim()}
                    onClick={() => {
                      onCreateProject(newName.trim());
                      setNewName('');
                      setShowNewProjectInput(false);
                    }}
                  >
                    <Plus size={13} aria-hidden="true" />
                  </button>
                </div>
                <div className="mono muted" style={{ fontSize: '0.66rem', wordBreak: 'break-all' }}>
                  {workspaceDir}
                </div>
              </div>
            )}

            {/* Collapsible Project File-Hierarchy Tree (New_2 line 118) */}
            <div className="section-card" style={{ gap: 6 }}>
              <div className="section-title">
                <span>
                  Projects (
                  {trimmedProjectFilter || showAllProjects
                    ? `${filteredProjects.length}/${projects.length}`
                    : `${Math.min(3, projects.length)}/${projects.length}`}
                  )
                </span>
                {projects.length > 3 && !trimmedProjectFilter && (
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: '0.65rem', padding: '1px 6px' }}
                    onClick={toggleShowAllProjects}
                  >
                    {showAllProjects ? 'Last 3' : `All (${projects.length})`}
                  </button>
                )}
              </div>
              {projects.length > 0 && (
                <div className="btn-row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                  <input
                    id="sidebar-project-filter"
                    name="projectFilter"
                    type="search"
                    className="input-sm"
                    style={{ padding: '4px 7px', fontSize: '0.72rem' }}
                    aria-label="Filter workspace projects"
                    value={projectFilter}
                    onChange={(e) => setProjectFilter(e.target.value)}
                    placeholder="Filter projects…"
                  />
                  {projectFilter && (
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ inlineSize: 22, blockSize: 22 }}
                      title="Clear filter"
                      onClick={() => setProjectFilter('')}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              {projects.length === 0 ? (
                <div className="muted" style={{ fontSize: '0.73rem' }}>
                  No projects yet. Click the <FolderPlus size={11} style={{ verticalAlign: 'middle' }} />{' '}
                  icon above to create one.
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="muted" style={{ fontSize: '0.73rem' }}>
                  No projects match &ldquo;{projectFilter}&rdquo;.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {filteredProjects.map((p, idx) => {
                    const schList =
                      p.schematics && p.schematics.length > 0
                        ? p.schematics
                        : [
                            {
                              name: p.name,
                              schPath: p.schPath,
                              sha256: p.sha256,
                              mtimeMs: p.mtimeMs,
                              lockedByKicad: p.lockedByKicad,
                            },
                          ];
                    const isAddingHere = addingInProject?.projectDir === p.projectDir;
                    const isProjectActive = activeTab?.projectDir === p.projectDir;
                    const isExpanded =
                      expandedDirs[p.projectDir] !== undefined
                        ? expandedDirs[p.projectDir]!
                        : isProjectActive || idx === 0;

                    return (
                      <div
                        key={p.projectDir}
                        style={{
                          borderRadius: 'var(--radius-xs)',
                          background: isProjectActive ? 'rgba(88, 166, 255, 0.06)' : 'transparent',
                        }}
                      >
                        {/* Folder Tree Row */}
                        <div
                          className="row-between"
                          style={{
                            padding: '4px 4px',
                            gap: 4,
                            borderRadius: 'var(--radius-xs)',
                          }}
                        >
                          <button
                            type="button"
                            className="btn-row"
                            style={{
                              gap: 4,
                              minInlineSize: 0,
                              fontSize: '0.75rem',
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              color: 'inherit',
                              cursor: 'pointer',
                              flex: 1,
                              justifyContent: 'flex-start',
                            }}
                            aria-expanded={isExpanded}
                            onClick={() => toggleProjectExpand(p.projectDir)}
                          >
                            {isExpanded ? (
                              <ChevronDown size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
                            ) : (
                              <ChevronRight size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
                            )}
                            {isExpanded ? (
                              <FolderOpen
                                size={13}
                                style={{ color: isProjectActive ? 'var(--accent)' : undefined, flexShrink: 0 }}
                                aria-hidden="true"
                              />
                            ) : (
                              <Folder size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
                            )}
                            <strong
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={p.name}
                            >
                              {p.name}
                            </strong>
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ fontSize: '0.63rem', padding: '1px 5px', flexShrink: 0 }}
                            title={`Add another .kicad_sch to ${p.name}`}
                            onClick={() => {
                              setExpandedDirs((prev) => ({ ...prev, [p.projectDir]: true }));
                              setAddingInProject({ projectDir: p.projectDir, kind: 'sch' });
                              setSubFileName('');
                            }}
                          >
                            + Sch
                          </button>
                        </div>

                        {/* Indented Tree Children */}
                        {isExpanded && (
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 2,
                              marginLeft: 12,
                              paddingLeft: 8,
                              borderLeft: '1px solid var(--border-subtle)',
                              paddingBottom: 4,
                            }}
                          >
                            {isAddingHere && (
                              <div className="btn-row" style={{ flexWrap: 'nowrap', marginBottom: 4 }}>
                                <input
                                  id={`add-subfile-${p.name}`}
                                  name="subFileName"
                                  aria-label="New schematic file name"
                                  type="text"
                                  className="input-sm"
                                  style={{ padding: '3px 6px', fontSize: '0.71rem' }}
                                  value={subFileName}
                                  onChange={(e) => setSubFileName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && subFileName.trim()) {
                                      onAddSchematicToProject(p.projectDir, subFileName.trim());
                                      setAddingInProject(null);
                                      setSubFileName('');
                                    } else if (e.key === 'Escape') {
                                      setAddingInProject(null);
                                    }
                                  }}
                                  placeholder="e.g. power-stage"
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  style={{ padding: '3px 6px', fontSize: '0.69rem' }}
                                  disabled={busy || !subFileName.trim()}
                                  onClick={() => {
                                    onAddSchematicToProject(p.projectDir, subFileName.trim());
                                    setAddingInProject(null);
                                    setSubFileName('');
                                  }}
                                >
                                  Add
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-icon"
                                  style={{ inlineSize: 22, blockSize: 22 }}
                                  title="Cancel"
                                  onClick={() => setAddingInProject(null)}
                                >
                                  <X size={11} aria-hidden="true" />
                                </button>
                              </div>
                            )}

                            {schList.map((sf) => {
                              const isActive = activeTab?.schPath === sf.schPath;
                              const isOpen = openSchPaths.includes(sf.schPath);
                              return (
                                <button
                                  key={sf.schPath}
                                  type="button"
                                  className={`list-item-btn ${isActive ? 'list-item-btn-active' : ''}`}
                                  style={{ padding: '3px 6px' }}
                                  onClick={() => onOpenSchematic(sf.schPath)}
                                >
                                  <div className="row-between">
                                    <span className="btn-row" style={{ gap: 5, minInlineSize: 0 }}>
                                      <FileCode2
                                        size={12}
                                        style={{ color: isActive ? 'var(--accent)' : undefined, flexShrink: 0 }}
                                        aria-hidden="true"
                                      />
                                      <span
                                        style={{
                                          overflow: 'hidden',
                                          textOverflow: 'ellipsis',
                                          whiteSpace: 'nowrap',
                                          fontSize: '0.73rem',
                                        }}
                                      >
                                        {sf.name}.kicad_sch
                                      </span>
                                    </span>
                                    {sf.lockedByKicad ? (
                                      <span className="badge badge-warn">KiCad</span>
                                    ) : isOpen ? (
                                      <span className="badge badge-info">Open</span>
                                    ) : null}
                                  </div>
                                </button>
                              );
                            })}

                            {p.proPath && (
                              <div
                                className="muted"
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 5,
                                  padding: '2px 6px',
                                  fontSize: '0.69rem',
                                }}
                                title={p.proPath}
                              >
                                <FileText size={11} style={{ flexShrink: 0 }} aria-hidden="true" />
                                <span
                                  style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {p.name}.kicad_pro
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <FolderOpen size={13} aria-hidden="true" /> Open Any .kicad_sch
                </span>
              </div>
              <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="sidebar-open-sch-path"
                  name="openSchematicPath"
                  type="text"
                  className="input-sm input-mono"
                  aria-label="Path to existing KiCad schematic"
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customPath.trim()) {
                      onOpenSchematic(customPath.trim());
                    }
                  }}
                  placeholder="/path/to/file.kicad_sch"
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !customPath.trim()}
                  onClick={() => onOpenSchematic(customPath.trim())}
                >
                  Open
                </button>
              </div>
              {demos.length > 0 && (
                <select
                  id="sidebar-demo-select"
                  name="demoSchematic"
                  aria-label="Installed KiCad demo schematics"
                  className="select-sm"
                  value={demos.some((d) => d.path === customPath) ? customPath : ''}
                  onChange={(e) => {
                    if (e.target.value) setCustomPath(e.target.value);
                  }}
                >
                  <option value="">Pick an installed KiCad demo, then click Open…</option>
                  {demos.map((d) => (
                    <option key={d.path} value={d.path}>
                      {d.project} / {d.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {activeTab && (
              <div className="section-card">
                <div className="section-title">
                  <span>Active Components ({nonPowerSymbols.length})</span>
                  <span className="badge badge-muted">{activeTab.lockedRefs.length} locked</span>
                </div>
                {nonPowerSymbols.length === 0 ? (
                  <div className="muted">Blank schematic — no components yet.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {nonPowerSymbols.map((sym) => {
                      const locked = activeTab.lockedRefs.includes(sym.ref);
                      return (
                        <div key={sym.uuid || sym.ref} className="row-between" style={{ padding: '3px 2px' }}>
                          <div style={{ minInlineSize: 0 }}>
                            <div className="mono">
                              <strong>{sym.ref}</strong> · {sym.value}
                            </div>
                            <div
                              className="muted"
                              style={{
                                fontSize: '0.69rem',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {sym.libId}
                            </div>
                          </div>
                          <div className="btn-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                            <button
                              type="button"
                              className="btn btn-icon"
                              disabled={busy}
                              title={`Ask AI about ${sym.ref} (${sym.value})`}
                              onClick={() => onAskAboutComponent(sym.ref, sym.value)}
                            >
                              <Sparkles size={12} />
                            </button>
                            <button
                              type="button"
                              className={`btn btn-icon ${locked ? 'btn-icon-active' : ''}`}
                              title={
                                locked
                                  ? `Unlock ${sym.ref}`
                                  : `Lock ${sym.ref} (protect from AI edits)`
                              }
                              onClick={() => onToggleLockRef(sym.ref)}
                            >
                              {locked ? <Lock size={12} /> : <Unlock size={12} />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {view === 'symbols' && (
          <>
            {symStats && (
              <div className="muted">
                <strong>{symStats.totalSymbols.toLocaleString()}</strong> real symbols (
                {symStats.officialLibraryCount} KiCad libs + {symStats.makerSymbolCount} Maker)
              </div>
            )}
            <div className="btn-row">
              <button
                type="button"
                className={`tab-pill ${symSource === 'all' ? 'tab-pill-active' : ''}`}
                onClick={() => setSymSource('all')}
              >
                All
              </button>
              <button
                type="button"
                className={`tab-pill ${symSource === 'labware-maker' ? 'tab-pill-active' : ''}`}
                onClick={() => setSymSource('labware-maker')}
              >
                Maker ({symStats?.makerSymbolCount ?? 15})
              </button>
              <button
                type="button"
                className={`tab-pill ${symSource === 'official-kicad' ? 'tab-pill-active' : ''}`}
                onClick={() => setSymSource('official-kicad')}
              >
                KiCad
              </button>
            </div>

            <div style={{ position: 'relative' }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  insetInlineStart: 9,
                  insetBlockStart: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
                aria-hidden="true"
              />
              <input
                id="sidebar-symbol-search"
                name="symbolSearch"
                type="search"
                aria-label="Search KiCad and LabWare Maker symbols"
                className="input-sm"
                style={{ paddingInlineStart: 28 }}
                value={symQuery}
                onChange={(e) => setSymQuery(e.target.value)}
                placeholder="ESP32-S3, BME280, NE555, Device:R…"
              />
            </div>

            {selectedSym && (
              <div ref={symPreviewRef} className="section-card symbol-preview-card">
                <div className="row-between">
                  <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <strong>{selectedSym.symbol.libId}</strong>
                  </span>
                  <div className="btn-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    <span className="badge badge-info">{selectedSym.symbol.pins.length}p</span>
                    <button
                      type="button"
                      className="btn btn-icon"
                      style={{ inlineSize: 22, blockSize: 22 }}
                      title="Close symbol preview"
                      onClick={() => setSelectedSym(null)}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {loadingSym ? (
                  <div className="muted">Rendering real KiCad SVG…</div>
                ) : (
                  selectedSym.previewSvg && (
                    <div
                      className="canvas-paper symbol-preview-svg"
                      style={{ inlineSize: '100%', maxBlockSize: 185, overflow: 'hidden', padding: 6 }}
                      dangerouslySetInnerHTML={{ __html: selectedSym.previewSvg }}
                    />
                  )
                )}
                {selectedSym.symbol.makerMeta && (
                  <div className="muted" style={{ fontSize: '0.72rem' }}>
                    <strong>{selectedSym.symbol.makerMeta.variant}</strong> —{' '}
                    {selectedSym.symbol.makerMeta.physicalIdentification}
                  </div>
                )}
                {selectedSym.symbol.datasheet.startsWith('http') && (
                  <a
                    href={selectedSym.symbol.datasheet}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ textDecoration: 'none' }}
                  >
                    <BookOpen size={12} aria-hidden="true" />
                    <span>Official Datasheet</span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </a>
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {symResults.map((s) => (
                <button
                  key={s.libId}
                  type="button"
                  className={`list-item-btn ${
                    selectedSym?.symbol.libId === s.libId ? 'list-item-btn-active' : ''
                  }`}
                  onClick={() => void inspectSymbol(s.libId)}
                >
                  <div className="row-between">
                    <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {s.libId}
                    </span>
                    <span
                      className={`badge ${
                        s.sourceKind === 'labware-maker' ? 'badge-ok' : 'badge-muted'
                      }`}
                    >
                      {s.pinCount}p
                    </span>
                  </div>
                  {s.description && (
                    <span
                      className="muted"
                      style={{
                        fontSize: '0.7rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {s.description}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </>
        )}

        {view === 'history' && (
          <>
            {!activeTab ? (
              <div className="muted">Open a schematic tab to inspect its snapshot timeline.</div>
            ) : (
              <div className="section-card">
                <div className="section-title">
                  <span className="btn-row">
                    <History size={13} aria-hidden="true" /> {activeTab.name}.kicad_sch
                  </span>
                  <span className="badge badge-muted">{activeTab.snapshots.length}</span>
                </div>
                {activeTab.snapshots.length === 0 ? (
                  <div className="muted">No snapshots saved yet for this schematic.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {[...activeTab.snapshots].reverse().map((snap) => (
                      <div key={snap.id} className="section-card" style={{ background: 'var(--bg-surface)' }}>
                        <div className="row-between">
                          <span className="mono">{snap.sha256.slice(0, 8)}</span>
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() => onRestoreSnapshot(snap.id)}
                          >
                            <RotateCcw size={12} aria-hidden="true" /> Restore
                          </button>
                        </div>
                        <div className="muted" style={{ fontSize: '0.73rem' }}>
                          {snap.summary}
                        </div>
                        <div className="mono muted" style={{ fontSize: '0.67rem' }}>
                          {new Date(snap.timestamp).toLocaleTimeString()} · {snap.source}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {view === 'learn' && (
          <BeginnerGuideView busy={busy} onTryExamplePrompt={onTryBeginnerPrompt} />
        )}

        {view === 'notes' && (
          <ProjectNotesView
            projects={projects}
            activeTab={activeTab}
            busy={busy}
            onSaveProjectNotes={onSaveProjectNotes}
            onSuggestNextStepsFromNotes={onSuggestNextStepsFromNotes}
            onOpenSchematic={onOpenSchematic}
          />
        )}

        {view === 'settings' && (
          <>
            <div className="section-card">
              <div className="section-title">
                <span>Workspace Layout Density</span>
                <span className="badge badge-info">
                  {density === 'compact' ? 'Compact Maker' : 'Default'}
                </span>
              </div>
              <div className="muted">
                Default shows labeled navigation &amp; beginner-friendly spacing. Compact Maker uses
                a slim icon rail and denser controls.
              </div>
              <div className="btn-row" role="radiogroup" aria-label="Workspace layout density">
                <button
                  type="button"
                  role="radio"
                  aria-checked={density === 'default'}
                  className={`btn ${density === 'default' ? 'btn-primary' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => onDensityChange('default')}
                >
                  Default (Labeled)
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={density === 'compact'}
                  className={`btn ${density === 'compact' ? 'btn-primary' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => onDensityChange('compact')}
                >
                  Compact Maker
                </button>
              </div>
            </div>
            <SettingsView
              customRules={customRules}
              voiceSettings={voiceSettings}
              sttSupported={sttSupported}
              ttsSupported={ttsSupported}
              onUpdateCustomRules={onUpdateCustomRules}
              onUpdateVoiceSettings={onUpdateVoiceSettings}
              onTestSpeak={onTestSpeak}
              onApiKeyUpdated={() => {
                onClearGeminiQuotaFlag();
                onRefreshHealth();
              }}
            />
          </>
        )}

        {view === 'status' && (
          <>
            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <Wrench size={13} aria-hidden="true" /> KiCad CLI
                </span>
                {health?.kicad.installed ? (
                  <span className="badge badge-ok">
                    <CheckCircle2 size={11} /> {health.kicad.version}
                  </span>
                ) : (
                  <span className="badge badge-err">
                    <AlertCircle size={11} /> Missing
                  </span>
                )}
              </div>
              <div className="muted">
                {health?.kicad.installed
                  ? `${health.kicad.symbolLibraryCount} official .kicad_sym libraries`
                  : health?.kicad.error ?? 'Checking…'}
              </div>
              {health?.kicad && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="btn-row">
                    <span
                      className={`badge ${
                        health.kicad.compatibility === 'supported'
                          ? 'badge-ok'
                          : health.kicad.compatibility === 'missing' ||
                              health.kicad.compatibility === 'too-old'
                            ? 'badge-err'
                            : 'badge-warn'
                      }`}
                    >
                      Compatibility: {health.kicad.compatibility}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: '0.71rem' }}>
                    {health.kicad.compatibilityNote}
                  </div>
                  <div className="mono muted" style={{ fontSize: '0.68rem' }}>
                    Install/Update: <code>{health.kicad.installCommand}</code>
                  </div>
                  <a
                    href={health.kicad.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ textDecoration: 'none', alignSelf: 'flex-start' }}
                  >
                    <ExternalLink size={11} aria-hidden="true" /> KiCad Releases &amp; Pin Guide
                  </a>
                </div>
              )}
              {health?.kicad.cliPath && (
                <div className="mono muted" style={{ fontSize: '0.68rem', wordBreak: 'break-all' }}>
                  {health.kicad.cliPath}
                </div>
              )}
            </div>

            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <Sparkles size={13} aria-hidden="true" /> Live Gemini API
                </span>
                <span
                  className={`badge ${
                    geminiQuota.exhausted
                      ? 'badge-quota-err'
                      : geminiQuota.warning
                        ? 'badge-warn'
                        : health?.gemini.configured
                          ? 'badge-ok'
                          : 'badge-err'
                  }`}
                >
                  {geminiQuota.state === 'auth_error'
                    ? '✕ Invalid Key'
                    : geminiQuota.exhausted
                      ? '✕ Quota Exceeded'
                      : geminiQuota.warning
                        ? '⚠ Nearing Limit'
                        : health?.gemini.configured
                          ? '✓ Ready'
                          : '✕ Not Set'}
                </span>
              </div>
              {geminiQuota.exhausted && (
                <div className="banner-err" style={{ fontSize: '0.74rem', marginTop: 4 }}>
                  {geminiQuota.reason ||
                    `Gemini API token/quota limit reached (${geminiQuota.updatedAt ?? 'recent'}). Update your API key in Settings or wait for quota reset.`}
                </div>
              )}
              {!geminiQuota.exhausted && geminiQuota.warning && (
                <div className="banner-info" style={{ fontSize: '0.74rem', marginTop: 4 }}>
                  {geminiQuota.reason}
                </div>
              )}
              <div className="muted">
                Model: <span className="mono">{health?.gemini.model ?? '—'}</span>
              </div>
            </div>

            <div className="section-card">
              <div className="section-title">
                <span className="btn-row">
                  <Cpu size={13} aria-hidden="true" /> Build Gates
                </span>
              </div>
              <div className="muted" style={{ fontSize: '0.73rem' }}>
                <div>✓ Phase 0 — Environment &amp; Clean Baseline</div>
                <div>✓ Phase 1 — Real KiCad CLI Bridge</div>
                <div>✓ Phase 2 — Real KiCad + Maker Symbol Index</div>
                <div>✓ Phase 3 + IDE Shell — Multi-Tab Antigravity UI &amp; Sync</div>
                <div>✓ Phase 4 — Real KiCad ERC + Maker Safety Layer</div>
                <div>✓ Phase 6 — Live Gemini Prompt-to-Schematic</div>
                <div>
                  <strong>● Phase 7</strong> — Live Open-Schematic AI Agent (Auto / Review / Ask)
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
