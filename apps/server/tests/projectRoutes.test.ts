import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SymbolLibraryIndex } from '@labware/core';
import type { ServerConfig } from '../src/config.js';
import { createServerApp } from '../src/index.js';

describe('Phase 3 · Project Workspace, Sync, Locks & Snapshot API', () => {
  let sharedIndex: SymbolLibraryIndex;
  let workspaceDir: string;
  let testConfig: ServerConfig;

  beforeAll(async () => {
    sharedIndex = await SymbolLibraryIndex.build();
    workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-srv-m3-'));
    testConfig = {
      port: 8787,
      geminiApiKey: null,
      geminiModel: 'gemini-3.8-flash',
      geminiProModel: 'gemini-3.8-flash',
      kicadCliPath: null,
      workspaceDir,
    };
  }, 30_000);

  afterAll(async () => {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  });

  it('creates a real KiCad project, applies wired operations with 0 ERC errors, guards conflicts (409), enforces locks (409), and restores snapshots', async () => {
    const { app } = createServerApp({ config: testConfig, symbolIndex: sharedIndex });

    // 1. Create real project
    const createRes = await app.request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'api-led-demo', title: 'API LED Demo' }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    const schPath: string = created.project.schPath;
    const sha0: string = created.project.sha256;
    expect(created.svg.files[0].svg).toContain('<svg');

    // 2. Apply wired circuit operations
    const opRes = await app.request('/api/projects/apply-ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath,
        expectedSha256: sha0,
        summary: 'Add wired 5V LED circuit',
        operations: [
          { op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '330', x: 101.6, y: 101.6, rotation: 90 },
          { op: 'addSymbol', libId: 'Device:LED', ref: 'D1', value: 'LED_Red', x: 127, y: 101.6, rotation: 0 },
          { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:+5V', stubLengthMm: 5.08 },
          { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
          { op: 'connectPins', from: { ref: 'R1', pin: '2' }, to: { ref: 'D1', pin: '2' }, style: 'wire' },
          { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:GND', stubLengthMm: 5.08 },
          { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
        ],
      }),
    });
    expect(opRes.status).toBe(200);
    const afterOps = await opRes.json();
    expect(afterOps.erc.errorCount).toBe(0);
    expect(afterOps.validation.errorCount).toBe(0);
    expect(afterOps.validation.makerSafetyErrorCount).toBe(0);
    expect(afterOps.project.sha256).not.toBe(sha0);
    const snapBeforeOps: string = afterOps.snapshot.id;

    // 3. Stale expectedSha256 MUST return HTTP 409 CONCURRENCY_CONFLICT (R13)
    const staleRes = await app.request('/api/projects/apply-ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath,
        expectedSha256: sha0,
        operations: [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '470' }],
      }),
    });
    expect(staleRes.status).toBe(409);
    const staleBody = await staleRes.json();
    expect(staleBody.code).toBe('CONCURRENCY_CONFLICT');

    // 4. Lock R1 and verify edits to R1 return HTTP 409 LOCK_CONFLICT (R13)
    const lockRes = await app.request('/api/projects/locks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath, lockedRefs: ['R1'] }),
    });
    expect(lockRes.status).toBe(200);

    const lockedEditRes = await app.request('/api/projects/apply-ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schPath,
        expectedSha256: afterOps.project.sha256,
        operations: [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '470' }],
      }),
    });
    expect(lockedEditRes.status).toBe(409);
    const lockedBody = await lockedEditRes.json();
    expect(lockedBody.code).toBe('LOCK_CONFLICT');

    // 5. Restore snapshot (1-click Undo — R12)
    const restoreRes = await app.request('/api/projects/restore-snapshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath, snapshotId: snapBeforeOps }),
    });
    expect(restoreRes.status).toBe(200);
    const restored = await restoreRes.json();
    expect(restored.project.symbols.length).toBe(0);

    // 6. GET /api/projects lists the created project
    const listRes = await app.request('/api/projects');
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.projects.some((p: { name: string }) => p.name === 'api-led-demo')).toBe(true);
  });
});
