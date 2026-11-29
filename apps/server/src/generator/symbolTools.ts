import { Type, type FunctionDeclaration } from '@google/genai';
import type { SymbolLibraryIndex, SymbolSourceKind } from '@labware/core';
import type { ToolCallExecutor } from '../gemini/client.js';

export const KICAD_SYMBOL_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_symbols',
    description:
      'Search real installed KiCad .kicad_sym libraries (22,000+ ICs with domain synonym support for AM/FM radios, audio amps, rotary encoders, regulators, speakers, antennas) and the datasheet-verified LabWare_Maker library. Always search for real IC/module symbols rather than substituting generic Connector_Generic headers!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search keywords, e.g. "ESP32-DevKit", "BME280", "SSD1306", "NE555", "LM7805", "NMOS", "LED"',
        },
        sourceKind: {
          type: Type.STRING,
          description: 'Optional filter: "labware-maker" for maker boards/modules or "official-kicad" for standard KiCad symbols',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Max results to return (default 12, max 25)',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_symbol_pins',
    description:
      'Retrieve the exact verified pin table (pin numbers, pin names, electrical types) and Maker hardware notes for a specific KiCad libId (e.g. "LabWare_Maker:ESP32-DevKit-V1-30pin" or "Timer:NE555P"). Call this before wiring any multi-pin IC, board, or module.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        libId: {
          type: Type.STRING,
          description: 'Exact "Library:Symbol" identifier returned by search_symbols',
        },
      },
      required: ['libId'],
    },
  },
];

export function createSymbolToolExecutor(
  symbolIndex: SymbolLibraryIndex,
  verifiedLibIds: Set<string>,
): ToolCallExecutor {
  return {
    declarations: KICAD_SYMBOL_TOOL_DECLARATIONS,
    async execute(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
      if (name === 'search_symbols') {
        const query = String(args.query ?? '').trim();
        const rawSource = typeof args.sourceKind === 'string' ? args.sourceKind : undefined;
        const sourceKind: SymbolSourceKind | undefined =
          rawSource === 'labware-maker' || rawSource === 'official-kicad' ? rawSource : undefined;
        const limit = Math.min(Math.max(Number(args.limit) || 12, 1), 25);

        const hits = symbolIndex.searchSymbols({ query, sourceKind, limit });
        for (const h of hits) {
          verifiedLibIds.add(h.libId);
        }
        return {
          count: hits.length,
          symbols: hits.map((h) => ({
            libId: h.libId,
            sourceKind: h.sourceKind,
            referencePrefix: h.referencePrefix,
            pinCount: h.pinCount,
            description: h.description,
            keywords: h.keywords,
          })),
        };
      }

      if (name === 'get_symbol_pins') {
        const libId = String(args.libId ?? '').trim();
        const detail = await symbolIndex.getSymbol(libId);
        if (!detail) {
          return {
            found: false,
            error: `Symbol "${libId}" does not exist. Call search_symbols to find a valid libId.`,
          };
        }
        verifiedLibIds.add(detail.libId);
        return {
          found: true,
          libId: detail.libId,
          referencePrefix: detail.referencePrefix,
          description: detail.description,
          makerMeta: detail.makerMeta
            ? {
                variant: detail.makerMeta.variant,
                logicVoltageV: detail.makerMeta.logicVoltageV,
                supplyVoltageRange: detail.makerMeta.supplyVoltageRange,
                notes: detail.makerMeta.notes,
              }
            : null,
          pins: detail.pins.map((p) => ({
            number: p.number,
            name: p.name,
            electricalType: p.electricalType,
          })),
        };
      }

      return { error: `Unknown tool "${name}"` };
    },
  };
}
