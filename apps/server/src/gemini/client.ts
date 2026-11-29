import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type FunctionDeclaration,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Part,
  type Schema,
} from '@google/genai';
import type { GeminiQuotaHealth } from '@labware/core';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { ServerConfig } from '../config.js';

export type AiEffortLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface InlineImageAttachment {
  mimeType: string;
  dataBase64: string;
  name?: string;
}

export interface VideoUrlAttachment {
  uri: string;
  startOffsetSec?: number;
  endOffsetSec?: number;
  fps?: number;
}

export interface ModelCatalogItem {
  id: string;
  label: string;
  tier: 'flash' | 'lite' | 'pro';
  description: string;
}

export const CURATED_GEMINI_MODELS: ModelCatalogItem[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    tier: 'flash',
    description: 'Default Gemini 4 workhorse (1M context) for accurate KiCad circuit synthesis & editing.',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    tier: 'pro',
    description: 'Gemini 4 Carbon model for complex multi-subsystem engineering.',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    tier: 'pro',
    description: 'Gemini 4 Argon reasoning model.',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    tier: 'flash',
    description: 'Gemini 4 Neon fast model.',
  },
  {
    id: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    tier: 'flash',
    description: 'High-accuracy Gemini 3.5 Flash model with separate daily quota pool.',
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash Preview',
    tier: 'flash',
    description: 'Fast Gemini 3 Flash model for quick synthesis and edits.',
  },
  {
    id: 'gemini-3.1-pro-preview',
    label: 'Gemini 3.1 Pro Preview',
    tier: 'pro',
    description: 'Gemini 3.1 Pro for deep reasoning on complex designs.',
  },
  {
    id: 'gemini-3.1-flash-lite-preview',
    label: 'Gemini 3.1 Flash Lite',
    tier: 'lite',
    description: 'Lightweight fallback model for quick Q&A and simple edits.',
  },
];

function mapEffortToThinkingLevel(effort?: AiEffortLevel): ThinkingLevel {
  if (effort === 'minimal') return ThinkingLevel.MINIMAL;
  if (effort === 'low') return ThinkingLevel.LOW;
  if (effort === 'medium') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.HIGH;
}

export function resolveThinkingConfigForModel(
  modelId: string,
  incoming?: { thinkingLevel?: ThinkingLevel },
): { thinkingLevel: ThinkingLevel } | undefined {
  if (!incoming?.thinkingLevel) return undefined;
  const isGemini4 = modelId.startsWith('gemini-4');
  const isGemini3 = modelId.startsWith('gemini-3');
  if (!isGemini4 && !isGemini3) return undefined;
  // Cap Lite fallback models to LOW so they never time out/abort under HIGH thinking effort
  if (modelId.includes('lite') && (incoming.thinkingLevel === ThinkingLevel.HIGH || incoming.thinkingLevel === ThinkingLevel.MEDIUM)) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }
  // Gemini 4 supports LOW / MEDIUM / HIGH (not MINIMAL); map MINIMAL -> LOW safely
  if (isGemini4 && incoming.thinkingLevel === ThinkingLevel.MINIMAL) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }
  return { thinkingLevel: incoming.thinkingLevel };
}

export interface StructuredCallRequest<T> {
  stageName: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  zodSchema: z.ZodType<T, z.ZodTypeDef, unknown>;
  useProModel?: boolean;
  modelOverride?: string;
  effort?: AiEffortLevel;
  attachments?: InlineImageAttachment[];
  videoUrls?: VideoUrlAttachment[];
  maxRetries?: number;
  signal?: AbortSignal;
  deadlineMs?: number;
}

export interface ToolCallExecutor {
  declarations: FunctionDeclaration[];
  execute(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> | Record<string, unknown>;
}

export interface ToolGroundedCallRequest<T> extends StructuredCallRequest<T> {
  toolExecutor: ToolCallExecutor;
  toolPhaseInstruction: string;
  maxToolTurns?: number;
}

export interface GeminiCallMeta {
  model: string;
  requestedModel?: string;
  fallbackUsed?: boolean;
  fallbackEvents?: string[];
  durationMs: number;
  retries: number;
  toolCallsCount: number;
}

export interface GeminiKeySummary {
  provider: 'gemini';
  configured: boolean;
  source: 'custom' | 'env' | 'none';
  maskedKey: string | null;
}

export interface GeminiTransport {
  readonly isConfigured: boolean;
  readonly defaultModel: string;
  readonly proModel: string;

