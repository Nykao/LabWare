import type { LabWareHealthResponse } from '@labware/core';
import {
  AlertCircle,
  Bot,
  Bug,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Eye,
  ImagePlus,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  ActiveAiRun,
  AgentActivityItem,
  AgentMode,
  AiEffortLevel,
  GeminiQuotaStatus,
  GeneratePromptPayload,
  InlineImageAttachment,
  ModelCatalogInfo,
  OpenSchematicTab,
  PendingReviewProposal,
  RetryableAiAction,
  WorkspaceDensity,
} from '../../types/ide';
import { LongRunStatusNotice } from './LongRunStatusNotice';

interface AgentPanelProps {
  mode: AgentMode;
  density?: WorkspaceDensity;
  activeTab: OpenSchematicTab | null;
  health: LabWareHealthResponse | null;
  geminiQuota?: GeminiQuotaStatus;
  onOpenSettings?: () => void;
  onRecheckQuota?: () => void;
  modelCatalog: ModelCatalogInfo | null;
  selectedModel: string;
  selectedEffort: AiEffortLevel;
  activity: AgentActivityItem[];
  activeAiRun: ActiveAiRun | null;
  pendingProposal: PendingReviewProposal | null;
  busy: boolean;
  error: string | null;
  lastFailedAction: RetryableAiAction | null;
  onRetryAction: (action: RetryableAiAction) => void;
  onCopyDebugReport: () => Promise<boolean>;
  onDebugWithAi: (errorMessage?: string, failedPrompt?: string) => void;
  onModeChange: (mode: AgentMode) => void;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: AiEffortLevel) => void;
  onGenerateFromPrompt: (payload: GeneratePromptPayload) => void;
  onSendAssistantPrompt: (
    prompt: string,
    overrideMode?: AgentMode,
    image?: InlineImageAttachment,
  ) => void;
  onApplyProposal: (proposal: PendingReviewProposal) => void;
  onDiscardProposal: (proposal: PendingReviewProposal) => void;
  onReloadAndRerunProposal: (proposal: PendingReviewProposal) => void;
  onOpenNewProjectPrompt: () => void;
  onOpenTerminal?: () => void;
  onCancelAiRun: () => void;
  onRestoreSnapshot: (snapshotId: string) => void;
  onClearError: () => void;
  isListening: boolean;
  isSpeaking: boolean;
  sttSupported: boolean;
  ttsSupported: boolean;
  voiceError: string | null;
  onClearVoiceError: () => void;
  onToggleVoiceInput: (onTranscript: (text: string) => void) => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
}

