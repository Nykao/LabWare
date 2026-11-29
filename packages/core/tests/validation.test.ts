import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySchematicOperations,
  checkPromptSafety,
  commitSchematicWrite,
  createKicadProject,
  runMakerSafetyChecks,
  runUnifiedValidation,
  setPersistentDiagnostics,
  SymbolLibraryIndex,
  type ParsedKicadNetlist,
} from '../src/index.js';

describe('Phase 4 · Module 4: Real KiCad ERC + Deterministic Maker Safety', () => {
  let symbolIndex: SymbolLibraryIndex;
  let workspaceDir: string;

  beforeAll(async () => {
    symbolIndex = await SymbolLibraryIndex.build();
    workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-m4-val-'));
  }, 30_000);

  afterAll(async () => {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  });

  it('declines AC mains and >50V prompts cleanly while allowing safe maker prompts', () => {
    expect(checkPromptSafety('Dim a 230V AC lamp with an ESP32').allowed).toBe(false);
    expect(checkPromptSafety('Control a 120V wall outlet with a TRIAC').allowed).toBe(false);
    expect(checkPromptSafety('Build a 60V DC buck converter').allowed).toBe(false);

    expect(checkPromptSafety('ESP32 weather station with BME280 and OLED').allowed).toBe(true);
    expect(checkPromptSafety('5V LED blinking circuit with 220 ohm resistor').allowed).toBe(true);
    expect(checkPromptSafety('Switch a 12V water pump with an IRLZ44N MOSFET').allowed).toBe(true);
  });

  it('catches all 7 seeded Maker Safety hazards deterministically on parsed netlists', () => {
    // 1. Mains / >50V net
    const mainsFindings = runMakerSafetyChecks({
      components: [
        { ref: 'R1', value: '10k', footprint: '', lib: 'Device', part: 'R', libId: 'Device:R', description: '' },
      ],
      nets: [{ code: '1', name: 'AC_230V_LINE', nodes: [{ ref: 'R1', pin: '1', pinfunction: '', pintype: 'passive' }] }],
    });
    expect(mainsFindings.some((f) => f.code === 'SAFETY_MAINS_OR_HV')).toBe(true);

    // 2. 5V HC-SR04 ECHO wired directly to 3.3V ESP32 GPIO
    const logicMismatch: ParsedKicadNetlist = {
      components: [
        { ref: 'U1', value: 'ESP32-DevKit-V1-30pin', footprint: '', lib: 'LabWare_Maker', part: 'ESP32-DevKit-V1-30pin', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', description: '' },
        { ref: 'U2', value: 'HC-SR04-Ultrasonic', footprint: '', lib: 'LabWare_Maker', part: 'HC-SR04-Ultrasonic', libId: 'LabWare_Maker:HC-SR04-Ultrasonic', description: '' },
      ],
      nets: [
        {
          code: '1',
          name: 'ECHO_SIG',
          nodes: [
            { ref: 'U2', pin: '3', pinfunction: 'ECHO', pintype: 'output' },
            { ref: 'U1', pin: '20', pinfunction: 'GPIO4', pintype: 'bidirectional' },
          ],
        },
        {
          code: '2',
          name: 'GND',
          nodes: [
            { ref: 'U1', pin: '13', pinfunction: 'GND', pintype: 'power_in' },
            { ref: 'U2', pin: '4', pinfunction: 'GND', pintype: 'power_in' },
          ],
        },
      ],
    };
    expect(runMakerSafetyChecks(logicMismatch).some((f) => f.code === 'MAKER_LOGIC_LEVEL_MISMATCH')).toBe(true);

    // 3 & 4. Direct GPIO drive of bare DC motor + missing flyback diode
    const bareMotor: ParsedKicadNetlist = {
      components: [
        { ref: 'U1', value: 'Arduino-Uno-R3', footprint: '', lib: 'LabWare_Maker', part: 'Arduino-Uno-R3', libId: 'LabWare_Maker:Arduino-Uno-R3', description: '' },
        { ref: 'M1', value: 'Motor_DC', footprint: '', lib: 'Motor', part: 'Motor_DC', libId: 'Motor:Motor_DC', description: 'DC Motor' },
      ],
      nets: [
        {
          code: '1',
          name: 'MOTOR_DRIVE',
          nodes: [
            { ref: 'U1', pin: 'D9', pinfunction: 'D9_PWM', pintype: 'bidirectional' },
            { ref: 'M1', pin: '1', pinfunction: '+', pintype: 'passive' },
          ],
        },
        {
          code: '2',
          name: 'GND',
          nodes: [
            { ref: 'U1', pin: 'GND1', pinfunction: 'GND', pintype: 'power_in' },
            { ref: 'M1', pin: '2', pinfunction: '-', pintype: 'passive' },
          ],
        },
      ],
    };
    const motorFindings = runMakerSafetyChecks(bareMotor);
    expect(motorFindings.some((f) => f.code === 'MAKER_DIRECT_GPIO_INDUCTIVE')).toBe(true);
    expect(motorFindings.some((f) => f.code === 'MAKER_MISSING_FLYBACK_DIODE')).toBe(true);

    // 5. Missing common ground between ESP32 and motor driver
    const noCommonGnd: ParsedKicadNetlist = {
      components: [
        { ref: 'U1', value: 'ESP32-DevKit-V1-30pin', footprint: '', lib: 'LabWare_Maker', part: 'ESP32-DevKit-V1-30pin', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', description: '' },
        { ref: 'U2', value: 'L298N-MotorDriver', footprint: '', lib: 'LabWare_Maker', part: 'L298N-MotorDriver', libId: 'LabWare_Maker:L298N-MotorDriver', description: '' },
      ],
      nets: [
        { code: '1', name: 'GND', nodes: [{ ref: 'U1', pin: '13', pinfunction: 'GND', pintype: 'power_in' }] },
        { code: '2', name: 'GND_MOTOR', nodes: [{ ref: 'U2', pin: '2', pinfunction: 'GND', pintype: 'power_in' }] },
      ],
    };
    expect(runMakerSafetyChecks(noCommonGnd).some((f) => f.code === 'MAKER_MISSING_COMMON_GROUND')).toBe(true);

    // 6. Unprotected LiPo battery without TP4056/DW01
    const unprotectedLipo: ParsedKicadNetlist = {
      components: [
        { ref: 'BT1', value: '3.7V LiPo', footprint: '', lib: 'Device', part: 'Battery_Cell', libId: 'Device:Battery_Cell', description: 'Single-cell battery' },
      ],
      nets: [],
    };
    expect(runMakerSafetyChecks(unprotectedLipo).some((f) => f.code === 'MAKER_LIPO_NO_PROTECTION')).toBe(true);
  });

  it('catches LED-without-resistor via REAL KiCad netlist & clears cleanly once resistor is added, and preserves R9 persistent diagnostics', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'real-led-safety-check',
    });

    // Build BAD circuit: LED D1 directly between +5V and GND (NO series resistor!)
    const badCircuit = await applySchematicOperations(
      created.source,
      [
        { op: 'addSymbol', libId: 'Device:LED', ref: 'D1', value: 'LED_Red', x: 101.6, y: 101.6 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '2', powerLibId: 'power:+5V', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '2', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:GND', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
      ],
      symbolIndex,
      { projectName: created.name },
    );

    const cBad = await commitSchematicWrite({
      schPath: created.schPath,
      newSource: badCircuit.source,
      expectedSha256: created.sha256,
      source: 'op',
      summary: 'Wire LED directly across +5V and GND (intentional hazard)',
    });

    const badReport = await runUnifiedValidation(created.schPath);
    // KiCad ERC alone sees 0 connectivity errors, yet Maker Safety MUST catch MAKER_LED_NO_RESISTOR!
    expect(badReport.kicadErcErrorCount).toBe(0);
    expect(badReport.makerSafetyErrorCount).toBe(1);
    expect(badReport.errorCount).toBe(1);
    expect(badReport.findings.some((f) => f.code === 'MAKER_LED_NO_RESISTOR')).toBe(true);

    // Now build GOOD circuit: +5V -> R1 (330) -> D1 -> GND
    const goodProject = await createKicadProject({
      workspaceDir,
      name: 'real-led-safe-good',
    });
    const goodOps = await applySchematicOperations(
      goodProject.source,
      [
        { op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '330', x: 101.6, y: 101.6, rotation: 90 },
        { op: 'addSymbol', libId: 'Device:LED', ref: 'D1', value: 'LED_Red', x: 127, y: 101.6 },
        { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:+5V', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
        { op: 'connectPins', from: { ref: 'R1', pin: '2' }, to: { ref: 'D1', pin: '2' }, style: 'wire' },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:GND', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
      ],
      symbolIndex,
      { projectName: goodProject.name },
    );
    await commitSchematicWrite({
      schPath: goodProject.schPath,
      newSource: goodOps.source,
      expectedSha256: goodProject.sha256,
      source: 'op',
      summary: 'Wire safe +5V -> R1 330 -> D1 -> GND',
    });

    const goodReport = await runUnifiedValidation(goodProject.schPath);
    expect(goodReport.errorCount).toBe(0);
    expect(goodReport.makerSafetyErrorCount).toBe(0);
    expect(goodReport.kicadErcErrorCount).toBe(0);

    // R9 Regression Check: Even on a 0-ERC schematic, a persisted unresolved repair diagnostic
    // MUST surface in unified errorCount and findings (never disguised as "0 errors")!
    await setPersistentDiagnostics(goodProject.schPath, [
      {
        id: 'diag-r9-tp102',
        code: 'SYNTHESIS_UNRESOLVED_PART',
        severity: 'error',
        source: 'repair',
        message: 'Part TP102 could not be resolved after 3 repair attempts.',
        targetRefs: ['TP102'],
        createdAt: new Date().toISOString(),
      },
    ]);

    const r9Report = await runUnifiedValidation(goodProject.schPath);
    expect(r9Report.kicadErcErrorCount).toBe(0);
    expect(r9Report.persistentErrorCount).toBe(1);
    expect(r9Report.errorCount).toBe(1);
    expect(r9Report.findings.some((f) => f.code === 'SYNTHESIS_UNRESOLVED_PART')).toBe(true);

    // Prevent unused var lint warning
    expect(cBad.opened.sha256).toBeTruthy();
  });
});
