import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerConfig } from '../src/config.js';
import { createServerApp } from '../src/index.js';

const TEST_CONFIG: ServerConfig = {
  port: 8787,
  geminiApiKey: null,
  geminiModel: 'gemini-3.8-flash',
  geminiProModel: 'gemini-3.8-flash',
  kicadCliPath: null,
  workspaceDir: '/tmp/labware-test-projects',
};

const MINIMAL_SCH = `(kicad_sch
  (version 20250114)
  (generator "labware-server-test")
  (generator_version "2.0")
  (uuid "22222222-2222-4222-8222-222222222222")
  (paper "A4")
  (lib_symbols)
  (sheet_instances
    (path "/"
      (page "1")
    )
  )
)
`;

describe('Phase 1 · Real KiCad CLI Server Endpoints', () => {
  let tmpDir: string;
  let validSch: string;
  let brokenSch: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-srv-m1-'));
    validSch = path.join(tmpDir, 'valid.kicad_sch');
    brokenSch = path.join(tmpDir, 'broken.kicad_sch');
    await fs.writeFile(validSch, MINIMAL_SCH, 'utf8');
    await fs.writeFile(brokenSch, 'BROKEN CONTENT {{{', 'utf8');
  });

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('POST /api/kicad/inspect returns real ERC, SVG, BOM, and netlist for a valid schematic', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG });
    const res = await app.request('/api/kicad/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: validSch }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sourcePath).toBe(validSch);
    expect(body.erc.errorCount).toBe(0);
    expect(body.svg.files.length).toBeGreaterThanOrEqual(1);
    expect(body.svg.files[0].svg).toContain('<svg');
    expect(body.bom.csv).toContain('"Refs"');
    expect(body.netlist.bytes).toBeGreaterThan(50);
  });

  it('POST /api/kicad/export-pdf returns a real PDF binary', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG });
    const res = await app.request('/api/kicad/export-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: validSch }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 4).toString('ascii')).toBe('%PDF');
  });

  it('POST /api/kicad/inspect returns 422 on a broken schematic and 400 on missing path', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG });

    const brokenRes = await app.request('/api/kicad/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: brokenSch }),
    });
    expect(brokenRes.status).toBe(422);
    const brokenBody = await brokenRes.json();
    expect(brokenBody.code).toBe('CLI_EXECUTION_FAILED');

    const missingRes = await app.request('/api/kicad/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schPath: '/tmp/nope-missing.kicad_sch' }),
    });
    expect(missingRes.status).toBe(400);
    const missingBody = await missingRes.json();
    expect(missingBody.code).toBe('INVALID_SCHEMATIC_PATH');
  });

  it('GET /api/kicad/demos discovers real installed KiCad demo schematics', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG });
    const res = await app.request('/api/kicad/demos');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.demos)).toBe(true);
    if (body.demos.length > 0) {
      expect(body.demos[0].path).toMatch(/\.kicad_sch$/);
    }
  });
});
