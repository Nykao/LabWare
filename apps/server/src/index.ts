import { serve } from '@hono/node-server';
import { detectKicadEnvironment } from '@labware/core';
import { createServerApp, type ServerDeps } from './app.js';

export { createServerApp, type ServerDeps };

const isMain = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isMain) {
  const { app, config } = createServerApp();
  serve({ fetch: app.fetch, port: config.port, hostname: '127.0.0.1' }, async (info) => {
    const kicad = await detectKicadEnvironment(config.kicadCliPath);
    console.log(
      `[LabWare v2 Server] http://127.0.0.1:${info.port} | KiCad: ${
        kicad.installed ? `${kicad.version} (${kicad.symbolLibraryCount} symbol libs)` : 'NOT DETECTED'
      } | Gemini: ${config.geminiApiKey ? `configured (${config.geminiModel})` : 'NOT SET'}`,
    );
  });
}
