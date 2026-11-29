import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { diagnoseWithAiApi, fetchDebugReportApi } from '../models/apiClient';
import { nowTimeStr } from '../models/sessionStorage';
import type {
  AgentActivityItem,
  AgentMode,
  OutputLogEntry,
  TerminalTraceEntry,
} from '../types/ide';

export function useDebugController(params: {
  activeRunIdRef: MutableRefObject<string | null>;
  selectedModel: string;
  agentMode: AgentMode;
  error: string | null;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setRightOpen: Dispatch<SetStateAction<boolean>>;
  setActivity: Dispatch<SetStateAction<AgentActivityItem[]>>;
}) {
  const {
    activeRunIdRef,
    selectedModel,
    agentMode,
    error,
    setBusy,
    setError,
    setRightOpen,
    setActivity,
  } = params;

  const [logs, setLogs] = useState<OutputLogEntry[]>([]);
  const [terminalTrace, setTerminalTrace] = useState<TerminalTraceEntry[]>([]);

  const appendLog = useCallback(
    (level: OutputLogEntry['level'], source: string, message: string) => {
      setLogs((prev) => [
        ...prev.slice(-149),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowTimeStr(),
          level,
          source,
          message,
        },
      ]);
    },
    [],
  );

  const appendTerminalTrace = useCallback(
    (
      kind: TerminalTraceEntry['kind'],
      title: string,
      detail?: string,
      meta?: string,
    ) => {
      setTerminalTrace((prev) => [
        ...prev.slice(-199),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          createdAtMs: Date.now(),
          timestamp: nowTimeStr(),
          kind,
          title,
          detail,
          meta,
        },
      ]);
    },
    [],
  );

  const clearLogs = useCallback(() => setLogs([]), []);
  const clearTerminalTrace = useCallback(() => setTerminalTrace([]), []);

  const handleCopyDebugReport = useCallback(
    async (schPath?: string): Promise<boolean> => {
      try {
        const { ok, status, data } = await fetchDebugReportApi(schPath, activeRunIdRef.current);
        if (!ok || !data.markdown) {
          throw new Error(data.error ?? `Failed to build debug report (HTTP ${status})`);
        }
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(data.markdown);
        } else {
          const ta = document.createElement('textarea');
          ta.value = data.markdown;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        appendLog(
          'ok',
          'debug',
          `Copied Markdown diagnostic report to clipboard (${data.markdown.length} chars).`,
        );
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendLog('err', 'debug', `Copy debug report failed: ${msg}`);
        return false;
      }
    },
    [activeRunIdRef, appendLog],
  );

  const handleDebugWithAi = useCallback(
    async (schPath?: string, errorMessage?: string, failedPrompt?: string) => {
      setBusy(true);
      setRightOpen(true);
      appendLog('info', 'debug', 'Running AI diagnostic report over recent logs & KiCad netlist…');
      appendTerminalTrace(
        'prompt',
        'AI Diagnostic Report',
        errorMessage ?? error ?? 'Inspecting recent logs & KiCad netlist',
      );
      try {
        const { ok, status, data } = await diagnoseWithAiApi({
          schPath,
          runId: activeRunIdRef.current ?? undefined,
          errorMessage: errorMessage ?? error ?? undefined,
          prompt: failedPrompt,
          model: selectedModel || undefined,
        });
        if (!ok || !data.diagnosis) {
          throw new Error(data.error ?? `AI debug report failed (HTTP ${status})`);
        }
        setActivity((prev) => [
          ...prev,
          {
            id: `dbg-ai-${Date.now()}`,
            timestamp: nowTimeStr(),
            schPath: schPath ?? '',
            title: 'AI Diagnostic Report',
            mode: agentMode,
            status: 'ok',
            modelUsed: data.modelUsed,
            reply: data.diagnosis!.rootCause,
            debugDiagnosis: data.diagnosis,
            steps: data.diagnosis!.technicalEvidence,
          },
        ]);
        appendTerminalTrace(
          'answer',
          `AI Diagnosis (${data.diagnosis.category})`,
          `${data.diagnosis.rootCause}\n${data.diagnosis.recommendedSteps.map((s) => `• ${s}`).join('\n')}`,
          data.modelUsed,
        );
        appendLog(
          'ok',
          'debug',
          `AI diagnosis ready (${data.diagnosis.category} via ${data.modelUsed}).`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        appendLog('err', 'debug', msg);
      } finally {
        setBusy(false);
      }
    },
    [
      activeRunIdRef,
      error,
      selectedModel,
      agentMode,
      setBusy,
      setRightOpen,
      setActivity,
      setError,
      appendLog,
      appendTerminalTrace,
    ],
  );

  return {
    logs,
    terminalTrace,
    appendLog,
    appendTerminalTrace,
    clearLogs,
    clearTerminalTrace,
    handleCopyDebugReport,
    handleDebugWithAi,
  };
}
