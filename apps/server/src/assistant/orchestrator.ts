import {
  applySchematicOperations,
  checkPromptSafety,
  commitSchematicWrite,
  ConcurrencyConflictError,
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicSvg,
  isSchematicLockedByKicad,
  openKicadProject,
  parseKicadNetlist,
  runUnifiedValidation,
  saveProjectBlueprint,
  type SymbolLibraryIndex,
  type UnifiedValidationReport,
} from '@labware/core';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AiEffortLevel,
  GeminiTransport,
  InlineImageAttachment,
} from '../gemini/client.js';
import { createSymbolToolExecutor } from '../generator/symbolTools.js';
import {
  detectUnsupportedVideoUrlPrompt,
  extractYouTubeVideoRef,
} from '../generator/inputIngestion.js';
import { runBlueprintEditPath, type EditExecutionResult } from './blueprintEditService.js';
import { runDeltaOrAskPath } from './deltaEditService.js';
import { validateStagedSchematic } from './deltaOpConverter.js';
import { parseExactSingleValueEdit } from './exactValueEdit.js';
import {
  buildMakerQuickRef,
  isObviousOffTopicPrompt,
  reconstructBlueprintFromNetlist,
  shouldUseBlueprintEdit,
} from './promptBuilder.js';
import type { AssistantProposalStore, StagedAssistantProposal } from './proposalStore.js';

export { reconstructBlueprintFromNetlist, shouldUseBlueprintEdit };

export type AssistantMode = 'auto' | 'review' | 'ask';

export type AssistantStageName =
  | 'Context & Safety'
  | 'Reading Open Schematic'
  | 'Analyzing Open Schematic'
  | 'Staging & KiCad ERC'
  | 'Repair'
  | 'Committing & Rendering';

export type AssistantEvent =
  | { type: 'stage_start'; stage: AssistantStageName; detail: string }
  | { type: 'stage_complete'; stage: AssistantStageName; durationMs: number; detail: string }
  | {
      type: 'repair_attempt';
      attempt: number;
      maxAttempts: number;
      errorCount: number;
      summary: string;
    }
  | { type: 'safety_declined'; reason: string; detectedHazard: string; safeAlternative: string }
  | {
      type: 'assistant_answer';
      inScope: boolean;
      mode: AssistantMode;
      reply: string;
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
      };
    }
  | {
      type: 'assistant_proposal';
      proposal: {
        id: string;
        schPath: string;
        baseSha256: string;
        summary: string;
        reply: string;
        changes: string[];
        beforeErrorCount: number;
        afterErrorCount: number;
        beforeWarningCount: number;
        afterWarningCount: number;
        afterValidation: UnifiedValidationReport;
        afterSvg: StagedAssistantProposal['afterSvg'];
      };
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
        repairAttempts: number;
      };
    }
  | {
      type: 'assistant_applied';
      reply: string;
      summary: string;
      changes: string[];
      snapshot: { id: string; summary: string; sha256: string; timestamp: string };
      kicadOutOfSync: boolean;
      beforeErrorCount: number;
      afterErrorCount: number;
      project: Record<string, unknown>;
      erc: UnifiedValidationReport['rawKicadErc'];
      validation: UnifiedValidationReport;
      svg: { durationMs: number; files: Array<{ name: string; svg: string }> };
      bom: { durationMs: number; csv: string; rows: unknown[] };
      telemetry: {
        totalMs: number;
        model: string;
        requestedModel?: string;
        fallbackUsed?: boolean;
        fallbackEvents?: string[];
        toolCallsCount: number;
        repairAttempts: number;
      };
    }
  | {
      type: 'conflict';
      code: 'CONCURRENCY_CONFLICT' | 'LOCK_CONFLICT';
      message: string;
      lockedRefs?: string[];
      expectedSha256?: string;
      actualSha256?: string;
    }
  | { type: 'error'; message: string };

export interface RunAssistantOptions {
  schPath: string;
  prompt: string;
  mode: AssistantMode;
  expectedSha256?: string;
  model?: string;
  effort?: AiEffortLevel;
  image?: InlineImageAttachment;
  customRules?: string;
  symbolIndex: SymbolLibraryIndex;
  transport: GeminiTransport;
  proposalStore: AssistantProposalStore;
  kicadCliPath?: string | null;
  maxRepairs?: number;
  signal?: AbortSignal;
  deadlineMs?: number;
  onEvent?: (ev: AssistantEvent) => void | Promise<void>;
}

