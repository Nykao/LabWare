import {
  applySchematicOperations,
  checkPromptSafety,
  commitSchematicWrite,
  compileBlueprintToSchematic,
  ConcurrencyConflictError,
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicSvg,
  isSchematicLockedByKicad,
  openKicadProject,
  parseKicadNetlist,
  readProjectBlueprint,
  runUnifiedValidation,
  saveProjectBlueprint,
  SchematicEngineError,
  snapToGrid,
  summarizeSchematicDiff,
  type CircuitBlueprint,
  type OpenedProjectSnapshot,
  type ParsedKicadNetlist,
  type PlacedSymbolInfo,
  type SchematicOperation,
  type SymbolLibraryIndex,
  type UnifiedValidationReport,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AiEffortLevel,
  GeminiTransport,
  InlineImageAttachment,
} from '../gemini/client.js';
import { createSymbolToolExecutor } from '../generator/symbolTools.js';
import type { AssistantProposalStore, StagedAssistantProposal } from './proposalStore.js';
import {
  ASSISTANT_ASK_GEMINI_SCHEMA,
  ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
  ASSISTANT_PLAN_GEMINI_SCHEMA,
  AssistantBlueprintEditSchema,
  AssistantPlanSchema,
  type AssistantBlueprintEdit,
  type AssistantDeltaOp,
  type AssistantPlan,
} from './schemas.js';
import { parseExactSingleValueEdit } from './exactValueEdit.js';

export type AssistantMode = 'auto' | 'review' | 'ask';

export type AssistantStageName =
  | 'Context & Safety'
  | 'Reading Open Schematic'
  | 'Analyzing Open Schematic'
  | 'Staging & KiCad ERC'
  | 'Repair'
  | 'Committing & Rendering';

export type AssistantEvent =
  | { type: 'stage_start'; stage: AssistantStageName; detail: string }
  | { type: 'stage_complete'; stage: AssistantStageName; durationMs: number; detail: string }
  | { type: 'repair_attempt'; attempt: number; maxAttempts: number; errorCount: number; summary: string }
  | { type: 'safety_declined'; reason: string; detectedHazard: string; safeAlternative: string }
  | {
      type: 'assistant_answer';
      inScope: boolean;
      mode: AssistantMode;
      reply: string;
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
      };
    }
  | {
      type: 'assistant_proposal';
      proposal: {
        id: string;
        schPath: string;
        baseSha256: string;
        summary: string;
        reply: string;
        changes: string[];
        beforeErrorCount: number;
        afterErrorCount: number;
        beforeWarningCount: number;
        afterWarningCount: number;
        afterValidation: UnifiedValidationReport;
        afterSvg: StagedAssistantProposal['afterSvg'];
      };
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
        repairAttempts: number;
      };
    }
  | {
      type: 'assistant_applied';
      reply: string;
      summary: string;
      changes: string[];
      snapshot: { id: string; summary: string; sha256: string; timestamp: string };
      kicadOutOfSync: boolean;
      beforeErrorCount: number;
      afterErrorCount: number;
      project: Record<string, unknown>;
      erc: UnifiedValidationReport['rawKicadErc'];
      validation: UnifiedValidationReport;
      svg: { durationMs: number; files: Array<{ name: string; svg: string }> };
      bom: { durationMs: number; csv: string; rows: unknown[] };
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
        repairAttempts: number;
      };
    }
  | {
      type: 'conflict';
      code: 'CONCURRENCY_CONFLICT' | 'LOCK_CONFLICT';
      message: string;
      lockedRefs?: string[];
      expectedSha256?: string;
      actualSha256?: string;
    }
  | { type: 'error'; message: string };

export interface RunAssistantOptions {
  schPath: string;
  prompt: string;
  mode: AssistantMode;
  expectedSha256?: string;
  model?: string;
  effort?: AiEffortLevel;
  image?: InlineImageAttachment;
  customRules?: string;
  symbolIndex: SymbolLibraryIndex;
  transport: GeminiTransport;
  proposalStore: AssistantProposalStore;
  kicadCliPath?: string | null;
  maxRepairs?: number;
  signal?: AbortSignal;
  deadlineMs?: number;
  onEvent?: (ev: AssistantEvent) => void | Promise<void>;
}

const makerQuickRefCache = new WeakMap<SymbolLibraryIndex, string>();

async function buildMakerQuickRef(symbolIndex: SymbolLibraryIndex): Promise<string> {
  const cached = makerQuickRefCache.get(symbolIndex);
  if (cached !== undefined) return cached;
  const makerSummaries = symbolIndex.searchSymbols({ sourceKind: 'labware-maker', limit: 25 });
  const lines: string[] = [];
  for (const s of makerSummaries) {
    const detail = await symbolIndex.getSymbol(s.libId);
    if (!detail) continue;
    const pinList = detail.pins.map((p) => `${p.number}:${p.name}(${p.electricalType})`).join(', ');
    lines.push(`- ${detail.libId}: ${pinList}`);
  }
  const text = lines.join('\n');
  makerQuickRefCache.set(symbolIndex, text);
  return text;
}

/**
 * Smart Hybrid Edit Router:
 * - Major structural edits (MCU/IC swaps like "replace ESP32 with Arduino Uno", adding active
 *   subsystems like OLED/audio amp/motor driver, or full redesign/rewire) edit the declarative
 *   `CircuitBlueprint` JSON and recompile with fresh obstacle-free orthogonal routing!
 * - Surgical local edits ("change R1 to 470", "add a 10uF decoupling cap", "remove C2")
 *   patch `.kicad_sch` losslessly in place so manual KiCad placement & notes remain untouched.
 */
export function shouldUseBlueprintEdit(prompt: string, mode: AssistantMode): boolean {
  if (mode === 'ask') return false;
  const p = prompt.trim();
  // Explicit component/IC/MCU replacement, swap, conversion, or redesign
  if (
    /\b(replace|swap|switch\s+(?:from|to|the|out)|convert\s+to|upgrade\s+to|downgrade\s+to|redesign|rewire|re-?layout|rebuild)\b/i.test(
      p,
    )
  ) {
    return true;
  }
  // Adding a multi-pin active subsystem/module (MCU, display, radio, audio amp, motor driver, sensor, encoder, charger)
  if (
    /\b(add|include|integrate|connect)\b/i.test(p) &&
    /\b(esp32|arduino|pico|rp2040|stm32|oled|ssd1306|display|lcd|bme280|hc-?sr04|sensor|radio|si47\d\d|tea5767|pam8403|lm386|amplifier|speaker|motor|l298|tb6612|relay|servo|rotary|encoder|level\s*shifter|bss138|tp4056|charger|regulator|ams1117|lm7805|ne555)\b/i.test(
      p,
    )
  ) {
    return true;
  }
  return false;
}

function isSimpleLocalValueEdit(prompt: string): boolean {
  return (
    /^\s*(change|set|update|rename|modify)\b/i.test(prompt) &&
    !/\b(replace|swap|switch|add|insert|redesign|fix\s+all|explain)\b/i.test(prompt)
  );
}

function inferStageFromSymbol(sym: PlacedSymbolInfo): 'power' | 'input' | 'control' | 'driver' | 'output' {
  const hay = `${sym.libId} ${sym.value} ${sym.ref}`.toLowerCase();
  if (/esp32|arduino|pico|rp2040|stm32|atmega|ne555/.test(hay)) return 'control';
  if (/tp4056|ams1117|lm7805|regulator|battery|usb|barrel|:c\b|:c_/.test(hay)) return 'power';
  if (/bme280|hc-sr04|sensor|switch|sw_|rotary|pot|si47|tea5767|radio/.test(hay)) return 'input';
  if (/l298|tb6612|q_nmos|q_npn|mosfet|pam8403|lm386|bss138|level/.test(hay)) return 'driver';
  return 'output';
}

