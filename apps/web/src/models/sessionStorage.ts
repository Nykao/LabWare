import type {
  AiEffortLevel,
  CanvasViewMode,
  CustomSchematicRulesConfig,
  VoiceSettings,
  WorkspaceDensity,
} from '../types/ide';

const SESSION_STORAGE_KEY = 'labware.workspace.session.v2';
const MODEL_STORAGE_KEY = 'labware_model_v2';
const EFFORT_STORAGE_KEY = 'labware_effort_v2';
const CUSTOM_RULES_KEY = 'labware_custom_rules';
const VOICE_SETTINGS_KEY = 'labware_voice_settings';
const DENSITY_STORAGE_KEY = 'labware_density_v1';
const LAYOUT_DIMS_KEY = 'labware_layout_dims_v1';

export interface WorkspaceLayoutDims {
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
}

export const DEFAULT_LAYOUT_DIMS: WorkspaceLayoutDims = {
  leftWidth: 280,
  rightWidth: 350,
  bottomHeight: 220,
};

export interface PersistedWorkspaceSession {
  openTabPaths: string[];
  activePath: string | null;
  viewMode: CanvasViewMode;
  activePcbPath: string | null;
}

export const DEFAULT_CUSTOM_RULES: CustomSchematicRulesConfig = {
  enabled: false,
  hideFootprints: true,
  groupFunctionalBlocks: true,
  preferDirectWires: true,
  decoupleEveryIc: true,
  freeformRules: '',
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  autoSpeak: false,
  speechRate: 1.0,
};

export function serializeCustomRules(cfg: CustomSchematicRulesConfig): string | undefined {
  if (!cfg.enabled) return undefined;
  const lines: string[] = [];
  if (cfg.hideFootprints) lines.push('- Keep Footprint property labels hidden on the schematic.');
  if (cfg.groupFunctionalBlocks) {
    lines.push(
      '- Group parts by functional blocks left-to-right (Power -> MCU -> Sensors -> Drivers/Loads).',
    );
  }
  if (cfg.preferDirectWires) {
    lines.push('- Prefer clean orthogonal direct wires over net labels wherever non-crossing.');
  }
  if (cfg.decoupleEveryIc) {
    lines.push('- Include a 100nF decoupling capacitor beside every IC power rail.');
  }
  if (cfg.freeformRules.trim()) {
    lines.push(`- User custom rule: ${cfg.freeformRules.trim()}`);
  }
  return lines.length > 0 ? lines.join('\n') : undefined;
}

export function nowTimeStr(): string {
  return new Date().toLocaleTimeString();
}

export function loadWorkspaceSession(): PersistedWorkspaceSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PersistedWorkspaceSession) : null;
  } catch {
    return null;
  }
}

export function saveWorkspaceSession(session: PersistedWorkspaceSession): void {
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSelectedModel(): string {
  try {
    return localStorage.getItem(MODEL_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveSelectedModel(model: string): void {
  try {
    localStorage.setItem(MODEL_STORAGE_KEY, model);
  } catch {
    // Ignore
  }
}

export function loadSelectedEffort(): AiEffortLevel {
  try {
    return (localStorage.getItem(EFFORT_STORAGE_KEY) as AiEffortLevel) || 'high';
  } catch {
    return 'high';
  }
}

export function saveSelectedEffort(effort: AiEffortLevel): void {
  try {
    localStorage.setItem(EFFORT_STORAGE_KEY, effort);
  } catch {
    // Ignore
  }
}

export function loadCustomRules(): CustomSchematicRulesConfig {
  try {
    const raw = localStorage.getItem(CUSTOM_RULES_KEY);
    return raw
      ? { ...DEFAULT_CUSTOM_RULES, ...(JSON.parse(raw) as Partial<CustomSchematicRulesConfig>) }
      : DEFAULT_CUSTOM_RULES;
  } catch {
    return DEFAULT_CUSTOM_RULES;
  }
}

export function saveCustomRules(rules: CustomSchematicRulesConfig): void {
  try {
    localStorage.setItem(CUSTOM_RULES_KEY, JSON.stringify(rules));
  } catch {
    // Ignore
  }
}

export function loadVoiceSettings(): VoiceSettings {
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_KEY);
    return raw
      ? { ...DEFAULT_VOICE_SETTINGS, ...(JSON.parse(raw) as Partial<VoiceSettings>) }
      : DEFAULT_VOICE_SETTINGS;
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function saveVoiceSettings(settings: VoiceSettings): void {
  try {
    localStorage.setItem(VOICE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export function loadWorkspaceDensity(): WorkspaceDensity {
  try {
    return localStorage.getItem(DENSITY_STORAGE_KEY) === 'compact' ? 'compact' : 'default';
  } catch {
    return 'default';
  }
}

export function saveWorkspaceDensity(density: WorkspaceDensity): void {
  try {
    localStorage.setItem(DENSITY_STORAGE_KEY, density);
  } catch {
    // Ignore
  }
}

export function loadLayoutDims(): WorkspaceLayoutDims {
  try {
    const raw = localStorage.getItem(LAYOUT_DIMS_KEY);
    if (!raw) return DEFAULT_LAYOUT_DIMS;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutDims>;
    return {
      leftWidth: Math.min(440, Math.max(220, Number(parsed.leftWidth) || DEFAULT_LAYOUT_DIMS.leftWidth)),
      rightWidth: Math.min(500, Math.max(290, Number(parsed.rightWidth) || DEFAULT_LAYOUT_DIMS.rightWidth)),
      bottomHeight: Math.min(440, Math.max(150, Number(parsed.bottomHeight) || DEFAULT_LAYOUT_DIMS.bottomHeight)),
    };
  } catch {
    return DEFAULT_LAYOUT_DIMS;
  }
}

export function saveLayoutDims(dims: WorkspaceLayoutDims): void {
  try {
    localStorage.setItem(LAYOUT_DIMS_KEY, JSON.stringify(dims));
  } catch {
    // Ignore
  }
}
