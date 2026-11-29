import { beforeAll, describe, expect, it } from 'vitest';
import { SymbolLibraryIndex } from '@labware/core';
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

describe('Phase 2 · Real KiCad Symbol Index Server Endpoints', () => {
  let sharedIndex: SymbolLibraryIndex;

  beforeAll(async () => {
    sharedIndex = await SymbolLibraryIndex.build();
  }, 30_000);

  it('GET /api/symbols/stats reports real official KiCad + LabWare Maker counts', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG, symbolIndex: sharedIndex });
    const res = await app.request('/api/symbols/stats');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.officialLibraryCount).toBeGreaterThan(100);
    expect(body.officialSymbolCount).toBeGreaterThan(5000);
    expect(body.makerSymbolCount).toBeGreaterThanOrEqual(15);
  });

  it('GET /api/symbols/search finds both official KiCad and LabWare_Maker symbols', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG, symbolIndex: sharedIndex });

    const espRes = await app.request('/api/symbols/search?q=ESP32-S3&limit=10');
    expect(espRes.status).toBe(200);
    const espBody = await espRes.json();
    expect(
      espBody.results.some((r: { libId: string }) => r.libId === 'LabWare_Maker:ESP32-S3-DevKitC-1-v1.1'),
    ).toBe(true);

    const timerRes = await app.request('/api/symbols/search?q=NE555&sourceKind=official-kicad&limit=10');
    expect(timerRes.status).toBe(200);
    const timerBody = await timerRes.json();
    expect(timerBody.results.some((r: { library: string }) => r.library === 'Timer')).toBe(true);
  });

  it('GET /api/symbols/detail returns real pins, verified metadata, and real kicad-cli SVG preview', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG, symbolIndex: sharedIndex });
    const res = await app.request(
      `/api/symbols/detail?libId=${encodeURIComponent('LabWare_Maker:BME280-I2C-Breakout')}`,
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.symbol.libId).toBe('LabWare_Maker:BME280-I2C-Breakout');
    expect(body.symbol.pins.length).toBe(4);
    expect(body.symbol.makerMeta.officialDocUrl).toContain('bosch-sensortec.com');
    expect(body.previewSvg).toContain('<svg');
    expect(body.previewError).toBeNull();
  });

  it('GET /api/symbols/detail returns 404 for unknown symbols (never fabricates parts)', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG, symbolIndex: sharedIndex });
    const res = await app.request('/api/symbols/detail?libId=Device:NONEXISTENT_FAKE_PART_999');
    expect(res.status).toBe(404);
  });
});
