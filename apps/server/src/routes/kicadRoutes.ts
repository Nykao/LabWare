import type { Hono } from 'hono';
import { createKicadController } from '../controllers/kicadController.js';
import type { ServerContext } from '../models/serverContext.js';

export function registerKicadRoutes(app: Hono, ctx: ServerContext): void {
  const ctrl = createKicadController(ctx);
  app.get('/api/kicad/demos', ctrl.listDemos);
  app.post('/api/kicad/inspect', ctrl.inspectSchematic);
  app.post('/api/kicad/export-pdf', ctrl.exportPdf);
  app.post('/api/kicad/open', ctrl.openSchematicInKicad);
  app.post('/api/kicad/open-pcb', ctrl.openPcbInKicad);
  app.get('/api/symbols/stats', ctrl.getSymbolStats);
  app.get('/api/symbols/search', ctrl.searchSymbols);
  app.get('/api/symbols/detail', ctrl.getSymbolDetail);
}
