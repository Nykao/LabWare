import type {
  FirmwareFramework,
  FirmwareStarterResult,
  PcbAdvisorResult,
} from '@labware/core';
import {
  Bug,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Cpu,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Layers,
  Play,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  BottomPanelTab,
  OpenSchematicTab,
  OutputLogEntry,
  TerminalEntry,
  TerminalTraceEntry,
} from '../../types/ide';

interface BottomPanelProps {
  activePanelTab: BottomPanelTab;
  activeSchematic: OpenSchematicTab | null;
  workspaceDir: string;
  logs: OutputLogEntry[];
  terminalTrace: TerminalTraceEntry[];
  busy: boolean;
  onSelectPanelTab: (tab: BottomPanelTab) => void;
  onClearLogs: () => void;
  onClearTerminalTrace: () => void;
  onCopyDebugReport: () => Promise<boolean>;
  onDebugWithAi: () => void;
  onDownloadBomCsv: () => void;
  onFixErrorsWithAi: () => void;
  onAskAboutFinding: (prompt: string) => void;
  onOpenInPcbnew: () => void;
  onClose: () => void;
}

export function BottomPanel({
  activePanelTab,
  activeSchematic,
  workspaceDir,
  logs,
  terminalTrace,
  busy,
  onSelectPanelTab,
  onClearLogs,
  onClearTerminalTrace,
  onCopyDebugReport,
  onDebugWithAi,
  onDownloadBomCsv,
  onFixErrorsWithAi,
  onAskAboutFinding,
  onOpenInPcbnew,
  onClose,
}: BottomPanelProps) {
  const [fwFramework, setFwFramework] = useState<FirmwareFramework>('arduino');
  const [fwResult, setFwResult] = useState<FirmwareStarterResult | null>(null);
  const [pcbResult, setPcbResult] = useState<PcbAdvisorResult | null>(null);
  const [loadingHandoff, setLoadingHandoff] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  // Interactive Safe Workspace Terminal state (notes.md #8)
  const [termInput, setTermInput] = useState('');
  const [termRunning, setTermRunning] = useState(false);
  const [termHistory, setTermHistory] = useState<Array<TerminalEntry & { createdAtMs: number }>>([]);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [cmdCursor, setCmdCursor] = useState<number>(-1);
  const termBottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activePanelTab === 'terminal') {
      requestAnimationFrame(() => termBottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    }
  }, [activePanelTab, terminalTrace.length, termHistory.length]);

  const runTerminalCommand = async (rawCommand: string) => {
    const command = rawCommand.trim();
    if (!command || termRunning) return;
    setTermRunning(true);
    setCmdHistory((prev) => [...prev.slice(-29), command]);
    setCmdCursor(-1);
    setTermInput('');
    try {
      const res = await fetch('/api/terminal/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command,
          cwd: activeSchematic?.projectDir || workspaceDir || undefined,
        }),
      });
      const data = (await res.json()) as {
        exitCode?: number;
        cwd?: string;
        stdout?: string;
        stderr?: string;
        durationMs?: number;
        error?: string;
      };
      setTermHistory((prev) => [
        ...prev.slice(-39),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          createdAtMs: Date.now(),
          command,
          cwd: data.cwd ?? workspaceDir,
          exitCode: data.exitCode ?? (res.ok ? 0 : 1),
          stdout: data.stdout ?? '',
          stderr: data.stderr ?? data.error ?? '',
          durationMs: data.durationMs ?? 0,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
      requestAnimationFrame(() => termBottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    } catch (err) {
      setTermHistory((prev) => [
        ...prev.slice(-39),
        {
          id: `${Date.now()}-err`,
          createdAtMs: Date.now(),
          command,
          cwd: workspaceDir,
          exitCode: 1,
          stdout: '',
          stderr: err instanceof Error ? err.message : String(err),
          durationMs: 0,
          timestamp: new Date().toLocaleTimeString(),
        },
      ]);
    } finally {
      setTermRunning(false);
    }
  };

  // Reset handoff results when switching schematics or when schematic content changes
  useEffect(() => {
    setFwResult(null);
    setPcbResult(null);
  }, [activeSchematic?.schPath, activeSchematic?.sha256]);

  const val = activeSchematic?.validation;
  const totalErrs = val?.errorCount ?? 0;
  const totalWarns = val?.warningCount ?? 0;
  const totalProblemCount = val?.findings.length ?? 0;

  const sourceBadge = (source: string) => {
    if (source === 'maker-safety') return { label: 'Maker Safety', cls: 'badge-err' };
    if (source === 'kicad-erc') return { label: 'KiCad ERC', cls: 'badge-info' };
    return { label: source, cls: 'badge-warn' };
  };

  const handleFetchFirmware = async (framework: FirmwareFramework) => {
    if (!activeSchematic) return;
    setLoadingHandoff(true);
    try {
      const res = await fetch('/api/projects/firmware-starter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: activeSchematic.schPath, framework }),
      });
      if (res.ok) {
        setFwResult((await res.json()) as FirmwareStarterResult);
      }
    } finally {
      setLoadingHandoff(false);
    }
  };

  const handleFetchPcbAdvisor = async () => {
    if (!activeSchematic) return;
    setLoadingHandoff(true);
    try {
      const res = await fetch('/api/projects/pcb-advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath: activeSchematic.schPath }),
      });
      if (res.ok) {
        setPcbResult((await res.json()) as PcbAdvisorResult);
      }
    } finally {
      setLoadingHandoff(false);
    }
  };

  const handleDownloadFirmware = () => {
    if (!fwResult) return;
    const blob = new Blob([fwResult.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fwResult.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="ide-bottom-panel" aria-label="Bottom IDE Panel">
      <div className="bottom-panel-header">
        <div className="btn-row" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activePanelTab === 'problems'}
            className={`tab-pill ${activePanelTab === 'problems' ? 'tab-pill-active' : ''}`}
            onClick={() => onSelectPanelTab('problems')}
          >
            <ShieldAlert size={13} aria-hidden="true" />
            <span>Problems</span>
            <span
              className={`badge ${
                totalErrs > 0 ? 'badge-err' : totalWarns > 0 ? 'badge-warn' : 'badge-ok'
              }`}
            >
              {totalProblemCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activePanelTab === 'output'}
            className={`tab-pill ${activePanelTab === 'output' ? 'tab-pill-active' : ''}`}
            onClick={() => onSelectPanelTab('output')}
          >
            <Terminal size={13} aria-hidden="true" />
            <span>KiCad Output</span>
            <span className="badge badge-muted">{logs.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activePanelTab === 'bom'}
            className={`tab-pill ${activePanelTab === 'bom' ? 'tab-pill-active' : ''}`}
            onClick={() => onSelectPanelTab('bom')}
          >
            <FileSpreadsheet size={13} aria-hidden="true" />
            <span>BOM</span>
            <span className="badge badge-muted">{activeSchematic?.bom.rows.length ?? 0}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={false}
            disabled
            className="tab-pill"
            style={{ opacity: 0.42, cursor: 'not-allowed' }}
            title="Firmware & PCB Handoff is temporarily paused while core schematic features mature"
          >
            <Layers size={13} aria-hidden="true" />
            <span>Firmware &amp; PCB</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activePanelTab === 'terminal'}
            className={`tab-pill ${activePanelTab === 'terminal' ? 'tab-pill-active' : ''}`}
            onClick={() => onSelectPanelTab('terminal')}
          >
            <Terminal size={13} aria-hidden="true" />
            <span>Terminal</span>
            {termHistory.length + terminalTrace.length > 0 && (
              <span className="badge badge-muted">
                {termHistory.length + terminalTrace.length}
              </span>
            )}
          </button>
        </div>

        <div className="btn-row">
          {activePanelTab === 'terminal' && termHistory.length + terminalTrace.length > 0 && (
            <button
              type="button"
              className="btn btn-icon"
              title="Clear terminal output & AI trace"
              onClick={() => {
                setTermHistory([]);
                onClearTerminalTrace();
              }}
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          )}
          {activePanelTab === 'problems' && activeSchematic && totalErrs > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              title="Ask LabWare AI Assistant to fix the reported KiCad ERC & Maker Safety errors"
              onClick={onFixErrorsWithAi}
            >
              <Sparkles size={12} aria-hidden="true" /> Fix Errors with AI
            </button>
          )}
          {activePanelTab === 'output' && (
            <>
              <button
                type="button"
                className="btn"
                style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                title="Copy full sanitized Markdown debug report (logs, ERC, model/fallbacks) to clipboard"
                onClick={async () => {
                  const ok = await onCopyDebugReport();
                  if (ok) {
                    setCopiedReport(true);
                    setTimeout(() => setCopiedReport(false), 2000);
                  }
                }}
              >
                <ClipboardCopy size={12} aria-hidden="true" />{' '}
                {copiedReport ? 'Copied ✓' : 'Copy Debug Report'}
              </button>
              <button
                type="button"
                className="btn"
                style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                disabled={busy}
                title="Ask AI Diagnostic Engineer to analyze recent failures and ERC issues"
                onClick={onDebugWithAi}
              >
                <Bug size={12} aria-hidden="true" /> Debug with AI
              </button>
              {logs.length > 0 && (
                <button
                  type="button"
                  className="btn btn-icon"
                  title="Clear output log"
                  onClick={onClearLogs}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              )}
            </>
          )}
          {activePanelTab === 'bom' && activeSchematic && (
            <button type="button" className="btn" onClick={onDownloadBomCsv}>
              <Download size={12} aria-hidden="true" /> CSV
            </button>
          )}
          {activePanelTab === 'handoff' && activeSchematic && (
            <button type="button" className="btn btn-primary" onClick={onOpenInPcbnew}>
              <ExternalLink size={12} aria-hidden="true" /> Open KiCad PCB Editor
            </button>
          )}
          <button
            type="button"
            className="btn btn-icon"
            title="Hide bottom panel (Ctrl+`)"
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="bottom-panel-body">
        {activePanelTab === 'problems' && (
          <>
            {!activeSchematic || !val ? (
              <div className="muted">
                Open a schematic tab to view real KiCad ERC &amp; Maker Safety findings.
              </div>
            ) : totalProblemCount === 0 ? (
              <div className="btn-row" style={{ color: 'var(--ok)', padding: '6px 0' }}>
                <CheckCircle2 size={15} aria-hidden="true" />
                <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                  0 errors · 0 warnings — KiCad {val.kicadVersion} ERC ({val.kicadErcDurationMs} ms)
                  + Maker Safety ({val.netlistSummary.componentCount} parts,{' '}
                  {val.netlistSummary.netCount} nets)
                </span>
              </div>
            ) : (
              <table className="ide-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Source</th>
                    <th>Rule</th>
                    <th>Description &amp; Suggested Fix</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {val.findings.map((f) => {
                    const src = sourceBadge(f.source);
                    return (
                      <tr key={f.id}>
                        <td>
                          <span
                            className={`badge ${
                              f.severity === 'error'
                                ? 'badge-err'
                                : f.severity === 'warning'
                                  ? 'badge-warn'
                                  : 'badge-muted'
                            }`}
                          >
                            {f.severity}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${src.cls}`}>{src.label}</span>
                        </td>
                        <td className="mono">{f.code}</td>
                        <td>
                          <div>{f.message}</div>
                          {f.suggestedFix && (
                            <div className="muted" style={{ fontSize: '0.72rem', marginTop: 2 }}>
                              <strong>Fix:</strong> {f.suggestedFix}
                            </div>
                          )}
                          {f.details && (
                            <div className="mono muted" style={{ fontSize: '0.68rem', marginTop: 2 }}>
                              {f.details}
                            </div>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                            onClick={() =>
                              onAskAboutFinding(
                                `Explain and help fix this ${f.source} finding [${f.code}]: ${f.message}`,
                              )
                            }
                          >
                            <Sparkles size={11} aria-hidden="true" /> Ask AI
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}

        {activePanelTab === 'output' && (
          <>
            {logs.length === 0 ? (
              <div className="muted">
                Real <code>kicad-cli</code> runs, project operations, and live KiCad disk sync
                events appear here.
              </div>
            ) : (
              <ul className="output-log">
                {logs.map((entry) => (
                  <li key={entry.id} className="output-log-row">
                    <span className="log-time">[{entry.timestamp}]</span>
                    <span
                      className={
                        entry.level === 'ok'
                          ? 'log-ok'
                          : entry.level === 'err'
                            ? 'log-err'
                            : 'log-info'
                      }
                    >
                      [{entry.source}]
                    </span>
                    <span>{entry.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {activePanelTab === 'bom' && (
          <>
            {!activeSchematic ? (
              <div className="muted">Open a schematic tab to inspect its live KiCad BOM.</div>
            ) : activeSchematic.bom.rows.length === 0 ? (
              <div className="muted">No BOM parts in {activeSchematic.name}.kicad_sch yet.</div>
            ) : (
              <table className="ide-table">
                <thead>
                  <tr>
                    <th>Refs</th>
                    <th>Value</th>
                    <th>Footprint</th>
                    <th>Qty</th>
                    <th>DNP</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSchematic.bom.rows.map((r, i) => (
                    <tr key={`${r.refs}-${i}`}>
                      <td className="mono">{r.refs}</td>
                      <td>{r.value}</td>
                      <td className="mono">{r.footprint || '—'}</td>
                      <td>{r.qty}</td>
                      <td>{r.dnp || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}

        {activePanelTab === 'handoff' && (
          <>
            {!activeSchematic ? (
              <div className="muted">
                Open a schematic tab to generate MCU starter firmware and PCB stackup options from
                its real KiCad netlist.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {/* MCU Firmware Starter */}
                <div className="section-card">
                  <div className="section-title">
                    <span className="btn-row">
                      <Code2 size={13} aria-hidden="true" /> MCU Starter Firmware (Real Netlist)
                    </span>
                    <div className="btn-row">
                      <select
                        id="handoff-firmware-framework"
                        name="firmwareFramework"
                        aria-label="Firmware framework"
                        className="select-sm"
                        style={{ inlineSize: 'auto', padding: '2px 6px', fontSize: '0.72rem' }}
                        value={fwFramework}
                        onChange={(e) => {
                          const next = e.target.value as FirmwareFramework;
                          setFwFramework(next);
                          if (fwResult) void handleFetchFirmware(next);
                        }}
                      >
                        <option value="arduino">Arduino (.ino)</option>
                        <option value="micropython">MicroPython (.py)</option>
                        <option value="pins-header">C Header (pins.h)</option>
                      </select>
                      <button
                        type="button"
                        className="btn"
                        disabled={loadingHandoff}
                        onClick={() => void handleFetchFirmware(fwFramework)}
                      >
                        <Cpu size={12} aria-hidden="true" /> Generate
                      </button>
                      {fwResult?.mcu && (
                        <button type="button" className="btn btn-primary" onClick={handleDownloadFirmware}>
                          <Download size={12} aria-hidden="true" /> {fwResult.filename}
                        </button>
                      )}
                    </div>
                  </div>
                  {totalErrs > 0 && (
                    <div className="muted" style={{ color: 'var(--warn)', fontSize: '0.72rem' }}>
                      Tip: Resolve the {totalErrs} schematic error(s) first so your firmware pin map
                      matches a clean ERC-verified circuit.
                    </div>
                  )}
                  {fwResult ? (
                    <>
                      <div className="muted" style={{ fontSize: '0.72rem' }}>
                        {fwResult.notes.join(' · ')}
                      </div>
                      <pre
                        className="mono"
                        style={{
                          margin: 0,
                          padding: 8,
                          background: 'var(--bg-app)',
                          borderRadius: 'var(--radius-xs)',
                          border: '1px solid var(--border-subtle)',
                          maxBlockSize: 120,
                          overflow: 'auto',
                          fontSize: '0.7rem',
                        }}
                      >
                        {fwResult.code}
                      </pre>
                    </>
                  ) : (
                    <div className="muted">
                      Detects ESP32 / ESP32-S3 / Arduino / Raspberry Pi Pico / STM32 from the real
                      KiCad netlist and generates pin-accurate starter code.
                    </div>
                  )}
                </div>

                {/* PCB Stackup Advisor */}
                <div className="section-card">
                  <div className="section-title">
                    <span className="btn-row">
                      <Layers size={13} aria-hidden="true" /> PCB Stackup &amp; Board Advisor
                    </span>
                    <button
                      type="button"
                      className="btn"
                      disabled={loadingHandoff}
                      onClick={() => void handleFetchPcbAdvisor()}
                    >
                      Analyze PCB Options
                    </button>
                  </div>
                  {pcbResult ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="muted" style={{ fontSize: '0.71rem' }}>
                        {pcbResult.summary.componentCount} parts · {pcbResult.summary.netCount} nets
                        · Rails: {pcbResult.summary.powerRails.join(', ') || 'none'}
                      </div>
                      {pcbResult.options.map((opt) => (
                        <div
                          key={opt.id}
                          className="section-card"
                          style={{
                            background: 'var(--bg-surface)',
                            padding: '6px 8px',
                            borderColor: opt.recommended ? 'var(--accent)' : 'var(--border-subtle)',
                          }}
                        >
                          <div className="row-between">
                            <strong style={{ fontSize: '0.74rem' }}>{opt.title}</strong>
                            <span className={`badge ${opt.recommended ? 'badge-ok' : 'badge-muted'}`}>
                              {opt.layers}L · {opt.copperWeightOz}oz · {opt.estimatedDimensionsMm}
                            </span>
                          </div>
                          <div className="muted" style={{ fontSize: '0.7rem' }}>
                            {opt.rationale}
                          </div>
                          <div className="mono muted" style={{ fontSize: '0.68rem' }}>
                            Traces: {opt.traceWidthGuidance}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="muted">
                      Analyzes power rails, wireless RF modules, high-current motor loads, and I²C
                      buses to recommend 2-layer vs. 4-layer stackups, dimensions, connectors, and
                      trace widths before launching KiCad PCB Editor.
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
        {activePanelTab === 'terminal' && (
          <div className="terminal-shell">
            <div className="btn-row" style={{ gap: 5, marginBottom: 6 }}>
              <span className="muted" style={{ fontSize: '0.69rem' }}>
                Quick run:
              </span>
              <button
                type="button"
                className="btn"
                style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                disabled={termRunning}
                onClick={() => void runTerminalCommand('kicad-cli --version')}
              >
                kicad-cli --version
              </button>
              <button
                type="button"
                className="btn"
                style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                disabled={termRunning}
                onClick={() => void runTerminalCommand('ls -la')}
              >
                ls -la
              </button>
              {activeSchematic && (
                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                  disabled={termRunning}
                  onClick={() =>
                    void runTerminalCommand(`kicad-cli sch erc "${activeSchematic.schPath}"`)
                  }
                >
                  ERC active schematic
                </button>
              )}
              <button
                type="button"
                className="btn"
                style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                disabled={termRunning}
                onClick={() => void runTerminalCommand('help')}
              >
                help
              </button>
            </div>

            <div className="terminal-output mono">
              {termHistory.length === 0 && terminalTrace.length === 0 ? (
                <div className="muted" style={{ fontSize: '0.72rem' }}>
                  LabWare Activity &amp; Safe Workspace Terminal (
                  {activeSchematic?.projectDir || workspaceDir || 'workspace'}). AI prompts,
                  completed steps, and answers stream here automatically — or run{' '}
                  <code>kicad-cli --version</code>, <code>ls -la</code>, <code>pwd</code>, or{' '}
                  <code>help</code>.
                </div>
              ) : (
                [
                  ...terminalTrace.map((t) => ({ itemKind: 'trace' as const, ts: t.createdAtMs, trace: t })),
                  ...termHistory.map((c) => ({ itemKind: 'cmd' as const, ts: c.createdAtMs, cmd: c })),
                ]
                  .sort((a, b) => a.ts - b.ts)
                  .map((item) => {
                    if (item.itemKind === 'cmd') {
                      const entry = item.cmd;
                      return (
                        <div key={entry.id} style={{ marginBottom: 8 }}>
                          <div className="row-between" style={{ fontSize: '0.71rem' }}>
                            <span>
                              <span className="muted">[{entry.timestamp}]</span>{' '}
                              <span className="log-info">$</span> <strong>{entry.command}</strong>
                            </span>
                            <span className={entry.exitCode === 0 ? 'log-ok' : 'log-err'}>
                              exit {entry.exitCode} · {entry.durationMs}ms
                            </span>
                          </div>
                          {entry.stdout && <pre className="terminal-pre">{entry.stdout}</pre>}
                          {entry.stderr && (
                            <pre className="terminal-pre" style={{ color: 'var(--err)' }}>
                              {entry.stderr}
                            </pre>
                          )}
                        </div>
                      );
                    }

                    const tr = item.trace;
                    const prefixMap: Record<
                      TerminalTraceEntry['kind'],
                      { symbol: string; cls: string; border?: string }
                    > = {
                      prompt: { symbol: '▶', cls: 'log-info', border: 'var(--accent)' },
                      stage_start: { symbol: '…', cls: 'muted' },
                      stage_done: { symbol: '✓', cls: 'log-ok' },
                      repair: { symbol: '↻', cls: 'badge-warn' },
                      answer: { symbol: '★', cls: 'log-ok', border: 'var(--ok)' },
                      error: { symbol: '✗', cls: 'log-err', border: 'var(--err)' },
                      info: { symbol: '•', cls: 'muted' },
                    };
                    const styleMeta = prefixMap[tr.kind];
                    const isBlock = tr.kind === 'prompt' || tr.kind === 'answer' || tr.kind === 'error';

                    return (
                      <div
                        key={tr.id}
                        style={{
                          marginBottom: isBlock ? 9 : 4,
                          padding: isBlock ? '6px 8px' : '1px 0',
                          borderLeft: styleMeta.border ? `2px solid ${styleMeta.border}` : undefined,
                          background: isBlock ? 'var(--bg-surface)' : undefined,
                          borderRadius: isBlock ? 'var(--radius-xs)' : undefined,
                        }}
                      >
                        <div className="row-between" style={{ fontSize: '0.71rem', gap: 8 }}>
                          <span>
                            <span className="muted">[{tr.timestamp}]</span>{' '}
                            <span className={styleMeta.cls} style={{ fontWeight: 700 }}>
                              {styleMeta.symbol}
                            </span>{' '}
                            <strong style={{ color: tr.kind === 'error' ? 'var(--err)' : undefined }}>
                              {tr.title}
                            </strong>
                          </span>
                          {tr.meta && (
                            <span className="muted" style={{ fontSize: '0.67rem', flexShrink: 0 }}>
                              {tr.meta}
                            </span>
                          )}
                        </div>
                        {tr.detail && (
                          <pre
                            className="terminal-pre"
                            style={{
                              marginTop: 3,
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                              color:
                                tr.kind === 'error'
                                  ? 'var(--err)'
                                  : tr.kind === 'stage_start'
                                    ? 'var(--text-muted)'
                                    : 'var(--text-primary)',
                            }}
                          >
                            {tr.detail}
                          </pre>
                        )}
                      </div>
                    );
                  })
              )}
              <div ref={termBottomRef} />
            </div>

            <div className="btn-row" style={{ flexWrap: 'nowrap', marginTop: 6 }}>
              <span className="mono log-info">$</span>
              <input
                id="bottom-terminal-command"
                name="terminalCommand"
                aria-label="Workspace terminal command"
                type="text"
                className="input-sm input-mono"
                style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                disabled={termRunning}
                value={termInput}
                onChange={(e) => setTermInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void runTerminalCommand(termInput);
                  } else if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx =
                      cmdCursor === -1 ? cmdHistory.length - 1 : Math.max(0, cmdCursor - 1);
                    setCmdCursor(nextIdx);
                    setTermInput(cmdHistory[nextIdx] ?? '');
                  } else if (e.key === 'ArrowDown' && cmdCursor !== -1) {
                    e.preventDefault();
                    const nextIdx = cmdCursor + 1;
                    if (nextIdx >= cmdHistory.length) {
                      setCmdCursor(-1);
                      setTermInput('');
                    } else {
                      setCmdCursor(nextIdx);
                      setTermInput(cmdHistory[nextIdx] ?? '');
                    }
                  }
                }}
                placeholder="Type kicad-cli --version, ls -la, pwd, or help…"
              />
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: '4px 9px' }}
                disabled={termRunning || !termInput.trim()}
                onClick={() => void runTerminalCommand(termInput)}
              >
                <Play size={11} aria-hidden="true" /> Run
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
