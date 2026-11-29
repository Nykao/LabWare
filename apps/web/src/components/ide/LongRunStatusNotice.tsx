import { Clock, Square, Terminal } from 'lucide-react';
import type { ActiveAiRun } from '../../types/ide';

interface LongRunStatusNoticeProps {
  run: ActiveAiRun;
  elapsedSec: number;
  onOpenTerminal?: () => void;
  onCancelAiRun: () => void;
}

export function LongRunStatusNotice({
  run,
  elapsedSec,
  onOpenTerminal,
  onCancelAiRun,
}: LongRunStatusNoticeProps) {
  if (elapsedSec < 10) return null;

  const runningStage = [...run.stages].reverse().find((s) => s.status === 'running');
  const stageLabel = runningStage?.stage || 'Waiting for AI response';
  const hasRecentHeartbeat = Boolean(
    run.lastHeartbeatAtMs && Date.now() - run.lastHeartbeatAtMs < 12_000,
  );

  const headline =
    elapsedSec >= 60
      ? `Long-running task (${elapsedSec.toFixed(0)}s)`
      : elapsedSec >= 25
        ? `Taking longer than usual (${elapsedSec.toFixed(0)}s)`
        : `Still working (${elapsedSec.toFixed(0)}s) — not stuck`;

  const explanation =
    elapsedSec >= 60
      ? `Still connected on "${stageLabel}", approaching the server timeout. You can Stop now and retry with a shorter prompt or lower effort.`
      : elapsedSec >= 25
        ? `Server is active on "${stageLabel}" (waiting on Gemini synthesis or KiCad ERC). Open Terminal to see every step in real time, or click Stop to cancel.`
        : `Active on "${stageLabel}". Multi-part circuits and high-effort reasoning normally take 15–45s.`;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '7px 9px',
        borderRadius: 'var(--radius-xs)',
        background: 'var(--bg-app)',
        border: `1px solid ${elapsedSec >= 35 ? 'var(--warn)' : 'var(--border-strong)'}`,
        fontSize: '0.72rem',
        lineHeight: 1.45,
      }}
    >
      <div className="row-between" style={{ gap: 6 }}>
        <span className="btn-row" style={{ gap: 5 }}>
          <Clock
            size={12}
            style={{ color: elapsedSec >= 35 ? 'var(--warn)' : 'var(--accent)', flexShrink: 0 }}
            aria-hidden="true"
          />
          <strong>{headline}</strong>
        </span>
        <span className="badge badge-ok mono" style={{ fontSize: '0.64rem' }}>
          {hasRecentHeartbeat ? 'Server live' : 'Connected'}
        </span>
      </div>
      <div className="muted">{explanation}</div>
      <div className="btn-row" style={{ gap: 5 }}>
        {onOpenTerminal && (
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.68rem', padding: '2px 7px' }}
            onClick={onOpenTerminal}
          >
            <Terminal size={11} aria-hidden="true" /> Open Terminal Trace
          </button>
        )}
        <button
          type="button"
          className="btn btn-danger"
          style={{ fontSize: '0.68rem', padding: '2px 7px' }}
          onClick={onCancelAiRun}
        >
          <Square size={10} aria-hidden="true" /> Stop
        </button>
      </div>
    </div>
  );
}