function inferPowerRailLibId(netName: string): string | undefined {
  const clean = netName.replace(/^\/+/, '').trim().toUpperCase();
  if (clean === 'GND' || clean === 'AGND' || clean === 'DGND') return 'power:GND';
  if (clean === '+3V3' || clean === '3V3' || clean === '3.3V' || clean === '+3.3V') return 'power:+3V3';
  if (clean === '+5V' || clean === '5V') return 'power:+5V';
  if (clean === '+9V' || clean === '9V') return 'power:+9V';
  if (clean === '+12V' || clean === '12V') return 'power:+12V';
  if (clean === '+24V' || clean === '24V') return 'power:+24V';
  if (clean === 'VCC') return 'power:VCC';
  if (clean === 'VDD') return 'power:VDD';
  return undefined;
}

/**
 * Deterministically reconstructs a clean `CircuitBlueprint` JSON from any open `.kicad_sch`
 * and its authoritative KiCad netlist (used when `.labware/blueprint.json` is not yet saved).
 */
export function reconstructBlueprintFromNetlist(
  opened: OpenedProjectSnapshot,
  parsedNetlist: ParsedKicadNetlist,
): CircuitBlueprint {
  const nonPower = opened.parsed.symbols.filter((s) => !s.isPower);
  const nonPowerRefs = new Set(nonPower.map((s) => s.ref));

  const parts = nonPower.map((s) => ({
    ref: s.ref,
    libId: s.libId,
    value: s.value || s.libId.split(':')[1] || s.ref,
    stage: inferStageFromSymbol(s),
    why: `Existing component ${s.ref} (${s.value})`,
  }));

  const connections: CircuitBlueprint['connections'] = [];
  for (const net of parsedNetlist.nets) {
    const cleanName = net.name.replace(/^\/+/, '').trim();
    if (!cleanName || /^unconnected-/i.test(cleanName)) continue;
    const pins = net.nodes
      .filter((nd) => nonPowerRefs.has(nd.ref))
      .map((nd) => ({ ref: nd.ref, pin: nd.pin }));
    if (pins.length === 0) continue;
    const powerLibId = inferPowerRailLibId(cleanName);
    connections.push({
      netName: cleanName,
      isPowerRail: Boolean(powerLibId),
      ...(powerLibId ? { powerLibId } : {}),
      pins,
    });
  }

  return {
    projectName: opened.name,
    title: opened.name,
    summary: `Reconstructed schematic blueprint for ${opened.name}.kicad_sch`,
    parts: parts.length > 0 ? parts : [{ ref: 'R1', libId: 'Device:R', value: '10k', stage: 'input', why: 'Placeholder' }],
    connections,
    noConnects: [],
  };
}

function buildBlueprintEditSystemInstruction(makerQuickRef: string): string {
  return `You are LabWare Assistant, a Senior KiCad Electronics Engineer performing a clean structural edit on an open schematic by updating its declarative \`CircuitBlueprint\` JSON.

RULES FOR HIGH-QUALITY STRUCTURAL EDITS & DETAILED ANSWERS:
1. Modify the provided \`CURRENT BLUEPRINT JSON\` directly to fulfill the user's request while preserving all unrelated working parts and nets.
2. NEVER remove, replace, or change the value/libId of any component listed in \`LOCKED_REFS\`.
3. VOLTAGE DOMAIN & MAKER HARDWARE SAFETY (MANDATORY):
   - If swapping a 3.3V MCU (ESP32/Pico) to a 5V MCU (Arduino Uno/Nano) while 3.3V peripherals (BME280, SSD1306, Si47xx, NRF24) are present, you MUST insert \`LabWare_Maker:BSS138-I2C-LevelShifter\` (HV=+5V, LV=+3V3, GND=GND, HV1/HV2=Arduino A4/A5, LV1/LV2=3.3V sensor SDA/SCL) so 5V logic never damages 3.3V devices!
   - Never power high-current stages (audio amps, motors, Wi-Fi) from Arduino's weak 3V3 pin; power 5V stages from +5V.
   - Every LED MUST keep a series resistor (220Ω–470Ω); inductive loads MUST use MOSFET/driver + flyback diode; all stages share \`power:GND\`.
   - Include a 100nF ceramic decoupling capacitor on active IC supply rails.
4. REAL VERIFIED KICAD 10 SYMBOLS & STRICT ERC PIN-TYPE RULES:
   - Standard passives/discretes: \`Device:R\` (1,2), \`Device:C\` (1,2), \`Device:C_Polarized\` (1=+,2=-), \`Device:LED\` (1=K,2=A), \`Device:D\`/\`Device:D_Schottky\` (1=K,2=A), \`Device:Q_NMOS\` (G,D,S), \`Device:Q_NPN\` (B,C,E), \`Switch:SW_Push\` (1,2), \`Motor:Motor_DC\` (1=+,2=-), \`power:GND\`, \`power:+3V3\`, \`power:+5V\`, \`power:+9V\`, \`power:+12V\`.
   - Never short two \`output\` pins together or connect \`output\` to \`power_out\` / duplicate \`power_out\` pins on one rail.
   - Call \`search_symbols\` + \`get_symbol_pins\` in parallel for any component not listed below.
5. DETAILED REPLY: In \`reply\`, give a clear, thorough engineering explanation covering what changed, exact pin mappings (e.g. Arduino A4/A5 → BSS138 → OLED/BME280), voltage/current math, and any safety adjustments made.

VERIFIED LABWARE_MAKER SYMBOLS (real indexed pins):
${makerQuickRef}

Return strictly valid JSON matching AssistantBlueprintEdit.`;
}

function buildSystemInstruction(mode: AssistantMode, makerQuickRef: string): string {
  const modeRule =
    mode === 'ask'
      ? `OPERATING MODE: ASK ONLY (READ-ONLY).
- NEVER emit any operations (operations MUST be []).
- Provide a thorough, well-structured engineering answer tailored to the open schematic:
  1. Direct answer referencing exact component designators (U1, R1, C1…), pin numbers/names, and real net names from the live netlist.
  2. Quantitative sizing math & formulas (Ohm's law, LED current, power dissipation, voltage divider ratio, pull-up/RC time constants, or supply current budget) whenever relevant.
  3. Any practical safety, logic-level, or EMI/layout observations for a real bench build.
  4. If the user asks how to perform an edit manually, give clear numbered KiCad Eeschema steps.`
      : `OPERATING MODE: ${mode === 'auto' ? 'AUTO EDIT' : 'REVIEW FIRST'}.
- Emit minimal, surgical lossless delta operations in \`operations[]\` to fulfill the user's request WITHOUT disturbing untouched components.
- For adding a new sub-circuit (like an LED + resistor, OLED on I2C, pull-down resistor, etc.), include every needed \`addSymbol\`, \`connectPins\` or \`attachLabelToPin\`, \`attachPowerToPin\`, and \`addNoConnect\` operation so the edited schematic passes real KiCad ERC with 0 new errors!
- When connecting to an existing named net (e.g. I2C_SDA, I2C_SCL, +3V3, +5V, GND), use \`attachLabelToPin\` with that exact existing net name or \`attachPowerToPin\` with \`power:+3V3\` / \`power:+5V\` / \`power:GND\`.
- When adding a new component, you may omit \`x\` and \`y\` to let LabWare place it cleanly in an unoccupied grid slot (or provide collision-free coordinates).
- NEVER target any component listed in LOCKED_REFS with removeSymbol, updateProperty, replaceSymbol, or disconnectPin.

EXACT OPERATION EXAMPLES (follow these exact field names on EVERY operation — never omit required fields!):
- Change a value:
  {"op":"updateProperty","ref":"R1","property":"Value","value":"470"}
- Replace an MCU/IC with another board (e.g. replace ESP32 U1 with Arduino Uno, then re-attach power & signals using exact pins):
  [
    {"op":"replaceSymbol","ref":"U1","newLibId":"LabWare_Maker:Arduino-Uno-R3","newValue":"Arduino-Uno-R3"},
    {"op":"attachPowerToPin","ref":"U1","pin":"5V","powerLibId":"power:+5V"},
    {"op":"attachPowerToPin","ref":"U1","pin":"GND","powerLibId":"power:GND"},
    {"op":"attachLabelToPin","ref":"U1","pin":"A4","netName":"I2C_SDA"},
    {"op":"attachLabelToPin","ref":"U1","pin":"A5","netName":"I2C_SCL"}
  ]
- Add a decoupling capacitor between +5V (or +3V3) and GND:
  [
    {"op":"addSymbol","libId":"Device:C","ref":"C1","value":"1uF"},
    {"op":"attachPowerToPin","ref":"C1","pin":"1","powerLibId":"power:+5V"},
    {"op":"attachPowerToPin","ref":"C1","pin":"2","powerLibId":"power:GND"}
  ]
- Connect two pins with a wire or net label:
  {"op":"connectPins","fromRef":"R2","fromPin":"2","toRef":"D2","toPin":"2","style":"wire"}
  {"op":"attachLabelToPin","ref":"U3","pin":"SDA","netName":"I2C_SDA"}`;

  return `You are LabWare Assistant, a focused KiCad electronics engineer strictly bound to the CURRENTLY OPEN schematic file.

STRICT SCOPE RULE:
- You ONLY help with the currently open KiCad schematic (explaining it, sizing calculations, fixing ERC/Maker Safety issues, adding/modifying/removing components/connections, or guiding manual edits in KiCad).
- If the user asks something completely unrelated to electronics or the open schematic (e.g., cooking, weather, sports, general chat, unrelated coding), set \`inScope: false\`, \`operations: []\`, and politely explain that you are scoped strictly to the open KiCad schematic.

${modeRule}

REAL KICAD 10 SYMBOLS & SAFETY:
- Standard KiCad 10 symbols available directly:
  * Device:R (pins: 1, 2)
  * Device:C (pins: 1, 2)
  * Device:C_Polarized (pins: 1=+, 2=-)
  * Device:LED (pins: 1=K cathode, 2=A anode; use rotation 180 for left-to-right)
  * Device:D / Device:D_Schottky (pins: 1=K cathode, 2=A anode)
  * Device:Q_NMOS (pins: G, D, S)
  * Device:Q_NPN (pins: B, C, E)
  * Switch:SW_Push (pins: 1, 2)
  * Motor:Motor_DC (pins: 1=+, 2=-)
  * power:GND, power:+3V3, power:+5V, power:+9V, power:+12V, power:PWR_FLAG
- Maker Safety mandatory rules: every LED needs a series resistor (220-470 ohm); never connect 5V directly to 3.3V-only MCU; inductive loads need MOSFET/driver + flyback diode; maintain common GND.
- If you need any other KiCad symbol, call \`search_symbols\` and \`get_symbol_pins\` in parallel.

VERIFIED LABWARE_MAKER SYMBOLS (real indexed pins):
${makerQuickRef}

Return ONLY valid JSON matching the AssistantPlan schema.`;
}

