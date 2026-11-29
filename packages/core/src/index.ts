export {
  detectKicadEnvironment,
  evaluateKicadCompatibility,
  type GeminiQuotaHealth,
  type GeminiQuotaHealthLevel,
  type KicadCompatibilityStatus,
  type KicadEnvironmentInfo,
  type LabWareHealthResponse,
} from './kicad/detect.js';

export {
  clearKicadCliCache,
  exportPcbSvg,
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicPdf,
  exportSchematicSvg,
  getKicadLockFilePath,
  KicadCliError,
  listInstalledKicadDemoSchematics,
  openInKicad,
  openInPcbnew,
  parseCsvRows,
  resolveMacSchematicEditorApp,
  runKicadErc,
  type BomExportResult,
  type BomRow,
  type InstalledDemoSchematic,
  type KicadCliOptions,
  type KicadErcReport,
  type KicadErcViolation,
  type NetlistExportResult,
  type OpenInKicadResult,
  type PdfExportResult,
  type SvgExportFile,
  type SvgExportResult,
} from './kicad/cli.js';

export {
  compileBoardLayoutToKicadPcb,
  isBlankKicadPcb,
  type CompiledPcbLayoutResult,
} from './pcb/pcbLayoutCompiler.js';

export {
  cloneSexpr,
  escapeSexprString,
  findChild,
  findChildren,
  formatAtom,
  getAtomNumber,
  getAtomString,
  getTag,
  isAtom,
  isList,
  makeAtom,
  makeList,
  parseSexpr,
  serializeSexpr,
  type SexprAtom,
  type SexprList,
  type SexprNode,
} from './sexpr/parser.js';

export {
  buildMakerKicadSymFileContent,
  MAKER_SYMBOL_DEFINITIONS,
  MAKER_SYMBOL_META,
  type MakerPinSpec,
  type MakerSymbolDefinition,
} from './symbols/makerCatalogMeta.js';

export {
  buildStandaloneLibSymbolNode,
  extractStandaloneLibSymbolSexpr,
  parseKicadSymbolLibrary,
  scanKicadSymbolLibrarySummaries,
  type KiCadSymbolDetail,
  type KiCadSymbolPin,
  type KiCadSymbolSummary,
  type MakerSymbolVerificationMeta,
  type ParsedSymbolLibrary,
  type SymbolSourceKind,
} from './symbols/parser.js';

export {
  buildProjectSymLibTable,
  resolveBundledMakerLibraryPath,
  SymbolLibraryIndex,
  type SymbolIndexStats,
  type SymbolSearchOptions,
} from './symbols/symbolIndex.js';

export {
  applySchematicOperations,
  buildBlankKicadSchematic,
  buildMinimalKicadProjectJson,
  computePinWorldPosition,
  fmtCoord,
  parseKicadSchematic,
  roundMm,
  SchematicEngineError,
  snapToGrid,
  type ApplyOperationsOptions,
  type ApplyOperationsResult,
  type JunctionInfo,
  type LabelInfo,
  type NoConnectInfo,
  type ParsedSchematic,
  type PlacedSymbolInfo,
  type Point2D,
  type SchematicOperation,
  type WireSegmentInfo,
} from './schematic/engine.js';

export {
  BlueprintConnectionSchema,
  BlueprintPartSchema,
  BlueprintPinRefSchema,
  CircuitBlueprintSchema,
  compileBlueprintToSchematic,
  type CircuitBlueprint,
  type CompileBlueprintResult,
} from './schematic/blueprintCompiler.js';

export {
  parseKicadNetlist,
  type NetlistComponent,
  type NetlistNet,
  type NetlistNode,
  type ParsedKicadNetlist,
} from './validation/netlistParser.js';

export {
  checkPromptSafety,
  runMakerSafetyChecks,
  type MakerSafetyFinding,
  type PromptSafetyResult,
} from './validation/makerSafety.js';

export {
  runUnifiedValidation,
  type UnifiedFindingSource,
  type UnifiedValidationFinding,
  type UnifiedValidationReport,
} from './validation/unifiedValidation.js';

export {
  addPcbToProject,
  addSchematicToProject,
  BreadboardGuideSchema,
  BreadboardSectionSchema,
  BreadboardWireStepSchema,
  buildBlankKicadPcb,
  captureExternalKicadSnapshotIfChanged,
  commitSchematicWrite,
  computeSha256,
  ConcurrencyConflictError,
  createKicadProject,
  isSchematicLockedByKicad,
  listWorkspaceProjects,
  openKicadProject,
  readBreadboardGuide,
  readProjectBlueprint,
  readProjectLabwareState,
  restoreProjectSnapshot,
  sanitizeProjectSlug,
  saveBreadboardGuide,
  saveProjectBlueprint,
  setLockedComponentRefs,
  setPersistentDiagnostics,
  setProjectNotes,
  summarizeSchematicDiff,
  watchSchematicOnDisk,
  writeProjectLabwareState,
  type BreadboardGuide,
  type BreadboardSection,
  type BreadboardWireStep,
  type OpenedProjectSnapshot,
  type PersistentDiagnostic,
  type ProjectLabwareState,
  type ProjectPcbEntry,
  type ProjectSchematicEntry,
  type ProjectSummary,
  type SchematicDiskChangeEvent,
  type SnapshotRecord,
} from './schematic/workspace.js';

export {
  computeBoardPlacementLayout,
  detectMcuFromSchematic,
  generateFirmwareStarter,
  generatePcbStackupOptions,
  type BoardComponentPlacement,
  type BoardKeepoutZone,
  type BoardPlacementLayout,
  type BoardRatsnestLine,
  type BoardZoneKind,
  type DetectedMcuInfo,
  type FirmwareFramework,
  type FirmwareStarterResult,
  type PcbAdvisorResult,
  type PcbOptionProposal,
} from './validation/postSchematicAdvisor.js';

export * from './contracts/index.js';
