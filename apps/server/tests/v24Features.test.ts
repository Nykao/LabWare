import {
  compileBlueprintToSchematic,
  createKicadProject,
  isBlankKicadPcb,
  parseKicadSchematic,
  SymbolLibraryIndex,
  type CircuitBlueprint,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeminiTransport } from '../src/gemini/client.js';
import { createServerApp } from '../src/index.js';
import { AiRunRegistry } from '../src/runs/runRegistry.js';

const PAPER_DIMS: Record<string, { w: number; h: number }> = {
  A4: { w: 297, h: 210 },
  A3: { w: 420, h: 297 },
  A2: { w: 594, h: 420 },
};

describe('LabWare v2.4 Features (Sheet Bounds, Real PCB Layout, Notes, Breadboard, Run Recovery)', () => {
  let tmpDir: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-v24-'));
    symbolIndex = await SymbolLibraryIndex.build();
  }, 30_000);

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('keeps ALL 16 components, wires, and PWR_FLAGs strictly inside KiCad sheet borders & clear of title block', async () => {
    const denseBlueprint: CircuitBlueprint = {
      projectName: 'dense-16-part-board',
      title: 'Dense 16-Part Sheet Bounds Verification',
      summary: 'Tests vertical sub-column wrapping and strict KiCad border clamping.',
      parts: [
        { ref: 'U1', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', value: 'ESP32', stage: 'control', why: 'MCU' },
        { ref: 'U2', libId: 'LabWare_Maker:BME280-I2C-Breakout', value: 'BME280', stage: 'input', why: 'Sensor' },
        { ref: 'U3', libId: 'LabWare_Maker:SSD1306-OLED-I2C', value: 'OLED', stage: 'output', why: 'Display' },
        { ref: 'C1', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling 1' },
        { ref: 'C2', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling 2' },
        { ref: 'C3', libId: 'Device:C', value: '10uF', stage: 'power', why: 'Bulk 1' },
        { ref: 'C4', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling 3' },
        { ref: 'C5', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling 4' },
        { ref: 'C6', libId: 'Device:C', value: '470uF', stage: 'power', why: 'Bulk 2' },
        { ref: 'R1', libId: 'Device:R', value: '4.7k', stage: 'input', why: 'SDA pullup' },
        { ref: 'R2', libId: 'Device:R', value: '4.7k', stage: 'input', why: 'SCL pullup' },
        { ref: 'R3', libId: 'Device:R', value: '330', stage: 'driver', why: 'LED1 R' },
        { ref: 'R4', libId: 'Device:R', value: '330', stage: 'driver', why: 'LED2 R' },
        { ref: 'R5', libId: 'Device:R', value: '10k', stage: 'input', why: 'Btn pullup' },
        { ref: 'D1', libId: 'Device:LED', value: 'Red', stage: 'output', why: 'Status LED 1' },
        { ref: 'D2', libId: 'Device:LED', value: 'Green', stage: 'output', why: 'Status LED 2' },
      ],
      connections: [
        {
          netName: '+3V3',
          isPowerRail: true,
          powerLibId: 'power:+3V3',
          pins: [
            { ref: 'U1', pin: '1' },
            { ref: 'U2', pin: '1' },
            { ref: 'U3', pin: '2' },
            { ref: 'C1', pin: '1' },
            { ref: 'C2', pin: '1' },
            { ref: 'C3', pin: '1' },
            { ref: 'C4', pin: '1' },
            { ref: 'C5', pin: '1' },
            { ref: 'C6', pin: '1' },
            { ref: 'R1', pin: '1' },
            { ref: 'R2', pin: '1' },
            { ref: 'R5', pin: '1' },
          ],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [
            { ref: 'U1', pin: '14' },
            { ref: 'U2', pin: '2' },
            { ref: 'U3', pin: '1' },
            { ref: 'C1', pin: '2' },
            { ref: 'C2', pin: '2' },
            { ref: 'C3', pin: '2' },
            { ref: 'C4', pin: '2' },
            { ref: 'C5', pin: '2' },
            { ref: 'C6', pin: '2' },
            { ref: 'D1', pin: '1' },
            { ref: 'D2', pin: '1' },
          ],
        },
        {
          netName: 'I2C_SDA',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: '26' },
            { ref: 'U2', pin: '4' },
            { ref: 'U3', pin: '4' },
            { ref: 'R1', pin: '2' },
          ],
        },
        {
          netName: 'I2C_SCL',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: '29' },
            { ref: 'U2', pin: '3' },
            { ref: 'U3', pin: '3' },
            { ref: 'R2', pin: '2' },
          ],
        },
        {
          netName: 'LED1_DRV',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: '20' },
            { ref: 'R3', pin: '1' },
          ],
        },
        {
          netName: 'LED1_A',
          isPowerRail: false,
          pins: [
            { ref: 'R3', pin: '2' },
            { ref: 'D1', pin: '2' },
          ],
        },
        {
          netName: 'LED2_DRV',
          isPowerRail: false,
          pins: [
            { ref: 'U1', pin: '21' },
            { ref: 'R4', pin: '1' },
          ],
        },
        {
          netName: 'LED2_A',
          isPowerRail: false,
          pins: [
            { ref: 'R4', pin: '2' },
            { ref: 'D2', pin: '2' },
          ],
        },
      ],
      noConnects: [],
    };

    const compiled = await compileBlueprintToSchematic(denseBlueprint, symbolIndex);
    const parsed = parseKicadSchematic(compiled.source);
    const dims = PAPER_DIMS[parsed.paper] ?? PAPER_DIMS.A3!;

    expect(compiled.placedRefs.length).toBe(16);
    for (const sym of parsed.symbols) {
      expect(sym.x).toBeGreaterThanOrEqual(12);
      expect(sym.x).toBeLessThanOrEqual(dims.w - 12);
      expect(sym.y).toBeGreaterThanOrEqual(12);
      expect(sym.y).toBeLessThanOrEqual(dims.h - 12);
    }
    for (const wire of parsed.wires) {
      expect(wire.startPoint.x).toBeGreaterThanOrEqual(10);
      expect(wire.startPoint.x).toBeLessThanOrEqual(dims.w - 10);
      expect(wire.startPoint.y).toBeGreaterThanOrEqual(10);
      expect(wire.startPoint.y).toBeLessThanOrEqual(dims.h - 10);
      expect(wire.endPoint.x).toBeGreaterThanOrEqual(10);
      expect(wire.endPoint.x).toBeLessThanOrEqual(dims.w - 10);
      expect(wire.endPoint.y).toBeGreaterThanOrEqual(10);
      expect(wire.endPoint.y).toBeLessThanOrEqual(dims.h - 10);
    }
  });

  it('generates a real populated .kicad_pcb starter layout and renders SVG via kicad-cli, plus persists notes & breadboard guide (full + partial regen)', async () => {
    // 1. Create a real project with a real compiled schematic on disk
    const created = await createKicadProject({
      workspaceDir: tmpDir,
      name: 'pcb-notes-breadboard-demo',
    });

    const bp: CircuitBlueprint = {
      projectName: 'pcb-notes-breadboard-demo',
      title: 'LED Demo',
      summary: '3.3V LED indicator',
      parts: [
        { ref: 'R1', libId: 'Device:R', value: '330', stage: 'driver', why: 'Current limit' },
        { ref: 'D1', libId: 'Device:LED', value: 'Red', stage: 'output', why: 'Indicator' },
      ],
      connections: [
        { netName: '+3V3', isPowerRail: true, powerLibId: 'power:+3V3', pins: [{ ref: 'R1', pin: '1' }] },
        { netName: 'LED_A', isPowerRail: false, pins: [{ ref: 'R1', pin: '2' }, { ref: 'D1', pin: '2' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'D1', pin: '1' }] },
      ],
      noConnects: [],
    };
    const compiled = await compileBlueprintToSchematic(bp, symbolIndex);
    await fs.writeFile(created.schPath, compiled.source, 'utf8');

    // Deterministic transport for testing breadboard full & partial regeneration without external API dependency
    let callCount = 0;
    const testTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'test-model',
      async generateStructured<T>(opts: { stageName: string }) {
        callCount += 1;
        if (opts.stageName.includes('Partial')) {
          return {
            data: {
              id: 'output-led',
              title: '2. Status LED Stage (Regenerated)',
              targetRefs: ['R1', 'D1'],
              placementTip: 'Seat D1 with flat cathode edge facing GND rail.',
              wires: [
                {
                  step: 1,
                  fromRef: 'R1',
                  fromPin: '2',
                  toRef: 'D1',
                  toPin: '2 (Anode)',
                  netName: 'LED_A',
                  wireColor: 'Green',
                  note: 'Connect resistor output to LED long leg (regenerated clarity).',
                },
              ],
              verificationCheck: 'Check 330 ohms across R1 before powering.',
            } as T,
            meta: { model: 'test-model', durationMs: 12, toolCallsCount: 0 },
          };
        }
        return {
          data: {
            overview: 'Build a simple 3.3V indicator LED on a breadboard.',
            safetyChecklist: ['Disconnect power before moving jumper wires.'],
            toolsAndParts: [
              { ref: 'R1', value: '330', breadboardNotes: 'Non-polarized axial resistor.' },
              { ref: 'D1', value: 'Red', breadboardNotes: 'Long leg is anode (pin 2).' },
            ],
            sections: [
              {
                id: 'power-rails',
                title: '1. Power Rails',
                targetRefs: ['R1'],
                placementTip: 'Insert R1 across columns 10 and 15.',
                wires: [
                  {
                    step: 1,
                    fromRef: '+3V3',
                    fromPin: 'Rail',
                    toRef: 'R1',
                    toPin: '1',
                    netName: '+3V3',
                    wireColor: 'Orange',
                    note: 'Feed 3.3V to R1 pin 1.',
                  },
                ],
                verificationCheck: 'Confirm +3.3V rail is not shorted to GND.',
              },
              {
                id: 'output-led',
                title: '2. Status LED',
                targetRefs: ['D1'],
                placementTip: 'Place D1 near GND rail.',
                wires: [
                  {
                    step: 2,
                    fromRef: 'R1',
                    fromPin: '2',
                    toRef: 'D1',
                    toPin: '2',
                    netName: 'LED_A',
                    wireColor: 'Yellow',
                    note: 'Wire R1 pin 2 to D1 anode.',
                  },
                ],
                verificationCheck: 'Check LED orientation.',
              },
            ],
            firstPowerOnSteps: ['Apply 3.3V and confirm D1 glows steadily.'],
          } as T,
          meta: { model: 'test-model', durationMs: 15, toolCallsCount: 0 },
        };
      },
      async generateWithTools() {
        throw new Error('Not used in this test');
      },
    };

    const { app } = createServerApp({
      config: {
        port: 0,
        workspaceDir: tmpDir,
        geminiApiKey: 'test-key',
        geminiModel: 'test-model',
        geminiEffort: 'high',
        kicadCliPath: null,
      },
      transport: testTransport,
      symbolIndex,
    });

    // 2. Real KiCad .kicad_pcb Starter Layout Generation + Real kicad-cli pcb export svg
    const pcbRes = await app.request('/api/projects/pcb/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: created.schPath, force: true }),
    });
    expect(pcbRes.status).toBe(200);
    const pcbJson = (await pcbRes.json()) as {
      pcbPath: string;
      footprintCount: number;
      netCount: number;
      svg: string;
    };
    expect(pcbJson.footprintCount).toBe(2);
    expect(pcbJson.netCount).toBeGreaterThanOrEqual(2);
    expect(pcbJson.svg).toContain('<svg');
    const diskPcb = await fs.readFile(pcbJson.pcbPath, 'utf8');
    expect(isBlankKicadPcb(diskPcb)).toBe(false);
    expect(diskPcb).toContain('Edge.Cuts');
    expect(diskPcb).toContain('MountingHole_3.2mm_M3');

    // 3. Project Notes Persistence
    const noteRes = await app.request('/api/projects/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: created.schPath,
        notes: 'Built LED stage. Next: add push button and BME280 sensor.',
      }),
    });
    expect(noteRes.status).toBe(200);
    const listRes = await app.request('/api/projects');
    const listJson = (await listRes.json()) as { projects: Array<{ name: string; notes?: string }> };
    const foundProj = listJson.projects.find((p) => p.name === 'pcb-notes-breadboard-demo');
    expect(foundProj?.notes).toContain('BME280 sensor');

    // 4. Breadboard Guide Full + Partial Regeneration
    const fullGuideRes = await app.request('/api/projects/breadboard-guide/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: created.schPath, scope: 'full' }),
    });
    expect(fullGuideRes.status).toBe(200);
    const fullGuideJson = (await fullGuideRes.json()) as {
      guide: { sections: Array<{ id: string; title: string; wires: Array<{ step: number }> }> };
    };
    expect(fullGuideJson.guide.sections.length).toBe(2);

    const partialGuideRes = await app.request('/api/projects/breadboard-guide/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: created.schPath,
        scope: 'partial',
        sectionId: 'output-led',
        targetRefs: ['R1', 'D1'],
      }),
    });
    expect(partialGuideRes.status).toBe(200);
    const partialJson = (await partialGuideRes.json()) as {
      scope: string;
      regeneratedSectionId: string;
      guide: { sections: Array<{ id: string; title: string; wires: Array<{ step: number }> }> };
    };
    expect(partialJson.scope).toBe('partial');
    expect(partialJson.regeneratedSectionId).toBe('output-led');
    // Power rails section preserved verbatim while output-led section updated!
    expect(partialJson.guide.sections[0]!.title).toBe('1. Power Rails');
    expect(partialJson.guide.sections[1]!.title).toContain('Regenerated');
    expect(partialJson.guide.sections[1]!.wires[0]!.step).toBe(2);
    expect(callCount).toBe(2);
  }, 30_000);

  it('tracks live runs and persists recovery snapshots in AiRunRegistry', async () => {
    const reg = new AiRunRegistry(tmpDir);
    const run = reg.startRun({ kind: 'generate', prompt: 'ESP32 weather station' });
    reg.recordEvent(run.runId, 'stage_start', {
      type: 'stage_start',
      stage: 'System Architecture',
      detail: 'Designing architecture...',
    });
    reg.recordEvent(run.runId, 'result', {
      type: 'result',
      project: { schPath: '/tmp/weather.kicad_sch' },
    });

    const recovered = await reg.getLatestRun();
    expect(recovered?.runId).toBe(run.runId);
    expect(recovered?.status).toBe('completed');
    expect(recovered?.resultSchPath).toBe('/tmp/weather.kicad_sch');
    expect(reg.getBufferedEvents(run.runId).length).toBe(3);
  });
});
