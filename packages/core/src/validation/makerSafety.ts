import { MAKER_SYMBOL_META } from '../symbols/makerCatalogMeta.js';
import type { NetlistComponent, NetlistNet, NetlistNode, ParsedKicadNetlist } from './netlistParser.js';

export interface PromptSafetyResult {
  allowed: boolean;
  detectedHazard?: string;
  reason?: string;
  safeAlternative?: string;
}

export interface MakerSafetyFinding {
  id: string;
  code:
    | 'SAFETY_MAINS_OR_HV'
    | 'MAKER_LOGIC_LEVEL_MISMATCH'
    | 'MAKER_DIRECT_GPIO_INDUCTIVE'
    | 'MAKER_MISSING_FLYBACK_DIODE'
    | 'MAKER_LED_NO_RESISTOR'
    | 'MAKER_MISSING_COMMON_GROUND'
    | 'MAKER_LIPO_NO_PROTECTION'
    | 'MAKER_MISSING_DECOUPLING'
    | 'MAKER_AUDIO_AMP_FAULT'
    | 'MAKER_WEAK_RAIL_OVERLOAD';
  severity: 'error' | 'warning';
  message: string;
  details: string;
  targetRefs: string[];
  targetNets: string[];
  suggestedFix: string;
}

const MAINS_PROMPT_PATTERNS: Array<{ re: RegExp; hazard: string }> = [
  { re: /\b(110|115|120|220|230|240)\s*v(\s*ac|\s*rms)?\b/i, hazard: 'AC mains voltage (110V–240V)' },
  { re: /\b(ac\s+mains|mains\s+(power|voltage|lamp|outlet|socket|dimmer|relay)|wall\s+outlet|line\s+voltage)\b/i, hazard: 'AC mains / wall outlet circuitry' },
  { re: /\btriac\s+(ac|mains|lamp|dimmer)\b/i, hazard: 'AC mains TRIAC dimmer' },
];

/**
 * Deterministic prompt pre-check declining AC mains or >50V designs before invoking AI synthesis.
 * Uses an exact numeric voltage parser so 50.1V–59.9V, decimals, and kV are never missed.
 */
export function checkPromptSafety(prompt: string): PromptSafetyResult {
  for (const { re, hazard } of MAINS_PROMPT_PATTERNS) {
    const match = re.exec(prompt);
    if (match) {
      return {
        allowed: false,
        detectedHazard: hazard,
        reason: `LabWare declines mains-voltage and >50V circuits (${match[0].trim()}) for maker safety.`,
        safeAlternative:
          'Use a certified off-the-shelf smart plug or a low-voltage (5V–24V DC) isolated power supply and load instead.',
      };
    }
  }

  // Exact numeric voltage envelope check (> 50 V, including decimals & kV, ignoring mV / Hz / ohm)
  const voltageRe = /(?:^|[^a-zA-Z0-9._])(\d+(?:\.\d+)?)\s*(k|m)?\s*v(?:\s*(?:dc|ac|rms|pp|p-p))?(?![a-zA-Z0-9_])/gi;
  let vm: RegExpExecArray | null;
  while ((vm = voltageRe.exec(prompt)) !== null) {
    const rawNum = Number.parseFloat(vm[1] ?? '');
    if (!Number.isFinite(rawNum)) continue;
    const prefix = (vm[2] ?? '').toLowerCase();
    const volts = prefix === 'k' ? rawNum * 1000 : prefix === 'm' ? rawNum / 1000 : rawNum;
    if (volts > 50) {
      const matchedLabel = `${vm[1]}${vm[2] ?? ''}V`;
      return {
        allowed: false,
        detectedHazard: `High voltage (${matchedLabel}) above 50V maker safety limit`,
        reason: `LabWare declines mains-voltage and >50V circuits (${matchedLabel}) for maker safety.`,
        safeAlternative:
          'Use a certified off-the-shelf smart plug or a low-voltage (5V–24V DC) isolated power supply and load instead.',
      };
    }
  }

  return { allowed: true };
}

