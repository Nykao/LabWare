import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  RotateCcw,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';

interface QuizOption {
  label: string;
  correct: boolean;
  feedback: string;
}

interface InteractiveMission {
  id: string;
  badge: string;
  title: string;
  goldenRule: string;
  visualKind: 'power' | 'led' | 'logic' | 'motor' | 'erc';
  quizQuestion: string;
  quizOptions: QuizOption[];
  buildLabel: string;
  tryPrompt: string;
}

const MISSIONS: InteractiveMission[] = [
  {
    id: 'mission-1-power',
    badge: 'Level 1',
    title: 'Power & Ground Loop',
    goldenRule: 'Every IC needs a clean +V rail, shared GND, and a nearby 100nF bypass cap.',
    visualKind: 'power',
    quizQuestion: 'Why put a 100nF capacitor beside every chip?',
    quizOptions: [
      {
        label: 'Smooths sudden power spikes',
        correct: true,
        feedback: 'Spot on! It acts like a tiny local energy reservoir right next to the chip.',
      },
      {
        label: 'Makes the LED blink faster',
        correct: false,
        feedback: 'Not quite — decoupling caps stabilize voltage noise so chips never glitch!',
      },
    ],
    buildLabel: 'Build 3.3V Power LED',
    tryPrompt:
      'Simple 3.3V power indicator with a 100nF decoupling capacitor and a green LED with a 330 ohm resistor',
  },
  {
    id: 'mission-2-led',
    badge: 'Level 2',
    title: 'Never Burn an LED',
    goldenRule: 'Always place a 220Ω–470Ω resistor in series with an LED to limit current.',
    visualKind: 'led',
    quizQuestion: 'What happens if you connect an LED directly to 5V with no resistor?',
    quizOptions: [
      {
        label: 'It dims slightly',
        correct: false,
        feedback: 'Nope! Without a resistor, current skyrockets and fries the LED (or GPIO pin).',
      },
      {
        label: 'Too much current burns it out',
        correct: true,
        feedback: 'Exactly right! R = (Vsupply − Vf) / I keeps current safely around 5–10 mA.',
      },
    ],
    buildLabel: 'Build Safe LED Circuit',
    tryPrompt: '5V red status LED with a 330 ohm current-limiting resistor',
  },
  {
    id: 'mission-3-logic',
    badge: 'Level 3',
    title: 'Match 3.3V vs 5V Logic',
    goldenRule: 'Never wire a 5V Arduino pin straight into a 3.3V sensor — use a level shifter.',
    visualKind: 'logic',
    quizQuestion: 'You want to connect an Arduino Uno (5V) to a 3.3V BME280 I²C sensor. Best fix?',
    quizOptions: [
      {
        label: 'Add a BSS138 I²C level shifter',
        correct: true,
        feedback: 'Pro move! It translates bidirectional SDA/SCL safely between 5V and 3.3V.',
      },
      {
        label: 'Wire SDA & SCL directly',
        correct: false,
        feedback: 'Careful — 5V pull-ups can damage 3.3V-only sensors over time.',
      },
    ],
    buildLabel: 'Build ESP32 + BME280',
    tryPrompt: 'ESP32-S3 with BME280 I2C sensor, 100nF decoupling cap, and a 330 ohm status LED',
  },
  {
    id: 'mission-4-motor',
    badge: 'Level 4',
    title: 'Tame Motors with Flyback',
    goldenRule: 'Drive motors via a MOSFET/driver + reverse flyback diode across the coil.',
    visualKind: 'motor',
    quizQuestion: 'What does the flyback diode across a DC motor protect against?',
    quizOptions: [
      {
        label: 'High-voltage kickback spikes when turning off',
        correct: true,
        feedback: 'Nailed it! Coils kick back voltage when switched off — the diode safely loops it.',
      },
      {
        label: 'Reversing the spin speed',
        correct: false,
        feedback: 'Close guess — it actually absorbs inductive voltage spikes that kill MOSFETs.',
      },
    ],
    buildLabel: 'Build Safe 12V Motor Driver',
    tryPrompt:
      'Arduino Uno driving a 12V DC motor via an IRLZ44N N-MOSFET with a 10k gate pull-down and 1N5819 flyback diode',
  },
  {
    id: 'mission-5-erc',
    badge: 'Level 5',
    title: 'Ship with Zero ERC Errors',
    goldenRule: 'Check the Problems tab for 0 ERC errors, lock key parts, and use Undo freely.',
    visualKind: 'erc',
    quizQuestion: 'How do you quickly change R1 from 330 to 470 without even using AI quota?',
    quizOptions: [
      {
        label: 'Type "Set R1 to 470" and hit Enter',
        correct: true,
        feedback: 'Awesome! LabWare applies exact value tweaks locally in ~1s with 0 AI quota.',
      },
      {
        label: 'Delete the whole project and start over',
        correct: false,
        feedback: 'Never needed — just type "Set R1 to 470" and press Enter (with 1-click Undo!).',
      },
    ],
    buildLabel: 'Build 12V→3.3V Divider',
    tryPrompt: 'Voltage divider from 12V to 3.3V for an ADC input with a 100nF filter capacitor',
  },
];

