import { Keyboard, X } from 'lucide-react';
import { useEffect } from 'react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: 'Cmd / Ctrl + B', action: 'Toggle Left Projects & Tools dock' },
  { keys: 'Cmd / Ctrl + `', action: 'Toggle Bottom Checks & Terminal drawer' },
  { keys: 'Cmd / Ctrl + /  or  ?', action: 'Open / close this Keyboard Shortcuts reference' },
  { keys: 'Enter', action: 'Send prompt in Assistant or Welcome composer' },
  { keys: 'Shift + Enter', action: 'Insert new line in prompt composer' },
  { keys: 'Arrow Keys (on canvas)', action: 'Pan schematic canvas without dragging' },
  { keys: '+ / - (on canvas)', action: 'Zoom schematic in / out' },
  { keys: 'F (on canvas)', action: 'Fit entire schematic cleanly to viewport' },
  { keys: '0 (on canvas)', action: 'Reset schematic zoom to 100% and center' },
  { keys: 'Arrow Left / Right (on tabs)', action: 'Switch open schematic tabs' },
  { keys: 'Esc', action: 'Close open dialog or modal drawer' },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: 'rgba(0, 0, 0, 0.55)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="section-card"
        style={{
          inlineSize: 'min(520px, 100%)',
          maxBlockSize: '82dvh',
          overflowY: 'auto',
          background: 'var(--bg-elevated)',
          borderColor: 'var(--control-border)',
          boxShadow: 'var(--shadow-md)',
          padding: 16,
          gap: 12,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <span className="btn-row" style={{ gap: 8 }}>
            <Keyboard size={18} style={{ color: 'var(--selection-accent)' }} aria-hidden="true" />
            <h2 id="shortcuts-modal-title" style={{ margin: 0, fontSize: '1rem' }}>
              LabWare Keyboard Shortcuts
            </h2>
          </span>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Close keyboard shortcuts"
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {SHORTCUTS.map((s) => (
            <div
              key={s.keys}
              className="row-between"
              style={{
                padding: '6px 8px',
                borderRadius: 'var(--radius-xs)',
                background: 'var(--bg-subtle)',
                gap: 12,
              }}
            >
              <span style={{ fontSize: '0.84rem' }}>{s.action}</span>
              <kbd
                className="mono"
                style={{
                  padding: '2px 7px',
                  borderRadius: 4,
                  background: 'var(--bg-app)',
                  border: '1px solid var(--control-border)',
                  whiteSpace: 'nowrap',
                }}
              >
                {s.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