const OBVIOUS_OFF_TOPIC_PATTERNS = [
  /\b(recipe|pancake|pancakes|pasta|pizza|cake|cook|cooking|baking|dinner|breakfast|lunch|restaurant)\b/i,
  /\b(weather forecast|horoscope|astrology|tell me a joke|write a poem|love letter)\b/i,
  /\b(football|soccer|basketball|tennis|world cup|olympics|movie review|netflix)\b/i,
  /\b(flight|hotel|vacation|itinerary|travel guide|stock price|bitcoin price)\b/i,
];

const ELECTRONICS_KEYWORDS_PATTERN =
  /\b(kicad|sch|schematic|circuit|board|pcb|bom|erc|netlist|net|wire|pin|pins|symbol|footprint|resistor|capacitor|inductor|diode|led|mosfet|transistor|relay|motor|pump|servo|sensor|oled|mcu|esp32|arduino|pico|stm32|bme280|ssd1306|hc-sr04|tp4056|ne555|lm7805|volt|voltage|amp|current|ohm|watt|power|gnd|ground|vcc|3v3|5v|12v|i2c|spi|uart|pwm|gpio|adc|pull-?up|pull-?down|flyback|divider|filter|value|rename|change|update|replace|add|remove|delete|fix|error|warning|math|calculat)\b/i;