function MissionDiagram({ kind }: { kind: InteractiveMission['visualKind'] }) {
  return (
    <svg
      viewBox="0 0 240 82"
      style={{
        inlineSize: '100%',
        blockSize: 78,
        borderRadius: 'var(--radius-xs)',
        background: 'var(--bg-app)',
        border: '1px solid var(--border-subtle)',
        display: 'block',
      }}
      aria-hidden="true"
    >
      {kind === 'power' && (
        <>
          <line x1="28" y1="22" x2="212" y2="22" stroke="#e67e22" strokeWidth="2.5" />
          <text x="14" y="16" fill="#e67e22" fontSize="10" fontWeight="700">+3.3V</text>
          <line x1="28" y1="64" x2="212" y2="64" stroke="#8b949e" strokeWidth="2.5" />
          <text x="14" y="76" fill="#8b949e" fontSize="10" fontWeight="700">GND</text>
          <line x1="78" y1="22" x2="78" y2="38" stroke="#58a6ff" strokeWidth="2" />
          <line x1="68" y1="38" x2="88" y2="38" stroke="#58a6ff" strokeWidth="2.5" />
          <line x1="68" y1="46" x2="88" y2="46" stroke="#58a6ff" strokeWidth="2.5" />
          <line x1="78" y1="46" x2="78" y2="64" stroke="#58a6ff" strokeWidth="2" />
          <text x="52" y="57" fill="#58a6ff" fontSize="9">100nF</text>
          <rect x="132" y="28" width="60" height="28" rx="4" fill="#1f6feb22" stroke="#58a6ff" strokeWidth="1.8" />
          <text x="162" y="45" textAnchor="middle" fill="#e6edf3" fontSize="10" fontWeight="700">IC / MCU</text>
          <line x1="162" y1="22" x2="162" y2="28" stroke="#e67e22" strokeWidth="2" />
          <line x1="162" y1="56" x2="162" y2="64" stroke="#8b949e" strokeWidth="2" />
        </>
      )}
      {kind === 'led' && (
        <>
          <text x="14" y="44" fill="#e74c3c" fontSize="11" fontWeight="700">+5V</text>
          <line x1="38" y1="40" x2="62" y2="40" stroke="#e74c3c" strokeWidth="2.2" />
          <rect x="62" y="32" width="42" height="16" rx="3" fill="#d4ac0d33" stroke="#f1c40f" strokeWidth="1.8" />
          <text x="83" y="43" textAnchor="middle" fill="#f1c40f" fontSize="9" fontWeight="700">330Ω</text>
          <line x1="104" y1="40" x2="138" y2="40" stroke="#3fb950" strokeWidth="2.2" />
          <polygon points="138,30 138,50 158,40" fill="#3fb95055" stroke="#3fb950" strokeWidth="1.8" />
          <line x1="158" y1="30" x2="158" y2="50" stroke="#3fb950" strokeWidth="2.2" />
          <line x1="158" y1="40" x2="195" y2="40" stroke="#8b949e" strokeWidth="2.2" />
          <text x="199" y="44" fill="#8b949e" fontSize="10" fontWeight="700">GND</text>
          <text x="148" y="20" textAnchor="middle" fill="#3fb950" fontSize="9">LED ✓</text>
        </>
      )}
      {kind === 'logic' && (
        <>
          <rect x="12" y="22" width="56" height="38" rx="4" fill="#e74c3c22" stroke="#e74c3c" strokeWidth="1.6" />
          <text x="40" y="39" textAnchor="middle" fill="#e6edf3" fontSize="9" fontWeight="700">5V MCU</text>
          <text x="40" y="51" textAnchor="middle" fill="#e74c3c" fontSize="8">Uno/Nano</text>
          <line x1="68" y1="35" x2="94" y2="35" stroke="#f1c40f" strokeWidth="2" />
          <line x1="68" y1="47" x2="94" y2="47" stroke="#58a6ff" strokeWidth="2" />
          <rect x="94" y="20" width="52" height="42" rx="4" fill="#3fb95022" stroke="#3fb950" strokeWidth="1.8" />
          <text x="120" y="39" textAnchor="middle" fill="#3fb950" fontSize="9" fontWeight="700">BSS138</text>
          <text x="120" y="51" textAnchor="middle" fill="#8b949e" fontSize="8">5V↔3.3V</text>
          <line x1="146" y1="35" x2="172" y2="35" stroke="#f1c40f" strokeWidth="2" />
          <line x1="146" y1="47" x2="172" y2="47" stroke="#58a6ff" strokeWidth="2" />
          <rect x="172" y="22" width="56" height="38" rx="4" fill="#58a6ff22" stroke="#58a6ff" strokeWidth="1.6" />
          <text x="200" y="39" textAnchor="middle" fill="#e6edf3" fontSize="9" fontWeight="700">3.3V I²C</text>
          <text x="200" y="51" textAnchor="middle" fill="#58a6ff" fontSize="8">Safe ✓</text>
        </>
      )}
      {kind === 'motor' && (
        <>
          <rect x="14" y="28" width="46" height="26" rx="4" fill="#58a6ff22" stroke="#58a6ff" strokeWidth="1.6" />
          <text x="37" y="44" textAnchor="middle" fill="#e6edf3" fontSize="9" fontWeight="700">PWM</text>
          <line x1="60" y1="41" x2="88" y2="41" stroke="#f1c40f" strokeWidth="2" />
          <rect x="88" y="25" width="46" height="32" rx="4" fill="#a371f722" stroke="#a371f7" strokeWidth="1.8" />
          <text x="111" y="44" textAnchor="middle" fill="#e6edf3" fontSize="9" fontWeight="700">MOSFET</text>
          <line x1="134" y1="41" x2="162" y2="41" stroke="#e67e22" strokeWidth="2" />
          <circle cx="182" cy="41" r="16" fill="#e67e2222" stroke="#e67e22" strokeWidth="1.8" />
          <text x="182" y="45" textAnchor="middle" fill="#e6edf3" fontSize="11" fontWeight="700">M</text>
          <rect x="164" y="8" width="36" height="12" rx="3" fill="#3fb95022" stroke="#3fb950" strokeWidth="1.4" />
          <text x="182" y="17" textAnchor="middle" fill="#3fb950" fontSize="8" fontWeight="700">DIODE</text>
        </>
      )}
      {kind === 'erc' && (
        <>
          <rect x="20" y="18" width="60" height="44" rx="6" fill="#23863622" stroke="#3fb950" strokeWidth="1.8" />
          <text x="50" y="38" textAnchor="middle" fill="#3fb950" fontSize="11" fontWeight="700">ERC 0</text>
          <text x="50" y="52" textAnchor="middle" fill="#8b949e" fontSize="8">Verified</text>
          <line x1="80" y1="40" x2="100" y2="40" stroke="#58a6ff" strokeWidth="2" />
          <rect x="100" y="18" width="54" height="44" rx="6" fill="#58a6ff22" stroke="#58a6ff" strokeWidth="1.8" />
          <text x="127" y="38" textAnchor="middle" fill="#58a6ff" fontSize="10" fontWeight="700">Local</text>
          <text x="127" y="52" textAnchor="middle" fill="#8b949e" fontSize="8">0 Quota</text>
          <line x1="154" y1="40" x2="174" y2="40" stroke="#a371f7" strokeWidth="2" />
          <rect x="174" y="18" width="48" height="44" rx="6" fill="#a371f722" stroke="#a371f7" strokeWidth="1.8" />
          <text x="198" y="38" textAnchor="middle" fill="#a371f7" fontSize="10" fontWeight="700">Undo</text>
          <text x="198" y="52" textAnchor="middle" fill="#8b949e" fontSize="8">1-Click</text>
        </>
      )}
    </svg>
  );
}

