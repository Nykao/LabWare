import type { BoardComponentPlacement, BoardPlacementLayout, BoardZoneKind } from '@labware/core';
import { Cpu, ExternalLink, Layers, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

interface BoardPlacementViewProps {
  schPath: string;
  sha256: string;
  aiThinking: boolean;
  proposalActive: boolean;
  onOpenInPcbnew: () => void;
}

const ZONE_COLORS: Record<BoardZoneKind, { fill: string; stroke: string; label: string }> = {
  'mcu-rf': { fill: '#1e3a5f', stroke: '#60a5fa', label: 'MCU / RF' },
  'power-io': { fill: '#4c1d24', stroke: '#f87171', label: 'Power / I/O' },
  'display-sensor': { fill: '#1e3d3b', stroke: '#34d399', label: 'Display / Sensor' },
  'driver-load': { fill: '#4a3214', stroke: '#fbbf24', label: 'Driver / Load' },
  passive: { fill: '#2c303a', stroke: '#cbd5e1', label: 'Passive' },
};

export function BoardPlacementView({
  schPath,
  sha256,
  aiThinking,
  proposalActive,
  onOpenInPcbnew,
}: BoardPlacementViewProps) {
  const [layout, setLayout] = useState<BoardPlacementLayout | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);

  const loadLayout = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/projects/board-placement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schPath }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        setError(errBody.error ?? 'Failed to compute board placement');
        return;
      }
      const data = (await res.json()) as BoardPlacementLayout;
      setLayout(data);
      setSelectedRef((prev) =>
        prev && data.components.some((c) => c.ref === prev)
          ? prev
          : (data.components[0]?.ref ?? null),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLayout();
  }, [schPath, sha256]);

  const selectedComp: BoardComponentPlacement | null =
    layout?.components.find((c) => c.ref === selectedRef) ?? null;
  const selectedConnectedNets = selectedComp
    ? selectedComp.nets.filter((n) => !/^unconnected-/i.test(n))
    : [];

  const compCenters = new Map<string, { cx: number; cy: number }>();
  if (layout) {
    for (const c of layout.components) {
      compCenters.set(c.ref, { cx: c.xMm + c.wMm / 2, cy: c.yMm + c.hMm / 2 });
    }
  }

  return (
    <div className="board-placement-pane" aria-label="Live Board Component Placement Preview">
      <div className="board-placement-header">
        <div className="btn-row" style={{ gap: 6 }}>
          <Layers size={13} aria-hidden="true" />
          <strong style={{ fontSize: '0.76rem' }}>Board Placement Preview</strong>
          {layout && (
            <span className="badge badge-muted mono">
              {layout.boardWidthMm}×{layout.boardHeightMm} mm · {layout.recommendedLayers}L
            </span>
          )}
          {aiThinking && (
            <span className="badge badge-info">
              <Loader2 size={10} className="spin-icon" aria-hidden="true" /> AI Analyzing…
            </span>
          )}
          {!aiThinking && proposalActive && (
            <span className="badge badge-warn">Review Pending</span>
          )}
        </div>
        <div className="btn-row" style={{ gap: 4 }}>
          <button
            type="button"
            className="btn btn-icon"
            title="Recompute placement from KiCad netlist"
            disabled={loading}
            onClick={() => void loadLayout()}
          >
            <RefreshCw size={12} className={loading ? 'spin-icon' : ''} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.7rem', padding: '3px 7px' }}
            onClick={onOpenInPcbnew}
            title="Open real KiCad PCB Editor (pcbnew)"
          >
            <ExternalLink size={11} aria-hidden="true" /> PCB Editor
          </button>
        </div>
      </div>

      <div className="board-placement-body">
        {error ? (
          <div className="banner-err">{error}</div>
        ) : loading && !layout ? (
          <div className="muted" style={{ margin: 'auto' }}>
            Computing netlist-grounded board placement…
          </div>
        ) : layout ? (
          <>
            <div className="board-svg-frame">
              <svg
                viewBox={`-6 -7 ${layout.boardWidthMm + 12} ${layout.boardHeightMm + 14}`}
                style={{ inlineSize: '100%', blockSize: 'auto', maxBlockSize: 320, display: 'block' }}
                aria-label={`Interactive PCB component placement preview (${layout.boardWidthMm} by ${layout.boardHeightMm} mm)`}
              >
                <defs>
                  <pattern
                    id="rfKeepoutHatch"
                    width="3"
                    height="3"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <line x1="0" y1="0" x2="0" y2="3" stroke="#f59e0b" strokeWidth="0.6" strokeOpacity="0.65" />
                  </pattern>
                </defs>

                {/* PCB Solder Mask Body & Yellow Edge.Cuts */}
                <rect
                  x={0}
                  y={0}
                  width={layout.boardWidthMm}
                  height={layout.boardHeightMm}
                  rx={2.5}
                  fill="#0d3b26"
                  stroke="#eab308"
                  strokeWidth={0.7}
                />

                {/* 4 Corner Mounting Holes (M3) */}
                {[
                  [3, 3],
                  [layout.boardWidthMm - 3, 3],
                  [3, layout.boardHeightMm - 3],
                  [layout.boardWidthMm - 3, layout.boardHeightMm - 3],
                ].map(([mx, my], idx) => (
                  <g key={idx}>
                    <circle cx={mx} cy={my} r={1.8} fill="#091510" stroke="#d4af37" strokeWidth={0.45} />
                  </g>
                ))}

                {/* Board Dimension Annotations */}
                <text
                  x={layout.boardWidthMm / 2}
                  y={-2.3}
                  textAnchor="middle"
                  fill="#94a3b8"
                  fontSize={2.8}
                  fontFamily="monospace"
                >
                  {layout.boardWidthMm} mm
                </text>
                <text
                  x={-2.3}
                  y={layout.boardHeightMm / 2}
                  textAnchor="middle"
                  fill="#94a3b8"
                  fontSize={2.8}
                  fontFamily="monospace"
                  transform={`rotate(-90 -2.3 ${layout.boardHeightMm / 2})`}
                >
                  {layout.boardHeightMm} mm
                </text>

                {/* RF Antenna Keepout Zones */}
                {layout.keepouts.map((ko, idx) => (
                  <g key={idx}>
                    <rect
                      x={ko.xMm}
                      y={ko.yMm}
                      width={ko.wMm}
                      height={ko.hMm}
                      fill="url(#rfKeepoutHatch)"
                      stroke="#f59e0b"
                      strokeWidth={0.45}
                      strokeDasharray="1.5 1"
                    />
                    <text
                      x={ko.xMm + ko.wMm / 2}
                      y={ko.yMm + 3.2}
                      textAnchor="middle"
                      fill="#fcd34d"
                      fontSize={2.1}
                      fontWeight="bold"
                    >
                      RF KEEPOUT
                    </text>
                  </g>
                ))}

                {/* Real Netlist Ratsnest Lines */}
                {layout.ratsnest.map((line, idx) => {
                  const a = compCenters.get(line.fromRef);
                  const b = compCenters.get(line.toRef);
                  if (!a || !b) return null;
                  const isHighlighted =
                    selectedRef === line.fromRef || selectedRef === line.toRef;
                  return (
                    <line
                      key={`${line.fromRef}-${line.toRef}-${idx}`}
                      x1={a.cx}
                      y1={a.cy}
                      x2={b.cx}
                      y2={b.cy}
                      stroke={line.isPower ? '#f87171' : '#38bdf8'}
                      strokeOpacity={isHighlighted ? 0.95 : 0.42}
                      strokeWidth={isHighlighted ? 0.65 : 0.35}
                      strokeDasharray={line.isPower ? '1 1' : '1.4 0.9'}
                    />
                  );
                })}

                {/* Placed Real Components */}
                {layout.components.map((comp) => {
                  const style = ZONE_COLORS[comp.zone];
                  const isSelected = selectedRef === comp.ref;
                  return (
                    <g
                      key={comp.ref}
                      role="button"
                      tabIndex={0}
                      aria-label={`Inspect ${comp.ref} (${comp.value})`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedRef(comp.ref)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedRef(comp.ref);
                        }
                      }}
                    >
                      <rect
                        x={comp.xMm}
                        y={comp.yMm}
                        width={comp.wMm}
                        height={comp.hMm}
                        rx={0.9}
                        fill={style.fill}
                        stroke={isSelected ? '#ffffff' : style.stroke}
                        strokeWidth={isSelected ? 0.95 : 0.55}
                      />
                      <text
                        x={comp.xMm + comp.wMm / 2}
                        y={comp.yMm + comp.hMm / 2 + (comp.hMm >= 9 ? -0.6 : 0.8)}
                        textAnchor="middle"
                        fill="#f8fafc"
                        fontSize={comp.wMm >= 14 ? 2.7 : 2.1}
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {comp.ref}
                      </text>
                      {comp.hMm >= 9 && (
                        <text
                          x={comp.xMm + comp.wMm / 2}
                          y={comp.yMm + comp.hMm / 2 + 2.6}
                          textAnchor="middle"
                          fill="#cbd5e1"
                          fontSize={1.9}
                          fontFamily="sans-serif"
                        >
                          {comp.value.length > 11 ? `${comp.value.slice(0, 10)}…` : comp.value}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Zone Legend */}
            <div className="btn-row" style={{ gap: 8, fontSize: '0.68rem' }}>
              {(Object.keys(ZONE_COLORS) as BoardZoneKind[]).map((zk) => (
                <span key={zk} className="btn-row" style={{ gap: 4 }}>
                  <span
                    style={{
                      inlineSize: 8,
                      blockSize: 8,
                      borderRadius: 2,
                      background: ZONE_COLORS[zk].fill,
                      border: `1px solid ${ZONE_COLORS[zk].stroke}`,
                      display: 'inline-block',
                    }}
                  />
                  <span className="muted" style={{ fontSize: '0.68rem' }}>
                    {ZONE_COLORS[zk].label}
                  </span>
                </span>
              ))}
            </div>

            {/* Selected Component Placement Details */}
            {selectedComp && (
              <div className="section-card" style={{ padding: 8, gap: 4 }}>
                <div className="row-between">
                  <span className="mono">
                    <Cpu size={11} style={{ marginInlineEnd: 4, verticalAlign: 'middle' }} />
                    <strong>{selectedComp.ref}</strong> ({selectedComp.value})
                  </span>
                  <span className="badge badge-muted mono">
                    @ ({selectedComp.xMm}, {selectedComp.yMm}) mm · {selectedComp.wMm}×{selectedComp.hMm} mm
                  </span>
                </div>
                <div className="muted" style={{ fontSize: '0.71rem' }}>
                  <strong>Footprint:</strong> {selectedComp.footprintHint} · {selectedComp.placementReason}
                </div>
                {selectedConnectedNets.length > 0 && (
                  <div className="mono muted" style={{ fontSize: '0.67rem' }}>
                    Nets: {selectedConnectedNets.join(', ')}
                  </div>
                )}
              </div>
            )}

            <div className="muted" style={{ fontSize: '0.7rem' }}>
              {layout.notes.join(' ')}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