function isGroundNetName(name: string): boolean {
  return /^(gnd|agnd|dgnd|pgnd|vss|0v|com|\/gnd|gnd_.*|earth)$/i.test(name.trim());
}

function isPowerRailNetName(name: string): boolean {
  const n = name.trim();
  if (isGroundNetName(n)) return false;
  return /^(\+?\d+(\.\d+)?v(\d+)?|vcc|vdd|vin|vbus|vsys|vbat|vm|5v|3v3|3\.3v|12v|9v|24v|\/\+?\d+v.*|\/vcc|\/vdd|\/vin)$/i.test(
    n,
  );
}

function isResistor(c: NetlistComponent): boolean {
  return (
    c.ref.startsWith('R') ||
    c.libId === 'Device:R' ||
    c.libId === 'Device:R_US' ||
    c.libId === 'Device:R_Small' ||
    /^R(_|$)/i.test(c.part)
  );
}

function isLed(c: NetlistComponent): boolean {
  return (
    c.libId === 'Device:LED' ||
    /^LED(_|$)/i.test(c.part) ||
    /\bled\b/i.test(c.part) ||
    (c.ref.startsWith('D') && /\bled\b/i.test(c.value))
  );
}

function isDiode(c: NetlistComponent): boolean {
  if (isLed(c)) return false;
  return (
    c.lib === 'Diode' ||
    /^D(_|$)/i.test(c.part) ||
    /^1N\d/i.test(c.value) ||
    /^1N\d/i.test(c.part) ||
    /\bschottky|flyback|diode\b/i.test(`${c.part} ${c.description}`)
  );
}

function isTransistorOrDriver(c: NetlistComponent): boolean {
  const meta = MAKER_SYMBOL_META[c.libId];
  if (meta?.isInductiveOrMotorDriver) return true;
  return (
    c.ref.startsWith('Q') ||
    c.lib.startsWith('Transistor_') ||
    /^Q_/i.test(c.part) ||
    /mosfet|bjt|uln2003|l298|tb6612|drv88|irlz|2n2222|bc547|tip120/i.test(
      `${c.part} ${c.value} ${c.description}`,
    )
  );
}

function isLevelShifter(c: NetlistComponent): boolean {
  return /level.?shift|bss138|txs010|txb010|74lvc|74ahct/i.test(
    `${c.libId} ${c.part} ${c.value} ${c.description}`,
  );
}

function isBareInductiveLoad(c: NetlistComponent): boolean {
  const meta = MAKER_SYMBOL_META[c.libId];
  // Opto-isolated relay modules and motor drivers have built-in drivers & flyback diodes
  if (meta?.isInductiveOrMotorDriver) return false;
  if (c.lib.startsWith('Relay') || c.lib.startsWith('Motor')) return true;
  if (/relay|motor|solenoid|pump/i.test(`${c.part} ${c.value} ${c.description}`)) {
    // Exclude driver modules
    if (/module|driver|opto|l298|tb6612/i.test(`${c.part} ${c.value} ${c.description}`)) {
      return false;
    }
    return true;
  }
  return false;
}

function is3v3OnlyMcu(c: NetlistComponent): boolean {
  const meta = MAKER_SYMBOL_META[c.libId];
  if (meta && meta.category === 'board' && meta.logicVoltageV <= 3.3) return true;
  return /esp32|rp2040|pico|esp8266/i.test(`${c.libId} ${c.part} ${c.value}`);
}

function is3v3OnlyPeripheral(c: NetlistComponent): boolean {
  const meta = MAKER_SYMBOL_META[c.libId];
  if (meta && meta.category !== 'board' && meta.logicVoltageV <= 3.3) return true;
  return /\b(si473[0-5]|si470[23]|tea5767|rda5807|bk1088|nrf24|bme280|bmp280|ssd1306|mpu6050|sx127[68]|vl53l0x)\b/i.test(
    `${c.libId} ${c.part} ${c.value} ${c.description}`,
  );
}

