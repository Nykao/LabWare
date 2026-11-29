import { buildBlankKicadSchematic, listWorkspaceProjects } from '@labware/core';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerConfig } from '../src/config.js';
import { createServerApp } from '../src/index.js';

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'LabWare Test',
      GIT_AUTHOR_EMAIL: 'test@labware.local',
      GIT_COMMITTER_NAME: 'LabWare Test',
      GIT_COMMITTER_EMAIL: 'test@labware.local',
    },
  });
}

describe('New_4 · Git Repository Clone (POST /api/projects/clone)', () => {
  let tmpRoot: string;
  let workspaceDir: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-clone-test-'));
    workspaceDir = path.join(tmpRoot, 'workspace');
    await fs.mkdir(workspaceDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  function makeApp() {
    const config: ServerConfig = {
      port: 8787,
      geminiApiKey: null,
      geminiModel: 'gemini-4-hydrogen',
      geminiProModel: 'gemini-4-carbon',
      kicadCliPath: null,
      workspaceDir,
    };
    return createServerApp({ config });
  }

  it('rejects git option injection, unsupported protocols, and invalid branches', async () => {
    const { app } = makeApp();

    const injectionRes = await app.request('/api/projects/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: '--upload-pack=touch /tmp/pwned' }),
    });
    expect(injectionRes.status).toBe(400);

    const badProtoRes = await app.request('/api/projects/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: 'ftp://example.com/repo.git' }),
    });
    expect(badProtoRes.status).toBe(400);

    const badBranchRes = await app.request('/api/projects/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoUrl: 'https://github.com/example/kicad-board.git',
        branch: '--evil',
      }),
    });
    expect(badBranchRes.status).toBe(400);
  });

  it('clones a real Git repo with a nested hardware/*.kicad_sch, opens it, and discovers it in workspace projects', async () => {
    const seedDir = path.join(tmpRoot, 'seed-kicad-repo');
    await fs.mkdir(path.join(seedDir, 'hardware'), { recursive: true });
    await fs.writeFile(
      path.join(seedDir, 'hardware', 'sensor-node.kicad_sch'),
      buildBlankKicadSchematic({ title: 'Sensor Node' }),
      'utf8',
    );
    await runGit(seedDir, ['init', '-b', 'main']);
    await runGit(seedDir, ['add', '.']);
    await runGit(seedDir, ['commit', '-m', 'Initial KiCad schematic']);

    const { app } = makeApp();
    const res = await app.request('/api/projects/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoUrl: `file://${seedDir}`,
        name: 'my-cloned-sensor',
      }),
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      project: { name: string; schPath: string };
      clonedRepo: {
        slug: string;
        initializedBlank: boolean;
        discoveredSchematics: string[];
      };
    };

    expect(body.clonedRepo.slug).toBe('my-cloned-sensor');
    expect(body.clonedRepo.initializedBlank).toBe(false);
    expect(body.clonedRepo.discoveredSchematics.length).toBe(1);
    expect(body.project.name).toBe('sensor-node');
    expect(body.project.schPath).toContain(path.join('my-cloned-sensor', 'hardware', 'sensor-node.kicad_sch'));

    // Verify listWorkspaceProjects discovers the nested schematic inside the cloned repo
    const listed = await listWorkspaceProjects(workspaceDir);
    expect(listed.some((p) => p.schPath === body.project.schPath)).toBe(true);

    // Verify cloning into the same folder name cleanly returns 409 Conflict
    const dupRes = await app.request('/api/projects/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoUrl: `file://${seedDir}`,
        name: 'my-cloned-sensor',
      }),
    });
    expect(dupRes.status).toBe(409);
  });

  it('initializes a clean starter schematic when cloning a repo without any .kicad_sch files', async () => {
    const seedDir = path.join(tmpRoot, 'seed-readme-only');
    await fs.mkdir(seedDir, { recursive: true });
    await fs.writeFile(path.join(seedDir, 'README.md'), '# Firmware Repo\n', 'utf8');
    await runGit(seedDir, ['init', '-b', 'main']);
    await runGit(seedDir, ['add', '.']);
    await runGit(seedDir, ['commit', '-m', 'Initial readme']);

    const { app } = makeApp();
    const res = await app.request('/api/projects/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoUrl: `file://${seedDir}`,
      }),
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      project: { name: string; schPath: string };
      clonedRepo: { slug: string; initializedBlank: boolean };
    };
    expect(body.clonedRepo.slug).toBe('seed-readme-only');
    expect(body.clonedRepo.initializedBlank).toBe(true);
    expect(body.project.name).toBe('seed-readme-only');
  });
});
