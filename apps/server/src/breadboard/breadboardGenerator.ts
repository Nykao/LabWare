import { Type, type Schema } from '@google/genai';
import {
  BreadboardGuideSchema,
  BreadboardSectionSchema,
  exportSchematicBom,
  exportSchematicNetlist,
  openKicadProject,
  parseKicadNetlist,
  readBreadboardGuide,
  saveBreadboardGuide,
  type BreadboardGuide,
  type BreadboardSection,
} from '@labware/core';
import { z } from 'zod';
import type { AiEffortLevel, GeminiTransport } from '../gemini/client.js';

const LlmBreadboardGuideSchema = z.object({
  overview: z.string().min(10),
  safetyChecklist: z.array(z.string()).min(1),
  toolsAndParts: z
    .array(
      z.object({
        ref: z.string(),
        value: z.string(),
        breadboardNotes: z.string(),
      }),
    )
    .min(1),
  sections: z.array(BreadboardSectionSchema).min(1),
  firstPowerOnSteps: z.array(z.string()).min(1),
});

type LlmBreadboardGuide = z.infer<typeof LlmBreadboardGuideSchema>;

const BREADBOARD_SECTION_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    id: { type: Type.STRING, description: 'Short slug id such as power-rails or oled-display' },
    title: { type: Type.STRING, description: 'Clear step title' },
    targetRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
    placementTip: { type: Type.STRING, description: 'How to seat/orient parts on the breadboard' },
    wires: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          step: { type: Type.INTEGER },
          fromRef: { type: Type.STRING },
          fromPin: { type: Type.STRING },
          toRef: { type: Type.STRING },
          toPin: { type: Type.STRING },
          netName: { type: Type.STRING },
          wireColor: {
            type: Type.STRING,
            enum: ['Red', 'Black', 'Yellow', 'Blue', 'Green', 'Orange', 'White', 'Purple'],
          },
          note: { type: Type.STRING },
        },
        required: ['step', 'fromRef', 'fromPin', 'toRef', 'toPin', 'netName', 'wireColor', 'note'],
      },
    },
    verificationCheck: {
      type: Type.STRING,
      description: 'Quick multimeter/visual check before moving on',
    },
  },
  required: ['id', 'title', 'targetRefs', 'placementTip', 'wires', 'verificationCheck'],
};

const BREADBOARD_GUIDE_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    overview: { type: Type.STRING },
    safetyChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
    toolsAndParts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          ref: { type: Type.STRING },
          value: { type: Type.STRING },
          breadboardNotes: { type: Type.STRING },
        },
        required: ['ref', 'value', 'breadboardNotes'],
      },
    },
    sections: {
      type: Type.ARRAY,
      items: BREADBOARD_SECTION_GEMINI_SCHEMA,
    },
    firstPowerOnSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['overview', 'safetyChecklist', 'toolsAndParts', 'sections', 'firstPowerOnSteps'],
};

function buildRealNetlistBrief(params: {
  projectName: string;
  components: Array<{ ref: string; value: string; libId: string }>;
  nets: Array<{ name: string; nodes: Array<{ ref: string; pin: string; pinName?: string }> }>;
  projectNotes?: string;
}): string {
  const partLines = params.components
    .map((c) => `- ${c.ref}: value="${c.value}", symbol="${c.libId}"`)
    .join('\n');

  const netLines = params.nets
    .filter((n) => n.nodes.length > 0 && !/^unconnected-/i.test(n.name))
    .map((n) => {
      const pins = n.nodes
        .map((nd) => `${nd.ref}.pin${nd.pin}${nd.pinName ? `(${nd.pinName})` : ''}`)
        .join(' <-> ');
      return `- Net "${n.name}": ${pins}`;
    })
    .join('\n');

  const notesBlock = params.projectNotes?.trim()
    ? `\nUSER PROJECT NOTES:\n${params.projectNotes.trim()}\n`
    : '';

  return `PROJECT: ${params.projectName}
COMPONENTS (from real KiCad schematic):
${partLines || '(none)'}

REAL ELECTRICAL NETLIST (authoritative KiCad connections):
${netLines || '(no nets yet)'}
${notesBlock}`;
}

