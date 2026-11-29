import {
  exportSchematicSvg,
  runUnifiedValidation,
  SchematicEngineError,
  snapToGrid,
  type PlacedSymbolInfo,
  type SchematicOperation,
  type UnifiedValidationReport,
} from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AssistantDeltaOp } from './schemas.js';

function allocateNextRef(libId: string, usedRefs: Set<string>): string {
  const lower = libId.toLowerCase();
  const prefix = lower.includes(':r')
    ? 'R'
    : lower.includes(':c')
      ? 'C'
      : lower.includes(':led') || lower.includes(':d')
        ? 'D'
        : lower.includes(':q_')
          ? 'Q'
          : lower.includes('switch:')
            ? 'SW'
            : lower.includes('motor:')
              ? 'M'
              : lower.includes('conn')
                ? 'J'
                : 'U';
  for (let n = 1; n < 200; n++) {
    const cand = `${prefix}${n}`;
    if (!usedRefs.has(cand)) {
      usedRefs.add(cand);
      return cand;
    }
  }
  return `${prefix}${Date.now()}`;
}

function inferBuiltinLibId(ref?: string, value?: string): string | null {
  const r = (ref ?? '').trim().toUpperCase();
  const v = (value ?? '').trim().toUpperCase();
  if (r.startsWith('C') && (/UF|NF|PF|MF|F$|CAP/.test(v) || v.length > 0)) return 'Device:C';
  if (r.startsWith('R') && (/^\d|K|M|OHM|Ω/.test(v) || v.length > 0)) return 'Device:R';
  if (r.startsWith('D') && /LED/.test(v)) return 'Device:LED';
  if (r.startsWith('D')) return 'Device:D';
  if (r.startsWith('Q')) return 'Device:Q_NMOS';
  if (r.startsWith('SW')) return 'Switch:SW_Push';
  return null;
}

function normalizePowerLibId(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('power:')) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper === 'GND' || upper === 'AGND' || upper === 'DGND') return 'power:GND';
  if (upper === '+3V3' || upper === '3V3' || upper === '3.3V' || upper === '+3.3V')
    return 'power:+3V3';
  if (upper === '+5V' || upper === '5V') return 'power:+5V';
  if (upper === '+12V' || upper === '12V') return 'power:+12V';
  if (upper === '+9V' || upper === '9V') return 'power:+9V';
  if (upper === 'VCC') return 'power:VCC';
  if (upper === 'VDD') return 'power:VDD';
  return null;
}

