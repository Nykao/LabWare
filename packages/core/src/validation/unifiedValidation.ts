import {
  exportSchematicNetlist,
  runKicadErc,
  type KicadCliOptions,
  type KicadErcReport,
} from '../kicad/cli.js';
import {
  readProjectLabwareState,
  type PersistentDiagnostic,
} from '../schematic/workspace.js';
import { runMakerSafetyChecks, type MakerSafetyFinding } from './makerSafety.js';
import { parseKicadNetlist, type ParsedKicadNetlist } from './netlistParser.js';

export type UnifiedFindingSource =
  | 'kicad-erc'
  | 'maker-safety'
  | 'synthesis'
  | 'repair'
  | 'safety'
  | 'sync';

export interface UnifiedValidationFinding {
  id: string;
  source: UnifiedFindingSource;
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  details: string;
  targetRefs: string[];
  targetNets: string[];
  suggestedFix?: string;
}

export interface UnifiedValidationReport {
  sourcePath: string;
  kicadVersion: string;
  findings: UnifiedValidationFinding[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
  kicadErcErrorCount: number;
  kicadErcWarningCount: number;
  makerSafetyErrorCount: number;
  makerSafetyWarningCount: number;
  persistentErrorCount: number;
  kicadErcDurationMs: number;
  safetyDurationMs: number;
  netlistSummary: {
    componentCount: number;
    netCount: number;
  };
  parsedNetlist?: ParsedKicadNetlist;
  rawKicadErc: KicadErcReport;
}

function extractRefsFromErcItems(items: Array<{ description: string }>): string[] {
  const refs = new Set<string>();
  // Matches English & localized KiCad item text like "symbol U1", "symbole U2", "composant SW1"
  const refRe = /\b(?:symbol|symbole|component|composant|part)\s+([A-Z]{1,4}\d+[A-Z]?)\b/gi;
  for (const it of items) {
    let m: RegExpExecArray | null;
    while ((m = refRe.exec(it.description)) !== null) {
      if (m[1]) refs.add(m[1].toUpperCase());
    }
  }
  return Array.from(refs);
}

function buildKicadErcSuggestedFix(code: string, description: string): string | undefined {
  if (code === 'pin_to_pin') {
    const descLower = description.toLowerCase();
    if (descLower.includes('power output') || descLower.includes('power_out')) {
      return 'An output or power_out pin is shorted to another power_out pin on the same rail. Use only ONE power source per rail (never tie a regulator VOUT to a dev-board 3V3/5V power_out pin, and never connect a signal output pin to a power rail).';
    }
    return 'Two output pins are connected directly together on the same net. Never short two outputs (e.g., sum stereo LOUT+ROUT through two separate 1k–10k series resistors, or connect output pins only to input/passive/bidirectional pins).';
  }
  if (code === 'pin_not_connected') {
    return 'Connect this pin to its intended net, or add it to noConnects if it is an intentionally unused optional pin (such as an unused switch contact or IC auxiliary pin).';
  }
  if (code === 'power_pin_not_driven') {
    return 'Ensure this power rail is driven by a power_out pin or has a power:PWR_FLAG attached.';
  }
  return undefined;
}

/**
 * Authoritative Module 4 Unified Validation Engine (VAL-1 + VAL-2 + VAL-3):
 * Combines real `kicad-cli sch erc`, deterministic Maker Safety rules parsed from KiCad's real
 * netlist, and persistent revision diagnostics from `.labware/state.json`.
 *
 * Guarantees R9: `errorCount` NEVER reports 0 if any persistent synthesis/repair diagnostic or
 * Maker Safety error remains unresolved.
 */
export async function runUnifiedValidation(
  schPath: string,
  options: KicadCliOptions = {},
): Promise<UnifiedValidationReport> {
  const [rawKicadErc, netlistRes, state] = await Promise.all([
    runKicadErc(schPath, options),
    exportSchematicNetlist(schPath, undefined, options),
    readProjectLabwareState(schPath),
  ]);

  const safetyStart = performance.now();
  const parsedNetlist = parseKicadNetlist(netlistRes.rawSexpr);
  const makerFindings: MakerSafetyFinding[] = runMakerSafetyChecks(parsedNetlist);
  const safetyDurationMs = Math.round(performance.now() - safetyStart);

  const findings: UnifiedValidationFinding[] = [];

  // 1. Persistent revision diagnostics (unresolved parts / failed repairs — closes R9!)
  for (const diag of state.diagnostics) {
    findings.push({
      id: diag.id,
      source: diag.source,
      code: diag.code,
      severity: diag.severity,
      message: diag.message,
      details: `Persisted ${diag.source} diagnostic (${diag.createdAt})`,
      targetRefs: diag.targetRefs ?? [],
      targetNets: [],
    });
  }

  // 2. Deterministic Maker Safety findings (VAL-2)
  for (const mf of makerFindings) {
    findings.push({
      id: mf.id,
      source: 'maker-safety',
      code: mf.code,
      severity: mf.severity,
      message: mf.message,
      details: mf.details,
      targetRefs: mf.targetRefs,
      targetNets: mf.targetNets,
      suggestedFix: mf.suggestedFix,
    });
  }

  // 3. Real KiCad ERC findings (VAL-1)
  rawKicadErc.violations.forEach((v, idx) => {
    const severity: 'error' | 'warning' | 'info' =
      v.severity === 'error' ? 'error' : v.severity === 'warning' ? 'warning' : 'info';
    const details =
      v.items
        .map(
          (it) =>
            `${it.description}${
              it.pos ? ` @ (${it.pos.x.toFixed(1)}, ${it.pos.y.toFixed(1)} mm)` : ''
            }`,
        )
        .join(' | ') || `Sheet ${v.sheetPath}`;

    findings.push({
      id: `kicad-erc-${v.type}-${idx}`,
      source: 'kicad-erc',
      code: v.type,
      severity,
      message: v.description,
      details,
      targetRefs: extractRefsFromErcItems(v.items),
      targetNets: [],
      suggestedFix: buildKicadErcSuggestedFix(v.type, v.description),
    });
  });

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;

  const makerSafetyErrorCount = makerFindings.filter((f) => f.severity === 'error').length;
  const makerSafetyWarningCount = makerFindings.filter((f) => f.severity === 'warning').length;
  const persistentErrorCount = state.diagnostics.filter((d) => d.severity === 'error').length;

  return {
    sourcePath: rawKicadErc.sourcePath,
    kicadVersion: rawKicadErc.kicadVersion,
    findings,
    errorCount,
    warningCount,
    infoCount,
    kicadErcErrorCount: rawKicadErc.errorCount,
    kicadErcWarningCount: rawKicadErc.warningCount,
    makerSafetyErrorCount,
    makerSafetyWarningCount,
    persistentErrorCount,
    kicadErcDurationMs: rawKicadErc.durationMs,
    safetyDurationMs,
    netlistSummary: {
      componentCount: parsedNetlist.components.length,
      netCount: parsedNetlist.nets.length,
    },
    parsedNetlist,
    rawKicadErc,
  };
}

export type { MakerSafetyFinding, PersistentDiagnostic };
