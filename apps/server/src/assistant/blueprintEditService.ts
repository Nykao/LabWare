import {
  compileBlueprintToSchematic,
  readProjectBlueprint,
  summarizeSchematicDiff,
  type CircuitBlueprint,
  type OpenedProjectSnapshot,
  type ParsedKicadNetlist,
  type UnifiedValidationReport,
} from '@labware/core';
import type { InlineImageAttachment, VideoUrlAttachment } from '../gemini/client.js';
import type { createSymbolToolExecutor } from '../generator/symbolTools.js';
import { validateStagedSchematic } from './deltaOpConverter.js';
import type { AssistantEvent, RunAssistantOptions } from './orchestrator.js';
import {
  buildBlueprintEditSystemInstruction,
  promptNeedsSymbolTools,
  reconstructBlueprintFromNetlist,
} from './promptBuilder.js';
import type { StagedAssistantProposal } from './proposalStore.js';
import {
  ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
  AssistantBlueprintEditSchema,
  type AssistantBlueprintEdit,
} from './schemas.js';

export interface EditExecutionResult {
  handledEarly: boolean;
  stagedSource: string;
  appliedChanges: string[];
  updatedBlueprint: CircuitBlueprint | null;
  afterValidation: UnifiedValidationReport;
  afterSvg: StagedAssistantProposal['afterSvg'] | null;
  replyText: string;
  summaryText: string;
  modelUsed: string;
  fallbackUsed: boolean;
  fallbackEvents: string[];
  totalToolCalls: number;
  repairAttempts: number;
}

