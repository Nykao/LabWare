import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applySchematicOperations,
  captureExternalKicadSnapshotIfChanged,
  commitSchematicWrite,
  computePinWorldPosition,
  ConcurrencyConflictError,
  createKicadProject,
  listWorkspaceProjects,
  openKicadProject,
  restoreProjectSnapshot,
  runKicadErc,
  SchematicEngineError,
  setLockedComponentRefs,
  setPersistentDiagnostics,
  SymbolLibraryIndex,
  watchSchematicOnDisk,
} from '../src/index.js';

describe('Phase 3 · Module 3: Lossless .kicad_sch Engine, Sync & Snapshots', () => {
  let symbolIndex: SymbolLibraryIndex;
  let workspaceDir: string;

  beforeAll(async () => {
    symbolIndex = await SymbolLibraryIndex.build();
    workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-m3-ws-'));
  }, 30_000);

  afterAll(async () => {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  });

  it('computes exact KiCad pin world coordinates across rotations (0, 90, 180, 270) and mirrors', () => {
    const pinTop = { x: 0, y: 3.81, angle: 270 }; // Device:R pin 1 (top in Y-up)
    expect(
      computePinWorldPosition({ x: 100, y: 100, rotation: 0, mirror: null }, pinTop),
    ).toMatchObject({ x: 100, y: 96.19 });

    expect(
      computePinWorldPosition({ x: 100, y: 100, rotation: 90, mirror: null }, pinTop),
    ).toMatchObject({ x: 96.19, y: 100 });

    expect(
      computePinWorldPosition({ x: 100, y: 100, rotation: 180, mirror: null }, pinTop),
    ).toMatchObject({ x: 100, y: 103.81 });

    expect(
      computePinWorldPosition({ x: 100, y: 100, rotation: 270, mirror: null }, pinTop),
    ).toMatchObject({ x: 103.81, y: 100 });

    // Mirror X flips Y in symbol space
    expect(
      computePinWorldPosition({ x: 100, y: 100, rotation: 0, mirror: 'x' }, pinTop),
    ).toMatchObject({ x: 100, y: 103.81 });
  });

  it('builds a real wired +5V -> R1 (rotated 90°) -> D1 (LED) -> GND circuit passing real kicad-cli ERC with 0 errors (R11)', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'led-circuit-test',
      title: '5V LED Circuit Test',
    });

    const result = await applySchematicOperations(
      created.source,
      [
        { op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '330', x: 101.6, y: 101.6, rotation: 90 },
        { op: 'addSymbol', libId: 'Device:LED', ref: 'D1', value: 'LED_Red', x: 127, y: 101.6, rotation: 0 },
        { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:+5V', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'R1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
        { op: 'connectPins', from: { ref: 'R1', pin: '2' }, to: { ref: 'D1', pin: '2' }, style: 'wire' },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:GND', stubLengthMm: 5.08 },
        { op: 'attachPowerToPin', ref: 'D1', pin: '1', powerLibId: 'power:PWR_FLAG', stubLengthMm: 5.08 },
      ],
      symbolIndex,
      { projectName: created.name },
    );

    const committed = await commitSchematicWrite({
      schPath: created.schPath,
      newSource: result.source,
      expectedSha256: created.sha256,
      source: 'op',
      summary: 'Build wired 5V LED test circuit',
    });

    expect(committed.opened.parsed.symbols.filter((s) => !s.isPower).length).toBe(2);
    expect(committed.opened.parsed.wires.length).toBeGreaterThanOrEqual(3);

    // Authoritative check: real KiCad 10 ERC must see EVERY pin cleanly wired with 0 errors!
    const erc = await runKicadErc(created.schPath);
    expect(erc.errorCount).toBe(0);
    const unconnected = erc.violations.filter((v) => v.type === 'pin_not_connected');
    expect(unconnected).toEqual([]);
  });

  it('preserves untouched manual KiCad S-expressions byte-for-byte during lossless patching', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'lossless-preserve',
    });

    // Simulate user adding a manual KiCad text note directly in KiCad Eeschema
    const manualNote = `\t(text "MANUAL USER NOTE — DO NOT ALTER" (at 50.8 50.8 0) (effects (font (size 1.27 1.27))) (uuid "99999999-9999-4999-8999-999999999999"))\n`;
    const withManualNote = created.source.replace(
      '\t(sheet_instances',
      `${manualNote}\t(sheet_instances`,
    );
    await fs.writeFile(created.schPath, withManualNote, 'utf8');

    const reopened = await openKicadProject(created.schPath);
    const step1 = await applySchematicOperations(
      reopened.source,
      [{ op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '10k', x: 101.6, y: 101.6 }],
      symbolIndex,
    );
    const step2 = await applySchematicOperations(
      step1.source,
      [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '22k' }],
      symbolIndex,
    );

    expect(step2.source).toContain(manualNote);
    expect(step2.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('22k');
  });

  it('blocks stale writes with ConcurrencyConflictError when disk file changed concurrently (R13)', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'concurrency-guard',
    });

    const staleSha = created.sha256;

    // Simulate user editing and saving in KiCad while an AI proposal is pending
    const manualEdit = created.source.replace('(paper "A4")', '(paper "A3")');
    await fs.writeFile(created.schPath, manualEdit, 'utf8');

    const proposal = await applySchematicOperations(
      created.source,
      [{ op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '1k', x: 101.6, y: 101.6 }],
      symbolIndex,
    );

    await expect(
      commitSchematicWrite({
        schPath: created.schPath,
        newSource: proposal.source,
        expectedSha256: staleSha,
        source: 'ai-edit',
        summary: 'Stale AI edit that must be blocked',
      }),
    ).rejects.toThrow(ConcurrencyConflictError);

    // Verify manual edit on disk survived untouched!
    const onDisk = await fs.readFile(created.schPath, 'utf8');
    expect(onDisk).toContain('(paper "A3")');
    expect(onDisk).not.toContain('"R1"');
  });

  it('enforces locked component refs, restores snapshots cleanly (R12), and persists diagnostics (R9)', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'locks-and-snapshots',
    });

    const added = await applySchematicOperations(
      created.source,
      [{ op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '10k', x: 101.6, y: 101.6 }],
      symbolIndex,
    );
    const c1 = await commitSchematicWrite({
      schPath: created.schPath,
      newSource: added.source,
      expectedSha256: created.sha256,
      source: 'op',
      summary: 'Add R1 10k',
    });

    // Lock R1
    const stateWithLock = await setLockedComponentRefs(created.schPath, ['R1']);
    expect(stateWithLock.lockedRefs).toEqual(['R1']);

    await expect(
      applySchematicOperations(
        c1.opened.source,
        [{ op: 'updateProperty', ref: 'R1', property: 'Value', value: '47k' }],
        symbolIndex,
        { lockedRefs: stateWithLock.lockedRefs },
      ),
    ).rejects.toMatchObject({
      code: 'LOCK_CONFLICT',
      lockedRefs: ['R1'],
    } satisfies Partial<SchematicEngineError>);

    // Persist a diagnostic and verify it survives reopening (R9 foundation)
    await setPersistentDiagnostics(created.schPath, [
      {
        id: 'diag-1',
        code: 'UNRESOLVED_PART',
        severity: 'error',
        source: 'repair',
        message: 'Part TP102 could not be resolved after repair',
        createdAt: new Date().toISOString(),
      },
    ]);
    const reloaded = await openKicadProject(created.schPath);
    expect(reloaded.state.diagnostics.length).toBe(1);
    expect(reloaded.state.diagnostics[0]!.code).toBe('UNRESOLVED_PART');

    // Restore pre-R1 snapshot (R12)
    const restored = await restoreProjectSnapshot(created.schPath, c1.snapshot.id);
    expect(restored.opened.parsed.symbols.length).toBe(0);
    expect(restored.opened.state.snapshots.length).toBeGreaterThanOrEqual(3);

    // Listing workspace projects discovers all created projects cleanly
    const listed = await listWorkspaceProjects(workspaceDir);
    expect(listed.some((p) => p.name === 'locks-and-snapshots')).toBe(true);
  });

  it('detects real disk changes via watchSchematicOnDisk', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'watcher-test',
    });

    const detected = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        watcher.close();
        reject(new Error('Timed out waiting for watcher change event'));
      }, 4_000);

      const watcher = watchSchematicOnDisk(
        created.schPath,
        (ev) => {
          clearTimeout(timeout);
          watcher.close();
          resolve(ev.sha256);
        },
        60,
      );

      setTimeout(() => {
        const modified = created.source.replace('(paper "A4")', '(paper "A3")');
        void fs.writeFile(created.schPath, modified, 'utf8');
      }, 150);
    });

    expect(detected).not.toBe(created.sha256);
  });

  it('captures external manual KiCad saves into Snapshot History without duplicates', async () => {
    const created = await createKicadProject({
      workspaceDir,
      name: 'manual-kicad-history',
    });

    // Unchanged disk -> should NOT create a duplicate snapshot
    const noop = await captureExternalKicadSnapshotIfChanged(created.schPath);
    expect(noop.captured).toBeNull();
    const countBefore = noop.opened.state.snapshots.length;

    // Simulate user editing directly in desktop KiCad and pressing Cmd+S
    const manualEdit = created.source.replace('(paper "A4")', '(paper "A3")');
    await fs.writeFile(created.schPath, manualEdit, 'utf8');

    const firstCapture = await captureExternalKicadSnapshotIfChanged(created.schPath);
    expect(firstCapture.captured).not.toBeNull();
    expect(firstCapture.captured!.source).toBe('manual-kicad');
    expect(firstCapture.captured!.summary).toContain('paper A4 → A3');
    expect(firstCapture.opened.state.snapshots.length).toBe(countBefore + 1);

    // Calling again without another edit must NOT duplicate
    const secondCheck = await captureExternalKicadSnapshotIfChanged(created.schPath);
    expect(secondCheck.captured).toBeNull();
    expect(secondCheck.opened.state.snapshots.length).toBe(countBefore + 1);

    // After a LabWare commitSchematicWrite, a subsequent manual KiCad move + value edit must diff against the POST-write baseline!
    const added = await applySchematicOperations(
      secondCheck.opened.source,
      [{ op: 'addSymbol', libId: 'Device:R', ref: 'R1', value: '330', x: 101.6, y: 101.6 }],
      symbolIndex,
    );
    const committed = await commitSchematicWrite({
      schPath: created.schPath,
      newSource: added.source,
      expectedSha256: secondCheck.opened.sha256,
      source: 'op',
      summary: 'Add R1 330',
    });

    // Simulate user moving R1 and changing 330 -> 470 directly in KiCad
    const kicadMovedAndEdited = committed.opened.source
      .replace('(at 101.6 101.6 0)', '(at 114.3 101.6 0)')
      .replace('(property "Value" "330"', '(property "Value" "470"');
    await fs.writeFile(created.schPath, kicadMovedAndEdited, 'utf8');

    const kicadCapture = await captureExternalKicadSnapshotIfChanged(created.schPath);
    expect(kicadCapture.captured).not.toBeNull();
    expect(kicadCapture.undoSnapshotId).toBeTruthy();
    expect(kicadCapture.captured!.summary).toContain('value R1: 330 → 470');
    expect(kicadCapture.captured!.summary).toContain('moved R1');

    // Undoing the manual KiCad edit via undoSnapshotId MUST restore R1 back to 330!
    const undone = await restoreProjectSnapshot(created.schPath, kicadCapture.undoSnapshotId!);
    expect(undone.opened.parsed.symbols.find((s) => s.ref === 'R1')?.value).toBe('330');
  });
});
