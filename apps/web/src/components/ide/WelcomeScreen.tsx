import type { InstalledDemoSchematic, ProjectSummary } from '@labware/core';
import {
  AlertCircle,
  Bug,
  Check,
  ChevronRight,
  ClipboardCopy,
  Clock,
  Cpu,
  Eye,
  FileCode2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  ImagePlus,
  Link2,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveAiRun,
  GeminiQuotaStatus,
  GeneratePromptPayload,
  InlineImageAttachment,
  PendingArchitecturePlan,
  RetryableAiAction,
} from '../../types/ide';
import { LongRunStatusNotice } from './LongRunStatusNotice';

const EXAMPLE_PROMPTS = [
  {
    label: '12V → 3.3V ADC divider',
    prompt: 'Voltage divider from 12V to 3.3V for an ADC input with a 100nF filter capacitor',
  },
  {
    label: 'ESP32-S3 + BME280 + LED',
    prompt: 'ESP32-S3 with BME280 I2C sensor and a 330 ohm status LED',
  },
  {
    label: 'Arduino MOSFET motor driver',
    prompt: 'Arduino Uno driving a 12V DC motor via N-MOSFET with a flyback diode',
  },
  {
    label: '230V AC lamp dimmer',
    prompt: 'Dim a 230V AC lamp with an ESP32',
  },
];

type ExpandedStartAction = 'none' | 'new' | 'clone' | 'open';

function formatRelativeTime(mtimeMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(mtimeMs).toLocaleDateString();
}

function shortenPath(fullPath: string): string {
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 3) return fullPath;
  return `…/${parts.slice(-3).join('/')}`;
}

export interface WelcomeScreenProps {
  projects: ProjectSummary[];
  demos: InstalledDemoSchematic[];
  busy: boolean;
  error: string | null;
  lastFailedAction: RetryableAiAction | null;
  geminiConfigured: boolean;
  geminiQuota: GeminiQuotaStatus;
  activeAiRun: ActiveAiRun | null;
  elapsedSec: number;
  pendingArchitecture: PendingArchitecturePlan | null;
  onOpenSettings?: () => void;
  onRecheckQuota?: () => void;
  onRetryAction: (action: RetryableAiAction) => void;
  onCopyDebugReport: () => Promise<boolean>;
  onDebugWithAi: (errorMessage?: string, failedPrompt?: string) => void;
  onOpenTerminal?: () => void;
  onCancelAiRun: () => void;
  onClearError: () => void;
  onApproveArchitecture: (plan: PendingArchitecturePlan, userTweaks?: string) => void;
  onDiscardArchitecture: () => void;
  onCreateProject: (name: string) => void;
  onCloneProject: (params: {
    repoUrl: string;
    name?: string;
    branch?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onOpenSchematic: (schPath: string) => void;
  onGenerateFromPrompt: (payload: GeneratePromptPayload) => void;
}

export function WelcomeScreen({
  projects,
  demos,
  busy,
  error,
  lastFailedAction,
  geminiConfigured,
  geminiQuota,
  activeAiRun,
  elapsedSec,
  pendingArchitecture,
  onOpenSettings,
  onRecheckQuota,
  onRetryAction,
  onCopyDebugReport,
  onDebugWithAi,
  onOpenTerminal,
  onCancelAiRun,
  onClearError,
  onApproveArchitecture,
  onDiscardArchitecture,
  onCreateProject,
  onCloneProject,
  onOpenSchematic,
  onGenerateFromPrompt,
}: WelcomeScreenProps) {
  const [welcomePrompt, setWelcomePrompt] = useState('');
  const [welcomeSpecUrl, setWelcomeSpecUrl] = useState('');
  const [welcomeBom, setWelcomeBom] = useState('');
  const [welcomeImage, setWelcomeImage] = useState<InlineImageAttachment | null>(null);
  const [showContextInputs, setShowContextInputs] = useState(false);
  const [planFirst, setPlanFirst] = useState(false);
  const [archTweaksDraft, setArchTweaksDraft] = useState('');
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  // Antigravity Start action drawers (clean at rest; expand inline on click)
  const [expandedAction, setExpandedAction] = useState<ExpandedStartAction>('none');
  const [newProjectName, setNewProjectName] = useState('');
  const [cloneRepoUrl, setCloneRepoUrl] = useState('');
  const [cloneFolderName, setCloneFolderName] = useState('');
  const [cloneBranch, setCloneBranch] = useState('');
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [openSchPath, setOpenSchPath] = useState('');

  // Recent projects filter & pagination
  const [recentQuery, setRecentQuery] = useState('');
  const [showAllRecent, setShowAllRecent] = useState(false);

  const newInputRef = useRef<HTMLInputElement | null>(null);
  const cloneInputRef = useRef<HTMLInputElement | null>(null);
  const openInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (expandedAction === 'new') {
      requestAnimationFrame(() => newInputRef.current?.focus());
    } else if (expandedAction === 'clone') {
      requestAnimationFrame(() => cloneInputRef.current?.focus());
    } else if (expandedAction === 'open') {
      requestAnimationFrame(() => openInputRef.current?.focus());
    }
  }, [expandedAction]);

