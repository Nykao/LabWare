import type {
  CircuitBlueprint,
  OpenedProjectSnapshot,
  ParsedKicadNetlist,
  PlacedSymbolInfo,
  SymbolLibraryIndex,
} from '@labware/core';
import type { AssistantMode } from './orchestrator.js';

const makerQuickRefCache = new WeakMap<SymbolLibraryIndex, string>();

export async function buildMakerQuickRef(symbolIndex: SymbolLibraryIndex): Promise<string> {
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

export function shouldUseBlueprintEdit(prompt: string, mode: AssistantMode): boolean {
  if (mode === 'ask') return false;
  const p = prompt.trim();
  if (
    /\b(replace|swap|switch\s+(?:from|to|the|out)|convert\s+to|upgrade\s+to|downgrade\s+to|redesign|rewire|re-?layout|rebuild)\b/i.test(
      p,
    )
  ) {
    return true;
  }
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

export function isSimpleLocalValueEdit(prompt: string): boolean {
  return (
    /^\s*(change|set|update|rename|modify)\b/i.test(prompt) &&
    !/\b(replace|swap|switch|add|insert|redesign|fix\s+all|explain)\b/i.test(prompt)
  );
}

function inferStageFromSymbol(
  sym: PlacedSymbolInfo,
): 'power' | 'input' | 'control' | 'driver' | 'output' {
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
  if (clean === '+3V3' || clean === '3V3' || clean === '3.3V' || clean === '+3.3V')
    return 'power:+3V3';
  if (clean === '+5V' || clean === '5V') return 'power:+5V';
  if (clean === '+9V' || clean === '9V') return 'power:+9V';
  if (clean === '+12V' || clean === '12V') return 'power:+12V';
  if (clean === '+24V' || clean === '24V') return 'power:+24V';
  if (clean === 'VCC') return 'power:VCC';
  if (clean === 'VDD') return 'power:VDD';
  return undefined;
}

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
    parts:
      parts.length > 0
        ? parts
        : [{ ref: 'R1', libId: 'Device:R', value: '10k', stage: 'input', why: 'Placeholder' }],
    connections,
    noConnects: [],
  };
}

export function buildBlueprintEditSystemInstruction(makerQuickRef: string): string {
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

export function buildSystemInstruction(mode: AssistantMode, makerQuickRef: string): string {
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

export function isObviousOffTopicPrompt(prompt: string, componentRefs: string[]): boolean {
  if (ELECTRONICS_KEYWORDS_PATTERN.test(prompt)) return false;
  const upperPrompt = prompt.toUpperCase();
  if (
    componentRefs.some(
      (ref) =>
        ref.length >= 2 &&
        new RegExp(`\\b${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(upperPrompt),
    )
  ) {
    return false;
  }
  return OBVIOUS_OFF_TOPIC_PATTERNS.some((re) => re.test(prompt));
}

export function promptNeedsSymbolTools(prompt: string, mode: AssistantMode): boolean {
  if (mode === 'ask') return false;
  const simpleEditOnly =
    /^\s*(change|set|update|rename|modify|remove|delete|disconnect)\b/i.test(prompt) &&
    !/\b(add|insert|replace|swap|connect a new|put a new)\b/i.test(prompt);
  if (simpleEditOnly) return false;

  const knownBuiltinsOnly =
    /\b(resistor|capacitor|cap|decoupling|bypass|led|diode|schottky|flyback|mosfet|nmos|npn|button|switch|motor|oled|ssd1306|bme280|hc-sr04|tp4056|bss138|l298n|tb6612|relay|servo|esp32|arduino|pico|pull-?up|pull-?down)\b/i.test(
      prompt,
    ) &&
    !/\b(555|ne555|lm7805|lm358|lm317|ams1117|stm32|attiny|atmega|mcp|ads1115|ina219|ds18b20|dht|mpu6050|max485|op-?amp|comparator|regulator|optocoupler|triac|crystal|oscillator)\b/i.test(
      prompt,
    );
  return !knownBuiltinsOnly;
}
