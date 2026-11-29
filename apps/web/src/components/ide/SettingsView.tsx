import {
  CheckCircle2,
  KeyRound,
  Mic,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CustomSchematicRulesConfig, VoiceSettings } from '../../types/ide';

interface ServerSettingsStatus {
  llm: {
    provider: 'gemini';
    configured: boolean;
    source: 'custom' | 'env' | 'none';
    maskedKey: string | null;
  };
  supportedProviders: Array<{
    id: string;
    label: string;
    live: boolean;
    keyPlaceholder: string;
    docsUrl: string;
  }>;
}

interface SettingsViewProps {
  customRules: CustomSchematicRulesConfig;
  voiceSettings: VoiceSettings;
  sttSupported: boolean;
  ttsSupported: boolean;
  onUpdateCustomRules: (next: CustomSchematicRulesConfig) => void;
  onUpdateVoiceSettings: (next: VoiceSettings) => void;
  onTestSpeak: () => void;
  onApiKeyUpdated: () => void;
}

export function SettingsView({
  customRules,
  voiceSettings,
  sttSupported,
  ttsSupported,
  onUpdateCustomRules,
  onUpdateVoiceSettings,
  onTestSpeak,
  onApiKeyUpdated,
}: SettingsViewProps) {
  const [serverSettings, setServerSettings] = useState<ServerSettingsStatus | null>(null);
  const [provider, setProvider] = useState('gemini');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keyMessage, setKeyMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadSettings = async () => {
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      if (res.ok) {
        setServerSettings((await res.json()) as ServerSettingsStatus);
      }
    } catch {
      // Ignore transient network errors
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const handleSaveApiKey = async () => {
    setSavingKey(true);
    setKeyMessage(null);
    try {
      const res = await fetch('/api/settings/api-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: apiKeyDraft.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        llm?: ServerSettingsStatus['llm'];
      };
      if (!res.ok) {
        setKeyMessage({ kind: 'err', text: data.error ?? 'Failed to save API key.' });
        return;
      }
      if (data.llm) {
        setServerSettings((prev) => (prev ? { ...prev, llm: data.llm! } : prev));
      }
      setApiKeyDraft('');
      setKeyMessage({ kind: 'ok', text: 'Custom API key active for this server session.' });
      onApiKeyUpdated();
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearApiKey = async () => {
    setSavingKey(true);
    setKeyMessage(null);
    try {
      const res = await fetch('/api/settings/api-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, clear: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        llm?: ServerSettingsStatus['llm'];
      };
      if (res.ok && data.llm) {
        setServerSettings((prev) => (prev ? { ...prev, llm: data.llm! } : prev));
        setKeyMessage({ kind: 'ok', text: 'Reverted to default server .env API key.' });
        onApiKeyUpdated();
      }
    } finally {
      setSavingKey(false);
    }
  };

  return (
    <>
      {/* LLM Provider & User API Key (notes.md #31) */}
      <div className="section-card">
        <div className="section-title">
          <span className="btn-row">
            <KeyRound size={13} aria-hidden="true" /> LLM Provider &amp; API Key
          </span>
          <span
            className={`badge ${serverSettings?.llm.configured ? 'badge-ok' : 'badge-err'}`}
          >
            {serverSettings?.llm.source === 'custom'
              ? 'Custom Key'
              : serverSettings?.llm.configured
                ? '.env Key'
                : 'Not Set'}
          </span>
        </div>

        <label className="muted" htmlFor="settings-llm-provider" style={{ fontSize: '0.72rem' }}>
          LLM Provider
        </label>
        <select
          id="settings-llm-provider"
          name="llmProvider"
          className="select-sm"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
        >
          {(serverSettings?.supportedProviders ?? [
            { id: 'gemini', label: 'Google Gemini (Active)', live: true },
          ]).map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        {serverSettings?.llm.maskedKey && (
          <div className="mono muted" style={{ fontSize: '0.69rem' }}>
            Active key: <strong>{serverSettings.llm.maskedKey}</strong> ({serverSettings.llm.source})
          </div>
        )}

        <form
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (apiKeyDraft.trim().length >= 10 && !savingKey) {
              void handleSaveApiKey();
            }
          }}
        >
          <label className="muted" htmlFor="settings-api-key" style={{ fontSize: '0.72rem' }}>
            Enter Your Own API Key (runtime override)
          </label>
          <input
            id="settings-api-key"
            name="llmApiKey"
            type="password"
            autoComplete="new-password"
            className="input-sm input-mono"
            value={apiKeyDraft}
            onChange={(e) => setApiKeyDraft(e.target.value)}
            placeholder="AIzaSy…"
          />

          <div className="btn-row">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={savingKey || apiKeyDraft.trim().length < 10}
            >
              <Save size={12} aria-hidden="true" /> Apply Key
            </button>
            {serverSettings?.llm.source === 'custom' && (
              <button
                type="button"
                className="btn"
                disabled={savingKey}
                onClick={() => void handleClearApiKey()}
              >
                <RotateCcw size={12} aria-hidden="true" /> Use .env Default
              </button>
            )}
          </div>
        </form>

        {keyMessage && (
          <div
            className={keyMessage.kind === 'ok' ? 'muted' : 'banner-err'}
            style={keyMessage.kind === 'ok' ? { color: 'var(--ok)', fontSize: '0.72rem' } : undefined}
          >
            {keyMessage.kind === 'ok' && (
              <CheckCircle2 size={12} style={{ verticalAlign: 'middle', marginInlineEnd: 4 }} />
            )}
            {keyMessage.text}
          </div>
        )}
      </div>

      {/* Voice Control Settings (notes.md #33-34) */}
      <div className="section-card">
        <div className="section-title">
          <span className="btn-row">
            <Mic size={13} aria-hidden="true" /> Voice Control (STT &amp; TTS)
          </span>
          <span className={`badge ${sttSupported || ttsSupported ? 'badge-ok' : 'badge-warn'}`}>
            {sttSupported && ttsSupported
              ? 'STT + TTS Ready'
              : ttsSupported
                ? 'TTS Only'
                : 'Limited'}
          </span>
        </div>

        <label
          htmlFor="settings-voice-autospeak"
          className="btn-row"
          style={{ cursor: 'pointer', fontSize: '0.75rem', flexWrap: 'nowrap', alignItems: 'flex-start' }}
        >
          <input
            id="settings-voice-autospeak"
            name="voiceAutoSpeak"
            type="checkbox"
            style={{ marginTop: 2, flexShrink: 0 }}
            checked={voiceSettings.autoSpeak}
            onChange={(e) =>
              onUpdateVoiceSettings({ ...voiceSettings, autoSpeak: e.target.checked })
            }
          />
          <span>Auto-speak Assistant replies aloud (TTS)</span>
        </label>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            htmlFor="settings-voice-rate"
            className="row-between muted"
            style={{ fontSize: '0.72rem' }}
          >
            <span>Speech Rate</span>
            <span className="mono">{voiceSettings.speechRate.toFixed(1)}×</span>
          </label>
          <input
            id="settings-voice-rate"
            name="voiceSpeechRate"
            type="range"
            min={0.7}
            max={1.5}
            step={0.1}
            value={voiceSettings.speechRate}
            onChange={(e) =>
              onUpdateVoiceSettings({ ...voiceSettings, speechRate: Number(e.target.value) })
            }
          />
        </div>

        <button
          type="button"
          className="btn"
          style={{ alignSelf: 'flex-start' }}
          disabled={!ttsSupported}
          onClick={onTestSpeak}
        >
          <Volume2 size={12} aria-hidden="true" /> Test Voice Output
        </button>
      </div>

      {/* Advanced: Custom Schematic Rules (notes.md #36) */}
      <details className="step-card" open={customRules.enabled}>
        <summary>
          <span className="btn-row">
            <SlidersHorizontal size={13} aria-hidden="true" /> Advanced: Schematic Rules
          </span>
          <span className={`badge ${customRules.enabled ? 'badge-ok' : 'badge-muted'}`}>
            {customRules.enabled ? 'Active' : 'Optional'}
          </span>
        </summary>
        <div className="step-card-body">
          <div className="muted" style={{ fontSize: '0.71rem' }}>
            Optional rules for advanced users controlling visibility, grouping, and layout style on
            generated &amp; edited schematics.
          </div>

          <label
            htmlFor="settings-rules-enabled"
            className="btn-row"
            style={{ cursor: 'pointer', fontSize: '0.74rem', fontWeight: 600, flexWrap: 'nowrap', alignItems: 'flex-start' }}
          >
            <input
              id="settings-rules-enabled"
              name="customRulesEnabled"
              type="checkbox"
              style={{ marginTop: 2, flexShrink: 0 }}
              checked={customRules.enabled}
              onChange={(e) =>
                onUpdateCustomRules({ ...customRules, enabled: e.target.checked })
              }
            />
            <span>Enable custom schematic rules in AI prompts</span>
          </label>

          <label
            htmlFor="settings-rule-hide-footprints"
            className="btn-row"
            style={{ cursor: 'pointer', fontSize: '0.72rem', flexWrap: 'nowrap', alignItems: 'flex-start' }}
          >
            <input
              id="settings-rule-hide-footprints"
              name="ruleHideFootprints"
              type="checkbox"
              style={{ marginTop: 2, flexShrink: 0 }}
              disabled={!customRules.enabled}
              checked={customRules.hideFootprints}
              onChange={(e) =>
                onUpdateCustomRules({ ...customRules, hideFootprints: e.target.checked })
              }
            />
            <span>Hide Footprint labels on schematic symbols</span>
          </label>

          <label
            htmlFor="settings-rule-group-blocks"
            className="btn-row"
            style={{ cursor: 'pointer', fontSize: '0.72rem', flexWrap: 'nowrap', alignItems: 'flex-start' }}
          >
            <input
              id="settings-rule-group-blocks"
              name="ruleGroupBlocks"
              type="checkbox"
              style={{ marginTop: 2, flexShrink: 0 }}
              disabled={!customRules.enabled}
              checked={customRules.groupFunctionalBlocks}
              onChange={(e) =>
                onUpdateCustomRules({ ...customRules, groupFunctionalBlocks: e.target.checked })
              }
            />
            <span>Group functional blocks (Power → MCU → Sensors → Loads)</span>
          </label>

          <label
            htmlFor="settings-rule-direct-wires"
            className="btn-row"
            style={{ cursor: 'pointer', fontSize: '0.72rem', flexWrap: 'nowrap', alignItems: 'flex-start' }}
          >
            <input
              id="settings-rule-direct-wires"
              name="ruleDirectWires"
              type="checkbox"
              style={{ marginTop: 2, flexShrink: 0 }}
              disabled={!customRules.enabled}
              checked={customRules.preferDirectWires}
              onChange={(e) =>
                onUpdateCustomRules({ ...customRules, preferDirectWires: e.target.checked })
              }
            />
            <span>Prefer orthogonal wires over net labels when non-crossing</span>
          </label>

          <label
            htmlFor="settings-rule-decouple"
            className="btn-row"
            style={{ cursor: 'pointer', fontSize: '0.72rem', flexWrap: 'nowrap', alignItems: 'flex-start' }}
          >
            <input
              id="settings-rule-decouple"
              name="ruleDecoupleEveryIc"
              type="checkbox"
              style={{ marginTop: 2, flexShrink: 0 }}
              disabled={!customRules.enabled}
              checked={customRules.decoupleEveryIc}
              onChange={(e) =>
                onUpdateCustomRules({ ...customRules, decoupleEveryIc: e.target.checked })
              }
            />
            <span>Always place 100nF decoupling capacitor beside every IC rail</span>
          </label>

          <label htmlFor="settings-rules-freeform" className="muted" style={{ fontSize: '0.71rem' }}>
            Custom Visibility / Grouping / Naming Rules
          </label>
          <textarea
            id="settings-rules-freeform"
            name="customRulesFreeform"
            className="composer-box"
            rows={3}
            disabled={!customRules.enabled}
            value={customRules.freeformRules}
            onChange={(e) =>
              onUpdateCustomRules({ ...customRules, freeformRules: e.target.value })
            }
            placeholder="e.g. Group I2C pull-ups near the sensor; hide datasheet text; label all power nets explicitly…"
          />
        </div>
      </details>
    </>
  );
}
