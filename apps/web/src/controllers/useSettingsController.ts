import { useCallback, useEffect, useState } from 'react';
import { useVoiceControl } from '../hooks/useVoiceControl';
import {
  loadCustomRules,
  loadSelectedEffort,
  loadSelectedModel,
  loadVoiceSettings,
  saveCustomRules,
  saveSelectedEffort,
  saveSelectedModel,
  saveVoiceSettings,
} from '../models/sessionStorage';
import type {
  AiEffortLevel,
  CustomSchematicRulesConfig,
  IdeTheme,
  ModelCatalogInfo,
  VoiceSettings,
} from '../types/ide';

export function useSettingsController() {
  const [theme, setTheme] = useState<IdeTheme>('dark');
  const [modelCatalog, setModelCatalog] = useState<ModelCatalogInfo | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>(loadSelectedModel);
  const [selectedEffort, setSelectedEffort] = useState<AiEffortLevel>(loadSelectedEffort);
  const [customRules, setCustomRules] = useState<CustomSchematicRulesConfig>(loadCustomRules);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(loadVoiceSettings);
  const voice = useVoiceControl(voiceSettings);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleModelChange = useCallback((nextModel: string) => {
    setSelectedModel(nextModel);
    saveSelectedModel(nextModel);
  }, []);

  const handleEffortChange = useCallback((nextEffort: AiEffortLevel) => {
    setSelectedEffort(nextEffort);
    saveSelectedEffort(nextEffort);
  }, []);

  const handleUpdateCustomRules = useCallback((next: CustomSchematicRulesConfig) => {
    setCustomRules(next);
    saveCustomRules(next);
  }, []);

  const handleUpdateVoiceSettings = useCallback((next: VoiceSettings) => {
    setVoiceSettings(next);
    saveVoiceSettings(next);
  }, []);

  const applyDefaultModelCatalog = useCallback((catalog: ModelCatalogInfo) => {
    setModelCatalog(catalog);
    setSelectedModel((prev) => prev || catalog.defaultModel);
  }, []);

  return {
    theme,
    toggleTheme,
    modelCatalog,
    applyDefaultModelCatalog,
    selectedModel,
    selectedEffort,
    customRules,
    voiceSettings,
    voice,
    handleModelChange,
    handleEffortChange,
    handleUpdateCustomRules,
    handleUpdateVoiceSettings,
  };
}