export function convertDeltaOpsToEngineOps(
  deltaOps: AssistantDeltaOp[],
  existingSymbols: PlacedSymbolInfo[],
): SchematicOperation[] {
  let maxX = 88.9;
  let minY = 50.8;
  const nonPower = existingSymbols.filter((s) => !s.isPower);
  if (nonPower.length > 0) {
    maxX = Math.max(...nonPower.map((s) => s.x));
    minY = Math.min(...nonPower.map((s) => s.y));
  }
  let autoCursorX = snapToGrid(maxX + 45.72, 2.54);
  let autoCursorY = snapToGrid(Math.max(45.72, minY), 2.54);

  const engineOps: SchematicOperation[] = [];
  const droppedReasons: string[] = [];
  const usedRefs = new Set(existingSymbols.map((s) => s.ref));
  let lastAddedRef: string | null = null;

  for (const op of deltaOps.slice(0, 20)) {
    if (op.op === 'addSymbol') {
      const resolvedLibId = op.libId?.trim() || inferBuiltinLibId(op.ref, op.value ?? op.newValue);
      if (!resolvedLibId) {
        droppedReasons.push(`addSymbol requires libId (got ${JSON.stringify(op)})`);
        continue;
      }
      const cleanRef =
        op.ref && op.ref.trim() && !op.ref.includes('?')
          ? op.ref.trim()
          : allocateNextRef(resolvedLibId, usedRefs);
      usedRefs.add(cleanRef);
      lastAddedRef = cleanRef;
      const x = typeof op.x === 'number' ? snapToGrid(op.x, 2.54) : autoCursorX;
      const y = typeof op.y === 'number' ? snapToGrid(op.y, 2.54) : autoCursorY;
      if (typeof op.x !== 'number' || typeof op.y !== 'number') {
        autoCursorY = snapToGrid(autoCursorY + 25.4, 2.54);
        if (autoCursorY > 175) {
          autoCursorY = 45.72;
          autoCursorX = snapToGrid(autoCursorX + 35.56, 2.54);
        }
      }
      engineOps.push({
        op: 'addSymbol',
        libId: resolvedLibId,
        ref: cleanRef,
        value: op.value ?? op.newValue,
        x,
        y,
        rotation: op.rotation ?? (resolvedLibId === 'Device:LED' ? 180 : 0),
      });
    } else if (op.op === 'removeSymbol') {
      if (!op.ref) {
        droppedReasons.push(`removeSymbol requires ref`);
        continue;
      }
      engineOps.push({ op: 'removeSymbol', ref: op.ref.trim(), removeAttachedWires: true });
    } else if (op.op === 'updateProperty') {
      const targetVal = op.value ?? op.newValue;
      const propName = (op.property || 'Value').trim();
      if (!op.ref || targetVal === undefined || String(targetVal).trim() === '') {
        droppedReasons.push(`updateProperty requires ref and value (got ${JSON.stringify(op)})`);
        continue;
      }
      engineOps.push({
        op: 'updateProperty',
        ref: op.ref.trim(),
        property: propName,
        value: String(targetVal).trim(),
      });
    } else if (op.op === 'replaceSymbol') {
      const replacementLib = op.newLibId?.trim() || op.libId?.trim();
      const targetRef = op.ref?.trim();
      if (!targetRef || !replacementLib) {
        droppedReasons.push(`replaceSymbol requires ref and newLibId (got ${JSON.stringify(op)})`);
        continue;
      }
      lastAddedRef = targetRef;
      engineOps.push({
        op: 'replaceSymbol',
        ref: targetRef,
        newLibId: replacementLib,
        newValue: op.newValue ?? op.value,
      });
    } else if (op.op === 'connectPins') {
      if (!op.fromRef || !op.fromPin || !op.toRef || !op.toPin) {
        droppedReasons.push(
          `connectPins requires fromRef, fromPin, toRef, toPin (got ${JSON.stringify(op)})`,
        );
        continue;
      }
      engineOps.push({
        op: 'connectPins',
        from: { ref: op.fromRef.trim(), pin: op.fromPin.trim() },
        to: { ref: op.toRef.trim(), pin: op.toPin.trim() },
        style: op.style ?? 'wire',
        netName: op.netName,
      });
    } else if (op.op === 'attachLabelToPin') {
      const targetRef = op.ref?.trim() || lastAddedRef;
      const net = op.netName?.trim() || op.value?.trim();
      if (!targetRef || !op.pin || !net) {
        droppedReasons.push(`attachLabelToPin requires ref, pin, netName (got ${JSON.stringify(op)})`);
        continue;
      }
      engineOps.push({
        op: 'attachLabelToPin',
        ref: targetRef,
        pin: op.pin.trim(),
        netName: net,
        kind: 'label',
        stubLengthMm: 5.08,
      });
    } else if (op.op === 'attachPowerToPin') {
      const targetRef = op.ref?.trim() || lastAddedRef;
      const normalizedPower = normalizePowerLibId(op.powerLibId ?? op.netName ?? op.value);
      if (!targetRef || !op.pin || !normalizedPower) {
        droppedReasons.push(
          `attachPowerToPin requires ref, pin, powerLibId (got ${JSON.stringify(op)})`,
        );
        continue;
      }
      engineOps.push({
        op: 'attachPowerToPin',
        ref: targetRef,
        pin: op.pin.trim(),
        powerLibId: normalizedPower,
        stubLengthMm: 5.08,
      });
    } else if (op.op === 'addNoConnect') {
      const targetRef = op.ref?.trim() || lastAddedRef;
      if (!targetRef || !op.pin) {
        droppedReasons.push(`addNoConnect requires ref and pin`);
        continue;
      }
      engineOps.push({ op: 'addNoConnect', ref: targetRef, pin: op.pin.trim() });
    } else if (op.op === 'disconnectPin') {
      if (!op.ref || !op.pin) {
        droppedReasons.push(`disconnectPin requires ref and pin`);
        continue;
      }
      engineOps.push({ op: 'disconnectPin', ref: op.ref.trim(), pin: op.pin.trim() });
    }
  }

  if (droppedReasons.length > 0) {
    throw new SchematicEngineError(
      'INVALID_SCHEMATIC',
      `Invalid assistant delta operation(s): ${droppedReasons.join('; ')}`,
    );
  }

  return engineOps;
}

export async function validateStagedSchematic(params: {
  stagedSource: string;
  projectDir: string;
  projectName: string;
  kicadCliPath?: string | null;
  includeSvg: boolean;
}): Promise<{
  validation: UnifiedValidationReport;
  svg: { durationMs: number; files: Array<{ name: string; svg: string }> } | null;
}> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-stage-'));
  try {
    const stagedSchPath = path.join(tmpDir, `${params.projectName}.kicad_sch`);
    await fs.writeFile(stagedSchPath, params.stagedSource, 'utf8');

    for (const auxFile of ['sym-lib-table', `${params.projectName}.kicad_pro`]) {
      const srcAux = path.join(params.projectDir, auxFile);
      try {
        await fs.copyFile(srcAux, path.join(tmpDir, auxFile));
      } catch {
        // Optional file may not exist for standalone opened .kicad_sch
      }
    }

    const cliOpts = { cliPath: params.kicadCliPath };
    const validation = await runUnifiedValidation(stagedSchPath, cliOpts);
    const svg = params.includeSvg
      ? await exportSchematicSvg(stagedSchPath, undefined, cliOpts).then((out) => ({
          durationMs: out.durationMs,
          files: out.files.map((f) => ({ name: f.name, svg: f.svg })),
        }))
      : null;

    return { validation, svg };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