export function AgentPanel({
  mode,
  density = 'default',
  activeTab,
  health,
  geminiQuota,
  onOpenSettings,
  onRecheckQuota,
  modelCatalog,
  selectedModel,
  selectedEffort,
  activity,
  activeAiRun,
  pendingProposal,
  busy,
  error,
  lastFailedAction,
  onRetryAction,
  onCopyDebugReport,
  onDebugWithAi,
  onModeChange,
  onModelChange,
  onEffortChange,
  onGenerateFromPrompt,
  onSendAssistantPrompt,
  onApplyProposal,
  onDiscardProposal,
  onReloadAndRerunProposal,
  onOpenNewProjectPrompt,
  onOpenTerminal,
  onCancelAiRun,
  onRestoreSnapshot,
  onClearError,
  isListening,
  isSpeaking,
  sttSupported,
  ttsSupported,
  voiceError,
  onClearVoiceError,
  onToggleVoiceInput,
  onSpeakText,
  onStopSpeaking,
}: AgentPanelProps) {
  const [promptDraft, setPromptDraft] = useState('');
  const [attachedImage, setAttachedImage] = useState<InlineImageAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [showAiOptions, setShowAiOptions] = useState(false);
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState('');

  useEffect(() => {
    if (!activeAiRun) {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, (Date.now() - activeAiRun.startedAtMs) / 1000));
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [activeAiRun]);

  // Strictly bind the right panel to the currently open & visible schematic tab!
  // - When a schematic tab is open: show ONLY items for activeTab.schPath
  // - When on the Welcome / New Project screen: show ONLY workspace-level items (schPath === '')
  const visibleActivity = activity.filter((item) => {
    const scopeMatch = activeTab
      ? item.schPath === activeTab.schPath
      : item.schPath === '';
    if (!scopeMatch) return false;
    if (mode === 'ask') return item.mode === 'ask';
    return item.mode !== 'ask';
  });

  const visibleActiveRun =
    activeAiRun &&
    (activeTab
      ? activeAiRun.schPath === activeTab.schPath
      : activeAiRun.schPath === '')
      ? activeAiRun
      : null;

  // Standard chat UX: always keep the newest message, live progress, or error visible at the bottom (notes.md #102)
  const scrollToLatest = (behavior: ScrollBehavior = 'smooth') => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setShowJumpLatest(false);
  };

  useEffect(() => {
    const el = streamRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distFromBottom < 140) {
      el.scrollTop = el.scrollHeight;
      setShowJumpLatest(false);
    } else {
      setShowJumpLatest(true);
    }
  }, [
    visibleActivity.length,
    visibleActiveRun?.stages.length,
    visibleActiveRun?.repairs.length,
    pendingProposal?.id,
    error,
    activeTab?.schPath,
  ]);

  const handleImagePick = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return;
      const base64 = dataUrl.slice(commaIdx + 1);
      setAttachedImage({
        mimeType: file.type || 'image/png',
        dataBase64: base64,
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitPrompt = () => {
    const trimmed = promptDraft.trim();
    if (!trimmed || busy) return;
    const img = attachedImage ?? undefined;
    setPromptDraft('');
    setAttachedImage(null);
    if (activeTab) {
      onSendAssistantPrompt(trimmed, undefined, img);
    } else {
      onGenerateFromPrompt({ prompt: trimmed, image: img });
    }
  };

  const modeHint: Record<AgentMode, string> = {
    auto: 'Validates via real KiCad ERC, writes atomically with 1-click Undo',
    review: 'Previews real Before/After KiCad SVG diff & ERC delta before writing',
    ask: 'Read-only circuit explanation, sizing math & manual KiCad guidance',
  };

  const activeModeLabel =
    !activeTab
      ? 'Build schematic'
      : mode === 'ask'
        ? 'Ask'
        : 'Apply edit';

  const latestStageForAnnounce = activeAiRun?.stages[activeAiRun.stages.length - 1];
  useEffect(() => {
    if (error) {
      setLiveStatusAnnouncement(`Action failed: ${error}`);
    } else if (activeAiRun && latestStageForAnnounce) {
      setLiveStatusAnnouncement(
        `${latestStageForAnnounce.stage}: ${latestStageForAnnounce.detail}`,
      );
    } else if (!activeAiRun && activity.length > 0) {
      const latest = activity[activity.length - 1];
      if (latest) setLiveStatusAnnouncement(`Completed: ${latest.title}`);
    }
  }, [activeAiRun, latestStageForAnnounce?.stage, latestStageForAnnounce?.status, error, activity.length]);

  return (
    <aside className="ide-agent-panel" aria-label="LabWare AI Agent">
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveStatusAnnouncement}
      </div>

      {/* Mode Selector: Auto (default) | Ask with keyboard arrow navigation */}
      <div
        className="agent-mode-bar"
        role="radiogroup"
        aria-label="Agent execution mode"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onModeChange(mode === 'ask' ? 'auto' : 'ask');
          }
        }}
      >
        <button
          type="button"
          role="radio"
          aria-checked={mode !== 'ask'}
          tabIndex={mode !== 'ask' ? 0 : -1}
          className={`mode-pill ${mode !== 'ask' ? 'mode-pill-active' : ''}`}
          onClick={() => onModeChange('auto')}
          title="Auto Mode: apply validated real-KiCad edits directly with 1-click Undo"
        >
          <Zap size={13} aria-hidden="true" /> Apply edit (Auto)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'ask'}
          tabIndex={mode === 'ask' ? 0 : -1}
          className={`mode-pill ${mode === 'ask' ? 'mode-pill-active' : ''}`}
          onClick={() => onModeChange('ask')}
          title="Ask Only: read-only explanations, math, debugging, and next-step guidance"
        >
          <MessageSquare size={13} aria-hidden="true" /> Ask (Read-only)
        </button>
      </div>

      {/* Explicit Write-Intent & Open-Schematic Context Strip */}
      <div className="agent-context-strip">
        {activeTab ? (
          <>
            <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {mode === 'ask' ? 'Asking about:' : 'Editing:'}{' '}
              <strong>{activeTab.name}.kicad_sch</strong>
            </span>
            <span className={`badge ${mode === 'ask' ? 'badge-info' : 'badge-ok'}`}>
              {mode === 'ask' ? 'Read-only' : 'Auto + Undo'}
            </span>
          </>
        ) : (
          <span className="muted">No schematic open — submit below to build a new KiCad project.</span>
        )}
      </div>

      <div
        ref={streamRef}
        className="agent-stream"
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          setShowJumpLatest(distFromBottom > 120);
        }}
      >
        {/* Quick-Start Guidance when conversation for this tab is empty */}
        {visibleActivity.length === 0 && !visibleActiveRun && !pendingProposal && !error && (
          <div className="banner-info">
            {activeTab ? (
              <>
                <strong>{activeTab.name}.kicad_sch</strong> — {modeHint[mode]}.
              </>
            ) : (
              <>
                <strong>Ready.</strong> Describe a circuit below to build a real KiCad schematic, or
                open a project on the left.
              </>
            )}
          </div>
        )}

        {/* Standard Chat Chronology: Oldest at Top, Latest Always Visible at Bottom (notes.md #102 & #105) */}
        {visibleActivity.map((item) => {
          const hasTechDetails =
            item.steps.length > 0 ||
            Boolean(item.eeAudit) ||
            Boolean(item.parts && item.parts.length > 0);
          return (
            <div
              key={item.id}
              className="step-card"
              style={{
                borderColor:
                  item.status === 'err'
                    ? 'var(--err)'
                    : item.status === 'warn'
                      ? 'var(--warn)'
                      : undefined,
              }}
            >
              <div
                className="row-between"
                style={{
                  padding: '6px 9px',
                  borderBottom: '1px solid var(--border-subtle)',
                  gap: 6,
                }}
              >
                <span className="btn-row" style={{ minInlineSize: 0, flex: 1 }}>
                  {item.status === 'ok' ? (
                    <CheckCircle2 size={13} style={{ color: 'var(--ok)', flexShrink: 0 }} />
                  ) : item.status === 'warn' ? (
                    <ShieldAlert size={13} style={{ color: 'var(--warn)', flexShrink: 0 }} />
                  ) : (
                    <AlertCircle size={13} style={{ color: 'var(--err)', flexShrink: 0 }} />
                  )}
                  <strong
                    style={{
                      fontSize: '0.74rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={item.title}
                  >
                    {item.title}
                  </strong>
                </span>
                <div className="btn-row" style={{ gap: 4, flexShrink: 0 }}>
                  {item.modelUsed && (
                    <span
                      className={`badge ${
                        item.fallbackUsed
                          ? 'badge-warn'
                          : item.modelUsed === 'local-exact-edit'
                            ? 'badge-ok'
                            : 'badge-muted'
                      }`}
                      style={{ fontSize: '0.62rem' }}
                      title={
                        item.fallbackUsed
                          ? `Fallback model used: ${item.modelUsed}`
                          : `Model: ${item.modelUsed}`
                      }
                    >
                      {item.fallbackUsed
                        ? `Fallback: ${item.modelUsed}`
                        : item.modelUsed === 'local-exact-edit'
                          ? 'Local · 0 quota'
                          : item.modelUsed}
                    </span>
                  )}
                  {item.eeAudit && (
                    <span
                      className={`badge ${item.eeAudit.approved ? 'badge-ok' : 'badge-warn'}`}
                      title="Senior EE Design Review score"
                    >
                      EE {item.eeAudit.score}/10
                    </span>
                  )}
                  <span className="badge badge-muted">{item.mode}</span>
                </div>
              </div>

              <div className="step-card-body">
                {item.safetyDeclined && (
                  <div className="banner-err" style={{ flexDirection: 'column', gap: 4 }}>
                    <div>
                      <strong>Blocked hazard:</strong> {item.safetyDeclined.detectedHazard}
                    </div>
                    <div>{item.safetyDeclined.reason}</div>
                    <div style={{ color: 'var(--text-primary)' }}>
                      <strong>Safe alternative:</strong> {item.safetyDeclined.safeAlternative}
                    </div>
                  </div>
                )}

                {item.reply ? (
                  <div className="agent-reply-prose">{item.reply}</div>
                ) : item.steps.length > 0 ? (
                  <div style={{ fontSize: '0.75rem', lineHeight: 1.4 }}>{item.steps[0]}</div>
                ) : null}

                {item.debugDiagnosis && (
                  <div
                    className="section-card"
                    style={{
                      marginTop: 4,
                      padding: '7px 9px',
                      gap: 5,
                      borderColor: 'var(--accent)',
                      background: 'var(--bg-app)',
                    }}
                  >
                    <div className="row-between">
                      <strong style={{ fontSize: '0.73rem', display: 'flex', gap: 5, alignItems: 'center' }}>
                        <Bug size={12} aria-hidden="true" /> AI Diagnostic Report
                      </strong>
                      <span className="badge badge-info mono">{item.debugDiagnosis.category}</span>
                    </div>
                    <div style={{ fontSize: '0.73rem', lineHeight: 1.4 }}>
                      <strong>Root cause:</strong> {item.debugDiagnosis.rootCause}
                    </div>
                    {item.debugDiagnosis.affectedRefs.length > 0 && (
                      <div className="mono muted" style={{ fontSize: '0.69rem' }}>
                        Affected: {item.debugDiagnosis.affectedRefs.join(', ')}
                      </div>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {item.debugDiagnosis.recommendedSteps.map((step, i) => (
                        <div key={i} style={{ fontSize: '0.71rem', lineHeight: 1.35 }}>
                          <strong>{i + 1}.</strong> {step}
                        </div>
                      ))}
                    </div>
                    {item.debugDiagnosis.suggestedRetryPrompt && activeTab && (
                      <div className="btn-row" style={{ marginTop: 2 }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ fontSize: '0.69rem', padding: '2px 8px' }}
                          disabled={busy}
                          onClick={() =>
                            onSendAssistantPrompt(
                              item.debugDiagnosis!.suggestedRetryPrompt!,
                              'auto',
                            )
                          }
                        >
                          <Sparkles size={11} aria-hidden="true" /> Run Suggested Fix
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {hasTechDetails && (
                  <details style={{ marginTop: 2 }}>
                    <summary
                      className="muted"
                      style={{
                        fontSize: '0.7rem',
                        cursor: 'pointer',
                        userSelect: 'none',
                        padding: '2px 0',
                      }}
                    >
                      Technical details
                      {item.parts?.length ? ` · ${item.parts.length} parts` : ''}
                      {item.steps.length ? ` · ${item.steps.length} steps` : ''}
                    </summary>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        paddingTop: 5,
                        paddingLeft: 4,
                      }}
                    >
                      {item.steps.map((s, idx) => (
                        <div key={idx} className="mono muted" style={{ fontSize: '0.69rem' }}>
                          • {s}
                        </div>
                      ))}
                      {item.eeAudit && item.eeAudit.advisoryNotes.length > 0 && (
                        <div
                          className="section-card"
                          style={{
                            padding: '5px 7px',
                            gap: 3,
                            borderColor: item.eeAudit.approved ? 'var(--ok)' : 'var(--warn)',
                          }}
                        >
                          <div className="row-between">
                            <strong style={{ fontSize: '0.7rem' }}>Senior EE Review</strong>
                            <span
                              className={`badge ${item.eeAudit.approved ? 'badge-ok' : 'badge-warn'}`}
                            >
                              {item.eeAudit.score}/10{item.eeAudit.refined ? ' · Refined' : ''}
                            </span>
                          </div>
                          {item.eeAudit.advisoryNotes.map((note, idx) => (
                            <div key={idx} className="muted" style={{ fontSize: '0.68rem' }}>
                              • {note}
                            </div>
                          ))}
                        </div>
                      )}
                      {item.parts && item.parts.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <div className="muted" style={{ fontSize: '0.69rem', fontWeight: 600 }}>
                            Components:
                          </div>
                          {item.parts.map((p) => (
                            <div key={p.ref} style={{ fontSize: '0.69rem', lineHeight: 1.35 }}>
                              <span className="mono">
                                <strong>{p.ref}</strong> ({p.value})
                              </span>{' '}
                              <span className="muted">— {p.why || p.libId}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>
                )}

                <div className="row-between" style={{ marginTop: 4 }}>
                  <span className="mono muted" style={{ fontSize: '0.67rem' }}>
                    {item.timestamp}
                  </span>
                  <div className="btn-row" style={{ gap: 4 }}>
                    {item.status === 'err' && item.retryAction && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ fontSize: '0.69rem', padding: '2px 7px' }}
                        disabled={busy}
                        onClick={() => onRetryAction(item.retryAction!)}
                      >
                        <RefreshCw size={11} aria-hidden="true" /> Retry
                      </button>
                    )}
                    {item.status === 'err' && (
                      <>
                        <button
                          type="button"
                          className="btn"
                          style={{ fontSize: '0.69rem', padding: '2px 6px' }}
                          disabled={busy}
                          onClick={() =>
                            onDebugWithAi(
                              item.reply ?? item.steps[0],
                              item.retryAction?.kind === 'assistant'
                                ? item.retryAction.prompt
                                : item.retryAction?.payload.prompt,
                            )
                          }
                        >
                          <Bug size={11} aria-hidden="true" /> Debug
                        </button>
                        <button
                          type="button"
                          className="btn"
                          style={{ fontSize: '0.69rem', padding: '2px 6px' }}
                          onClick={async () => {
                            const ok = await onCopyDebugReport();
                            if (ok) {
                              setCopiedReport(true);
                              setTimeout(() => setCopiedReport(false), 2000);
                            }
                          }}
                        >
                          <ClipboardCopy size={11} aria-hidden="true" />{' '}
                          {copiedReport ? 'Copied ✓' : 'Report'}
                        </button>
                      </>
                    )}
                    {item.reply && ttsSupported && (
                      <button
                        type="button"
                        className="btn"
                        style={{ fontSize: '0.69rem', padding: '2px 6px' }}
                        title={isSpeaking ? 'Stop speaking' : 'Read reply aloud (TTS)'}
                        onClick={() => (isSpeaking ? onStopSpeaking() : onSpeakText(item.reply!))}
                      >
                        {isSpeaking ? (
                          <VolumeX size={11} aria-hidden="true" />
                        ) : (
                          <Volume2 size={11} aria-hidden="true" />
                        )}
                        <span>{isSpeaking ? 'Stop' : 'Speak'}</span>
                      </button>
                    )}
                    {item.undoSnapshotId && (
                      <button
                        type="button"
                        className="btn"
                        style={{ fontSize: '0.69rem', padding: '2px 6px' }}
                        disabled={busy}
                        onClick={() => onRestoreSnapshot(item.undoSnapshotId!)}
                      >
                        <RotateCcw size={11} aria-hidden="true" /> Undo
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Pending Review-First Proposal Card (anchored near bottom right above composer) */}
        {mode !== 'ask' &&
          pendingProposal &&
          activeTab &&
          pendingProposal.schPath === activeTab.schPath && (
            <div
              className="section-card"
              style={{
                borderColor: pendingProposal.staleConflict ? 'var(--warn)' : 'var(--accent)',
              }}
            >
              <div className="section-title">
                <span className="btn-row">
                  <Eye size={13} aria-hidden="true" /> Proposed Edit (Review)
                </span>
                <span
                  className={`badge ${
                    pendingProposal.afterErrorCount === 0 ? 'badge-ok' : 'badge-warn'
                  }`}
                >
                  ERC {pendingProposal.beforeErrorCount} → {pendingProposal.afterErrorCount} err
                </span>
              </div>

              <div className="agent-reply-prose">{pendingProposal.reply}</div>

              {pendingProposal.changes.length > 0 && (
                <details>
                  <summary className="muted" style={{ fontSize: '0.7rem', cursor: 'pointer' }}>
                    {pendingProposal.changes.length} change(s)
                  </summary>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 4 }}>
                    {pendingProposal.changes.map((ch, idx) => (
                      <div key={idx} className="mono muted" style={{ fontSize: '0.69rem' }}>
                        • {ch}
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {pendingProposal.staleConflict ? (
                <div className="banner-err" style={{ flexDirection: 'column', gap: 6 }}>
                  <div>
                    <strong>Write Blocked:</strong> {pendingProposal.staleConflict}
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() => onReloadAndRerunProposal(pendingProposal)}
                    >
                      <RefreshCw size={12} aria-hidden="true" /> Reload &amp; Re-run
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => onDiscardProposal(pendingProposal)}
                    >
                      <X size={12} aria-hidden="true" /> Discard
                    </button>
                  </div>
                </div>
              ) : (
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => onApplyProposal(pendingProposal)}
                  >
                    <Check size={12} aria-hidden="true" /> Apply
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => onDiscardProposal(pendingProposal)}
                  >
                    <X size={12} aria-hidden="true" /> Discard
                  </button>
                </div>
              )}
            </div>
          )}

        {/* Live Progress Card — always anchored at the bottom above the composer! */}
        {visibleActiveRun && (
          <div className="step-card" style={{ borderColor: 'var(--accent)' }}>
            <div
              className="row-between"
              style={{
                padding: '6px 9px',
                borderBottom: '1px solid var(--border-subtle)',
                gap: 6,
              }}
            >
              <span className="btn-row" style={{ minInlineSize: 0, flex: 1 }}>
                <Loader2
                  size={13}
                  className="spin-icon"
                  style={{ color: 'var(--accent)', flexShrink: 0 }}
                />
                <strong
                  style={{
                    fontSize: '0.74rem',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={visibleActiveRun.prompt}
                >
                  {visibleActiveRun.kind === 'generate'
                    ? `Building: ${visibleActiveRun.prompt}`
                    : `${(visibleActiveRun.mode ?? mode).toUpperCase()}: ${visibleActiveRun.prompt}`}
                </strong>
              </span>
              <span className="badge badge-info mono">{elapsedSec.toFixed(1)}s</span>
            </div>
            <div className="step-card-body">
              {visibleActiveRun.stages.length === 0 && (
                <div className="mono muted" style={{ fontSize: '0.7rem' }}>
                  … Sending request to server…
                </div>
              )}
              {visibleActiveRun.stages.map((st, idx) => (
                <div key={idx} className="mono" style={{ fontSize: '0.7rem' }}>
                  {st.status === 'done' ? '✓' : '…'} <strong>{st.stage}</strong>
                  {st.durationMs !== undefined ? ` (${(st.durationMs / 1000).toFixed(1)}s)` : ''} —{' '}
                  {st.detail}
                </div>
              ))}
              {visibleActiveRun.repairs.map((rp) => (
                <div
                  key={rp.attempt}
                  className="mono"
                  style={{ fontSize: '0.7rem', color: 'var(--warn)' }}
                >
                  ↻ Repair {rp.attempt}/{rp.maxAttempts} ({rp.errorCount} err): {rp.summary}
                </div>
              ))}
              <LongRunStatusNotice
                run={visibleActiveRun}
                elapsedSec={elapsedSec}
                onOpenTerminal={onOpenTerminal}
                onCancelAiRun={onCancelAiRun}
              />
            </div>
          </div>
        )}

        {/* Clear Error Card with 1-Click Restart / Retry right at the bottom (notes.md #100) */}
        {error && (
          <div className="banner-err" role="alert" style={{ flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start' }}>
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <div style={{ flex: 1, fontSize: '0.75rem', lineHeight: 1.4 }}>
                <strong>Action failed:</strong> {error}
              </div>
            </div>
            <div className="btn-row" style={{ flexWrap: 'wrap', gap: 5 }}>
              {lastFailedAction && (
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
              )}
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  onDebugWithAi(
                    error,
                    lastFailedAction?.kind === 'assistant'
                      ? lastFailedAction.prompt
                      : lastFailedAction?.payload.prompt,
                  )
                }
              >
                <Bug size={12} aria-hidden="true" /> Debug with AI
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const ok = await onCopyDebugReport();
                  if (ok) {
                    setCopiedReport(true);
                    setTimeout(() => setCopiedReport(false), 2000);
                  }
                }}
              >
                <ClipboardCopy size={12} aria-hidden="true" />{' '}
                {copiedReport ? 'Copied ✓' : 'Copy Debug Report'}
              </button>
              <button type="button" className="btn" onClick={onClearError}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        {showJumpLatest && (
          <button
            type="button"
            className="btn btn-primary"
            style={{
              position: 'sticky',
              bottom: 6,
              alignSelf: 'center',
              fontSize: '0.7rem',
              padding: '3px 10px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
            }}
            onClick={() => scrollToLatest('smooth')}
          >
            ↓ Latest message
          </button>
        )}
      </div>

      {/* Live Antigravity Conversational Composer (New_1: Enter sends, Shift+Enter newline; Explain & Math + New Project removed) */}
      <div className="agent-composer">
        {activeTab && activeTab.validation.errorCount > 0 && (
          <div className="btn-row" style={{ gap: 4 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ fontSize: '0.7rem', padding: '3px 7px' }}
              disabled={busy}
              onClick={() =>
                onSendAssistantPrompt(
                  'Fix all current KiCad ERC and Maker Safety errors on this schematic while preserving existing working circuitry.',
                  'auto',
                )
              }
            >
              <Sparkles size={11} aria-hidden="true" /> Fix {activeTab.validation.errorCount}{' '}
              Error{activeTab.validation.errorCount > 1 ? 's' : ''}
            </button>
          </div>
        )}

        {geminiQuota?.exhausted && (
          <div
            className="banner-err"
            role="alert"
            style={{ flexDirection: 'column', gap: 5, padding: '6px 8px', fontSize: '0.74rem' }}
          >
            <div>
              <strong>
                {geminiQuota.state === 'auth_error'
                  ? '✕ Invalid Gemini API Key'
                  : '✕ Gemini Quota Exceeded'}
              </strong>{' '}
              — AI prompts will fail until you switch keys (local exact edits like{' '}
              <code>Set R1 to 470</code> still work with 0 quota).
            </div>
            <div className="btn-row" style={{ gap: 5 }}>
              {onOpenSettings && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ minBlockSize: 26, padding: '2px 8px', fontSize: '0.72rem' }}
                  onClick={onOpenSettings}
                >
                  Switch API Key
                </button>
              )}
              {onRecheckQuota && (
                <button
                  type="button"
                  className="btn"
                  style={{ minBlockSize: 26, padding: '2px 8px', fontSize: '0.72rem' }}
                  disabled={busy}
                  onClick={onRecheckQuota}
                >
                  <RefreshCw size={11} aria-hidden="true" /> Re-check
                </button>
              )}
            </div>
          </div>
        )}
        {!geminiQuota?.exhausted && geminiQuota?.warning && (
          <div
            className="banner-info"
            role="status"
            style={{ padding: '5px 8px', fontSize: '0.73rem' }}
          >
            <strong>⚠ Approaching Quota:</strong> {geminiQuota.reason}
          </div>
        )}

        {voiceError && (
          <div className="row-between" style={{ fontSize: '0.7rem', color: 'var(--warn)' }}>
            <span>{voiceError}</span>
            <button
              type="button"
              className="btn btn-icon"
              style={{ inlineSize: 20, blockSize: 20 }}
              title="Dismiss voice message"
              onClick={onClearVoiceError}
            >
              <X size={10} aria-hidden="true" />
            </button>
          </div>
        )}

        {attachedImage && (
          <div className="row-between" style={{ fontSize: '0.71rem' }}>
            <span className="badge badge-info">
              <ImagePlus size={11} aria-hidden="true" /> {attachedImage.name || 'Reference image'}
            </span>
            <button
              type="button"
              className="btn btn-icon"
              title="Remove image"
              onClick={() => setAttachedImage(null)}
            >
              <X size={11} />
            </button>
          </div>
        )}

        <textarea
          id="agent-prompt-input"
          name="agentPrompt"
          aria-label="LabWare Agent prompt"
          className="composer-box"
          value={promptDraft}
          disabled={busy}
          onChange={(e) => setPromptDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSubmitPrompt();
            }
          }}
          placeholder={
            activeTab
              ? mode === 'ask'
                ? `Ask about ${activeTab.name}.kicad_sch… (Enter to send, Shift+Enter for new line)`
                : `Edit ${activeTab.name}.kicad_sch (e.g. "Set R1 to 470", "Add OLED")… (Enter to send, Shift+Enter for new line)`
              : 'Describe a circuit to generate a new KiCad schematic… (Enter to send, Shift+Enter for new line)'
          }
        />

        {/* Model & Effort Options (popover in Default mode, inline in Compact Maker mode) */}
        {modelCatalog && density === 'default' && showAiOptions && (
          <div
            className="section-card"
            style={{
              gap: 6,
              padding: 8,
              background: 'var(--bg-app)',
              borderColor: 'var(--control-border)',
            }}
          >
            <div className="row-between">
              <strong style={{ fontSize: '0.78rem' }}>AI Model &amp; Reasoning Effort</strong>
              <button
                type="button"
                className="btn btn-icon"
                style={{ inlineSize: 24, blockSize: 24 }}
                aria-label="Close AI options"
                onClick={() => setShowAiOptions(false)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '0.75rem' }}>
              <span className="muted">Model</span>
              <select
                id="agent-model-select"
                name="agentModel"
                className="select-sm"
                aria-label="AI Model"
                value={selectedModel}
                onChange={(e) => onModelChange(e.target.value)}
              >
                {modelCatalog.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '0.75rem' }}>
              <span className="muted">Reasoning effort</span>
              <select
                id="agent-effort-select"
                name="agentEffort"
                className="select-sm"
                aria-label="Reasoning Effort"
                value={selectedEffort}
                onChange={(e) => onEffortChange(e.target.value as AiEffortLevel)}
              >
                {modelCatalog.efforts.map((ef) => (
                  <option key={ef.id} value={ef.id}>
                    {ef.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div className="row-between" style={{ gap: 6 }}>
          <div className="btn-row" style={{ gap: 5, flexWrap: 'nowrap', minInlineSize: 0, flex: 1 }}>
            <input
              ref={fileInputRef}
              id="agent-reference-image"
              name="agentReferenceImage"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={(e) => {
                handleImagePick(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-icon"
              style={{ flexShrink: 0 }}
              disabled={busy}
              aria-label="Attach reference schematic image"
              title="Attach reference schematic image (PNG/JPG/WebP)"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`btn btn-icon ${isListening ? 'mic-listening' : ''}`}
              style={{ flexShrink: 0 }}
              disabled={busy}
              title={
                !sttSupported
                  ? 'Voice dictation (SpeechRecognition unsupported in this browser)'
                  : isListening
                    ? 'Stop voice dictation'
                    : 'Speak prompt to Assistant (Speech-to-Text)'
              }
              aria-label={isListening ? 'Stop voice dictation' : 'Start voice dictation'}
              onClick={() =>
                onToggleVoiceInput((transcript) => {
                  setPromptDraft((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
                })
              }
            >
              {isListening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
            </button>
            {isSpeaking && (
              <button
                type="button"
                className="btn btn-icon btn-icon-active"
                style={{ flexShrink: 0 }}
                title="Stop voice output (TTS)"
                aria-label="Stop speaking"
                onClick={onStopSpeaking}
              >
                <VolumeX size={15} aria-hidden="true" />
              </button>
            )}
            {modelCatalog && density === 'default' && (
              <button
                type="button"
                className={`btn ${showAiOptions ? 'btn-icon-active' : ''}`}
                style={{
                  minInlineSize: 0,
                  flex: '0 1 auto',
                  overflow: 'hidden',
                  padding: '4px 8px',
                  fontSize: '0.76rem',
                }}
                aria-expanded={showAiOptions}
                title={`AI Options: ${selectedModel || modelCatalog.defaultModel} (${selectedEffort})`}
                onClick={() => setShowAiOptions((v) => !v)}
              >
                <SlidersHorizontal size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  AI options
                </span>
              </button>
            )}
            {modelCatalog && density === 'compact' && (
              <>
                <select
                  id="agent-model-select"
                  name="agentModel"
                  className="select-sm"
                  style={{
                    flex: '1 1 auto',
                    minInlineSize: 0,
                    maxInlineSize: 160,
                    padding: '2px 5px',
                    fontSize: '0.72rem',
                  }}
                  aria-label="AI Model"
                  title="Choose Gemini model"
                  value={selectedModel}
                  onChange={(e) => onModelChange(e.target.value)}
                >
                  {modelCatalog.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  id="agent-effort-select"
                  name="agentEffort"
                  className="select-sm"
                  style={{ inlineSize: 'auto', flexShrink: 0, padding: '2px 4px', fontSize: '0.72rem' }}
                  aria-label="Reasoning Effort"
                  title="Choose AI reasoning effort"
                  value={selectedEffort}
                  onChange={(e) => onEffortChange(e.target.value as AiEffortLevel)}
                >
                  {modelCatalog.efforts.map((ef) => (
                    <option key={ef.id} value={ef.id}>
                      {ef.id}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
          {activeAiRun ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={onCancelAiRun}
              title="Cancel the current AI request"
            >
              <Square size={12} aria-hidden="true" /> Stop
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !promptDraft.trim()}
              onClick={handleSubmitPrompt}
            >
              <Send size={13} aria-hidden="true" /> {activeModeLabel}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