function renumberWireSteps(sections: BreadboardSection[]): BreadboardSection[] {
  let stepNum = 1;
  return sections.map((sec) => ({
    ...sec,
    wires: sec.wires.map((w) => ({
      ...w,
      step: stepNum++,
    })),
  }));
}

export interface GenerateBreadboardGuideOptions {
  schPath: string;
  transport: GeminiTransport;
  kicadCliPath?: string | null;
  model?: string;
  effort?: AiEffortLevel;
  scope?: 'full' | 'partial';
  sectionId?: string;
  targetRefs?: string[];
  userInstruction?: string;
}

export interface GenerateBreadboardGuideResult {
  guide: BreadboardGuide;
  scope: 'full' | 'partial';
  regeneratedSectionId?: string;
  modelUsed: string;
}

/**
 * Generates (or selectively regenerates a single section/component group of) an ultra-readable,
 * real-hardware step-by-step breadboard setup & wiring guide grounded strictly in the real KiCad netlist.
 */
export async function generateBreadboardGuide(
  options: GenerateBreadboardGuideOptions,
): Promise<GenerateBreadboardGuideResult> {
  if (!options.transport.isConfigured) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const opened = await openKicadProject(options.schPath);
  const cliOpts = { cliPath: options.kicadCliPath };
  const [netlistRaw, bom] = await Promise.all([
    exportSchematicNetlist(opened.schPath, undefined, cliOpts),
    exportSchematicBom(opened.schPath, undefined, cliOpts).catch(() => null),
  ]);
  const parsedNetlist = parseKicadNetlist(netlistRaw.rawSexpr);

  const nonPowerSymbols = opened.parsed.symbols.filter((s) => !s.isPower);
  if (nonPowerSymbols.length === 0) {
    throw new Error(
      'This schematic has no placed components yet. Generate or add components before creating a breadboard wiring guide.',
    );
  }

  const netlistBrief = buildRealNetlistBrief({
    projectName: opened.name,
    components: nonPowerSymbols.map((s) => ({
      ref: s.ref,
      value: s.value,
      libId: s.libId,
    })),
    nets: parsedNetlist.nets.map((n) => ({
      name: n.name.replace(/^\/+/, ''),
      nodes: n.nodes.map((nd) => ({
        ref: nd.ref,
        pin: nd.pin,
        pinName: nd.pinfunction || undefined,
      })),
    })),
    projectNotes: opened.state.notes,
  });

  const bomNote = bom?.rows?.length
    ? `\nBOM SUMMARY:\n${bom.rows.map((r) => `- ${r.refs} (${r.qty}x ${r.value})`).join('\n')}`
    : '';

  const scope = options.scope ?? 'full';
  const existingGuide = scope === 'partial' ? await readBreadboardGuide(opened.schPath) : null;

  if (scope === 'partial' && existingGuide) {
    const targetSection =
      (options.sectionId
        ? existingGuide.sections.find((s) => s.id === options.sectionId)
        : null) ??
      (options.targetRefs?.length
        ? existingGuide.sections.find((s) =>
            options.targetRefs!.some((r) => s.targetRefs.includes(r)),
          )
        : null);

    const focusDesc = targetSection
      ? `Regenerate ONLY section "${targetSection.title}" (id: "${targetSection.id}", components: ${targetSection.targetRefs.join(', ')}).`
      : options.targetRefs?.length
        ? `Create or replace a focused breadboard wiring section covering ONLY these components: ${options.targetRefs.join(', ')}.`
        : `Regenerate the focused breadboard section requested by the user.`;

    const systemInstruction = `You are a Master Electronics Prototyping Coach writing a crystal-clear, beginner-proof physical breadboard wiring section.
RULES:
1. Ground EVERY wire connection strictly in the provided REAL ELECTRICAL NETLIST — NEVER invent pins or nets.
2. Use standard breadboard wire color conventions: Red (+5V/+12V/VCC), Orange (+3.3V), Black (GND), Yellow/Blue (I2C SDA/SCL or SPI), Green/White/Purple (signals/GPIO/audio).
3. Keep every wire step short, concrete, and unambiguous (exact reference designator + pin number/name on both ends, e.g. "U1 pin 21 (GPIO21)" -> "U2 pin 4 (SDA)").
4. Include a practical placementTip (e.g. bridging the center trench for DIP ICs, orienting LED flat edge / electrolytic stripe) and a simple multimeter/visual verificationCheck before power-on.
5. Return ONLY valid JSON matching BreadboardSectionSchema.`;

    const prompt = `${netlistBrief}${bomNote}

TASK: ${focusDesc}
${options.userInstruction?.trim() ? `USER REQUEST: ${options.userInstruction.trim()}\n` : ''}
EXISTING OTHER SECTIONS (do NOT duplicate their wires unless shared power/signal):
${existingGuide.sections
  .filter((s) => s.id !== targetSection?.id)
  .map((s) => `- ${s.id}: ${s.title} [${s.targetRefs.join(', ')}]`)
  .join('\n')}`;

    const res = await options.transport.generateStructured<BreadboardSection>({
      stageName: 'Breadboard Guide (Partial Section Regen)',
      prompt,
      systemInstruction,
      responseSchema: BREADBOARD_SECTION_GEMINI_SCHEMA,
      zodSchema: BreadboardSectionSchema,
      modelOverride: options.model,
      effort: options.effort ?? 'low',
    });

    const newSection: BreadboardSection = {
      ...res.data,
      id: targetSection?.id || res.data.id || `section-${Date.now()}`,
    };

    const updatedSections = targetSection
      ? existingGuide.sections.map((s) => (s.id === targetSection.id ? newSection : s))
      : [...existingGuide.sections, newSection];

    const updatedGuide: BreadboardGuide = BreadboardGuideSchema.parse({
      ...existingGuide,
      generatedAt: new Date().toISOString(),
      schematicSha256: opened.sha256,
      sections: renumberWireSteps(updatedSections),
    });

    await saveBreadboardGuide(opened.schPath, updatedGuide);
    return {
      guide: updatedGuide,
      scope: 'partial',
      regeneratedSectionId: newSection.id,
      modelUsed: res.meta.model,
    };
  }

  // Full breadboard guide generation
  const systemInstruction = `You are a Master Electronics Prototyping Coach writing an ultra-readable, step-by-step physical solderless breadboard build & wiring guide so a maker can assemble the exact circuit on their workbench with zero mistakes.

RULES:
1. Ground EVERY component, pin number, pin name, and wire strictly in the provided REAL ELECTRICAL NETLIST — NEVER hallucinate connections.
2. Break the build into 2–5 logical, sequential sections (e.g., "1. Power Rails & Decoupling", "2. Controller & Core Setup", "3. Inputs / Sensors", "4. Outputs / Display / Audio").
3. Use standard wire color coding: Red (+5V/+12V/VCC), Orange (+3.3V), Black (GND), Blue/Yellow (I2C/SPI/UART), Green/White/Purple (GPIO/analog/audio).
4. For each component in toolsAndParts, give a crisp breadboard tip (polarity, notch orientation, pin 1, straddling center trench, or breakout header note).
5. Every section MUST include a clear placementTip, concrete pin-to-pin wire steps, and a short verificationCheck (continuity/polarity check before applying power).
6. Keep all wording crisp, scannable, and beginner-friendly (no walls of text).
7. Return ONLY valid JSON matching the required schema.`;

  const prompt = `${netlistBrief}${bomNote}
${options.userInstruction?.trim() ? `\nEXTRA USER GUIDANCE:\n${options.userInstruction.trim()}\n` : ''}
Generate the complete step-by-step breadboard wiring guide for "${opened.name}".`;

  const res = await options.transport.generateStructured<LlmBreadboardGuide>({
    stageName: 'Breadboard Guide (Full)',
    prompt,
    systemInstruction,
    responseSchema: BREADBOARD_GUIDE_GEMINI_SCHEMA,
    zodSchema: LlmBreadboardGuideSchema,
    modelOverride: options.model,
    effort: options.effort ?? 'medium',
  });

  const guide: BreadboardGuide = BreadboardGuideSchema.parse({
    projectName: opened.name,
    generatedAt: new Date().toISOString(),
    schematicSha256: opened.sha256,
    overview: res.data.overview,
    safetyChecklist: res.data.safetyChecklist,
    toolsAndParts: res.data.toolsAndParts,
    sections: renumberWireSteps(res.data.sections),
    firstPowerOnSteps: res.data.firstPowerOnSteps,
  });

  await saveBreadboardGuide(opened.schPath, guide);
  return {
    guide,
    scope: 'full',
    modelUsed: res.meta.model,
  };
}
