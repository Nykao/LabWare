import {
  applySchematicOperations,
  checkPromptSafety,
  commitSchematicWrite,
  compileBlueprintToSchematic,
  ConcurrencyConflictError,
  createKicadProject,
  openKicadProject,
  readProjectBlueprint,
  saveProjectBlueprint,
  SymbolLibraryIndex,
  type CircuitBlueprint,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeminiTransport } from '../src/gemini/client.js';
import { createServerApp } from '../src/index.js';
import { LabWareDebugLogger } from '../src/debug/debugLogger.js';

function parseSseEvents(text: string): Array<{ event: string; data: Record<string, unknown> }> {
  const blocks = text.split(/\r?\n\r?\n/).filter((b) => b.trim().length > 0);
  const out: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const block of blocks) {
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      out.push({ event, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> });
    }
  }
  return out;
}

describe('LabWare v2.5 Hardening (P0 Integrity, >50V Policy, 0-LLM Exact Edit, Debug Report, Loopback CORS)', () => {
  let tmpDir: string;
  let symbolIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-v25-'));
    symbolIndex = await SymbolLibraryIndex.build();
  }, 30_000);

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('prevents lost updates when two concurrent writes target the same base SHA-256 (Audit P0 #1)', async () => {
    const created = await createKicadProject({
      workspaceDir: tmpDir,
      name: 'concurrent-write-mutex-test',
    });

    const editA = await applySchematicOperations(
      created.source,
      [{ op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '10k', x: 100, y: 100 }],
      symbolIndex,
      { projectName: created.name },
    );
    const editB = await applySchematicOperations(
      created.source,
      [{ op: 'addSymbol', libId: 'Device:R', ref: 'R2', value: '4.7k', x: 120, y: 100 }],
      symbolIndex,
      { projectName: created.name },
    );

    const results = await Promise.allSettled([
      commitSchematicWrite({
        schPath: created.schPath,
        newSource: editA.source,
        expectedSha256: created.sha256,
        source: 'op',
        summary: 'Add R1',
      }),
      commitSchematicWrite({
        schPath: created.schPath,
        newSource: editB.source,
        expectedSha256: created.sha256,
        source: 'op',
        summary: 'Add R2',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect(rejected[0]!.reason).toBeInstanceOf(ConcurrencyConflictError);
  });

  it('invalidates stale blueprint.json automatically whenever schematic SHA-256 changes (Audit P0 #2)', async () => {
    const created = await createKicadProject({
      workspaceDir: tmpDir,
      name: 'stale-blueprint-hash-test',
    });

    const bp: CircuitBlueprint = {
      projectName: 'stale-blueprint-hash-test',
      title: 'Test',
      summary: 'Simple R1',
      parts: [{ ref: 'R1', libId: 'Device:R', value: '1k', stage: 'input', why: 'Test' }],
      connections: [],
      noConnects: [],
    };

    await saveProjectBlueprint(created.schPath, bp, created.sha256);
    expect(await readProjectBlueprint(created.schPath, created.sha256)).not.toBeNull();
    // Different schematic revision hash -> MUST return null so assistant reconstructs from live netlist!
    expect(await readProjectBlueprint(created.schPath, 'different-sha-after-edit')).toBeNull();
  });

  it('enforces exact >50V safety boundary including 50.5V–59V DC and kV without false positives (Audit P0 #5)', () => {
    // Allowed <= 50V or non-voltage units
    expect(checkPromptSafety('ESP32 powered from 3.3V with 220 ohm resistor and 120Hz PWM').allowed).toBe(true);
    expect(checkPromptSafety('48V DC e-bike battery monitor with 500mV shunt').allowed).toBe(true);
    expect(checkPromptSafety('50V DC bench supply protection diode').allowed).toBe(true);

    // Blocked > 50V (previously 51-59V slipped through!)
    expect(checkPromptSafety('50.5V DC buck converter').allowed).toBe(false);
    expect(checkPromptSafety('51V DC motor controller').allowed).toBe(false);
    expect(checkPromptSafety('55V battery charger').allowed).toBe(false);
    expect(checkPromptSafety('59V solar MPPT tracker').allowed).toBe(false);
    expect(checkPromptSafety('60V power stage').allowed).toBe(false);
    expect(checkPromptSafety('1.2kV capacitor bank').allowed).toBe(false);
    expect(checkPromptSafety('Dim a 230V AC lamp with ESP32').allowed).toBe(false);
  });

  it('executes exact single-part value edits locally with 0 Gemini calls, writes redacted debug logs, diagnoses 429 fast, and restricts CORS to loopback', async () => {
    const created = await createKicadProject({
      workspaceDir: tmpDir,
      name: 'exact-local-edit-demo',
    });

    const bp: CircuitBlueprint = {
      projectName: 'exact-local-edit-demo',
      title: 'LED Indicator',
      summary: 'Simple LED',
      parts: [
        { ref: 'R1', libId: 'Device:R', value: '330', stage: 'driver', why: 'Current limit' },
        { ref: 'D1', libId: 'Device:LED', value: 'Red', stage: 'output', why: 'LED' },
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
    const opened = await openKicadProject(created.schPath);

    // Zero-LLM transport: throws if any Gemini call is attempted!
    let llmCalls = 0;
    const zeroCallTransport: GeminiTransport = {
      isConfigured: true,
      defaultModel: 'gemini-4-hydrogen',
      proModel: 'gemini-4-hydrogen',
      async generateStructured() {
        llmCalls += 1;
        throw new Error('Should NOT call Gemini for exact local value edit or 429 diagnosis!');
      },
      async generateWithTools() {
        llmCalls += 1;
        throw new Error('Should NOT call Gemini for exact local value edit!');
      },
    };

    const { app } = createServerApp({
      config: {
        port: 0,
        workspaceDir: tmpDir,
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-4-hydrogen',
        geminiProModel: 'gemini-4-hydrogen',
        geminiEffort: 'high',
        kicadCliPath: null,
      },
      transport: zeroCallTransport,
      symbolIndex,
    });

    // 1. Exact local edit via /api/assistant ("Set R1 to 470 ohm") -> 0 Gemini calls!
    const editRes = await app.request('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: opened.schPath,
        prompt: 'Set R1 to 470 ohm',
        mode: 'auto',
        expectedSha256: opened.sha256,
      }),
    });
    expect(editRes.status).toBe(200);
    const events = parseSseEvents(await editRes.text());
    const appliedEv = events.find((e) => e.event === 'assistant_applied');
    expect(appliedEv).toBeDefined();
    expect((appliedEv!.data.telemetry as { model: string }).model).toBe('local-exact-edit');
    expect(llmCalls).toBe(0);

    const afterOpen = await openKicadProject(created.schPath);
    const r1 = afterOpen.parsed.symbols.find((s) => s.ref === 'R1');
    expect(r1?.value).toBe('470');

    // 2. Redacted Debug Logger + Markdown Debug Report
    const logger = new LabWareDebugLogger(tmpDir);
    await logger.log({
      kind: 'assistant',
      schPath: created.schPath,
      prompt: 'Test prompt with AIzaSyDummySecretKey123456789012345678',
      status: 'error',
      errorMessage: 'Simulated error with AIzaSyDummySecretKey123456789012345678',
    });

    const reportRes = await app.request(
      `/api/debug/report?schPath=${encodeURIComponent(created.schPath)}`,
    );
    expect(reportRes.status).toBe(200);
    const reportJson = (await reportRes.json()) as { markdown: string; recordCount: number };
    expect(reportJson.markdown).toContain('# LabWare Diagnostic Report');
    expect(reportJson.markdown).toContain('[REDACTED_API_KEY]');
    expect(reportJson.markdown).not.toContain('AIzaSyDummySecretKey');

    // 3. Deterministic 429 AI Debug Diagnosis (0 Gemini calls!)
    const diagRes = await app.request('/api/debug/ai-diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath: created.schPath,
        errorMessage: 'HTTP 429 RESOURCE_EXHAUSTED quota exceeded',
      }),
    });
    expect(diagRes.status).toBe(200);
    const diagJson = (await diagRes.json()) as {
      diagnosis: { category: string; rootCause: string; recommendedSteps: string[] };
      modelUsed: string;
    };
    expect(diagJson.diagnosis.category).toBe('provider_quota_503');
    expect(diagJson.modelUsed).toBe('deterministic-diagnostics');
    expect(llmCalls).toBe(0);

    // 4. Loopback-only CORS enforcement (Audit P0 #3)
    const evilCors = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evilCors.headers.get('access-control-allow-origin')).toBeFalsy();

    const localCors = await app.request('/api/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(localCors.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  }, 30_000);
});
