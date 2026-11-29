import type { PlacedSymbolInfo } from '../schematic/engine.js';
import type { ParsedKicadNetlist } from './netlistParser.js';

export type FirmwareFramework = 'arduino' | 'micropython' | 'pins-header';

export interface DetectedMcuInfo {
  ref: string;
  libId: string;
  value: string;
  family: 'esp32' | 'esp32-s3' | 'arduino' | 'rp2040' | 'stm32' | 'generic-mcu';
  recommendedFramework: FirmwareFramework;
  connectedPins: Array<{
    pinNumber: string;
    pinName: string;
    netName: string;
    connectedPeers: string[];
  }>;
}

export interface FirmwareStarterResult {
  mcu: DetectedMcuInfo | null;
  framework: FirmwareFramework;
  filename: string;
  code: string;
  notes: string[];
}

export interface PcbOptionProposal {
  id: string;
  title: string;
  recommended: boolean;
  layers: 2 | 4;
  copperWeightOz: 1 | 2;
  estimatedDimensionsMm: string;
  connectors: string[];
  traceWidthGuidance: string;
  rationale: string;
  tradeoffs: string;
}

export interface PcbAdvisorResult {
  summary: {
    componentCount: number;
    netCount: number;
    powerRails: string[];
    hasWirelessMcu: boolean;
    hasHighCurrentLoad: boolean;
    hasI2cBus: boolean;
  };
  options: PcbOptionProposal[];
}

export type BoardZoneKind =
  | 'mcu-rf'
  | 'power-io'
  | 'display-sensor'
  | 'driver-load'
  | 'passive';

export interface BoardComponentPlacement {
  ref: string;
  value: string;
  libId: string;
  zone: BoardZoneKind;
  footprintHint: string;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  nets: string[];
  placementReason: string;
}

export interface BoardRatsnestLine {
  netName: string;
  fromRef: string;
  toRef: string;
  isPower: boolean;
}

export interface BoardKeepoutZone {
  label: string;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
}

export interface BoardPlacementLayout {
  boardWidthMm: number;
  boardHeightMm: number;
  recommendedLayers: 2 | 4;
  components: BoardComponentPlacement[];
  ratsnest: BoardRatsnestLine[];
  keepouts: BoardKeepoutZone[];
  notes: string[];
}

function classifyMcuFamily(
  sym: PlacedSymbolInfo,
): DetectedMcuInfo['family'] | null {
  const hay = `${sym.libId} ${sym.value}`.toLowerCase();
  if (hay.includes('esp32-s3') || hay.includes('esp32s3')) return 'esp32-s3';
  if (hay.includes('esp32')) return 'esp32';
  if (hay.includes('arduino') || hay.includes('atmega328')) return 'arduino';
  if (hay.includes('pico') || hay.includes('rp2040')) return 'rp2040';
  if (hay.includes('stm32')) return 'stm32';
  return null;
}

function extractNumericGpio(pinName: string, pinNumber: string): string {
  const gpioMatch = pinName.match(/(?:GPIO|GP|IO)(\d+)/i);
  if (gpioMatch) return gpioMatch[1]!;
  const dMatch = pinName.match(/\bD(\d+)\b/i) ?? pinNumber.match(/\bD(\d+)\b/i);
  if (dMatch) return dMatch[1]!;
  const aMatch = pinName.match(/\b(A\d+)\b/i);
  if (aMatch) return aMatch[1]!.toUpperCase();
  return pinNumber.replace(/[^a-zA-Z0-9_]/g, '') || '0';
}