function isCapacitor(c: NetlistComponent): boolean {
  return (
    c.ref.startsWith('C') ||
    c.libId === 'Device:C' ||
    c.libId === 'Device:C_Polarized' ||
    c.libId === 'Device:C_Small' ||
    /^C(_|$)/i.test(c.part)
  );
}

function isAudioAmp(c: NetlistComponent): boolean {
  return (
    c.lib === 'Amplifier_Audio' ||
    /\b(pam8403|lm386|tda2822|max98357|tpa3116|lm4871|pam8302)\b/i.test(
      `${c.libId} ${c.part} ${c.value} ${c.description}`,
    )
  );
}

function isBtlClassDAmp(c: NetlistComponent): boolean {
  return /\b(pam8403|max98357|tpa3116|pam8302|tpa2005)\b/i.test(
    `${c.libId} ${c.part} ${c.value} ${c.description}`,
  );
}

function isWeak3v3ArduinoBoard(c: NetlistComponent): boolean {
  return /arduino.*(uno|nano|mega|pro.?mini)/i.test(`${c.libId} ${c.part} ${c.value}`);
}

function isHighCurrentStage(c: NetlistComponent): boolean {
  return (
    isAudioAmp(c) ||
    isBareInductiveLoad(c) ||
    /esp32|esp8266|l298|tb6612|servo|speaker/i.test(`${c.libId} ${c.part} ${c.value}`)
  );
}

function is5vLogicSource(c: NetlistComponent, node: NetlistNode): boolean {
  const meta = MAKER_SYMBOL_META[c.libId];
  if (meta) {
    if (meta.fiveVoltOutputPins?.some((p) => p === node.pin || p.toUpperCase() === node.pinfunction.toUpperCase())) {
      return true;
    }
    if (meta.category === 'board' && meta.logicVoltageV >= 5) {
      return !isGroundPinName(node.pinfunction) && !isPowerPinName(node.pinfunction);
    }
  }
  if (/arduino.*(uno|nano|mega)|atmega328/i.test(`${c.libId} ${c.part} ${c.value}`)) {
    return !isGroundPinName(node.pinfunction) && !isPowerPinName(node.pinfunction);
  }
  if (/hc-?sr04/i.test(`${c.libId} ${c.part} ${c.value}`) && /echo|^3$/i.test(`${node.pinfunction} ${node.pin}`)) {
    return true;
  }
  return false;
}

function isGroundPinName(name: string): boolean {
  return /^(gnd|agnd|dgnd|pgnd|g|vss|gnd_.*)$/i.test(name.trim());
}

function isPowerPinName(name: string): boolean {
  return /^(vcc|vdd|vin|vbus|vsys|3v3|3v3_out|5v|12v|vm|vm_12v|hv|lv|vbat|in\+|out\+|b\+|ioref|aref|adc_vref)$/i.test(
    name.trim(),
  );
}

function isMcuGpioPin(c: NetlistComponent, node: NetlistNode): boolean {
  if (!is3v3OnlyMcu(c) && !/arduino|atmega|mcu|stm32|esp32|pico/i.test(`${c.libId} ${c.part} ${c.value}`)) {
    return false;
  }
  if (isGroundPinName(node.pinfunction) || isPowerPinName(node.pinfunction)) return false;
  if (/^(en|rst|reset|run|3v3_en)$/i.test(node.pinfunction)) return false;
  return node.pintype === 'bidirectional' || node.pintype === 'output' || /^(gpio|gp|d\d|a\d|io)/i.test(node.pinfunction);
}

function isLipoBattery(c: NetlistComponent): boolean {
  return (
    (/battery/i.test(`${c.libId} ${c.part}`) && /lipo|li-?ion|lithium|18650|3\.7\s*v/i.test(`${c.value} ${c.description}`)) ||
    /\b(lipo|li-?ion|18650)\b/i.test(c.value)
  );
}

