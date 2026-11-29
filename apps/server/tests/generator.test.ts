import { openKicadProject, SymbolLibraryIndex, type CircuitBlueprint } from '@labware/core';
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
import { createServerApp } from '../src/index.js';

interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

function parseSseStreamText(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const blocks = raw.split(/\n\n+/);
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

/**
 * Deterministic transport stub used ONLY inside automated contract tests to verify
 * SSE ordering, safety gating, bounded repair loop, and R9 diagnostic persistence
 * against real `kicad-cli` ERC and Maker Safety without network flakiness.
 */
class DeterministicContractTransport implements GeminiTransport {
  readonly isConfigured: boolean;
  readonly defaultModel = 'gemini-contract-stub';
  readonly proModel = 'gemini-contract-stub';
  callCount = 0;

  constructor(
    private readonly responses: CircuitBlueprint[],
    opts: { configured?: boolean } = {},
  ) {
    this.isConfigured = opts.configured ?? true;
  }

  async generateStructured<T>(
    _req: StructuredCallRequest<T>,
  ): Promise<{ data: T; meta: GeminiCallMeta }> {
    const idx = Math.min(this.callCount++, this.responses.length - 1);
    return {
      data: this.responses[idx] as unknown as T,
      meta: { model: this.defaultModel, durationMs: 1, retries: 0, toolCallsCount: 0 },
    };
  }

  async generateWithTools<T>(
    req: ToolGroundedCallRequest<T>,
  ): Promise<{ data: T; meta: GeminiCallMeta }> {
    // Exercise a real symbol tool call to verify tool wiring
    await req.toolExecutor.execute('search_symbols', { query: 'Device:R', limit: 3 });
    const idx = Math.min(this.callCount++, this.responses.length - 1);
    return {
      data: this.responses[idx] as unknown as T,
      meta: { model: this.defaultModel, durationMs: 2, retries: 0, toolCallsCount: 1 },
    };
  }
}

describe('Phase 6 · Prompt-to-Schematic Pipeline Contract Tests (Real KiCad ERC)', () => {
  let tmpWorkspace: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-gen-test-'));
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
      geminiModel: 'gemini-3.8-flash',
      geminiProModel: 'gemini-3.8-flash',
      kicadCliPath: null,
      workspaceDir: tmpWorkspace,
    };
  }

  it('declines 230V AC mains prompt upfront with safety_declined and zero LLM calls', async () => {
    const transport = new DeterministicContractTransport([]);
    const { app } = createServerApp({
      config: makeConfig(),
      transport,
      symbolIndex,
    });

    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Dim a 230V AC mains lamp with an ESP32' }),
    });
    expect(res.status).toBe(200);
    const events = parseSseStreamText(await res.text());

    expect(transport.callCount).toBe(0);
    const declined = events.find((e) => e.event === 'safety_declined');
    expect(declined).toBeDefined();
    expect(String(declined?.data.reason)).toMatch(/mains|50V|AC/i);
    expect(events.some((e) => e.event === 'result')).toBe(false);
  });

  it('returns an honest error when GEMINI_API_KEY is not configured (Zero Fake Data)', async () => {
    const transport = new DeterministicContractTransport([], { configured: false });
    const { app } = createServerApp({
      config: makeConfig(),
      transport,
      symbolIndex,
    });

    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Simple 5V LED indicator with resistor' }),
    });
    expect(res.status).toBe(200);
    const events = parseSseStreamText(await res.text());
    const errEv = events.find((e) => e.event === 'error');
    expect(errEv).toBeDefined();
    expect(String(errEv?.data.message)).toContain('GEMINI_API_KEY');
  });

  it('streams ordered SSE events and generates a real 0-ERC voltage divider project on disk', async () => {
    const dividerBlueprint: CircuitBlueprint = {
      projectName: 'divider-12v-to-3v3',
      title: '12V to 3.3V ADC Voltage Divider',
      summary: '27k/10k resistor divider scaling 12V down to 3.24V with a 100nF filter cap.',
      parts: [
        {
          ref: 'R1',
          libId: 'Device:R',
          value: '27k',
          stage: 'input',
          why: 'Upper divider resistor dropping 12V safely.',
        },
        {
          ref: 'R2',
          libId: 'Device:R',
          value: '10k',
          stage: 'input',
          why: 'Lower divider resistor setting ~3.24V output.',
        },
        {
          ref: 'C1',
          libId: 'Device:C',
          value: '100nF',
          stage: 'output',
          why: 'RC low-pass noise filter for ADC stability.',
        },
      ],
      connections: [
        {
          netName: '+12V',
          isPowerRail: true,
          powerLibId: 'power:+12V',
          pins: [{ ref: 'R1', pin: '1' }],
        },
        {
          netName: 'ADC_OUT',
          isPowerRail: false,
          pins: [
            { ref: 'R1', pin: '2' },
            { ref: 'R2', pin: '1' },
            { ref: 'C1', pin: '1' },
          ],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [
            { ref: 'R2', pin: '2' },
            { ref: 'C1', pin: '2' },
          ],
        },
      ],
      noConnects: [],
    };

    const transport = new DeterministicContractTransport([dividerBlueprint]);
    const { app } = createServerApp({
      config: makeConfig(),
      transport,
      symbolIndex,
    });

    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Voltage divider from 12V to 3.3V for an ADC input' }),
    });
    expect(res.status).toBe(200);
    const events = parseSseStreamText(await res.text());

    expect(events[0]?.event).toBe('run_started');
    expect(events[1]?.event).toBe('stage_start');
    const resultEv = events.at(-1);
    expect(resultEv?.event).toBe('result');

    const validation = resultEv?.data.validation as {
      errorCount: number;
      kicadErcErrorCount: number;
      makerSafetyErrorCount: number;
    };
    expect(validation.errorCount).toBe(0);
    expect(validation.kicadErcErrorCount).toBe(0);
    expect(validation.makerSafetyErrorCount).toBe(0);

    const svg = resultEv?.data.svg as { files: Array<{ svg: string }> };
    expect(svg.files.length).toBeGreaterThanOrEqual(1);
    expect(svg.files[0]?.svg).toContain('<svg');
  }, 30_000);

  it('catches MAKER_LED_NO_RESISTOR via real validation and repairs it cleanly in 1 repair attempt', async () => {
    const brokenLed: CircuitBlueprint = {
      projectName: 'led-repair-test',
      title: '5V LED Indicator',
      summary: 'Broken attempt missing series resistor.',
      parts: [
        {
          ref: 'D1',
          libId: 'Device:LED',
          value: 'LED_Red',
          stage: 'output',
          why: 'Red indicator LED.',
        },
      ],
      connections: [
        {
          netName: '+5V',
          isPowerRail: true,
          powerLibId: 'power:+5V',
          pins: [{ ref: 'D1', pin: '2' }],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [{ ref: 'D1', pin: '1' }],
        },
      ],
      noConnects: [],
    };

    const fixedLed: CircuitBlueprint = {
      projectName: 'led-repair-test',
      title: '5V LED Indicator (Repaired)',
      summary: 'Added 330 ohm series current-limiting resistor.',
      parts: [
        {
          ref: 'R1',
          libId: 'Device:R',
          value: '330',
          stage: 'driver',
          why: 'Current-limiting resistor for 5V red LED (~9mA).',
        },
        {
          ref: 'D1',
          libId: 'Device:LED',
          value: 'LED_Red',
          stage: 'output',
          why: 'Red indicator LED.',
        },
      ],
      connections: [
        {
          netName: '+5V',
          isPowerRail: true,
          powerLibId: 'power:+5V',
          pins: [{ ref: 'R1', pin: '1' }],
        },
        {
          netName: 'LED_ANODE',
          isPowerRail: false,
          pins: [
            { ref: 'R1', pin: '2' },
            { ref: 'D1', pin: '2' },
          ],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [{ ref: 'D1', pin: '1' }],
        },
      ],
      noConnects: [],
    };

    const transport = new DeterministicContractTransport([brokenLed, fixedLed]);
    const { app } = createServerApp({
      config: makeConfig(),
      transport,
      symbolIndex,
    });

    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '5V red status LED indicator' }),
    });
    const events = parseSseStreamText(await res.text());

    const repairEv = events.find((e) => e.event === 'repair_attempt');
    expect(repairEv).toBeDefined();
    expect(String(repairEv?.data.summary)).toContain('MAKER_LED_NO_RESISTOR');

    const resultEv = events.at(-1);
    expect(resultEv?.event).toBe('result');
    const telemetry = resultEv?.data.telemetry as {
      repairAttempts: number;
      initialErrorCount: number;
      finalErrorCount: number;
    };
    expect(telemetry.initialErrorCount).toBeGreaterThanOrEqual(1);
    expect(telemetry.repairAttempts).toBe(1);
    expect(telemetry.finalErrorCount).toBe(0);
  }, 30_000);

  it('persists unresolved part diagnostics on disk after repeated failed repair (R9 guarantee)', async () => {
    const unresolvedBlueprint: CircuitBlueprint = {
      projectName: 'r9-tp102-unresolved',
      title: 'Unresolved TP102 Test',
      summary: 'References non-existent TP102 part.',
      parts: [
        {
          ref: 'U1',
          libId: 'LabWare_Maker:TP102-Unknown',
          value: 'TP102',
          stage: 'power',
          why: 'Unresolved part that fails repair.',
        },
        {
          ref: 'R1',
          libId: 'Device:R',
          value: '10k',
          stage: 'input',
          why: 'Valid resistor.',
        },
      ],
      connections: [
        {
          netName: '+5V',
          isPowerRail: true,
          powerLibId: 'power:+5V',
          pins: [{ ref: 'R1', pin: '1' }],
        },
        {
          netName: 'GND',
          isPowerRail: true,
          powerLibId: 'power:GND',
          pins: [{ ref: 'R1', pin: '2' }],
        },
      ],
      noConnects: [],
    };

    const transport = new DeterministicContractTransport([unresolvedBlueprint]);
    const { app } = createServerApp({
      config: makeConfig(),
      transport,
      symbolIndex,
    });

    const res = await app.request('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Build a TP102 regulator circuit' }),
    });
    const events = parseSseStreamText(await res.text());
    const resultEv = events.at(-1);
    expect(resultEv?.event).toBe('result');

    const validation = resultEv?.data.validation as {
      errorCount: number;
      persistentErrorCount: number;
      findings: Array<{ code: string }>;
    };
    expect(validation.persistentErrorCount).toBeGreaterThanOrEqual(1);
    expect(validation.errorCount).toBeGreaterThanOrEqual(1);
    expect(validation.findings.some((f) => f.code === 'SYNTHESIS_UNRESOLVED_PART')).toBe(true);

    // Re-opening from disk must still surface the persisted R9 diagnostic
    const project = resultEv?.data.project as { schPath: string };
    const reopened = await openKicadProject(project.schPath);
    expect(reopened.state.diagnostics.some((d) => d.code === 'SYNTHESIS_UNRESOLVED_PART')).toBe(true);
  }, 45_000);
});
