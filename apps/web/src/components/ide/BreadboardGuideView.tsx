import type { BreadboardGuide, PlacedSymbolInfo } from '@labware/core';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AiEffortLevel } from '../../types/ide';

interface BreadboardGuideViewProps {
  schPath: string;
  projectName: string;
  sha256: string;
  symbols: PlacedSymbolInfo[];
  selectedModel: string;
  selectedEffort: AiEffortLevel;
}

const WIRE_COLOR_CSS: Record<string, { bg: string; fg: string; border: string }> = {
  Red: { bg: '#c0392b', fg: '#ffffff', border: '#e74c3c' },
  Black: { bg: '#1f2328', fg: '#f0f6fc', border: '#484f58' },
  Orange: { bg: '#d35400', fg: '#ffffff', border: '#e67e22' },
  Yellow: { bg: '#d4ac0d', fg: '#111111', border: '#f1c40f' },
  Blue: { bg: '#1f6feb', fg: '#ffffff', border: '#58a6ff' },
  Green: { bg: '#238636', fg: '#ffffff', border: '#3fb950' },
  White: { bg: '#e6edf3', fg: '#111111', border: '#8b949e' },
  Purple: { bg: '#8957e5', fg: '#ffffff', border: '#a371f7' },
};

export function BreadboardGuideView({
  schPath,
  projectName,
  sha256,
  symbols,
  selectedModel,
  selectedEffort,
}: BreadboardGuideViewProps) {
  const [guide, setGuide] = useState<BreadboardGuide | null>(null);
  const [isStale, setIsStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generatingScope, setGeneratingScope] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastRequest, setLastRequest] = useState<{
    scope: 'full' | 'partial';
    sectionId?: string;
    targetRefs?: string[];
    userInstruction?: string;
  } | null>(null);

  // Partial regeneration drawer state
  const [showPartialBox, setShowPartialBox] = useState(false);
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);
  const [customInstruction, setCustomInstruction] = useState('');

  // Persisted step checkboxes per project
  const storageKey = `labware.breadboard.checks.${schPath}`;
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setCheckedSteps(raw ? (JSON.parse(raw) as Record<number, boolean>) : {});
    } catch {
      setCheckedSteps({});
    }
  }, [storageKey]);

  const toggleStep = (step: number) => {
    setCheckedSteps((prev) => {
      const next = { ...prev, [step]: !prev[step] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  };

  const fetchSavedGuide = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/projects/breadboard-guide?schPath=${encodeURIComponent(schPath)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as { guide: BreadboardGuide | null; isStale: boolean };
      setGuide(data.guide);
      setIsStale(data.isStale);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [schPath, sha256]);

  useEffect(() => {
    void fetchSavedGuide();
  }, [fetchSavedGuide]);

  const runGenerate = async (req: {
    scope: 'full' | 'partial';
    sectionId?: string;
    targetRefs?: string[];
    userInstruction?: string;
  }) => {
    setGeneratingScope(req.sectionId ?? req.scope);
    setError(null);
    setLastRequest(req);
    try {
      const res = await fetch('/api/projects/breadboard-guide/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schPath,
          scope: req.scope,
          sectionId: req.sectionId,
          targetRefs: req.targetRefs,
          userInstruction: req.userInstruction,
          model: selectedModel || undefined,
          effort: selectedEffort,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        guide?: BreadboardGuide;
        error?: string;
      };
      if (!res.ok || !data.guide) {
        throw new Error(data.error ?? `Guide generation failed (HTTP ${res.status})`);
      }
      setGuide(data.guide);
      setIsStale(false);
      setShowPartialBox(false);
      setCustomInstruction('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingScope(null);
    }
  };

  const nonPowerSymbols = symbols.filter((s) => !s.isPower);
  const totalSteps = guide
    ? guide.sections.reduce((acc, s) => acc + s.wires.length, 0)
    : 0;
  const completedSteps = guide
    ? guide.sections.reduce(
        (acc, s) => acc + s.wires.filter((w) => checkedSteps[w.step]).length,
        0,
      )
    : 0;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minBlockSize: 0,
        background: 'var(--bg-surface)',
        borderLeft: '1px solid var(--border-subtle)',
      }}
    >
      {/* Header Bar */}
      <div
        className="row-between"
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div className="btn-row" style={{ gap: 6 }}>
          <Wrench size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <strong style={{ fontSize: '0.82rem' }}>Breadboard Build Guide</strong>
          {guide && totalSteps > 0 && (
            <span className="badge badge-ok mono">
              {completedSteps}/{totalSteps} wires
            </span>
          )}
          {isStale && (
            <span className="badge badge-warn" title="Schematic changed since this guide was created">
              Schematic updated
            </span>
          )}
        </div>

        <div className="btn-row" style={{ gap: 5 }}>
          {guide && (
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.72rem', padding: '3px 8px' }}
              disabled={Boolean(generatingScope)}
              onClick={() => setShowPartialBox((v) => !v)}
            >
              <Cpu size={12} aria-hidden="true" /> Regenerate Part…
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ fontSize: '0.72rem', padding: '3px 9px' }}
            disabled={Boolean(generatingScope) || nonPowerSymbols.length === 0}
            onClick={() => void runGenerate({ scope: 'full' })}
          >
            {generatingScope === 'full' ? (
              <>
                <Loader2 size={12} className="spin-icon" aria-hidden="true" /> Building…
              </>
            ) : (
              <>
                <Sparkles size={12} aria-hidden="true" />{' '}
                {guide ? 'Regenerate Full Guide' : 'Generate Breadboard Guide'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Partial Regeneration Drawer */}
      {showPartialBox && guide && (
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-app)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div className="row-between">
            <strong style={{ fontSize: '0.74rem' }}>
              Regenerate Only a Specific Part or Subsystem
            </strong>
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.68rem', padding: '2px 6px' }}
              onClick={() => setShowPartialBox(false)}
            >
              Close
            </button>
          </div>
          <div className="btn-row" style={{ flexWrap: 'wrap', gap: 4 }}>
            {nonPowerSymbols.map((sym) => {
              const active = selectedRefs.includes(sym.ref);
              return (
                <button
                  key={sym.ref}
                  type="button"
                  className={`btn ${active ? 'btn-primary' : ''}`}
                  style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                  onClick={() =>
                    setSelectedRefs((prev) =>
                      prev.includes(sym.ref)
                        ? prev.filter((r) => r !== sym.ref)
                        : [...prev, sym.ref],
                    )
                  }
                >
                  {sym.ref} ({sym.value})
                </button>
              );
            })}
          </div>
          <div className="btn-row" style={{ gap: 6 }}>
            <input
              id="breadboard-partial-instruction"
              name="breadboardPartialInstruction"
              type="text"
              className="input-sm"
              style={{ flex: 1 }}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              placeholder="Optional note (e.g. 'Explain the OLED I2C pull-ups and power rail carefully')…"
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                Boolean(generatingScope) ||
                (selectedRefs.length === 0 && !customInstruction.trim())
              }
              onClick={() =>
                void runGenerate({
                  scope: 'partial',
                  targetRefs: selectedRefs.length > 0 ? selectedRefs : undefined,
                  userInstruction: customInstruction.trim() || undefined,
                })
              }
            >
              {generatingScope === 'partial' ? (
                <Loader2 size={12} className="spin-icon" aria-hidden="true" />
              ) : (
                <RefreshCw size={12} aria-hidden="true" />
              )}{' '}
              Regenerate Selection
            </button>
          </div>
        </div>
      )}

      {/* Body */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        {error && (
          <div className="banner-err" role="alert" style={{ flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <div style={{ fontSize: '0.75rem' }}>{error}</div>
            </div>
            {lastRequest && (
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={Boolean(generatingScope)}
                  onClick={() => void runGenerate(lastRequest)}
                >
                  <RefreshCw size={12} aria-hidden="true" /> Retry
                </button>
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Loader2 size={14} className="spin-icon" aria-hidden="true" /> Loading breadboard
            guide…
          </div>
        ) : !guide ? (
          <div className="section-card" style={{ gap: 8, padding: 14 }}>
            <strong style={{ fontSize: '0.84rem' }}>
              Build {projectName} on a Real Breadboard
            </strong>
            <p className="muted" style={{ margin: 0, fontSize: '0.76rem', lineHeight: 1.5 }}>
              LabWare reads your real KiCad netlist ({nonPowerSymbols.length} components) and
              creates a crystal-clear, color-coded, pin-by-pin breadboard wiring walkthrough side by
              side with your schematic.
            </p>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={Boolean(generatingScope) || nonPowerSymbols.length === 0}
                onClick={() => void runGenerate({ scope: 'full' })}
              >
                {generatingScope === 'full' ? (
                  <>
                    <Loader2 size={13} className="spin-icon" aria-hidden="true" /> Generating
                    wire-by-wire steps…
                  </>
                ) : (
                  <>
                    <Sparkles size={13} aria-hidden="true" /> Generate Step-by-Step Guide
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Overview & Safety */}
            <div className="section-card" style={{ gap: 6 }}>
              <div style={{ fontSize: '0.78rem', lineHeight: 1.5 }}>{guide.overview}</div>
              {guide.safetyChecklist.length > 0 && (
                <div
                  className="banner-info"
                  style={{ flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}
                >
                  <strong style={{ fontSize: '0.72rem', display: 'flex', gap: 5, alignItems: 'center' }}>
                    <ShieldAlert size={13} aria-hidden="true" /> Before Wiring (Safety Checklist)
                  </strong>
                  {guide.safetyChecklist.map((tip, i) => (
                    <div key={i} style={{ fontSize: '0.71rem' }}>
                      • {tip}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Parts & Orientation Prep */}
            <details className="section-card" open>
              <summary style={{ cursor: 'pointer', fontSize: '0.76rem', fontWeight: 600 }}>
                Parts &amp; Breadboard Placement ({guide.toolsAndParts.length} components)
              </summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                {guide.toolsAndParts.map((part) => (
                  <div
                    key={part.ref}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '64px 96px 1fr',
                      gap: 8,
                      fontSize: '0.72rem',
                      padding: '4px 6px',
                      borderRadius: 'var(--radius-xs)',
                      background: 'var(--bg-app)',
                    }}
                  >
                    <strong className="mono">{part.ref}</strong>
                    <span
                      className="mono muted"
                      style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}
                    >
                      {part.value}
                    </span>
                    <span style={{ overflowWrap: 'anywhere' }}>{part.breadboardNotes}</span>
                  </div>
                ))}
              </div>
            </details>

            {/* Step-by-Step Sections */}
            {guide.sections.map((section, sIdx) => {
              const sectionDone =
                section.wires.length > 0 && section.wires.every((w) => checkedSteps[w.step]);
              const isRegenThis = generatingScope === section.id;
              return (
                <div
                  key={section.id}
                  className="section-card"
                  style={{
                    gap: 8,
                    borderColor: sectionDone ? 'var(--ok)' : undefined,
                  }}
                >
                  <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div className="btn-row" style={{ gap: 6 }}>
                      {sectionDone ? (
                        <CheckCircle2 size={14} style={{ color: 'var(--ok)' }} aria-hidden="true" />
                      ) : (
                        <span className="badge badge-info mono">Step {sIdx + 1}</span>
                      )}
                      <strong style={{ fontSize: '0.8rem' }}>{section.title}</strong>
                      <span className="mono muted" style={{ fontSize: '0.68rem' }}>
                        [{section.targetRefs.join(', ')}]
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                      disabled={Boolean(generatingScope)}
                      title={`Regenerate only "${section.title}"`}
                      onClick={() =>
                        void runGenerate({
                          scope: 'partial',
                          sectionId: section.id,
                          targetRefs: section.targetRefs,
                        })
                      }
                    >
                      {isRegenThis ? (
                        <Loader2 size={11} className="spin-icon" aria-hidden="true" />
                      ) : (
                        <RefreshCw size={11} aria-hidden="true" />
                      )}{' '}
                      Regenerate Section
                    </button>
                  </div>

                  <div
                    className="muted"
                    style={{
                      fontSize: '0.73rem',
                      background: 'var(--bg-app)',
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    <strong>Placement:</strong> {section.placementTip}
                  </div>

                  {/* Wire-by-wire table */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {section.wires.map((w) => {
                      const done = Boolean(checkedSteps[w.step]);
                      const cStyle = WIRE_COLOR_CSS[w.wireColor] ?? WIRE_COLOR_CSS.White!;
                      return (
                        <label
                          key={`${section.id}-${w.step}`}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 8,
                            padding: '6px 8px',
                            borderRadius: 'var(--radius-xs)',
                            border: '1px solid var(--border-subtle)',
                            background: done ? 'rgba(46, 160, 67, 0.08)' : 'var(--bg-app)',
                            opacity: done ? 0.72 : 1,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={done}
                            onChange={() => toggleStep(w.step)}
                            style={{ marginTop: 2 }}
                          />
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                                fontSize: '0.74rem',
                              }}
                            >
                              <span className="mono muted" style={{ fontWeight: 600 }}>
                                #{w.step}
                              </span>
                              <span
                                style={{
                                  fontSize: '0.66rem',
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: 99,
                                  background: cStyle.bg,
                                  color: cStyle.fg,
                                  border: `1px solid ${cStyle.border}`,
                                }}
                              >
                                {w.wireColor}
                              </span>
                              <span className="mono" style={{ fontWeight: 600 }}>
                                {w.fromRef} ({w.fromPin}) → {w.toRef} ({w.toPin})
                              </span>
                              <span className="badge badge-muted mono">{w.netName}</span>
                            </div>
                            <div className="muted" style={{ fontSize: '0.71rem', lineHeight: 1.35 }}>
                              {w.note}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  <div
                    style={{
                      fontSize: '0.71rem',
                      color: 'var(--ok)',
                      display: 'flex',
                      gap: 5,
                      alignItems: 'center',
                    }}
                  >
                    <CheckCircle2 size={12} aria-hidden="true" />
                    <span>
                      <strong>Verify:</strong> {section.verificationCheck}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* First Power-On Sequence */}
            {guide.firstPowerOnSteps.length > 0 && (
              <div className="section-card" style={{ gap: 5, borderColor: 'var(--accent)' }}>
                <strong style={{ fontSize: '0.77rem' }}>First Power-On &amp; Smoke-Test</strong>
                {guide.firstPowerOnSteps.map((step, i) => (
                  <div key={i} style={{ fontSize: '0.73rem', lineHeight: 1.45 }}>
                    <strong>{i + 1}.</strong> {step}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
