import { CircuitBlueprintSchema } from '@labware/core';
import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import { CIRCUIT_BLUEPRINT_GEMINI_SCHEMA } from '../generator/schemas.js';

const PinFieldSchema = z.union([z.string(), z.number()]).transform((v) => String(v));

export const AssistantDeltaOpSchema = z.object({
  op: z.enum([
    'addSymbol',
    'removeSymbol',
    'updateProperty',
    'replaceSymbol',
    'connectPins',
    'attachLabelToPin',
    'attachPowerToPin',
    'addNoConnect',
    'disconnectPin',
  ]),
  ref: z.string().optional(),
  libId: z.string().optional(),
  newLibId: z.string().optional(),
  value: z.union([z.string(), z.number()]).transform((v) => String(v)).optional(),
  newValue: z.union([z.string(), z.number()]).transform((v) => String(v)).optional(),
  property: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  pin: PinFieldSchema.optional(),
  fromRef: z.string().optional(),
  fromPin: PinFieldSchema.optional(),
  toRef: z.string().optional(),
  toPin: PinFieldSchema.optional(),
  style: z.enum(['wire', 'label']).optional(),
  netName: z.string().optional(),
  powerLibId: z.string().optional(),
});

export type AssistantDeltaOp = z.infer<typeof AssistantDeltaOpSchema>;

export const AssistantPlanSchema = z.object({
  inScope: z.boolean().default(true),
  reply: z.string().min(1),
  summary: z.string().default('Assistant update'),
  operations: z.array(AssistantDeltaOpSchema).default([]),
});

export type AssistantPlan = z.infer<typeof AssistantPlanSchema>;

export const AssistantBlueprintEditSchema = z.object({
  inScope: z.boolean().default(true),
  reply: z.string().min(1),
  summary: z.string().default('Updated schematic architecture'),
  blueprint: CircuitBlueprintSchema.optional(),
});

export type AssistantBlueprintEdit = z.infer<typeof AssistantBlueprintEditSchema>;

export const ASSISTANT_BLUEPRINT_EDIT_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    inScope: {
      type: Type.BOOLEAN,
      description: 'True if request relates to the open KiCad schematic; false if off-topic.',
    },
    reply: {
      type: Type.STRING,
      description:
        'Detailed, practical engineering explanation of the component swap/redesign, pin remapping, voltage-level/safety adjustments, and key sizing math.',
    },
    summary: {
      type: Type.STRING,
      description: 'Short 1-line snapshot summary of the structural change.',
    },
    blueprint: CIRCUIT_BLUEPRINT_GEMINI_SCHEMA,
  },
  required: ['inScope', 'reply', 'summary', 'blueprint'],
};

export const ASSISTANT_ASK_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    inScope: { type: Type.BOOLEAN },
    reply: { type: Type.STRING },
  },
  required: ['inScope', 'reply'],
};

export const ASSISTANT_PLAN_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    inScope: {
      type: Type.BOOLEAN,
      description: 'True if request relates to the open KiCad schematic; false if off-topic.',
    },
    reply: {
      type: Type.STRING,
      description: 'Concise engineering response or summary of edits.',
    },
    summary: {
      type: Type.STRING,
      description: 'Short 1-line snapshot summary.',
    },
    operations: {
      type: Type.ARRAY,
      description: 'Minimal lossless delta operations (empty [] in Ask mode or when out of scope).',
      items: {
        type: Type.OBJECT,
        properties: {
          op: {
            type: Type.STRING,
            enum: [
              'addSymbol',
              'removeSymbol',
              'updateProperty',
              'replaceSymbol',
              'connectPins',
              'attachLabelToPin',
              'attachPowerToPin',
              'addNoConnect',
              'disconnectPin',
            ],
          },
          ref: { type: Type.STRING },
          libId: { type: Type.STRING },
          newLibId: { type: Type.STRING },
          value: { type: Type.STRING },
          newValue: { type: Type.STRING },
          property: { type: Type.STRING },
          x: { type: Type.NUMBER },
          y: { type: Type.NUMBER },
          rotation: { type: Type.INTEGER },
          pin: { type: Type.STRING },
          fromRef: { type: Type.STRING },
          fromPin: { type: Type.STRING },
          toRef: { type: Type.STRING },
          toPin: { type: Type.STRING },
          style: { type: Type.STRING, enum: ['wire', 'label'] },
          netName: { type: Type.STRING },
          powerLibId: { type: Type.STRING },
        },
        required: ['op'],
      },
    },
  },
  required: ['inScope', 'reply', 'summary', 'operations'],
};