  const toggleStartAction = (action: Exclude<ExpandedStartAction, 'none'>) => {
    setCloneError(null);
    setExpandedAction((prev) => (prev === action ? 'none' : action));
  };

  const handleWelcomeImagePick = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return;
      setWelcomeImage({
        mimeType: file.type || 'image/png',
        dataBase64: dataUrl.slice(commaIdx + 1),
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const submitWelcomeGenerate = () => {
    if (!welcomePrompt.trim() || busy) return;
    setArchTweaksDraft('');
    onGenerateFromPrompt({
      prompt: welcomePrompt.trim(),
      specUrl: welcomeSpecUrl.trim() || undefined,
      bomText: welcomeBom.trim() || undefined,
      image: welcomeImage ?? undefined,
      planFirst,
    });
  };

  const submitCreateProject = () => {
    const trimmed = newProjectName.trim();
    if (!trimmed || busy) return;
    onCreateProject(trimmed);
    setNewProjectName('');
    setExpandedAction('none');
  };

  const submitCloneRepo = async () => {
    const url = cloneRepoUrl.trim();
    if (!url || busy || cloning) return;
    setCloning(true);
    setCloneError(null);
    const result = await onCloneProject({
      repoUrl: url,
      name: cloneFolderName.trim() || undefined,
      branch: cloneBranch.trim() || undefined,
    });
    setCloning(false);
    if (result.ok) {
      setCloneRepoUrl('');
      setCloneFolderName('');
      setCloneBranch('');
      setExpandedAction('none');
    } else {
      setCloneError(result.error ?? 'Failed to clone repository.');
    }
  };

  const sortedProjects = useMemo(() => {
    const sorted = [...projects].sort((a, b) => b.mtimeMs - a.mtimeMs);
    const q = recentQuery.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.projectDir.toLowerCase().includes(q) ||
        (p.notes ?? '').toLowerCase().includes(q),
    );
  }, [projects, recentQuery]);

  const visibleRecent = showAllRecent ? sortedProjects : sortedProjects.slice(0, 6);

  const uniqueDemos = useMemo(
    () => Array.from(new Map(demos.map((d) => [d.project, d])).values()).slice(0, 4),
    [demos],
  );

  return (
    <div className="welcome-shell">
      {/* Minimal Antigravity-style Welcome Header */}
      <header className="welcome-header">
        <div className="welcome-brand">
          <div className="welcome-brand-mark" aria-hidden="true">
            <Cpu size={20} />
          </div>
          <div>
            <h1>LabWare</h1>
            <p className="muted" style={{ margin: 0 }}>
              AI Hardware IDE for native KiCad schematics
            </p>
          </div>
        </div>

        <button
          type="button"
          className={`badge ${
            geminiQuota.exhausted
              ? 'badge-quota-err'
              : geminiQuota.warning
                ? 'badge-warn'
                : geminiConfigured
                  ? 'badge-ok'
                  : 'badge-quota-err'
          }`}
          style={{ border: 0, cursor: 'pointer' }}
          title={
            geminiQuota.exhausted
              ? geminiQuota.reason || 'Gemini quota reached — click to open Settings and switch API key'
              : geminiQuota.warning
                ? geminiQuota.reason || 'Approaching Gemini rate or quota limit'
                : geminiConfigured
                  ? 'Gemini API verified ready'
                  : 'GEMINI_API_KEY not set — click to configure in Settings'
          }
          onClick={() => onOpenSettings?.()}
        >
          {geminiQuota.state === 'auth_error'
            ? '✕ Invalid Gemini API Key'
            : geminiQuota.exhausted
              ? '✕ Gemini Quota Exceeded — Update Key'
              : geminiQuota.warning
                ? '⚠ Gemini Nearing Limit'
                : geminiConfigured
                  ? '✓ Live Gemini Ready'
                  : '✕ GEMINI_API_KEY Unset'}
        </button>
      </header>

      {/* Contextual Error / Proactive Quota Alerts */}
      {error && lastFailedAction && (
        <div className="banner-err" role="alert" style={{ flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start' }}>
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <div style={{ fontSize: '0.8rem', lineHeight: 1.45 }}>
              <strong>Last generation failed:</strong> {error}
            </div>
          </div>
          <div className="btn-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                onClearError();
                onRetryAction(lastFailedAction);
              }}
            >
              <RefreshCw size={12} aria-hidden="true" /> Restart / Retry
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                onDebugWithAi(
                  error,
                  lastFailedAction.kind === 'generate'
                    ? lastFailedAction.payload.prompt
                    : lastFailedAction.prompt,
                )
              }
            >
              <Bug size={12} aria-hidden="true" /> Debug with AI
            </button>
            <button type="button" className="btn" onClick={() => void onCopyDebugReport()}>
              <ClipboardCopy size={12} aria-hidden="true" /> Copy Debug Report
            </button>
            <button type="button" className="btn" onClick={onClearError}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {geminiQuota.exhausted && (
        <div
          className="banner-err"
          role="alert"
          style={{ flexDirection: 'column', gap: 6, fontSize: '0.8rem' }}
        >
          <div>
            <strong>
              {geminiQuota.state === 'auth_error'
                ? 'Invalid Gemini API Key:'
                : 'Gemini API Quota Exhausted:'}
            </strong>{' '}
            {geminiQuota.reason ||
              `Your current API key reached its token/rate limit (${geminiQuota.updatedAt ?? 'recent'}). Switch keys in Settings or wait for quota reset.`}
          </div>
          <div className="btn-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onOpenSettings?.()}
            >
              Open Settings &amp; Switch Key
            </button>
            {onRecheckQuota && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={onRecheckQuota}
              >
                <RefreshCw size={13} aria-hidden="true" /> Re-check Quota
              </button>
            )}
          </div>
        </div>
      )}

      {!geminiQuota.exhausted && geminiQuota.warning && (
        <div className="banner-info" role="status" style={{ fontSize: '0.78rem' }}>
          <strong>⚠ Early Quota Warning:</strong>{' '}
          {geminiQuota.reason || 'High recent API usage — approaching Gemini rate/quota limit.'}
        </div>
      )}

      {/* 1. Primary Hero Prompt Field */}
      <section className="welcome-composer-card" aria-label="Prompt field">
        <textarea
          id="welcome-generate-prompt"
          name="welcomePrompt"
          aria-label="Describe a circuit to generate"
          className="welcome-prompt-input"
          rows={3}
          value={welcomePrompt}
          disabled={busy}
          onChange={(e) => setWelcomePrompt(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              welcomePrompt.trim() &&
              !busy
            ) {
              e.preventDefault();
              submitWelcomeGenerate();
            }
          }}
          placeholder="Describe a circuit to build, paste a YouTube tutorial link, or specify parts… (Enter to generate, Shift+Enter for new line)"
        />

        {showContextInputs && (
          <div className="welcome-context-drawer">
            <input
              id="welcome-spec-url"
              name="welcomeSpecUrl"
              aria-label="Specification or datasheet URL"
              type="url"
              className="input-sm input-mono"
              value={welcomeSpecUrl}
              disabled={busy}
              onChange={(e) => setWelcomeSpecUrl(e.target.value)}
              placeholder="Optional spec / datasheet URL (https://…)"
            />
            <textarea
              id="welcome-parts-bom"
              name="welcomePartsBom"
              aria-label="Parts BOM"
              className="composer-box"
              rows={2}
              value={welcomeBom}
              disabled={busy}
              onChange={(e) => setWelcomeBom(e.target.value)}
              placeholder="Optional parts BOM (e.g. ESP32, BME280, SSD1306, 330R, Red LED)…"
            />
          </div>
        )}

        <div className="welcome-composer-footer">
          <div className="btn-row" style={{ gap: 6 }}>
            <input
              ref={imgInputRef}
              id="welcome-reference-image"
              name="welcomeReferenceImage"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleWelcomeImagePick(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => imgInputRef.current?.click()}
            >
              <ImagePlus size={13} aria-hidden="true" />
              <span>{welcomeImage ? welcomeImage.name : 'Attach Image'}</span>
            </button>
            {welcomeImage && (
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Remove attached image"
                title="Remove image"
                onClick={() => setWelcomeImage(null)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={`btn ${showContextInputs ? 'btn-icon-active' : ''}`}
              disabled={busy}
              onClick={() => setShowContextInputs((v) => !v)}
            >
              <Link2 size={13} aria-hidden="true" />
              <span>Spec / BOM</span>
            </button>
            <label
              htmlFor="welcome-plan-first"
              className="btn-row muted"
              style={{ cursor: 'pointer', gap: 5, flexWrap: 'nowrap', marginInlineStart: 4 }}
              title="Review System Architecture (MCU, voltage domains, ICs, support passives & tradeoffs) before wiring"
            >
              <input
                id="welcome-plan-first"
                name="planFirst"
                type="checkbox"
                disabled={busy}
                checked={planFirst}
                onChange={(e) => setPlanFirst(e.target.checked)}
              />
              <span>Plan First</span>
            </label>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !welcomePrompt.trim()}
            onClick={submitWelcomeGenerate}
          >
            {activeAiRun ? (
              <>
                <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                <span>{planFirst ? 'Planning…' : 'Generating…'}</span>
              </>
            ) : (
              <>
                <Sparkles size={13} aria-hidden="true" />
                <span>{planFirst ? 'Propose Architecture' : 'Generate Schematic'}</span>
              </>
            )}
          </button>
        </div>

        {/* Starter Prompt Chips */}
        <div className="welcome-chip-row">
          <span className="muted" style={{ fontSize: '0.73rem' }}>
            Try:
          </span>
          {EXAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              className="welcome-chip"
              disabled={busy}
              title={sample.prompt}
              onClick={() => setWelcomePrompt(sample.prompt)}
            >
              {sample.label}
            </button>
          ))}
        </div>

        {/* Interactive Plan-First Architecture Review Card */}
        {pendingArchitecture && (
          <div
            className="section-card"
            style={{ borderColor: 'var(--accent)', background: 'var(--bg-elevated)', marginTop: 4 }}
          >
            <div className="section-title">
              <span className="btn-row">
                <Eye size={13} aria-hidden="true" /> Architecture Review —{' '}
                {pendingArchitecture.architecture.title}
              </span>
              <span className="badge badge-info">
                {pendingArchitecture.model} · {(pendingArchitecture.totalMs / 1000).toFixed(1)}s
              </span>
            </div>
            <div className="muted" style={{ fontSize: '0.76rem' }}>
              {pendingArchitecture.architecture.summary}
            </div>
            <div className="muted" style={{ fontSize: '0.74rem' }}>
              <strong>Voltage &amp; Power Plan:</strong>{' '}
              {pendingArchitecture.architecture.voltageDomainPlan}
              {pendingArchitecture.architecture.powerBudgetNote
                ? ` · ${pendingArchitecture.architecture.powerBudgetNote}`
                : ''}
            </div>
            {pendingArchitecture.architecture.requirements.length > 0 && (
              <div style={{ fontSize: '0.73rem' }}>
                <strong>Requirements Checklist:</strong>{' '}
                <span className="muted">
                  {pendingArchitecture.architecture.requirements.join(' · ')}
                </span>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {pendingArchitecture.architecture.subsystems.map((sub, idx) => (
                <div
                  key={idx}
                  className="section-card"
                  style={{ padding: '6px 8px', gap: 2, background: 'var(--bg-surface)' }}
                >
                  <div className="row-between">
                    <strong style={{ fontSize: '0.75rem' }}>
                      {sub.subsystem}: <span className="mono">{sub.chosenPart}</span>
                    </strong>
                  </div>
                  <div className="muted" style={{ fontSize: '0.72rem' }}>
                    {sub.why}
                  </div>
                  {sub.mandatorySupportParts.length > 0 && (
                    <div className="mono muted" style={{ fontSize: '0.69rem' }}>
                      Support parts: {sub.mandatorySupportParts.join(', ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {pendingArchitecture.architecture.tradeoffs.length > 0 && (
              <div className="muted" style={{ fontSize: '0.72rem' }}>
                <strong>Tradeoffs:</strong> {pendingArchitecture.architecture.tradeoffs.join(' · ')}
              </div>
            )}
            <input
              id="welcome-arch-tweaks"
              name="architectureTweaks"
              aria-label="Optional architecture tweaks before building"
              type="text"
              className="input-sm"
              disabled={busy}
              value={archTweaksDraft}
              onChange={(e) => setArchTweaksDraft(e.target.value)}
              placeholder="Optional tweak before building (e.g. Use LM386 mono instead of PAM8403)…"
            />
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => {
                  const tweaks = archTweaksDraft.trim() || undefined;
                  setArchTweaksDraft('');
                  onApproveArchitecture(pendingArchitecture, tweaks);
                }}
              >
                <Check size={12} aria-hidden="true" /> Approve &amp; Build Schematic
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setArchTweaksDraft('');
                  onDiscardArchitecture();
                }}
              >
                <X size={12} aria-hidden="true" /> Discard Plan
              </button>
            </div>
          </div>
        )}

        {/* Active Generation Progress */}
        {activeAiRun && activeAiRun.kind === 'generate' && (
          <div className="banner-info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="row-between">
              <span className="btn-row">
                <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                <strong>Generating real KiCad schematic…</strong>
              </span>
              <span className="badge badge-info mono">{elapsedSec.toFixed(1)}s</span>
            </div>
            {activeAiRun.stages.map((st, idx) => (
              <div key={idx} className="mono" style={{ fontSize: '0.72rem' }}>
                {st.status === 'done' ? '✓' : '…'} {st.stage}
                {st.durationMs !== undefined ? ` (${st.durationMs}ms)` : ''} — {st.detail}
              </div>
            ))}
            {activeAiRun.repairs.map((rp) => (
              <div key={rp.attempt} className="mono" style={{ fontSize: '0.72rem', color: 'var(--warn)' }}>
                ↻ Repair {rp.attempt}/{rp.maxAttempts} ({rp.errorCount} err): {rp.summary}
              </div>
            ))}
            <LongRunStatusNotice
              run={activeAiRun}
              elapsedSec={elapsedSec}
              onOpenTerminal={onOpenTerminal}
              onCancelAiRun={onCancelAiRun}
            />
          </div>
        )}
      </section>

      {/* 2. Antigravity Two-Column Grid: Start Actions + Recent Projects */}
      <div className="welcome-grid">
        {/* Left Column: Start (New Project, Clone Git Repo, Open Existing) */}
        <section className="welcome-column" aria-labelledby="welcome-start-heading">
          <h2 id="welcome-start-heading" className="welcome-section-heading">
            Start
          </h2>

          <ul className="welcome-action-list">
            {/* 3. New Project */}
            <li>
              <button
                type="button"
                className={`welcome-action-row ${expandedAction === 'new' ? 'welcome-action-row-active' : ''}`}
                aria-expanded={expandedAction === 'new'}
                aria-controls="welcome-panel-new"
                onClick={() => toggleStartAction('new')}
              >
                <span className="welcome-action-icon" aria-hidden="true">
                  <FolderPlus size={16} />
                </span>
                <span className="welcome-action-text">
                  <strong>New Project…</strong>
                  <span className="muted">Create a blank KiCad project in your workspace</span>
                </span>
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  className={`welcome-action-chevron ${expandedAction === 'new' ? 'is-open' : ''}`}
                />
              </button>

              {expandedAction === 'new' && (
                <div id="welcome-panel-new" className="welcome-inline-form">
                  <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                    <input
                      ref={newInputRef}
                      id="welcome-new-project-name"
                      name="welcomeNewProjectName"
                      aria-label="New KiCad project name"
                      type="text"
                      className="input-sm"
                      value={newProjectName}
                      disabled={busy}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newProjectName.trim()) {
                          e.preventDefault();
                          submitCreateProject();
                        } else if (e.key === 'Escape') {
                          setExpandedAction('none');
                        }
                      }}
                      placeholder="e.g. esp32-weather-station"
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !newProjectName.trim()}
                      onClick={submitCreateProject}
                    >
                      <Plus size={13} aria-hidden="true" /> Create
                    </button>
                  </div>
                </div>
              )}
            </li>

            {/* 4. Clone Git Repo */}
            <li>
              <button
                type="button"
                className={`welcome-action-row ${expandedAction === 'clone' ? 'welcome-action-row-active' : ''}`}
                aria-expanded={expandedAction === 'clone'}
                aria-controls="welcome-panel-clone"
                onClick={() => toggleStartAction('clone')}
              >
                <span className="welcome-action-icon" aria-hidden="true">
                  <GitBranch size={16} />
                </span>
                <span className="welcome-action-text">
                  <strong>Clone Git Repository…</strong>
                  <span className="muted">Clone a KiCad repo from GitHub, GitLab, or SSH</span>
                </span>
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  className={`welcome-action-chevron ${expandedAction === 'clone' ? 'is-open' : ''}`}
                />
              </button>

              {expandedAction === 'clone' && (
                <div id="welcome-panel-clone" className="welcome-inline-form">
                  <input
                    ref={cloneInputRef}
                    id="welcome-clone-repo-url"
                    name="welcomeCloneRepoUrl"
                    aria-label="Git repository URL"
                    type="text"
                    className="input-sm input-mono"
                    value={cloneRepoUrl}
                    disabled={busy || cloning}
                    onChange={(e) => {
                      setCloneRepoUrl(e.target.value);
                      if (cloneError) setCloneError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && cloneRepoUrl.trim()) {
                        e.preventDefault();
                        void submitCloneRepo();
                      } else if (e.key === 'Escape') {
                        setExpandedAction('none');
                      }
                    }}
                    placeholder="https://github.com/org/kicad-project.git"
                  />
                  <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                    <input
                      id="welcome-clone-folder"
                      name="welcomeCloneFolder"
                      aria-label="Optional destination folder name"
                      type="text"
                      className="input-sm"
                      value={cloneFolderName}
                      disabled={busy || cloning}
                      onChange={(e) => setCloneFolderName(e.target.value)}
                      placeholder="Folder name (optional)"
                    />
                    <input
                      id="welcome-clone-branch"
                      name="welcomeCloneBranch"
                      aria-label="Optional Git branch"
                      type="text"
                      className="input-sm"
                      style={{ maxInlineSize: 120 }}
                      value={cloneBranch}
                      disabled={busy || cloning}
                      onChange={(e) => setCloneBranch(e.target.value)}
                      placeholder="Branch (opt.)"
                    />
                  </div>
                  {cloneError && (
                    <div className="banner-err" role="alert" style={{ fontSize: '0.75rem', padding: '6px 8px' }}>
                      {cloneError}
                    </div>
                  )}
                  <div className="row-between">
                    <span className="muted" style={{ fontSize: '0.72rem' }}>
                      Auto-opens discovered <code>.kicad_sch</code> files
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || cloning || !cloneRepoUrl.trim()}
                      onClick={() => void submitCloneRepo()}
                    >
                      {cloning ? (
                        <>
                          <Loader2 size={13} className="spin-icon" aria-hidden="true" /> Cloning…
                        </>
                      ) : (
                        <>
                          <GitBranch size={13} aria-hidden="true" /> Clone &amp; Open
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </li>

            {/* Open Existing Schematic / KiCad Demo */}
            <li>
              <button
                type="button"
                className={`welcome-action-row ${expandedAction === 'open' ? 'welcome-action-row-active' : ''}`}
                aria-expanded={expandedAction === 'open'}
                aria-controls="welcome-panel-open"
                onClick={() => toggleStartAction('open')}
              >
                <span className="welcome-action-icon" aria-hidden="true">
                  <FolderOpen size={16} />
                </span>
                <span className="welcome-action-text">
                  <strong>Open Schematic…</strong>
                  <span className="muted">Open any local .kicad_sch file or KiCad demo</span>
                </span>
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  className={`welcome-action-chevron ${expandedAction === 'open' ? 'is-open' : ''}`}
                />
              </button>

              {expandedAction === 'open' && (
                <div id="welcome-panel-open" className="welcome-inline-form">
                  <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
                    <input
                      ref={openInputRef}
                      id="welcome-open-sch-path"
                      name="welcomeOpenSchematicPath"
                      aria-label="Existing schematic file path"
                      type="text"
                      className="input-sm input-mono"
                      value={openSchPath}
                      disabled={busy}
                      onChange={(e) => setOpenSchPath(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && openSchPath.trim()) {
                          e.preventDefault();
                          onOpenSchematic(openSchPath.trim());
                        } else if (e.key === 'Escape') {
                          setExpandedAction('none');
                        }
                      }}
                      placeholder="/path/to/schematic.kicad_sch"
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !openSchPath.trim()}
                      onClick={() => onOpenSchematic(openSchPath.trim())}
                    >
                      Open
                    </button>
                  </div>
                  {uniqueDemos.length > 0 && (
                    <div className="welcome-chip-row" style={{ marginTop: 2 }}>
                      <span className="muted" style={{ fontSize: '0.72rem' }}>
                        KiCad demos:
                      </span>
                      {uniqueDemos.map((d) => (
                        <button
                          key={d.path}
                          type="button"
                          className="welcome-chip"
                          title={d.path}
                          onClick={() => onOpenSchematic(d.path)}
                        >
                          {d.project}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          </ul>
        </section>

        {/* Right Column: Recent Projects */}
        <section className="welcome-column" aria-labelledby="welcome-recent-heading">
          <div className="row-between" style={{ marginBottom: 4 }}>
            <h2 id="welcome-recent-heading" className="welcome-section-heading" style={{ margin: 0 }}>
              Recent Projects
              {projects.length > 0 && (
                <span className="badge badge-muted mono" style={{ marginInlineStart: 6 }}>
                  {projects.length}
                </span>
              )}
            </h2>
            {projects.length > 5 && (
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                <Search
                  size={12}
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    insetInlineStart: 8,
                    color: 'var(--text-muted)',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  id="welcome-recent-filter"
                  name="welcomeRecentFilter"
                  aria-label="Filter recent projects"
                  type="search"
                  className="input-sm"
                  style={{ paddingInlineStart: 24, inlineSize: 150, blockSize: 26, fontSize: '0.75rem' }}
                  value={recentQuery}
                  onChange={(e) => setRecentQuery(e.target.value)}
                  placeholder="Filter…"
                />
              </div>
            )}
          </div>

          {visibleRecent.length === 0 ? (
            <div className="welcome-recent-empty">
              {projects.length === 0 ? (
                <>
                  <p className="muted" style={{ margin: 0 }}>
                    No KiCad projects in your workspace yet.
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: '0.75rem' }}>
                    Describe a circuit above, create a new project, or clone a Git repo to get started.
                  </p>
                </>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  No projects match &ldquo;{recentQuery}&rdquo;.
                </p>
              )}
            </div>
          ) : (
            <>
              <ul className="welcome-recent-list">
                {visibleRecent.map((proj) => (
                  <li key={proj.schPath}>
                    <button
                      type="button"
                      className="welcome-recent-row"
                      disabled={busy}
                      title={proj.schPath}
                      onClick={() => onOpenSchematic(proj.schPath)}
                    >
                      <div className="row-between" style={{ inlineSize: '100%' }}>
                        <span className="welcome-recent-name">
                          <FileCode2 size={14} aria-hidden="true" style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <span>{proj.name}</span>
                          {proj.lockedByKicad && (
                            <span
                              className="badge badge-warn"
                              style={{ fontSize: '0.67rem', padding: '1px 5px' }}
                            >
                              KiCad
                            </span>
                          )}
                          {proj.schematics.length > 1 && (
                            <span
                              className="badge badge-muted mono"
                              style={{ fontSize: '0.67rem', padding: '1px 5px' }}
                            >
                              {proj.schematics.length} sch
                            </span>
                          )}
                          {proj.pcbs.length > 0 && (
                            <span
                              className="badge badge-muted mono"
                              style={{ fontSize: '0.67rem', padding: '1px 5px' }}
                            >
                              PCB
                            </span>
                          )}
                          {proj.notes && proj.notes.trim().length > 0 && (
                            <PenLine
                              size={11}
                              aria-label="Has project notes"
                              style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                            />
                          )}
                        </span>
                        <span className="welcome-recent-time">
                          <Clock size={11} aria-hidden="true" />
                          <span>{formatRelativeTime(proj.mtimeMs)}</span>
                        </span>
                      </div>
                      <span className="welcome-recent-path mono">{shortenPath(proj.projectDir)}</span>
                    </button>
                  </li>
                ))}
              </ul>

              {sortedProjects.length > 6 && (
                <button
                  type="button"
                  className="welcome-more-btn"
                  onClick={() => setShowAllRecent((v) => !v)}
                >
                  {showAllRecent
                    ? 'Show fewer'
                    : `Show all ${sortedProjects.length} projects…`}
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
