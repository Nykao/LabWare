import {
  compileBlueprintToSchematic,
  createKicadProject,
  SymbolLibraryIndex,
  type CircuitBlueprint,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ThinkingLevel } from '@google/genai';
import type { ServerConfig } from '../src/config.js';
import {
  GoogleGenAiTransport,
  resolveThinkingConfigForModel,
  type GeminiTransport,
} from '../src/gemini/client.js';
import { createServerApp } from '../src/index.js';

describe('notes.md v2.2 Features · Multi-File Projects, Board Placement, Settings/Rules & Safe Terminal', () => {
  let tmpWorkspace: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-notes-v22-'));
    symbolIndex = await SymbolLibraryIndex.build();
  }, 30_000);

  afterAll(async () => {
    await fs.rm(tmpWorkspace, { recursive: true, force: true }).catch(() => {});
  });

  function makeConfig(): ServerConfig {
    return {
      port: 0,
      host: '127.0.0.1',
      workspaceDir: tmpWorkspace,
      kicadCliPath: null,
      geminiApiKey: 'AIzaSyTestEnvKey1234567890',
      geminiModel: 'gemini-3-flash-preview',
      geminiProModel: 'gemini-3.1-pro-preview',
    };
  }

  it('supports multiple schematics and PCBs inside a single KiCad project folder (notes.md #43)', async () => {
    const { app } = createServerApp({ config: makeConfig(), symbolIndex });

    // Create base project
    const createRes = await app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'weather-station' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      project: { projectDir: string; schPath: string };
    };

    // Add a 2nd schematic inside the same project
    const addSchRes = await app.request('/api/projects/schematics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectDir: created.project.projectDir, name: 'power-stage' }),
    });
    expect(addSchRes.status).toBe(201);
    const addedSch = (await addSchRes.json()) as {
      project: { name: string; schPath: string };
      validation: { errorCount: number };
    };
    expect(addedSch.project.name).toBe('power-stage');
    expect(addedSch.validation.errorCount).toBe(0);

    // Add a real native .kicad_pcb inside the same project
    const addPcbRes = await app.request('/api/projects/pcbs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectDir: created.project.projectDir, name: 'main-board' }),
    });
    expect(addPcbRes.status).toBe(201);
    const addedPcb = (await addPcbRes.json()) as { name: string; pcbPath: string };
    expect(addedPcb.name).toBe('main-board');
    const pcbContent = await fs.readFile(addedPcb.pcbPath, 'utf8');
    expect(pcbContent).toContain('(kicad_pcb');
    expect(pcbContent).toContain('(44 "Edge.Cuts" user)');

    // List workspace projects and confirm both schematics + PCB are enumerated
    const listRes = await app.request('/api/projects');
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      projects: Array<{
        name: string;
        schematics: Array<{ name: string }>;
        pcbs: Array<{ name: string }>;
      }>;
    };
    const proj = listData.projects.find((p) => p.name === 'weather-station');
    expect(proj).toBeTruthy();
    expect(proj!.schematics.map((s) => s.name)).toEqual(['weather-station', 'power-stage']);
    expect(proj!.pcbs.map((p) => p.name)).toEqual(['main-board']);
  });

  it('computes real netlist-grounded 2D board component placement with RF keepout & ratsnest (notes.md #40)', async () => {
    const proj = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name: 'placement-demo',
    });

    const bp: CircuitBlueprint = {
      projectName: 'placement-demo',
      title: 'ESP32 OLED Status Monitor',
      summary: 'ESP32 DevKit + SSD1306 OLED + 100nF cap + 330R LED',
      parts: [
        { ref: 'U1', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', value: 'ESP32-DevKit-V1', stage: 'control', why: 'MCU' },
        { ref: 'U2', libId: 'LabWare_Maker:SSD1306-OLED-I2C', value: 'SSD1306', stage: 'output', why: 'OLED' },
        { ref: 'C1', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling' },
        { ref: 'R1', libId: 'Device:R', value: '330', stage: 'driver', why: 'LED limit' },
        { ref: 'D1', libId: 'Device:LED', value: 'LED_Green', stage: 'output', why: 'Status' },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: 'VIN' }] },
        { netName: '+3V3', isPowerRail: true, powerLibId: 'power:+3V3', pins: [{ ref: 'U1', pin: '3V3' }, { ref: 'U2', pin: 'VCC' }, { ref: 'C1', pin: '1' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'U1', pin: 'GND' }, { ref: 'U2', pin: 'GND' }, { ref: 'C1', pin: '2' }, { ref: 'D1', pin: '1' }] },
        { netName: 'I2C_SCL', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO22_SCL' }, { ref: 'U2', pin: 'SCL' }] },
        { netName: 'I2C_SDA', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO21_SDA' }, { ref: 'U2', pin: 'SDA' }] },
        { netName: 'LED_GPIO', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO4' }, { ref: 'R1', pin: '1' }] },
        { netName: 'LED_ANODE', isPowerRail: false, pins: [{ ref: 'R1', pin: '2' }, { ref: 'D1', pin: '2' }] },
      ],
      noConnects: [],
    };

    const compiled = await compileBlueprintToSchematic(bp, symbolIndex);
    await fs.writeFile(proj.schPath, compiled.source, 'utf8');

    const { app } = createServerApp({ config: makeConfig(), symbolIndex });
    const res = await app.request('/api/projects/board-placement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: proj.schPath }),
    });
    expect(res.status).toBe(200);
    const layout = (await res.json()) as {
      boardWidthMm: number;
      boardHeightMm: number;
      components: Array<{ ref: string; zone: string; xMm: number; yMm: number; nets: string[] }>;
      ratsnest: Array<{ netName: string; fromRef: string; toRef: string }>;
      keepouts: Array<{ label: string }>;
    };
    expect(layout.boardWidthMm).toBeGreaterThanOrEqual(70);
    expect(layout.boardHeightMm).toBeGreaterThanOrEqual(50);
    expect(layout.components.map((c) => c.ref).sort()).toEqual(['C1', 'D1', 'R1', 'U1', 'U2']);
    expect(layout.keepouts.some((k) => k.label.includes('RF Antenna Keepout'))).toBe(true);
    expect(layout.ratsnest.some((r) => r.netName === 'I2C_SDA' || r.netName === 'I2C_SCL')).toBe(true);
  });

  it('masks and updates runtime LLM API keys cleanly via /api/settings (notes.md #31)', async () => {
    const cfg = makeConfig();
    const realTransport = new GoogleGenAiTransport(cfg);
    const { app } = createServerApp({ config: cfg, transport: realTransport, symbolIndex });

    const initialRes = await app.request('/api/settings');
    expect(initialRes.status).toBe(200);
    const initial = (await initialRes.json()) as {
      llm: { configured: boolean; source: string; maskedKey: string };
    };
    expect(initial.llm.configured).toBe(true);
    expect(initial.llm.source).toBe('env');
    expect(initial.llm.maskedKey).not.toContain('TestEnvKey');
    expect(initial.llm.maskedKey).toContain('••••');

    // Override with custom key
    const setRes = await app.request('/api/settings/api-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini', apiKey: 'AIzaSyCustomUserKey987654321' }),
    });
    expect(setRes.status).toBe(200);
    const updated = (await setRes.json()) as {
      llm: { source: string; maskedKey: string };
    };
    expect(updated.llm.source).toBe('custom');
    expect(updated.llm.maskedKey).toBe('AIza••••4321');

    // Clear back to .env default
    const clearRes = await app.request('/api/settings/api-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'gemini', clear: true }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = (await clearRes.json()) as { llm: { source: string } };
    expect(cleared.llm.source).toBe('env');
  });

  it('forwards advanced custom schematic rules into generation prompts (notes.md #36)', async () => {
    let capturedPrompt = '';
    const spyTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'gemini-3-flash-preview',
      proModel: 'gemini-3.1-pro-preview',
      async generateStructured() {
        throw new Error('Unexpected generateStructured call');
      },
      async generateWithTools(req) {
        capturedPrompt = req.prompt;
        const bp: CircuitBlueprint = {
          projectName: 'rules-divider',
          title: 'Custom Rules Divider',
          summary: 'Simple divider honoring custom rules',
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
        return {
          data: bp as never,
          meta: { model: 'test-spy', durationMs: 5, retries: 0, toolCallsCount: 0 },
        };
      },
    };

    const { app } = createServerApp({ config: makeConfig(), transport: spyTransport, symbolIndex });
    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '12V to 3.3V divider',
        customRules: 'Hide Footprint labels and group power rails cleanly.',
      }),
    });
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).toContain('event: result');
    expect(capturedPrompt).toContain('USER SCHEMATIC STYLE & GROUPING RULES');
    expect(capturedPrompt).toContain('Hide Footprint labels');
  });

  it('executes allowlisted real kicad-cli commands and blocks unsafe commands/traversal in /api/terminal/run (notes.md #8)', async () => {
    const { app } = createServerApp({ config: makeConfig(), symbolIndex });

    const verRes = await app.request('/api/terminal/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'kicad-cli --version' }),
    });
    expect(verRes.status).toBe(200);
    const verData = (await verRes.json()) as { exitCode: number; stdout: string };
    expect(verData.exitCode).toBe(0);
    expect(verData.stdout).toMatch(/\d+\.\d+/);

    // Block disallowed destructive binary
    const blockedRes = await app.request('/api/terminal/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'rm -rf /tmp/anything' }),
    });
    const blocked = (await blockedRes.json()) as { exitCode: number; stderr: string };
    expect(blocked.exitCode).toBe(126);
    expect(blocked.stderr).toContain('not in the safe LabWare terminal allowlist');

    // Block path traversal outside workspace
    const travRes = await app.request('/api/terminal/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'cat ../../etc/passwd' }),
    });
    const trav = (await travRes.json()) as { exitCode: number; stderr: string };
    expect(trav.exitCode).toBe(126);
    expect(trav.stderr).toContain('outside the LabWare workspace');
  });

  it('lists Gemini 4 Hydrogen and Gemini 4 lineup in GET /api/models with high default effort and safe Gemini 4 thinkingConfig', async () => {
    const cfg: ServerConfig = {
      ...makeConfig(),
      geminiModel: 'gemini-4-hydrogen',
      geminiProModel: 'gemini-4-hydrogen',
    };
    const { app } = createServerApp({ config: cfg, symbolIndex });
    const res = await app.request('/api/models');
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      defaultModel: string;
      defaultEffort: string;
      models: Array<{ id: string }>;
    };
    expect(data.defaultModel).toBe('gemini-4-hydrogen');
    expect(data.defaultEffort).toBe('high');
    const ids = data.models.map((m) => m.id);
    expect(ids[0]).toBe('gemini-4-hydrogen');
    expect(ids).toContain('gemini-4-carbon');
    expect(ids).toContain('gemini-4-argon');
    expect(ids).toContain('gemini-4-neon');

    // Gemini 4 maps MINIMAL -> LOW (preventing 400 errors) and preserves HIGH
    expect(
      resolveThinkingConfigForModel('gemini-4-hydrogen', { thinkingLevel: ThinkingLevel.MINIMAL }),
    ).toEqual({ thinkingLevel: ThinkingLevel.LOW });
    expect(
      resolveThinkingConfigForModel('gemini-4-hydrogen', { thinkingLevel: ThinkingLevel.HIGH }),
    ).toEqual({ thinkingLevel: ThinkingLevel.HIGH });
    expect(
      resolveThinkingConfigForModel('gemini-3-flash-preview', { thinkingLevel: ThinkingLevel.MINIMAL }),
    ).toEqual({ thinkingLevel: ThinkingLevel.MINIMAL });
  });
});
