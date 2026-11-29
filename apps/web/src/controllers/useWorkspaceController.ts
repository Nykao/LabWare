import type {
  InstalledDemoSchematic,
  LabWareHealthResponse,
  ProjectSummary,
} from '@labware/core';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  addPcbApi,
  addSchematicApi,
  cloneProjectApi,
  createProjectApi,
  exportPdfApi,
  fetchSystemBootstrap,
  fetchWorkspaceProjects,
  openInKicadApi,
  openInPcbnewApi,
  openProjectApi,
  probeGeminiHealthApi,
  restoreSnapshotApi,
  saveProjectNotesApi,
  updateProjectLocksApi,
  type OpenProjectPayload,
} from '../models/apiClient';
import { nowTimeStr, saveWorkspaceSession } from '../models/sessionStorage';
import type {
  AgentActivityItem,
  AgentMode,
  CanvasViewMode,
  ModelCatalogInfo,
  OpenSchematicTab,
  OutputLogEntry,
} from '../types/ide';

export function useWorkspaceController(params: {
  agentMode: AgentMode;
  sessionRestoredRef: MutableRefObject<boolean>;
  appendLog: (level: OutputLogEntry['level'], source: string, message: string) => void;
  applyDefaultModelCatalog: (catalog: ModelCatalogInfo) => void;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setActivity: Dispatch<SetStateAction<AgentActivityItem[]>>;
}) {
  const {
    agentMode,
    sessionRestoredRef,
    appendLog,
    applyDefaultModelCatalog,
    setBusy,
    setError,
    setActivity,
  } = params;

  const [health, setHealth] = useState<LabWareHealthResponse | null>(null);
  const [workspaceDir, setWorkspaceDir] = useState('');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [demos, setDemos] = useState<InstalledDemoSchematic[]>([]);
  const [tabs, setTabs] = useState<OpenSchematicTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<CanvasViewMode>('schematic');
  const [activePcbPath, setActivePcbPath] = useState<string | null>(null);

  const watchersRef = useRef<Map<string, EventSource>>(new Map());
  const didInitialHealthLogRef = useRef(false);

  const activeTab = tabs.find((t) => t.schPath === activePath) ?? null;

  useEffect(() => {
    setError(null);
  }, [activePath, setError]);

  const refreshHealth = useCallback(
    async (manual = false) => {
      try {
        const { health: hData, demos: dData, models: mData } = await fetchSystemBootstrap({
          probe: manual,
          force: manual,
        });
        if (hData) {
          setHealth(hData);
          setWorkspaceDir(hData.workspaceDir);
          if (manual || !didInitialHealthLogRef.current) {
            didInitialHealthLogRef.current = true;
            appendLog(
              'ok',
              'kicad-cli',
              hData.kicad.installed
                ? `Detected KiCad ${hData.kicad.version} (${hData.kicad.symbolLibraryCount} symbol libs · ${hData.kicad.compatibility})`
                : `KiCad missing: ${hData.kicad.error ?? 'not detected'}`,
            );
            if (hData.gemini.quota?.state === 'quota_exceeded') {
              appendLog('err', 'gemini', hData.gemini.quota.reason ?? 'Gemini quota exceeded (429).');
            } else if (hData.gemini.quota?.state === 'warning') {
              appendLog('info', 'gemini', hData.gemini.quota.reason ?? 'Gemini nearing quota limit.');
            }
          }
        }
        if (dData) setDemos(dData);
        if (mData) applyDefaultModelCatalog(mData);

        // On initial boot, run lightweight background preflight probe (1 token, cached 5 min) so
        // an exhausted/invalid API key flips the badge red BEFORE the user types a prompt!
        if (!manual && hData?.gemini.configured) {
          void probeGeminiHealthApi(false).then((probed) => {
            if (!probed) return;
            setHealth(probed);
            if (probed.gemini.quota?.state === 'quota_exceeded') {
              appendLog(
                'err',
                'gemini',
                probed.gemini.quota.reason ?? 'Preflight detected Gemini API quota exceeded (429).',
              );
            } else if (probed.gemini.quota?.state === 'warning') {
              appendLog(
                'info',
                'gemini',
                probed.gemini.quota.reason ?? 'Preflight detected Gemini rate/model warning.',
              );
            }
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(`Backend unavailable: ${msg}`);
        appendLog('err', 'server', msg);
      }
    },
    [appendLog, applyDefaultModelCatalog, setError],
  );

  const refreshProjects = useCallback(async () => {
    try {
      const data = await fetchWorkspaceProjects();
      if (!data) return;
      setWorkspaceDir(data.workspaceDir);
      setProjects(data.projects);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    void refreshProjects();
  }, [refreshHealth, refreshProjects]);

  const upsertTabFromPayload = useCallback(
    (
      payload: OpenProjectPayload,
      opts?: { syncNote?: string | null; focus?: boolean; kicadOutOfSync?: boolean },
    ) => {
      setTabs((prev) => {
        const existing = prev.find((t) => t.schPath === payload.project.schPath);
        const nextTab: OpenSchematicTab = {
          ...payload.project,
          erc: payload.erc,
          validation: payload.validation,
          svg: payload.svg,
          bom: payload.bom,
          zoomPct: existing?.zoomPct ?? 100,
          activeSheetIdx: existing?.activeSheetIdx ?? 0,
          lastSyncNote:
            opts?.syncNote !== undefined ? opts.syncNote : (existing?.lastSyncNote ?? null),
          kicadOutOfSync:
            opts?.kicadOutOfSync !== undefined
              ? opts.kicadOutOfSync
              : payload.project.lockedByKicad
                ? (existing?.kicadOutOfSync ?? false)
                : false,
        };
        if (existing) {
          return prev.map((t) => (t.schPath === nextTab.schPath ? nextTab : t));
        }
        return [...prev, nextTab];
      });
      if (opts?.focus !== false) {
        setActivePath(payload.project.schPath);
      }
    },
    [],
  );

  const openSchematic = useCallback(
    async (schPath: string, opts?: { silent?: boolean; syncNote?: string; focus?: boolean }) => {
      if (!opts?.silent) {
        setBusy(true);
        setError(null);
      }
      try {
        const { ok, status, data } = await openProjectApi(schPath);
        if (!ok) {
          const msg = data.error ?? `Failed to open ${schPath} (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'open', msg);
          return null;
        }
        upsertTabFromPayload(data, {
          syncNote: opts?.syncNote ?? null,
          focus: opts?.focus ?? true,
          kicadOutOfSync: data.capturedExternalSnapshot ? false : undefined,
        });
        if (data.capturedExternalSnapshot) {
          const snap = data.capturedExternalSnapshot;
          appendLog(
            'ok',
            'snapshot',
            `Captured KiCad manual edit in History: ${snap.summary}`,
          );
          setActivity((prev) => [
            {
              id: `ext-${Date.now()}`,
              timestamp: nowTimeStr(),
              schPath: data.project.schPath,
              title: snap.summary,
              mode: 'auto',
              status: 'ok',
              steps: [
                'Detected manual Cmd+S save from desktop KiCad',
                `Saved snapshot ${snap.id} in History`,
                `Re-ran real kicad-cli ERC: ${data.erc.errorCount} err / ${data.erc.warningCount} warn`,
              ],
              undoSnapshotId: snap.undoSnapshotId ?? undefined,
            },
            ...prev,
          ]);
        }
        appendLog(
          'ok',
          'kicad-cli',
          `Loaded ${data.project.name}.kicad_sch (sha ${data.project.sha256.slice(0, 8)} · ERC ${data.erc.errorCount} err / ${data.erc.warningCount} warn · SVG ${data.svg.durationMs}ms)`,
        );
        void refreshProjects();
        return data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'open', msg);
        return null;
      } finally {
        if (!opts?.silent) setBusy(false);
      }
    },
    [appendLog, refreshProjects, setActivity, setBusy, setError, upsertTabFromPayload],
  );

  // Health-gated per-tab SSE file watchers
  useEffect(() => {
    if (!health) return;
    const currentPaths = new Set(tabs.map((t) => t.schPath));
    const map = watchersRef.current;

    for (const [watchedPath, es] of map.entries()) {
      if (!currentPaths.has(watchedPath)) {
        es.close();
        map.delete(watchedPath);
      }
    }

    for (const schPath of currentPaths) {
      if (map.has(schPath)) continue;
      const es = new EventSource(`/api/projects/watch?schPath=${encodeURIComponent(schPath)}`);
      es.addEventListener('schematic_changed', (ev) => {
        try {
          const info = JSON.parse((ev as MessageEvent).data) as {
            sha256: string;
            lockedByKicad: boolean;
            timestamp: string;
          };
          const timeLabel = new Date(info.timestamp).toLocaleTimeString();
          appendLog(
            'info',
            'fs-watch',
            `Disk update on ${schPath.split('/').pop()} (sha ${info.sha256.slice(0, 8)}${info.lockedByKicad ? ', KiCad open' : ''})`,
          );
          void openSchematic(schPath, {
            silent: true,
            focus: false,
            syncNote: `Synced ${timeLabel}`,
          });
        } catch {
          // Ignore malformed event
        }
      });
      map.set(schPath, es);
    }
  }, [tabs, health, appendLog, openSchematic]);

  useEffect(() => {
    const map = watchersRef.current;
    return () => {
      for (const es of map.values()) es.close();
      map.clear();
    };
  }, []);

  // Persist open tabs & workspace session across reloads
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    saveWorkspaceSession({
      openTabPaths: tabs.map((t) => t.schPath),
      activePath,
      viewMode,
      activePcbPath,
    });
  }, [tabs, activePath, viewMode, activePcbPath, sessionRestoredRef]);

  const handleCreateProject = useCallback(
    async (name: string) => {
      setBusy(true);
      setError(null);
      try {
        const { ok, status, data } = await createProjectApi(name);
        if (!ok) {
          const msg = data.error ?? `Failed to create project (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'create', msg);
          return;
        }
        upsertTabFromPayload(data, { focus: true });
        appendLog('ok', 'workspace', `Created KiCad project ${data.project.schPath}`);
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'create', msg);
      } finally {
        setBusy(false);
      }
    },
    [appendLog, refreshProjects, setBusy, setError, upsertTabFromPayload],
  );

  const handleCloneProject = useCallback(
    async (params: {
      repoUrl: string;
      name?: string;
      branch?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      setBusy(true);
      setError(null);
      appendLog('info', 'git', `Cloning ${params.repoUrl}…`);
      try {
        const { ok, status, data } = await cloneProjectApi(params);
        if (!ok) {
          const msg = data.error ?? `Failed to clone repository (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'git', msg);
          return { ok: false, error: msg };
        }
        upsertTabFromPayload(data, {
          focus: true,
          syncNote: data.clonedRepo?.initializedBlank ? 'Cloned · Starter Schematic' : 'Cloned from Git',
        });
        const count = data.clonedRepo?.discoveredSchematics.length ?? 1;
        appendLog(
          'ok',
          'git',
          data.clonedRepo?.initializedBlank
            ? `Cloned ${params.repoUrl} → ${data.clonedRepo.slug} (initialized starter ${data.project.name}.kicad_sch)`
            : `Cloned ${params.repoUrl} → ${data.clonedRepo?.slug ?? data.project.name} (${count} schematic${count === 1 ? '' : 's'} found)`,
        );
        void refreshProjects();
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'git', msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(false);
      }
    },
    [appendLog, refreshProjects, setBusy, setError, upsertTabFromPayload],
  );

  const handleCloseTab = useCallback(
    (schPath: string) => {
      setTabs((prev) => {
        const next = prev.filter((t) => t.schPath !== schPath);
        if (activePath === schPath) {
          setActivePath(next[next.length - 1]?.schPath ?? null);
        }
        return next;
      });
    },
    [activePath],
  );

  const handleSaveProjectNotes = useCallback(
    async (schPath: string, notes: string) => {
      try {
        const { ok, status, data } = await saveProjectNotesApi(schPath, notes);
        if (!ok) {
          const msg = data.error ?? `Failed to save project notes (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'notes', msg);
          return;
        }
        setProjects((prev) =>
          prev.map((p) =>
            p.schPath === schPath
              ? { ...p, notes: data.notes ?? '', notesUpdatedAt: data.notesUpdatedAt ?? undefined }
              : p,
          ),
        );
        setTabs((prev) =>
          prev.map((t) =>
            t.schPath === schPath
              ? { ...t, notes: data.notes ?? '', notesUpdatedAt: data.notesUpdatedAt ?? null }
              : t,
          ),
        );
        appendLog('ok', 'notes', `Saved notes for ${schPath.split(/[\\/]/).pop()}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'notes', msg);
      }
    },
    [appendLog, setError],
  );

  const handleAddSchematicToProject = useCallback(
    async (projectDir: string, name: string) => {
      setBusy(true);
      setError(null);
      try {
        const { ok, status, data } = await addSchematicApi(projectDir, name);
        if (!ok) {
          const msg = data.error ?? `Failed to add schematic (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'project', msg);
          return;
        }
        upsertTabFromPayload(data, { focus: true, syncNote: 'Created' });
        appendLog('ok', 'project', `Added schematic ${data.project.name}.kicad_sch`);
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'project', msg);
      } finally {
        setBusy(false);
      }
    },
    [appendLog, refreshProjects, setBusy, setError, upsertTabFromPayload],
  );

  const handleAddPcbToProject = useCallback(
    async (projectDir: string, name: string) => {
      setBusy(true);
      setError(null);
      try {
        const { ok, status, data } = await addPcbApi(projectDir, name);
        if (!ok) {
          const msg = data.error ?? `Failed to add PCB (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'project', msg);
          return;
        }
        appendLog('ok', 'project', `Created PCB file ${data.name}.kicad_pcb`);
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'project', msg);
      } finally {
        setBusy(false);
      }
    },
    [appendLog, refreshProjects, setBusy, setError],
  );

  const handleOpenPcbInIde = useCallback(
    async (pcbPath: string, companionSchPath?: string) => {
      setActivePcbPath(pcbPath);
      if (companionSchPath) {
        const existing = tabs.find((t) => t.schPath === companionSchPath);
        if (existing) {
          setActivePath(companionSchPath);
        } else {
          await openSchematic(companionSchPath, { focus: true });
        }
      }
      setViewMode('pcb');
    },
    [openSchematic, tabs],
  );

  const handleOpenInPcbnew = useCallback(
    async (overridePcbPath?: string) => {
      if (!overridePcbPath && !activeTab) return;
      setError(null);
      try {
        const { ok, status, data } = await openInPcbnewApi(
          overridePcbPath ? { pcbPath: overridePcbPath } : { schPath: activeTab!.schPath },
        );
        if (!ok) {
          const msg = data.error ?? `Failed to launch KiCad PCB Editor (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'kicad-pcb', msg);
          return;
        }
        appendLog(
          'ok',
          'kicad-pcb',
          data.createdNewPcb
            ? `Created & opened ${data.pcbPath} in KiCad PCB Editor`
            : `Opened ${data.pcbPath} in KiCad PCB Editor`,
        );
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'kicad-pcb', msg);
      }
    },
    [activeTab, appendLog, refreshProjects, setError],
  );

  const handleToggleLockRef = useCallback(
    async (ref: string) => {
      if (!activeTab) return;
      const isLocked = activeTab.lockedRefs.includes(ref);
      const nextLocks = isLocked
        ? activeTab.lockedRefs.filter((r) => r !== ref)
        : [...activeTab.lockedRefs, ref];
      try {
        const { ok, data } = await updateProjectLocksApi(activeTab.schPath, nextLocks);
        if (!ok || !data.lockedRefs) return;
        setTabs((prev) =>
          prev.map((t) =>
            t.schPath === activeTab.schPath ? { ...t, lockedRefs: data.lockedRefs! } : t,
          ),
        );
        appendLog('info', 'locks', `${isLocked ? 'Unlocked' : 'Locked'} ${ref} in ${activeTab.name}`);
      } catch {
        // Ignore transient lock failure
      }
    },
    [activeTab, appendLog],
  );

  const handleRestoreSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!activeTab) return;
      setBusy(true);
      setError(null);
      try {
        const { ok, status, data } = await restoreSnapshotApi(activeTab.schPath, snapshotId);
        if (!ok) {
          const msg = data.error ?? `Restore failed (HTTP ${status})`;
          setError(msg);
          appendLog('err', 'snapshot', msg);
          return;
        }
        const kicadOutOfSync = Boolean(data.kicadOutOfSync);
        upsertTabFromPayload(data, {
          focus: true,
          syncNote: `Restored ${nowTimeStr()}`,
          kicadOutOfSync,
        });
        if (kicadOutOfSync) {
          appendLog(
            'info',
            'kicad-sync',
            `Snapshot restored on disk — click "Reload in KiCad" when ready to refresh KiCad.`,
          );
        }
        appendLog('ok', 'snapshot', `Restored snapshot ${snapshotId} on ${activeTab.name}.kicad_sch`);
        setActivity((prev) => [
          ...prev,
          {
            id: `${Date.now()}`,
            timestamp: nowTimeStr(),
            schPath: activeTab.schPath,
            title: `Restored snapshot ${snapshotId}`,
            mode: agentMode,
            status: 'ok',
            steps: [
              'Reverted .kicad_sch cleanly and re-ran real kicad-cli ERC & SVG preview',
              ...(kicadOutOfSync
                ? [
                    'Desktop KiCad stayed untouched in background — click "Reload in KiCad" when ready',
                  ]
                : []),
            ],
          },
        ]);
        void refreshProjects();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'snapshot', msg);
      } finally {
        setBusy(false);
      }
    },
    [activeTab, agentMode, appendLog, refreshProjects, setActivity, setBusy, setError, upsertTabFromPayload],
  );

  const handleOpenInKicad = useCallback(async () => {
    if (!activeTab) return;
    setError(null);
    try {
      const { ok, status, data } = await openInKicadApi(activeTab.schPath);
      if (!ok) {
        const msg = data.error ?? `Failed to launch KiCad (HTTP ${status})`;
        setError(msg);
        appendLog('err', 'kicad', msg);
        return;
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.schPath === activeTab.schPath ? { ...t, kicadOutOfSync: false } : t,
        ),
      );
      appendLog(
        'ok',
        'kicad',
        data.restartedExisting
          ? `Reloaded ${activeTab.name}.kicad_sch in KiCad Schematic Editor`
          : `Opened ${activeTab.name}.kicad_sch directly in KiCad Schematic Editor`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'kicad', msg);
    }
  }, [activeTab, appendLog, setError]);

  const handleExportPdf = useCallback(async () => {
    if (!activeTab) return;
    try {
      const res = await exportPdfApi(activeTab.schPath);
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        const msg = errData.error ?? `PDF export failed (HTTP ${res.status})`;
        setError(msg);
        appendLog('err', 'export', msg);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeTab.name}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      appendLog(
        'ok',
        'export',
        `Exported ${activeTab.name}.pdf (${Math.round(blob.size / 1024)} KB)`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      appendLog('err', 'export', msg);
    }
  }, [activeTab, appendLog, setError]);

  const handleDownloadBomCsv = useCallback(() => {
    if (!activeTab) return;
    const blob = new Blob([activeTab.bom.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTab.name}-bom.csv`;
    a.click();
    URL.revokeObjectURL(url);
    appendLog('ok', 'export', `Exported ${activeTab.name}-bom.csv`);
  }, [activeTab, appendLog]);

  const handleZoomChange = useCallback((schPath: string, nextZoom: number) => {
    setTabs((prev) =>
      prev.map((t) => (t.schPath === schPath ? { ...t, zoomPct: nextZoom } : t)),
    );
  }, []);

  const handleSheetChange = useCallback((schPath: string, idx: number) => {
    setTabs((prev) =>
      prev.map((t) => (t.schPath === schPath ? { ...t, activeSheetIdx: idx } : t)),
    );
  }, []);

  const latestUndoSnap = activeTab
    ? [...activeTab.snapshots].reverse().find((s) => s.sha256 !== activeTab.sha256) ?? null
    : null;

  return {
    health,
    workspaceDir,
    projects,
    demos,
    tabs,
    activePath,
    setActivePath,
    activeTab,
    viewMode,
    setViewMode,
    activePcbPath,
    setActivePcbPath,
    latestUndoSnap,
    refreshHealth,
    refreshProjects,
    upsertTabFromPayload,
    openSchematic,
    handleCreateProject,
    handleCloneProject,
    handleCloseTab,
    handleSaveProjectNotes,
    handleAddSchematicToProject,
    handleAddPcbToProject,
    handleOpenPcbInIde,
    handleOpenInPcbnew,
    handleToggleLockRef,
    handleRestoreSnapshot,
    handleOpenInKicad,
    handleExportPdf,
    handleDownloadBomCsv,
    handleZoomChange,
    handleSheetChange,
  };
}
