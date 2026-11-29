import {
  runMakerSafetyChecks,
  SymbolLibraryIndex,
  type CircuitBlueprint,
  type ParsedKicadNetlist,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerConfig } from '../src/config.js';
import type { GeminiTransport } from '../src/gemini/client.js';
import { classifyPromptComplexity } from '../src/generator/orchestrator.js';
import { createServerApp } from '../src/index.js';

describe('v2.3 Schematic Quality Pipeline · Synonyms, Expanded Safety, Architect -> Engineer, EE Critic & Plan-First', () => {
  let tmpWorkspace: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-quality-v23-'));
    symbolIndex = await SymbolLibraryIndex.build();
  }, 30_000);

  afterAll(async () => {
    await fs.rm(tmpWorkspace, { recursive: true, force: true }).catch(() => {});
  });

  function makeConfig(): ServerConfig {
    return {
      port: 0,
      geminiApiKey: 'AIzaSyTestKey1234567890',
      geminiModel: 'gemini-4-hydrogen',
      geminiProModel: 'gemini-4-hydrogen',
      kicadCliPath: null,
      workspaceDir: tmpWorkspace,
    };
  }

  it('expands maker domain synonyms in SymbolLibraryIndex to discover real KiCad ICs (Pillar #4)', () => {
    const radioHits = symbolIndex.searchSymbols({ query: 'AM/FM radio', limit: 15 });
    expect(
      radioHits.some((h) => /RF_AM_FM|Si473|TEA5767|Si470/i.test(`${h.libId} ${h.description}`)),
    ).toBe(true);

    const ampHits = symbolIndex.searchSymbols({ query: 'audio amplifier', limit: 15 });
    expect(
      ampHits.some((h) => /Amplifier_Audio|LM386|PAM8403|TDA2822/i.test(`${h.libId} ${h.description}`)),
    ).toBe(true);

    const rotaryHits = symbolIndex.searchSymbols({ query: 'rotary switch', limit: 15 });
    expect(
      rotaryHits.some((h) => /RotaryEncoder|SW_Rotary|Potentiometer/i.test(h.libId)),
    ).toBe(true);
  });

  it('detects all 4 new deterministic Maker Safety rules (5V->3.3V peripheral, missing decoupling, BTL OUT- to GND, weak 3V3 rail) (Pillar #3)', () => {
    const netlist: ParsedKicadNetlist = {
      components: [
        { ref: 'U1', value: 'Arduino-Nano', lib: 'LabWare_Maker', part: 'Arduino-Uno-R3', libId: 'LabWare_Maker:Arduino-Uno-R3', description: '5V Arduino' },
        { ref: 'U2', value: 'Si4735', lib: 'RF_AM_FM', part: 'Si4735', libId: 'RF_AM_FM:Si4735', description: '3.3V AM/FM receiver' },
        { ref: 'U3', value: 'PAM8403', lib: 'Amplifier_Audio', part: 'PAM8403', libId: 'Amplifier_Audio:PAM8403', description: 'Class-D BTL amp' },
      ],
      nets: [
        {
          code: '1',
          name: '+3V3',
          nodes: [
            { ref: 'U1', pin: '1', pinfunction: '3V3', pintype: 'power_out' },
            { ref: 'U2', pin: '1', pinfunction: 'VDD', pintype: 'power_in' },
            { ref: 'U3', pin: '1', pinfunction: 'VDD', pintype: 'power_in' },
          ],
        },
        {
          code: '2',
          name: 'GND',
          nodes: [
            { ref: 'U1', pin: '2', pinfunction: 'GND', pintype: 'power_in' },
            { ref: 'U2', pin: '2', pinfunction: 'GND', pintype: 'power_in' },
            { ref: 'U3', pin: '2', pinfunction: 'GND', pintype: 'power_in' },
            { ref: 'U3', pin: '3', pinfunction: 'OUTL-', pintype: 'output' },
          ],
        },
        {
          code: '3',
          name: 'I2C_SDA',
          nodes: [
            { ref: 'U1', pin: 'A4', pinfunction: 'A4', pintype: 'bidirectional' },
            { ref: 'U2', pin: '3', pinfunction: 'SDIO', pintype: 'bidirectional' },
          ],
        },
        {
          code: '4',
          name: 'AUDIO_L',
          nodes: [
            { ref: 'U2', pin: '4', pinfunction: 'LOUT', pintype: 'output' },
            { ref: 'U3', pin: '4', pinfunction: 'INL', pintype: 'input' },
          ],
        },
      ],
    };

    const findings = runMakerSafetyChecks(netlist);
    const codes = findings.map((f) => f.code);
    expect(codes).toContain('MAKER_LOGIC_LEVEL_MISMATCH');
    expect(codes).toContain('MAKER_MISSING_DECOUPLING');
    expect(codes).toContain('MAKER_AUDIO_AMP_FAULT');
    expect(codes).toContain('MAKER_WEAK_RAIL_OVERLOAD');
    // BTL OUTL- to GND must be an error, missing AC coupling cap a warning
    expect(findings.some((f) => f.code === 'MAKER_AUDIO_AMP_FAULT' && f.severity === 'error')).toBe(true);
    expect(findings.some((f) => f.code === 'MAKER_AUDIO_AMP_FAULT' && f.severity === 'warning')).toBe(true);
  });

  it('classifies simple vs complex multi-subsystem prompts accurately (Pillar #5)', () => {
    expect(classifyPromptComplexity('Voltage divider from 12V to 3.3V').complexity).toBe('simple');
    const radio = classifyPromptComplexity('AM/FM radio with OLED display, rotary switches, and speaker');
    expect(radio.complexity).toBe('complex');
    expect(radio.subsystems.length).toBeGreaterThanOrEqual(4);
  });

  it('runs Two-Stage Architect -> Engineer + Post-ERC Senior EE Critic refinement on complex designs (Pillars #1 & #2)', async () => {
    const stagesSeen: string[] = [];
    let engineerCalls = 0;

    const initialBp: CircuitBlueprint = {
      projectName: 'esp32-weather-oled-critic',
      title: 'ESP32 Weather OLED',
      summary: 'ESP32 + BME280 + SSD1306 without decoupling cap initially.',
      parts: [
        { ref: 'U1', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', value: 'ESP32-DevKit-V1', stage: 'control', why: '3.3V MCU' },
        { ref: 'U2', libId: 'LabWare_Maker:SSD1306-OLED-I2C', value: 'SSD1306', stage: 'output', why: 'Display' },
        { ref: 'U3', libId: 'LabWare_Maker:BME280-I2C-Breakout', value: 'BME280', stage: 'input', why: 'Sensor' },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: 'VIN' }] },
        { netName: '+3V3', isPowerRail: true, powerLibId: 'power:+3V3', pins: [{ ref: 'U1', pin: '3V3' }, { ref: 'U2', pin: 'VCC' }, { ref: 'U3', pin: 'VCC' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'U1', pin: 'GND' }, { ref: 'U2', pin: 'GND' }, { ref: 'U3', pin: 'GND' }] },
        { netName: 'I2C_SDA', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO21_SDA' }, { ref: 'U2', pin: 'SDA' }, { ref: 'U3', pin: 'SDA' }] },
        { netName: 'I2C_SCL', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO22_SCL' }, { ref: 'U2', pin: 'SCL' }, { ref: 'U3', pin: 'SCL' }] },
      ],
      noConnects: [],
    };

    const refinedBp: CircuitBlueprint = {
      ...initialBp,
      parts: [
        ...initialBp.parts,
        { ref: 'C1', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Local 3.3V rail decoupling capacitor' },
      ],
      connections: initialBp.connections.map((c) =>
        c.netName === '+3V3'
          ? { ...c, pins: [...c.pins, { ref: 'C1', pin: '1' }] }
          : c.netName === 'GND'
            ? { ...c, pins: [...c.pins, { ref: 'C1', pin: '2' }] }
            : c,
      ),
    };

    const spyTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'gemini-4-hydrogen',
      proModel: 'gemini-4-hydrogen',
      async generateStructured(req) {
        stagesSeen.push(`${req.stageName}:${req.effort ?? 'default'}`);
        if (req.stageName === 'System Architecture') {
          return {
            data: {
              title: 'ESP32 Weather OLED Station',
              summary: '3.3V unified ESP32 + BME280 + SSD1306 architecture.',
              requirements: ['ESP32 MCU', 'BME280 sensor', 'OLED display'],
              voltageDomainPlan: '3.3V native logic powered via 5V USB VIN.',
              powerBudgetNote: '~250mA peak Wi-Fi + OLED.',
              subsystems: [
                { subsystem: 'MCU', chosenPart: 'ESP32-DevKit-V1', why: 'Native 3.3V Wi-Fi MCU', mandatorySupportParts: ['100nF decoupling cap'] },
              ],
              tradeoffs: ['Single 3.3V domain avoids level shifters.'],
            } as never,
            meta: { model: 'gemini-4-hydrogen', durationMs: 5, retries: 0, toolCallsCount: 0 },
          };
        }
        if (req.stageName === 'EE Design Review') {
          return {
            data: {
              approved: false,
              score: 6,
              criticalIssues: ['Missing 100nF ceramic decoupling capacitor on the +3V3 rail.'],
              advisoryNotes: ['Place C1 close to U1 3V3 pin on PCB.'],
            } as never,
            meta: { model: 'gemini-4-hydrogen', durationMs: 5, retries: 0, toolCallsCount: 0 },
          };
        }
        throw new Error(`Unexpected generateStructured stage: ${req.stageName}`);
      },
      async generateWithTools(req) {
        stagesSeen.push(req.stageName);
        engineerCalls += 1;
        return {
          data: (engineerCalls === 1 ? initialBp : refinedBp) as never,
          meta: { model: 'gemini-4-hydrogen', durationMs: 10, retries: 0, toolCallsCount: 1 },
        };
      },
    };

    const { app } = createServerApp({ config: makeConfig(), transport: spyTransport, symbolIndex });
    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'ESP32 weather station with OLED display and BME280 sensor',
        effort: 'low',
      }),
    });
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).toContain('event: ee_audit');
    expect(bodyText).toContain('event: result');
    expect(bodyText).toContain('"eeRefined":true');
    // Complexity routing escalated Architect and Critic from low -> high!
    expect(stagesSeen).toContain('System Architecture:high');
    expect(stagesSeen).toContain('EE Design Review:high');
    expect(stagesSeen).toContain('EE Design Refinement');
  }, 30_000);

  it('pauses on architecture_proposal in Plan-First mode without creating files, then builds with userTweaks (Pillar #6)', async () => {
    let capturedSynthPrompt = '';
    const bp: CircuitBlueprint = {
      projectName: 'plan-first-divider',
      title: 'Plan-First Divider',
      summary: 'Simple divider built after plan approval.',
      parts: [
        { ref: 'R1', libId: 'Device:R', value: '10k', stage: 'input', why: 'Top' },
        { ref: 'R2', libId: 'Device:R', value: '3.3k', stage: 'input', why: 'Bottom' },
      ],
      connections: [
        { netName: '+12V', isPowerRail: true, powerLibId: 'power:+12V', pins: [{ ref: 'R1', pin: '1' }] },
        { netName: 'ADC_OUT', isPowerRail: false, pins: [{ ref: 'R1', pin: '2' }, { ref: 'R2', pin: '1' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'R2', pin: '2' }] },
      ],
      noConnects: [],
    };

    const spyTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'gemini-4-hydrogen',
      proModel: 'gemini-4-hydrogen',
      async generateStructured(req) {
        if (req.stageName === 'System Architecture') {
          return {
            data: {
              title: '12V to 3.3V ADC Divider',
              summary: 'Resistive voltage divider.',
              requirements: ['Scale 12V to <=3.3V'],
              voltageDomainPlan: '12V input -> 3.3V max ADC node.',
              powerBudgetNote: '<1mA quiescent.',
              subsystems: [{ subsystem: 'Divider', chosenPart: '10k + 3.3k resistors', why: 'Safe 2.98V output', mandatorySupportParts: [] }],
              tradeoffs: [],
            } as never,
            meta: { model: 'gemini-4-hydrogen', durationMs: 4, retries: 0, toolCallsCount: 0 },
          };
        }
        return {
          data: { approved: true, score: 9, criticalIssues: [], advisoryNotes: ['Looks clean.'] } as never,
          meta: { model: 'gemini-4-hydrogen', durationMs: 4, retries: 0, toolCallsCount: 0 },
        };
      },
      async generateWithTools(req) {
        capturedSynthPrompt = req.prompt;
        return {
          data: bp as never,
          meta: { model: 'gemini-4-hydrogen', durationMs: 5, retries: 0, toolCallsCount: 0 },
        };
      },
    };

    const { app } = createServerApp({ config: makeConfig(), transport: spyTransport, symbolIndex });

    // Step 1: Plan First -> pauses at architecture_proposal without creating any project directory
    const beforeDirs = await fs.readdir(tmpWorkspace);
    const planRes = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '12V to 3.3V divider', planFirst: true }),
    });
    expect(planRes.status).toBe(200);
    const planText = await planRes.text();
    expect(planText).toContain('event: architecture_proposal');
    expect(planText).not.toContain('event: result');
    const afterPlanDirs = await fs.readdir(tmpWorkspace);
    expect(afterPlanDirs).toEqual(beforeDirs);

    const match = planText.match(/event: architecture_proposal\ndata: (.+)\n/);
    expect(match).toBeTruthy();
    const proposal = JSON.parse(match![1]!) as { planId: string };

    // Step 2: Approve & Build with userTweaks
    const buildRes = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        architecturePlanId: proposal.planId,
        userTweaks: 'Use 1% precision metal-film resistors',
      }),
    });
    expect(buildRes.status).toBe(200);
    const buildText = await buildRes.text();
    expect(buildText).toContain('event: result');
    expect(capturedSynthPrompt).toContain('APPROVED SYSTEM ARCHITECTURE SPEC');
    expect(capturedSynthPrompt).toContain('Use 1% precision metal-film resistors');
  }, 30_000);
});