function toSafeIdentifier(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

export function detectMcuFromSchematic(
  symbols: PlacedSymbolInfo[],
  netlist: ParsedKicadNetlist,
): DetectedMcuInfo | null {
  const nonPower = symbols.filter((s) => !s.isPower);
  for (const sym of nonPower) {
    const family = classifyMcuFamily(sym);
    if (!family) continue;

    const connectedPins: DetectedMcuInfo['connectedPins'] = [];
    for (const net of netlist.nets) {
      const mcuNodes = net.nodes.filter((n) => n.ref === sym.ref);
      if (mcuNodes.length === 0) continue;
      const peers = net.nodes
        .filter((n) => n.ref !== sym.ref && !n.ref.startsWith('#'))
        .map((n) => `${n.ref}.${n.pin}${n.pinfunction ? `(${n.pinfunction})` : ''}`);

      for (const nd of mcuNodes) {
        const upperNet = net.name.toUpperCase();
        // Skip bare power/GND rails in GPIO pin map list (keep signal nets)
        if (/^(\+?3V3|\+?5V|\+?12V|GND|VCC|VDD|VBUS|VIN|UNCONNECTED)/.test(upperNet)) {
          continue;
        }
        connectedPins.push({
          pinNumber: nd.pin,
          pinName: nd.pinfunction || nd.pin,
          netName: net.name,
          connectedPeers: peers,
        });
      }
    }

    const recommendedFramework: FirmwareFramework =
      family === 'rp2040' ? 'micropython' : 'arduino';

    return {
      ref: sym.ref,
      libId: sym.libId,
      value: sym.value,
      family,
      recommendedFramework,
      connectedPins,
    };
  }
  return null;
}

/**
 * Generates real, pin-accurate starter firmware grounded strictly in the open KiCad netlist.
 */
export function generateFirmwareStarter(params: {
  projectName: string;
  symbols: PlacedSymbolInfo[];
  netlist: ParsedKicadNetlist;
  framework?: FirmwareFramework;
}): FirmwareStarterResult {
  const mcu = detectMcuFromSchematic(params.symbols, params.netlist);
  const framework = params.framework ?? mcu?.recommendedFramework ?? 'arduino';

  if (!mcu) {
    return {
      mcu: null,
      framework,
      filename: `${params.projectName}_notes.txt`,
      code: '// No programmable microcontroller (ESP32, Arduino, RP2040, STM32) was detected in this schematic.\n',
      notes: ['Add an MCU board (e.g. ESP32-S3, Arduino Uno, Raspberry Pi Pico) to unlock automatic firmware generation.'],
    };
  }

  const allPartsDesc = params.symbols
    .filter((s) => !s.isPower)
    .map((s) => `${s.libId} ${s.value}`)
    .join(' ')
    .toLowerCase();
  const hasBme280 = allPartsDesc.includes('bme280');
  const hasOled = allPartsDesc.includes('ssd1306') || allPartsDesc.includes('oled');
  const hasMotor = allPartsDesc.includes('motor') || allPartsDesc.includes('l298') || allPartsDesc.includes('tb6612');

  const sdaPin = mcu.connectedPins.find((p) => /sda/i.test(`${p.netName} ${p.pinName}`));
  const sclPin = mcu.connectedPins.find((p) => /scl/i.test(`${p.netName} ${p.pinName}`));
  const ledPin = mcu.connectedPins.find((p) => /led/i.test(p.netName));
  const pwmPin = mcu.connectedPins.find((p) => /pwm|motor|gate/i.test(p.netName));

  const notes: string[] = [
    `Detected ${mcu.ref} (${mcu.value}) with ${mcu.connectedPins.length} mapped signal net(s) from real KiCad netlist.`,
    'Verify logic voltage levels and pin polarity against your schematic before flashing.',
  ];
  if (hasBme280) notes.push('Detected BME280 sensor — install Adafruit_BME280 (Arduino) or bme280 (MicroPython).');
  if (hasOled) notes.push('Detected SSD1306 OLED — install Adafruit_SSD1306 (Arduino) or ssd1306 (MicroPython).');

  if (framework === 'pins-header') {
    const defines = mcu.connectedPins
      .map(
        (p) =>
          `#define PIN_${toSafeIdentifier(p.netName)} ${extractNumericGpio(p.pinName, p.pinNumber)}  // ${mcu.ref}.${p.pinNumber} (${p.pinName}) -> ${p.connectedPeers.join(', ') || 'net'}`,
      )
      .join('\n');
    return {
      mcu,
      framework,
      filename: 'pins.h',
      code: `// Auto-generated by LabWare from real KiCad netlist (${params.projectName}.kicad_sch)\n// Target MCU: ${mcu.ref} (${mcu.value})\n#pragma once\n\n${defines || '// No signal GPIOs connected yet'}\n`,
      notes,
    };
  }

  if (framework === 'micropython') {
    const pinLines = mcu.connectedPins
      .map(
        (p) =>
          `PIN_${toSafeIdentifier(p.netName)} = ${extractNumericGpio(p.pinName, p.pinNumber)}  # ${mcu.ref}.${p.pinNumber} (${p.pinName}) -> ${p.connectedPeers.join(', ') || 'net'}`,
      )
      .join('\n');

    const i2cBlock =
      sdaPin && sclPin
        ? `\ni2c = I2C(0, scl=Pin(PIN_${toSafeIdentifier(sclPin.netName)}), sda=Pin(PIN_${toSafeIdentifier(sdaPin.netName)}), freq=400_000)\nprint("I2C devices found:", [hex(a) for a in i2c.scan()])\n`
        : '';

    const ledBlock = ledPin
      ? `\nstatus_led = Pin(PIN_${toSafeIdentifier(ledPin.netName)}, Pin.OUT)\n`
      : '';

    const loopBody = ledPin
      ? `    status_led.toggle() if hasattr(status_led, "toggle") else status_led.value(not status_led.value())\n    time.sleep(0.5)`
      : `    time.sleep(1.0)`;

    return {
      mcu,
      framework,
      filename: 'main.py',
      code: `# Auto-generated by LabWare from real KiCad netlist (${params.projectName}.kicad_sch)
# Target MCU: ${mcu.ref} (${mcu.value})
from machine import Pin${sdaPin && sclPin ? ', I2C' : ''}${pwmPin ? ', PWM' : ''}
import time

${pinLines || '# No signal GPIOs mapped'}
${i2cBlock}${ledBlock}
while True:
${loopBody}
`,
      notes,
    };
  }

  // Arduino C++ (.ino)
  const defines = mcu.connectedPins
    .map(
      (p) =>
        `#define PIN_${toSafeIdentifier(p.netName)} ${extractNumericGpio(p.pinName, p.pinNumber)}  // ${mcu.ref}.${p.pinNumber} (${p.pinName}) -> ${p.connectedPeers.join(', ') || 'net'}`,
    )
    .join('\n');

  const wireInit =
    sdaPin && sclPin
      ? mcu.family === 'esp32' || mcu.family === 'esp32-s3'
        ? `  Wire.begin(PIN_${toSafeIdentifier(sdaPin.netName)}, PIN_${toSafeIdentifier(sclPin.netName)});\n`
        : `  Wire.begin();\n`
      : '';

  const setupLines = [
    '  Serial.begin(115200);',
    wireInit.trimEnd(),
    ledPin ? `  pinMode(PIN_${toSafeIdentifier(ledPin.netName)}, OUTPUT);` : '',
    pwmPin ? `  pinMode(PIN_${toSafeIdentifier(pwmPin.netName)}, OUTPUT);` : '',
    hasMotor && pwmPin
      ? `  analogWrite(PIN_${toSafeIdentifier(pwmPin.netName)}, 0); // Safe startup: motor off`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const loopLines = [
    ledPin
      ? `  digitalWrite(PIN_${toSafeIdentifier(ledPin.netName)}, HIGH);\n  delay(500);\n  digitalWrite(PIN_${toSafeIdentifier(ledPin.netName)}, LOW);\n  delay(500);`
      : '  delay(1000);',
  ].join('\n');

  return {
    mcu,
    framework,
    filename: `${params.projectName.replace(/[^a-zA-Z0-9_-]/g, '_')}.ino`,
    code: `// Auto-generated by LabWare from real KiCad netlist (${params.projectName}.kicad_sch)
// Target MCU: ${mcu.ref} (${mcu.value})
${sdaPin && sclPin ? '#include <Wire.h>\n' : ''}
${defines || '// No signal GPIOs mapped yet'}

void setup() {
${setupLines}
  Serial.println("LabWare starter firmware ready.");
}

void loop() {
${loopLines}
}
`,
    notes,
  };
}

/**
 * Analyzes real schematic complexity, power rails, wireless modules, and inductive loads
 * to propose tailored PCB stackup, connector, and board dimension options.
 */
export function generatePcbStackupOptions(
  symbols: PlacedSymbolInfo[],
  netlist: ParsedKicadNetlist,
): PcbAdvisorResult {
  const nonPower = symbols.filter((s) => !s.isPower);
  const powerRails = Array.from(
    new Set(
      netlist.nets
        .map((n) => n.name)
        .filter((name) => /^(\+?3V3|\+?5V|\+?9V|\+?12V|\+?24V|GND|VCC|VDD|VBUS|VIN)$/i.test(name)),
    ),
  );

  const combinedText = nonPower
    .map((s) => `${s.libId} ${s.value}`)
    .join(' ')
    .toLowerCase();
  const hasWirelessMcu = /esp32|pico-w|wifi|ble|rf/.test(combinedText);
  const hasHighCurrentLoad =
    /motor|l298|tb6612|relay|q_nmos|irlz|pump|solenoid|\+12v|\+24v/.test(combinedText) ||
    powerRails.some((r) => /12V|24V/i.test(r));
  const hasI2cBus = netlist.nets.some((n) => /sda|scl|i2c/i.test(n.name));

  // Estimate realistic board footprint based on component count & dev-board presence
  const hasLargeDevBoard = nonPower.some((s) =>
    /esp32|arduino|pico|l298/i.test(`${s.libId} ${s.value}`),
  );
  const baseW = hasLargeDevBoard ? 70 : 40;
  const baseH = hasLargeDevBoard ? 55 : 35;
  const extra = Math.max(0, nonPower.length - 4) * 5;
  const estCompact = `${baseW + extra} × ${baseH} mm`;
  const estComfort = `${baseW + extra + 15} × ${baseH + 10} mm`;

  const connectors: string[] = ['2.54 mm female pin headers for dev-board / breakout sockets'];
  if (hasHighCurrentLoad) {
    connectors.push('5.08 mm 2-pin screw terminals for 12V/motor high-current input & load');
  } else {
    connectors.push('USB-C power receptacle or 2-pin JST-XH (2.5 mm) battery/power header');
  }
  if (hasI2cBus) {
    connectors.push('4-pin JST-SH (Qwiic / STEMMA QT) or 2.54 mm I²C breakout header');
  }

  const traceGuidance = hasHighCurrentLoad
    ? 'Signal: 0.25 mm (10 mil) · Logic 3.3V/5V: 0.5 mm · Motor/12V power & MOSFET return: 1.5–2.5 mm (or 2 oz copper polygon pours).'
    : 'Signal & I²C: 0.25 mm (10 mil) · Power rails (+3V3/+5V): 0.5–0.8 mm · Solid GND copper pour on bottom/inner plane.';

  const recommendFourLayer = hasWirelessMcu && (hasHighCurrentLoad || nonPower.length >= 6);

  const options: PcbOptionProposal[] = [
    {
      id: '2-layer-maker',
      title: '2-Layer Maker Prototype (Fast & Low Cost)',
      recommended: !recommendFourLayer,
      layers: 2,
      copperWeightOz: hasHighCurrentLoad ? 2 : 1,
      estimatedDimensionsMm: estCompact,
      connectors,
      traceWidthGuidance: traceGuidance,
      rationale:
        'Lowest fabrication cost ($2–$5 for 5 boards at standard fabs). Route signals & power on F.Cu and keep B.Cu as an unbroken GND return plane.',
      tradeoffs: hasWirelessMcu
        ? 'Keep a copper-free keepout zone under the ESP32/Pico W PCB antenna and separate motor return currents from sensor GND.'
        : 'Ideal balance of simplicity, easy probe debugging, and fast 48-hour turnaround.',
    },
    {
      id: '4-layer-low-noise',
      title: '4-Layer Low-Noise Production (Sig / GND / PWR / Sig)',
      recommended: recommendFourLayer,
      layers: 4,
      copperWeightOz: 1,
      estimatedDimensionsMm: estCompact,
      connectors,
      traceWidthGuidance:
        'Dedicated In1.Cu solid GND plane + In2.Cu power plane; 0.2 mm signal traces with clean return paths and minimal EMI.',
      rationale: recommendFourLayer
        ? 'Recommended because this schematic combines a wireless MCU with switched loads or dense routing — dedicated inner GND/PWR planes dramatically reduce noise and motor reset glitches.'
        : 'Provides superior EMI performance, easier routing for dense I²C/SPI buses, and clean power distribution.',
      tradeoffs: 'Slightly higher fab cost (~$7–$15 for 5 boards) and ~1–2 extra fab days vs. 2-layer.',
    },
    {
      id: 'carrier-shield-through-hole',
      title: '2-Layer Through-Hole Carrier / Breakout Shield',
      recommended: false,
      layers: 2,
      copperWeightOz: 1,
      estimatedDimensionsMm: estComfort,
      connectors: [
        'Full-length 2.54 mm female socket strips (plug-in ESP32 / Arduino / OLED / BME280 modules directly)',
        ...(hasHighCurrentLoad ? ['5.08 mm screw terminals + TO-220 MOSFET heatsink clearance'] : []),
      ],
      traceWidthGuidance: traceGuidance,
      rationale:
        'Zero fine-pitch SMD soldering required — plug your existing off-the-shelf dev boards and sensor modules directly into female headers on a tidy custom baseboard.',
      tradeoffs: 'Larger board footprint and taller vertical profile compared to bare-IC SMD integration.',
    },
  ];

  return {
    summary: {
      componentCount: nonPower.length,
      netCount: netlist.nets.length,
      powerRails,
      hasWirelessMcu,
      hasHighCurrentLoad,
      hasI2cBus,
    },
    options,
  };
}

interface FootprintSpec {
  zone: BoardZoneKind;
  wMm: number;
  hMm: number;
  footprintHint: string;
  reason: string;
}

function classifyBoardComponent(sym: PlacedSymbolInfo): FootprintSpec {
  const hay = `${sym.libId} ${sym.value} ${sym.ref}`.toLowerCase();
  if (/esp32-s3|esp32|pico|rp2040/.test(hay)) {
    return {
      zone: 'mcu-rf',
      wMm: 26,
      hMm: 46,
      footprintHint: 'DevKit 2.54mm Headers',
      reason: 'Placed along top-right board edge so PCB Wi-Fi/BLE antenna clears copper pours.',
    };
  }
  if (/arduino|atmega|stm32/.test(hay)) {
    return {
      zone: 'mcu-rf',
      wMm: 42,
      hMm: 50,
      footprintHint: 'MCU Module / DIP',
      reason: 'Centered compute hub minimizing bus length to sensors and drivers.',
    };
  }
  if (/ssd1306|oled|lcd|display/.test(hay)) {
    return {
      zone: 'display-sensor',
      wMm: 27,
      hMm: 26,
      footprintHint: '0.96" OLED Module (4-pin)',
      reason: 'Front-facing top edge for clear user visibility and short I²C routing.',
    };
  }
  if (/bme280|hc-sr04|dht|sensor|mpu|ina219|ds18b20/.test(hay)) {
    return {
      zone: 'display-sensor',
      wMm: 14,
      hMm: 16,
      footprintHint: 'Breakout Header',
      reason: 'Positioned along board perimeter away from heat-generating regulators/drivers.',
    };
  }
  if (/l298|tb6612|relay|motor|pump|solenoid/.test(hay)) {
    return {
      zone: 'driver-load',
      wMm: 24,
      hMm: 22,
      footprintHint: 'Power Stage / Terminal',
      reason: 'Isolated on high-current bottom-right edge to keep motor noise off sensor GND.',
    };
  }
  if (/q_nmos|q_npn|mosfet|irlz|2n2222/.test(hay)) {
    return {
      zone: 'driver-load',
      wMm: 10,
      hMm: 7,
      footprintHint: 'TO-220 / SOT-23',
      reason: 'Grouped in power switching stage near load terminal with short gate return.',
    };
  }
  if (/tp4056|lm7805|ams1117|regulator|usb|conn_|barrel|jack|switch|sw_/.test(hay)) {
    return {
      zone: 'power-io',
      wMm: 16,
      hMm: 12,
      footprintHint: 'Edge Connector / Power',
      reason: 'Left board edge for external power, USB cable, or user switch access.',
    };
  }
  if (/led/.test(hay)) {
    return {
      zone: 'passive',
      wMm: 6,
      hMm: 6,
      footprintHint: '5mm THT / 0805 LED',
      reason: 'Visible indicator paired right next to its series current-limiting resistor.',
    };
  }
  if (/:c\b|:c_/.test(sym.libId.toLowerCase()) || /^c\d+/i.test(sym.ref)) {
    return {
      zone: 'passive',
      wMm: 7,
      hMm: 4,
      footprintHint: '0805 / Radial Cap',
      reason: 'Placed immediately adjacent to IC/rail power pins for low-inductance decoupling.',
    };
  }
  if (/:d\b|:d_/.test(sym.libId.toLowerCase()) || /^d\d+/i.test(sym.ref)) {
    return {
      zone: 'passive',
      wMm: 9,
      hMm: 4,
      footprintHint: 'DO-41 / SMA Diode',
      reason: 'Placed tight against inductive load/power input to clamp transient spikes.',
    };
  }
  return {
    zone: 'passive',
    wMm: 8,
    hMm: 3.8,
    footprintHint: '0805 / Axial 1/4W',
    reason: 'Placed directly beside its connected active pin to keep trace length minimal.',
  };
}

/**
 * Computes a real, netlist-grounded 2D PCB component placement preview (notes.md #40)
 * strictly from the open schematic's placed parts and real KiCad netlist.
 */
export function computeBoardPlacementLayout(
  symbols: PlacedSymbolInfo[],
  netlist: ParsedKicadNetlist,
): BoardPlacementLayout {
  const nonPower = symbols.filter((s) => !s.isPower);
  const advisor = generatePcbStackupOptions(symbols, netlist);
  const recommendedLayers: 2 | 4 = advisor.options.find((o) => o.recommended)?.layers ?? 2;

  if (nonPower.length === 0) {
    return {
      boardWidthMm: 60,
      boardHeightMm: 45,
      recommendedLayers: 2,
      components: [],
      ratsnest: [],
      keepouts: [],
      notes: ['Blank schematic — add components to preview live board placement.'],
    };
  }

  // Build component -> nets and component -> connected peer refs from real KiCad netlist
  const netsByRef = new Map<string, string[]>();
  const peersByRef = new Map<string, Set<string>>();
  for (const sym of nonPower) {
    netsByRef.set(sym.ref, []);
    peersByRef.set(sym.ref, new Set());
  }

  const ratsnest: BoardRatsnestLine[] = [];
  const seenEdges = new Set<string>();

  for (const net of netlist.nets) {
    const cleanNetName = net.name.replace(/^\/+/, '') || net.name;
    const isPower = /^(\+?3V3|\+?5V|\+?9V|\+?12V|\+?24V|GND|VCC|VDD|VBUS|VIN)$/i.test(cleanNetName);
    const refsInNet = Array.from(
      new Set(net.nodes.map((n) => n.ref).filter((r) => netsByRef.has(r))),
    );
    for (const r of refsInNet) {
      netsByRef.get(r)!.push(cleanNetName);
    }
    for (let i = 0; i < refsInNet.length; i++) {
      for (let j = i + 1; j < refsInNet.length; j++) {
        const a = refsInNet[i]!;
        const b = refsInNet[j]!;
        peersByRef.get(a)!.add(b);
        peersByRef.get(b)!.add(a);
        // Emit signal ratsnest lines + direct 2-node power decoupling links
        if (!isPower || refsInNet.length <= 3) {
          const edgeKey = `${a < b ? `${a}|${b}` : `${b}|${a}`}:${cleanNetName}`;
          if (!seenEdges.has(edgeKey)) {
            seenEdges.add(edgeKey);
            ratsnest.push({ netName: cleanNetName, fromRef: a, toRef: b, isPower });
          }
        }
      }
    }
  }

  const classified = nonPower.map((sym) => ({
    sym,
    spec: classifyBoardComponent(sym),
  }));

  const mcus = classified.filter((c) => c.spec.zone === 'mcu-rf');
  const powerIo = classified.filter((c) => c.spec.zone === 'power-io');
  const displays = classified.filter((c) => c.spec.zone === 'display-sensor');
  const drivers = classified.filter((c) => c.spec.zone === 'driver-load');
  const passives = classified.filter((c) => c.spec.zone === 'passive');

  const boardWidthMm = Math.max(
    75,
    Math.min(130, 56 + (mcus.length > 0 ? 22 : 0) + (displays.length > 0 ? 18 : 0) + Math.max(0, nonPower.length - 5) * 3),
  );
  const boardHeightMm = Math.max(
    55,
    Math.min(95, 48 + (mcus.length > 0 ? 14 : 0) + (drivers.length > 0 ? 12 : 0)),
  );

  const placed: BoardComponentPlacement[] = [];
  const placedMap = new Map<string, BoardComponentPlacement>();
  const keepouts: BoardKeepoutZone[] = [];

  const overlapsAny = (x: number, y: number, w: number, h: number, pad = 2.5): boolean => {
    for (const p of placed) {
      if (
        x - pad < p.xMm + p.wMm &&
        x + w + pad > p.xMm &&
        y - pad < p.yMm + p.hMm &&
        y + h + pad > p.yMm
      ) {
        return true;
      }
    }
    return false;
  };

  const commitPlace = (
    item: { sym: PlacedSymbolInfo; spec: FootprintSpec },
    xMm: number,
    yMm: number,
  ) => {
    const clampedX = Number(Math.max(4, Math.min(boardWidthMm - item.spec.wMm - 4, xMm)).toFixed(1));
    const clampedY = Number(Math.max(4, Math.min(boardHeightMm - item.spec.hMm - 4, yMm)).toFixed(1));
    const comp: BoardComponentPlacement = {
      ref: item.sym.ref,
      value: item.sym.value,
      libId: item.sym.libId,
      zone: item.spec.zone,
      footprintHint: item.spec.footprintHint,
      xMm: clampedX,
      yMm: clampedY,
      wMm: item.spec.wMm,
      hMm: item.spec.hMm,
      nets: netsByRef.get(item.sym.ref) ?? [],
      placementReason: item.spec.reason,
    };
    placed.push(comp);
    placedMap.set(comp.ref, comp);
    return comp;
  };

  // 1. Place MCU / RF module(s) cleanly on upper-center/right with RF keepout
  let mcuCursorX = Math.max(24, Math.round(boardWidthMm * 0.38));
  for (const item of mcus) {
    const p = commitPlace(item, mcuCursorX, 6);
    mcuCursorX += item.spec.wMm + 8;
    if (/esp32|pico-w|wifi|ble/i.test(`${item.sym.libId} ${item.sym.value}`)) {
      keepouts.push({
        label: `${item.sym.ref} RF Antenna Keepout`,
        xMm: p.xMm,
        yMm: Math.max(1, p.yMm - 4),
        wMm: p.wMm,
        hMm: 9,
      });
    }
  }

  // 2. Place Power / USB / Connectors on left edge
  let leftCursorY = 7;
  for (const item of powerIo) {
    commitPlace(item, 5, leftCursorY);
    leftCursorY += item.spec.hMm + 5;
  }

  // 3. Place Displays & Sensors on right/top accessible edge
  let rightCursorY = 7;
  for (const item of displays) {
    const x = boardWidthMm - item.spec.wMm - 5;
    commitPlace(item, x, rightCursorY);
    rightCursorY += item.spec.hMm + 5;
  }

  // 4. Place Drivers / Motors / MOSFETs on bottom-right high-current zone
  let drvCursorX = boardWidthMm - 6;
  for (const item of drivers) {
    drvCursorX -= item.spec.wMm;
    commitPlace(item, drvCursorX, boardHeightMm - item.spec.hMm - 5);
    drvCursorX -= 5;
  }

  // 5. Place Passives directly near their primary connected component without overlap!
  let fallbackX = 7;
  let fallbackY = Math.max(leftCursorY + 2, boardHeightMm - 18);
  for (const item of passives) {
    const peers = Array.from(peersByRef.get(item.sym.ref) ?? [])
      .map((r) => placedMap.get(r))
      .filter((p): p is BoardComponentPlacement => Boolean(p));

    let chosenX = fallbackX;
    let chosenY = fallbackY;
    let foundNear = false;

    if (peers.length > 0) {
      const anchor = peers[0]!;
      const candidates: Array<[number, number]> = [
        [anchor.xMm - item.spec.wMm - 3.5, anchor.yMm + 2],
        [anchor.xMm + anchor.wMm + 3.5, anchor.yMm + 2],
        [anchor.xMm, anchor.yMm + anchor.hMm + 3.5],
        [anchor.xMm - item.spec.wMm - 3.5, anchor.yMm + anchor.hMm - item.spec.hMm],
        [anchor.xMm + anchor.wMm + 3.5, anchor.yMm + anchor.hMm - item.spec.hMm],
        [anchor.xMm + anchor.wMm / 2 - item.spec.wMm / 2, anchor.yMm + anchor.hMm + 4],
      ];
      for (const [cx, cy] of candidates) {
        if (
          cx >= 4 &&
          cy >= 4 &&
          cx + item.spec.wMm <= boardWidthMm - 4 &&
          cy + item.spec.hMm <= boardHeightMm - 4 &&
          !overlapsAny(cx, cy, item.spec.wMm, item.spec.hMm, 3.5)
        ) {
          chosenX = cx;
          chosenY = cy;
          foundNear = true;
          break;
        }
      }
    }

    if (!foundNear) {
      // Scan clean grid slot inside board bounds with silkscreen clearance
      outer: for (let gy = 8; gy <= boardHeightMm - item.spec.hMm - 5; gy += 9) {
        for (let gx = 6; gx <= boardWidthMm - item.spec.wMm - 5; gx += 12) {
          if (!overlapsAny(gx, gy, item.spec.wMm, item.spec.hMm, 3.5)) {
            chosenX = gx;
            chosenY = gy;
            break outer;
          }
        }
      }
      fallbackX += item.spec.wMm + 4;
      if (fallbackX > boardWidthMm - 18) {
        fallbackX = 7;
        fallbackY = Math.max(8, fallbackY - 8);
      }
    }

    commitPlace(item, chosenX, chosenY);
  }

  const notes: string[] = [
    `Live layout preview: ${placed.length} real components across ${boardWidthMm} × ${boardHeightMm} mm (${recommendedLayers}-layer recommended).`,
  ];
  if (keepouts.length > 0) {
    notes.push('Keep copper pours out of the hatched RF Antenna Keepout zone for maximum wireless range.');
  }
  if (advisor.summary.hasHighCurrentLoad) {
    notes.push('Power switching/load parts are grouped in the lower-right high-current zone away from sensors.');
  }

  return {
    boardWidthMm,
    boardHeightMm,
    recommendedLayers,
    components: placed,
    ratsnest,
    keepouts,
    notes,
  };
}
