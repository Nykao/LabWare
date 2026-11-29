import type { Hono } from 'hono';
import { createProjectController } from '../controllers/projectController.js';
import type { ServerContext } from '../models/serverContext.js';

export function registerProjectRoutes(app: Hono, ctx: ServerContext): void {
  const ctrl = createProjectController(ctx);
  app.get('/api/projects', ctrl.listProjects);
  app.post('/api/projects', ctrl.createProject);
  app.post('/api/projects/clone', ctrl.cloneProject);
  app.post('/api/projects/schematics', ctrl.addSchematic);
  app.post('/api/projects/pcbs', ctrl.addPcb);
  app.post('/api/projects/open', ctrl.openProject);
  app.post('/api/projects/apply-ops', ctrl.applyOps);
  app.post('/api/projects/restore-snapshot', ctrl.restoreSnapshot);
  app.post('/api/projects/notes', ctrl.updateNotes);
  app.post('/api/projects/locks', ctrl.updateLocks);
  app.get('/api/projects/watch', ctrl.watchProject);
  app.post('/api/projects/pcb/generate', ctrl.generatePcb);
  app.get('/api/projects/pcb/svg', ctrl.getPcbSvg);
  app.post('/api/projects/board-placement', ctrl.computeBoardPlacement);
  app.post('/api/projects/firmware-starter', ctrl.generateFirmware);
  app.post('/api/projects/pcb-advisor', ctrl.getPcbAdvisor);
  app.get('/api/projects/breadboard-guide', ctrl.getBreadboardGuide);
  app.post('/api/projects/breadboard-guide/generate', ctrl.generateBreadboard);
}