  generateStructured<T>(req: StructuredCallRequest<T>): Promise<{ data: T; meta: GeminiCallMeta }>;
  generateWithTools<T>(req: ToolGroundedCallRequest<T>): Promise<{ data: T; meta: GeminiCallMeta }>;
  setRuntimeApiKey?(apiKey: string | null): void;
  getKeySummary?(): GeminiKeySummary;
  getQuotaHealth?(): GeminiQuotaHealth;
  probeQuota?(force?: boolean): Promise<GeminiQuotaHealth>;
}

const FALLBACK_FLASH_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-flash-latest',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.5-flash-lite',
];

const MODEL_CALL_TIMEOUT_MS = 25_000;
const MODEL_HIGH_EFFORT_TIMEOUT_MS = 55_000;
const MODEL_VIDEO_TIMEOUT_MS = 85_000;
const MODEL_TRANSIENT_COOLDOWN_MS = 20_000;
const MODEL_COOLDOWN_MS = 60 * 60 * 1000;
const ACCOUNT_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const PROBE_CACHE_TTL_MS = 5 * 60 * 1000;
const WARN_REQUESTS_PER_MIN = 8;
const WARN_TOKENS_PER_HOUR = 200_000;

interface PersistedQuotaState {
  keyHash: string;
  state: GeminiQuotaHealth['state'];
  reason?: string;
  checkedAt?: string;
  cooldownUntilMs?: number;
  coolingModels?: string[];
}

function formatFriendlyGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (/\b429\b|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    const retryMatch = raw.match(/Please retry in ([^."\\]+)/i);
    const retryHint = retryMatch ? ` Retry window: ${retryMatch[1]}.` : '';
    return new Error(
      `Gemini API quota reached across all configured Flash/Lite models for this API key.${retryHint} Switch to a paid/higher-quota key in .env or wait for quota reset.`,
    );
  }
  if (/\b503\b|UNAVAILABLE|high demand/i.test(raw)) {
    return new Error(
      'Gemini API is temporarily experiencing high demand (503). Please retry in a few seconds.',
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

function isFallbackableModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return /\b(404|429|503|504)\b|NOT_FOUND|no longer available|RESOURCE_EXHAUSTED|exceeded your current quota|UNAVAILABLE|DEADLINE_EXCEEDED|high demand|overloaded|timed? ?out|abort/i.test(
    msg,
  );
}

function maskApiKey(key: string | null): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Official Google Gemini API (@google/genai) server-side transport.
 * Never fabricates responses when unconfigured or unreachable.
 */
export class GoogleGenAiTransport implements GeminiTransport {
  private ai: GoogleGenAI | null;
  private readonly envApiKey: string | null;
  private readonly quotaCachePath: string;
  private customApiKey: string | null = null;
  private readonly unhealthyUntil = new Map<string, number>();
  private readonly requestTimestamps: number[] = [];
  private readonly tokenEvents: Array<{ ts: number; tokens: number }> = [];
  private quotaExceededUntilMs = 0;
  private quotaReason: string | undefined;
  private authErrorReason: string | undefined;
  private lastProbeAtMs = 0;
  private lastProbeSummary: string | undefined;
  private diskHydrated = false;
  private activeProbePromise: Promise<GeminiQuotaHealth> | null = null;
  readonly defaultModel: string;
  readonly proModel: string;

  constructor(config: ServerConfig) {
    this.defaultModel = config.geminiModel;
    this.proModel = config.geminiProModel;
    this.envApiKey = config.geminiApiKey?.trim() || null;
    this.quotaCachePath = path.join(path.resolve(config.workspaceDir), '.labware-quota-state.json');
    this.ai = this.envApiKey ? new GoogleGenAI({ apiKey: this.envApiKey }) : null;
  }

  get isConfigured(): boolean {
    return this.ai !== null;
  }

  private getEffectiveKeyHash(): string {
    const key = this.customApiKey ?? this.envApiKey;
    if (!key) return 'none';
    return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  }

  private async hydrateFromDiskOnce(): Promise<void> {
    if (this.diskHydrated) return;
    this.diskHydrated = true;
    try {
      const raw = await fs.readFile(this.quotaCachePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedQuotaState;
      if (parsed.keyHash !== this.getEffectiveKeyHash()) return;
      const now = Date.now();
      if (parsed.state === 'quota_exceeded' && parsed.cooldownUntilMs && parsed.cooldownUntilMs > now) {
        this.quotaExceededUntilMs = parsed.cooldownUntilMs;
        this.quotaReason = parsed.reason;
        this.lastProbeAtMs = parsed.checkedAt ? Date.parse(parsed.checkedAt) || now : now;
        for (const m of parsed.coolingModels ?? []) {
          this.unhealthyUntil.set(m, parsed.cooldownUntilMs);
        }
      } else if (parsed.state === 'auth_error' && parsed.reason) {
        this.authErrorReason = parsed.reason;
        this.lastProbeAtMs = parsed.checkedAt ? Date.parse(parsed.checkedAt) || now : now;
      }
    } catch {
      // No prior cache file or unreadable — ignore
    }
  }

  private persistQuotaState(health: GeminiQuotaHealth): void {
    const payload: PersistedQuotaState = {
      keyHash: this.getEffectiveKeyHash(),
      state: health.state,
      reason: health.reason,
      checkedAt: health.checkedAt,
      cooldownUntilMs: this.quotaExceededUntilMs > Date.now() ? this.quotaExceededUntilMs : undefined,
      coolingModels: health.coolingModels,
    };
    void fs
      .mkdir(path.dirname(this.quotaCachePath), { recursive: true })
      .then(() => fs.writeFile(this.quotaCachePath, JSON.stringify(payload, null, 2), 'utf8'))
      .catch(() => {});
  }

  private pruneUsageWindows(now = Date.now()): void {
    const minAgo = now - 60_000;
    while (this.requestTimestamps.length > 0 && this.requestTimestamps[0]! < minAgo) {
      this.requestTimestamps.shift();
    }
    const hourAgo = now - 60 * 60 * 1000;
    while (this.tokenEvents.length > 0 && this.tokenEvents[0]!.ts < hourAgo) {
      this.tokenEvents.shift();
    }
  }

  private recordSuccessfulUsage(response: GenerateContentResponse): void {
    const now = Date.now();
    this.requestTimestamps.push(now);
    const totalTokens = response.usageMetadata?.totalTokenCount ?? 0;
    if (totalTokens > 0) {
      this.tokenEvents.push({ ts: now, tokens: totalTokens });
    }
    this.pruneUsageWindows(now);
    if (this.quotaExceededUntilMs > 0 || this.authErrorReason) {
      this.quotaExceededUntilMs = 0;
      this.quotaReason = undefined;
      this.authErrorReason = undefined;
      this.persistQuotaState(this.getQuotaHealth());
    }
  }

  private markQuotaExhausted(reason: string): void {
    const now = Date.now();
    this.quotaExceededUntilMs = now + ACCOUNT_QUOTA_COOLDOWN_MS;
    this.quotaReason = reason;
    this.lastProbeAtMs = now;
    this.persistQuotaState(this.getQuotaHealth());
  }

  setRuntimeApiKey(apiKey: string | null): void {
    const cleaned = apiKey?.trim() || null;
    this.customApiKey = cleaned;
    const effective = this.customApiKey ?? this.envApiKey;
    this.ai = effective ? new GoogleGenAI({ apiKey: effective }) : null;
    // Reset any prior key's quota cooldowns & telemetry immediately when switching API keys
    this.unhealthyUntil.clear();
    this.quotaExceededUntilMs = 0;
    this.quotaReason = undefined;
    this.authErrorReason = undefined;
    this.lastProbeAtMs = 0;
    this.lastProbeSummary = undefined;
    this.requestTimestamps.length = 0;
    this.tokenEvents.length = 0;
    this.diskHydrated = true;
    this.persistQuotaState(this.getQuotaHealth());
  }

  getKeySummary(): GeminiKeySummary {
    const effective = this.customApiKey ?? this.envApiKey;
    return {
      provider: 'gemini',
      configured: Boolean(effective),
      source: this.customApiKey ? 'custom' : this.envApiKey ? 'env' : 'none',
      maskedKey: maskApiKey(effective),
    };
  }

  getQuotaHealth(): GeminiQuotaHealth {
    const now = Date.now();
    this.pruneUsageWindows(now);
    const recentRequests1m = this.requestTimestamps.length;
    const recentTokens1h = this.tokenEvents.reduce((acc, ev) => acc + ev.tokens, 0);
    const coolingModels = Array.from(this.unhealthyUntil.entries())
      .filter(([, until]) => until > now)
      .map(([model]) => model);

    const checkedAt = this.lastProbeAtMs ? new Date(this.lastProbeAtMs).toISOString() : undefined;

    if (!this.isConfigured) {
      return {
        state: 'unconfigured',
        reason: 'GEMINI_API_KEY is not configured. Open Settings to add a key.',
        checkedAt,
        coolingModels,
        recentRequests1m,
        recentTokens1h,
      };
    }

    if (this.authErrorReason) {
      return {
        state: 'auth_error',
        reason: this.authErrorReason,
        checkedAt,
        coolingModels,
        recentRequests1m,
        recentTokens1h,
      };
    }

    if (this.quotaExceededUntilMs > now) {
      return {
        state: 'quota_exceeded',
        reason:
          this.quotaReason ||
          'Gemini API quota reached (HTTP 429). Update your API key in Settings or wait for quota reset.',
        checkedAt,
        cooldownUntil: new Date(this.quotaExceededUntilMs).toISOString(),
        coolingModels,
        recentRequests1m,
        recentTokens1h,
      };
    }

    if (
      coolingModels.length > 0 ||
      recentRequests1m >= WARN_REQUESTS_PER_MIN ||
      recentTokens1h >= WARN_TOKENS_PER_HOUR
    ) {
      const reasons: string[] = [];
      if (coolingModels.length > 0) {
        reasons.push(`${coolingModels.join(', ')} in cooldown (fallback active)`);
      }
      if (recentRequests1m >= WARN_REQUESTS_PER_MIN) {
        reasons.push(`high rate (${recentRequests1m} req/min)`);
      }
      if (recentTokens1h >= WARN_TOKENS_PER_HOUR) {
        reasons.push(`high token usage (~${Math.round(recentTokens1h / 1000)}k tok/hr)`);
      }
      return {
        state: 'warning',
        reason: `Approaching Gemini limit: ${reasons.join(' · ')}.`,
        checkedAt,
        coolingModels,
        recentRequests1m,
        recentTokens1h,
      };
    }

    return {
      state: 'ready',
      reason: this.lastProbeSummary,
      checkedAt,
      coolingModels,
      recentRequests1m,
      recentTokens1h,
    };
  }

  /**
   * Proactive ultra-lightweight 1-token preflight check (cached for 5 min unless forced).
   * Detects HTTP 429 quota exhaustion or invalid keys BEFORE the user submits a prompt!
   */
  async probeQuota(force = false): Promise<GeminiQuotaHealth> {
    await this.hydrateFromDiskOnce();
    if (!this.ai) return this.getQuotaHealth();

    const now = Date.now();
    if (!force) {
      if (this.quotaExceededUntilMs > now) return this.getQuotaHealth();
      if (this.lastProbeAtMs > 0 && now - this.lastProbeAtMs < PROBE_CACHE_TTL_MS) {
        return this.getQuotaHealth();
      }
    }

    if (this.activeProbePromise) return this.activeProbePromise;

    this.activeProbePromise = (async () => {
      const probeModels = Array.from(
        new Set([this.defaultModel, 'gemini-4-neon', 'gemini-3.5-flash'].filter(Boolean)),
      ).slice(0, 2);

      let quota429Count = 0;
      let sawTransient = false;
      const notes: string[] = [];

      for (const modelId of probeModels) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('Probe timeout')), 5_500);
        try {
          const thinking = resolveThinkingConfigForModel(modelId, {
            thinkingLevel: ThinkingLevel.MINIMAL,
          });
          await this.ai!.models.generateContent({
            model: modelId,
            contents: 'ok',
            config: {
              maxOutputTokens: 1,
              ...(thinking ? { thinkingConfig: thinking } : {}),
              abortSignal: controller.signal,
              httpOptions: { timeout: 5_500 },
            },
          });
          clearTimeout(timer);
          this.unhealthyUntil.delete(modelId);
          this.quotaExceededUntilMs = 0;
          this.quotaReason = undefined;
          this.authErrorReason = undefined;
          this.lastProbeAtMs = Date.now();
          this.lastProbeSummary = sawTransient
            ? `Primary busy; backup ${modelId} verified ready.`
            : `Verified live (${modelId}).`;
          const health = this.getQuotaHealth();
          this.persistQuotaState(health);
          return health;
        } catch (err) {
          clearTimeout(timer);
          const msg = err instanceof Error ? err.message : String(err);
          const isAuth = /\b(401|403)\b|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg);
          const is429 = /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
          if (isAuth) {
            this.authErrorReason =
              'Gemini API key was rejected (HTTP 401/403). Open Settings to update your key.';
            this.lastProbeAtMs = Date.now();
            const health = this.getQuotaHealth();
            this.persistQuotaState(health);
            return health;
          }
          if (is429) {
            quota429Count += 1;
            this.unhealthyUntil.set(modelId, Date.now() + MODEL_COOLDOWN_MS);
            notes.push(`${modelId} (429 quota)`);
            // If the default model itself is out of quota OR we saw 429 on fallback after transient failure, flag exhausted immediately!
            if (modelId === this.defaultModel || quota429Count >= 1) {
              this.markQuotaExhausted(
                `Gemini API quota reached (HTTP 429 on ${notes.join(', ')}). Open Settings to switch API keys or wait for quota reset.`,
              );
              return this.getQuotaHealth();
            }
          } else {
            sawTransient = true;
            this.unhealthyUntil.set(modelId, Date.now() + MODEL_TRANSIENT_COOLDOWN_MS);
            notes.push(`${modelId} (busy/timeout)`);
          }
        }
      }

      this.lastProbeAtMs = Date.now();
      const health = this.getQuotaHealth();
      this.persistQuotaState(health);
      return health;
    })().finally(() => {
      this.activeProbePromise = null;
    });

    return this.activeProbePromise;
  }

  private getModelCandidates(preferred: string): string[] {
    const all = Array.from(new Set([preferred, this.defaultModel, ...FALLBACK_FLASH_MODELS].filter(Boolean)));
    const now = Date.now();
    // Skip models currently in cooldown; if all models are cooling, probe only preferred once!
    const healthy = all.filter((m) => (this.unhealthyUntil.get(m) ?? 0) <= now);
    const pool = healthy.length > 0 ? healthy : [preferred || this.defaultModel];
    // Cap interactive fallback chain to primary + at most 2 healthy fallbacks (never cascade across 9 models!)
    return pool.slice(0, 3);
  }

  private async callWithFallback(
    preferredModel: string,
    paramsWithoutModel: Omit<GenerateContentParameters, 'model'>,
    opts: { signal?: AbortSignal; deadlineMs?: number; hasVideo?: boolean } = {},
  ): Promise<{ response: GenerateContentResponse; modelUsed: string; fallbackEvents: string[] }> {
    if (!this.ai) {
      throw new Error(
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env to use live AI features.',
      );
    }

    await this.hydrateFromDiskOnce();
    // Instant fail-fast (< 5ms) when quota is already confirmed exhausted for this key!
    if (this.quotaExceededUntilMs > Date.now()) {
      throw new Error(
        this.quotaReason ||
          'Gemini API quota exceeded (HTTP 429). Open Settings (gear icon) to set another/billed API key, or click Re-check Quota after your limit resets.',
      );
    }

    const fallbackEvents: string[] = [];
    let lastErr: unknown;
    let consecutive429 = 0;

    const candidates = this.getModelCandidates(preferredModel);
    for (const candidate of candidates) {
      if (opts.signal?.aborted) {
        throw new Error('Cancelled by user.');
      }
      if (opts.deadlineMs && Date.now() >= opts.deadlineMs) {
        throw new Error('AI run deadline exceeded before model could respond. Click Retry to run again.');
      }

      // Never silently drop from a full model into a weak flash-lite model on quota exhaustion
      if (consecutive429 > 0 && candidate.includes('lite') && !preferredModel.includes('lite')) {
        break;
      }

      const resolvedThinking = resolveThinkingConfigForModel(
        candidate,
        paramsWithoutModel.config?.thinkingConfig,
      );
      const baseTimeoutMs = opts.hasVideo
        ? MODEL_VIDEO_TIMEOUT_MS
        : resolvedThinking?.thinkingLevel === ThinkingLevel.HIGH
          ? MODEL_HIGH_EFFORT_TIMEOUT_MS
          : MODEL_CALL_TIMEOUT_MS;
      const remainingMs = opts.deadlineMs ? Math.max(2_000, opts.deadlineMs - Date.now()) : baseTimeoutMs;
      const callTimeoutMs = Math.min(baseTimeoutMs, remainingMs);

      const controller = new AbortController();
      const onParentAbort = () => controller.abort(opts.signal?.reason ?? new Error('Cancelled by user'));
      if (opts.signal) {
        if (opts.signal.aborted) throw new Error('Cancelled by user.');
        opts.signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const timer = setTimeout(
        () => controller.abort(new Error(`Model ${candidate} timed out after ${callTimeoutMs}ms`)),
        callTimeoutMs,
      );

      try {
        const response = await this.ai.models.generateContent({
          ...paramsWithoutModel,
          model: candidate,
          config: {
            ...paramsWithoutModel.config,
            thinkingConfig: resolvedThinking,
            abortSignal: controller.signal,
            httpOptions: {
              ...paramsWithoutModel.config?.httpOptions,
              timeout: callTimeoutMs,
            },
          },
        });
        clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener('abort', onParentAbort);
        this.unhealthyUntil.delete(candidate);
        this.recordSuccessfulUsage(response);
        return { response, modelUsed: candidate, fallbackEvents };
      } catch (err) {
        clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener('abort', onParentAbort);
        if (opts.signal?.aborted) {
          throw new Error('Cancelled by user.');
        }
        lastErr = err;
        if (!isFallbackableModelError(err)) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        const is429 = /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const is404 = /\b404\b|NOT_FOUND|no longer available/i.test(msg);
        const cooldown = is429 || is404 ? MODEL_COOLDOWN_MS : MODEL_TRANSIENT_COOLDOWN_MS;
        this.unhealthyUntil.set(candidate, Date.now() + cooldown);
        const reasonTag = is429 ? '429 quota' : is404 ? '404 unavailable' : '503/timeout';
        fallbackEvents.push(`${candidate} (${reasonTag})`);
        console.warn(
          `[gemini-fallback] ${candidate} failed (${msg.slice(0, 140)}) -> cooldown ${Math.round(cooldown / 1000)}s`,
        );

        // Fail fast on account-wide 429 quota exhaustion (after 2 consecutive 429s)
        if (is429) {
          consecutive429 += 1;
          if (consecutive429 >= 2) {
            const quotaMsg = `Gemini API quota exceeded (HTTP 429) on ${fallbackEvents.join(' and ')}. Open Settings (gear icon) to set another/billed API key, or wait for your Google AI Studio quota to reset.`;
            this.markQuotaExhausted(quotaMsg);
            throw new Error(quotaMsg);
          }
        } else {
          consecutive429 = 0;
        }
      }
    }

    throw formatFriendlyGeminiError(lastErr);
  }

  async generateStructured<T>(req: StructuredCallRequest<T>): Promise<{ data: T; meta: GeminiCallMeta }> {
    if (!this.ai) {
      throw new Error(
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env to use live AI features.',
      );
    }

    const start = performance.now();
    const preferredModel =
      req.modelOverride?.trim() || (req.useProModel ? this.proModel : this.defaultModel);
    const maxRetries = req.maxRetries ?? 2;
    let lastError = '';
    let modelUsed = preferredModel;

    const hasVideo = Boolean(req.videoUrls && req.videoUrls.length > 0);
    const buildContents = (promptText: string): Content[] | string => {
      if (
        (!req.attachments || req.attachments.length === 0) &&
        (!req.videoUrls || req.videoUrls.length === 0)
      ) {
        return promptText;
      }
      const parts: Part[] = [];
      for (const v of req.videoUrls ?? []) {
        const videoMetadata =
          v.startOffsetSec !== undefined || v.endOffsetSec !== undefined || v.fps !== undefined
            ? {
                ...(v.startOffsetSec !== undefined ? { startOffset: `${v.startOffsetSec}s` } : {}),
                ...(v.endOffsetSec !== undefined ? { endOffset: `${v.endOffsetSec}s` } : {}),
                ...(v.fps !== undefined ? { fps: v.fps } : {}),
              }
            : undefined;
        parts.push({
          fileData: { fileUri: v.uri, mimeType: 'video/mp4' },
          ...(videoMetadata ? { videoMetadata } : {}),
        });
      }
      for (const att of req.attachments ?? []) {
        if (att.dataBase64 && att.mimeType) {
          parts.push({ inlineData: { mimeType: att.mimeType, data: att.dataBase64 } });
        }
      }
      parts.push({ text: promptText });
      return [{ role: 'user', parts }];
    };

    let allFallbacks: string[] = [];
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (req.signal?.aborted) throw new Error('Cancelled by user.');
      const promptText =
        attempt === 0
          ? req.prompt
          : `${req.prompt}\n\nPrevious JSON failed schema validation (${lastError}). Fix and return strictly valid JSON matching the schema.`;

      const res = await this.callWithFallback(
        preferredModel,
        {
          contents: buildContents(promptText),
          config: {
            systemInstruction: req.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: req.responseSchema,
            temperature: 0.2,
            thinkingConfig: { thinkingLevel: mapEffortToThinkingLevel(req.effort) },
          },
        },
        { signal: req.signal, deadlineMs: req.deadlineMs, hasVideo },
      );
      modelUsed = res.modelUsed;
      if (res.fallbackEvents.length > 0) allFallbacks = [...allFallbacks, ...res.fallbackEvents];

      const rawText = res.response.text?.trim() ?? '';
      try {
        const parsed = JSON.parse(rawText);
        const validated = req.zodSchema.parse(parsed);
        return {
          data: validated,
          meta: {
            model: modelUsed,
            requestedModel: preferredModel,
            fallbackUsed: modelUsed !== preferredModel,
            fallbackEvents: allFallbacks,
            durationMs: Math.round(performance.now() - start),
            retries: attempt,
            toolCallsCount: 0,
          },
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    throw new Error(`Stage "${req.stageName}" failed schema validation after ${maxRetries + 1} attempts: ${lastError}`);
  }

  async generateWithTools<T>(req: ToolGroundedCallRequest<T>): Promise<{ data: T; meta: GeminiCallMeta }> {
    if (!this.ai) {
      throw new Error(
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env to use live AI features.',
      );
    }

    const start = performance.now();
    const preferredModel =
      req.modelOverride?.trim() || (req.useProModel ? this.proModel : this.defaultModel);
    let toolCallsCount = 0;
    const toolTranscript: Array<{ tool: string; args: unknown; result: Record<string, unknown> }> = [];
    let activeModel = preferredModel;
    const maxTurns = req.maxToolTurns ?? 3;
    const hasVideo = Boolean(req.videoUrls && req.videoUrls.length > 0);
    const initialParts: Part[] = [];
    for (const v of req.videoUrls ?? []) {
      const videoMetadata =
        v.startOffsetSec !== undefined || v.endOffsetSec !== undefined || v.fps !== undefined
          ? {
              ...(v.startOffsetSec !== undefined ? { startOffset: `${v.startOffsetSec}s` } : {}),
              ...(v.endOffsetSec !== undefined ? { endOffset: `${v.endOffsetSec}s` } : {}),
              ...(v.fps !== undefined ? { fps: v.fps } : {}),
            }
          : undefined;
      initialParts.push({
        fileData: { fileUri: v.uri, mimeType: 'video/mp4' },
        ...(videoMetadata ? { videoMetadata } : {}),
      });
    }
    for (const att of req.attachments ?? []) {
      if (att.dataBase64 && att.mimeType) {
        initialParts.push({ inlineData: { mimeType: att.mimeType, data: att.dataBase64 } });
      }
    }
    initialParts.push({ text: req.prompt });
    const history: Content[] = [{ role: 'user', parts: initialParts }];

    let toolFallbacks: string[] = [];
    for (let turn = 0; turn < maxTurns; turn++) {
      if (req.signal?.aborted) throw new Error('Cancelled by user.');
      const { response, modelUsed, fallbackEvents } = await this.callWithFallback(
        activeModel,
        {
          contents: history,
          config: {
            systemInstruction: `${req.systemInstruction}\n${req.toolPhaseInstruction}`,
            tools: [{ functionDeclarations: req.toolExecutor.declarations }],
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingConfigMode.AUTO,
              },
            },
            temperature: 0.1,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        },
        { signal: req.signal, deadlineMs: req.deadlineMs, hasVideo },
      );
      activeModel = modelUsed;
      if (fallbackEvents.length > 0) toolFallbacks = [...toolFallbacks, ...fallbackEvents];

      const fCalls = response.functionCalls;
      if (!fCalls || fCalls.length === 0) {
        const modelContent = response.candidates?.[0]?.content;
        if (modelContent?.parts?.length) {
          history.push(modelContent);
        } else if (response.text) {
          history.push({ role: 'model', parts: [{ text: response.text }] });
        }
        break;
      }

      const verbatimModelContent = response.candidates?.[0]?.content;
      if (verbatimModelContent?.parts?.length) {
        history.push({
          role: verbatimModelContent.role ?? 'model',
          parts: verbatimModelContent.parts,
        });
      } else {
        history.push({ role: 'model', parts: fCalls.map((fc) => ({ functionCall: fc })) });
      }

      const responseParts = await Promise.all(
        fCalls.map(async (fc) => {
          toolCallsCount += 1;
          const result = await req.toolExecutor.execute(
            fc.name ?? '',
            (fc.args ?? {}) as Record<string, unknown>,
          );
          toolTranscript.push({
            tool: fc.name ?? '',
            args: fc.args ?? {},
            result,
          });
          return {
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name ?? '',
              response: result,
            },
          };
        }),
      );
      history.push({ role: 'user', parts: responseParts });
    }

    const toolContextJson =
      toolTranscript.length > 0
        ? `\n\nVERIFIED TOOL RESULTS FROM REAL KICAD LIBRARIES:\n${JSON.stringify(toolTranscript, null, 2)}`
        : '';

    const structured = await this.generateStructured({
      ...req,
      modelOverride: activeModel,
      prompt: `${req.prompt}${toolContextJson}\n\nEmit the final JSON strictly matching the schema using ONLY verified libIds and exact pin numbers/names from the tool results and verified quick-reference above.`,
    });

    return {
      data: structured.data,
      meta: {
        model: structured.meta.model,
        requestedModel: preferredModel,
        fallbackUsed: structured.meta.model !== preferredModel,
        fallbackEvents: [...toolFallbacks, ...(structured.meta.fallbackEvents ?? [])],
        durationMs: Math.round(performance.now() - start),
        retries: structured.meta.retries,
        toolCallsCount,
      },
    };
  }
}