export async function runAssistantPipeline(options: RunAssistantOptions): Promise<void> {
  const totalStart = performance.now();
  const maxRepairs = options.maxRepairs ?? 2;
  const emit = async (ev: AssistantEvent) => {
    if (options.onEvent) await options.onEvent(ev);
  };

  // Stage 1: Safety (edit modes only) + Load Live Open Schematic Context
  const ctxStart = performance.now();
  const contextStage: AssistantStageName =
    options.mode === 'ask' ? 'Reading Open Schematic' : 'Context & Safety';
  await emit({
    type: 'stage_start',
    stage: contextStage,
    detail:
      options.mode === 'ask'
        ? 'Reading live open schematic, netlist & ERC context…'
        : 'Checking safety limits and reading live open schematic, netlist & ERC…',
  });

  if (options.mode !== 'ask') {
    const safety = checkPromptSafety(options.prompt);
    if (!safety.allowed) {
      await emit({
        type: 'safety_declined',
        reason: safety.reason ?? 'Unsafe voltage or AC mains request declined.',
        detectedHazard: safety.detectedHazard ?? 'High voltage / AC mains',
        safeAlternative:
          safety.safeAlternative ?? 'Use a safe low-voltage (≤24V DC) isolated circuit instead.',
      });
      return;
    }
  }

  const opened = await openKicadProject(options.schPath);
  const baseSha256 = options.expectedSha256 ?? opened.sha256;

  // Fast Video URL Pre-Check (<10 ms) when user pastes a video link without screenshot/circuit description
  const unsupportedVideo = detectUnsupportedVideoUrlPrompt(options.prompt, {
    hasImage: Boolean(options.image),
  });
  if (unsupportedVideo) {
    await emit({
      type: 'stage_complete',
      stage: contextStage,
      durationMs: Math.round(performance.now() - ctxStart),
      detail: 'Detected video URL without screenshot or circuit description.',
    });
    await emit({
      type: 'assistant_answer',
      inScope: true,
      mode: options.mode,
      reply: unsupportedVideo.message,
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: 'input-guard',
        toolCallsCount: 0,
      },
    });
    return;
  }

  // Fast Scope Pre-Check (<10 ms)
  const componentRefs = opened.parsed.symbols.filter((s) => !s.isPower).map((s) => s.ref);
  if (isObviousOffTopicPrompt(options.prompt, componentRefs)) {
    await emit({
      type: 'stage_complete',
      stage: contextStage,
      durationMs: Math.round(performance.now() - ctxStart),
      detail: 'Prompt is unrelated to the open KiCad schematic (scope guard).',
    });
    await emit({
      type: 'assistant_answer',
      inScope: false,
      mode: options.mode,
      reply: `I'm LabWare Assistant, strictly scoped to your currently open KiCad schematic (${opened.name}.kicad_sch). Please ask about this circuit's components, calculations, ERC/safety checks, or schematic edits.`,
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: 'scope-guard',
        toolCallsCount: 0,
      },
    });
    return;
  }

  // Immediate R13 stale-hash guard
  if (opened.sha256 !== baseSha256) {
    await emit({
      type: 'conflict',
      code: 'CONCURRENCY_CONFLICT',
      message: `Schematic "${opened.name}.kicad_sch" changed on disk (expected ${baseSha256.slice(0, 8)}, found ${opened.sha256.slice(0, 8)}). Reload the latest schematic before applying edits.`,
      expectedSha256: baseSha256,
      actualSha256: opened.sha256,
    });
    return;
  }

  if (!options.transport.isConfigured) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env to use LabWare AI Assistant (zero fake AI replies).',
    );
  }

  const cliOpts = { cliPath: options.kicadCliPath };
  const [beforeValidation, makerQuickRef] = await Promise.all([
    runUnifiedValidation(opened.schPath, cliOpts),
    buildMakerQuickRef(options.symbolIndex),
  ]);
  const parsedNetlist =
    beforeValidation.parsedNetlist ??
    parseKicadNetlist((await exportSchematicNetlist(opened.schPath, undefined, cliOpts)).rawSexpr);

  await emit({
    type: 'stage_complete',
    stage: contextStage,
    durationMs: Math.round(performance.now() - ctxStart),
    detail: `Loaded ${opened.name}.kicad_sch (${opened.parsed.symbols.filter((s) => !s.isPower).length} parts, ${parsedNetlist.nets.length} nets, ${beforeValidation.errorCount} ERC/safety err).`,
  });

  // Project-level status awareness (PCBs, breadboard guide, ERC state, and user notes)
  let pcbStatus = 'No .kicad_pcb file yet';
  try {
    const dirFiles = await fs.readdir(opened.projectDir);
    const pcbFiles = dirFiles.filter((f) => f.endsWith('.kicad_pcb'));
    if (pcbFiles.length > 0) {
      const primaryPcb = await fs
        .readFile(path.join(opened.projectDir, pcbFiles[0]!), 'utf8')
        .catch(() => '');
      const hasFootprints = /\(footprint\s+/.test(primaryPcb);
      pcbStatus = hasFootprints
        ? `${pcbFiles.join(', ')} (starter PCB layout populated)`
        : `${pcbFiles.join(', ')} (empty shell — PCB layout not generated yet)`;
    }
  } catch {
    // Ignore unreadable dir
  }
  let hasBreadboardGuide = false;
  try {
    await fs.access(path.join(opened.projectDir, '.labware', 'breadboard-guide.json'));
    hasBreadboardGuide = true;
  } catch {
    hasBreadboardGuide = false;
  }

  const projectStatusAndNotesBlock = `\n\nPROJECT STATUS & USER NOTES (use this context to understand what is done vs pending and proactively suggest concrete next steps when helpful):
- Project: ${opened.name} (${opened.parsed.symbols.filter((s) => !s.isPower).length} placed components, ${beforeValidation.errorCount} ERC/safety errors, ${beforeValidation.warningCount} warnings)
- PCB Layout Status: ${pcbStatus}
- Breadboard Wiring Guide: ${hasBreadboardGuide ? 'Generated' : 'Not generated yet'}
- User Project Notes: ${opened.state.notes?.trim() ? opened.state.notes.trim().slice(0, 2000) : '(none yet)'}
- RESPONSE STYLE: Keep \`reply\` crisp, clear, and easy to scan (short summary + brief bullet points; avoid walls of text).`;

  const currentFindings = beforeValidation.findings.map((f) => ({
    severity: f.severity,
    source: f.source,
    code: f.code,
    message: f.message,
    targetRefs: f.targetRefs,
  }));

  const schematicContext = {
    file: `${opened.name}.kicad_sch`,
    sha256: opened.sha256.slice(0, 12),
    lockedRefs: opened.state.lockedRefs,
    projectNotes: opened.state.notes ?? '',
    pcbStatus,
    hasBreadboardGuide,
    components: opened.parsed.symbols
      .filter((s) => !s.isPower)
      .map((s) => ({
        ref: s.ref,
        libId: s.libId,
        value: s.value,
        x: s.x,
        y: s.y,
        rotation: s.rotation,
        locked: opened.state.lockedRefs.includes(s.ref),
      })),
    nets: parsedNetlist.nets.map((n) => ({
      name: n.name,
      nodes: n.nodes.map((nd) => `${nd.ref}.${nd.pin}${nd.pinfunction ? `(${nd.pinfunction})` : ''}`),
    })),
    currentFindings,
  };

  if (options.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }

  const planStart = performance.now();
  const exactMatch =
    options.mode !== 'ask' && !options.image
      ? parseExactSingleValueEdit(options.prompt, opened.parsed.symbols)
      : null;
  const useBlueprintPath = !exactMatch && shouldUseBlueprintEdit(options.prompt, options.mode);

  await emit({
    type: 'stage_start',
    stage: 'Analyzing Open Schematic',
    detail: exactMatch
      ? `Applying exact local value edit (${exactMatch.ref}: ${exactMatch.oldValue} -> ${exactMatch.newValue}) with 0 LLM quota…`
      : options.mode === 'ask'
        ? 'Analyzing circuit topology, values, sizing math, and ERC findings…'
        : useBlueprintPath
          ? `Updating declarative CircuitBlueprint JSON in ${options.mode.toUpperCase()} mode for clean full rewiring…`
          : `Planning lossless KiCad delta edits in ${options.mode.toUpperCase()} mode…`,
  });

  const verifiedLibIds = new Set<string>();
  const toolExecutor = createSymbolToolExecutor(options.symbolIndex, verifiedLibIds);
  const customRulesBlock = options.customRules?.trim()
    ? `\n\nUSER SCHEMATIC STYLE & GROUPING RULES (honor whenever electrically safe):\n${options.customRules.trim().slice(0, 2000)}`
    : '';
  const attachments = options.image ? [options.image] : undefined;
  const ytRef = extractYouTubeVideoRef(options.prompt);
  const videoUrls = ytRef
    ? [
        {
          uri: ytRef.canonicalUrl,
          startOffsetSec: ytRef.startOffsetSec,
          endOffsetSec: ytRef.endOffsetSec,
          fps: 0.5,
        },
      ]
    : undefined;
  const requestedModel = options.model?.trim() || options.transport.defaultModel;

  let result: EditExecutionResult;

  if (exactMatch) {
    if (opened.state.lockedRefs.includes(exactMatch.ref)) {
      await emit({
        type: 'conflict',
        code: 'LOCK_CONFLICT',
        message: `Cannot change ${exactMatch.ref} because it is locked. Unlock ${exactMatch.ref} in Explorer first.`,
        lockedRefs: [exactMatch.ref],
      });
      return;
    }

    const applied = await applySchematicOperations(
      opened.source,
      [{ op: 'updateProperty', ref: exactMatch.ref, property: 'Value', value: exactMatch.newValue }],
      options.symbolIndex,
      { projectName: opened.name, lockedRefs: opened.state.lockedRefs },
    );

    await emit({
      type: 'stage_complete',
      stage: 'Analyzing Open Schematic',
      durationMs: Math.round(performance.now() - planStart),
      detail: `Exact local edit applied (${exactMatch.ref} -> ${exactMatch.newValue}, 0 LLM calls).`,
    });

    const stageStart = performance.now();
    await emit({
      type: 'stage_start',
      stage: 'Staging & KiCad ERC',
      detail: 'Validating exact value edit with real KiCad ERC & Maker Safety…',
    });
    const staged = await validateStagedSchematic({
      stagedSource: applied.source,
      projectDir: opened.projectDir,
      projectName: opened.name,
      kicadCliPath: options.kicadCliPath,
      includeSvg: options.mode === 'review',
    });
    await emit({
      type: 'stage_complete',
      stage: 'Staging & KiCad ERC',
      durationMs: Math.round(performance.now() - stageStart),
      detail: `Staged check: ${beforeValidation.errorCount} -> ${staged.validation.errorCount} errors, ${beforeValidation.warningCount} -> ${staged.validation.warningCount} warnings.`,
    });

    result = {
      handledEarly: false,
      stagedSource: applied.source,
      appliedChanges: applied.changes,
      updatedBlueprint: null,
      afterValidation: staged.validation,
      afterSvg: staged.svg,
      replyText: `Updated ${exactMatch.ref} from ${exactMatch.oldValue} to ${exactMatch.newValue} locally (0 AI quota used) and verified with KiCad ERC.`,
      summaryText: `Set ${exactMatch.ref} to ${exactMatch.newValue}`,
      modelUsed: 'local-exact-edit',
      fallbackUsed: false,
      fallbackEvents: [],
      totalToolCalls: 0,
      repairAttempts: 0,
    };
  } else if (useBlueprintPath) {
    result = await runBlueprintEditPath({
      options,
      opened,
      parsedNetlist,
      beforeValidation,
      currentFindings,
      makerQuickRef,
      projectStatusAndNotesBlock,
      customRulesBlock,
      attachments,
      videoUrls,
      toolExecutor,
      maxRepairs,
      planStart,
      totalStart,
      emit,
    });
  } else {
    result = await runDeltaOrAskPath({
      options,
      opened,
      beforeValidation,
      schematicContext,
      makerQuickRef,
      projectStatusAndNotesBlock,
      customRulesBlock,
      attachments,
      videoUrls,
      toolExecutor,
      requestedModel,
      maxRepairs,
      planStart,
      totalStart,
      emit,
    });
  }

  if (result.handledEarly) return;

  // REVIEW FIRST MODE: store staged proposal & emit Before/After real KiCad SVG preview
  if (options.mode === 'review') {
    const proposal = options.proposalStore.create({
      schPath: opened.schPath,
      baseSha256: opened.sha256,
      summary: result.summaryText,
      reply: result.replyText,
      changes: result.appliedChanges,
      stagedSource: result.stagedSource,
      updatedBlueprint: result.updatedBlueprint,
      beforeValidation,
      afterValidation: result.afterValidation,
      afterSvg: result.afterSvg ?? { durationMs: 0, files: [] },
    });

    await emit({
      type: 'assistant_proposal',
      proposal: {
        id: proposal.id,
        schPath: proposal.schPath,
        baseSha256: proposal.baseSha256,
        summary: proposal.summary,
        reply: proposal.reply,
        changes: proposal.changes,
        beforeErrorCount: beforeValidation.errorCount,
        afterErrorCount: result.afterValidation.errorCount,
        beforeWarningCount: beforeValidation.warningCount,
        afterWarningCount: result.afterValidation.warningCount,
        afterValidation: result.afterValidation,
        afterSvg: proposal.afterSvg,
      },
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: result.modelUsed,
        toolCallsCount: result.totalToolCalls,
        repairAttempts: result.repairAttempts,
      },
    });
    return;
  }

  // AUTO MODE: check cancellation right before touching disk, then commit atomically
  if (options.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const commitStart = performance.now();
  await emit({
    type: 'stage_start',
    stage: 'Committing & Rendering',
    detail: 'Verifying SHA-256 disk hash, saving Undo snapshot & rendering live KiCad SVG…',
  });

  let committed;
  try {
    committed = await commitSchematicWrite({
      schPath: opened.schPath,
      newSource: result.stagedSource,
      expectedSha256: opened.sha256,
      source: 'ai-edit',
      summary: result.summaryText || result.appliedChanges.join('; '),
    });
    if (result.updatedBlueprint) {
      await saveProjectBlueprint(opened.schPath, result.updatedBlueprint, committed.opened.sha256);
    }
  } catch (err) {
    if (err instanceof ConcurrencyConflictError) {
      await emit({
        type: 'conflict',
        code: 'CONCURRENCY_CONFLICT',
        message: err.message,
        expectedSha256: err.expectedSha256,
        actualSha256: err.actualSha256,
      });
      return;
    }
    throw err;
  }

  const [finalValidation, svg, bom, kicadOutOfSync] = await Promise.all([
    runUnifiedValidation(committed.opened.schPath, cliOpts),
    exportSchematicSvg(committed.opened.schPath, undefined, cliOpts),
    exportSchematicBom(committed.opened.schPath, undefined, cliOpts),
    isSchematicLockedByKicad(committed.opened.schPath),
  ]);

  await emit({
    type: 'stage_complete',
    stage: 'Committing & Rendering',
    durationMs: Math.round(performance.now() - commitStart),
    detail: `Committed snapshot ${committed.snapshot.id} & rendered live SVG (${svg.durationMs}ms).`,
  });

  const updated = committed.opened;
  await emit({
    type: 'assistant_applied',
    reply: result.replyText,
    summary: result.summaryText || result.appliedChanges.join('; '),
    changes: result.appliedChanges,
    snapshot: committed.snapshot,
    kicadOutOfSync,
    beforeErrorCount: beforeValidation.errorCount,
    afterErrorCount: finalValidation.errorCount,
    project: {
      name: updated.name,
      projectDir: updated.projectDir,
      schPath: updated.schPath,
      proPath: updated.proPath,
      sha256: updated.sha256,
      mtimeMs: updated.mtimeMs,
      lockedByKicad: updated.lockedByKicad,
      symbols: updated.parsed.symbols,
      wireCount: updated.parsed.wires.length,
      labelCount: updated.parsed.labels.length,
      lockedRefs: updated.state.lockedRefs,
      diagnostics: updated.state.diagnostics,
      snapshots: updated.state.snapshots,
    },
    erc: finalValidation.rawKicadErc,
    validation: finalValidation,
    svg: {
      durationMs: svg.durationMs,
      files: svg.files.map((f) => ({ name: f.name, svg: f.svg })),
    },
    bom: {
      durationMs: bom.durationMs,
      csv: bom.csv,
      rows: bom.rows,
    },
    telemetry: {
      totalMs: Math.round(performance.now() - totalStart),
      model: result.modelUsed,
      requestedModel,
      fallbackUsed: result.fallbackUsed,
      fallbackEvents: result.fallbackEvents,
      toolCallsCount: result.totalToolCalls,
      repairAttempts: result.repairAttempts,
    },
  });
}
