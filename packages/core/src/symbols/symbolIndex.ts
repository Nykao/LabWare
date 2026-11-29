import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectKicadEnvironment } from '../kicad/detect.js';
import { MAKER_SYMBOL_META } from './makerCatalogMeta.js';
import {
  extractStandaloneLibSymbolSexpr,
  parseKicadSymbolLibrary,
  scanKicadSymbolLibrarySummaries,
  type KiCadSymbolDetail,
  type KiCadSymbolSummary,
  type ParsedSymbolLibrary,
  type SymbolSourceKind,
} from './parser.js';

const DOMAIN_SYNONYM_RULES: Array<{ pattern: RegExp; expansions: string[] }> = [
  {
    pattern: /\b(am\/fm|am\s+fm|am\s+radio|fm\s+radio|radio\s+tuner|radio\s+receiver|broadcast\s+radio|radio)\b/i,
    expansions: ['RF_AM_FM', 'Si4735', 'Si4730', 'Si4703', 'TEA5767', 'RDA5807', 'BK1088'],
  },
  {
    pattern: /\b(audio\s+amp|audio\s+amplifier|speaker\s+amp|class[\s-]?d|amplifier)\b/i,
    expansions: ['Amplifier_Audio', 'LM386', 'PAM8403', 'TDA2822', 'MAX98357', 'TPA3116', 'LM4871'],
  },
  {
    pattern: /\b(rotary\s+switch|rotary\s+encoder|tuning\s+knob|volume\s+knob|encoder|potentiometer|pot)\b/i,
    expansions: ['RotaryEncoder_Switch', 'RotaryEncoder', 'R_Potentiometer', 'SW_Rotary'],
  },
  {
    pattern: /\b(speaker|loudspeaker|buzzer|piezo)\b/i,
    expansions: ['Device:Speaker', 'Speaker', 'Buzzer'],
  },
  {
    pattern: /\b(antenna|whip|ferrite|loopstick)\b/i,
    expansions: ['Device:Antenna', 'Antenna_Loop', 'Antenna_Shield'],
  },
  {
    pattern: /\b(ldo|3\.3v\s+reg|5v\s+reg|voltage\s+regulator|linear\s+regulator)\b/i,
    expansions: ['AMS1117', 'LM1117', 'LM7805', 'AP2112', 'MCP1700', 'Regulator_Linear'],
  },
  {
    pattern: /\b(level\s+shifter|logic\s+shifter|5v\s+to\s+3\.3v)\b/i,
    expansions: ['BSS138', 'TXS0102', 'TXB0104', 'LabWare_Maker:BSS138-I2C-LevelShifter'],
  },
  {
    pattern: /\b(oled|screen|display|lcd)\b/i,
    expansions: ['SSD1306', 'Display_Character', 'Display_Graphic', 'ST7789'],
  },
  {
    pattern: /\b(mosfet|n-?mos|nmos|transistor\s+switch)\b/i,
    expansions: ['Device:Q_NMOS', 'IRLZ44N', '2N7000', 'AO3400'],
  },
];

function collectSynonymTokens(rawQuery: string): string[] {
  const out: string[] = [];
  for (const rule of DOMAIN_SYNONYM_RULES) {
    if (rule.pattern.test(rawQuery)) {
      for (const exp of rule.expansions) {
        out.push(exp.toLowerCase());
      }
    }
  }
  return Array.from(new Set(out));
}

export interface SymbolSearchOptions {
  query?: string;
  library?: string;
  sourceKind?: SymbolSourceKind;
  limit?: number;
}

