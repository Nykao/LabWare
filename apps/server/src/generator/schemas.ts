import { Type, type Schema } from '@google/genai';
import { z } from 'zod';

export const SystemArchitectureSpecSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  requirements: z.array(z.string()).default([]),
  voltageDomainPlan: z.string().min(1),
  powerBudgetNote: z.string().default(''),
  subsystems: z
    .array(
      z.object({
        subsystem: z.string().min(1),
        chosenPart: z.string().min(1),
        why: z.string().default(''),
        mandatorySupportParts: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  tradeoffs: z.array(z.string()).default([]),
});

export type SystemArchitectureSpec = z.infer<typeof SystemArchitectureSpecSchema>;

export const SYSTEM_ARCHITECTURE_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: 'Clear engineering title for the circuit system' },
    summary: { type: Type.STRING, description: '1-2 sentence overview of the chosen architecture' },
    requirements: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Every functional requirement extracted from the user prompt so nothing is dropped',
    },
    voltageDomainPlan: {
      type: Type.STRING,
      description: 'Logic voltage (3.3V vs 5V), power supply rails, and any required LDO or level shifter',
    },
    powerBudgetNote: {
      type: Type.STRING,
      description: 'Estimated current draw and power rail source capacity (e.g., dedicated 5V/2A for audio/motors)',
    },
    subsystems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          subsystem: { type: Type.STRING, description: 'Functional block name (MCU, Radio Tuner, Audio Amp, Display, Controls, Power)' },
          chosenPart: { type: Type.STRING, description: 'Real concrete IC or module name (never generic placeholders)' },
          why: { type: Type.STRING, description: 'Why this part satisfies the requirement & voltage/RF constraints' },
          mandatorySupportParts: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Required datasheet passives/accessories (e.g., 100nF decoupling, 1uF AC input coupling caps, VREF bypass, FM whip + AM ferrite loop antenna, 10k volume pot, 4.7k I2C pull-ups)',
          },
        },
        required: ['subsystem', 'chosenPart', 'why', 'mandatorySupportParts'],
      },
    },
    tradeoffs: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Key engineering tradeoffs or bench notes (e.g., Class-AB vs Class-D amp noise on AM radio)',
    },
  },
  required: ['title', 'summary', 'requirements', 'voltageDomainPlan', 'subsystems'],
};

export const EeDesignAuditSchema = z.object({
  approved: z.boolean(),
  score: z.number().min(1).max(10).default(8),
  criticalIssues: z.array(z.string()).default([]),
  advisoryNotes: z.array(z.string()).default([]),
});

export type EeDesignAudit = z.infer<typeof EeDesignAuditSchema>;

export const EE_DESIGN_AUDIT_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    approved: {
      type: Type.BOOLEAN,
      description: 'True only if the schematic genuinely satisfies all user requirements and has no bench-breaking EE flaws',
    },
    score: {
      type: Type.INTEGER,
      description: 'Engineering quality score from 1 to 10',
    },
    criticalIssues: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Concrete functional or datasheet-completeness defects that MUST be fixed before presenting to the user (empty when approved)',
    },
    advisoryNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Concise non-blocking bench / PCB tips for the maker',
    },
  },
  required: ['approved', 'score', 'criticalIssues', 'advisoryNotes'],
};

export const CIRCUIT_BLUEPRINT_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    projectName: {
      type: Type.STRING,
      description: 'Short lowercase slug for the KiCad project folder, e.g. "esp32-weather-station"',
    },
    title: {
      type: Type.STRING,
      description: 'Human-readable title for the schematic title block',
    },
    summary: {
      type: Type.STRING,
      description: 'Concise 1-2 sentence explanation of how the circuit works for a maker',
    },
    parts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          ref: { type: Type.STRING, description: 'Unique reference designator (U1, R1, C1, D1, Q1, SW1, M1)' },
          libId: { type: Type.STRING, description: 'Exact verified KiCad or LabWare_Maker libId (e.g. "Device:R", "LabWare_Maker:ESP32-DevKit-V1-30pin")' },
          value: { type: Type.STRING, description: 'Real component value or part number (e.g. "10k", "330", "100nF", "IRLZ44N", "1N5819")' },
          stage: {
            type: Type.STRING,
            enum: ['power', 'input', 'control', 'driver', 'output'],
            description: 'Functional stage controlling clean left-to-right placement',
          },
          why: { type: Type.STRING, description: 'One concise plain-language sentence explaining why this part & value were chosen' },
        },
        required: ['ref', 'libId', 'value', 'stage', 'why'],
      },
    },
    connections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          netName: { type: Type.STRING, description: 'Descriptive net name (e.g. "+5V", "+3V3", "GND", "I2C_SDA", "I2C_SCL", "MOSFET_GATE", "LED_ANODE")' },
          isPowerRail: { type: Type.BOOLEAN, description: 'True if this net is a power rail or ground (+3V3, +5V, +12V, +9V, GND)' },
          powerLibId: { type: Type.STRING, description: 'Optional exact KiCad power symbol libId (e.g. "power:+5V", "power:+3V3", "power:+12V", "power:GND")' },
          pins: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                ref: { type: Type.STRING, description: 'Component reference matching parts[].ref' },
                pin: { type: Type.STRING, description: 'Exact verified pin number or pin name from get_symbol_pins' },
              },
              required: ['ref', 'pin'],
            },
          },
        },
        required: ['netName', 'pins'],
      },
    },
    noConnects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          ref: { type: Type.STRING },
          pin: { type: Type.STRING },
        },
        required: ['ref', 'pin'],
      },
    },
  },
  required: ['projectName', 'title', 'summary', 'parts', 'connections'],
};

export const VideoCircuitExtractionSchema = z.object({
  videoTitleOrTopic: z.string().min(1),
  circuitSummary: z.string().min(1),
  powerRails: z.array(z.string()).default([]),
  components: z
    .array(
      z.object({
        name: z.string().min(1),
        valueOrPartNumber: z.string().default(''),
        quantity: z.number().int().min(1).default(1),
        role: z.string().default(''),
      }),
    )
    .default([]),
  connections: z.array(z.string()).default([]),
  safetyWarnings: z.array(z.string()).default([]),
});

export type VideoCircuitExtraction = z.infer<typeof VideoCircuitExtractionSchema>;

export const VIDEO_CIRCUIT_EXTRACTION_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    videoTitleOrTopic: {
      type: Type.STRING,
      description: 'Short title or topic of the electronics circuit shown in the YouTube video',
    },
    circuitSummary: {
      type: Type.STRING,
      description: 'Clear 2-4 sentence technical description of the complete circuit shown or explained in the video',
    },
    powerRails: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Voltage rails mentioned or shown (e.g. "+5V", "+3V3", "+12V", "GND")',
    },
    components: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: 'Component type or board name (e.g. "ESP32", "Resistor", "N-MOSFET", "BME280")' },
          valueOrPartNumber: { type: Type.STRING, description: 'Exact value or part number seen/mentioned (e.g. "10k", "330 ohm", "IRLZ44N", "NE555")' },
          quantity: { type: Type.INTEGER, description: 'Count of this component' },
          role: { type: Type.STRING, description: 'Role in the circuit' },
        },
        required: ['name', 'valueOrPartNumber', 'quantity', 'role'],
      },
    },
    connections: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exact pin-to-pin or block-to-block wiring connections visible or narrated in the video',
    },
    safetyWarnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Any voltage hazards, missing current-limiting resistors, or safety notes noticed',
    },
  },
  required: ['videoTitleOrTopic', 'circuitSummary', 'powerRails', 'components', 'connections'],
};
