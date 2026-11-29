import {
  applySchematicOperations,
  SchematicEngineError,
  type OpenedProjectSnapshot,
  type SchematicOperation,
  type UnifiedValidationReport,
} from '@labware/core';
import type { AiEffortLevel, InlineImageAttachment, VideoUrlAttachment } from '../gemini/client.js';
import type { createSymbolToolExecutor } from '../generator/symbolTools.js';
import type { EditExecutionResult } from './blueprintEditService.js';
import { convertDeltaOpsToEngineOps, validateStagedSchematic } from './deltaOpConverter.js';
import type { AssistantEvent, RunAssistantOptions } from './orchestrator.js';
import {
  buildSystemInstruction,
  isSimpleLocalValueEdit,
  promptNeedsSymbolTools,
} from './promptBuilder.js';
import type { StagedAssistantProposal } from './proposalStore.js';
import {
  ASSISTANT_ASK_GEMINI_SCHEMA,
  ASSISTANT_PLAN_GEMINI_SCHEMA,
  AssistantPlanSchema,
  type AssistantPlan,
} from './schemas.js';

export async function runDeltaOrAskPath(params: {
  options: RunAssistantOptions;
  opened: OpenedProjectSnapshot;
  beforeValidation: UnifiedValidationReport;
  schematicContext: Record<string, unknown>;
  makerQuickRef: string;
  projectStatusAndNotesBlock: string;
  customRulesBlock: string;
  attachments?: InlineImageAttachment[];
  videoUrls?: VideoUrlAttachment[];
  toolExecutor: ReturnType<typeof createSymbolToolExecutor>;
  requestedModel: string;
  maxRepairs: number;
  planStart: number;
  totalStart: number;
  emit: (ev: AssistantEvent) => Promise<void>;
}): Promise<EditExecutionResult> {
  const {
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
  } = params;

  const systemInstruction = buildSystemInstruction(options.mode, makerQuickRef);
  const userPrompt = `OPEN SCHEMATIC STATE (live from disk):
${JSON.stringify(schematicContext, null, 2)}${projectStatusAndNotesBlock}${customRulesBlock}

USER REQUEST:
"${options.prompt}"`;

  const needsTools = promptNeedsSymbolTools(options.prompt, options.mode);
  const activeSchema =
    options.mode === 'ask' ? ASSISTANT_ASK_GEMINI_SCHEMA : ASSISTANT_PLAN_GEMINI_SCHEMA;
  const effectiveEffort: AiEffortLevel | undefined =
    options.mode !== 'ask' && isSimpleLocalValueEdit(options.prompt) ? 'low' : options.effort;

  const planRes = needsTools
    ? await options.transport.generateWithTools<AssistantPlan>({
        stageName: `Assistant (${options.mode})`,
        systemInstruction,
        toolPhaseInstruction:
          'If you need any KiCad symbol not listed in the quick-reference above, batch search_symbols and get_symbol_pins calls in parallel. Otherwise respond immediately.',
        prompt: userPrompt,
        responseSchema: activeSchema,
        zodSchema: AssistantPlanSchema,
        modelOverride: options.model,
        effort: effectiveEffort,
        attachments,
        videoUrls,
        toolExecutor,
        signal: options.signal,
        deadlineMs: options.deadlineMs,
      })
    : await options.transport.generateStructured<AssistantPlan>({
        stageName: `Assistant (${options.mode})`,
        systemInstruction,
        prompt: userPrompt,
        responseSchema: activeSchema,
        zodSchema: AssistantPlanSchema,
        modelOverride: options.model,
        effort: effectiveEffort,
        attachments,
        videoUrls,
        signal: options.signal,
        deadlineMs: options.deadlineMs,
      });

  let plan = planRes.data;
  let totalToolCalls = planRes.meta.toolCallsCount;
  let modelUsed = planRes.meta.model;
  const fallbackUsed = Boolean(planRes.meta.fallbackUsed);
  const fallbackEvents = planRes.meta.fallbackEvents ?? [];

  await emit({
    type: 'stage_complete',
    stage: 'Analyzing Open Schematic',
    durationMs: Math.round(performance.now() - planStart),
    detail: !plan.inScope
      ? 'Request is outside the scope of the open schematic.'
      : options.mode === 'ask' || plan.operations.length === 0
        ? `Prepared engineering response via ${modelUsed}${fallbackUsed ? ' (fallback)' : ''}.`
        : `Planned ${plan.operations.length} lossless delta operation(s) via ${modelUsed}${fallbackUsed ? ' (fallback)' : ''}.`,
  });

  if (!plan.inScope || options.mode === 'ask' || plan.operations.length === 0) {
    await emit({
      type: 'assistant_answer',
      inScope: plan.inScope,
      mode: options.mode,
      reply: plan.reply,
      telemetry: {
        totalMs: Math.round(performance.now() - totalStart),
        model: modelUsed,
        requestedModel,
        fallbackUsed,
        fallbackEvents,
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
      replyText: plan.reply,
      summaryText: plan.summary || options.prompt.slice(0, 80),
      modelUsed,
      fallbackUsed,
      fallbackEvents,
      totalToolCalls,
      repairAttempts: 0,
    };
  }

  const stageStart = performance.now();
  await emit({
    type: 'stage_start',
    stage: 'Staging & KiCad ERC',
    detail: `Applying ${plan.operations.length} delta operation(s) in staging & running real kicad-cli ERC…`,
  });

  let stagedSource = opened.source;
  let appliedChanges: string[] = [];
  let afterValidation = beforeValidation;
  let afterSvg: StagedAssistantProposal['afterSvg'] | null = null;
  let repairAttempts = 0;

  while (true) {
    let engineOps: SchematicOperation[];
    let applied;
    try {
      engineOps = convertDeltaOpsToEngineOps(plan.operations, opened.parsed.symbols);
      applied = await applySchematicOperations(opened.source, engineOps, options.symbolIndex, {
        projectName: opened.name,
        lockedRefs: opened.state.lockedRefs,
      });
      if (applied.source === opened.source) {
        throw new SchematicEngineError(
          'INVALID_SCHEMATIC',
          'Delta operations produced zero changes to the schematic file. Ensure ref, property (e.g. "Value"), and new value are specified accurately.',
        );
      }
    } catch (err) {
      if (err instanceof SchematicEngineError && err.code === 'LOCK_CONFLICT') {
        await emit({
          type: 'conflict',
          code: 'LOCK_CONFLICT',
          message: err.message,
          lockedRefs: err.lockedRefs ?? [],
        });
        return {
          handledEarly: true,
          stagedSource: opened.source,
          appliedChanges: [],
          updatedBlueprint: null,
          afterValidation: beforeValidation,
          afterSvg: null,
          replyText: '',
          summaryText: '',
          modelUsed,
          fallbackUsed,
          fallbackEvents,
          totalToolCalls,
          repairAttempts,
        };
      }

      const errMsg = err instanceof Error ? err.message : String(err);
      if (repairAttempts < maxRepairs) {
        repairAttempts += 1;
        await emit({
          type: 'repair_attempt',
          attempt: repairAttempts,
          maxAttempts: maxRepairs,
          errorCount: 1,
          summary: errMsg,
        });
        const repairNeedsTools =
          err instanceof SchematicEngineError &&
          (err.code === 'SYMBOL_NOT_FOUND' || err.code === 'PIN_NOT_FOUND');
        const repairRes = repairNeedsTools
          ? await options.transport.generateWithTools<AssistantPlan>({
              stageName: `Assistant Repair ${repairAttempts}`,
              systemInstruction,
              toolPhaseInstruction:
                'Look up any needed symbols or exact pin numbers via tools to fix the schematic engine error.',
              prompt: `${userPrompt}\n\nPREVIOUS OPERATIONS FAILED TO APPLY:\n${JSON.stringify(plan.operations, null, 2)}\n\nERROR:\n${errMsg}\n\nReturn a repaired AssistantPlan JSON with valid operations.`,
              responseSchema: ASSISTANT_PLAN_GEMINI_SCHEMA,
              zodSchema: AssistantPlanSchema,
              modelOverride: options.model,
              effort: options.effort,
              toolExecutor,
            })
          : await options.transport.generateStructured<AssistantPlan>({
              stageName: `Assistant Repair ${repairAttempts}`,
              systemInstruction,
              prompt: `${userPrompt}\n\nPREVIOUS OPERATIONS FAILED TO APPLY:\n${JSON.stringify(plan.operations, null, 2)}\n\nERROR:\n${errMsg}\n\nReturn a repaired AssistantPlan JSON with complete required fields for every operation.`,
              responseSchema: ASSISTANT_PLAN_GEMINI_SCHEMA,
              zodSchema: AssistantPlanSchema,
              modelOverride: options.model,
              effort: options.effort,
            });
        totalToolCalls += repairRes.meta.toolCallsCount;
        modelUsed = repairRes.meta.model;
        plan = repairRes.data;
        continue;
      }
      throw err;
    }

    stagedSource = applied.source;
    appliedChanges = applied.changes;

    const stagedCheck = await validateStagedSchematic({
      stagedSource,
      projectDir: opened.projectDir,
      projectName: opened.name,
      kicadCliPath: options.kicadCliPath,
      includeSvg: options.mode === 'review',
    });
    afterValidation = stagedCheck.validation;
    afterSvg = stagedCheck.svg;

    if (afterValidation.errorCount > 0 && repairAttempts < maxRepairs) {
      repairAttempts += 1;
      const errFindings = afterValidation.findings.filter((f) => f.severity === 'error');
      const errSummary = errFindings
        .slice(0, 3)
        .map((f) => `[${f.code}] ${f.message}`)
        .join(' | ');
      await emit({
        type: 'repair_attempt',
        attempt: repairAttempts,
        maxAttempts: maxRepairs,
        errorCount: afterValidation.errorCount,
        summary: errSummary,
      });

      const repairRes = await options.transport.generateStructured<AssistantPlan>({
        stageName: `Assistant Repair ${repairAttempts}`,
        systemInstruction,
        prompt: `${userPrompt}\n\nPREVIOUS DELTA OPERATIONS:\n${JSON.stringify(plan.operations, null, 2)}\n\nREAL KICAD ERC & MAKER SAFETY ERRORS ON STAGED SCHEMATIC:\n${JSON.stringify(errFindings, null, 2)}\n\nReturn a COMPLETE repaired AssistantPlan JSON fixing all errors.`,
        responseSchema: ASSISTANT_PLAN_GEMINI_SCHEMA,
        zodSchema: AssistantPlanSchema,
        modelOverride: options.model,
        effort: options.effort,
      });
      totalToolCalls += repairRes.meta.toolCallsCount;
      modelUsed = repairRes.meta.model;
      plan = repairRes.data;
      continue;
    }

    break;
  }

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
    updatedBlueprint: null,
    afterValidation,
    afterSvg,
    replyText: plan.reply,
    summaryText: plan.summary || options.prompt.slice(0, 80),
    modelUsed,
    fallbackUsed,
    fallbackEvents,
    totalToolCalls,
    repairAttempts,
  };
}
