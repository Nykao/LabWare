import {
  commitSchematicWrite,
  compileBlueprintToSchematic,
  createKicadProject,
  evaluateKicadCompatibility,
  runUnifiedValidation,
  SymbolLibraryIndex,
  type CircuitBlueprint,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerConfig } from '../src/config.js';
import type {
  GeminiCallMeta,
  GeminiTransport,
  StructuredCallRequest,
  ToolGroundedCallRequest,
} from '../src/gemini/client.js';
import { fetchSpecUrlExcerpt } from '../src/generator/inputIngestion.js';
import { createServerApp } from '../src/index.js';

describe('Post-v2.1 Roadmap Modules · Compatibility, Model/Effort, Multimodal/BOM, Wiring Polish & Firmware/PCB', () => {
  let tmpWorkspace: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-roadmap-test-'));
    symbolIndex = await SymbolLibraryIndex.build();
  }, 30_000);

  afterAll(async () => {
    if (tmpWorkspace) {
      await fs.rm(tmpWorkspace, { recursive: true, force: true }).catch(() => {});
    }
  });

  function makeConfig(): ServerConfig {
    return {
      port: 8787,
      geminiApiKey: null,
      geminiModel: 'gemini-3-flash-preview',
      geminiProModel: 'gemini-3-flash-preview',
      kicadCliPath: null,
      workspaceDir: tmpWorkspace,
    };
  }

  it('evaluates KiCad version compatibility cleanly across versions 8, 9, 10, 11, and missing', () => {
    expect(evaluateKicadCompatibility(null).compatibility).toBe('missing');
    expect(evaluateKicadCompatibility('8.0.6').compatibility).toBe('too-old');
    expect(evaluateKicadCompatibility('9.0.2').compatibility).toBe('supported');
    expect(evaluateKicadCompatibility('10.0.6').compatibility).toBe('supported');
    expect(evaluateKicadCompatibility('11.0.0').compatibility).toBe('untested-newer');
  });

  it('blocks private/localhost URLs and non-http protocols in spec URL ingestion (SSRF guard)', async () => {
    await expect(fetchSpecUrlExcerpt('http://127.0.0.1:8787/api/health')).rejects.toThrow(
      /blocked|private/i,
    );
    await expect(fetchSpecUrlExcerpt('http://localhost/secret')).rejects.toThrow(
      /blocked|private/i,
    );
    await expect(fetchSpecUrlExcerpt('file:///etc/passwd')).rejects.toThrow(/http/i);
  });

  it('exposes curated Gemini models & efforts via GET /api/models and forwards overrides + BOM + image attachment', async () => {
    let capturedModel: string | undefined;
    let capturedEffort: string | undefined;
    let capturedPrompt = '';
    let capturedAttachmentCount = 0;

    const spyBlueprint: CircuitBlueprint = {
      projectName: 'bom-multimodal-test',
      title: 'BOM & Image Circuit',
      summary: 'Simple divider honoring model/effort/BOM/image.',
      parts: [
        { ref: 'R1', libId: 'Device:R', value: '10k', stage: 'input', why: 'From user BOM' },
        { ref: 'R2', libId: 'Device:R', value: '10k', stage: 'input', why: 'From user BOM' },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'R1', pin: '1' }] },
        { netName: 'MID', isPowerRail: false, pins: [{ ref: 'R1', pin: '2' }, { ref: 'R2', pin: '1' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'R2', pin: '2' }] },
      ],
      noConnects: [],
    };

    const spyTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'gemini-3-flash-preview',
      proModel: 'gemini-3-flash-preview',
      async generateStructured<T>(req: StructuredCallRequest<T>): Promise<{ data: T; meta: GeminiCallMeta }> {
        return {
          data: spyBlueprint as unknown as T,
          meta: { model: req.modelOverride ?? 'gemini-3-flash-preview', durationMs: 1, retries: 0, toolCallsCount: 0 },
        };
      },
      async generateWithTools<T>(req: ToolGroundedCallRequest<T>): Promise<{ data: T; meta: GeminiCallMeta }> {
        capturedModel = req.modelOverride;
        capturedEffort = req.effort;
        capturedPrompt = req.prompt;
        capturedAttachmentCount = req.attachments?.length ?? 0;
        return {
          data: spyBlueprint as unknown as T,
          meta: { model: req.modelOverride ?? 'gemini-3-flash-preview', durationMs: 2, retries: 0, toolCallsCount: 0 },
        };
      },
    };

    const { app } = createServerApp({ config: makeConfig(), transport: spyTransport, symbolIndex });

    const modelsRes = await app.request('/api/models');
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as {
      defaultModel: string;
      models: Array<{ id: string }>;
      efforts: Array<{ id: string }>;
    };
    expect(modelsJson.defaultModel).toBe('gemini-3-flash-preview');
    expect(modelsJson.models.length).toBeGreaterThanOrEqual(4);
    expect(modelsJson.efforts.map((e) => e.id)).toEqual(['minimal', 'low', 'medium', 'high']);

    const genRes = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Build a 2.5V reference divider from my BOM',
        model: 'gemini-3.5-flash',
        effort: 'medium',
        bomText: '2x 10k 1% resistor',
        image: { mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=', name: 'ref.png' },
      }),
    });
    expect(genRes.status).toBe(200);
    const text = await genRes.text();
    expect(text).toContain('event: result');
    expect(capturedModel).toBe('gemini-3.5-flash');
    expect(capturedEffort).toBe('medium');
    expect(capturedPrompt).toContain('2x 10k 1% resistor');
    expect(capturedAttachmentCount).toBe(1);
  }, 30_000);

  it('jogs tight-header SSD1306 GND cleanly below SDA with 0 ERC, generates pin-accurate MCU firmware, and produces PCB stackup options', async () => {
    const trackerBlueprint: CircuitBlueprint = {
      projectName: 'esp32-oled-handoff',
      title: 'ESP32 OLED Tracker',
      summary: 'ESP32 DevKit V1 + SSD1306 OLED + 330 ohm status LED + 100nF cap.',
      parts: [
        { ref: 'C1', libId: 'Device:C', value: '100nF', stage: 'power', why: '3.3V decoupling' },
        { ref: 'U1', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', value: 'ESP32-DevKit-V1', stage: 'control', why: 'Wi-Fi MCU' },
        { ref: 'U2', libId: 'LabWare_Maker:SSD1306-OLED-I2C', value: 'SSD1306', stage: 'output', why: 'I2C OLED' },
        { ref: 'R1', libId: 'Device:R', value: '330', stage: 'driver', why: 'LED current limiter' },
        { ref: 'D1', libId: 'Device:LED', value: 'LED_Blue', stage: 'output', why: 'Status LED' },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: 'VIN' }] },
        {
          netName: '+3V3',
          isPowerRail: true,
          powerLibId: 'power:+3V3',
          pins: [{ ref: 'U1', pin: '3V3' }, { ref: 'U2', pin: 'VCC' }, { ref: 'C1', pin: '1' }],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [
            { ref: 'U1', pin: 'GND' },
            { ref: 'U2', pin: 'GND' },
            { ref: 'C1', pin: '2' },
            { ref: 'D1', pin: '1' },
          ],
        },
        { netName: 'I2C_SDA', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO21_SDA' }, { ref: 'U2', pin: 'SDA' }] },
        { netName: 'I2C_SCL', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO22_SCL' }, { ref: 'U2', pin: 'SCL' }] },
        { netName: 'LED_CTRL', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO2' }, { ref: 'R1', pin: '1' }] },
        { netName: 'LED_ANODE', isPowerRail: false, pins: [{ ref: 'R1', pin: '2' }, { ref: 'D1', pin: '2' }] },
      ],
      noConnects: [],
    };

    const created = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name: trackerBlueprint.projectName,
      title: trackerBlueprint.title,
    });
    const compiled = await compileBlueprintToSchematic(trackerBlueprint, symbolIndex, {
      projectName: trackerBlueprint.projectName,
    });
    expect(compiled.diagnostics).toHaveLength(0);

    await commitSchematicWrite({
      schPath: created.schPath,
      newSource: compiled.source,
      expectedSha256: created.sha256,
      source: 'ai-generate',
      summary: trackerBlueprint.title,
    });

    const val = await runUnifiedValidation(created.schPath);
    expect(val.errorCount).toBe(0);

    const { app } = createServerApp({ config: makeConfig(), symbolIndex });

    // 1. MCU Firmware Starter (Arduino + MicroPython + pins.h)
    const fwRes = await app.request('/api/projects/firmware-starter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: created.schPath, framework: 'arduino' }),
    });
    expect(fwRes.status).toBe(200);
    const fw = (await fwRes.json()) as { mcu: { family: string }; code: string; filename: string };
    expect(fw.mcu.family).toBe('esp32');
    expect(fw.filename).toMatch(/\.ino$/);
    expect(fw.code).toContain('PIN_I2C_SDA 21');
    expect(fw.code).toContain('PIN_I2C_SCL 22');
    expect(fw.code).toContain('Wire.begin');

    const pyRes = await app.request('/api/projects/firmware-starter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: created.schPath, framework: 'micropython' }),
    });
    expect(pyRes.status).toBe(200);
    const py = (await pyRes.json()) as { code: string; filename: string };
    expect(py.filename).toBe('main.py');
    expect(py.code).toContain('PIN_I2C_SDA = 21');

    // 2. PCB Stackup & Board Advisor
    const pcbRes = await app.request('/api/projects/pcb-advisor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: created.schPath }),
    });
    expect(pcbRes.status).toBe(200);
    const pcb = (await pcbRes.json()) as {
      summary: { hasWirelessMcu: boolean; hasI2cBus: boolean; componentCount: number };
      options: Array<{ layers: number; title: string }>;
    };
    expect(pcb.summary.hasWirelessMcu).toBe(true);
    expect(pcb.summary.hasI2cBus).toBe(true);
    expect(pcb.summary.componentCount).toBe(5);
    expect(pcb.options).toHaveLength(3);
  }, 30_000);
});