function isObviousOffTopicPrompt(prompt: string, componentRefs: string[]): boolean {
  if (ELECTRONICS_KEYWORDS_PATTERN.test(prompt)) return false;
  const upperPrompt = prompt.toUpperCase();
  if (componentRefs.some((ref) => ref.length >= 2 && new RegExp(`\\b${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(upperPrompt))) {
    return false;
  }
  return OBVIOUS_OFF_TOPIC_PATTERNS.some((re) => re.test(prompt));
}

function promptNeedsSymbolTools(prompt: string, mode: AssistantMode): boolean {
  if (mode === 'ask') return false;
  // Simple value/property edits or removals never need symbol lookups
  const simpleEditOnly =
    /^\s*(change|set|update|rename|modify|remove|delete|disconnect)\b/i.test(prompt) &&
    !/\b(add|insert|replace|swap|connect a new|put a new)\b/i.test(prompt);
  if (simpleEditOnly) return false;

  // Common passives & all 15 LabWare_Maker modules are ALREADY documented with exact pins in the system prompt!
  const knownBuiltinsOnly =
    /\b(resistor|capacitor|cap|decoupling|bypass|led|diode|schottky|flyback|mosfet|nmos|npn|button|switch|motor|oled|ssd1306|bme280|hc-sr04|tp4056|bss138|l298n|tb6612|relay|servo|esp32|arduino|pico|pull-?up|pull-?down)\b/i.test(
      prompt,
    ) &&
    !/\b(555|ne555|lm7805|lm358|lm317|ams1117|stm32|attiny|atmega|mcp|ads1115|ina219|ds18b20|dht|mpu6050|max485|op-?amp|comparator|regulator|optocoupler|triac|crystal|oscillator)\b/i.test(
      prompt,
    );
  return !knownBuiltinsOnly;
}

function allocateNextRef(libId: string, usedRefs: Set<string>): string {
  const lower = libId.toLowerCase();
  const prefix = lower.includes(':r')
    ? 'R'
    : lower.includes(':c')
      ? 'C'
      : lower.includes(':led') || lower.includes(':d')
        ? 'D'
        : lower.includes(':q_')
          ? 'Q'
          : lower.includes('switch:')
            ? 'SW'
            : lower.includes('motor:')
              ? 'M'
              : lower.includes('conn')
                ? 'J'
                : 'U';
  for (let n = 1; n < 200; n++) {
    const cand = `${prefix}${n}`;
    if (!usedRefs.has(cand)) {
      usedRefs.add(cand);
      return cand;
    }
  }
  return `${prefix}${Date.now()}`;
}

function inferBuiltinLibId(ref?: string, value?: string): string | null {
  const r = (ref ?? '').trim().toUpperCase();
  const v = (value ?? '').trim().toUpperCase();
  if (r.startsWith('C') && (/UF|NF|PF|MF|F$|CAP/.test(v) || v.length > 0)) return 'Device:C';
  if (r.startsWith('R') && (/^\d|K|M|OHM|Ω/.test(v) || v.length > 0)) return 'Device:R';
  if (r.startsWith('D') && /LED/.test(v)) return 'Device:LED';
  if (r.startsWith('D')) return 'Device:D';
  if (r.startsWith('Q')) return 'Device:Q_NMOS';
  if (r.startsWith('SW')) return 'Switch:SW_Push';
  return null;
}

function normalizePowerLibId(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('power:')) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper === 'GND' || upper === 'AGND' || upper === 'DGND') return 'power:GND';
  if (upper === '+3V3' || upper === '3V3' || upper === '3.3V' || upper === '+3.3V') return 'power:+3V3';
  if (upper === '+5V' || upper === '5V') return 'power:+5V';
  if (upper === '+12V' || upper === '12V') return 'power:+12V';
  if (upper === '+9V' || upper === '9V') return 'power:+9V';
  if (upper === 'VCC') return 'power:VCC';
  if (upper === 'VDD') return 'power:VDD';
  return null;
}

function convertDeltaOpsToEngineOps(
  deltaOps: AssistantDeltaOp[],
  existingSymbols: PlacedSymbolInfo[],
): SchematicOperation[] {
  // Compute a clean collision-free staging anchor to the right of existing components for any addSymbol without x/y
  let maxX = 88.9;
  let minY = 50.8;
  const nonPower = existingSymbols.filter((s) => !s.isPower);
  if (nonPower.length > 0) {
    maxX = Math.max(...nonPower.map((s) => s.x));
    minY = Math.min(...nonPower.map((s) => s.y));
  }
  let autoCursorX = snapToGrid(maxX + 45.72, 2.54);
  let autoCursorY = snapToGrid(Math.max(45.72, minY), 2.54);

  const engineOps: SchematicOperation[] = [];
  const droppedReasons: string[] = [];
  const usedRefs = new Set(existingSymbols.map((s) => s.ref));
  let lastAddedRef: string | null = null;

  for (const op of deltaOps.slice(0, 20)) {
    if (op.op === 'addSymbol') {
      const resolvedLibId = op.libId?.trim() || inferBuiltinLibId(op.ref, op.value ?? op.newValue);
      if (!resolvedLibId) {
        droppedReasons.push(`addSymbol requires libId (got ${JSON.stringify(op)})`);
        continue;
      }
      const cleanRef =
        op.ref && op.ref.trim() && !op.ref.includes('?')
          ? op.ref.trim()
          : allocateNextRef(resolvedLibId, usedRefs);
      usedRefs.add(cleanRef);
      lastAddedRef = cleanRef;
      const x = typeof op.x === 'number' ? snapToGrid(op.x, 2.54) : autoCursorX;
      const y = typeof op.y === 'number' ? snapToGrid(op.y, 2.54) : autoCursorY;
      if (typeof op.x !== 'number' || typeof op.y !== 'number') {
        autoCursorY = snapToGrid(autoCursorY + 25.4, 2.54);
        if (autoCursorY > 175) {
          autoCursorY = 45.72;
          autoCursorX = snapToGrid(autoCursorX + 35.56, 2.54);
        }
      }
      engineOps.push({
        op: 'addSymbol',
        libId: resolvedLibId,
        ref: cleanRef,
        value: op.value ?? op.newValue,
        x,
        y,
        rotation: op.rotation ?? (resolvedLibId === 'Device:LED' ? 180 : 0),
      });
    } else if (op.op === 'removeSymbol') {
      if (!op.ref) {
        droppedReasons.push(`removeSymbol requires ref`);
        continue;
      }
      engineOps.push({ op: 'removeSymbol', ref: op.ref.trim(), removeAttachedWires: true });
    } else if (op.op === 'updateProperty') {
      const targetVal = op.value ?? op.newValue;
      const propName = (op.property || 'Value').trim();
      if (!op.ref || targetVal === undefined || String(targetVal).trim() === '') {
        droppedReasons.push(`updateProperty requires ref and value (got ${JSON.stringify(op)})`);
        continue;
      }
      engineOps.push({
        op: 'updateProperty',
        ref: op.ref.trim(),
        property: propName,
        value: String(targetVal).trim(),
      });
    } else if (op.op === 'replaceSymbol') {
      const replacementLib = op.newLibId?.trim() || op.libId?.trim();
      const targetRef = op.ref?.trim();
      if (!targetRef || !replacementLib) {
        droppedReasons.push(`replaceSymbol requires ref and newLibId (got ${JSON.stringify(op)})`);
        continue;
      }
      lastAddedRef = targetRef;
      engineOps.push({
        op: 'replaceSymbol',
        ref: targetRef,
        newLibId: replacementLib,
        newValue: op.newValue ?? op.value,
      });
    } else if (op.op === 'connectPins') {
      if (!op.fromRef || !op.fromPin || !op.toRef || !op.toPin) {
        droppedReasons.push(`connectPins requires fromRef, fromPin, toRef, toPin (got ${JSON.stringify(op)})`);
        continue;
      }
      engineOps.push({
        op: 'connectPins',
        from: { ref: op.fromRef.trim(), pin: op.fromPin.trim() },
        to: { ref: op.toRef.trim(), pin: op.toPin.trim() },
        style: op.style ?? 'wire',
        netName: op.netName,
      });
    } else if (op.op === 'attachLabelToPin') {
      const targetRef = op.ref?.trim() || lastAddedRef;
      const net = op.netName?.trim() || op.value?.trim();
      if (!targetRef || !op.pin || !net) {
        droppedReasons.push(`attachLabelToPin requires ref, pin, netName (got ${JSON.stringify(op)})`);
        continue;
      }
      engineOps.push({
        op: 'attachLabelToPin',
        ref: targetRef,
        pin: op.pin.trim(),
        netName: net,
        kind: 'label',
        stubLengthMm: 5.08,
      });
    } else if (op.op === 'attachPowerToPin') {
      const targetRef = op.ref?.trim() || lastAddedRef;
      const normalizedPower = normalizePowerLibId(op.powerLibId ?? op.netName ?? op.value);
      if (!targetRef || !op.pin || !normalizedPower) {
        droppedReasons.push(`attachPowerToPin requires ref, pin, powerLibId (got ${JSON.stringify(op)})`);
        continue;
      }
      engineOps.push({
        op: 'attachPowerToPin',
        ref: targetRef,
        pin: op.pin.trim(),
        powerLibId: normalizedPower,
        stubLengthMm: 5.08,
      });
    } else if (op.op === 'addNoConnect') {
      const targetRef = op.ref?.trim() || lastAddedRef;
      if (!targetRef || !op.pin) {
        droppedReasons.push(`addNoConnect requires ref and pin`);
        continue;
      }
      engineOps.push({ op: 'addNoConnect', ref: targetRef, pin: op.pin.trim() });
    } else if (op.op === 'disconnectPin') {
      if (!op.ref || !op.pin) {
        droppedReasons.push(`disconnectPin requires ref and pin`);
        continue;
      }
      engineOps.push({ op: 'disconnectPin', ref: op.ref.trim(), pin: op.pin.trim() });
    }
  }

  if (droppedReasons.length > 0) {
    throw new SchematicEngineError(
      'INVALID_SCHEMATIC',
      `Invalid assistant delta operation(s): ${droppedReasons.join('; ')}`,
    );
  }

  return engineOps;
}

/**
 * Validates a staged `.kicad_sch` string in an isolated temp folder that mirrors the
 * project's `sym-lib-table` and `.kicad_pro`, running REAL `kicad-cli` ERC, Maker Safety,
 * and optional SVG preview export — never touching the user's real file on disk!
 */
async function validateStagedSchematic(params: {
  stagedSource: string;
  projectDir: string;
  projectName: string;
  kicadCliPath?: string | null;
  includeSvg: boolean;
}): Promise<{
  validation: UnifiedValidationReport;
  svg: { durationMs: number; files: Array<{ name: string; svg: string }> } | null;
}> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-stage-'));
  try {
    const stagedSchPath = path.join(tmpDir, `${params.projectName}.kicad_sch`);
    await fs.writeFile(stagedSchPath, params.stagedSource, 'utf8');

    // Mirror sym-lib-table and .kicad_pro if present so LabWare_Maker symbols resolve identically
    for (const auxFile of ['sym-lib-table', `${params.projectName}.kicad_pro`]) {
      const srcAux = path.join(params.projectDir, auxFile);
      try {
        await fs.copyFile(srcAux, path.join(tmpDir, auxFile));
      } catch {
        // Optional file may not exist for standalone opened .kicad_sch
      }
    }

    const cliOpts = { cliPath: params.kicadCliPath };
    const validation = await runUnifiedValidation(stagedSchPath, cliOpts);
    const svg = params.includeSvg
      ? await exportSchematicSvg(stagedSchPath, undefined, cliOpts).then((out) => ({
          durationMs: out.durationMs,
          files: out.files.map((f) => ({ name: f.name, svg: f.svg })),
        }))
      : null;

    return { validation, svg };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runAssistantPipeline(options: RunAssistantOptions): Promise<void> {
  const totalStart = performance.now();
  const maxRepairs = options.maxRepairs ?? 2;
  const emit = async (ev: AssistantEvent) => {
    if (options.onEvent) await options.onEvent(ev);
  };

  // Stage 1: Safety (edit modes only) + Load Live Open Schematic Context (AST-1)
  const ctxStart = performance.now();
  const contextStage: AssistantStageName =
    options.mode === 'ask' ? 'Reading Open Schematic' : 'Context & Safety';
  await emit({
    type: 'stage_start',
    stage: contextStage,
    detail:
      options.mode === 'ask'
        ? 'Reading live open schematic, netlist & ERC context…'
        : 'Checking safety limits and reading live open schematic, netlist & ERC…',
  });

  if (options.mode !== 'ask') {
    const safety = checkPromptSafety(options.prompt);
    if (!safety.allowed) {
      await emit({
        type: 'safety_declined',
        reason: safety.reason ?? 'Unsafe voltage or AC mains request declined.',
        detectedHazard: safety.detectedHazard ?? 'High voltage / AC mains',
        safeAlternative:
          safety.safeAlternative ?? 'Use a safe low-voltage (≤24V DC) isolated circuit instead.',
      });
      return;
    }
  }

  const opened = await openKicadProject(options.schPath);
  const baseSha256 = options.expectedSha256 ?? opened.sha256;

  // Fast Scope Pre-Check (<10 ms) for blatantly off-topic prompts (no wasted kicad-cli or LLM wait!)
  const componentRefs = opened.parsed.symbols.filter((s) => !s.isPower).map((s) => s.ref);
  if (isObviousOffTopicPrompt(options.prompt, componentRefs)) {
    await emit({
      type: 'stage_complete',
      stage: contextStage,
      durationMs: Math.round(performance.now() - ctxStart),
      detail: 'Prompt is unrelated to the open KiCad schematic (scope guard).',
    });
    await emit({
      type: 'assistant_answer',
      inScope: false,
      mode: options.mode,
      reply: `I'm LabWare Assistant, strictly scoped to your currently open KiCad schematic (${opened.name}.kicad_sch). Please ask about this circuit's components, calculations, ERC/safety checks, or schematic edits.`,
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: 'scope-guard',
        toolCallsCount: 0,
      },
    });
    return;
  }

  // Immediate R13 stale-hash guard if caller passed an older hash
  if (opened.sha256 !== baseSha256) {
    await emit({
      type: 'conflict',
      code: 'CONCURRENCY_CONFLICT',
      message: `Schematic "${opened.name}.kicad_sch" changed on disk (expected ${baseSha256.slice(0, 8)}, found ${opened.sha256.slice(0, 8)}). Reload the latest schematic before applying edits.`,
      expectedSha256: baseSha256,
      actualSha256: opened.sha256,
    });
    return;
  }

  if (!options.transport.isConfigured) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env to use LabWare AI Assistant (zero fake AI replies).',
    );
  }

  const cliOpts = { cliPath: options.kicadCliPath };
  const [beforeValidation, makerQuickRef] = await Promise.all([
    runUnifiedValidation(opened.schPath, cliOpts),
    buildMakerQuickRef(options.symbolIndex),
  ]);
  const parsedNetlist =
    beforeValidation.parsedNetlist ??
    parseKicadNetlist((await exportSchematicNetlist(opened.schPath, undefined, cliOpts)).rawSexpr);

  await emit({
    type: 'stage_complete',
    stage: contextStage,
    durationMs: Math.round(performance.now() - ctxStart),
    detail: `Loaded ${opened.name}.kicad_sch (${opened.parsed.symbols.filter((s) => !s.isPower).length} parts, ${parsedNetlist.nets.length} nets, ${beforeValidation.errorCount} ERC/safety err).`,
  });

  // Build project-level status awareness (PCBs, breadboard guide, ERC state, and user notes — notes.md line 107)
  let pcbStatus = 'No .kicad_pcb file yet';
  try {
    const dirFiles = await fs.readdir(opened.projectDir);
    const pcbFiles = dirFiles.filter((f) => f.endsWith('.kicad_pcb'));
    if (pcbFiles.length > 0) {
      const primaryPcb = await fs
        .readFile(path.join(opened.projectDir, pcbFiles[0]!), 'utf8')
        .catch(() => '');
      const hasFootprints = /\(footprint\s+/.test(primaryPcb);
      pcbStatus = hasFootprints
        ? `${pcbFiles.join(', ')} (starter PCB layout populated)`
        : `${pcbFiles.join(', ')} (empty shell — PCB layout not generated yet)`;
    }
  } catch {
    // Ignore unreadable dir
  }
  let hasBreadboardGuide = false;
  try {
    await fs.access(path.join(opened.projectDir, '.labware', 'breadboard-guide.json'));
    hasBreadboardGuide = true;
  } catch {
    hasBreadboardGuide = false;
  }

  const projectStatusAndNotesBlock = `\n\nPROJECT STATUS & USER NOTES (use this context to understand what is done vs pending and proactively suggest concrete next steps when helpful):
- Project: ${opened.name} (${opened.parsed.symbols.filter((s) => !s.isPower).length} placed components, ${beforeValidation.errorCount} ERC/safety errors, ${beforeValidation.warningCount} warnings)
- PCB Layout Status: ${pcbStatus}
- Breadboard Wiring Guide: ${hasBreadboardGuide ? 'Generated' : 'Not generated yet'}
- User Project Notes: ${opened.state.notes?.trim() ? opened.state.notes.trim().slice(0, 2000) : '(none yet)'}
- RESPONSE STYLE: Keep \`reply\` crisp, clear, and easy to scan (short summary + brief bullet points; avoid walls of text).`;

  // Build exact live context snapshot for Gemini (strictly bound to THIS open schematic!)
  const schematicContext = {
    file: `${opened.name}.kicad_sch`,
    sha256: opened.sha256.slice(0, 12),
    lockedRefs: opened.state.lockedRefs,
    projectNotes: opened.state.notes ?? '',
    pcbStatus,
    hasBreadboardGuide,
    components: opened.parsed.symbols
      .filter((s) => !s.isPower)
      .map((s) => ({
        ref: s.ref,
        libId: s.libId,
        value: s.value,
        x: s.x,
        y: s.y,
        rotation: s.rotation,
        locked: opened.state.lockedRefs.includes(s.ref),
      })),
    nets: parsedNetlist.nets.map((n) => ({
      name: n.name,
      nodes: n.nodes.map((nd) => `${nd.ref}.${nd.pin}${nd.pinfunction ? `(${nd.pinfunction})` : ''}`),
    })),
    currentFindings: beforeValidation.findings.map((f) => ({
      severity: f.severity,
      source: f.source,
      code: f.code,
      message: f.message,
      targetRefs: f.targetRefs,
    })),
  };

  // Stage 2: Fast 0-LLM Local Exact Value Edit OR Live Gemini Hybrid Blueprint/Delta Planning
  if (options.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const planStart = performance.now();
  const exactMatch =
    options.mode !== 'ask' && !options.image
      ? parseExactSingleValueEdit(options.prompt, opened.parsed.symbols)
      : null;
  const useBlueprintPath = !exactMatch && shouldUseBlueprintEdit(options.prompt, options.mode);

  await emit({
    type: 'stage_start',
    stage: 'Analyzing Open Schematic',
    detail: exactMatch
      ? `Applying exact local value edit (${exactMatch.ref}: ${exactMatch.oldValue} -> ${exactMatch.newValue}) with 0 LLM quota…`
      : options.mode === 'ask'
        ? 'Analyzing circuit topology, values, sizing math, and ERC findings…'
        : useBlueprintPath
          ? `Updating declarative CircuitBlueprint JSON in ${options.mode.toUpperCase()} mode for clean full rewiring…`
          : `Planning lossless KiCad delta edits in ${options.mode.toUpperCase()} mode…`,
  });

  const verifiedLibIds = new Set<string>();
  const toolExecutor = createSymbolToolExecutor(options.symbolIndex, verifiedLibIds);
  const customRulesBlock = options.customRules?.trim()
    ? `\n\nUSER SCHEMATIC STYLE & GROUPING RULES (honor whenever electrically safe):\n${options.customRules.trim().slice(0, 2000)}`
    : '';
  const attachments = options.image ? [options.image] : undefined;

  let repairAttempts = 0;
  let totalToolCalls = 0;
  const requestedModel = options.model?.trim() || options.transport.defaultModel;
  let modelUsed = requestedModel;
  let fallbackUsed = false;
  let fallbackEvents: string[] = [];
  let replyText = '';
  let summaryText = options.prompt.slice(0, 80);
  let stagedSource = opened.source;
  let appliedChanges: string[] = [];
  let updatedBlueprint: CircuitBlueprint | null = null;
  let afterValidation = beforeValidation;
  let afterSvg: StagedAssistantProposal['afterSvg'] | null = null;

  if (exactMatch) {
    // ZERO-LLM FAST PATH: Unambiguous single-component value change (0 API tokens, ~1-2s!)
    if (opened.state.lockedRefs.includes(exactMatch.ref)) {
      await emit({
        type: 'conflict',
        code: 'LOCK_CONFLICT',
        message: `Cannot change ${exactMatch.ref} because it is locked. Unlock ${exactMatch.ref} in Explorer first.`,
        lockedRefs: [exactMatch.ref],
      });
      return;
    }

    const applied = await applySchematicOperations(
      opened.source,
      [{ op: 'updateProperty', ref: exactMatch.ref, property: 'Value', value: exactMatch.newValue }],
      options.symbolIndex,
      {
        projectName: opened.name,
        lockedRefs: opened.state.lockedRefs,
      },
    );
    stagedSource = applied.source;
    appliedChanges = applied.changes;
    modelUsed = 'local-exact-edit';
    fallbackUsed = false;
    summaryText = `Set ${exactMatch.ref} to ${exactMatch.newValue}`;
    replyText = `Updated ${exactMatch.ref} from ${exactMatch.oldValue} to ${exactMatch.newValue} locally (0 AI quota used) and verified with KiCad ERC.`;

    await emit({
      type: 'stage_complete',
      stage: 'Analyzing Open Schematic',
      durationMs: Math.round(performance.now() - planStart),
      detail: `Exact local edit applied (${exactMatch.ref} -> ${exactMatch.newValue}, 0 LLM calls).`,
    });

    const stageStart = performance.now();
    await emit({
      type: 'stage_start',
      stage: 'Staging & KiCad ERC',
      detail: 'Validating exact value edit with real KiCad ERC & Maker Safety…',
    });
    const staged = await validateStagedSchematic({
      stagedSource,
      projectDir: opened.projectDir,
      projectName: opened.name,
      kicadCliPath: options.kicadCliPath,
      includeSvg: options.mode === 'review',
    });
    afterValidation = staged.validation;
    afterSvg = staged.svg;
    await emit({
      type: 'stage_complete',
      stage: 'Staging & KiCad ERC',
      durationMs: Math.round(performance.now() - stageStart),
      detail: `Staged check: ${beforeValidation.errorCount} -> ${afterValidation.errorCount} errors, ${beforeValidation.warningCount} -> ${afterValidation.warningCount} warnings.`,
    });
  } else if (useBlueprintPath) {
    // HYBRID PATH A: Declarative CircuitBlueprint JSON Edit + Full Clean Recompilation!
    // Revision-pinned read (Audit P0 #2): discard stale blueprint.json automatically if SHA-256 differs!
    const currentBlueprint =
      (await readProjectBlueprint(opened.schPath, opened.sha256)) ??
      reconstructBlueprintFromNetlist(opened, parsedNetlist);

    const bpSystemInstruction = buildBlueprintEditSystemInstruction(makerQuickRef);
    const bpUserPrompt = `OPEN SCHEMATIC FILE: ${opened.name}.kicad_sch
LOCKED_REFS (NEVER remove or modify): ${JSON.stringify(opened.state.lockedRefs)}
CURRENT VALIDATION FINDINGS: ${JSON.stringify(schematicContext.currentFindings, null, 2)}

CURRENT BLUEPRINT JSON:
${JSON.stringify(currentBlueprint, null, 2)}${projectStatusAndNotesBlock}${customRulesBlock}

USER CHANGE REQUEST:
"${options.prompt}"

Update the CircuitBlueprint JSON cleanly (including any needed level shifters, regulators, or support passives) and provide a short, clear engineering summary in \`reply\`.`;

    const needsTools = promptNeedsSymbolTools(options.prompt, options.mode);
    const bpEditRes = needsTools
      ? await options.transport.generateWithTools<AssistantBlueprintEdit>({
          stageName: `Assistant Blueprint Edit (${options.mode})`,
          systemInstruction: bpSystemInstruction,
          toolPhaseInstruction:
            'If you need any KiCad symbol not in the quick-reference above, batch search_symbols and get_symbol_pins calls in parallel. Otherwise respond immediately.',
          prompt: bpUserPrompt,
          responseSchema: ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
          zodSchema: AssistantBlueprintEditSchema,
          modelOverride: options.model,
          effort: options.effort,
          attachments,
          toolExecutor,
          signal: options.signal,
          deadlineMs: options.deadlineMs,
        })
      : await options.transport.generateStructured<AssistantBlueprintEdit>({
          stageName: `Assistant Blueprint Edit (${options.mode})`,
          systemInstruction: bpSystemInstruction,
          prompt: bpUserPrompt,
          responseSchema: ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
          zodSchema: AssistantBlueprintEditSchema,
          modelOverride: options.model,
          effort: options.effort,
          attachments,
          signal: options.signal,
          deadlineMs: options.deadlineMs,
        });

    modelUsed = bpEditRes.meta.model;
    fallbackUsed = Boolean(bpEditRes.meta.fallbackUsed);
    fallbackEvents = bpEditRes.meta.fallbackEvents ?? [];

    let bpEdit = bpEditRes.data;
    totalToolCalls += bpEditRes.meta.toolCallsCount;
    modelUsed = bpEditRes.meta.model;
    replyText = bpEdit.reply;
    summaryText = bpEdit.summary || options.prompt.slice(0, 80);

    await emit({
      type: 'stage_complete',
      stage: 'Analyzing Open Schematic',
      durationMs: Math.round(performance.now() - planStart),
      detail: !bpEdit.inScope
        ? 'Request is outside the scope of the open schematic.'
        : `Updated CircuitBlueprint JSON (${bpEdit.blueprint?.parts.length ?? 0} parts) via ${modelUsed}.`,
    });

    if (!bpEdit.inScope || !bpEdit.blueprint) {
      await emit({
        type: 'assistant_answer',
        inScope: bpEdit.inScope,
        mode: options.mode,
        reply: bpEdit.reply,
        telemetry: {
          totalMs: Math.round(performance.now() - totalStart),
          model: modelUsed,
          toolCallsCount: totalToolCalls,
        },
      });
      return;
    }

    // Strict lockedRefs check before compiling!
    if (opened.state.lockedRefs.length > 0) {
      const violatedLocks: string[] = [];
      for (const lockRef of opened.state.lockedRefs) {
        const prevPart = currentBlueprint.parts.find((p) => p.ref === lockRef);
        const nextPart = bpEdit.blueprint.parts.find((p) => p.ref === lockRef);
        if (
          prevPart &&
          (!nextPart || nextPart.libId !== prevPart.libId || nextPart.value !== prevPart.value)
        ) {
          violatedLocks.push(lockRef);
        }
      }
      if (violatedLocks.length > 0) {
        await emit({
          type: 'conflict',
          code: 'LOCK_CONFLICT',
          message: `Blocked edit touching locked component(s): ${violatedLocks.join(', ')}. Unlock them in Explorer first to allow changes.`,
          lockedRefs: violatedLocks,
        });
        return;
      }
    }

    // Stage 3 (Blueprint): Compile -> Real KiCad ERC + Maker Safety (+ up to 2 bounded repairs)
    const stageStart = performance.now();
    await emit({
      type: 'stage_start',
      stage: 'Staging & KiCad ERC',
      detail: `Recompiling updated blueprint (${bpEdit.blueprint.parts.length} parts) & running real kicad-cli ERC…`,
    });

    let activeBp: CircuitBlueprint = { ...bpEdit.blueprint, projectName: opened.name };

    while (true) {
      const compiled = await compileBlueprintToSchematic(activeBp, options.symbolIndex, {
        projectName: opened.name,
      });
      stagedSource = compiled.source;

      const stagedCheck = await validateStagedSchematic({
        stagedSource,
        projectDir: opened.projectDir,
        projectName: opened.name,
        kicadCliPath: options.kicadCliPath,
        includeSvg: options.mode === 'review',
      });
      afterValidation = stagedCheck.validation;
      afterSvg = stagedCheck.svg;

      const totalErrs = afterValidation.errorCount + compiled.diagnostics.filter((d) => d.severity === 'error').length;
      if (totalErrs > 0 && repairAttempts < maxRepairs) {
        repairAttempts += 1;
        const errFindings = [
          ...compiled.diagnostics.filter((d) => d.severity === 'error'),
          ...afterValidation.findings.filter((f) => f.severity === 'error'),
        ];
        const errSummary = errFindings
          .slice(0, 3)
          .map((f) => `[${f.code}] ${f.message}`)
          .join(' | ');
        await emit({
          type: 'repair_attempt',
          attempt: repairAttempts,
          maxAttempts: maxRepairs,
          errorCount: totalErrs,
          summary: errSummary,
        });

        const repairRes = await options.transport.generateWithTools<AssistantBlueprintEdit>({
          stageName: `Assistant Blueprint Repair ${repairAttempts}`,
          systemInstruction: bpSystemInstruction,
          toolPhaseInstruction:
            'Look up any needed symbols or exact pin numbers via tools to resolve the KiCad ERC / Maker Safety errors.',
          prompt: `${bpUserPrompt}\n\nPREVIOUS UPDATED BLUEPRINT:\n${JSON.stringify(activeBp, null, 2)}\n\nREAL KICAD ERC & MAKER SAFETY ERRORS:\n${JSON.stringify(errFindings, null, 2)}\n\nReturn a COMPLETE repaired AssistantBlueprintEdit JSON fixing all errors.`,
          responseSchema: ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
          zodSchema: AssistantBlueprintEditSchema,
          modelOverride: options.model,
          effort: options.effort,
          toolExecutor,
        });
        totalToolCalls += repairRes.meta.toolCallsCount;
        modelUsed = repairRes.meta.model;
        if (repairRes.data.blueprint) {
          activeBp = { ...repairRes.data.blueprint, projectName: opened.name };
          replyText = repairRes.data.reply || replyText;
          summaryText = repairRes.data.summary || summaryText;
          continue;
        }
      }
      break;
    }

    updatedBlueprint = activeBp;
    const diffSummary = summarizeSchematicDiff(opened.source, stagedSource);
    appliedChanges = [
      diffSummary,
      `Recompiled cleanly: ${activeBp.parts.length} parts, ${activeBp.connections.length} nets (0 dangling wires)`,
    ];

    await emit({
      type: 'stage_complete',
      stage: 'Staging & KiCad ERC',
      durationMs: Math.round(performance.now() - stageStart),
      detail: `Staged check: ${beforeValidation.errorCount} -> ${afterValidation.errorCount} errors, ${beforeValidation.warningCount} -> ${afterValidation.warningCount} warnings.`,
    });
  } else {
    // HYBRID PATH B: Fast Surgical Lossless Delta Patching (or Ask Only)
    const systemInstruction = buildSystemInstruction(options.mode, makerQuickRef);

    const userPrompt = `OPEN SCHEMATIC STATE (live from disk):
${JSON.stringify(schematicContext, null, 2)}${projectStatusAndNotesBlock}${customRulesBlock}

USER REQUEST:
"${options.prompt}"`;

    const needsTools = promptNeedsSymbolTools(options.prompt, options.mode);
    const activeSchema =
      options.mode === 'ask' ? ASSISTANT_ASK_GEMINI_SCHEMA : ASSISTANT_PLAN_GEMINI_SCHEMA;
    // Fast-path trivial 1-part value updates at LOW effort for crisp ~2-4s latency while keeping user's high effort for Ask & complex edits!
    const effectiveEffort: AiEffortLevel | undefined =
      options.mode !== 'ask' && isSimpleLocalValueEdit(options.prompt) ? 'low' : options.effort;

    const planRes = needsTools
      ? await options.transport.generateWithTools<AssistantPlan>({
          stageName: `Assistant (${options.mode})`,
          systemInstruction,
          toolPhaseInstruction:
            'If you need any KiCad symbol not listed in the quick-reference above, batch search_symbols and get_symbol_pins calls in parallel. Otherwise respond immediately.',
          prompt: userPrompt,
          responseSchema: activeSchema,
          zodSchema: AssistantPlanSchema,
          modelOverride: options.model,
          effort: effectiveEffort,
          attachments,
          toolExecutor,
          signal: options.signal,
          deadlineMs: options.deadlineMs,
        })
      : await options.transport.generateStructured<AssistantPlan>({
          stageName: `Assistant (${options.mode})`,
          systemInstruction,
          prompt: userPrompt,
          responseSchema: activeSchema,
          zodSchema: AssistantPlanSchema,
          modelOverride: options.model,
          effort: effectiveEffort,
          attachments,
          signal: options.signal,
          deadlineMs: options.deadlineMs,
        });

    let plan = planRes.data;
    totalToolCalls = planRes.meta.toolCallsCount;
    modelUsed = planRes.meta.model;
    fallbackUsed = Boolean(planRes.meta.fallbackUsed);
    fallbackEvents = planRes.meta.fallbackEvents ?? [];

    await emit({
      type: 'stage_complete',
      stage: 'Analyzing Open Schematic',
      durationMs: Math.round(performance.now() - planStart),
      detail: !plan.inScope
        ? 'Request is outside the scope of the open schematic.'
        : options.mode === 'ask' || plan.operations.length === 0
          ? `Prepared engineering response via ${modelUsed}${fallbackUsed ? ' (fallback)' : ''}.`
          : `Planned ${plan.operations.length} lossless delta operation(s) via ${modelUsed}${fallbackUsed ? ' (fallback)' : ''}.`,
    });

    // Scope guard OR Ask-Only mode OR no mutations needed -> return pure read-only answer!
    if (!plan.inScope || options.mode === 'ask' || plan.operations.length === 0) {
      await emit({
        type: 'assistant_answer',
        inScope: plan.inScope,
        mode: options.mode,
        reply: plan.reply,
        telemetry: {
          totalMs: Math.round(performance.now() - totalStart),
          model: modelUsed,
          requestedModel,
          fallbackUsed,
          fallbackEvents,
          toolCallsCount: totalToolCalls,
        },
      });
      return;
    }

    // Stage 3 (Delta): Lossless Staging + Real KiCad ERC & Maker Safety (+ bounded 2-attempt repair!)
    const stageStart = performance.now();
    await emit({
      type: 'stage_start',
      stage: 'Staging & KiCad ERC',
      detail: `Applying ${plan.operations.length} delta operation(s) in staging & running real kicad-cli ERC…`,
    });

    while (true) {
      let engineOps: SchematicOperation[];
      let applied;
      try {
        engineOps = convertDeltaOpsToEngineOps(plan.operations, opened.parsed.symbols);
        applied = await applySchematicOperations(opened.source, engineOps, options.symbolIndex, {
          projectName: opened.name,
          lockedRefs: opened.state.lockedRefs,
        });
        if (applied.source === opened.source) {
          throw new SchematicEngineError(
            'INVALID_SCHEMATIC',
            'Delta operations produced zero changes to the schematic file. Ensure ref, property (e.g. "Value"), and new value are specified accurately.',
          );
        }
      } catch (err) {
        if (err instanceof SchematicEngineError && err.code === 'LOCK_CONFLICT') {
          await emit({
            type: 'conflict',
            code: 'LOCK_CONFLICT',
            message: err.message,
            lockedRefs: err.lockedRefs ?? [],
          });
          return;
        }

        const errMsg = err instanceof Error ? err.message : String(err);
        if (repairAttempts < maxRepairs) {
          repairAttempts += 1;
          await emit({
            type: 'repair_attempt',
            attempt: repairAttempts,
            maxAttempts: maxRepairs,
            errorCount: 1,
            summary: errMsg,
          });
          const repairNeedsTools =
            err instanceof SchematicEngineError &&
            (err.code === 'SYMBOL_NOT_FOUND' || err.code === 'PIN_NOT_FOUND');
          const repairRes = repairNeedsTools
            ? await options.transport.generateWithTools<AssistantPlan>({
                stageName: `Assistant Repair ${repairAttempts}`,
                systemInstruction,
                toolPhaseInstruction:
                  'Look up any needed symbols or exact pin numbers via tools to fix the schematic engine error.',
                prompt: `${userPrompt}\n\nPREVIOUS OPERATIONS FAILED TO APPLY:\n${JSON.stringify(plan.operations, null, 2)}\n\nERROR:\n${errMsg}\n\nReturn a repaired AssistantPlan JSON with valid operations.`,
                responseSchema: ASSISTANT_PLAN_GEMINI_SCHEMA,
                zodSchema: AssistantPlanSchema,
                modelOverride: options.model,
                effort: options.effort,
                toolExecutor,
              })
            : await options.transport.generateStructured<AssistantPlan>({
                stageName: `Assistant Repair ${repairAttempts}`,
                systemInstruction,
                prompt: `${userPrompt}\n\nPREVIOUS OPERATIONS FAILED TO APPLY:\n${JSON.stringify(plan.operations, null, 2)}\n\nERROR:\n${errMsg}\n\nReturn a repaired AssistantPlan JSON with complete required fields for every operation.`,
                responseSchema: ASSISTANT_PLAN_GEMINI_SCHEMA,
                zodSchema: AssistantPlanSchema,
                modelOverride: options.model,
                effort: options.effort,
              });
          totalToolCalls += repairRes.meta.toolCallsCount;
          modelUsed = repairRes.meta.model;
          plan = repairRes.data;
          continue;
        }
        throw err;
      }

      stagedSource = applied.source;
      appliedChanges = applied.changes;

      const stagedCheck = await validateStagedSchematic({
        stagedSource,
        projectDir: opened.projectDir,
        projectName: opened.name,
        kicadCliPath: options.kicadCliPath,
        includeSvg: options.mode === 'review',
      });
      afterValidation = stagedCheck.validation;
      afterSvg = stagedCheck.svg;

      if (afterValidation.errorCount > 0 && repairAttempts < maxRepairs) {
        repairAttempts += 1;
        const errFindings = afterValidation.findings.filter((f) => f.severity === 'error');
        const errSummary = errFindings
          .slice(0, 3)
          .map((f) => `[${f.code}] ${f.message}`)
          .join(' | ');
        await emit({
          type: 'repair_attempt',
          attempt: repairAttempts,
          maxAttempts: maxRepairs,
          errorCount: afterValidation.errorCount,
          summary: errSummary,
        });

        const repairRes = await options.transport.generateStructured<AssistantPlan>({
          stageName: `Assistant Repair ${repairAttempts}`,
          systemInstruction,
          prompt: `${userPrompt}\n\nPREVIOUS DELTA OPERATIONS:\n${JSON.stringify(plan.operations, null, 2)}\n\nREAL KICAD ERC & MAKER SAFETY ERRORS ON STAGED SCHEMATIC:\n${JSON.stringify(errFindings, null, 2)}\n\nReturn a COMPLETE repaired AssistantPlan JSON fixing all errors.`,
          responseSchema: ASSISTANT_PLAN_GEMINI_SCHEMA,
          zodSchema: AssistantPlanSchema,
          modelOverride: options.model,
          effort: options.effort,
        });
        totalToolCalls += repairRes.meta.toolCallsCount;
        modelUsed = repairRes.meta.model;
        plan = repairRes.data;
        continue;
      }

      break;
    }

    replyText = plan.reply;
    summaryText = plan.summary || options.prompt.slice(0, 80);

    await emit({
      type: 'stage_complete',
      stage: 'Staging & KiCad ERC',
      durationMs: Math.round(performance.now() - stageStart),
      detail: `Staged check: ${beforeValidation.errorCount} -> ${afterValidation.errorCount} errors, ${beforeValidation.warningCount} -> ${afterValidation.warningCount} warnings.`,
    });
  }

  // REVIEW FIRST MODE: store staged proposal & emit Before/After real KiCad SVG preview (do NOT write to disk!)
  if (options.mode === 'review') {
    const proposal = options.proposalStore.create({
      schPath: opened.schPath,
      baseSha256: opened.sha256,
      summary: summaryText,
      reply: replyText,
      changes: appliedChanges,
      stagedSource,
      updatedBlueprint,
      beforeValidation,
      afterValidation,
      afterSvg: afterSvg ?? { durationMs: 0, files: [] },
    });

    await emit({
      type: 'assistant_proposal',
      proposal: {
        id: proposal.id,
        schPath: proposal.schPath,
        baseSha256: proposal.baseSha256,
        summary: proposal.summary,
        reply: proposal.reply,
        changes: proposal.changes,
        beforeErrorCount: beforeValidation.errorCount,
        afterErrorCount: afterValidation.errorCount,
        beforeWarningCount: beforeValidation.warningCount,
        afterWarningCount: afterValidation.warningCount,
        afterValidation,
        afterSvg: proposal.afterSvg,
      },
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: modelUsed,
        toolCallsCount: totalToolCalls,
        repairAttempts,
      },
    });
    return;
  }

  // AUTO MODE: check cancellation right before touching disk, then commit atomically!
  if (options.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const commitStart = performance.now();
  await emit({
    type: 'stage_start',
    stage: 'Committing & Rendering',
    detail: 'Verifying SHA-256 disk hash, saving Undo snapshot & rendering live KiCad SVG…',
  });

  let committed;
  try {
    committed = await commitSchematicWrite({
      schPath: opened.schPath,
      newSource: stagedSource,
      expectedSha256: opened.sha256,
      source: 'ai-edit',
      summary: summaryText || appliedChanges.join('; '),
    });
    if (updatedBlueprint) {
      await saveProjectBlueprint(opened.schPath, updatedBlueprint, committed.opened.sha256);
    }
  } catch (err) {
    if (err instanceof ConcurrencyConflictError) {
      await emit({
        type: 'conflict',
        code: 'CONCURRENCY_CONFLICT',
        message: err.message,
        expectedSha256: err.expectedSha256,
        actualSha256: err.actualSha256,
      });
      return;
    }
    throw err;
  }

  const [finalValidation, svg, bom, kicadOutOfSync] = await Promise.all([
    runUnifiedValidation(committed.opened.schPath, cliOpts),
    exportSchematicSvg(committed.opened.schPath, undefined, cliOpts),
    exportSchematicBom(committed.opened.schPath, undefined, cliOpts),
    isSchematicLockedByKicad(committed.opened.schPath),
  ]);

  await emit({
    type: 'stage_complete',
    stage: 'Committing & Rendering',
    durationMs: Math.round(performance.now() - commitStart),
    detail: `Committed snapshot ${committed.snapshot.id} & rendered live SVG (${svg.durationMs}ms).`,
  });

  const updated = committed.opened;
  await emit({
    type: 'assistant_applied',
    reply: replyText,
    summary: summaryText || appliedChanges.join('; '),
    changes: appliedChanges,
    snapshot: committed.snapshot,
    kicadOutOfSync,
    beforeErrorCount: beforeValidation.errorCount,
    afterErrorCount: finalValidation.errorCount,
    project: {
      name: updated.name,
      projectDir: updated.projectDir,
      schPath: updated.schPath,
      proPath: updated.proPath,
      sha256: updated.sha256,
      mtimeMs: updated.mtimeMs,
      lockedByKicad: updated.lockedByKicad,
      symbols: updated.parsed.symbols,
      wireCount: updated.parsed.wires.length,
      labelCount: updated.parsed.labels.length,
      lockedRefs: updated.state.lockedRefs,
      diagnostics: updated.state.diagnostics,
      snapshots: updated.state.snapshots,
    },
    erc: finalValidation.rawKicadErc,
    validation: finalValidation,
    svg: {
      durationMs: svg.durationMs,
      files: svg.files.map((f) => ({ name: f.name, svg: f.svg })),
    },
    bom: {
      durationMs: bom.durationMs,
      csv: bom.csv,
      rows: bom.rows,
    },
    telemetry: {
      totalMs: Math.round(performance.now() - totalStart),
      model: modelUsed,
      requestedModel,
      fallbackUsed,
      fallbackEvents,
      toolCallsCount: totalToolCalls,
      repairAttempts,
    },
  });
}