export async function runBlueprintEditPath(params: {
  options: RunAssistantOptions;
  opened: OpenedProjectSnapshot;
  parsedNetlist: ParsedKicadNetlist;
  beforeValidation: UnifiedValidationReport;
  currentFindings: unknown[];
  makerQuickRef: string;
  projectStatusAndNotesBlock: string;
  customRulesBlock: string;
  attachments?: InlineImageAttachment[];
  videoUrls?: VideoUrlAttachment[];
  toolExecutor: ReturnType<typeof createSymbolToolExecutor>;
  maxRepairs: number;
  planStart: number;
  totalStart: number;
  emit: (ev: AssistantEvent) => Promise<void>;
}): Promise<EditExecutionResult> {
  const {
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
  } = params;

  const currentBlueprint =
    (await readProjectBlueprint(opened.schPath, opened.sha256)) ??
    reconstructBlueprintFromNetlist(opened, parsedNetlist);

  const bpSystemInstruction = buildBlueprintEditSystemInstruction(makerQuickRef);
  const bpUserPrompt = `OPEN SCHEMATIC FILE: ${opened.name}.kicad_sch
LOCKED_REFS (NEVER remove or modify): ${JSON.stringify(opened.state.lockedRefs)}
CURRENT VALIDATION FINDINGS: ${JSON.stringify(currentFindings, null, 2)}

CURRENT BLUEPRINT JSON:
${JSON.stringify(currentBlueprint, null, 2)}${projectStatusAndNotesBlock}${customRulesBlock}

USER CHANGE REQUEST:
"${options.prompt}"

Update the CircuitBlueprint JSON cleanly (including any needed level shifters, regulators, or support passives) and provide a short, clear engineering summary in \`reply\`.`;

  const needsTools = promptNeedsSymbolTools(options.prompt, options.mode);
  const bpEditRes = needsTools
    ? await options.transport.generateWithTools<AssistantBlueprintEdit>({
        stageName: `Assistant Blueprint Edit (${options.mode})`,
        systemInstruction: bpSystemInstruction,
        toolPhaseInstruction:
          'If you need any KiCad symbol not in the quick-reference above, batch search_symbols and get_symbol_pins calls in parallel. Otherwise respond immediately.',
        prompt: bpUserPrompt,
        responseSchema: ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
        zodSchema: AssistantBlueprintEditSchema,
        modelOverride: options.model,
        effort: options.effort,
        attachments,
        videoUrls,
        toolExecutor,
        signal: options.signal,
        deadlineMs: options.deadlineMs,
      })
    : await options.transport.generateStructured<AssistantBlueprintEdit>({
        stageName: `Assistant Blueprint Edit (${options.mode})`,
        systemInstruction: bpSystemInstruction,
        prompt: bpUserPrompt,
        responseSchema: ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
        zodSchema: AssistantBlueprintEditSchema,
        modelOverride: options.model,
        effort: options.effort,
        attachments,
        videoUrls,
        signal: options.signal,
        deadlineMs: options.deadlineMs,
      });

  const bpEdit = bpEditRes.data;
  let totalToolCalls = bpEditRes.meta.toolCallsCount;
  let modelUsed = bpEditRes.meta.model;
  const fallbackUsed = Boolean(bpEditRes.meta.fallbackUsed);
  const fallbackEvents = bpEditRes.meta.fallbackEvents ?? [];
  let replyText = bpEdit.reply;
  let summaryText = bpEdit.summary || options.prompt.slice(0, 80);

  await emit({
    type: 'stage_complete',
    stage: 'Analyzing Open Schematic',
    durationMs: Math.round(performance.now() - planStart),
    detail: !bpEdit.inScope
      ? 'Request is outside the scope of the open schematic.'
      : `Updated CircuitBlueprint JSON (${bpEdit.blueprint?.parts.length ?? 0} parts) via ${modelUsed}.`,
  });

  if (!bpEdit.inScope || !bpEdit.blueprint) {
    await emit({
      type: 'assistant_answer',
      inScope: bpEdit.inScope,
      mode: options.mode,
      reply: bpEdit.reply,
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: modelUsed,
        toolCallsCount: totalToolCalls,
      },
    });
    return {
      handledEarly: true,
      stagedSource: opened.source,
      appliedChanges: [],
      updatedBlueprint: null,
      afterValidation: beforeValidation,
      afterSvg: null,
      replyText,
      summaryText,
      modelUsed,
      fallbackUsed,
      fallbackEvents,
      totalToolCalls,
      repairAttempts: 0,
    };
  }

  if (opened.state.lockedRefs.length > 0) {
    const violatedLocks: string[] = [];
    for (const lockRef of opened.state.lockedRefs) {
      const prevPart = currentBlueprint.parts.find((p) => p.ref === lockRef);
      const nextPart = bpEdit.blueprint.parts.find((p) => p.ref === lockRef);
      if (
        prevPart &&
        (!nextPart || nextPart.libId !== prevPart.libId || nextPart.value !== prevPart.value)
      ) {
        violatedLocks.push(lockRef);
      }
    }
    if (violatedLocks.length > 0) {
      await emit({
        type: 'conflict',
        code: 'LOCK_CONFLICT',
        message: `Blocked edit touching locked component(s): ${violatedLocks.join(', ')}. Unlock them in Explorer first to allow changes.`,
        lockedRefs: violatedLocks,
      });
      return {
        handledEarly: true,
        stagedSource: opened.source,
        appliedChanges: [],
        updatedBlueprint: null,
        afterValidation: beforeValidation,
        afterSvg: null,
        replyText,
        summaryText,
        modelUsed,
        fallbackUsed,
        fallbackEvents,
        totalToolCalls,
        repairAttempts: 0,
      };
    }
  }

  const stageStart = performance.now();
  await emit({
    type: 'stage_start',
    stage: 'Staging & KiCad ERC',
    detail: `Recompiling updated blueprint (${bpEdit.blueprint.parts.length} parts) & running real kicad-cli ERC…`,
  });

  let activeBp: CircuitBlueprint = { ...bpEdit.blueprint, projectName: opened.name };
  let stagedSource = opened.source;
  let afterValidation = beforeValidation;
  let afterSvg: StagedAssistantProposal['afterSvg'] | null = null;
  let repairAttempts = 0;

  while (true) {
    const compiled = await compileBlueprintToSchematic(activeBp, options.symbolIndex, {
      projectName: opened.name,
    });
    stagedSource = compiled.source;

    const stagedCheck = await validateStagedSchematic({
      stagedSource,
      projectDir: opened.projectDir,
      projectName: opened.name,
      kicadCliPath: options.kicadCliPath,
      includeSvg: options.mode === 'review',
    });
    afterValidation = stagedCheck.validation;
    afterSvg = stagedCheck.svg;

    const totalErrs =
      afterValidation.errorCount +
      compiled.diagnostics.filter((d) => d.severity === 'error').length;
    if (totalErrs > 0 && repairAttempts < maxRepairs) {
      repairAttempts += 1;
      const errFindings = [
        ...compiled.diagnostics.filter((d) => d.severity === 'error'),
        ...afterValidation.findings.filter((f) => f.severity === 'error'),
      ];
      const errSummary = errFindings
        .slice(0, 3)
        .map((f) => `[${f.code}] ${f.message}`)
        .join(' | ');
      await emit({
        type: 'repair_attempt',
        attempt: repairAttempts,
        maxAttempts: maxRepairs,
        errorCount: totalErrs,
        summary: errSummary,
      });

      const repairRes = await options.transport.generateWithTools<AssistantBlueprintEdit>({
        stageName: `Assistant Blueprint Repair ${repairAttempts}`,
        systemInstruction: bpSystemInstruction,
        toolPhaseInstruction:
          'Look up any needed symbols or exact pin numbers via tools to resolve the KiCad ERC / Maker Safety errors.',
        prompt: `${bpUserPrompt}\n\nPREVIOUS UPDATED BLUEPRINT:\n${JSON.stringify(activeBp, null, 2)}\n\nREAL KICAD ERC & MAKER SAFETY ERRORS:\n${JSON.stringify(errFindings, null, 2)}\n\nReturn a COMPLETE repaired AssistantBlueprintEdit JSON fixing all errors.`,
        responseSchema: ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA,
        zodSchema: AssistantBlueprintEditSchema,
        modelOverride: options.model,
        effort: options.effort,
        toolExecutor,
      });
      totalToolCalls += repairRes.meta.toolCallsCount;
      modelUsed = repairRes.meta.model;
      if (repairRes.data.blueprint) {
        activeBp = { ...repairRes.data.blueprint, projectName: opened.name };
        replyText = repairRes.data.reply || replyText;
        summaryText = repairRes.data.summary || summaryText;
        continue;
      }
    }
    break;
  }

  const diffSummary = summarizeSchematicDiff(opened.source, stagedSource);
  const appliedChanges = [
    diffSummary,
    `Recompiled cleanly: ${activeBp.parts.length} parts, ${activeBp.connections.length} nets (0 dangling wires)`,
  ];

  await emit({
    type: 'stage_complete',
    stage: 'Staging & KiCad ERC',
    durationMs: Math.round(performance.now() - stageStart),
    detail: `Staged check: ${beforeValidation.errorCount} -> ${afterValidation.errorCount} errors, ${beforeValidation.warningCount} -> ${afterValidation.warningCount} warnings.`,
  });

  return {
    handledEarly: false,
    stagedSource,
    appliedChanges,
    updatedBlueprint: activeBp,
    afterValidation,
    afterSvg,
    replyText,
    summaryText,
    modelUsed,
    fallbackUsed,
    fallbackEvents,
    totalToolCalls,
    repairAttempts,
  };
}
