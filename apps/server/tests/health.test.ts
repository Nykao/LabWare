import { describe, expect, it } from 'vitest';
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

describe('Phase 0–3 · Server Baseline & Health', () => {
  it('returns honest live health status from GET /api/health', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG });
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.version).toBe('2.0.0-phase7');
    expect(body.workspaceDir).toBe('/tmp/labware-test-projects');
    expect(body.gemini.configured).toBe(false);
    expect(typeof body.kicad.installed).toBe('boolean');
  });

  it('has removed all legacy v0.3 fake/sample and bench handoff routes', async () => {
    const { app } = createServerApp({ config: TEST_CONFIG });

    const samplesRes = await app.request('/api/samples');
    expect(samplesRes.status).toBe(404);

    const libraryRes = await app.request('/api/library');
    expect(libraryRes.status).toBe(404);

    const benchRes = await app.request('/api/bench-sessions/fake-token');
    expect(benchRes.status).toBe(404);
  });
});
