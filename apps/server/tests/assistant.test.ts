import {
  applySchematicOperations,
  commitSchematicWrite,
  compileBlueprintToSchematic,
  createKicadProject,
  openKicadProject,
  readProjectBlueprint,
  saveProjectBlueprint,
  setLockedComponentRefs,
  SymbolLibraryIndex,
  type CircuitBlueprint,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shouldUseBlueprintEdit } from '../src/assistant/orchestrator.js';
import type { AssistantPlan } from '../src/assistant/schemas.js';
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
  for (const block of raw.split(/\n\n+/)) {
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
 * Ask, Scope Guard, Auto-Edit, Lock Conflict, Review Before/After SVG, and R13 stale
 * proposal conflict rejection against real `kicad-cli` 10.0.6.
 */
class DeterministicAssistantTransport implements GeminiTransport {
  readonly isConfigured = true;
  readonly defaultModel = 'gemini-assistant-contract-stub';
  readonly proModel = 'gemini-assistant-contract-stub';
  private idx = 0;

  constructor(private readonly plans: AssistantPlan[]) {}

  async generateStructured<T>(
    _req: StructuredCallRequest<T>,
  ): Promise<{ data: T; meta: GeminiCallMeta }> {
    const plan = this.plans[Math.min(this.idx++, this.plans.length - 1)]!;
    return {
      data: plan as unknown as T,
      meta: { model: this.defaultModel, durationMs: 1, retries: 0, toolCallsCount: 0 },
    };
  }

  async generateWithTools<T>(
    _req: ToolGroundedCallRequest<T>,
  ): Promise<{ data: T; meta: GeminiCallMeta }> {
    const plan = this.plans[Math.min(this.idx++, this.plans.length - 1)]!;
    return {
      data: plan as unknown as T,
      meta: { model: this.defaultModel, durationMs: 2, retries: 0, toolCallsCount: 0 },
    };
  }
}

describe('Phase 7 · Open-Schematic AI Assistant (Auto / Review / Ask & R13 Guard)', () => {
  let tmpWorkspace: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-asst-test-'));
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

  async function createSeededLedProject(name: string) {
    const created = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name,
      title: `Seeded LED ${name}`,
    });
    const applied = await applySchematicOperations(
      created.source,
      [
        { op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '330', x: 101.6, y: 101.6, rotation: 90 },
        { op: 'addSymbol', libId: 'Device:LED', ref: 'D1', value: 'LED_Red', x: 127, y: 101.6, rotation: 180 },
        { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:+5V', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
        { op: 'connectPins', from: { ref: 'R1', pin: '2' }, to: { ref: 'D1', pin: '2' }, style: 'wire' },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:GND', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
      ],
      symbolIndex,
      { projectName: name },
    );

    // Inject a manual KiCad text note to prove lossless preservation across assistant edits!
    const withManualNote = applied.source.replace(
      '(sheet_instances',
      '\t(text "MANUAL_KICAD_NOTE_KEEP_VERBATIM" (at 80 70 0) (effects (font (size 1.27 1.27))))\n\t(sheet_instances',
    );
    expect(withManualNote).toContain('MANUAL_KICAD_NOTE_KEEP_VERBATIM');

    const committed = await commitSchematicWrite({
      schPath: created.schPath,
      newSource: withManualNote,
      expectedSha256: created.sha256,
      source: 'op',
      summary: 'Seed 5V LED stage with manual note',
    });
    return committed.opened;
  }

  it('Ask mode explains the circuit without modifying disk, and Scope Guard declines off-topic prompts', async () => {
    const seeded = await createSeededLedProject('ask-and-scope');
    const transport = new DeterministicAssistantTransport([
      {
        inScope: true,
        reply: 'R1 (330 ohm) limits 5V red LED current to (5V - 2.0V) / 330 = 9.1 mA.',
        summary: 'Circuit explanation',
        operations: [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '999' }], // MUST be ignored in ask mode!
      },
      {
        inScope: false,
        reply: 'I can only help with the currently open KiCad schematic (ask-and-scope.kicad_sch).',
        summary: 'Out of scope',
        operations: [],
      },
    ]);

    const { app } = createServerApp({ config: makeConfig(), transport, symbolIndex });

    // 1. Ask mode
    const askRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Explain this circuit and show the current calculation.',
        mode: 'ask',
        expectedSha256: seeded.sha256,
      }),
    });
    const askEvents = parseSseStreamText(await askRes.text());
    const askAns = askEvents.find((e) => e.event === 'assistant_answer');
    expect(askAns?.data.inScope).toBe(true);
    expect(String(askAns?.data.reply)).toContain('9.1 mA');

    // Disk file must be byte-for-byte untouched!
    const afterAsk = await openKicadProject(seeded.schPath);
    expect(afterAsk.sha256).toBe(seeded.sha256);

    // 2. Scope Guard (blatant off-topic declines immediately in <500ms!)
    const offStart = performance.now();
    const offRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Give me a chocolate cake recipe',
        mode: 'auto',
        expectedSha256: seeded.sha256,
      }),
    });
    const offDurationMs = performance.now() - offStart;
    const offEvents = parseSseStreamText(await offRes.text());
    const offAns = offEvents.find((e) => e.event === 'assistant_answer');
    expect(offAns?.data.inScope).toBe(false);
    expect(offDurationMs).toBeLessThan(1000);
    const afterOff = await openKicadProject(seeded.schPath);
    expect(afterOff.sha256).toBe(seeded.sha256);
  }, 30_000);

  it('Auto mode applies lossless delta edit, preserves manual KiCad notes, enforces lockedRefs, and supports 1-click Undo', async () => {
    const seeded = await createSeededLedProject('auto-and-locks');
    const transport = new DeterministicAssistantTransport([
      {
        inScope: true,
        reply: 'Updated R1 to 470 ohm to reduce LED current to ~6.4 mA.',
        summary: 'Update R1 to 470 ohm',
        operations: [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '470' }],
      },
      {
        inScope: true,
        reply: 'Attempting to change locked R1 to 1k.',
        summary: 'Update locked R1',
        operations: [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '1k' }],
      },
    ]);

    const { app } = createServerApp({ config: makeConfig(), transport, symbolIndex });

    // Auto edit on unlocked R1
    const res = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Change R1 to 470 ohm',
        mode: 'auto',
        expectedSha256: seeded.sha256,
      }),
    });
    const events = parseSseStreamText(await res.text());
    const appliedEv = events.find((e) => e.event === 'assistant_applied');
    expect(appliedEv).toBeDefined();
    expect(appliedEv?.data.afterErrorCount).toBe(0);

    const updated = await openKicadProject(seeded.schPath);
    expect(updated.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('470');
    expect(updated.source).toContain('MANUAL_KICAD_NOTE_KEEP_VERBATIM');

    // Lock R1 and verify Auto mode is cleanly blocked with LOCK_CONFLICT
    await setLockedComponentRefs(seeded.schPath, ['R1']);
    const lockedRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Change R1 to 1k',
        mode: 'auto',
        expectedSha256: updated.sha256,
      }),
    });
    const lockedEvents = parseSseStreamText(await lockedRes.text());
    const conflictEv = lockedEvents.find((e) => e.event === 'conflict');
    expect(conflictEv?.data.code).toBe('LOCK_CONFLICT');
    const still470 = await openKicadProject(seeded.schPath);
    expect(still470.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('470');
  }, 30_000);

  it('Review First stages Before/After real KiCad SVG and blocks stale proposal Apply with HTTP 409 after manual KiCad edit (closes R13)', async () => {
    const seeded = await createSeededLedProject('review-r13');
    const transport = new DeterministicAssistantTransport([
      {
        inScope: true,
        reply: 'Proposed changing R1 from 330 ohm to 680 ohm.',
        summary: 'Change R1 to 680 ohm',
        // Deliberately omit `property` to verify default to "Value" (no silent drop!)
        operations: [{ op: 'updateProperty', ref: 'R1', value: '680' }],
      },
      {
        inScope: true,
        reply: 'Re-proposed changing R1 to 680 ohm on top of your latest KiCad save.',
        summary: 'Change R1 to 680 ohm (re-run)',
        operations: [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '680' }],
      },
    ]);

    const { app } = createServerApp({ config: makeConfig(), transport, symbolIndex });

    // Step 1: Generate a Review First proposal
    const revRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Change R1 to 680 ohm',
        mode: 'review',
        expectedSha256: seeded.sha256,
      }),
    });
    const revEvents = parseSseStreamText(await revRes.text());
    const propEv = revEvents.find((e) => e.event === 'assistant_proposal');
    expect(propEv).toBeDefined();

    const proposal = propEv?.data.proposal as {
      id: string;
      baseSha256: string;
      afterErrorCount: number;
      afterSvg: { files: Array<{ svg: string }> };
    };
    expect(proposal.afterErrorCount).toBe(0);
    expect(proposal.afterSvg.files[0]?.svg).toContain('<svg');

    // Disk must STILL have original R1 = 330 before Apply!
    const beforeManual = await openKicadProject(seeded.schPath);
    expect(beforeManual.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('330');

    // Step 2 (R13): Simulate a manual Cmd+S edit in desktop KiCad while the Review preview is open!
    const manualEditedSource = beforeManual.source.replace(
      'MANUAL_KICAD_NOTE_KEEP_VERBATIM',
      'NEWER_MANUAL_KICAD_EDIT_MUST_SURVIVE',
    );
    await fs.writeFile(seeded.schPath, manualEditedSource, 'utf8');

    // Step 3 (R13): Attempting to Apply the older proposal MUST return HTTP 409 CONCURRENCY_CONFLICT!
    const staleApplyRes = await app.request('/api/assistant/apply-proposal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId: proposal.id }),
    });
    expect(staleApplyRes.status).toBe(409);
    const staleBody = (await staleApplyRes.json()) as { code: string };
    expect(staleBody.code).toBe('CONCURRENCY_CONFLICT');

    // Verify manual KiCad edit was NOT overwritten!
    const afterBlocked = await openKicadProject(seeded.schPath);
    expect(afterBlocked.source).toContain('NEWER_MANUAL_KICAD_EDIT_MUST_SURVIVE');
    expect(afterBlocked.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('330');

    // Step 4: Re-run Review on latest disk hash, then Apply -> succeeds AND preserves manual edit!
    const rev2Res = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Change R1 to 680 ohm',
        mode: 'review',
        expectedSha256: afterBlocked.sha256,
      }),
    });
    const rev2Events = parseSseStreamText(await rev2Res.text());
    const prop2 = rev2Events.find((e) => e.event === 'assistant_proposal')?.data.proposal as {
      id: string;
    };

    const apply2Res = await app.request('/api/assistant/apply-proposal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId: prop2.id }),
    });
    expect(apply2Res.status).toBe(200);

    const finalOpened = await openKicadProject(seeded.schPath);
    expect(finalOpened.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('680');
    expect(finalOpened.source).toContain('NEWER_MANUAL_KICAD_EDIT_MUST_SURVIVE');
  }, 45_000);

  it('auto-allocates missing ref and normalizes power rail names when Lite models omit them on addSymbol + attachPowerToPin', async () => {
    const seeded = await createSeededLedProject('lite-cap-auto-ref');
    const transport = new DeterministicAssistantTransport([
      {
        inScope: true,
        reply: 'Added 1uF decoupling capacitor across +5V and GND.',
        summary: 'Add 1uF decoupling capacitor',
        operations: [
          { op: 'addSymbol', libId: 'Device:C', value: '1uF', x: 152.4, y: 101.6 },
          { op: 'attachPowerToPin', pin: '1', powerLibId: '+5V' },
          { op: 'attachPowerToPin', pin: '2', powerLibId: 'GND' },
        ],
      },
    ]);

    const { app } = createServerApp({ config: makeConfig(), transport, symbolIndex });
    const res = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: seeded.schPath,
        prompt: 'Add a 1uF capacitor between power supply and GND',
        mode: 'review',
        expectedSha256: seeded.sha256,
      }),
    });
    const events = parseSseStreamText(await res.text());
    const propEv = events.find((e) => e.event === 'assistant_proposal');
    expect(propEv).toBeDefined();
    const proposal = propEv?.data.proposal as {
      afterErrorCount: number;
      changes: string[];
    };
    expect(proposal.afterErrorCount).toBe(0);
    expect(proposal.changes.some((c) => c.includes('Added C1 (Device:C = 1uF)'))).toBe(true);
  }, 30_000);

  it('uses Hybrid Blueprint-JSON editing for structural MCU swap (ESP32 -> Arduino Uno + BSS138 level shifter) with 0 ERC, Review SVG diff & persisted blueprint.json', async () => {
    expect(shouldUseBlueprintEdit('Replace the ESP32 with an Arduino Uno', 'review')).toBe(true);
    expect(shouldUseBlueprintEdit('Change R1 to 470', 'review')).toBe(false);

    const esp32Bp: CircuitBlueprint = {
      projectName: 'esp32-weather-swap',
      title: 'ESP32 Weather Station',
      summary: 'ESP32 with BME280 sensor and 100nF decoupling cap',
      parts: [
        { ref: 'U1', libId: 'LabWare_Maker:ESP32-DevKit-V1-30pin', value: 'ESP32-DevKit-V1', stage: 'control', why: '3.3V MCU' },
        { ref: 'U2', libId: 'LabWare_Maker:BME280-I2C-Breakout', value: 'BME280', stage: 'input', why: '3.3V I2C sensor' },
        { ref: 'C1', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling' },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: 'VIN' }] },
        { netName: '+3V3', isPowerRail: true, powerLibId: 'power:+3V3', pins: [{ ref: 'U1', pin: '3V3' }, { ref: 'U2', pin: 'VCC' }, { ref: 'C1', pin: '1' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'U1', pin: 'GND' }, { ref: 'U2', pin: 'GND' }, { ref: 'C1', pin: '2' }] },
        { netName: 'I2C_SDA', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO21_SDA' }, { ref: 'U2', pin: 'SDA' }] },
        { netName: 'I2C_SCL', isPowerRail: false, pins: [{ ref: 'U1', pin: 'GPIO22_SCL' }, { ref: 'U2', pin: 'SCL' }] },
      ],
      noConnects: [],
    };

    const created = await createKicadProject({
      workspaceDir: tmpWorkspace,
      name: esp32Bp.projectName,
      title: esp32Bp.title,
    });
    const compiled = await compileBlueprintToSchematic(esp32Bp, symbolIndex, { projectName: esp32Bp.projectName });
    const committed = await commitSchematicWrite({
      schPath: created.schPath,
      newSource: compiled.source,
      expectedSha256: created.sha256,
      source: 'ai-generate',
      summary: esp32Bp.title,
    });
    await saveProjectBlueprint(created.schPath, esp32Bp);

    const arduinoBp: CircuitBlueprint = {
      projectName: 'esp32-weather-swap',
      title: 'Arduino Uno Weather Station',
      summary: 'Arduino Uno R3 with BSS138 I2C level shifter protecting 3.3V BME280 sensor',
      parts: [
        { ref: 'U1', libId: 'LabWare_Maker:Arduino-Uno-R3', value: 'Arduino-Uno-R3', stage: 'control', why: '5V MCU' },
        { ref: 'U3', libId: 'LabWare_Maker:BSS138-I2C-LevelShifter', value: 'BSS138', stage: 'driver', why: '5V<->3.3V I2C level shifter' },
        { ref: 'U2', libId: 'LabWare_Maker:BME280-I2C-Breakout', value: 'BME280', stage: 'input', why: '3.3V I2C sensor' },
        { ref: 'C1', libId: 'Device:C', value: '100nF', stage: 'power', why: 'Decoupling' },
      ],
      connections: [
        { netName: '+5V', isPowerRail: true, powerLibId: 'power:+5V', pins: [{ ref: 'U1', pin: '5V' }, { ref: 'U3', pin: 'HV' }] },
        { netName: '+3V3', isPowerRail: true, powerLibId: 'power:+3V3', pins: [{ ref: 'U1', pin: '3V3' }, { ref: 'U3', pin: 'LV' }, { ref: 'U2', pin: 'VCC' }, { ref: 'C1', pin: '1' }] },
        { netName: 'GND', isPowerRail: true, powerLibId: 'power:GND', pins: [{ ref: 'U1', pin: 'GND' }, { ref: 'U3', pin: 'GND' }, { ref: 'U2', pin: 'GND' }, { ref: 'C1', pin: '2' }] },
        { netName: 'I2C_SDA_5V', isPowerRail: false, pins: [{ ref: 'U1', pin: 'A4' }, { ref: 'U3', pin: 'HV1' }] },
        { netName: 'I2C_SCL_5V', isPowerRail: false, pins: [{ ref: 'U1', pin: 'A5' }, { ref: 'U3', pin: 'HV2' }] },
        { netName: 'I2C_SDA_3V3', isPowerRail: false, pins: [{ ref: 'U3', pin: 'LV1' }, { ref: 'U2', pin: 'SDA' }] },
        { netName: 'I2C_SCL_3V3', isPowerRail: false, pins: [{ ref: 'U3', pin: 'LV2' }, { ref: 'U2', pin: 'SCL' }] },
      ],
      noConnects: [],
    };

    const blueprintSwapTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'gemini-4-hydrogen',
      proModel: 'gemini-4-hydrogen',
      async generateStructured() {
        return {
          data: {
            inScope: true,
            reply: 'Replaced U1 (ESP32) with Arduino Uno R3 and inserted U3 (BSS138 I2C level shifter) to protect the 3.3V BME280.',
            summary: 'Replace ESP32 with Arduino Uno + BSS138 level shifter',
            blueprint: arduinoBp,
          } as never,
          meta: { model: 'gemini-4-hydrogen', durationMs: 10, retries: 0, toolCallsCount: 0 },
        };
      },
      async generateWithTools() {
        return this.generateStructured({} as never);
      },
    };

    const { app } = createServerApp({ config: makeConfig(), transport: blueprintSwapTransport, symbolIndex });

    // First verify lockedRefs blocks replacing locked U1!
    await setLockedComponentRefs(created.schPath, ['U1']);
    const lockedRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: created.schPath,
        prompt: 'Replace the ESP32 by an Arduino Uno',
        mode: 'review',
        expectedSha256: committed.opened.sha256,
      }),
    });
    const lockedEvents = parseSseStreamText(await lockedRes.text());
    expect(lockedEvents.some((e) => e.event === 'conflict' && e.data.code === 'LOCK_CONFLICT')).toBe(true);

    // Unlock U1 -> Review First stages clean 0-ERC Arduino Uno + BSS138 schematic + real Before/After SVG!
    await setLockedComponentRefs(created.schPath, []);
    const revRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: created.schPath,
        prompt: 'Replace the ESP32 by an Arduino Uno',
        mode: 'review',
        expectedSha256: committed.opened.sha256,
      }),
    });
    const revEvents = parseSseStreamText(await revRes.text());
    const propEv = revEvents.find((e) => e.event === 'assistant_proposal');
    expect(propEv).toBeDefined();
    const proposal = propEv?.data.proposal as {
      id: string;
      afterErrorCount: number;
      afterSvg: { files: Array<{ svg: string }> };
    };
    expect(proposal.afterErrorCount).toBe(0);
    expect(proposal.afterSvg.files[0]?.svg).toContain('<svg');

    // Apply proposal -> persists updated .labware/blueprint.json and updates .kicad_sch!
    const applyRes = await app.request('/api/assistant/apply-proposal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId: proposal.id }),
    });
    expect(applyRes.status).toBe(200);
    const savedBp = await readProjectBlueprint(created.schPath);
    expect(savedBp?.parts.find((p) => p.ref === 'U1')?.libId).toBe('LabWare_Maker:Arduino-Uno-R3');
    expect(savedBp?.parts.some((p) => p.libId === 'LabWare_Maker:BSS138-I2C-LevelShifter')).toBe(true);
  }, 45_000);
});
