import {
  detectKicadEnvironment,
  SymbolLibraryIndex,
  type KicadEnvironmentInfo,
} from '@labware/core';
import { AssistantProposalStore } from '../assistant/proposalStore.js';
import { loadServerConfig, type ServerConfig } from '../config.js';
import { LabWareDebugLogger } from '../debug/debugLogger.js';
import { GoogleGenAiTransport, type GeminiTransport } from '../gemini/client.js';
import { ArchitecturePlanStore } from '../generator/architectureStore.js';
import { AiRunRegistry } from '../runs/runRegistry.js';
import { AnalysisCacheService } from '../services/analysisCacheService.js';

export interface ServerDeps {
  config?: ServerConfig;
  transport?: GeminiTransport;
  detectKicad?: (cliPath?: string | null) => Promise<KicadEnvironmentInfo>;
  symbolIndex?: SymbolLibraryIndex;
}

export interface ServerContext {
  config: ServerConfig;
  transport: GeminiTransport;
  detectKicad: (cliPath?: string | null) => Promise<KicadEnvironmentInfo>;
  proposalStore: AssistantProposalStore;
  architectureStore: ArchitecturePlanStore;
  runRegistry: AiRunRegistry;
  debugLogger: LabWareDebugLogger;
  analysisCache: AnalysisCacheService;
  getSymbolIndex: () => Promise<SymbolLibraryIndex>;
}

export function createServerContext(deps: ServerDeps = {}): ServerContext {
  const config = deps.config ?? loadServerConfig();
  const transport = deps.transport ?? new GoogleGenAiTransport(config);
  const detectKicad = deps.detectKicad ?? detectKicadEnvironment;
  const proposalStore = new AssistantProposalStore();
  const architectureStore = new ArchitecturePlanStore();
  const runRegistry = new AiRunRegistry(config.workspaceDir);
  const debugLogger = new LabWareDebugLogger(config.workspaceDir);
  const analysisCache = new AnalysisCacheService({ kicadCliPath: config.kicadCliPath });

  let cachedSymbolIndexPromise: Promise<SymbolLibraryIndex> | null = deps.symbolIndex
    ? Promise.resolve(deps.symbolIndex)
    : null;

  const getSymbolIndex = (): Promise<SymbolLibraryIndex> => {
    if (!cachedSymbolIndexPromise) {
      cachedSymbolIndexPromise = SymbolLibraryIndex.build({
        kicadCliPath: config.kicadCliPath,
      });
    }
    return cachedSymbolIndexPromise;
  };

  return {
    config,
    transport,
    detectKicad,
    proposalStore,
    architectureStore,
    runRegistry,
    debugLogger,
    analysisCache,
    getSymbolIndex,
  };
}
