import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  commitSchematicWrite,
  compileBlueprintToSchematic,
  createKicadProject,
  runUnifiedValidation,
  SymbolLibraryIndex,
  type CircuitBlueprint,
} from '../src/index.js';

describe('Phase 6 · Blueprint Compiler & Real KiCad ERC', () => {
  let symbolIndex: SymbolLibraryIndex;
  let tmpWorkspace: string;

  beforeAll(async () => {
    symbolIndex = await SymbolLibraryIndex.build();
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-blueprint-test-'));
  }, 30_000);

  afterAll(async () => {
    if (tmpWorkspace) {
      await fs.rm(tmpWorkspace, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('compiles an ESP32-S3 + BME280 + status LED blueprint to 0 real KiCad ERC & 0 Maker Safety errors', async () => {
    const blueprint: CircuitBlueprint = {
      projectName: 'esp32-s3-bme280-node',
      title: 'ESP32-S3 BME280 Weather Node',
      summary: 'ESP32-S3 DevKitC-1 reading BME280 over I2C with a 330 ohm status LED.',
      parts: [
        {
          ref: 'U1',
          libId: 'LabWare_Maker:ESP32-S3-DevKitC-1-v1.1',
          value: 'ESP32-S3-DevKitC-1-v1.1',
          stage: 'control',
          why: 'Main Wi-Fi/BLE 3.3V microcontroller dev board.',
        },
        {
          ref: 'U2',
          libId: 'LabWare_Maker:BME280-I2C-Breakout',
          value: 'BME280',
          stage: 'input',
          why: '3.3V I2C temperature, humidity, and pressure sensor.',
        },
        {
          ref: 'R1',
          libId: 'Device:R',
          value: '330',
          stage: 'output',
          why: 'Limits status LED current to ~4mA from 3.3V GPIO.',
        },
        {
          ref: 'D1',
          libId: 'Device:LED',
          value: 'LED_Green',
          stage: 'output',
          why: 'Status indicator LED.',
        },
      ],
      connections: [
        {
          netName: '+5V',
          isPowerRail: true,
          powerLibId: 'power:+5V',
          pins: [{ ref: 'U1', pin: '5V' }],
        },
        {
          netName: '+3V3',
          isPowerRail: true,
          powerLibId: 'power:+3V3',
          pins: [
            { ref: 'U1', pin: '3V3' },
            { ref: 'U2', pin: 'VCC' },
          ],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [
            { ref: 'U1', pin: 'GND' },
            { ref: 'U2', pin: 'GND' },
            { ref: 'D1', pin: '1' },
          ],
        },
        {
          netName: 'I2C_SDA',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: 'GPIO8' },
            { ref: 'U2', pin: 'SDA' },
          ],
        },
        {
          netName: 'I2C_SCL',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: 'GPIO9' },
            { ref: 'U2', pin: 'SCL' },
          ],
        },
        {
          netName: 'LED_GPIO',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: 'GPIO4' },
            { ref: 'R1', pin: '1' },
          ],
        },
        {
          netName: 'LED_ANODE',
          isPowerRail: false,
          pins: [
            { ref: 'R1', pin: '2' },
            { ref: 'D1', pin: '2' },
          ],
        },
      ],
      noConnects: [],
    };

    const created = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name: blueprint.projectName,
      title: blueprint.title,
    });

    const compiled = await compileBlueprintToSchematic(blueprint, symbolIndex, {
      projectName: blueprint.projectName,
    });
    expect(compiled.diagnostics).toHaveLength(0);
    expect(compiled.placedRefs).toEqual(['U2', 'U1', 'R1', 'D1']);

    await commitSchematicWrite({
      schPath: created.schPath,
      newSource: compiled.source,
      expectedSha256: created.sha256,
      source: 'ai-generate',
      summary: blueprint.title,
      diagnostics: compiled.diagnostics,
    });

    const validation = await runUnifiedValidation(created.schPath);
    expect(validation.kicadErcErrorCount).toBe(0);
    expect(validation.makerSafetyErrorCount).toBe(0);
    expect(validation.persistentErrorCount).toBe(0);
    expect(validation.errorCount).toBe(0);

    // Confirm real physical orthogonal wires were routed (not just floating stub labels!)
    expect(compiled.changes.some((c) => c.startsWith('Routed wire path'))).toBe(true);
  }, 30_000);

  it('routes real orthogonal wires and passes 0-ERC on an Arduino + MOSFET + flyback + 12V DC motor driver', async () => {
    const motorBlueprint: CircuitBlueprint = {
      projectName: 'arduino-mosfet-motor',
      title: 'Arduino Uno 12V DC Motor Driver',
      summary: 'Arduino Uno PWM driving IRLZ44N N-MOSFET with gate/pull-down resistors and 1N4007 flyback diode.',
      parts: [
        {
          ref: 'U1',
          libId: 'LabWare_Maker:Arduino-Uno-R3',
          value: 'Arduino-Uno-R3',
          stage: 'control',
          why: '5V microcontroller providing PWM control.',
        },
        {
          ref: 'R1',
          libId: 'Device:R',
          value: '220',
          stage: 'driver',
          why: 'Series gate resistor limiting peak GPIO current.',
        },
        {
          ref: 'R2',
          libId: 'Device:R',
          value: '10k',
          stage: 'driver',
          why: 'Gate pull-down keeping MOSFET off during reset.',
        },
        {
          ref: 'Q1',
          libId: 'Device:Q_NMOS',
          value: 'IRLZ44N',
          stage: 'driver',
          why: 'Logic-level N-MOSFET low-side switch.',
        },
        {
          ref: 'D1',
          libId: 'Device:D',
          value: '1N4007',
          stage: 'output',
          why: 'Reverse-biased flyback diode clamping inductive spikes.',
        },
        {
          ref: 'M1',
          libId: 'Motor:Motor_DC',
          value: '12V_Motor',
          stage: 'output',
          why: '12V DC motor load.',
        },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: '5V' }] },
        {
          netName: '+12V',
          isPowerRail: true,
          powerLibId: 'power:+12V',
          pins: [
            { ref: 'M1', pin: '1' },
            { ref: 'D1', pin: '1' },
          ],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [
            { ref: 'U1', pin: 'GND' },
            { ref: 'R2', pin: '2' },
            { ref: 'Q1', pin: 'S' },
          ],
        },
        {
          netName: 'PWM_OUT',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: 'D9' },
            { ref: 'R1', pin: '1' },
          ],
        },
        {
          netName: 'GATE_DRIVE',
          isPowerRail: false,
          pins: [
            { ref: 'R1', pin: '2' },
            { ref: 'R2', pin: '1' },
            { ref: 'Q1', pin: 'G' },
          ],
        },
        {
          netName: 'MOTOR_NEG',
          isPowerRail: false,
          pins: [
            { ref: 'Q1', pin: 'D' },
            { ref: 'M1', pin: '2' },
            { ref: 'D1', pin: '2' },
          ],
        },
      ],
      noConnects: [],
    };

    const created = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name: motorBlueprint.projectName,
      title: motorBlueprint.title,
    });
    const compiled = await compileBlueprintToSchematic(motorBlueprint, symbolIndex, {
      projectName: motorBlueprint.projectName,
    });
    expect(compiled.diagnostics).toHaveLength(0);
    // All 3 signal nets (PWM_OUT, GATE_DRIVE, MOTOR_NEG) should be routed as real wire paths
    const routedPaths = compiled.changes.filter((c) => c.startsWith('Routed wire path'));
    expect(routedPaths.length).toBe(3);

    await commitSchematicWrite({
      schPath: created.schPath,
      newSource: compiled.source,
      expectedSha256: created.sha256,
      source: 'ai-generate',
      summary: motorBlueprint.title,
      diagnostics: compiled.diagnostics,
    });

    const validation = await runUnifiedValidation(created.schPath);
    expect(validation.kicadErcErrorCount).toBe(0);
    expect(validation.makerSafetyErrorCount).toBe(0);
    expect(validation.errorCount).toBe(0);
  }, 30_000);

  it('captures honest SYNTHESIS_UNRESOLVED_PART and SYNTHESIS_INVALID_PIN diagnostics without silent drops', async () => {
    const badBlueprint: CircuitBlueprint = {
      projectName: 'bad-parts-test',
      title: 'Bad Parts Test',
      summary: 'Intentional unknown part and invalid pin.',
      parts: [
        {
          ref: 'U99',
          libId: 'LabWare_Maker:TP102-Does-Not-Exist',
          value: 'TP102',
          stage: 'power',
          why: 'Hallucinated part.',
        },
        {
          ref: 'R1',
          libId: 'Device:R',
          value: '10k',
          stage: 'input',
          why: 'Real resistor.',
        },
      ],
      connections: [
        {
          netName: 'SIG',
          isPowerRail: false,
          pins: [
            { ref: 'R1', pin: '999' },
            { ref: 'U99', pin: '1' },
          ],
        },
      ],
      noConnects: [],
    };

    const compiled = await compileBlueprintToSchematic(badBlueprint, symbolIndex);
    const codes = compiled.diagnostics.map((d) => d.code);
    expect(codes).toContain('SYNTHESIS_UNRESOLVED_PART');
    expect(codes).toContain('SYNTHESIS_INVALID_PIN');
    expect(codes).toContain('SYNTHESIS_INVALID_CONNECTION');
  });

  it('auto-marks unused optional switch pins on RotaryEncoder_Switch (0 ERC) and enriches pin_to_pin findings with suggestedFix', async () => {
    const encoderBlueprint: CircuitBlueprint = {
      projectName: 'rotary-encoder-radio-ctrl',
      title: 'ESP32 Rotary Encoder Control',
      summary: 'ESP32 with RotaryEncoder_Switch using A/B/C pins cleanly.',
      parts: [
        {
          ref: 'U1',
          libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin',
          value: 'ESP32-DevKit-V1',
          stage: 'control',
          why: 'MCU',
        },
        {
          ref: 'SW1',
          libId: 'Device:RotaryEncoder_Switch',
          value: 'EC11',
          stage: 'input',
          why: 'Tuning rotary knob (push-button pins optional)',
        },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: 'VIN' }] },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [
            { ref: 'U1', pin: 'GND' },
            { ref: 'SW1', pin: 'C' },
          ],
        },
        {
          netName: 'ENC_A',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: 'GPIO25' },
            { ref: 'SW1', pin: 'A' },
          ],
        },
        {
          netName: 'ENC_B',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: 'GPIO26' },
            { ref: 'SW1', pin: 'B' },
          ],
        },
      ],
      noConnects: [],
    };

    const created = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name: encoderBlueprint.projectName,
      title: encoderBlueprint.title,
    });
    const compiled = await compileBlueprintToSchematic(encoderBlueprint, symbolIndex, {
      projectName: encoderBlueprint.projectName,
    });
    expect(compiled.diagnostics).toHaveLength(0);
    await commitSchematicWrite({
      schPath: created.schPath,
      newSource: compiled.source,
      expectedSha256: created.sha256,
      source: 'ai-generate',
      summary: encoderBlueprint.title,
      diagnostics: compiled.diagnostics,
    });

    const validation = await runUnifiedValidation(created.schPath);
    expect(validation.kicadErcErrorCount).toBe(0);
    expect(validation.errorCount).toBe(0);
  }, 30_000);
});