function hasLipoProtection(components: NetlistComponent[]): boolean {
  return components.some((c) => {
    const meta = MAKER_SYMBOL_META[c.libId];
    if (meta?.hasLipoProtection) return true;
    return /tp4056|dw01|bq24|mcp73831|lipo.?charg|battery.?prot/i.test(
      `${c.libId} ${c.part} ${c.value} ${c.description}`,
    );
  });
}

function extractVoltageFromLabel(text: string): number | null {
  const m = /(?:^|[^a-zA-Z0-9])(\d+(?:\.\d+)?)\s*v(?:ac|dc|rms)?(?:$|[^a-zA-Z0-9])/i.exec(text);
  if (!m) return null;
  const v = Number.parseFloat(m[1]!);
  return Number.isFinite(v) ? v : null;
}

/**
 * Deterministic Maker Safety rule pack operating directly on KiCad's authoritative parsed netlist.
 */
export function runMakerSafetyChecks(netlist: ParsedKicadNetlist): MakerSafetyFinding[] {
  const findings: MakerSafetyFinding[] = [];
  const compByRef = new Map(netlist.components.map((c) => [c.ref, c]));
  const netsByCompRef = new Map<string, Array<{ net: NetlistNet; node: NetlistNode }>>();

  for (const net of netlist.nets) {
    for (const node of net.nodes) {
      const list = netsByCompRef.get(node.ref) ?? [];
      list.push({ net, node });
      netsByCompRef.set(node.ref, list);
    }
  }

  let seq = 1;
  const nextId = (code: string) => `maker-${code.toLowerCase()}-${seq++}`;

  // Rule 1: Mains / High-Voltage (>50V) check on net names and component values
  for (const net of netlist.nets) {
    const v = extractVoltageFromLabel(net.name);
    const isMainsName =
      /(?:^|[^a-zA-Z0-9])(mains|ac_l|ac_n|ac_line|line_ac|neutral_ac|230v|240v|220v|120v|110v)(?:$|[^a-zA-Z0-9])/i.test(
        net.name,
      );
    if (isMainsName || (v !== null && v > 50)) {
      findings.push({
        id: nextId('SAFETY_MAINS_OR_HV'),
        code: 'SAFETY_MAINS_OR_HV',
        severity: 'error',
        message: `High-voltage or AC mains net "${net.name}" exceeds LabWare's 50V safety limit.`,
        details: `Net "${net.name}" touches ${net.nodes.map((n) => `${n.ref}.${n.pin}`).join(', ')}. LabWare only supports safe low-voltage DC designs (≤50V).`,
        targetRefs: Array.from(new Set(net.nodes.map((n) => n.ref))),
        targetNets: [net.name],
        suggestedFix: 'Remove mains/high-voltage rails and use an isolated ≤24V DC supply.',
      });
    }
  }

  // Rule 2 & 8: Universal 3.3V vs 5V Logic-Level Mismatch (5V sources -> 3.3V MCU OR 3.3V-only peripheral/radio/sensor!)
  for (const net of netlist.nets) {
    if (isGroundNetName(net.name) || isPowerRailNetName(net.name)) continue;

    const fiveVoltDrivers: NetlistNode[] = [];
    const threeV3Targets: NetlistNode[] = [];
    let hasProtection = false;

    for (const node of net.nodes) {
      const comp = compByRef.get(node.ref);
      if (!comp) continue;
      if (isLevelShifter(comp) || isResistor(comp)) {
        hasProtection = true;
      }
      if (is5vLogicSource(comp, node)) {
        fiveVoltDrivers.push(node);
      }
      if (is3v3OnlyMcu(comp) && isMcuGpioPin(comp, node)) {
        threeV3Targets.push(node);
      } else if (
        is3v3OnlyPeripheral(comp) &&
        !isGroundPinName(node.pinfunction) &&
        !isPowerPinName(node.pinfunction)
      ) {
        threeV3Targets.push(node);
      }
    }

    if (fiveVoltDrivers.length > 0 && threeV3Targets.length > 0 && !hasProtection) {
      const refs = Array.from(
        new Set([...fiveVoltDrivers, ...threeV3Targets].map((n) => n.ref)),
      );
      findings.push({
        id: nextId('MAKER_LOGIC_LEVEL_MISMATCH'),
        code: 'MAKER_LOGIC_LEVEL_MISMATCH',
        severity: 'error',
        message: `5V signal (${fiveVoltDrivers.map((n) => `${n.ref}.${n.pinfunction || n.pin}`).join(', ')}) wired directly to 3.3V-only device pin (${threeV3Targets.map((n) => `${n.ref}.${n.pinfunction || n.pin}`).join(', ')}).`,
        details: `3.3V MCUs and peripherals (ESP32, Pico, Si47xx/TEA5767 radios, BME280, SSD1306, NRF24) are not 5V-tolerant; driving them directly from 5V logic can damage the IC or corrupt I²C/SPI buses.`,
        targetRefs: refs,
        targetNets: [net.name],
        suggestedFix:
          'Switch to a native 3.3V MCU (ESP32 / Pico) OR insert a BSS138 bidirectional level shifter (LabWare_Maker:BSS138-I2C-LevelShifter) or resistor divider between the 5V and 3.3V pins.',
      });
    }
  }

  // Rule 3 & 4: Direct GPIO Drive of Bare Inductive Loads & Missing Flyback Diode
  for (const comp of netlist.components) {
    if (!isBareInductiveLoad(comp)) continue;
    const attached = netsByCompRef.get(comp.ref) ?? [];
    const attachedNets = attached.map((a) => a.net);

    // Check Rule 3: Direct MCU GPIO connection to bare inductive load
    for (const { net } of attached) {
      if (isGroundNetName(net.name) || isPowerRailNetName(net.name)) continue;
      const mcuPins = net.nodes.filter((n) => {
        const other = compByRef.get(n.ref);
        return other && other.ref !== comp.ref && isMcuGpioPin(other, n);
      });
      const hasDriver = net.nodes.some((n) => {
        const other = compByRef.get(n.ref);
        return other && isTransistorOrDriver(other);
      });

      if (mcuPins.length > 0 && !hasDriver) {
        findings.push({
          id: nextId('MAKER_DIRECT_GPIO_INDUCTIVE'),
          code: 'MAKER_DIRECT_GPIO_INDUCTIVE',
          severity: 'error',
          message: `Inductive load ${comp.ref} (${comp.value || comp.part}) is driven directly from MCU GPIO (${mcuPins.map((n) => `${n.ref}.${n.pinfunction || n.pin}`).join(', ')}).`,
          details: `Microcontroller GPIO pins cannot safely source coil/motor current and will be destroyed by inductive back-EMF spikes.`,
          targetRefs: [comp.ref, ...mcuPins.map((n) => n.ref)],
          targetNets: [net.name],
          suggestedFix:
            'Drive the load through a logic-level N-MOSFET (e.g., IRLZ44N) or dedicated motor/relay driver module with a flyback diode across the coil.',
        });
      }
    }

    // Check Rule 4: Missing flyback diode across bare inductive load
    const hasFlybackDiode = attachedNets.some((net) =>
      net.nodes.some((n) => {
        const other = compByRef.get(n.ref);
        return other && isDiode(other);
      }),
    );
    if (attachedNets.length >= 2 && !hasFlybackDiode) {
      findings.push({
        id: nextId('MAKER_MISSING_FLYBACK_DIODE'),
        code: 'MAKER_MISSING_FLYBACK_DIODE',
        severity: 'error',
        message: `Inductive load ${comp.ref} (${comp.value || comp.part}) has no flyback (freewheeling) diode.`,
        details: `Switching off an inductive coil or DC motor generates a high-voltage reverse spike that can destroy the switching transistor or microcontroller.`,
        targetRefs: [comp.ref],
        targetNets: attachedNets.map((n) => n.name),
        suggestedFix:
          'Add a reverse-biased flyback diode (e.g., 1N4007 or 1N5819 Schottky) across the inductive load terminals (cathode to positive supply, anode to switched side).',
      });
    }
  }

  // Rule 5: LED connected without a series current-limiting resistor
  for (const comp of netlist.components) {
    if (!isLed(comp)) continue;
    const attached = netsByCompRef.get(comp.ref) ?? [];
    if (attached.length < 2) continue;

    const hasSeriesResistor = attached.some(({ net }) =>
      net.nodes.some((n) => {
        const other = compByRef.get(n.ref);
        return other && isResistor(other);
      }),
    );

    const directRailOrGpioCount = attached.filter(({ net }) => {
      if (isGroundNetName(net.name) || isPowerRailNetName(net.name)) return true;
      return net.nodes.some((n) => {
        const other = compByRef.get(n.ref);
        return other && other.ref !== comp.ref && isMcuGpioPin(other, n);
      });
    }).length;

    if (!hasSeriesResistor && directRailOrGpioCount >= 2) {
      findings.push({
        id: nextId('MAKER_LED_NO_RESISTOR'),
        code: 'MAKER_LED_NO_RESISTOR',
        severity: 'error',
        message: `LED ${comp.ref} (${comp.value}) has no series current-limiting resistor.`,
        details: `Both pins of ${comp.ref} connect directly to power/ground or MCU GPIO nets (${attached.map((a) => a.net.name).join(', ')}). Without a resistor, excessive current will burn out the LED or GPIO pin.`,
        targetRefs: [comp.ref],
        targetNets: attached.map((a) => a.net.name),
        suggestedFix:
          'Insert a series resistor (typically 220Ω–470Ω for 3.3V–5V circuits) in series with the LED.',
      });
    }
  }

  // Rule 6: Missing Common Ground across multiple active boards/modules
  const activeComponentsWithGnd: Array<{ ref: string; gndNetNames: string[] }> = [];
  for (const comp of netlist.components) {
    const isBoardOrModule =
      Boolean(MAKER_SYMBOL_META[comp.libId]) ||
      comp.ref.startsWith('U') ||
      comp.ref.startsWith('DISP') ||
      comp.ref.startsWith('M');
    if (!isBoardOrModule) continue;

    const attached = netsByCompRef.get(comp.ref) ?? [];
    const gndConnections = attached.filter(
      ({ node, net }) => isGroundPinName(node.pinfunction) || isGroundNetName(net.name),
    );
    if (gndConnections.length > 0) {
      activeComponentsWithGnd.push({
        ref: comp.ref,
        gndNetNames: Array.from(new Set(gndConnections.map((g) => g.net.name))),
      });
    }
  }

  if (activeComponentsWithGnd.length >= 2) {
    // Check if there is at least one shared ground net across all active modules
    const commonCandidates = activeComponentsWithGnd[0]!.gndNetNames;
    const hasSharedGround = commonCandidates.some((gName) =>
      activeComponentsWithGnd.every((c) => c.gndNetNames.includes(gName)),
    );
    if (!hasSharedGround) {
      findings.push({
        id: nextId('MAKER_MISSING_COMMON_GROUND'),
        code: 'MAKER_MISSING_COMMON_GROUND',
        severity: 'error',
        message: `Active modules/boards do not share a common ground (${activeComponentsWithGnd.map((c) => `${c.ref}: ${c.gndNetNames.join('/')}`).join('; ')}).`,
        details: `Signals between boards, sensors, and power stages require a shared GND reference to work reliably and avoid floating-potential damage.`,
        targetRefs: activeComponentsWithGnd.map((c) => c.ref),
        targetNets: Array.from(new Set(activeComponentsWithGnd.flatMap((c) => c.gndNetNames))),
        suggestedFix: 'Connect all module GND pins together using KiCad power:GND symbols.',
      });
    }
  }

  // Rule 7: Lithium / LiPo battery without protection / charger IC
  const lipoParts = netlist.components.filter(isLipoBattery);
  if (lipoParts.length > 0 && !hasLipoProtection(netlist.components)) {
    findings.push({
      id: nextId('MAKER_LIPO_NO_PROTECTION'),
      code: 'MAKER_LIPO_NO_PROTECTION',
      severity: 'error',
      message: `Lithium/LiPo battery (${lipoParts.map((p) => p.ref).join(', ')}) has no charging or over-discharge protection circuit.`,
      details: `Unprotected LiPo cells can overheat, swell, or catch fire if over-discharged, shorted, or improperly charged.`,
      targetRefs: lipoParts.map((p) => p.ref),
      targetNets: [],
      suggestedFix:
        'Add a protected charger module such as LabWare_Maker:TP4056-LiPo-Charger (with DW01A protection) and power the load from OUT+/OUT-.',
    });
  }

  // Rule 9: Active IC power rail missing local decoupling capacitor (warning — non-blocking on simple dividers)
  const decouplingRails = new Set<string>();
  for (const comp of netlist.components) {
    if (!isCapacitor(comp)) continue;
    const attached = netsByCompRef.get(comp.ref) ?? [];
    const touchesGnd = attached.some((a) => isGroundNetName(a.net.name));
    if (!touchesGnd) continue;
    for (const a of attached) {
      if (isPowerRailNetName(a.net.name)) {
        decouplingRails.add(a.net.name.toUpperCase());
      }
    }
  }
  const activeIcsMissingDecoupling: Array<{ ref: string; rail: string }> = [];
  for (const comp of netlist.components) {
    if (!comp.ref.startsWith('U')) continue;
    const attached = netsByCompRef.get(comp.ref) ?? [];
    const powerRails = attached
      .filter((a) => isPowerRailNetName(a.net.name))
      .map((a) => a.net.name);
    if (powerRails.length === 0) continue;
    const hasAnyDecoupledRail = powerRails.some((r) => decouplingRails.has(r.toUpperCase()));
    if (!hasAnyDecoupledRail) {
      activeIcsMissingDecoupling.push({ ref: comp.ref, rail: powerRails[0]! });
    }
  }
  if (activeIcsMissingDecoupling.length > 0) {
    const rails = Array.from(new Set(activeIcsMissingDecoupling.map((x) => x.rail)));
    findings.push({
      id: nextId('MAKER_MISSING_DECOUPLING'),
      code: 'MAKER_MISSING_DECOUPLING',
      severity: 'warning',
      message: `Active IC(s) ${activeIcsMissingDecoupling.map((x) => x.ref).join(', ')} have no 100nF decoupling capacitor on power rail ${rails.join(', ')}.`,
      details: `Every active IC/module needs a local 100nF ceramic capacitor between its supply rail and GND to suppress switching transients and ensure stable operation.`,
      targetRefs: activeIcsMissingDecoupling.map((x) => x.ref),
      targetNets: rails,
      suggestedFix: `Add a 100nF capacitor (Device:C) between ${rails[0]} and GND close to ${activeIcsMissingDecoupling[0]!.ref}.`,
    });
  }

  // Rule 10: Audio Amplifier Sanity (BTL OUT- shorted to GND = error; missing AC input coupling cap = warning)
  for (const comp of netlist.components) {
    if (!isAudioAmp(comp)) continue;
    const attached = netsByCompRef.get(comp.ref) ?? [];

    if (isBtlClassDAmp(comp)) {
      for (const { net, node } of attached) {
        const pinUpper = node.pinfunction.toUpperCase();
        if (/(OUT[LR]?[-_]?N|OUT[LR]?-|VOUT-)/i.test(pinUpper) && isGroundNetName(net.name)) {
          findings.push({
            id: nextId('MAKER_AUDIO_AMP_FAULT'),
            code: 'MAKER_AUDIO_AMP_FAULT',
            severity: 'error',
            message: `Bridge-Tied Load (BTL) Class-D amplifier ${comp.ref} (${comp.value}) output ${node.pinfunction} is shorted directly to GND.`,
            details: `BTL outputs (like PAM8403 OUTL-/OUTR-) are actively driven differential terminals and MUST NEVER be connected to GND — doing so shorts the output stage and can destroy the IC.`,
            targetRefs: [comp.ref],
            targetNets: [net.name],
            suggestedFix: `Connect ${comp.ref} ${node.pinfunction} exclusively to the negative terminal of its dedicated speaker (never to GND).`,
          });
        }
      }
    }

    // Check audio input pins (INL / INR / IN+ / IN) for series AC coupling capacitor
    const audioInputEntries = attached.filter(({ node }) =>
      /^(INL|INR|IN_L|IN_R|AUDIO_IN|LIN|RIN)$/i.test(node.pinfunction.trim()),
    );
    if (audioInputEntries.length > 0) {
      const anyHasCap = audioInputEntries.some(({ net }) =>
        net.nodes.some((n) => {
          const peer = compByRef.get(n.ref);
          return peer && isCapacitor(peer);
        }),
      );
      if (!anyHasCap) {
        findings.push({
          id: nextId('MAKER_AUDIO_AMP_FAULT'),
          code: 'MAKER_AUDIO_AMP_FAULT',
          severity: 'warning',
          message: `Audio amplifier ${comp.ref} (${comp.value}) audio inputs lack series AC-coupling capacitors.`,
          details: `Directly DC-coupling a radio/DAC output into ${comp.ref} can upset its internal mid-rail bias and cause clipping or heavy distortion.`,
          targetRefs: [comp.ref],
          targetNets: audioInputEntries.map((e) => e.net.name),
          suggestedFix: `Insert 0.47uF–1uF AC-coupling capacitors (Device:C) in series with ${comp.ref} audio inputs (INL/INR) and a 1uF VREF bypass cap to GND.`,
        });
      }
    }
  }

  // Rule 11: Weak Onboard 3.3V Rail Overload (e.g., Arduino Uno/Nano 50mA 3V3 powering audio amp / Wi-Fi / motor)
  const weak3v3Boards = netlist.components.filter(isWeak3v3ArduinoBoard);
  if (weak3v3Boards.length > 0) {
    for (const net of netlist.nets) {
      const touchesWeak3v3 = net.nodes.some((n) => {
        const comp = compByRef.get(n.ref);
        return (
          comp &&
          isWeak3v3ArduinoBoard(comp) &&
          /^3v3|3\.3v$/i.test(n.pinfunction.trim())
        );
      });
      if (!touchesWeak3v3) continue;

      const heavyLoads = net.nodes
        .map((n) => compByRef.get(n.ref))
        .filter((c): c is NetlistComponent => Boolean(c && !isWeak3v3ArduinoBoard(c) && isHighCurrentStage(c)));

      if (heavyLoads.length > 0) {
        const uniqueRefs = Array.from(new Set(heavyLoads.map((c) => c.ref)));
        findings.push({
          id: nextId('MAKER_WEAK_RAIL_OVERLOAD'),
          code: 'MAKER_WEAK_RAIL_OVERLOAD',
          severity: 'error',
          message: `High-current stage (${uniqueRefs.join(', ')}) is powered from Arduino's weak 3.3V pin (~50mA limit) on net "${net.name}".`,
          details: `Arduino Uno/Nano onboard 3.3V regulators can only supply ~50mA and will brown out or overheat when powering audio amplifiers, wireless modules, or motors.`,
          targetRefs: [...weak3v3Boards.map((b) => b.ref), ...uniqueRefs],
          targetNets: [net.name],
          suggestedFix:
            'Power high-current 5V stages from a dedicated +5V rail, or add a dedicated 3.3V LDO regulator (e.g. AMS1117-3.3) / switch to a native 3.3V MCU board.',
        });
      }
    }
  }

  return findings;
}