export interface SymbolIndexStats {
  totalSymbols: number;
  officialLibraryCount: number;
  officialSymbolCount: number;
  makerSymbolCount: number;
  libraries: Array<{
    name: string;
    sourceKind: SymbolSourceKind;
    symbolCount: number;
  }>;
  indexedInMs: number;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves the bundled datasheet-verified `libraries/LabWare_Maker.kicad_sym` path
 * cleanly from both `packages/core/src/symbols/` (tsx/vitest) and `packages/core/dist/symbols/` (built).
 */
export async function resolveBundledMakerLibraryPath(): Promise<string | null> {
  const candidates = [
    path.resolve(__dirname, '../../../../libraries/LabWare_Maker.kicad_sym'),
    path.resolve(process.cwd(), 'libraries/LabWare_Maker.kicad_sym'),
    path.resolve(process.cwd(), '../../libraries/LabWare_Maker.kicad_sym'),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Generates a KiCad project-local `sym-lib-table` registering `LabWare_Maker.kicad_sym`
 * so desktop KiCad and `kicad-cli sch erc` resolve all Maker symbols with zero library warnings.
 */
export function buildProjectSymLibTable(makerLibraryPath: string): string {
  const escaped = makerLibraryPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `(sym_lib_table\n  (version 7)\n  (lib (name "LabWare_Maker")(type "KiCad")(uri "${escaped}")(options "")(descr "LabWare Datasheet-Verified Maker Library"))\n)\n`;
}

interface IndexedLibraryFile {
  name: string;
  sourceKind: SymbolSourceKind;
  sourcePath: string;
  symbolCount: number;
}

/**
 * Two-tier real KiCad symbol index:
 * - Tier 1: Fast scan of all official installed `.kicad_sym` files + bundled `LabWare_Maker.kicad_sym`.
 * - Tier 2: On-demand lossless AST parsing (cached per library file) for pin tables & standalone
 *   `(symbol "<lib>:<name>" ...)` extraction ready for `.kicad_sch` embedding.
 */
export class SymbolLibraryIndex {
  private readonly summariesByLibId = new Map<string, KiCadSymbolSummary>();
  private readonly summariesList: KiCadSymbolSummary[] = [];
  private readonly librariesByName = new Map<string, IndexedLibraryFile>();
  private readonly parsedLibraryCache = new Map<string, ParsedSymbolLibrary>();
  private indexedInMs = 0;

  static async build(options: {
    officialSymbolsDir?: string | null;
    makerLibraryPath?: string | null;
    kicadCliPath?: string | null;
  } = {}): Promise<SymbolLibraryIndex> {
    const start = performance.now();
    const index = new SymbolLibraryIndex();

    let officialDir = options.officialSymbolsDir ?? null;
    if (officialDir === null && options.officialSymbolsDir === undefined) {
      const env = await detectKicadEnvironment(options.kicadCliPath);
      officialDir = env.symbolsDir;
    }

    const makerPath =
      options.makerLibraryPath !== undefined
        ? options.makerLibraryPath
        : await resolveBundledMakerLibraryPath();

    // 1. Index bundled datasheet-verified LabWare Maker .kicad_sym library first
    if (makerPath) {
      await index.indexLibraryFile('LabWare_Maker', makerPath, 'labware-maker');
    }

    // 2. Index all real official KiCad .kicad_sym libraries installed on disk
    if (officialDir) {
      const entries = await fs.readdir(officialDir, { withFileTypes: true }).catch(() => []);
      const symFiles = entries
        .filter((e) => e.isFile() && e.name.endsWith('.kicad_sym'))
        .sort((a, b) => a.name.localeCompare(b.name));

      // Read & scan in bounded concurrent batches for fast startup
      const batchSize = 16;
      for (let i = 0; i < symFiles.length; i += batchSize) {
        const batch = symFiles.slice(i, i + batchSize);
        await Promise.all(
          batch.map((entry) => {
            const libName = entry.name.replace(/\.kicad_sym$/, '');
            const fullPath = path.join(officialDir!, entry.name);
            return index.indexLibraryFile(libName, fullPath, 'official-kicad');
          }),
        );
      }
    }

    index.indexedInMs = Math.round(performance.now() - start);
    return index;
  }

  private async indexLibraryFile(
    libraryName: string,
    filePath: string,
    sourceKind: SymbolSourceKind,
  ): Promise<void> {
    const source = await fs.readFile(filePath, 'utf8');
    const summaries = scanKicadSymbolLibrarySummaries(source, libraryName, filePath, sourceKind);
    this.librariesByName.set(libraryName, {
      name: libraryName,
      sourceKind,
      sourcePath: filePath,
      symbolCount: summaries.length,
    });
    for (const s of summaries) {
      this.summariesByLibId.set(s.libId, s);
      this.summariesList.push(s);
    }
  }

  getStats(): SymbolIndexStats {
    const libraries = Array.from(this.librariesByName.values())
      .map((l) => ({ name: l.name, sourceKind: l.sourceKind, symbolCount: l.symbolCount }))
      .sort((a, b) => {
        if (a.sourceKind !== b.sourceKind) {
          return a.sourceKind === 'labware-maker' ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });

    const makerSymbolCount = libraries
      .filter((l) => l.sourceKind === 'labware-maker')
      .reduce((acc, l) => acc + l.symbolCount, 0);
    const officialLibs = libraries.filter((l) => l.sourceKind === 'official-kicad');
    const officialSymbolCount = officialLibs.reduce((acc, l) => acc + l.symbolCount, 0);

    return {
      totalSymbols: this.summariesList.length,
      officialLibraryCount: officialLibs.length,
      officialSymbolCount,
      makerSymbolCount,
      libraries,
      indexedInMs: this.indexedInMs,
    };
  }

  hasSymbol(libId: string): boolean {
    return this.summariesByLibId.has(libId);
  }

  searchSymbols(options: SymbolSearchOptions = {}): KiCadSymbolSummary[] {
    const limit = Math.min(Math.max(options.limit ?? 30, 1), 200);
    const rawQuery = (options.query ?? '').trim().toLowerCase();
    const tokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
    const libFilter = options.library?.trim() || null;
    const sourceFilter = options.sourceKind ?? null;

    const scored: Array<{ item: KiCadSymbolSummary; score: number }> = [];

    for (const item of this.summariesList) {
      if (libFilter && item.library !== libFilter) continue;
      if (sourceFilter && item.sourceKind !== sourceFilter) continue;

      if (tokens.length === 0) {
        const baseScore = item.sourceKind === 'labware-maker' ? 10 : 1;
        scored.push({ item, score: baseScore });
        continue;
      }

      const libIdLower = item.libId.toLowerCase();
      const nameLower = item.name.toLowerCase();
      const libLower = item.library.toLowerCase();
      const descLower = item.description.toLowerCase();
      const kwLower = item.keywords.toLowerCase();

      let score = 0;
      let matchedAll = true;

      for (const tok of tokens) {
        if (libIdLower === tok) {
          score += 100;
        } else if (nameLower === tok) {
          score += 80;
        } else if (nameLower.startsWith(tok)) {
          score += 40;
        } else if (nameLower.includes(tok)) {
          score += 24;
        } else if (libLower === tok || libIdLower.includes(tok)) {
          score += 18;
        } else if (kwLower.includes(tok)) {
          score += 12;
        } else if (descLower.includes(tok)) {
          score += 8;
        } else {
          matchedAll = false;
          break;
        }
      }

      if (!matchedAll) continue;

      // Slight preference for common Device/power/LabWare_Maker symbols on ties
      if (item.sourceKind === 'labware-maker') score += 6;
      else if (item.library === 'Device' || item.library === 'power') score += 4;

      scored.push({ item, score });
    }

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.item.name.length - b.item.name.length ||
        a.item.libId.localeCompare(b.item.libId),
    );

    // If strict AND matching found very few results, augment with domain synonym expansion
    // so maker phrases like "AM/FM radio" or "audio amp" discover real KiCad ICs instead of generic connectors!
    if (tokens.length > 0 && scored.length < Math.min(limit, 5)) {
      const synonymTerms = collectSynonymTokens(rawQuery);
      if (synonymTerms.length > 0) {
        const alreadySeen = new Set(scored.map((s) => s.item.libId));
        const synScored: Array<{ item: KiCadSymbolSummary; score: number }> = [];

        for (const item of this.summariesList) {
          if (alreadySeen.has(item.libId)) continue;
          if (libFilter && item.library !== libFilter) continue;
          if (sourceFilter && item.sourceKind !== sourceFilter) continue;

          const libIdLower = item.libId.toLowerCase();
          const nameLower = item.name.toLowerCase();
          const libLower = item.library.toLowerCase();
          const descLower = item.description.toLowerCase();
          const kwLower = item.keywords.toLowerCase();

          let bestSynScore = 0;
          for (const syn of synonymTerms) {
            if (libIdLower === syn) bestSynScore = Math.max(bestSynScore, 75);
            else if (nameLower === syn) bestSynScore = Math.max(bestSynScore, 65);
            else if (nameLower.startsWith(syn)) bestSynScore = Math.max(bestSynScore, 45);
            else if (libLower === syn) bestSynScore = Math.max(bestSynScore, 30);
            else if (nameLower.includes(syn) || libIdLower.includes(syn)) bestSynScore = Math.max(bestSynScore, 24);
            else if (kwLower.includes(syn) || descLower.includes(syn)) bestSynScore = Math.max(bestSynScore, 14);
          }

          if (bestSynScore > 0) {
            if (item.sourceKind === 'labware-maker') bestSynScore += 8;
            else if (item.library === 'Device') bestSynScore += 4;
            synScored.push({ item, score: bestSynScore });
          }
        }

        synScored.sort(
          (a, b) =>
            b.score - a.score ||
            a.item.name.length - b.item.name.length ||
            a.item.libId.localeCompare(b.item.libId),
        );

        for (const entry of synScored) {
          scored.push(entry);
          if (scored.length >= limit) break;
        }
      }
    }

    return scored.slice(0, limit).map((x) => x.item);
  }

  private async loadParsedLibrary(libraryName: string): Promise<ParsedSymbolLibrary | null> {
    const cached = this.parsedLibraryCache.get(libraryName);
    if (cached) return cached;

    const libFile = this.librariesByName.get(libraryName);
    if (!libFile) return null;

    const source = await fs.readFile(libFile.sourcePath, 'utf8');
    const parsed = parseKicadSymbolLibrary(
      source,
      libFile.name,
      libFile.sourcePath,
      libFile.sourceKind,
    );
    this.parsedLibraryCache.set(libraryName, parsed);
    return parsed;
  }

  async getSymbol(libId: string): Promise<KiCadSymbolDetail | null> {
    const colonIdx = libId.indexOf(':');
    if (colonIdx <= 0) return null;
    const libraryName = libId.slice(0, colonIdx);
    const symbolName = libId.slice(colonIdx + 1);

    const parsed = await this.loadParsedLibrary(libraryName);
    if (!parsed) return null;

    const detail = parsed.detailsByName.get(symbolName);
    if (!detail) return null;

    const makerMeta = MAKER_SYMBOL_META[detail.libId];
    return makerMeta ? { ...detail, makerMeta } : detail;
  }

  /**
   * Extracts a complete, standalone `(symbol "<library>:<name>" ...)` S-expression with any
   * `(extends ...)` inheritance flattened, ready to embed inside `.kicad_sch` `(lib_symbols ...)`.
   */
  async extractLibSymbolSexpr(libId: string): Promise<string | null> {
    const colonIdx = libId.indexOf(':');
    if (colonIdx <= 0) return null;
    const libraryName = libId.slice(0, colonIdx);
    const symbolName = libId.slice(colonIdx + 1);

    const parsed = await this.loadParsedLibrary(libraryName);
    if (!parsed) return null;

    return extractStandaloneLibSymbolSexpr(parsed, symbolName);
  }
}