const STORAGE_KEY = 'labware_beginner_missions_v2';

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
  const [activeIdx, setActiveIdx] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState<Record<string, number>>({});

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(completed));
    } catch {
      // Ignore storage errors
    }
  }, [completed]);

  const markDone = (id: string) => {
    setCompleted((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const mission = MISSIONS[activeIdx]!;
  const isDone = completed.includes(mission.id);
  const chosenIdx = selectedChoice[mission.id];
  const chosenOpt = chosenIdx !== undefined ? mission.quizOptions[chosenIdx] : null;
  const pct = Math.round((completed.length / MISSIONS.length) * 100);
  const xp = completed.length * 25;

  return (
    <>
      {/* Gamified Quest Progress Card */}
      <div className="section-card" style={{ gap: 8 }}>
        <div className="row-between">
          <span className="btn-row" style={{ gap: 6 }}>
            <GraduationCap size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <strong style={{ fontSize: '0.78rem' }}>Circuit Quest</strong>
          </span>
          <span className="badge badge-ok mono" style={{ gap: 4 }}>
            <Trophy size={10} aria-hidden="true" /> {xp} XP
          </span>
        </div>

        <div
          style={{
            blockSize: 7,
            borderRadius: 999,
            background: 'var(--bg-hover)',
            overflow: 'hidden',
          }}
          aria-label={`Tutorial progress ${pct}%`}
        >
          <div
            style={{
              inlineSize: `${pct}%`,
              blockSize: '100%',
              background: 'var(--ok)',
              transition: 'inline-size 220ms ease',
            }}
          />
        </div>

        {/* Interactive Level Stepper Pills */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
          {MISSIONS.map((m, idx) => {
            const done = completed.includes(m.id);
            const active = idx === activeIdx;
            return (
              <button
                key={m.id}
                type="button"
                className={`btn ${active ? 'btn-primary' : ''}`}
                style={{
                  padding: '4px 0',
                  fontSize: '0.7rem',
                  justifyContent: 'center',
                  borderColor: done && !active ? 'var(--ok)' : undefined,
                  color: done && !active ? 'var(--ok)' : undefined,
                }}
                title={m.title}
                onClick={() => setActiveIdx(idx)}
              >
                {done ? '✓' : idx + 1}
              </button>
            );
          })}
        </div>
      </div>

      {/* Single Focused Visual Mission Card (Zero Text Walls!) */}
      <div
        className="section-card"
        style={{
          gap: 10,
          borderColor: isDone ? 'var(--ok)' : 'var(--accent)',
        }}
      >
        <div className="row-between">
          <span className="badge badge-info">{mission.badge}</span>
          {isDone && (
            <span className="badge badge-ok" style={{ gap: 3 }}>
              <CheckCircle2 size={10} aria-hidden="true" /> Done
            </span>
          )}
        </div>

        <div>
          <strong style={{ fontSize: '0.88rem', display: 'block', marginBottom: 4 }}>
            {mission.title}
          </strong>
          <div className="muted" style={{ fontSize: '0.75rem', lineHeight: 1.45 }}>
            {mission.goldenRule}
          </div>
        </div>

        <MissionDiagram kind={mission.visualKind} />

        {/* Interactive Quick-Check Quiz */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: '0.73rem', fontWeight: 600, display: 'flex', gap: 5, alignItems: 'center' }}>
            <Zap size={12} style={{ color: 'var(--warn)', flexShrink: 0 }} aria-hidden="true" />
            <span>{mission.quizQuestion}</span>
          </div>
          {mission.quizOptions.map((opt, idx) => {
            const isPicked = chosenIdx === idx;
            return (
              <button
                key={opt.label}
                type="button"
                className="btn"
                style={{
                  justifyContent: 'flex-start',
                  textAlign: 'left',
                  whiteSpace: 'normal',
                  padding: '6px 9px',
                  fontSize: '0.72rem',
                  borderColor: isPicked
                    ? opt.correct
                      ? 'var(--ok)'
                      : 'var(--warn)'
                    : undefined,
                  background: isPicked
                    ? opt.correct
                      ? 'rgba(46, 160, 67, 0.14)'
                      : 'rgba(210, 153, 34, 0.14)'
                    : undefined,
                }}
                onClick={() => {
                  setSelectedChoice((prev) => ({ ...prev, [mission.id]: idx }));
                  if (opt.correct) markDone(mission.id);
                }}
              >
                {opt.label}
              </button>
            );
          })}
          {chosenOpt && (
            <div
              style={{
                fontSize: '0.71rem',
                lineHeight: 1.4,
                padding: '6px 8px',
                borderRadius: 'var(--radius-xs)',
                background: chosenOpt.correct
                  ? 'rgba(46, 160, 67, 0.12)'
                  : 'rgba(210, 153, 34, 0.12)',
                color: chosenOpt.correct ? 'var(--ok)' : 'var(--warn)',
              }}
            >
              {chosenOpt.feedback}
            </div>
          )}
        </div>

        {/* 1-Click Hands-On Action */}
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', justifyContent: 'center', padding: '6px 10px' }}
          disabled={busy}
          onClick={() => {
            markDone(mission.id);
            onTryExamplePrompt(mission.tryPrompt);
          }}
        >
          <Sparkles size={13} aria-hidden="true" /> {mission.buildLabel}
        </button>

        {/* Prev / Next Navigation */}
        <div className="row-between" style={{ paddingTop: 2 }}>
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.71rem', padding: '3px 8px' }}
            disabled={activeIdx === 0}
            onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
          >
            <ChevronLeft size={12} aria-hidden="true" /> Prev
          </button>
          <span className="mono muted" style={{ fontSize: '0.69rem' }}>
            {activeIdx + 1} / {MISSIONS.length}
          </span>
          <button
            type="button"
            className="btn"
            style={{ fontSize: '0.71rem', padding: '3px 8px' }}
            disabled={activeIdx === MISSIONS.length - 1}
            onClick={() => setActiveIdx((i) => Math.min(MISSIONS.length - 1, i + 1))}
          >
            Next <ChevronRight size={12} aria-hidden="true" />
          </button>
        </div>
      </div>

      {completed.length > 0 && (
        <button
          type="button"
          className="btn"
          style={{ alignSelf: 'flex-start', fontSize: '0.69rem', padding: '2px 7px' }}
          onClick={() => {
            setCompleted([]);
            setSelectedChoice({});
            setActiveIdx(0);
          }}
        >
          <RotateCcw size={11} aria-hidden="true" /> Reset Quest
        </button>
      )}
    </>
  );
}
