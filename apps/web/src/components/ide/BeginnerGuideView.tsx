import { CheckCircle2, Circle, GraduationCap, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';

interface GuideStep {
  id: string;
  title: string;
  summary: string;
  checklist: string[];
  formula?: string;
  tryPrompt?: string;
}

const BEGINNER_STEPS: GuideStep[] = [
  {
    id: 'step-1-power',
    title: '1. Define Power & Ground Rails First',
    summary:
      'Every reliable schematic starts with clear voltage rails (+3V3, +5V, +12V) and a single shared GND reference.',
    checklist: [
      'Always connect every IC/board GND pin to power:GND so signals share a return path.',
      'Place a 100nF ceramic decoupling capacitor close to each IC power pin.',
      'In KiCad, add power:PWR_FLAG on externally powered rails so ERC knows the rail is driven.',
    ],
    tryPrompt:
      'Simple 3.3V power indicator with a 100nF decoupling capacitor and a green LED with a 330 ohm resistor',
  },
  {
    id: 'step-2-symbols',
    title: '2. Choose Verified Symbols & Check Pin Types',
    summary:
      'Use real KiCad or LabWare_Maker symbols so pin numbers match your physical hardware.',
    checklist: [
      'Open the Symbols tab (left bar) to inspect exact pinouts and official datasheets.',
      'Check if your board is 3.3V logic (ESP32, Pico) or 5V logic (Arduino Uno).',
      'Verify physical board revision (e.g., ESP32-S3-DevKitC-1 v1.1 vs v1.0).',
    ],
  },
  {
    id: 'step-3-wiring',
    title: '3. Connect Signals Cleanly & Mark Unused Pins',
    summary:
      'Keep signal flow left-to-right (Power/Inputs → MCU → Outputs) and avoid messy wire crossings.',
    checklist: [
      'Use direct green wires between adjacent components and clear net labels (I2C_SDA, I2C_SCL) for longer buses.',
      'Never leave unused 2-pin passive legs floating.',
      'Mark intentionally unused MCU GPIOs with KiCad No-Connect (X) flags.',
    ],
    tryPrompt:
      'ESP32-S3 with BME280 I2C sensor, 100nF decoupling cap, and a 330 ohm status LED',
  },
  {
    id: 'step-4-safety',
    title: '4. Apply Mandatory Maker Safety Rules',
    summary:
      'Prevent burned LEDs, fried 3.3V GPIOs, and inductive voltage spikes before building.',
    checklist: [
      'LEDs always need a series current-limiting resistor (typically 220 Ω–470 Ω).',
      'Never wire 5V outputs directly to 3.3V inputs — use a level shifter or resistor divider.',
      'Motors, pumps & relays require a MOSFET/driver + reverse flyback diode across the coil.',
    ],
    formula: 'R_LED = (V_supply − V_f) / I_LED   (e.g. (3.3V − 2.0V) / 0.004A ≈ 330 Ω)',
    tryPrompt:
      'Arduino Uno driving a 12V DC motor via an IRLZ44N N-MOSFET with a 10k gate pull-down and 1N5819 flyback diode',
  },
  {
    id: 'step-5-erc',
    title: '5. Run Real KiCad ERC & Review Mode',
    summary:
      'Zero ERC errors guarantees every pin is properly driven and no power rails are shorted.',
    checklist: [
      'Check the Problems tab at the bottom — aim for 0 errors & 0 warnings.',
      'Use "Fix Errors with AI" or switch the Agent to Review mode to inspect Before/After SVG diffs.',
      'Lock critical components (lock icon in Explorer) so AI edits never modify them.',
    ],
  },
  {
    id: 'step-6-handoff',
    title: '6. Preview Board Placement, Firmware & PCB',
    summary:
      'Once your schematic is clean (0 ERC), transition smoothly to code and PCB layout.',
    checklist: [
      'Click "Board Preview" in the canvas toolbar to see live component placement & RF keepouts.',
      'Open the "Firmware & PCB" bottom tab to generate pin-accurate Arduino/MicroPython code.',
      'Review 2-layer vs 4-layer stackup advice, then launch KiCad PCB Editor.',
    ],
  },
];

const STORAGE_KEY = 'labware_beginner_guide_done';

interface BeginnerGuideViewProps {
  busy: boolean;
  onTryExamplePrompt: (prompt: string) => void;
}

export function BeginnerGuideView({ busy, onTryExamplePrompt }: BeginnerGuideViewProps) {
  const [completed, setCompleted] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(completed));
    } catch {
      // Ignore storage errors
    }
  }, [completed]);

  const toggleStep = (id: string) => {
    setCompleted((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pct = Math.round((completed.length / BEGINNER_STEPS.length) * 100);

  return (
    <>
      <div className="section-card">
        <div className="section-title">
          <span className="btn-row">
            <GraduationCap size={13} aria-hidden="true" /> Schematic Guide for Beginners
          </span>
          <span className="badge badge-ok">
            {completed.length}/{BEGINNER_STEPS.length}
          </span>
        </div>
        <div className="muted" style={{ fontSize: '0.72rem' }}>
          Follow these 6 hands-on steps to design safe, 0-ERC KiCad schematics from scratch.
        </div>
        <div
          style={{
            blockSize: 6,
            borderRadius: 999,
            background: 'var(--bg-hover)',
            overflow: 'hidden',
          }}
          aria-label={`Guide progress ${pct}%`}
        >
          <div
            style={{
              inlineSize: `${pct}%`,
              blockSize: '100%',
              background: 'var(--ok)',
              transition: 'inline-size 180ms ease',
            }}
          />
        </div>
        {completed.length > 0 && (
          <button
            type="button"
            className="btn"
            style={{ alignSelf: 'flex-start', fontSize: '0.7rem', padding: '2px 7px' }}
            onClick={() => setCompleted([])}
          >
            <RotateCcw size={11} aria-hidden="true" /> Reset Progress
          </button>
        )}
      </div>

      {BEGINNER_STEPS.map((step) => {
        const done = completed.includes(step.id);
        return (
          <div
            key={step.id}
            className="section-card"
            style={{
              borderColor: done ? 'var(--ok)' : 'var(--border-subtle)',
            }}
          >
            <div className="row-between" style={{ alignItems: 'flex-start' }}>
              <button
                type="button"
                className="btn-row"
                style={{
                  border: 0,
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  padding: 0,
                  cursor: 'pointer',
                  textAlign: 'start',
                  fontWeight: 600,
                  fontSize: '0.76rem',
                }}
                onClick={() => toggleStep(step.id)}
              >
                {done ? (
                  <CheckCircle2 size={14} style={{ color: 'var(--ok)', flexShrink: 0 }} />
                ) : (
                  <Circle size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                )}
                <span>{step.title}</span>
              </button>
            </div>
            <div className="muted" style={{ fontSize: '0.72rem' }}>
              {step.summary}
            </div>
            <ul style={{ margin: 0, paddingInlineStart: 16, fontSize: '0.71rem', color: 'var(--text-secondary)' }}>
              {step.checklist.map((item, idx) => (
                <li key={idx} style={{ marginBlockEnd: 3 }}>
                  {item}
                </li>
              ))}
            </ul>
            {step.formula && (
              <div
                className="mono"
                style={{
                  fontSize: '0.68rem',
                  padding: '5px 7px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                {step.formula}
              </div>
            )}
            {step.tryPrompt && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                style={{ fontSize: '0.71rem', padding: '4px 8px', alignSelf: 'flex-start' }}
                onClick={() => onTryExamplePrompt(step.tryPrompt!)}
              >
                <Sparkles size={11} aria-hidden="true" /> Try This Example in LabWare
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
